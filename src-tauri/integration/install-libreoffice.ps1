$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
# Windows PowerShell 5.1 otherwise ignores an explicitly configured HTTPS proxy.
if ($env:HTTPS_PROXY) { $PSDefaultParameterValues['Invoke-WebRequest:Proxy'] = $env:HTTPS_PROXY }
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$stage = Join-Path ([IO.Path]::GetTempPath()) ('malafaty-office-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $stage | Out-Null
try {
    $installer = Join-Path $stage 'LibreOffice.msi'
    $url = 'https://download.documentfoundation.org/libreoffice/stable/26.8.3/win/x86_64/LibreOffice_26.8.3_Win_x86-64.msi'
    try {
        Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $installer -TimeoutSec 1200
    } catch {
        throw 'LibreOffice could not be downloaded. Check your connection and retry from Settings.'
    }
    $signature = Get-AuthenticodeSignature -LiteralPath $installer
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'The Document Foundation') {
        throw 'The LibreOffice installer signature could not be verified. Please retry later.'
    }
    $arguments = '/i "' + $installer + '" /passive /norestart REGISTER_ALL_MSO_TYPES=0'
    $setup = Start-Process -FilePath "$env:SystemRoot\System32\msiexec.exe" -ArgumentList $arguments -Verb RunAs -WindowStyle Hidden -Wait -PassThru
    if ($setup.ExitCode -notin @(0, 1641, 3010)) {
        throw "LibreOffice installation ended with code $($setup.ExitCode). You can retry in Settings."
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
} finally {
    # This directory is created above using a fixed temp parent and a new GUID.
    if (([IO.Path]::GetDirectoryName($stage)) -eq ([IO.Path]::GetTempPath()).TrimEnd('\')) {
        Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
    }
}
