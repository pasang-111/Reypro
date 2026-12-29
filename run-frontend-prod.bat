@echo off
rem Fast mode for everyday use: build once, then every page loads ready-made.
rem (run-frontend-dev.bat compiles each page on its first visit, which is why it feels slow.)
cd /d "%~dp0frontend"
if not exist node_modules call npm install
call npm run build
if errorlevel 1 (
  echo Build failed. Using the last successful build if there is one.
)
call npm run start
