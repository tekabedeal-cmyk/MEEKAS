@echo off
setlocal
cd /d "%~dp0"

set SHORTCUT=%USERPROFILE%\Desktop\MOKA GRAND.lnk
set TARGET=%~dp0MOKA-GRAND-Windows.vbs
set WORKDIR=%~dp0

powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=(New-Object -COM WScript.Shell).CreateShortcut('%SHORTCUT%'); $s.TargetPath='%TARGET%'; $s.WorkingDirectory='%WORKDIR%'; $s.WindowStyle=7; $s.Description='Open MOKA GRAND'; $s.Save()"

echo MOKA GRAND shortcut created on the Desktop.
pause
