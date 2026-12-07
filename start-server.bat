@echo off
setlocal
cd /d "%~dp0"

set HOST=0.0.0.0
set PORT=8000

if not exist ".venv\Scripts\python.exe" (
    echo Virtual environment not found.
    echo Run setup-windows.bat first.
    pause
    exit /b 1
)

if "%GEZI_AUTH_SECRET%"=="" (
    set GEZI_AUTH_SECRET=change-this-local-server-secret
)

echo Starting MEEKA'S ERP local server...
echo.
echo Open this on the server computer:
echo   http://127.0.0.1:%PORT%/index.html
echo.
echo Open this on other devices on the same Wi-Fi/LAN:
echo   http://SERVER-IP:%PORT%/index.html
echo.
echo To find SERVER-IP, run ipconfig and use the IPv4 Address.
echo Keep this window open while the system is in use.
echo.

".venv\Scripts\python.exe" -m uvicorn backend.main:app --host %HOST% --port %PORT%
pause
