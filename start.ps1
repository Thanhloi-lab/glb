param(
  [string]$WorkspaceRoot = $env:WORKSPACE_ROOT,
  [string]$DshHome = $env:DSH_HOME,
  [string]$TunnelProvider = $env:TUNNEL_PROVIDER,
  [string]$NgrokDomain = $env:NGROK_DOMAIN,
  [string]$TailscaleDomain = $env:TAILSCALE_DOMAIN,
  [string]$ApprovalPolicy = $env:BRIDGE_APPROVAL_POLICY,
  [int]$Port = 8787,
  [switch]$NoOpen
)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

if (!(Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "[!] Node.js 20+ is required. Install LTS from https://nodejs.org" -ForegroundColor Red
  exit 1
}

if (!(Test-Path (Join-Path $PSScriptRoot 'node_modules\@modelcontextprotocol\sdk\package.json'))) {
  Write-Host "[1/2] First-time setup: installing MCP SDK dependency..."
  & npm install --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw "npm install failed with exit code $LASTEXITCODE" }
}

if ($WorkspaceRoot) {
  if (!(Test-Path -LiteralPath $WorkspaceRoot)) {
    New-Item -ItemType Directory -Path $WorkspaceRoot -Force | Out-Null
  }
  $env:WORKSPACE_ROOT = (Resolve-Path -LiteralPath $WorkspaceRoot).Path
}
if ($DshHome -and (Test-Path -LiteralPath $DshHome)) {
  $env:DSH_HOME = (Resolve-Path -LiteralPath $DshHome).Path
}
if ($TunnelProvider) { $env:TUNNEL_PROVIDER = $TunnelProvider }
if ($NgrokDomain) { $env:NGROK_DOMAIN = $NgrokDomain }
if ($TailscaleDomain) { $env:TAILSCALE_DOMAIN = $TailscaleDomain }
if ($ApprovalPolicy) { $env:BRIDGE_APPROVAL_POLICY = $ApprovalPolicy }
$env:PORT = [string]$Port
$env:BRIDGE_SUPERVISED = '1'
$env:BRIDGE_SUPERVISOR_PID = [string]$PID

$openArg = if ($NoOpen) { @() } else { @('--open') }
while ($true) {
  & node (@((Join-Path $PSScriptRoot 'launcher.mjs')) + $openArg)
  $openArg = @()
  if ($LASTEXITCODE -eq 75) {
    Write-Host "[Supervisor] Restarting launcher.mjs in place..."
    continue
  }
  exit $LASTEXITCODE
}
