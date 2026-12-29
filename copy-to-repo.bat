@echo off
REM Usage:  copy-to-repo.bat "C:\path\to\your\repo"          copies the files
REM         copy-to-repo.bat "C:\path\to\your\repo" preview  only lists what would change
setlocal
if "%~1"=="" (echo Give the path to your repo. & exit /b 1)
if not exist "%~1\.git" (echo "%~1" is not a git repo. & exit /b 1)
set "SRC=%~dp0"
set "SRC=%SRC:~0,-1%"
set "MODE="
if /I "%~2"=="preview" set "MODE=/L"
robocopy "%SRC%" "%~1" /E %MODE% /R:1 /W:1 /NP /XD .git node_modules .next __pycache__ .venv venv "%SRC%\backend\media" /XF .env .env.local db.sqlite3 *.pyc copy-to-repo.bat
if %ERRORLEVEL% GEQ 8 (echo COPY FAILED & exit /b 1)
echo Done.
exit /b 0
