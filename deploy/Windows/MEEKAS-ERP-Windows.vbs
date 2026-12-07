Option Explicit

Dim shell, fso, launcherDir, projectDir, pythonExe, setupScript, serverCommand
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

launcherDir = fso.GetParentFolderName(WScript.ScriptFullName)
projectDir = fso.GetParentFolderName(fso.GetParentFolderName(launcherDir))
pythonExe = projectDir & "\.venv\Scripts\python.exe"
setupScript = projectDir & "\setup-windows.bat"

shell.CurrentDirectory = projectDir

If IsServerRunning() Then
    shell.Run "http://127.0.0.1:8000/index.html", 1, False
    WScript.Quit
End If

If Not fso.FileExists(pythonExe) Then
    shell.Run """" & setupScript & """", 1, True
End If

If fso.FileExists(pythonExe) Then
    serverCommand = "cmd /c cd /d """ & projectDir & """ && set GEZI_AUTH_SECRET=change-this-local-server-secret && """ & pythonExe & """ -m uvicorn backend.main:app --host 0.0.0.0 --port 8000"
    shell.Run serverCommand, 0, False
    WScript.Sleep 3000
    shell.Run "http://127.0.0.1:8000/index.html", 1, False
Else
    MsgBox "MEEKA'S ERP could not start because Python setup did not complete.", vbExclamation, "MEEKA'S ERP"
End If

Function IsServerRunning()
    On Error Resume Next
    Dim request
    Set request = CreateObject("WinHttp.WinHttpRequest.5.1")
    request.Open "GET", "http://127.0.0.1:8000/index.html", False
    request.SetTimeouts 500, 500, 500, 500
    request.Send
    IsServerRunning = (Err.Number = 0 And request.Status >= 200 And request.Status < 500)
    Err.Clear
    On Error GoTo 0
End Function
