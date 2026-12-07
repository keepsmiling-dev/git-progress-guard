@echo off
setlocal
cd /d "%~dp0"

echo ==========================================
echo  GitProgressGuard - one click start
echo ==========================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found.
  echo         Install Node.js 22.18+ or 24.12+ from https://nodejs.org/
  echo.
  pause
  exit /b 1
)

for /f "delims=" %%v in ('node --version') do set NODE_VERSION=%%v
echo [INFO] Node.js %NODE_VERSION%

echo.
echo [1/2] Checking dependencies...
if not exist "node_modules" (
  echo       Installing root dependencies...
  call npm install
  if errorlevel 1 goto :failed
)
if not exist "client\node_modules" (
  echo       Installing client dependencies...
  call npm --prefix client install
  if errorlevel 1 goto :failed
)

echo.
echo [2/2] Building frontend and starting server...
echo       First start may take a while.
echo       Press Ctrl+C to stop.
echo.
call npm run start
if errorlevel 1 goto :failed

pause
exit /b 0

:failed
echo.
echo [ERROR] Startup failed. Check the messages above.
echo.
pause
exit /b 1
