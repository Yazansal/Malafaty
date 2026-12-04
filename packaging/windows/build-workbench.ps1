param([string]$Output,[string]$Icon,[string]$SmokeOutput)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$assemblyRoot = Join-Path $env:WINDIR 'Microsoft.NET\assembly'
$references = foreach ($name in @('WindowsBase','PresentationCore','PresentationFramework','System.Xaml')) {
    $dll = foreach ($architecture in @('GAC_MSIL','GAC_64')) {
        $folder = Join-Path $assemblyRoot ($architecture+'\'+$name)
        if (Test-Path -LiteralPath $folder) {
            Get-ChildItem -LiteralPath $folder -Filter "$name.dll" -File -Recurse | Select-Object -First 1
        }
    }
    $resolved = @($dll)[0]
    if (!$resolved) { throw ".NET Framework desktop assembly $name was not found." }
    "/reference:$($resolved.FullName)"
}
$source = Join-Path $PSScriptRoot 'Workbench.cs'
$xaml = Join-Path $PSScriptRoot 'Workbench.xaml'
$common = @('/nologo','/optimize+','/platform:x64','/codepage:65001',"/resource:$xaml,Workbench.xaml") + $references
& $compiler @common /target:winexe "/out:$Output" "/win32icon:$Icon" $source
if ($SmokeOutput) {
    $smoke = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'tests\windows-workbench.cs'
    & $compiler @common /target:exe /main:WorkbenchSmoke "/out:$SmokeOutput" $source $smoke
}
