param(
    [Parameter(Mandatory=$true)][ValidateSet('word','excel','powerpoint')][string]$Engine,
    [Parameter(Mandatory=$true)][string]$InputFile,
    [Parameter(Mandatory=$true)][string]$OutputFile
)
$ErrorActionPreference = 'Stop'
$appName = @{word='Word';excel='Excel';powerpoint='PowerPoint'}[$Engine]
$processName = @{word='WINWORD';excel='EXCEL';powerpoint='POWERPNT'}[$Engine]
$wasRunning = @(Get-Process -Name $processName -ErrorAction SilentlyContinue).Count -gt 0
$app = $null
$document = $null
$previousSecurity = $null
$previousAlerts = $null
try {
    $app = New-Object -ComObject ($appName+'.Application')
    $previousSecurity = $app.AutomationSecurity
    $app.AutomationSecurity = 3
    $previousAlerts = $app.DisplayAlerts
    switch ($Engine) {
        'word' {
            $app.DisplayAlerts = 0
            $confirmConversions = $false
            $readOnly = $true
            $addToRecent = $false
            $document = $app.Documents.Open([ref]$InputFile,[ref]$confirmConversions,[ref]$readOnly,[ref]$addToRecent)
            $document.ExportAsFixedFormat($OutputFile,17)
        }
        'excel' {
            $app.DisplayAlerts = $false
            $document = $app.Workbooks.Open($InputFile,0,$true,[Type]::Missing,'','',$true)
            $document.ExportAsFixedFormat(0,$OutputFile)
        }
        'powerpoint' {
            $app.DisplayAlerts = 1
            $document = $app.Presentations.Open($InputFile,-1,0,0)
            # SaveAs with ppSaveAsPDF uses PowerPoint's native PDF renderer.
            $document.SaveAs($OutputFile,32,0)
        }
    }
    if (!(Test-Path -LiteralPath $OutputFile -PathType Leaf)) {
        throw 'Microsoft Office did not create the output PDF.'
    }
} finally {
    if ($document) {
        try {
            if ($Engine -eq 'powerpoint') { $document.Close() }
            elseif ($Engine -eq 'word') {
                $doNotSave = 0
                $document.Close([ref]$doNotSave)
            }
            else { $document.Close($false) }
        } catch {}
        [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($document)
    }
    if ($app) {
        try { if ($null -ne $previousSecurity) { $app.AutomationSecurity = $previousSecurity } } catch {}
        try { if ($null -ne $previousAlerts) { $app.DisplayAlerts = $previousAlerts } } catch {}
        try { if (!$wasRunning) { $app.Quit() } } catch {}
        [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($app)
    }
}
