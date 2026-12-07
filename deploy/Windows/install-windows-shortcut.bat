@echo off
setlocal
cd /d "%~dp0"

set SHORTCUT=%USERPROFILE%\Desktop\MEEKA'S ERP.lnk
set TARGET=%~dp0MEEKAS-ERP-Windows.vbs
set WORKDIR=%~dp0

powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=(New-Object -COM WScript.Shell).CreateShortcut('%SHORTCUT%'); $s.TargetPath='%TARGET%'; $s.WorkingDirectory='%WORKDIR%'; $s.WindowStyle=7; $s.Description='Open MEEKA' + [char]39 + 'S ERP'; $s.Save()"

echo MEEKA'S ERP shortcut created on the Desktop.
pause
