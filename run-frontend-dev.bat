@echo off
rem Dev mode with hot reload. .babelrc makes Next skip the native SWC binary that Windows blocks.
cd /d "%~dp0frontend"
if not exist node_modules call npm install
if exist .next rmdir /s /q .next
call npm run dev
