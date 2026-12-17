; Tauri solid compression is disabled. Use normal per-file compression for
; the app so setup can seek past the independent Brotli archive on updates.
SetCompress auto
; Tauri includes this file before MUI creates its welcome page.
!include "nsDialogs.nsh"
SetFont "Segoe UI" 10
!define MUI_HEADERIMAGE_RIGHT
!define MUI_TEXTCOLOR "271F43"
!define MUI_INSTFILESPAGE_COLORS "31245C F8F6FF"
!define MUI_WELCOMEPAGE_TITLE ""
!define MUI_WELCOMEPAGE_TEXT ""
!define MUI_PAGE_HEADER_TEXT "Installation folder"
!define MUI_PAGE_HEADER_SUBTEXT "Choose where to keep Malafaty and its local tools."
!define MUI_DIRECTORYPAGE_TEXT_TOP "Setup installs Malafaty for your Windows account. To update or repair an existing copy, select its current folder."
!define MUI_DIRECTORYPAGE_TEXT_DESTINATION "Install Malafaty in"
!define MUI_INSTFILESPAGE_FINISHHEADER_TEXT "Installation complete"
!define MUI_INSTFILESPAGE_FINISHHEADER_SUBTEXT "Select Next to open Malafaty or create a shortcut."
!define MUI_CUSTOMFUNCTION_GUIINIT MalafatyStyle
!define MUI_PAGE_CUSTOMFUNCTION_SHOW MalafatyOptionsShow
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE MalafatyOptionsLeave
!include "${TAURIDIR}\integration\generated\runtime.nsh"
!define MALAFATY_V2_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Malafaty V2"
!include "${TAURIDIR}\integration\migrate-v2.nsh"
Var V2Directory
Var PandocBox
Var MagickBox
Var WantPandoc
Var WantMagick
Var HeadingFont
Var LabelFont
Var DetailFont

!macro SetupLabel top height caption color font
  ${NSD_CreateLabel} 120u ${top}u 188u ${height}u "${caption}"
  Pop $0
  ${NSD_RemoveExStyle} $0 ${WS_EX_TRANSPARENT}
  SetCtlColors $0 ${color} 0xFFFFFF
  !if "${font}" != ""
    SendMessage $0 ${WM_SETFONT} $${font} 1
  !endif
!macroend

!macro ForwardToCheckbox ctrl
  ; Transparent Static controls can repaint underneath the rounded background.
  ${NSD_RemoveExStyle} $0 ${WS_EX_TRANSPARENT}
  nsDialogs::SetUserData $0 $${ctrl}
  ${NSD_OnClick} $0 MalafatyCardClick
!macroend

; Create the background last so the controls are above it in the tab dialog.
!macro ToolCard ctrl top
  ${NSD_CreateLabel} 120u ${top}u 188u 31u ""
  Pop $0
  !insertmacro ForwardToCheckbox ${ctrl}
  SetCtlColors $0 0xF3F0FC 0xF3F0FC
  System::Call '*(i, i, i, i) p.r1'
  System::Call 'user32::GetClientRect(p r0, p r1)'
  System::Call '*$1(i, i, i .r2, i .r3)'
  System::Free $1
  IntOp $4 $3 / 3
  System::Call 'gdi32::CreateRoundRectRgn(i 0, i 0, i r2, i r3, i r4, i r4) p.r5'
  System::Call 'user32::SetWindowRgn(p r0, p r5, i 1)'
!macroend

; Look for working tools before offering a download. The app checks again
; immediately before installing in case the destination or PATH changed.
!macro ToolCheckbox ctrl state top description size command flag folder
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
  ; Use a native checkbox for focus, its keyboard shortcut and checked state.
  !define /math CheckboxY ${top} + 3
  !define /math StatusY ${top} + 5
  !define /math DetailY ${top} + 16
  ${NSD_CreateCheckbox} 127u ${CheckboxY}u 123u 12u " &${folder}"
  Pop $${ctrl}
  SetCtlColors $${ctrl} 0x31245C 0xF3F0FC
  SendMessage $${ctrl} ${WM_SETFONT} $LabelFont 1
  StrCpy $3 "${size} MiB"
  ${If} $2 == "0"
    StrCpy $3 "Installed"
    EnableWindow $${ctrl} 0
  ${ElseIf} $V2Directory != ""
  ${AndIf} ${FileExists} "$V2Directory\engines\${folder}\.malafaty-tool"
  ${AndIf} ${FileExists} "$V2Directory\engines\${folder}\${command}.exe"
    StrCpy $3 "From V2"
    EnableWindow $${ctrl} 0
  ${ElseIf} $${state} == "1"
    ${NSD_Check} $${ctrl}
  ${EndIf}
  ${NSD_CreateLabel} 251u ${StatusY}u 49u 11u "$3"
  Pop $0
  ${NSD_AddStyle} $0 ${SS_RIGHT}
  SetCtlColors $0 0x6340B5 0xF3F0FC
  SendMessage $0 ${WM_SETFONT} $DetailFont 1
  !insertmacro ForwardToCheckbox ${ctrl}
  ${NSD_CreateLabel} 138u ${DetailY}u 162u 12u "${description}"
  Pop $0
  SetCtlColors $0 0x544E6A 0xF3F0FC
  SendMessage $0 ${WM_SETFONT} $DetailFont 1
  !insertmacro ForwardToCheckbox ${ctrl}
  !insertmacro ToolCard ${ctrl} ${top}
  !undef CheckboxY
  !undef StatusY
  !undef DetailY
!macroend

!macro NSIS_HOOK_PREFINISHPAGE
  BrandingText "Malafaty ${VERSION}  ·  Windows x64"
  !define MUI_FINISHPAGE_TITLE "You're all set"
  !define MUI_FINISHPAGE_TEXT "Malafaty is ready. Open a PDF to start editing, or drop a file into Home to convert it."
  !define MUI_FINISHPAGE_RUN_TEXT "Open Malafaty"
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW MalafatyFinishShow
  ; Declare MUI's control handles before the show callback uses them.
  !insertmacro MUI_FINISHPAGE_INTERFACE

  Function MalafatyFinishShow
    SendMessage $mui.FinishPage.Title ${WM_SETFONT} $HeadingFont 1
    SetCtlColors $mui.FinishPage.Text 0x544E6A 0xFFFFFF
    ; Keep the native restart choices clear if Windows needs to reboot.
    IfRebootFlag done
    !insertmacro SetupLabel 143 12 "Quick tip" 0x6340B5 LabelFont
    !insertmacro SetupLabel 157 26 "Press Ctrl + K in Malafaty to find a tool or reopen a recent file." 0x544E6A DetailFont
    done:
  FunctionEnd

  ; Create fonts once so navigating back does not allocate new handles.
  Function MalafatyStyle
    CreateFont $HeadingFont "Georgia" 17 700
    CreateFont $LabelFont "Segoe UI" 10 600
    CreateFont $DetailFont "Segoe UI" 9 400
    SetCtlColors $mui.Header.Text 0x5635A5 0xFFFFFF
    SendMessage $mui.Button.Next ${WM_SETFONT} $LabelFont 1
  FunctionEnd

  ; Clicking the description, size or card padding toggles the same control.
  Function MalafatyCardClick
    Pop $0
    nsDialogs::GetUserData $0
    Pop $1
    System::Call 'user32::IsWindowEnabled(p r1) i.r2'
    ${If} $2 != 0
      SendMessage $1 ${BM_CLICK} 0 0
    ${EndIf}
  FunctionEnd

  Function MalafatyOptionsShow
    ShowWindow $mui.WelcomePage.Title ${SW_HIDE}
    ShowWindow $mui.WelcomePage.Text ${SW_HIDE}
    !insertmacro SetupLabel 10 19 "Choose your tools" 0x271F43 HeadingFont
    ; This page only describes the upgrade. Cancel and Back must be harmless.
    ReadRegStr $V2Directory HKCU "${MALAFATY_V2_KEY}" "InstallLocation"
    StrCpy $0 $V2Directory 1
    ${If} $0 == '"'
      StrCpy $V2Directory $V2Directory -1 1
    ${EndIf}
    ${If} $V2Directory != ""
      !insertmacro SetupLabel 31 26 "Setup will remove Malafaty V2 first and reuse its tools. Your documents stay in place." 0x544E6A ""
    ${Else}
      !insertmacro SetupLabel 31 26 "PDF editing, OCR and image tools are included. Setup reuses any tools already installed." 0x544E6A ""
    ${EndIf}
    !insertmacro SetupLabel 59 12 "Optional downloads" 0x6340B5 LabelFont
    !insertmacro ToolCheckbox PandocBox WantPandoc 74 "Markdown and HTML documents" 42 pandoc --version Pandoc
    !insertmacro ToolCheckbox MagickBox WantMagick 111 "SVG and AVIF images" 12 magick -version ImageMagick
    !insertmacro SetupLabel 153 32 "You can add these tools later in Settings. Setup downloads WebView2 only if needed." 0x676079 DetailFont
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
