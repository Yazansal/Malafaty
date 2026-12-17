; Tauri runs this hook after the user commits to installation and before it
; writes the new executable, uninstaller, shortcuts or file associations.
!macro NSIS_HOOK_PREINSTALL
  ReadRegStr $0 HKCU "${MALAFATY_V2_KEY}" "DisplayName"
  ReadRegStr $1 HKCU "${MALAFATY_V2_KEY}" "InstallLocation"
  ${If} $0 != ""
  ${OrIf} $1 != ""
    InitPluginsDir
    File "/oname=$PLUGINSDIR\migrate-v2.ps1" "${TAURIDIR}\integration\migrate-v2.ps1"
    File "/oname=$PLUGINSDIR\runtime.index" "${TAURIDIR}\integration\generated\runtime.index"
    migrate_v2_retry:
      DetailPrint "Checking Malafaty V2 and saving reusable tools..."
      ; The Tauri installer is 32-bit. Use native PowerShell to inspect x64 processes.
      StrCpy $2 "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
      IfFileExists "$2" +2
        StrCpy $2 "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
      nsExec::ExecToStack '"$2" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\migrate-v2.ps1" -Destination "$INSTDIR\." -Registration "${MALAFATY_V2_KEY}"'
      Pop $0
      Pop $1
      ${If} $0 != "0"
        DetailPrint "Malafaty V2 upgrade failed ($0). $1"
        ${If} $1 == ""
          StrCpy $1 "Make sure Windows PowerShell is available, or uninstall Malafaty V2 in Windows Settings."
        ${EndIf}
        ${If} $PassiveMode != 1
          MessageBox MB_ICONEXCLAMATION|MB_RETRYCANCEL "Setup could not replace Malafaty V2.$\r$\n$\r$\n$1" /SD IDCANCEL IDRETRY migrate_v2_retry
        ${EndIf}
        SetErrorLevel 1
        Abort "Could not replace Malafaty V2."
      ${EndIf}
      DetailPrint "Malafaty V2 removed. Continuing with Malafaty."
  ${EndIf}
  ClearErrors
!macroend
