param(
    [Parameter(Mandatory)][ValidateSet('pandoc','magick')][string]$Component,
    [Parameter(Mandatory)][string]$Runtime
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
# Windows PowerShell 5.1 otherwise ignores an explicitly configured HTTPS proxy.
if ($env:HTTPS_PROXY) { $PSDefaultParameterValues['Invoke-WebRequest:Proxy'] = $env:HTTPS_PROXY }
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
if ($Component -eq 'pandoc') {
    $url = 'https://github.com/jgm/pandoc/releases/download/3.14/pandoc-3.14-windows-x86_64.zip'
    $hash = '0144b96e8c7b023fd382ec5ef5bdc475e873f1019d6fa72502492df2c9a94a3b'
    $folder = 'pandoc'
    $version = '--version'
} else {
    $url = 'https://github.com/ImageMagick/ImageMagick/releases/download/7.1.2-37/ImageMagick-7.1.2-37-portable-Q16-x64.7z'
    $hash = '117ec3da8c47a8172b6872f5fffce720714e7b2800b3e2cdfe33423282268730'
    $folder = 'imagemagick'
    $version = '-version'
}
$root = (Resolve-Path -LiteralPath $Runtime).ProviderPath
$target = Join-Path $root $folder
$stage = Join-Path $root ('malafaty-temp-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $stage | Out-Null
try {
    $archive = Join-Path $stage ([IO.Path]::GetFileName($url))
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $archive -TimeoutSec 1200
    $sha = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($archive)
    try { $actual = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '') }
    finally { $stream.Dispose(); $sha.Dispose() }
    if ($actual -ne $hash) {
        throw "The $folder download failed verification. Try again later."
    }
    $unpacked = New-Item -ItemType Directory -Path (Join-Path $stage 'unpacked')
    & "$env:SystemRoot\System32\tar.exe" -xf $archive -C $unpacked.FullName
    if ($LASTEXITCODE -ne 0) { throw "Windows could not extract $folder." }
    $files = @(Get-ChildItem -LiteralPath $unpacked.FullName -File -Recurse -Filter "$Component.exe")
    if ($files.Count -ne 1) { throw "Unexpected $folder package." }
    $source = $files[0].DirectoryName
    Get-ChildItem -LiteralPath $source -Filter '*.exe' -File |
        Where-Object Name -ne "$Component.exe" | Remove-Item -Force
    Get-ChildItem -LiteralPath (Join-Path $root 'tesseract') -File |
        Where-Object Name -Match '^(msvcp|vcruntime|concrt|vcomp)140.*\.dll$' | Copy-Item -Destination $source
    & $files[0].FullName $version | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "The downloaded $folder executable could not run." }
    Set-Content -LiteralPath (Join-Path $source '.malafaty-tool') -Value $hash
    # Never overwrite another installation. Roll back if publishing a repair fails.
    $backup = Join-Path $stage 'previous'
    if (Test-Path -LiteralPath $target) {
        if (!(Test-Path -LiteralPath (Join-Path $target '.malafaty-tool'))) {
            throw "The existing $folder directory needs repair. Check $target."
        }
        [IO.Directory]::Move($target, $backup)
    }
    try { [IO.Directory]::Move($source, $target) }
    catch {
        if (Test-Path -LiteralPath $backup) { [IO.Directory]::Move($backup, $target) }
        throw
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
} finally {
    if ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($stage)) -eq $root) {
        Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
    }
}
