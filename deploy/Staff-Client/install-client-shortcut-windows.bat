@echo off
setlocal

set /p SERVER_IP=Enter the server computer IP address, for example 192.168.1.25: 
set SHORTCUT=%USERPROFILE%\Desktop\MOKA GRAND.url

if "%SERVER_IP%"=="" (
    echo Server IP is required.
    pause
    exit /b 1
)

(
    echo [InternetShortcut]
    echo URL=http://%SERVER_IP%:8000/index.html
) > "%SHORTCUT%"

echo MOKA GRAND client shortcut created on the Desktop.
pause
