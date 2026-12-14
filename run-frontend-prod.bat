@echo off
rem Uses the PREBUILT .next folder, so no SWC/native compiler is needed (works under Application Control).
cd /d "%~dp0frontend"
if not exist node_modules call npm install
call npm run start
