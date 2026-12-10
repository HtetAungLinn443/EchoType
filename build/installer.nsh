; Custom NSIS hook for EchoType.
; Replaces the "EchoType is running. Click OK to close it." prompt with a forced close,
; so updates install without the user having to quit from the system tray.
; /T also stops child processes (llama-server, the Python backends).

!macro customCheckAppRunning
  DetailPrint "Closing running EchoType..."
  nsExec::Exec 'taskkill /F /T /IM "${APP_EXECUTABLE_FILENAME}"'
  Pop $0
  Sleep 1000
!macroend
