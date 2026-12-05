[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('^[a-fA-F0-9]{40}$')]
    [string]$CertificateThumbprint,
    [Parameter(Mandatory)]
    [string]$OutputDirectory,
    [string]$TimestampUrl = 'http://timestamp.digicert.com'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$certificate = Get-Item -LiteralPath "Cert:\CurrentUser\My\$CertificateThumbprint" -ErrorAction SilentlyContinue
if (!$certificate -or !$certificate.HasPrivateKey -or $certificate.NotAfter -le (Get-Date) -or
    $certificate.NotBefore -gt (Get-Date) -or
    '1.3.6.1.5.5.7.3.3' -notin @($certificate.EnhancedKeyUsageList | ForEach-Object { $_.ObjectId.Value })) {
    throw 'An active code-signing certificate with a usable private key is required in CurrentUser\My.'
}
$chain = [Security.Cryptography.X509Certificates.X509Chain]::new()
try {
    $chain.ChainPolicy.RevocationMode = [Security.Cryptography.X509Certificates.X509RevocationMode]::Online
    $null = $chain.ChainPolicy.ApplicationPolicy.Add([Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.3'))
    if ($certificate.Issuer -eq $certificate.Subject -or !$chain.Build($certificate)) {
        throw 'The signing certificate needs a verified trust chain from a certificate provider.'
    }
} finally {
    $chain.Dispose()
}
$tool = Get-Command signtool.exe -ErrorAction SilentlyContinue
if ($tool) {
    $signTool = $tool.Source
} else {
    $kits = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
    $signTool = Get-ChildItem -Path "$kits\*\x64\signtool.exe" -File -ErrorAction SilentlyContinue |
        Sort-Object { [version]$_.Directory.Parent.Name } -Descending |
        Select-Object -First 1 -ExpandProperty FullName
}
if (!$signTool) { throw 'Install SignTool from the Windows SDK.' }
foreach ($toolName in 'node.exe', 'npm.cmd', 'cargo.exe') {
    if (!(Get-Command $toolName -ErrorAction SilentlyContinue)) { throw "$toolName is required to build Malafaty." }
}

$runtime = Join-Path $root 'src-tauri\engine-runtime'
foreach ($file in 'python\python.exe','site-packages\pypdfium2\__init__.py','tesseract\tesseract.exe','tesseract\tessdata\ara.traineddata') {
    if (!(Test-Path -LiteralPath (Join-Path $runtime $file) -PathType Leaf)) {
        throw "Missing Windows runtime file $file in src-tauri\engine-runtime."
    }
}
$temporaryConfig = [IO.Path]::GetTempFileName()
$configPath = "$temporaryConfig.json"
Move-Item -LiteralPath $temporaryConfig -Destination $configPath
Push-Location $root
try {
    $config = @{bundle=@{windows=@{
        certificateThumbprint=$CertificateThumbprint
        digestAlgorithm='sha256'
        timestampUrl=$TimestampUrl
        tsp=$true
    }}}
    [IO.File]::WriteAllText($configPath, ($config | ConvertTo-Json -Depth 6))
    npm.cmd install --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Installing build dependencies failed.' }
    npm.cmd run typecheck
    if ($LASTEXITCODE -ne 0) { throw 'TypeScript type checking failed.' }
    $runtimeBinaries = Get-ChildItem -LiteralPath $runtime -File -Recurse |
        Where-Object { $_.Extension -in '.exe','.dll','.pyd' }
    foreach ($file in $runtimeBinaries) {
        if ((Get-AuthenticodeSignature -LiteralPath $file.FullName).Status -ne 'Valid') {
            & $signTool sign /sha1 $CertificateThumbprint /fd SHA256 /tr $TimestampUrl /td SHA256 $file.FullName
            if ($LASTEXITCODE -ne 0) { throw "Could not sign $($file.Name)." }
        }
    }
    npm.cmd run desktop:build -- --bundles nsis --config $configPath
    if ($LASTEXITCODE -ne 0) { throw 'The installer build failed.' }
    $version = (Get-Content package.json -Raw | ConvertFrom-Json).version
    $bundles = @(Get-ChildItem -LiteralPath 'src-tauri\target\release\bundle\nsis' -Filter "*_${version}_x64-setup.exe" -File)
    if ($bundles.Count -ne 1) { throw "Expected exactly one x64 installer for version $version." }
    foreach ($target in @((Join-Path $root 'src-tauri\target\release\malafaty.exe'), $bundles[0].FullName)) {
        $signature = Get-AuthenticodeSignature -LiteralPath $target
        if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Thumbprint -ne $CertificateThumbprint) {
            throw "Could not verify the publisher signature on $target."
        }
    }
    $destination = New-Item -ItemType Directory -Path $OutputDirectory -Force
    Copy-Item -LiteralPath $bundles[0].FullName -Destination (Join-Path $destination.FullName "Malafaty-Setup-$version-x64.exe")
} finally {
    Pop-Location
    Remove-Item -LiteralPath $configPath -ErrorAction SilentlyContinue
}
