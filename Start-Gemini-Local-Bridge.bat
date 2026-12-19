@echo off
setlocal
cd /d "%~dp0"
title Gemini Local Bridge (GLB) - Cloud-to-Local MCP Framework

echo ==================================================================
echo   Gemini Local Bridge (GLB) - Cloud Gemini ^<-^> Local Computer
echo ==================================================================

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [!] Node.js 20 or newer is required, and was not found on this PC.
  echo     Opening https://nodejs.org so you can install the LTS version...
  start "" "https://nodejs.org"
  echo.
  pause
  exit /b 1
)

for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node.split('.')[0]"') do set NODE_MAJOR=%%v
if %NODE_MAJOR% LSS 20 (
  echo.
  echo [!] Node.js v20+ is required ^(detected v%NODE_MAJOR%^).
  echo     Please update Node.js LTS from https://nodejs.org
  start "" "https://nodejs.org"
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\@modelcontextprotocol\sdk\package.json" (
  echo.
  echo [1/2] First-time setup: installing MCP SDK dependency...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo [!] npm install failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

set BRIDGE_SUPERVISED=1
set AUTO_OPEN_FLAG=--open

:loop
echo.
echo [2/2] Starting Gemini Local Bridge ^(Dashboard: http://127.0.0.1:8788^)...
node launcher.mjs %AUTO_OPEN_FLAG%
set EXIT_CODE=%ERRORLEVEL%
set AUTO_OPEN_FLAG=

if "%EXIT_CODE%"=="75" (
  echo [Supervisor] Reloading Gemini Local Bridge after dashboard settings change...
  goto loop
)

if not "%EXIT_CODE%"=="0" (
  echo.
  echo [!] Server exited with code %EXIT_CODE%.
  pause
  exit /b %EXIT_CODE%
)
