; Tauri solid compression is disabled. Use normal per-file compression for
; the app so setup can seek past the independent Brotli archive on updates.
SetCompress auto
; Tauri includes this file before MUI creates its welcome page.
!include "nsDialogs.nsh"
!define MUI_WELCOMEPAGE_TITLE "Choose your Malafaty tools"
!define MUI_PAGE_CUSTOMFUNCTION_SHOW MalafatyOptionsShow
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE MalafatyOptionsLeave
!include "${TAURIDIR}\integration\generated\runtime.nsh"
Var PandocBox
Var MagickBox
Var WantPandoc
Var WantMagick

; Look for working tools before offering a download. The app checks again
; immediately before installing in case the destination or PATH changed.
!macro ToolCheckbox ctrl state top caption command flag folder
  StrCpy $1 "$INSTDIR\engines\${folder}\${command}.exe"
  ${IfNot} ${FileExists} "$1"
    StrCpy $1 ""
    !if "${command}" == "pandoc"
      ${If} ${FileExists} "$LOCALAPPDATA\Pandoc\pandoc.exe"
        StrCpy $1 "$LOCALAPPDATA\Pandoc\pandoc.exe"
      ${ElseIf} ${FileExists} "$PROGRAMFILES64\Pandoc\pandoc.exe"
        StrCpy $1 "$PROGRAMFILES64\Pandoc\pandoc.exe"
      ${ElseIf} ${FileExists} "$PROGRAMFILES32\Pandoc\pandoc.exe"
        StrCpy $1 "$PROGRAMFILES32\Pandoc\pandoc.exe"
      ${EndIf}
    !else
      FindFirst $4 $5 "$PROGRAMFILES64\ImageMagick-*"
      ${While} $5 != ""
        ${If} ${FileExists} "$PROGRAMFILES64\$5\magick.exe"
          StrCpy $1 "$PROGRAMFILES64\$5\magick.exe"
        ${EndIf}
        FindNext $4 $5
      ${EndWhile}
      FindClose $4
    !endif
    ; Search only PATH, never the directory containing the setup download.
    ${If} $1 == ""
      ClearErrors
      ReadEnvStr $3 "PATH"
      ${IfNot} ${Errors}
      ${AndIf} $3 != ""
        System::Call 'kernel32::SearchPathW(w r3, w "${command}.exe", p 0, i ${NSIS_MAX_STRLEN}, w .r1, p 0) i.r4'
        ${If} $4 == 0
        ${OrIf} $4 >= ${NSIS_MAX_STRLEN}
          StrCpy $1 ""
        ${EndIf}
      ${EndIf}
    ${EndIf}
  ${EndIf}
  ClearErrors
  StrCpy $2 ""
  ${If} $1 != ""
    nsExec::ExecToStack /TIMEOUT=5000 '"$1" ${flag}'
    Pop $2
    Pop $3
    !if "${command}" == "pandoc"
      ${StrLoc} $4 "$3" "pandoc" ">"
    !else
      ${StrLoc} $4 "$3" "ImageMagick" ">"
    !endif
    ${If} $4 == ""
      StrCpy $2 ""
    ${EndIf}
  ${EndIf}
  ${NSD_CreateCheckbox} 120u ${top}u 194u 18u "${caption}"
  Pop $${ctrl}
  SetCtlColors $${ctrl} 0x18253A 0xFFFFFF
  ${If} $2 == "0"
    ${NSD_SetText} $${ctrl} "${folder} (already installed)"
    EnableWindow $${ctrl} 0
  ${ElseIf} $${state} == "1"
    ${NSD_Check} $${ctrl}
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREFINISHPAGE
  Function MalafatyOptionsShow
    ShowWindow $mui.WelcomePage.Text ${SW_HIDE}
    ${NSD_CreateLabel} 120u 40u 194u 36u "PDF editing, OCR and common image tools are included. Setup checks existing files and installs only what is missing or changed."
    Pop $0
    SetCtlColors $0 0x18253A 0xFFFFFF
    !insertmacro ToolCheckbox PandocBox WantPandoc 84 "Pandoc - Markdown and HTML (42 MiB)" pandoc --version Pandoc
    !insertmacro ToolCheckbox MagickBox WantMagick 106 "ImageMagick - SVG and AVIF (12 MiB)" magick -version ImageMagick
    ${NSD_CreateLabel} 120u 135u 194u 46u "You can add optional tools later in Settings. Setup downloads WebView2 only if it is missing."
    Pop $0
    SetCtlColors $0 0x495673 0xFFFFFF
  FunctionEnd

  Function MalafatyOptionsLeave
    ${NSD_GetState} $PandocBox $WantPandoc
    ${NSD_GetState} $MagickBox $WantMagick
    ; Tauri's upgrade page normally selects "Uninstall first". Keep the
    ; previous installation for normal GitHub upgrades. Same-version repair
    ; and downgrade have different radio options, so leave those alone.
    ReadRegStr $0 SHCTX "${UNINSTKEY}" "DisplayVersion"
    ${If} $0 != ""
      nsis_tauri_utils::SemverCompare "${VERSION}" $0
      Pop $1
      ${If} $1 == "1"
        StrCpy $ReinstallPageCheck 2
      ${EndIf}
    ${EndIf}
  FunctionEnd
!macroend

!macro InstallRuntime
  SetOutPath "$INSTDIR"
  IntOp $InstalledSize $InstalledSize + ${RUNTIME_KIB}
  WriteRegDWORD SHCTX "${UNINSTKEY}" "EstimatedSize" $InstalledSize
  InitPluginsDir
  DetailPrint "Checking the PDF and OCR tools..."
  ClearErrors
  ExecWait '"$INSTDIR\malafaty.exe" --prepare-runtime' $0
  IfErrors runtime_failed
  StrCmp $0 0 runtime_ready
  StrCmp $0 10 0 runtime_failed
  DetailPrint "Installing missing or changed PDF and OCR files..."
  SetCompress off
  File "/oname=$PLUGINSDIR\runtime.br" "${TAURIDIR}\integration\generated\runtime.br"
  SetCompress auto
  IfErrors runtime_failed
  ExecWait '"$INSTDIR\malafaty.exe" --prepare-runtime "$PLUGINSDIR\runtime.br"' $0
  IfErrors runtime_failed
  StrCmp $0 0 0 runtime_failed
  Goto runtime_done
  runtime_failed:
    SetDetailsPrint both
    MessageBox MB_ICONSTOP "Setup could not check or repair the PDF and OCR files. Run setup again." /SD IDOK
    SetErrorLevel 1
    Abort
  runtime_ready:
    DetailPrint "PDF and OCR tools are up to date. Reusing installed files."
  runtime_done:
!macroend

!macro InstallTool state component label
  StrCmp $${state} "1" 0 done_${component}
  retry_${component}:
    DetailPrint "Checking and installing ${label}... This may take several minutes."
    ClearErrors
    ExecWait '"$INSTDIR\malafaty.exe" --install-component ${component}' $0
    IfErrors failed_${component}
    StrCmp $0 0 done_${component}
  failed_${component}:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Could not install ${label}. Check your internet connection and retry, or choose Cancel to skip this tool. You can add it later in Settings > Manage." /SD IDCANCEL IDRETRY retry_${component}
  done_${component}:
!macroend

!macro InstallSelectedTools
  !insertmacro InstallTool WantPandoc pandoc Pandoc
  !insertmacro InstallTool WantMagick magick ImageMagick
!macroend

!macro RemoveRuntime
  ; A separate update-mode uninstall must preserve the local tool cache.
  ${If} $UpdateMode != 1
    !insertmacro DeleteRuntimeFiles
    IfFileExists "$INSTDIR\engines\pandoc\.malafaty-tool" 0 +2
      RMDir /r "$INSTDIR\engines\pandoc"
    IfFileExists "$INSTDIR\engines\imagemagick\.malafaty-tool" 0 +2
      RMDir /r "$INSTDIR\engines\imagemagick"
    RMDir "$INSTDIR\engines"
  ${EndIf}
!macroend
