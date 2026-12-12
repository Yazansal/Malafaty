[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$runtime = Join-Path $PSScriptRoot '../src-tauri/engine-runtime'
# Put redistributable C++ libraries beside the programs that load them.
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Redist.14.Latest -property installationPath
if (!$vs) { throw 'Could not locate the Microsoft C++ redistributable files.' }
$redist = Get-ChildItem "$vs/VC/Redist/MSVC/*/x64/Microsoft.VC143.CRT" -Directory |
    Sort-Object { [version]$_.Parent.Parent.Name } -Descending | Select-Object -First 1
if (!$redist) { throw 'Missing x64 Microsoft C++ runtime.' }
foreach ($destination in 'python', 'tesseract') {
    Get-ChildItem -LiteralPath $redist.FullName -Filter *.dll -File | Copy-Item -Destination "$runtime/$destination"
}
