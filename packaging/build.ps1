param([string]$Nfpm, [switch]$SkipRpm)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$project = Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $project
try {
    $stamp = [guid]::NewGuid().ToString('N')
    $target = Join-Path $project "build\.release-$stamp"
    $setup = Join-Path $target 'setup'
    $stage = Join-Path $target 'payload'
    $launcher = Join-Path $target 'launcher'
    New-Item -ItemType Directory -Force -Path $setup,$stage,$launcher,(Join-Path $project 'dist') | Out-Null
    $env:CGO_ENABLED = '0'
    $env:GOARCH = 'amd64'
    $env:GOOS = 'windows'
    & ./packaging/brand.ps1 -Destination $stage
    & ./packaging/windows/build-native.ps1 -Project $project -Build $target -Payload $stage
    & go build -trimpath -ldflags '-s -w' -o (Join-Path $stage 'Malafaty.exe') .
    Copy-Item -LiteralPath 'cmd/shell/main_windows.go' -Destination (Join-Path $launcher 'main_windows.go')
    Push-Location -LiteralPath $launcher
    try { & go build -trimpath -ldflags '-s -w -H windowsgui' -o (Join-Path $stage 'MalafatyShell.exe') . }
    finally { Pop-Location }
    $ico = Join-Path $stage 'Malafaty.ico'
    & go build -trimpath -ldflags '-s -w -H windowsgui' -o (Join-Path $stage 'MalafatyUninstall.exe') ./cmd/uninstall
    & ./packaging/windows/build-workbench.ps1 -Output (Join-Path $stage 'MalafatyUI.exe') -Icon $ico -SmokeOutput (Join-Path $project 'build\malafaty-workbench-smoke.exe')
    & ./packaging/windows/brand-exe.ps1 -Executable (Join-Path $stage 'Malafaty.exe') -Icon $ico
    & ./packaging/windows/brand-exe.ps1 -Executable (Join-Path $stage 'MalafatyShell.exe') -Icon $ico
    & ./packaging/windows/brand-exe.ps1 -Executable (Join-Path $stage 'MalafatyUninstall.exe') -Icon $ico
    Copy-Item desktop.ps1,README.md,PROJECT_STATUS.md,CONVERSION_MATRIX.md,TEST_REPORT.md,LICENSE,THIRD_PARTY_NOTICES.md -Destination $stage
    Copy-Item packaging/install.ps1 -Destination $stage
    $goRoot = & go env GOROOT
    Copy-Item -LiteralPath (Join-Path $goRoot 'LICENSE') -Destination (Join-Path $stage 'GO-LICENSE.txt')
    Copy-Item -LiteralPath (Join-Path $stage 'GO-LICENSE.txt') -Destination 'build/GO-LICENSE.txt'
    Compress-Archive -Path (Join-Path $stage '*') -DestinationPath (Join-Path $setup 'payload.zip')
    Copy-Item -LiteralPath 'packaging/setup_windows.go.tmpl' -Destination (Join-Path $setup 'main.go')
    $winSetup = Join-Path $project 'dist\Malafaty-Setup-0.6.0.exe'
    Push-Location -LiteralPath $setup
    try { & go build -trimpath -ldflags '-s -w -H windowsgui' -o $winSetup . }
    finally { Pop-Location }
    & ./packaging/windows/brand-exe.ps1 -Executable $winSetup -Icon $ico -Manifest (Join-Path $project 'packaging/windows/setup.manifest')
    Copy-Item -LiteralPath (Join-Path $stage 'Malafaty.png') -Destination 'dist/Malafaty.png' -Force
    Copy-Item -LiteralPath (Join-Path $stage 'Malafaty.ico') -Destination 'dist/Malafaty.ico' -Force
    $artifacts = @($winSetup,(Join-Path $project 'dist\Malafaty.png'),(Join-Path $project 'dist\Malafaty.ico'))
    $env:GOOS = 'linux'
    & go build -trimpath -ldflags '-s -w' -o build/offline-converter-linux .
    if (!$SkipRpm) {
        if (!$Nfpm) { $Nfpm = (Get-Command nfpm -ErrorAction Stop).Source }
        $rpm = Join-Path $project 'dist\malafaty-0.6.0-1.x86_64.rpm'
        & $Nfpm package --config packaging/nfpm.yaml --packager rpm --target $rpm
        $artifacts += $rpm
    }
    $artifacts | ForEach-Object {
        $hash = Get-FileHash -LiteralPath $_ -Algorithm SHA256
        '{0}  {1}' -f $hash.Hash.ToLowerInvariant(),[IO.Path]::GetFileName($_)
    } | Set-Content -LiteralPath dist/SHA256SUMS.txt -Encoding ascii
} finally {
    Pop-Location
}
