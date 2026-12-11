[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$runtime = Join-Path $PSScriptRoot '../src-tauri/engine-runtime'
$stage = Join-Path ([IO.Path]::GetTempPath()) ('malafaty-converters-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $stage | Out-Null

# Install on the build runner and package the complete Office tree, including
# filters and license files. The user's machine only receives app-local files.
choco install libreoffice-fresh --version=26.8.3 --yes --no-progress
if ($LASTEXITCODE -notin @(0, 1641, 3010)) { throw "LibreOffice setup failed ($LASTEXITCODE)." }
$office = Join-Path $env:ProgramFiles 'LibreOffice'
if (!(Test-Path -LiteralPath "$office/program/soffice.com")) { throw 'LibreOffice console launcher is missing.' }
Copy-Item -LiteralPath $office -Destination (Join-Path $runtime 'libreoffice') -Recurse

$pandocArchive = 'pandoc-3.14-windows-x86_64.zip'
gh release download 3.14 --repo jgm/pandoc --pattern $pandocArchive --dir $stage
if ($LASTEXITCODE -ne 0) { throw 'Could not download Pandoc.' }
$pandocZip = Join-Path $stage $pandocArchive
if ((Get-FileHash -LiteralPath $pandocZip).Hash -ne '0144b96e8c7b023fd382ec5ef5bdc475e873f1019d6fa72502492df2c9a94a3b') {
    throw 'Pandoc checksum failed.'
}
Expand-Archive -LiteralPath $pandocZip -DestinationPath "$stage/pandoc"
$pandoc = @(Get-ChildItem -LiteralPath "$stage/pandoc" -Recurse -File -Filter pandoc.exe)
if ($pandoc.Count -ne 1) { throw 'Expected one Pandoc executable.' }
New-Item -ItemType Directory -Path "$runtime/pandoc" | Out-Null
Get-ChildItem -LiteralPath $pandoc[0].DirectoryName | Copy-Item -Destination "$runtime/pandoc" -Recurse

$imageArchive = 'ImageMagick-7.1.2-37-portable-Q16-x64.7z'
gh release download 7.1.2-37 --repo ImageMagick/ImageMagick --pattern $imageArchive --dir $stage
if ($LASTEXITCODE -ne 0) { throw 'Could not download ImageMagick.' }
if ((Get-FileHash -LiteralPath (Join-Path $stage $imageArchive)).Hash -ne '117ec3da8c47a8172b6872f5fffce720714e7b2800b3e2cdfe33423282268730') {
    throw 'ImageMagick checksum failed.'
}
$sevenZip = Join-Path $env:ProgramFiles '7-Zip/7z.exe'
& $sevenZip x "-o$stage/imagemagick" -y (Join-Path $stage $imageArchive) | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not unpack ImageMagick.' }
$magick = @(Get-ChildItem -LiteralPath "$stage/imagemagick" -Recurse -File -Filter magick.exe)
if ($magick.Count -ne 1) { throw 'Expected one ImageMagick executable.' }
New-Item -ItemType Directory -Path "$runtime/imagemagick" | Out-Null
Get-ChildItem -LiteralPath $magick[0].DirectoryName | Copy-Item -Destination "$runtime/imagemagick" -Recurse

# Put redistributable C++ libraries beside the programs that load them.
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Redist.14.Latest -property installationPath
if (!$vs) { throw 'Could not locate the Microsoft C++ redistributable files.' }
$redist = Get-ChildItem "$vs/VC/Redist/MSVC/*/x64/Microsoft.VC143.CRT" -Directory |
    Sort-Object { [version]$_.Parent.Parent.Name } -Descending | Select-Object -First 1
if (!$redist) { throw 'Missing x64 Microsoft C++ runtime.' }
foreach ($destination in 'python', 'tesseract', 'libreoffice/program', 'imagemagick', 'pandoc') {
    Get-ChildItem -LiteralPath $redist.FullName -Filter *.dll -File | Copy-Item -Destination "$runtime/$destination"
}
