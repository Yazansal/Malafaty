; Tauri includes this file before MUI creates its welcome page.
!include "nsDialogs.nsh"
!define MUI_WELCOMEPAGE_TITLE "Choose your Malafaty tools"
!define MUI_PAGE_CUSTOMFUNCTION_SHOW MalafatyOptionsShow
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE MalafatyOptionsLeave
Var OfficeBox
Var PandocBox
Var MagickBox
Var WantOffice
Var WantPandoc
Var WantMagick

!macro ToolCheckbox ctrl state top caption
  ${NSD_CreateCheckbox} 120u ${top}u 194u 17u "${caption}"
  Pop $${ctrl}
  SetCtlColors $${ctrl} 0x18253A 0xFFFFFF
  StrCmp $${state} "1" 0 +2
    ${NSD_Check} $${ctrl}
!macroend

; MUI declares the welcome page handles before this hook.
!macro NSIS_HOOK_PREFINISHPAGE
  Function MalafatyOptionsShow
    ShowWindow $mui.WelcomePage.Text ${SW_HIDE}
    ${NSD_CreateLabel} 120u 40u 194u 30u "Includes PDF editing, OCR and common images. Select extra tools to download and install."
    Pop $0
    SetCtlColors $0 0x18253A 0xFFFFFF
    !insertmacro ToolCheckbox OfficeBox WantOffice 72 "LibreOffice - Office to PDF (359 MiB, admin)"
    !insertmacro ToolCheckbox PandocBox WantPandoc 91 "Pandoc - Markdown and HTML (42 MiB)"
    !insertmacro ToolCheckbox MagickBox WantMagick 110 "ImageMagick - SVG and AVIF (12 MiB)"
    ${NSD_CreateLabel} 120u 135u 194u 46u "You can add tools later in Settings. Setup downloads WebView2 only if it is missing."
    Pop $0
    SetCtlColors $0 0x495673 0xFFFFFF
  FunctionEnd

  Function MalafatyOptionsLeave
    ${NSD_GetState} $OfficeBox $WantOffice
    ${NSD_GetState} $PandocBox $WantPandoc
    ${NSD_GetState} $MagickBox $WantMagick
  FunctionEnd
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
  !insertmacro InstallTool WantOffice soffice LibreOffice
  !insertmacro InstallTool WantPandoc pandoc Pandoc
  !insertmacro InstallTool WantMagick magick ImageMagick
!macroend

!macro RemoveOptionalTools
  ; Keep downloaded tools across in-place updates. LibreOffice is system-managed.
  ${If} $UpdateMode != 1
    IfFileExists "$INSTDIR\engines\pandoc\.malafaty-tool" 0 +2
      RMDir /r "$INSTDIR\engines\pandoc"
    IfFileExists "$INSTDIR\engines\imagemagick\.malafaty-tool" 0 +2
      RMDir /r "$INSTDIR\engines\imagemagick"
    RMDir "$INSTDIR\engines"
  ${EndIf}
!macroend
