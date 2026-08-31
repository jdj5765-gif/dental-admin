@echo off
cd /d "%~dp0"
start "" http://localhost:3300
node server.js
pause
