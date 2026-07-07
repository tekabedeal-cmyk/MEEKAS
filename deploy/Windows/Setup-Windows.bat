@echo off
setlocal
set SCRIPT_DIR=%~dp0
cd /d "%SCRIPT_DIR%..\.."

where py >nul 2>nul
if %errorlevel%==0 (
    py -3 deploy\installer_wizard.py --platform windows --project-dir "%CD%"
) else (
    python deploy\installer_wizard.py --platform windows --project-dir "%CD%"
)

if errorlevel 1 pause
