param([string]$FixturePython, [switch]$CheckInstalledMenu)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$project = Split-Path -Parent $PSScriptRoot
$stamp = [guid]::NewGuid().ToString('N')
$test = Join-Path $project "build\smoke-$stamp"
$extract = Join-Path $test 'payload'
$env:OFFLINE_CONVERTER_HOME = Join-Path $test 'state'
New-Item -ItemType Directory -Path $test -Force | Out-Null
$setup = Join-Path $project 'dist\Malafaty-Setup-0.6.0.exe'
$process = Start-Process -FilePath $setup -ArgumentList @('--extract-only',('"{0}"' -f $extract)) -WindowStyle Hidden -PassThru -Wait
if ($process.ExitCode) { throw "Setup extraction failed ($($process.ExitCode))." }
$custom = Join-Path $test 'Chosen install folder with spaces'
$windowsPowerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
& $windowsPowerShell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $extract 'install.ps1') -Destination $custom -FilesOnly
$app = Join-Path $custom 'Malafaty.exe'
$launcher = Join-Path $custom 'MalafatyShell.exe'
$desktop = Join-Path $custom 'desktop.ps1'
if ((& $app version) -ne '0.6.0') { throw 'Unexpected packaged application version.' }
if (Get-ChildItem -LiteralPath $extract -File | Where-Object {$_.Extension -in @('.cer','.pfx','.msix')}) {
    throw 'The standard installer unexpectedly includes certificate or MSIX files.'
}
if (!(Test-Path -LiteralPath (Join-Path $custom 'MalafatyUI.exe'))) { throw 'Missing desktop workbench.' }
if (!(Test-Path -LiteralPath (Join-Path $custom 'MalafatyUninstall.exe'))) { throw 'Missing Windows uninstaller.' }
if (!(Test-Path -LiteralPath (Join-Path $extract 'GO-LICENSE.txt'))) { throw 'Missing Go notice.' }
Add-Type -AssemblyName System.Drawing
$icon = [Drawing.Icon]::ExtractAssociatedIcon($setup)
if (!$icon -or !(Test-Path -LiteralPath (Join-Path $custom 'Malafaty.ico'))) { throw 'Missing branded icon.' }
$icon.Dispose()
$tokens = $parseErrors = $null
foreach ($name in @('desktop.ps1','install.ps1')) {
    [void][System.Management.Automation.Language.Parser]::ParseFile((Join-Path $extract $name),[ref]$tokens,[ref]$parseErrors)
    if ($parseErrors) { throw ($parseErrors | Out-String) }
}
if ($FixturePython) { & $app settings engine python $FixturePython }
& $app settings notifications off
& $app settings language ar
& $app settings favorites 'docx,png,html,zip'
$plan = & $desktop -Mode plan -App $app -State $env:OFFLINE_CONVERTER_HOME | ConvertFrom-Json
$fallbackKey = 'Software\Classes\*\shell\OfflineConverter'
$scopes = @($plan | Where-Object { $_.Key -ne $fallbackKey -and (!$_.Key.StartsWith('Software\Classes\SystemFileAssociations\') -or $_.Key -notmatch '\\shell\\OfflineConverter(\\|$)') })
if ($scopes.Count) { throw 'The menu plan contains unrelated registry paths.' }
$fallback = @($plan | Where-Object { $_.Key -eq $fallbackKey })
if ($fallback.Count -ne 1 -or $fallback[0].Submenu -or $fallback[0].Command -notmatch 'formats --') { throw 'Missing the all-files conversion picker.' }
$pdf = @($plan | Where-Object { $_.Key -match '\\\.pdf\\' })
if (!($pdf | Where-Object { $_.Label.EndsWith(([string][char]0x062A+[char]0x062D+[char]0x0648+[char]0x064A+[char]0x0644+' '+[char]0x0625+[char]0x0644+[char]0x0649)) })) { throw 'Arabic context menu label is missing.' }
if ($FixturePython -and !($pdf | Where-Object { $_.Key -like '*-docx' })) { throw 'Editable Word command is missing.' }
$more = @($pdf | Where-Object { $_.Key -like '*-more' })
if ($more.Count -ne 1 -or $more[0].Submenu -or $more[0].Command -notmatch 'formats --') { throw 'Classic More formats does not open the format picker.' }
$source = Join-Path $test ('50% & '+[char]0x0645+[char]0x0631+[char]0x062D+[char]0x0628+[char]0x0627+'.txt')
[IO.File]::WriteAllText($source,'smoke < fixture & existing output')
$existing = [IO.Path]::ChangeExtension($source,'html')
[IO.File]::WriteAllText($existing,'pre-existing')
$second = Join-Path $test 'second selected document.txt'
[IO.File]::WriteAllText($second,'Another selected output')
$native = Join-Path $project 'build\malafaty-menu-smoke.exe'
if ($CheckInstalledMenu) {
    $unknown = Join-Path $test 'unrecognized fixture.malafaty-test'
    [IO.File]::WriteAllText($unknown,'menu fixture for an unknown extension')
    & $native --classic $source
    & $native --classic $unknown
    & $native --open-with .txt
}
& $native (Join-Path $custom 'MalafatyMenu.dll') '(.html)' $source $second
$deadline = [DateTime]::UtcNow.AddSeconds(20)
do {
    $jobs = & $app history --json | ConvertFrom-Json
    $completed = @($jobs | Where-Object { $_.status -eq 'completed' })
    if ($completed.Count) { break }
    Start-Sleep -Milliseconds 100
} while ([DateTime]::UtcNow -lt $deadline)
if (!$completed.Count) { throw "Packaged shell job did not complete. $($jobs | ConvertTo-Json -Depth 6)" }
if ((Get-Content -Raw -LiteralPath $existing) -ne 'pre-existing') { throw 'Existing output was overwritten.' }
if (!(Select-String -LiteralPath $completed[0].outputs[0] -SimpleMatch 'smoke &lt; fixture &amp; existing output')) { throw 'Converted file content differs.' }
if ($completed[0].outputs.Count -ne 2 -or !(Select-String -LiteralPath $completed[0].outputs[1] -SimpleMatch 'Another selected output')) { throw 'The native menu did not submit both selected items.' }
'Verified setup extraction, chosen-folder installation, Arabic menu and two files submitted through native IExplorerCommand.'
& $app settings language en
& $native --inspect-leaf (Join-Path $custom 'MalafatyMenu.dll') 'More formats' $source $second
$workbenchSmoke = Join-Path $custom 'malafaty-workbench-smoke.exe'
Copy-Item -LiteralPath (Join-Path $project 'build\malafaty-workbench-smoke.exe') -Destination $workbenchSmoke
$env:OFFLINE_CONVERTER_HOME = Join-Path $test 'desktop-state'
& $app settings notifications off
$samples = @($test,$source,$second)
if ($FixturePython) {
    & $app settings engine python $FixturePython
    $previewPdf = Join-Path $test 'Sample document.pdf'
    & $FixturePython -c "import sys; from reportlab.pdfgen.canvas import Canvas; c=Canvas(sys.argv[1]); c.drawString(60,750,'Malafaty PDF preview'); c.save()" $previewPdf
    $samples += $previewPdf
}
& $workbenchSmoke @samples

$uninstallTest = Join-Path $test 'Uninstall fixture'
& $windowsPowerShell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $extract 'install.ps1') -Destination $uninstallTest -FilesOnly
$personal = Join-Path $uninstallTest 'keep my files.txt'
[IO.File]::WriteAllText($personal,'keep original content')
$uninstaller = Join-Path $uninstallTest 'MalafatyUninstall.exe'
$process = Start-Process -FilePath $uninstaller -ArgumentList @('--files-only') -WindowStyle Hidden -PassThru -Wait
if ($process.ExitCode) { throw 'The Windows uninstaller did not launch.' }
$deadline = [DateTime]::UtcNow.AddSeconds(15)
while ((Test-Path -LiteralPath (Join-Path $uninstallTest '.malafaty-install')) -and [DateTime]::UtcNow -lt $deadline) {
    Start-Sleep -Milliseconds 150
}
if (@(Get-ChildItem -LiteralPath $uninstallTest -Force).Count -ne 1 -or
        [IO.File]::ReadAllText($personal) -ne 'keep original content') { throw 'Uninstall did not remove exactly the installed files.' }
'The packaged Windows uninstaller removed its own files and preserved a user file.'
