; Takes our camera away together with the app, but keeps it when a newer version is installed.
; Windows asks for the administrator's yes, and only if the camera was set up.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    IfFileExists "$INSTDIR\resources\camera\Tenkis-MCTuber-Camera.exe" 0 +2
      ExecWait '"$INSTDIR\resources\camera\Tenkis-MCTuber-Camera.exe" remove'
  ${endIf}
!macroend
