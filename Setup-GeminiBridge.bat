@echo off
setlocal
cd /d "%~dp0"
title GeminiBridge - Cai dat nhanh 1-click
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup-new-pc.ps1"
if errorlevel 1 (
  echo.
  echo [!] Co loi trong qua trinh cai dat. Xem thong bao phia tren.
  pause
  exit /b 1
)
echo.
pause
