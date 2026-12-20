using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace GeminiBridge
{
    static class Program
    {
        private const string MutexName = @"Local\GeminiBridgeApp_SingleInstance_v1";
        private const string AppTitle = "GeminiBridge";
        private const string DashboardUrl = "http://127.0.0.1:8788/";
        private const string StatusApiUrl = "http://127.0.0.1:8788/api/status";
        private const string GeminiWebUrl = "https://gemini.google.com/app";
        private const string RunRegKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        private const string RunRegValueName = "GeminiBridge";
        private const string LegacyRunRegValueName = "GeminiBrigde";

        [STAThread]
        static void Main(string[] args)
        {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            bool createdNew;
            using (var mutex = new Mutex(true, MutexName, out createdNew))
            {
                if (!createdNew)
                {
                    // App already running: just open the dashboard window
                    OpenAppWindow(DashboardUrl);
                    return;
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);

                bool silentBoot = false;
                foreach (var a in args)
                {
                    if (string.Equals(a, "--silent", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(a, "--background", StringComparison.OrdinalIgnoreCase))
                    {
                        silentBoot = true;
                    }
                }

                using (var ctx = new BridgeTrayContext(silentBoot))
                {
                    Application.Run(ctx);
                }
            }
        }

        internal static void OpenAppWindow(string url)
        {
            // Try opening as a clean standalone desktop app window via Edge or Chrome --app=
            string[] browsers = new[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Google\Chrome\Application\chrome.exe")
            };

            foreach (var browser in browsers)
            {
                try
                {
                    if (File.Exists(browser))
                    {
                        Process.Start(new ProcessStartInfo
                        {
                            FileName = browser,
                            Arguments = "--app=" + url + " --window-size=1280,820",
                            UseShellExecute = false
                        });
                        return;
                    }
                }
                catch { }
            }

            OpenDefaultBrowser(url);
        }

        internal static void OpenDefaultBrowser(string url)
        {
            try
            {
                Process.Start(new ProcessStartInfo
                {
                    FileName = url,
                    UseShellExecute = true
                });
            }
            catch { }
        }

        internal sealed class BridgeTrayContext : ApplicationContext
        {
            private readonly NotifyIcon _trayIcon;
            private readonly ToolStripMenuItem _statusMenuItem;
            private readonly ToolStripMenuItem _autostartMenuItem;
            private readonly string _projectRoot;
            private readonly string _logPath;
            private readonly object _procLock = new object();
            private Process _bridgeProc;
            private volatile bool _exiting;
            private readonly bool _silentBoot;
            private bool _openedInitialWindow;
            private System.Windows.Forms.Timer _statusTimer;

            public BridgeTrayContext(bool silentBoot)
            {
                _silentBoot = silentBoot;
                _projectRoot = FindProjectRoot();
                _logPath = Path.Combine(_projectRoot, ".agents", "win-app.log");

                Icon appIcon = SystemIcons.Application;
                try
                {
                    string exePath = Application.ExecutablePath;
                    Icon extracted = Icon.ExtractAssociatedIcon(exePath);
                    if (extracted != null) appIcon = extracted;
                }
                catch { }

                _statusMenuItem = new ToolStripMenuItem("Trạng thái: Đang khởi động...") { Enabled = false };
                _autostartMenuItem = new ToolStripMenuItem("Khởi động cùng Windows")
                {
                    CheckOnClick = true,
                    Checked = IsAutostartEnabled()
                };
                _autostartMenuItem.Click += (s, e) => ToggleAutostart(_autostartMenuItem.Checked);

                var menu = new ContextMenuStrip();
                menu.Items.Add(_statusMenuItem);
                menu.Items.Add(new ToolStripSeparator());

                var openAppItem = new ToolStripMenuItem("Mở bảng điều khiển");
                openAppItem.Font = new Font(openAppItem.Font, FontStyle.Bold);
                openAppItem.Click += (s, e) => OpenAppWindow(DashboardUrl);
                menu.Items.Add(openAppItem);

                var openBrowserItem = new ToolStripMenuItem("Mở trên trình duyệt");
                openBrowserItem.Click += (s, e) => OpenDefaultBrowser(DashboardUrl);
                menu.Items.Add(openBrowserItem);

                var copyUrlItem = new ToolStripMenuItem("Sao chép link MCP");
                copyUrlItem.Click += (s, e) => CopyMcpUrlToClipboard();
                menu.Items.Add(copyUrlItem);

                var openGeminiItem = new ToolStripMenuItem("Mở Gemini Web");
                openGeminiItem.Click += (s, e) => OpenDefaultBrowser(GeminiWebUrl);
                menu.Items.Add(openGeminiItem);

                menu.Items.Add(new ToolStripSeparator());
                menu.Items.Add(_autostartMenuItem);

                var restartItem = new ToolStripMenuItem("Khởi động lại GeminiBridge");
                restartItem.Click += (s, e) => RestartBridge();
                menu.Items.Add(restartItem);

                var exitItem = new ToolStripMenuItem("Thoát GeminiBridge");
                exitItem.Click += (s, e) => ExitApp();
                menu.Items.Add(exitItem);

                _trayIcon = new NotifyIcon
                {
                    Icon = appIcon,
                    Text = AppTitle + " — Đang khởi động...",
                    ContextMenuStrip = menu,
                    Visible = true
                };
                _trayIcon.DoubleClick += (s, e) => OpenAppWindow(DashboardUrl);

                _statusTimer = new System.Windows.Forms.Timer { Interval = 5000 };
                _statusTimer.Tick += (s, e) => Task.Run(() => PollStatus());
                _statusTimer.Start();

                Task.Run(() => EnsureBridgeStarted());
            }

            private string FindProjectRoot()
            {
                string exeDir = AppDomain.CurrentDomain.BaseDirectory;
                if (File.Exists(Path.Combine(exeDir, "launcher.mjs"))) return exeDir;
                string cwd = Environment.CurrentDirectory;
                if (File.Exists(Path.Combine(cwd, "launcher.mjs"))) return cwd;
                return exeDir;
            }

            private string FindNodeExe()
            {
                string[] candidates = new[]
                {
                    @"C:\Program Files\nodejs\node.exe",
                    @"C:\Program Files (x86)\nodejs\node.exe",
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\node\node.exe")
                };
                foreach (var c in candidates)
                {
                    if (File.Exists(c)) return c;
                }
                return "node.exe";
            }

            private bool IsDashboardAlive(out string activeHost, out string activeWorkspace)
            {
                activeHost = "";
                activeWorkspace = "";
                try
                {
                    var req = (HttpWebRequest)WebRequest.Create(StatusApiUrl);
                    req.Timeout = 2000;
                    req.ReadWriteTimeout = 2000;
                    req.Method = "GET";
                    using (var resp = (HttpWebResponse)req.GetResponse())
                    {
                        if (resp.StatusCode != HttpStatusCode.OK) return false;
                        using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                        {
                            string json = sr.ReadToEnd();
                            var mUrl = Regex.Match(json, "\"url\"\\s*:\\s*\"([^\"]+)\"");
                            if (mUrl.Success)
                            {
                                try { activeHost = new Uri(mUrl.Groups[1].Value).Host; } catch { }
                            }
                            var mWs = Regex.Match(json, "\"activeWorkspace\"\\s*:\\s*\"([^\"]+)\"");
                            if (mWs.Success) activeWorkspace = mWs.Groups[1].Value;
                        }
                        return true;
                    }
                }
                catch
                {
                    return false;
                }
            }

            private void EnsureBridgeStarted()
            {
                string host, ws;
                if (IsDashboardAlive(out host, out ws))
                {
                    UpdateTrayStatus(true, host, ws);
                    if (!_silentBoot && !_openedInitialWindow)
                    {
                        _openedInitialWindow = true;
                        OpenAppWindow(DashboardUrl);
                    }
                    return;
                }

                if (!File.Exists(Path.Combine(_projectRoot, "launcher.mjs")))
                {
                    ShowBalloon("Không tìm thấy launcher.mjs trong thư mục " + _projectRoot, ToolTipIcon.Error);
                    return;
                }

                StartSupervisedLoop();
            }

            private void StartSupervisedLoop()
            {
                Task.Run(() =>
                {
                    bool firstLaunch = true;
                    while (!_exiting)
                    {
                        try
                        {
                            Directory.CreateDirectory(Path.GetDirectoryName(_logPath));
                            string nodeExe = FindNodeExe();
                            var psi = new ProcessStartInfo
                            {
                                FileName = nodeExe,
                                Arguments = "launcher.mjs",
                                WorkingDirectory = _projectRoot,
                                UseShellExecute = false,
                                CreateNoWindow = true,
                                RedirectStandardOutput = true,
                                RedirectStandardError = true,
                                StandardOutputEncoding = Encoding.UTF8,
                                StandardErrorEncoding = Encoding.UTF8
                            };

                            string curPath = Environment.GetEnvironmentVariable("PATH") ?? "";
                            string cfDir = @"C:\Program Files (x86)\cloudflared";
                            if (Directory.Exists(cfDir) && curPath.IndexOf(cfDir, StringComparison.OrdinalIgnoreCase) < 0)
                            {
                                psi.EnvironmentVariables["PATH"] = cfDir + ";" + curPath;
                            }
                            psi.EnvironmentVariables["BRIDGE_SUPERVISED"] = "1";
                            psi.EnvironmentVariables["BRIDGE_SUPERVISOR_PID"] = Process.GetCurrentProcess().Id.ToString();

                            var proc = new Process { StartInfo = psi };
                            proc.OutputDataReceived += (s, e) => AppendLog(e.Data);
                            proc.ErrorDataReceived += (s, e) => AppendLog(e.Data);

                            lock (_procLock)
                            {
                                if (_exiting) return;
                                _bridgeProc = proc;
                            }

                            proc.Start();
                            proc.BeginOutputReadLine();
                            proc.BeginErrorReadLine();

                            if (firstLaunch)
                            {
                                firstLaunch = false;
                                WaitAndOpenInitialDashboard();
                            }

                            proc.WaitForExit();
                            int code = proc.ExitCode;

                            lock (_procLock)
                            {
                                if (_bridgeProc == proc) _bridgeProc = null;
                            }

                            if (_exiting) return;

                            if (code == 75)
                            {
                                // Clean dashboard reload request
                                Thread.Sleep(400);
                                continue;
                            }

                            UpdateTrayStatus(false, "", "");
                            Thread.Sleep(2500);
                        }
                        catch (Exception ex)
                        {
                            AppendLog("[WinApp Error] " + ex.Message);
                            UpdateTrayStatus(false, "", "");
                            if (_exiting) return;
                            Thread.Sleep(3000);
                        }
                    }
                });
            }

            private void WaitAndOpenInitialDashboard()
            {
                Task.Run(() =>
                {
                    for (int i = 0; i < 40 && !_exiting; i++)
                    {
                        Thread.Sleep(500);
                        string host, ws;
                        if (IsDashboardAlive(out host, out ws))
                        {
                            UpdateTrayStatus(true, host, ws);
                            if (!_silentBoot && !_openedInitialWindow)
                            {
                                _openedInitialWindow = true;
                                OpenAppWindow(DashboardUrl);
                            }
                            else if (_silentBoot)
                            {
                                ShowBalloon("GeminiBridge đang chạy ngầm" + (string.IsNullOrEmpty(host) ? "." : " tại " + host), ToolTipIcon.Info);
                            }
                            return;
                        }
                    }
                });
            }

            private void PollStatus()
            {
                if (_exiting) return;
                string host, ws;
                bool alive = IsDashboardAlive(out host, out ws);
                UpdateTrayStatus(alive, host, ws);
            }

            private void UpdateTrayStatus(bool online, string host, string workspace)
            {
                try
                {
                    string shortText = online
                        ? ("Đang chạy" + (string.IsNullOrEmpty(host) ? "" : " · " + host))
                        : "Chưa kết nối / Đang khởi động";
                    string trayTip = online
                        ? (AppTitle + "\nĐang chạy" + (string.IsNullOrEmpty(host) ? "" : ": " + host))
                        : (AppTitle + "\nĐang khởi động...");
                    if (trayTip.Length > 63) trayTip = trayTip.Substring(0, 63);

                    if (_trayIcon.ContextMenuStrip != null && _trayIcon.ContextMenuStrip.InvokeRequired)
                    {
                        _trayIcon.ContextMenuStrip.BeginInvoke((Action)(() =>
                        {
                            _statusMenuItem.Text = "Trạng thái: " + shortText;
                            _trayIcon.Text = trayTip;
                        }));
                    }
                    else
                    {
                        _statusMenuItem.Text = "Trạng thái: " + shortText;
                        _trayIcon.Text = trayTip;
                    }
                }
                catch { }
            }

            private void CopyMcpUrlToClipboard()
            {
                Task.Run(() =>
                {
                    try
                    {
                        var req = (HttpWebRequest)WebRequest.Create(StatusApiUrl);
                        req.Timeout = 3000;
                        using (var resp = (HttpWebResponse)req.GetResponse())
                        using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                        {
                            string json = sr.ReadToEnd();
                            var m = Regex.Match(json, "\"url\"\\s*:\\s*\"([^\"]+)\"");
                            if (m.Success && !string.IsNullOrEmpty(m.Groups[1].Value))
                            {
                                string mcpUrl = m.Groups[1].Value;
                                var sta = new Thread(() => { try { Clipboard.SetText(mcpUrl); } catch { } });
                                sta.SetApartmentState(ApartmentState.STA);
                                sta.Start();
                                sta.Join(2000);
                                ShowBalloon("Đã sao chép link MCP vào bộ nhớ tạm!", ToolTipIcon.Info);
                                return;
                            }
                        }
                        ShowBalloon("Chưa lấy được link MCP. Hãy đợi cầu nối khởi động xong.", ToolTipIcon.Warning);
                    }
                    catch
                    {
                        ShowBalloon("Cầu nối chưa sẵn sàng để sao chép link MCP.", ToolTipIcon.Warning);
                    }
                });
            }

            private void RestartBridge()
            {
                ShowBalloon("Đang khởi động lại GeminiBridge...", ToolTipIcon.Info);
                Task.Run(() =>
                {
                    KillManagedProcess();
                    Thread.Sleep(500);
                    string host, ws;
                    if (!IsDashboardAlive(out host, out ws))
                    {
                        StartSupervisedLoop();
                    }
                });
            }

            private bool IsAutostartEnabled()
            {
                try
                {
                    using (var key = Registry.CurrentUser.OpenSubKey(RunRegKey, false))
                    {
                        if (key == null) return false;
                        var val = key.GetValue(RunRegValueName) as string;
                        return !string.IsNullOrEmpty(val);
                    }
                }
                catch { return false; }
            }

            private void ToggleAutostart(bool enable)
            {
                try
                {
                    using (var key = Registry.CurrentUser.OpenSubKey(RunRegKey, true))
                    {
                        if (key == null) return;
                        if (enable)
                        {
                            key.DeleteValue(LegacyRunRegValueName, false);
                            key.SetValue(RunRegValueName, "\"" + Application.ExecutablePath + "\" --silent");
                            ShowBalloon("Đã bật tự khởi động cùng Windows (chạy ngầm ở khay hệ thống).", ToolTipIcon.Info);
                        }
                        else
                        {
                            key.DeleteValue(LegacyRunRegValueName, false);
                            key.DeleteValue(RunRegValueName, false);
                            ShowBalloon("Đã tắt tự khởi động cùng Windows.", ToolTipIcon.Info);
                        }
                    }
                }
                catch (Exception ex)
                {
                    ShowBalloon("Không thể đổi cài đặt khởi động cùng Windows: " + ex.Message, ToolTipIcon.Warning);
                }
            }

            private void ShowBalloon(string text, ToolTipIcon icon)
            {
                try
                {
                    _trayIcon.ShowBalloonTip(2500, AppTitle, text, icon);
                }
                catch { }
            }

            private void AppendLog(string line)
            {
                if (string.IsNullOrEmpty(line)) return;
                try
                {
                    File.AppendAllText(_logPath, "[" + DateTime.Now.ToString("HH:mm:ss") + "] " + line + Environment.NewLine, Encoding.UTF8);
                }
                catch { }
            }

            private void KillManagedProcess()
            {
                Process p;
                lock (_procLock)
                {
                    p = _bridgeProc;
                    _bridgeProc = null;
                }
                if (p == null) return;
                try
                {
                    if (!p.HasExited)
                    {
                        var killer = Process.Start(new ProcessStartInfo
                        {
                            FileName = "taskkill.exe",
                            Arguments = "/PID " + p.Id + " /T /F",
                            UseShellExecute = false,
                            CreateNoWindow = true
                        });
                        if (killer != null) killer.WaitForExit(4000);
                    }
                }
                catch { }
            }

            private void ExitApp()
            {
                _exiting = true;
                try { if (_statusTimer != null) _statusTimer.Stop(); } catch { }
                KillManagedProcess();
                _trayIcon.Visible = false;
                _trayIcon.Dispose();
                ExitThread();
            }

            protected override void Dispose(bool disposing)
            {
                if (disposing)
                {
                    _exiting = true;
                    try { if (_statusTimer != null) _statusTimer.Dispose(); } catch { }
                    KillManagedProcess();
                    try { _trayIcon.Visible = false; _trayIcon.Dispose(); } catch { }
                }
                base.Dispose(disposing);
            }
        }
    }
}
