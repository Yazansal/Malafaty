param([string]$Project,[string]$Build,[string]$Payload)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$programFilesX86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
$vswhere = Join-Path $programFilesX86 'Microsoft Visual Studio\Installer\vswhere.exe'
if (!(Test-Path -LiteralPath $vswhere)) { throw 'Visual Studio C++ tools are required for the Windows 11 menu.' }
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw 'Install the Visual Studio C++ desktop build tools first.' }
$msvc = Get-ChildItem -LiteralPath (Join-Path $vs 'VC\Tools\MSVC') -Directory |
    Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
$kits = Join-Path $programFilesX86 'Windows Kits\10'
$sdk = Get-ChildItem -LiteralPath (Join-Path $kits 'Include') -Directory |
    Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' -and (Test-Path -LiteralPath (Join-Path $_.FullName 'um\shobjidl.h')) } |
    Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
if (!$sdk) { throw 'Install a Windows SDK with the desktop headers and libraries first.' }
$vcbin = Join-Path $msvc.FullName 'bin\Hostx64\x64'
$sdkbin = Join-Path $kits ('bin\'+$sdk.Name+'\x64')
$incl = $sdk.FullName
$lib = Join-Path $kits ('Lib\'+$sdk.Name)
$env:PATH = "$vcbin;$sdkbin;$env:PATH"
$env:INCLUDE = @((Join-Path $msvc.FullName 'include'),(Join-Path $incl 'ucrt'),(Join-Path $incl 'shared'),(Join-Path $incl 'um'),(Join-Path $incl 'winrt')) -join ';'
$env:LIB = @((Join-Path $msvc.FullName 'lib\x64'),(Join-Path $lib 'ucrt\x64'),(Join-Path $lib 'um\x64')) -join ';'
$src = Join-Path $Project 'packaging\windows'
$dll = Join-Path $Payload 'MalafatyMenu.dll'
$flags = @('/nologo','/std:c++17','/O2','/EHsc','/MT','/W4','/DUNICODE','/D_UNICODE','/DNOMINMAX')
$libs = @('ole32.lib','shell32.lib','shlwapi.lib','uuid.lib','user32.lib')
& (Join-Path $vcbin 'cl.exe') @flags /LD (Join-Path $src 'menu.cpp') "/Fo$(Join-Path $Build 'menu.obj')" /link "/OUT:$dll" "/IMPLIB:$(Join-Path $Build 'menu.lib')" "/DEF:$(Join-Path $src 'exports.def')" @libs
& (Join-Path $vcbin 'cl.exe') @flags (Join-Path $src 'menu-smoke.cpp') "/Fo$(Join-Path $Build 'menu-smoke.obj')" /link "/OUT:$(Join-Path $Project 'build\malafaty-menu-smoke.exe')" @libs
