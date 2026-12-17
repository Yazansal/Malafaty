# Build a disposable NSIS pair around the shipping preinstall hook. Its
# registration is unique and outside Windows' real Installed apps list.
$ErrorActionPreference = 'Stop'
$tauri = (Resolve-Path -LiteralPath "$PSScriptRoot\..\src-tauri").Path
$compiler = Get-ChildItem "$env:LOCALAPPDATA\tauri\NSIS-*\makensis.exe" -File |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (!$compiler -or !(Test-Path "$tauri\integration\generated\runtime.index")) {
    throw 'Build the Windows NSIS installer with its runtime first.'
}
$id = [guid]::NewGuid().ToString('N')
$key = "Software\MalafatyUpgradeTest-$id"
$base = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path
$root = Join-Path $base "Malafaty upgrade test $id"
$old = Join-Path $root 'Malafaty V2'
$new = Join-Path $root 'Malafaty'
$runner = Join-Path $root 'migration-check.exe'
$done = Join-Path $root 'installed.txt'
$fixture = @'
Unicode true
RequestExecutionLevel user
SilentInstall silent
SilentUnInstall silent
Name "Malafaty V2"
VIProductVersion "2.0.15.0"
VIAddVersionKey "ProductName" "Malafaty V2"
VIAddVersionKey "FileDescription" "Malafaty V2"
VIAddVersionKey "FileVersion" "2.0.15"
VIAddVersionKey "LegalCopyright" "Test fixture"
OutFile "migration-check.exe"
!include "LogicLib.nsh"
!include "${TAURIDIR}\integration\migrate-v2.nsh"
Var PassiveMode
Section
  SetRegView 64
  StrCpy $PassiveMode 0
  ${If} $EXEFILE == "malafaty.exe"
    Sleep 30000
    Quit
  ${EndIf}
  ${If} ${FileExists} "$EXEDIR\seed"
    StrCpy $INSTDIR "$EXEDIR\Malafaty V2"
    SetOutPath "$INSTDIR"
    CopyFiles /SILENT "$EXEPATH" "$INSTDIR\malafaty.exe"
    WriteUninstaller "$INSTDIR\uninstall.exe"
    WriteRegStr HKCU "${MALAFATY_V2_KEY}" "DisplayName" "Malafaty V2"
    WriteRegStr HKCU "${MALAFATY_V2_KEY}" "DisplayVersion" "2.0.15"
    WriteRegStr HKCU "${MALAFATY_V2_KEY}" "InstallLocation" '"$INSTDIR"'
    WriteRegStr HKCU "${MALAFATY_V2_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
    Delete "$EXEDIR\seed"
    SetErrorLevel 0
    Quit
  ${EndIf}
  StrCpy $INSTDIR "$EXEDIR\Malafaty"
  SetOutPath "$INSTDIR"
  !insertmacro NSIS_HOOK_PREINSTALL
  FileOpen $0 "$EXEDIR\installed.txt" w
  FileWrite $0 "installed"
  FileClose $0
SectionEnd
Section Uninstall
  SetRegView 64
  ${If} ${FileExists} "$INSTDIR\fail"
  ${OrIf} ${FileExists} "$INSTDIR\..\installed.txt"
    SetErrorLevel 12
    Quit
  ${EndIf}
  Delete "$INSTDIR\engines\python\LICENSE.txt"
  Delete "$INSTDIR\engines\pandoc\.malafaty-tool"
  Delete "$INSTDIR\engines\pandoc\pandoc.exe"
  Delete "$INSTDIR\malafaty.exe"
  Delete "$INSTDIR\uninstall.exe"
  DeleteRegKey HKCU "${MALAFATY_V2_KEY}"
SectionEnd
'@

function Invoke-TestSetup([switch]$ShouldFail) {
    $proc = Start-Process -FilePath $runner -WindowStyle Hidden -Wait -PassThru
    if (($proc.ExitCode -ne 0) -ne $ShouldFail.IsPresent) {
        throw "Unexpected test setup exit code $($proc.ExitCode)."
    }
    if ($ShouldFail -and (Test-Path -LiteralPath $done)) { throw 'Setup continued after a failed removal.' }
}

function New-TestInstallation {
    if (Test-Path -LiteralPath $done) { Remove-Item -LiteralPath $done }
    Set-Content -LiteralPath "$root\seed" -Value 1
    Invoke-TestSetup
    [void][IO.Directory]::CreateDirectory("$old\engines\python")
    [void][IO.Directory]::CreateDirectory("$old\engines\pandoc")
    [IO.File]::WriteAllText("$old\engines\python\LICENSE.txt", 'core')
    [IO.File]::WriteAllText("$old\engines\pandoc\.malafaty-tool", 'managed')
    [IO.File]::WriteAllText("$old\engines\pandoc\pandoc.exe", 'optional')
    [IO.File]::WriteAllText("$old\my document.pdf", 'untouched')
    if (!(Test-Path -LiteralPath "HKCU:\$key")) { throw 'Missing test registration.' }
}

try {
    New-Item -ItemType Directory -Path $root | Out-Null
    Set-Content -LiteralPath "$root\fixture.nsi" -Value $fixture -Encoding UTF8
    & $compiler.FullName /V2 /INPUTCHARSET UTF8 "/DTAURIDIR=$tauri" "/DMALAFATY_V2_KEY=$key" "$root\fixture.nsi"
    if ($LASTEXITCODE) { throw 'Could not build the test installer.' }
    Invoke-TestSetup
    if (!(Test-Path -LiteralPath $done)) { throw 'A fresh installation failed.' }

    New-TestInstallation
    Set-Content -LiteralPath "$old\fail" -Value 1
    Invoke-TestSetup -ShouldFail
    Remove-Item -LiteralPath "$old\fail"
    $app = Start-Process -FilePath "$old\malafaty.exe" -WindowStyle Hidden -PassThru
    try {
        Invoke-TestSetup -ShouldFail
        if ($app.HasExited) { throw 'Setup closed the running editor.' }
    } finally {
        if (!$app.HasExited) { $app.Kill(); $app.WaitForExit() }
        $app.Dispose()
    }
    Invoke-TestSetup
    if (!(Test-Path -LiteralPath $done) -or (Test-Path -LiteralPath "HKCU:\$key") -or
        (Test-Path -LiteralPath "$old\malafaty.exe") -or (Test-Path -LiteralPath "$old\uninstall.exe") -or
        [IO.File]::ReadAllText("$old\my document.pdf") -ne 'untouched' -or
        [IO.File]::ReadAllText("$new\engines\python\LICENSE.txt") -ne 'core' -or
        [IO.File]::ReadAllText("$new\engines\pandoc\pandoc.exe") -ne 'optional') {
        throw 'Upgrade failed to remove V2, keep the document or reuse its tools.'
    }

    New-TestInstallation
    [IO.File]::WriteAllText("$new\engines\pandoc\pandoc.exe", 'current')
    Set-ItemProperty -LiteralPath "HKCU:\$key" -Name UninstallString -Value '"wrong.exe"'
    Invoke-TestSetup -ShouldFail
    Set-ItemProperty -LiteralPath "HKCU:\$key" -Name UninstallString -Value ('"{0}\uninstall.exe"' -f $old)
    Invoke-TestSetup
    if ((Test-Path -LiteralPath "HKCU:\$key") -or !(Test-Path -LiteralPath $done) -or
        [IO.File]::ReadAllText("$new\engines\pandoc\pandoc.exe") -ne 'current') {
        throw 'Upgrading side-by-side installations failed.'
    }
    Write-Output 'Passed fresh, V2-only, both versions, open editor, failed uninstall and invalid registration checks.'
} finally {
    if ($key -eq "Software\MalafatyUpgradeTest-$id") {
        [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKey($key, $false)
    }
    $resolved = (Resolve-Path -LiteralPath $root).Path
    if ($resolved -eq (Join-Path $base "Malafaty upgrade test $id") -and
        !((Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
