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
if not exist "data.db" if "%DENTAL_OWNER_PASSWORD%"=="" (
  echo 첫 실행 전 DENTAL_OWNER_PASSWORD 환경 변수에 12자 이상 비밀번호를 설정하세요.
  pause
  exit /b 1
)
start "" http://localhost:3300
node server.js
pause
