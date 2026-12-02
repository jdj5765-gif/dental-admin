@echo off
cd /d "%~dp0"
if not exist "node_modules\qrcode" goto install_dependencies
if not exist "node_modules\html5-qrcode\html5-qrcode.min.js" goto install_dependencies
goto start_server
:install_dependencies
  call npm ci
  if errorlevel 1 (
    echo QR 패키지 설치에 실패했습니다.
    pause
    exit /b 1
  )
:start_server
start "" http://localhost:3300
node server.js
pause
