package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

const (
	Version           = "1.4.0"
	DefaultPort       = 8787
	DefaultGuiPort    = 8788
	DefaultProject    = `.`
	DefaultTailscale  = ""
	MaxRunnerLogBytes = 10 * 1024 * 1024
)

type rotatingLogWriter struct {
	mu      sync.Mutex
	path    string
	file    *os.File
	written int64
}

func openRotatingLog(path string) (*rotatingLogWriter, error) {
	if info, err := os.Stat(path); err == nil && info.Size() >= MaxRunnerLogBytes {
		_ = os.Remove(path + ".1")
		_ = os.Rename(path, path+".1")
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return nil, err
	}
	var sz int64
	if info, err := f.Stat(); err == nil {
		sz = info.Size()
	}
	return &rotatingLogWriter{path: path, file: f, written: sz}, nil
}

func (w *rotatingLogWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.file == nil {
		return len(p), nil
	}
	if w.written+int64(len(p)) > MaxRunnerLogBytes {
		_ = w.file.Close()
		_ = os.Remove(w.path + ".1")
		_ = os.Rename(w.path, w.path+".1")
		if nf, err := os.OpenFile(w.path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644); err == nil {
			w.file = nf
			w.written = 0
		} else {
			w.file = nil
			return len(p), nil
		}
	}
	n, err := w.file.Write(p)
	w.written += int64(n)
	return n, err
}

type ServerStatus struct {
	Status          string `json:"status"`
	Name            string `json:"name"`
	Root            string `json:"root"`
	ActiveWorkspace string `json:"activeWorkspace"`
	Url             string `json:"url"`
	Port            int    `json:"port"`
	GuiPort         int    `json:"guiPort"`
	Tunnel          struct {
		Status string `json:"status"`
	} `json:"tunnel"`
}

func printBanner() {
	fmt.Println("==================================================================")
	fmt.Printf("           COMPUTER MCP RUNNER (v%s) - Windows\n", Version)
	fmt.Println("       Secure Local Workspace & Cloud-Agent IDE Bridge")
	fmt.Println("==================================================================")
}

func parseRegQueryOutput(out, name string) string {
	lines := strings.Split(out, "\n")
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if !strings.HasPrefix(trimmed, name) || len(trimmed) <= len(name) {
			continue
		}
		sep := trimmed[len(name)]
		if sep != ' ' && sep != '\t' {
			continue
		}
		rest := strings.TrimSpace(trimmed[len(name):])
		for _, regType := range []string{"REG_EXPAND_SZ", "REG_MULTI_SZ", "REG_SZ", "REG_DWORD", "REG_QWORD"} {
			if strings.HasPrefix(rest, regType) {
				val := strings.TrimSpace(rest[len(regType):])
				return val
			}
		}
	}
	return ""
}

func queryUserReg(name string) string {
	cmd := exec.Command("reg", "query", `HKCU\Environment`, "/v", name)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, err := cmd.Output()
	if err != nil {
		return ""
	}
	return parseRegQueryOutput(string(out), name)
}

func setUserReg(name, value string) {
	cmd := exec.Command("reg", "add", `HKCU\Environment`, "/v", name, "/t", "REG_SZ", "/d", value, "/f")
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	_ = cmd.Run()
}

func findNode() (string, error) {
	if p, err := exec.LookPath("node"); err == nil {
		return p, nil
	}
	candidates := []string{
		`C:\Program Files\nodejs\node.exe`,
		`C:\Program Files (x86)\nodejs\node.exe`,
		filepath.Join(os.Getenv("LOCALAPPDATA"), `Programs\node\node.exe`),
	}
	for _, c := range candidates {
		if fi, err := os.Stat(c); err == nil && !fi.IsDir() {
			return c, nil
		}
	}
	return "", fmt.Errorf("node.exe not found in PATH or standard Program Files locations")
}

func findProjectRoot(custom string) (string, error) {
	if custom != "" {
		if fi, err := os.Stat(filepath.Join(custom, "launcher.mjs")); err == nil && !fi.IsDir() {
			return filepath.Abs(custom)
		}
	}
	// Check directory of the running executable
	if exe, err := os.Executable(); err == nil {
		exeDir := filepath.Dir(exe)
		if fi, err := os.Stat(filepath.Join(exeDir, "launcher.mjs")); err == nil && !fi.IsDir() {
			return filepath.Abs(exeDir)
		}
	}
	// Check current working directory
	if cwd, err := os.Getwd(); err == nil {
		if fi, err := os.Stat(filepath.Join(cwd, "launcher.mjs")); err == nil && !fi.IsDir() {
			return filepath.Abs(cwd)
		}
	}
	// Check default project directory
	if fi, err := os.Stat(filepath.Join(DefaultProject, "launcher.mjs")); err == nil && !fi.IsDir() {
		return filepath.Abs(DefaultProject)
	}
	return "", fmt.Errorf("could not locate Computer MCP project directory (launcher.mjs missing)")
}

func ensureSecret() string {
	if sec := os.Getenv("BRIDGE_SECRET"); len(sec) == 64 {
		return sec
	}
	if sec := queryUserReg("BRIDGE_SECRET"); len(sec) == 64 {
		_ = os.Setenv("BRIDGE_SECRET", sec)
		return sec
	}
	bytes := make([]byte, 32)
	_, _ = rand.Read(bytes)
	sec := hex.EncodeToString(bytes)
	setUserReg("BRIDGE_SECRET", sec)
	_ = os.Setenv("BRIDGE_SECRET", sec)
	return sec
}

func checkStatus(guiPort int) {
	url := fmt.Sprintf("http://127.0.0.1:%d/api/status", guiPort)
	client := &http.Client{Timeout: 3 * time.Second}
	resp, err := client.Get(url)
	if err != nil {
		fmt.Printf("[-] Computer MCP is OFFLINE (cannot reach %s)\n", url)
		fmt.Println("    Run ComputerMCP.exe to start the server.")
		os.Exit(1)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		fmt.Printf("[-] Server returned HTTP %d at %s\n", resp.StatusCode, url)
		os.Exit(1)
	}

	var status ServerStatus
	if err := json.NewDecoder(resp.Body).Decode(&status); err != nil {
		fmt.Println("[+] Server is online, but returned unrecognized JSON.")
		os.Exit(0)
	}

	fmt.Println("[+] Computer MCP is ONLINE!")
	fmt.Printf("    Status:           %s\n", status.Status)
	fmt.Printf("    Active Workspace: %s (%s)\n", status.ActiveWorkspace, status.Root)
	fmt.Printf("    Tunnel Status:    %s\n", status.Tunnel.Status)
	fmt.Printf("    Dashboard URL:    http://127.0.0.1:%d/\n", guiPort)
	if status.Url != "" {
		fmt.Printf("    Gemini MCP URL:   %s\n", status.Url)
	}
	for _, comp := range []struct {
		Label string
		Url   string
	}{
		{"S22 MCP (:8807)", "http://127.0.0.1:8807/"},
		{"Note MCP (:8797)", "http://127.0.0.1:8797/"},
	} {
		if cResp, cErr := client.Get(comp.Url); cErr == nil {
			cResp.Body.Close()
			if cResp.StatusCode == http.StatusOK {
				fmt.Printf("    Companion:        %s ONLINE\n", comp.Label)
			}
		}
	}
	os.Exit(0)
}

func openBrowser(url string) {
	cmd := exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	_ = cmd.Start()
}

func autoOpenDashboard(guiPort int, stopChan <-chan struct{}) {
	url := fmt.Sprintf("http://127.0.0.1:%d/", guiPort)
	statusUrl := fmt.Sprintf("http://127.0.0.1:%d/api/status", guiPort)
	client := &http.Client{Timeout: 1 * time.Second}

	for i := 0; i < 40; i++ {
		select {
		case <-stopChan:
			return
		default:
		}
		time.Sleep(500 * time.Millisecond)
		resp, err := client.Get(statusUrl)
		if err == nil && resp.StatusCode == http.StatusOK {
			resp.Body.Close()
			fmt.Printf("[Runner] Dashboard ready. Opening in browser: %s\n", url)
			openBrowser(url)
			return
		}
		if resp != nil {
			resp.Body.Close()
		}
	}
}

func hasConsoleWindow() bool {
	kernel32 := syscall.NewLazyDLL("kernel32.dll")
	getConsoleWindow := kernel32.NewProc("GetConsoleWindow")
	hwnd, _, _ := getConsoleWindow.Call()
	return hwnd != 0
}

func hideConsoleWindow() {
	kernel32 := syscall.NewLazyDLL("kernel32.dll")
	user32 := syscall.NewLazyDLL("user32.dll")
	getConsoleWindow := kernel32.NewProc("GetConsoleWindow")
	showWindow := user32.NewProc("ShowWindow")

	hwnd, _, _ := getConsoleWindow.Call()
	if hwnd != 0 {
		showWindow.Call(hwnd, 0) // SW_HIDE = 0
	}
}

func isServerAlreadyRunning(port, guiPort int) bool {
	probe := &http.Client{Timeout: 2 * time.Second}
	if resp, err := probe.Get(fmt.Sprintf("http://127.0.0.1:%d/api/status", guiPort)); err == nil {
		ok := resp.StatusCode == http.StatusOK
		resp.Body.Close()
		if ok {
			return true
		}
	}
	if conn, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", port), 800*time.Millisecond); err == nil {
		_ = conn.Close()
		return true
	}
	return false
}

func waitForEnterOnExit() {
	// If run by double clicking in explorer, stdout is a pipe or console that closes on exit.
	// Prompt so the user can see error messages.
	fmt.Print("\nPress Enter to exit...")
	var b [1]byte
	_, _ = os.Stdin.Read(b[:])
}

func resolveEffectiveDshHome(configured string, projectRoot string, candidates []string) string {
	hasDshRuntime := func(dir string) bool {
		if dir == "" {
			return false
		}
		if fi, err := os.Stat(filepath.Join(dir, "node_modules", "@deepseek-ai", "dsh-app-boot", "lib", "index.js")); err == nil && !fi.IsDir() {
			return true
		}
		if fi, err := os.Stat(filepath.Join(dir, "node_modules", "@deepseek-ai", "dsh", "package.json")); err == nil && !fi.IsDir() {
			return true
		}
		fi, err := os.Stat(filepath.Join(dir, "tsconfig.json"))
		return err == nil && !fi.IsDir()
	}
	base := strings.ToLower(filepath.Base(strings.TrimRight(configured, `\/`)))
	isLegacyDefault := base == "deepseek_harness" || base == "deepseek-harness"
	if !isLegacyDefault && hasDshRuntime(configured) {
		return configured
	}
	for _, cand := range candidates {
		if hasDshRuntime(cand) {
			return cand
		}
	}
	if hasDshRuntime(configured) {
		return configured
	}
	if configured != "" {
		if fi, err := os.Stat(configured); err == nil && fi.IsDir() {
			return configured
		}
	}
	return projectRoot
}

func detectTailscaleDomain() string {
	if d := os.Getenv("TAILSCALE_DOMAIN"); d != "" {
		return d
	}
	if d := queryUserReg("TAILSCALE_DOMAIN"); d != "" {
		return d
	}
	tsBin := os.Getenv("TAILSCALE_BIN")
	if tsBin == "" {
		tsBin = filepath.Join(os.Getenv("ProgramFiles"), "Tailscale", "tailscale.exe")
	}
	if _, err := os.Stat(tsBin); err == nil {
		cmd := exec.Command(tsBin, "status", "--json")
		cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
		if out, err := cmd.Output(); err == nil {
			var tsStatus struct {
				Self struct {
					DNSName string `json:"DNSName"`
				} `json:"Self"`
			}
			if err := json.Unmarshal(out, &tsStatus); err == nil && tsStatus.Self.DNSName != "" {
				domain := strings.TrimSuffix(tsStatus.Self.DNSName, ".")
				setUserReg("TAILSCALE_DOMAIN", domain)
				return domain
			}
		}
	}
	return DefaultTailscale
}

func main() {
	var (
		flagOpen     = flag.Bool("open", true, "Open dashboard in default browser when server is ready")
		flagNoOpen   = flag.Bool("no-open", false, "Do not open browser on startup")
		flagStatus   = flag.Bool("status", false, "Check if server is currently running and print status")
		flagPort     = flag.Int("port", DefaultPort, "MCP Bridge listen port")
		flagGuiPort  = flag.Int("gui-port", DefaultGuiPort, "GUI Dashboard listen port")
		flagWs       = flag.String("workspace", "", "Target project workspace directory")
		flagPolicy   = flag.String("policy", "", "Approval policy (auto, read_auto, manual)")
		flagHeadless = flag.Bool("headless", false, "Run in background without console window")
	)

	flag.Usage = func() {
		printBanner()
		fmt.Println("Usage: ComputerMCP.exe [options]")
		fmt.Println("\nOptions:")
		flag.PrintDefaults()
		fmt.Println("\nExamples:")
		fmt.Println("  ComputerMCP.exe                   Start server & open dashboard in browser")
		fmt.Println("  ComputerMCP.exe --no-open         Start server without opening browser")
		fmt.Println("  ComputerMCP.exe --status          Check live server status and exit")
		fmt.Println("  ComputerMCP.exe --port 8787       Run with custom bridge port")
	}

	flag.Parse()

	if *flagStatus {
		checkStatus(*flagGuiPort)
		return
	}

	if *flagHeadless {
		hideConsoleWindow()
	}

	printBanner()

	// Single-instance guard: a second launch must never fight for the ports and crash-loop on EADDRINUSE.
	if isServerAlreadyRunning(*flagPort, *flagGuiPort) {
		fmt.Printf("[+] Computer MCP is already running (dashboard http://127.0.0.1:%d/).\n", *flagGuiPort)
		fmt.Println("    Not starting a second copy. Close this window; the running server is unaffected.")
		if *flagOpen && !*flagNoOpen && !*flagHeadless {
			openBrowser(fmt.Sprintf("http://127.0.0.1:%d/", *flagGuiPort))
		}
		if !*flagHeadless && hasConsoleWindow() {
			time.Sleep(6 * time.Second)
		}
		os.Exit(0)
	}

	nodePath, err := findNode()
	if err != nil {
		fmt.Printf("[-] Error: %v\n", err)
		fmt.Println("    Please install Node.js from https://nodejs.org or ensure node.exe is in PATH.")
		waitForEnterOnExit()
		os.Exit(1)
	}

	projectRoot, err := findProjectRoot(*flagWs)
	if err != nil {
		fmt.Printf("[-] Error: %v\n", err)
		waitForEnterOnExit()
		os.Exit(1)
	}

	if *flagWs != "" {
		if absWs, wsErr := filepath.Abs(*flagWs); wsErr == nil {
			if fi, stErr := os.Stat(absWs); stErr == nil && fi.IsDir() {
				_ = os.Setenv("WORKSPACE_ROOT", absWs)
			}
		}
	} else if os.Getenv("WORKSPACE_ROOT") == "" {
		userWs := queryUserReg("WORKSPACE_ROOT")
		if userWs != "" {
			if fi, stErr := os.Stat(userWs); stErr == nil && fi.IsDir() {
				_ = os.Setenv("WORKSPACE_ROOT", userWs)
			}
		}
		if os.Getenv("WORKSPACE_ROOT") == "" {
			ctrlWs := filepath.Join(projectRoot, "ControlWorkspace")
			if fi, stErr := os.Stat(ctrlWs); stErr == nil && fi.IsDir() {
				_ = os.Setenv("WORKSPACE_ROOT", ctrlWs)
			} else {
				_ = os.Setenv("WORKSPACE_ROOT", projectRoot)
			}
		}
	}

	secret := ensureSecret()

	tailscaleDomain := detectTailscaleDomain()
	if tailscaleDomain != "" {
		_ = os.Setenv("TAILSCALE_DOMAIN", tailscaleDomain)
	}

	ngrokDomain := os.Getenv("NGROK_DOMAIN")
	if ngrokDomain == "" {
		ngrokDomain = queryUserReg("NGROK_DOMAIN")
		if ngrokDomain != "" {
			_ = os.Setenv("NGROK_DOMAIN", ngrokDomain)
		}
	}

	dshHome := os.Getenv("DSH_HOME")
	if dshHome == "" {
		dshHome = queryUserReg("DSH_HOME")
	}
	dshHome = resolveEffectiveDshHome(dshHome, projectRoot, []string{`./workspace\Deepseek_harness_v022`, `./workspace\Deepseek-harness-v022`, `./workspace\Deepseek-harness`, `./workspace\Deepseek_harness`})
	_ = os.Setenv("DSH_HOME", dshHome)

	tunnelProvider := os.Getenv("TUNNEL_PROVIDER")
	if tunnelProvider == "" {
		tunnelProvider = queryUserReg("TUNNEL_PROVIDER")
	}
	if tunnelProvider == "" {
		if tailscaleDomain != "" {
			tunnelProvider = "tailscale"
		} else if ngrokDomain != "" {
			tunnelProvider = "ngrok"
		} else {
			tunnelProvider = "local"
		}
	} else if tunnelProvider == "tailscale" && tailscaleDomain == "" {
		fmt.Println("[!] Tailscale is not installed or signed in yet — falling back to Local/LAN mode.")
		fmt.Println("    Sign in to Tailscale and restart ComputerMCP.exe anytime to enable Cloud HTTPS Funnel.")
		tunnelProvider = "local"
	}
	_ = os.Setenv("TUNNEL_PROVIDER", tunnelProvider)

	dockerDisabled := os.Getenv("BRIDGE_DOCKER_DISABLED")
	if dockerDisabled == "" {
		dockerDisabled = queryUserReg("BRIDGE_DOCKER_DISABLED")
	}
	if dockerDisabled == "" {
		if _, lookErr := exec.LookPath("docker"); lookErr != nil {
			desktopExe := filepath.Join(os.Getenv("ProgramFiles"), "Docker", "Docker", "Docker Desktop.exe")
			if _, stErr := os.Stat(desktopExe); stErr != nil {
				dockerDisabled = "1"
			}
		}
	}
	if dockerDisabled != "" {
		_ = os.Setenv("BRIDGE_DOCKER_DISABLED", dockerDisabled)
	}

	if *flagPolicy != "" {
		_ = os.Setenv("BRIDGE_APPROVAL_POLICY", *flagPolicy)
	} else if os.Getenv("BRIDGE_APPROVAL_POLICY") == "" {
		_ = os.Setenv("BRIDGE_APPROVAL_POLICY", "auto")
	}

	_ = os.Setenv("PORT", strconv.Itoa(*flagPort))
	_ = os.Setenv("GUI_PORT", strconv.Itoa(*flagGuiPort))
	_ = os.Setenv("BRIDGE_SUPERVISED", "1")
	_ = os.Setenv("BRIDGE_SUPERVISOR_PID", strconv.Itoa(os.Getpid()))

	shownDomain := tailscaleDomain
	if tunnelProvider == "ngrok" && ngrokDomain != "" {
		shownDomain = ngrokDomain
	} else if tunnelProvider == "local" || shownDomain == "" {
		shownDomain = fmt.Sprintf("127.0.0.1:%d (Local/LAN mode)", *flagPort)
	}

	fmt.Printf("[+] Node Runtime:     %s\n", nodePath)
	fmt.Printf("[+] Project Root:     %s\n", projectRoot)
	fmt.Printf("[+] Bridge Port:      %d\n", *flagPort)
	fmt.Printf("[+] Dashboard Port:   %d (http://127.0.0.1:%d/)\n", *flagGuiPort, *flagGuiPort)
	fmt.Printf("[+] Tunnel Endpoint:  %s\n", shownDomain)
	fmt.Printf("[+] 24/7 Secret:      %s...%s\n", secret[:8], secret[56:])
	fmt.Println("[+] Supervisor Mode:  Resilient (Code 75 in-place reload & auto-recovery enabled)")
	fmt.Println("------------------------------------------------------------------")

	stopBrowserChan := make(chan struct{})
	if *flagOpen && !*flagNoOpen {
		go autoOpenDashboard(*flagGuiPort, stopBrowserChan)
	}

	sigChan := make(chan os.Signal, 1)
	signal.Notify(sigChan, os.Interrupt, syscall.SIGTERM)

	// Persistent log: every launcher line and every exit reason survives a closed console window.
	logOut, logErr := io.Writer(os.Stdout), io.Writer(os.Stderr)
	logf := func(format string, args ...any) { fmt.Printf(format, args...) }
	if exe, err := os.Executable(); err == nil {
		logDir := filepath.Join(filepath.Dir(exe), "logs")
		_ = os.MkdirAll(logDir, 0o755)
		logPath := filepath.Join(logDir, "runner.log")
		if lf, err := openRotatingLog(logPath); err == nil {
			logOut, logErr = io.MultiWriter(os.Stdout, lf), io.MultiWriter(os.Stderr, lf)
			logf = func(format string, args ...any) {
				line := fmt.Sprintf(format, args...)
				fmt.Print(line)
				_, _ = lf.Write([]byte(time.Now().Format("2006-01-02 15:04:05 ") + strings.TrimLeft(line, "\r\n")))
			}
			logf("[Supervisor] ComputerMCP.exe v%s started (pid %d)\n", Version, os.Getpid())
		}
	}

	const createNoWindow = 0x08000000
	lastExitCode := -1

	for {
		if lastExitCode != 75 && isServerAlreadyRunning(*flagPort, *flagGuiPort) {
			logf("[Supervisor] Active Computer MCP detected on :%d/:%d. Exiting duplicate supervisor cleanly.\n", *flagPort, *flagGuiPort)
			os.Exit(0)
		}

		runHidden := *flagHeadless || !hasConsoleWindow()
		cmd := exec.Command(nodePath, "launcher.mjs")
		cmd.Dir = projectRoot
		if runHidden {
			cmd.Stdin = nil
			cmd.SysProcAttr = &syscall.SysProcAttr{
				HideWindow:    true,
				CreationFlags: createNoWindow,
			}
		} else {
			cmd.Stdin = os.Stdin
		}
		cmd.Stdout = logOut
		cmd.Stderr = logErr
		cmd.Env = os.Environ()

		startedAt := time.Now()
		if err := cmd.Start(); err != nil {
			logf("[-] Failed to start launcher.mjs: %v\n", err)
			time.Sleep(3 * time.Second)
			continue
		}
		logf("[Supervisor] launcher.mjs started (pid %d, hidden=%v)\n", cmd.Process.Pid, runHidden)

		done := make(chan error, 1)
		go func() {
			done <- cmd.Wait()
		}()

		select {
		case sig := <-sigChan:
			logf("\n[Supervisor] Received signal %v. Stopping server cleanly...\n", sig)
			close(stopBrowserChan)
			if cmd.Process != nil {
				_ = cmd.Process.Signal(os.Interrupt)
				select {
				case <-done:
				case <-time.After(3 * time.Second):
					tk := exec.Command("taskkill", "/PID", strconv.Itoa(cmd.Process.Pid), "/T", "/F")
					tk.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
					_ = tk.Run()
					_ = cmd.Process.Kill()
				}
			}
			os.Exit(0)

		case waitErr := <-done:
			close(stopBrowserChan)
			exitCode := 0
			if waitErr != nil {
				if exitErr, ok := waitErr.(*exec.ExitError); ok {
					exitCode = exitErr.ExitCode()
				} else {
					exitCode = 1
				}
			}
			lastExitCode = exitCode
			uptime := time.Since(startedAt).Round(time.Second)

			// Ctrl+C reaches both this process and the child; give the signal a moment so an intentional stop is never "recovered".
			if exitCode != 75 {
				select {
				case sig := <-sigChan:
					logf("\n[Supervisor] Received signal %v after launcher exit. Stopping.\n", sig)
					os.Exit(0)
				case <-time.After(1200 * time.Millisecond):
				}
				if isServerAlreadyRunning(*flagPort, *flagGuiPort) {
					logf("\n[Supervisor] Another Computer MCP instance owns :%d/:%d after exit code %d. Exiting duplicate supervisor.\n", *flagPort, *flagGuiPort, exitCode)
					os.Exit(0)
				}
			}

			if exitCode == 75 {
				logf("\n[Supervisor] Dashboard requested restart (Code 75) after %s. Restarting launcher.mjs in place...\n", uptime)
				stopBrowserChan = make(chan struct{})
				time.Sleep(400 * time.Millisecond)
				continue
			}

			if exitCode != 0 {
				logf("\n[Supervisor] launcher.mjs exited with code %d after %s. Auto-recovering in 3s...\n", exitCode, uptime)
				stopBrowserChan = make(chan struct{})
				time.Sleep(3 * time.Second)
				continue
			}

			// A clean exit 0 must not silently end the supervisor: the server should stay up.
			logf("\n[Supervisor] launcher.mjs exited with code 0 after %s. Restarting in 3s to keep the server online...\n", uptime)
			stopBrowserChan = make(chan struct{})
			time.Sleep(3 * time.Second)
			continue
		}
	}
}
