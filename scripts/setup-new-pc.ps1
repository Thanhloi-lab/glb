$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host '==================================================================' -ForegroundColor Cyan
Write-Host '   GeminiBridge — Cai dat nhanh 1-click cho may tinh Windows moi' -ForegroundColor Cyan
Write-Host '==================================================================' -ForegroundColor Cyan
Write-Host ''

function Refresh-ProcessPath {
  $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $user = [Environment]::GetEnvironmentVariable('Path', 'User')
  $extra = @('C:\Program Files\nodejs', 'C:\Program Files (x86)\cloudflared', 'C:\Program Files\cloudflared')
  $parts = @($extra) + @("$machine;$user" -split ';') | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique
  $env:Path = ($parts -join ';')
}

Refresh-ProcessPath

# 1. Check / Install Node.js 20+
Write-Host '[1/6] Kiem tra Node.js 20+...' -ForegroundColor Yellow
$needNode = $true
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCmd) {
  $major = [int]((node -p "process.versions.node.split('.')[0]") 2>$null)
  if ($major -ge 20) {
    Write-Host "  OK: Node.js $(node -v)" -ForegroundColor Green
    $needNode = $false
  }
}
if ($needNode) {
  Write-Host '  Chua co Node.js 20+. Dang tu dong cai OpenJS.NodeJS.LTS qua winget...'
  winget install --id OpenJS.NodeJS.LTS --exact --accept-package-agreements --accept-source-agreements
  Refresh-ProcessPath
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Khong tim thay node sau khi cai. Hay dong cua so nay va chay lai Setup-GeminiBridge.bat.'
  }
  Write-Host "  Da cai xong Node.js $(node -v)" -ForegroundColor Green
}

# 2. Check / Install Cloudflare cloudflared
Write-Host '[2/6] Kiem tra Cloudflare cloudflared...' -ForegroundColor Yellow
$cfCmd = Get-Command cloudflared -ErrorAction SilentlyContinue
if (-not $cfCmd) {
  Write-Host '  Chua co cloudflared. Dang tu dong cai Cloudflare.cloudflared qua winget...'
  winget install --id Cloudflare.cloudflared --exact --accept-package-agreements --accept-source-agreements
  Refresh-ProcessPath
  $cfCmd = Get-Command cloudflared -ErrorAction SilentlyContinue
}
if ($cfCmd) {
  Write-Host "  OK: $($cfCmd.Source)" -ForegroundColor Green
} else {
  Write-Host '  Canh bao: Chua tim thay cloudflared (van co the chay che do local).' -ForegroundColor DarkYellow
}

# 3. npm install
Write-Host '[3/6] Cai dat thu vien Node (npm install)...' -ForegroundColor Yellow
npm install --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw 'npm install that bai.' }
Write-Host '  OK: Da cai thu vien.' -ForegroundColor Green

# 4. Configure .env if missing
Write-Host '[4/6] Cau hinh file .env...' -ForegroundColor Yellow
$envPath = Join-Path $root '.env'
if (Test-Path $envPath) {
  Write-Host '  Da co san file .env -> giu nguyen cau hinh hien tai.' -ForegroundColor Green
} else {
  Write-Host ''
  $defaultWs = $root
  $wsInput = Read-Host "  Thu muc du an mac dinh (Enter de dung: $defaultWs)"
  if ([string]::IsNullOrWhiteSpace($wsInput)) { $wsInput = $defaultWs }

  Write-Host ''
  Write-Host '  Chon che do link HTTPS cho Gemini Web:'
  Write-Host '    - Neu co ten mien rieng Cloudflare (vd: mcp2.anxin.online), nhap ten mien + Tunnel Token.'
  Write-Host '    - Neu muon dung nhanh khong can tai khoan (trycloudflare.com), chi can bam Enter bo trong.'
  $cfDomain = (Read-Host '  CLOUDFLARE_DOMAIN (Enter de bo qua)').Trim()
  $cfToken = ''
  if ($cfDomain) {
    $cfToken = (Read-Host '  CLOUDFLARE_TUNNEL_TOKEN (chuoi eyJ...)').Trim()
  }

  $lines = @(
    '# GeminiBridge — Native Windows Configuration',
    "WORKSPACE_ROOT=$wsInput",
    'PORT=8787',
    'GUI_PORT=8788',
    'BRIDGE_APPROVAL_POLICY=auto',
    'BRIDGE_DOCKER_DISABLED=0',
    'BRIDGE_CONTAINER_MEMORY=2g',
    'TUNNEL_PROVIDER=cloudflare',
    'DEFAULT_HARNESS=opencode',
    'BRIDGE_EXECUTION_MODE=task_mode',
    'BRIDGE_BATCH_SOFT_DEADLINE_MS=28000',
    'JEV_GATE_MODE=off'
  )
  if ($cfDomain) { $lines += "CLOUDFLARE_DOMAIN=$cfDomain" }
  if ($cfToken) { $lines += "CLOUDFLARE_TUNNEL_TOKEN=$cfToken" }

  Set-Content -Path $envPath -Value ($lines -join "`r`n") -Encoding UTF8
  Write-Host '  OK: Da tao file .env.' -ForegroundColor Green
}

# 5. Build GeminiBridge.exe
Write-Host '[5/6] Dong goi ung dung Windows GeminiBridge.exe...' -ForegroundColor Yellow
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'scripts\build-win-app.ps1')
if ($LASTEXITCODE -ne 0) { throw 'Build GeminiBridge.exe that bai.' }

# 6. Create Desktop & Start Menu shortcuts + Optional Autostart
Write-Host '[6/6] Tao shortcut tren Desktop va Start Menu...' -ForegroundColor Yellow
$exePath = Join-Path $root 'GeminiBridge.exe'
$icoPath = Join-Path $root 'public\favicon.ico'
$wsh = New-Object -ComObject WScript.Shell
$shortcutTargets = @(
  (Join-Path ([Environment]::GetFolderPath('Desktop')) 'GeminiBridge.lnk'),
  (Join-Path ([Environment]::GetFolderPath('Programs')) 'GeminiBridge.lnk')
)
foreach ($lnk in $shortcutTargets) {
  $sc = $wsh.CreateShortcut($lnk)
  $sc.TargetPath = $exePath
  $sc.WorkingDirectory = $root
  $sc.IconLocation = "$icoPath,0"
  $sc.Description = 'GeminiBridge — Ket noi Gemini Web voi may tinh cuc bo'
  $sc.Save()
  Write-Host "  OK: $lnk" -ForegroundColor Green
}

Write-Host ''
$autoChoice = (Read-Host 'Ban co muon GeminiBridge tu khoi dong ngam cung Windows khong? (y/N)').Trim()
if ($autoChoice -match '^(y|yes|co)$') {
  Set-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'GeminiBridge' -Value "`"$exePath`" --silent"
  Write-Host '  Da bat tu khoi dong cung Windows.' -ForegroundColor Green
}

Write-Host ''
Write-Host '==================================================================' -ForegroundColor Green
Write-Host '  HOAN TAT! Dang khoi chay GeminiBridge...' -ForegroundColor Green
Write-Host '==================================================================' -ForegroundColor Green
Write-Host '  Buoc cuoi tren Chrome (chi lam 1 lan):'
Write-Host "    1. Mo chrome://extensions -> Bat Developer mode -> Load unpacked -> chon thu muc:"
Write-Host "       $(Join-Path $root 'chrome-extension')"
Write-Host '    2. Bam "Sao chep link MCP" trong GeminiBridge -> dan vao Custom MCP tren gemini.google.com'
Write-Host ''

Start-Process -FilePath $exePath -WorkingDirectory $root
