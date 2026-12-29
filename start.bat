@echo off
rem Runs the app from the source code. Installs the libraries the first time.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is needed. Get the LTS version from https://nodejs.org & pause & exit /b 1)
if not exist node_modules\electron\dist\electron.exe (call npm install || (pause & exit /b 1))
start "" node_modules\electron\dist\electron.exe .
