@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 22.13+ is required. & pause & exit /b 1)
if not exist "desktop\node_modules\electron\dist\electron.exe" (
  call npm ci --prefix desktop --ignore-scripts --no-fund
  if errorlevel 1 (pause & exit /b 1)
  node desktop\node_modules\electron\install.js
  if errorlevel 1 (pause & exit /b 1)
)
start "" "%CD%\desktop\node_modules\electron\dist\electron.exe" "%CD%\desktop\standby.cjs" --settings
if errorlevel 1 pause
