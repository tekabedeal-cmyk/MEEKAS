@echo off
setlocal
cd /d "%~dp0"

echo Setting up MEEKA'S ERP for Windows...

where py >nul 2>nul
if %errorlevel%==0 (
    py -3 -m venv .venv
) else (
    python -m venv .venv
)

if not exist ".venv\Scripts\python.exe" (
    echo Could not create the Python virtual environment.
    echo Install Python 3.11 or newer from https://www.python.org/downloads/
    pause
    exit /b 1
)

".venv\Scripts\python.exe" -m pip install --upgrade pip
".venv\Scripts\python.exe" -m pip install -r requirements.txt

echo.
echo Setup complete. Run start-server.bat on the server computer.
pause
