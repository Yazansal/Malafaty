param(
    [string]$Destination,
    [ValidateSet('core','minimal','standard','full')][string]$Profile = 'core',
    [switch]$WithOffice,
    [switch]$WithMedia,
    [switch]$FilesOnly,
    [switch]$Uninstall,
    [int]$WaitForUninstaller
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$previous = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Malafaty'
$local = [Environment]::GetFolderPath('LocalApplicationData')
$programs = [Environment]::GetFolderPath('Programs')
$defaultPath = Join-Path $local 'Programs\Malafaty'
$shortcutPath = Join-Path $programs 'Malafaty.lnk'
$uninstallShortcut = Join-Path $programs 'Uninstall Malafaty.lnk'
$systemPS = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$packageName = 'Malafaty.Desktop'
$payloadNames = @('Malafaty.exe','MalafatyUI.exe','MalafatyShell.exe','MalafatyUninstall.exe','MalafatyMenu.dll','Malafaty.ico','Malafaty.png',
    'desktop.ps1','README.md','PROJECT_STATUS.md',
    'CONVERSION_MATRIX.md','TEST_REPORT.md','LICENSE','GO-LICENSE.txt','THIRD_PARTY_NOTICES.md','install.ps1')
$identityAssets = @('Malafaty-44.png','Malafaty-50.png','Malafaty-150.png')
$markerName = '.malafaty-install'
$isWizard = !$Destination -and !$Uninstall
$progressForm = $null
$progressLabel = $null

function Read-RegistryValue([string]$Path,[string]$Name) {
    try { Get-ItemPropertyValue -LiteralPath $Path -Name $Name -ErrorAction Stop }
    catch { return $null }
}

function Assert-SafeDirectory([string]$Path) {
    for ($current = $Path; $current; $current = Split-Path -Path $current -Parent) {
        $item = Get-Item -LiteralPath $current -Force -ErrorAction SilentlyContinue
        if ($item -and (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
            throw "Choose a local folder without redirects or symbolic links. Check $current."
        }
    }
}

function InstallationPath([string]$Path) {
    if ($Path -notmatch '^[A-Za-z]:\\' -or $Path.Substring(2).Contains(':')) {
        throw 'Choose an absolute folder on a local drive.'
    }
    $full = [IO.Path]::GetFullPath($Path).TrimEnd('\')
    if ($full.Length -lt 4) { throw 'Choose a folder inside the drive.' }
    $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($full))
    if ($drive.DriveType -notin @('Fixed','Removable')) { throw 'Choose a folder on a local drive.' }
    Assert-SafeDirectory $full
    $marker = Join-Path $full $markerName
    if ((Test-Path -LiteralPath $full) -and !(Test-Path -LiteralPath $marker -PathType Leaf)) {
        if (@(Get-ChildItem -LiteralPath $full -Force).Count) {
            throw 'Choose an empty folder or the folder where Malafaty is already installed.'
        }
    }
    return $full
}

function Use-WindowsForms {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    [Windows.Forms.Application]::EnableVisualStyles()
}

function New-Form([string]$Title,[int]$Width,[int]$Height) {
    $form = [Windows.Forms.Form]::new()
    $form.Text = $Title
    $form.ClientSize = [Drawing.Size]::new($Width,$Height)
    $form.FormBorderStyle = 'FixedDialog'
    $form.MaximizeBox = $false
    $form.StartPosition = 'CenterScreen'
    $form.AutoScaleMode = 'Dpi'
    $form.Font = [Drawing.Font]::new('Segoe UI',10)
    $form.Icon = [Drawing.Icon]::new((Join-Path $PSScriptRoot 'Malafaty.ico'))
    return $form
}

function Add-Label($Form,[string]$Text,[int]$X,[int]$Y,[int]$W,[int]$H) {
    $label = [Windows.Forms.Label]::new()
    $label.SetBounds($X,$Y,$W,$H)
    $label.Text = $Text
    $Form.Controls.Add($label)
    return $label
}

function Add-Check($Form,[string]$Text,[int]$Top,[bool]$Checked = $false) {
    $check = [Windows.Forms.CheckBox]::new()
    $check.SetBounds(24,$Top,580,28)
    $check.Text = $Text
    $check.Checked = $Checked
    $Form.Controls.Add($check)
    return $check
}

function Get-SetupOptions {
    Use-WindowsForms
    $form = New-Form 'Malafaty Setup' 630 409
    $picture = [Windows.Forms.PictureBox]::new()
    $picture.SetBounds(23,18,56,56)
    $logo = [Drawing.Image]::FromFile((Join-Path $PSScriptRoot 'Malafaty.png'))
    $picture.Image = $logo
    $picture.SizeMode = 'Zoom'
    $form.Controls.Add($picture)
    $title = Add-Label $form 'Install Malafaty' 91 19 460 38
    $title.Font = [Drawing.Font]::new('Segoe UI',21,[Drawing.FontStyle]::Bold)
    [void](Add-Label $form 'Convert files offline from the right-click menu.' 94 57 495 26)

    [void](Add-Label $form 'Installation folder' 24 102 400 24)
    $folder = [Windows.Forms.TextBox]::new()
    $folder.SetBounds(24,128,474,29)
    $folder.Text = $defaultPath
    $known = Read-RegistryValue $previous 'InstallLocation'
    if ($known) { $folder.Text = $known }
    $browse = [Windows.Forms.Button]::new()
    $browse.SetBounds(508,126,98,32)
    $browse.Text = 'Browse…'
    $browse.Add_Click({
        $picker = [Windows.Forms.FolderBrowserDialog]::new()
        $picker.Description = 'Choose the folder where you want Malafaty installed.'
        $picker.SelectedPath = $folder.Text
        $picker.ShowNewFolderButton = $true
        try { if ($picker.ShowDialog($form) -eq 'OK') { $folder.Text = $picker.SelectedPath } }
        finally { $picker.Dispose() }
    })
    $form.Controls.AddRange(@($folder,$browse))

    [void](Add-Label $form 'Conversion libraries' 24 170 400 24)
    $choice = [Windows.Forms.ComboBox]::new()
    $choice.SetBounds(24,196,581,30)
    $choice.DropDownStyle = 'DropDownList'
    $choice.Items.AddRange(@('Recommended — PDF, Word, spreadsheets and WebP','Standard — adds table extraction and Parquet','Full — adds fonts, 3D and CAD','Core only — skip all library downloads'))
    $choice.SelectedIndex = 0
    $form.Controls.Add($choice)
    $estimateText = @('25–65 MB download for Python libraries','70–170 MB download for Python libraries',
        '140–270 MB download for Python libraries','No Python library download')
    $estimate = Add-Label $form ($estimateText[0]+'  ·  System engines are separate.') 24 229 581 24
    $choice.Add_SelectedIndexChanged({ $estimate.Text = $estimateText[$choice.SelectedIndex]+'  ·  System engines are separate.' })
    $office = Add-Check $form 'Install optional LibreOffice for additional Office formats' 258
    $media = Add-Check $form 'Install FFmpeg for audio and video conversions' 288
    [void](Add-Label $form 'Malafaty uses your existing Microsoft Office apps when available.' 24 326 578 26)

    $install = [Windows.Forms.Button]::new()
    $install.SetBounds(411,360,92,34)
    $install.Text = 'Install'
    $install.DialogResult = 'OK'
    $cancel = [Windows.Forms.Button]::new()
    $cancel.SetBounds(513,360,92,34)
    $cancel.Text = 'Cancel'
    $cancel.DialogResult = 'Cancel'
    $form.Controls.AddRange(@($install,$cancel))
    $form.AcceptButton = $install
    $form.CancelButton = $cancel

    try {
        while ($form.ShowDialog() -eq 'OK') {
            try {
                $path = InstallationPath $folder.Text.Trim()
                return @{
                    Destination=$path; Profile=@('minimal','standard','full','core')[$choice.SelectedIndex]
                    WithOffice=$office.Checked; WithMedia=$media.Checked
                }
            } catch { [void][Windows.Forms.MessageBox]::Show($_.Exception.Message,'Choose an installation folder','OK','Warning') }
        }
    } finally { $form.Dispose(); $logo.Dispose() }
}

function Set-ProgressLabel([string]$Text) {
    if ($progressLabel) { $progressLabel.Text = $Text; [Windows.Forms.Application]::DoEvents() }
}

function Run-Program([string]$File,[string[]]$Arguments) {
    $options = [Diagnostics.ProcessStartInfo]::new()
    $options.FileName = $File
    # Setup arguments are fixed tokens or ordinary Windows paths.
    $options.Arguments = (@($Arguments | ForEach-Object {
        '"' + ([string]$_ -replace '\\+$','$0$0') + '"'
    }) -join ' ')
    $options.UseShellExecute = $false
    $options.CreateNoWindow = $true
    $options.RedirectStandardOutput = $true
    $options.RedirectStandardError = $true
    $options.StandardOutputEncoding = [Text.UTF8Encoding]::new($false)
    $options.StandardErrorEncoding = [Text.UTF8Encoding]::new($false)
    $process = [Diagnostics.Process]::Start($options)
    try {
        $stdout = $process.StandardOutput.ReadToEndAsync()
        $stderr = $process.StandardError.ReadToEndAsync()
        while (!$process.WaitForExit(100)) {
            if ($progressForm) { [Windows.Forms.Application]::DoEvents() }
        }
        $log = ($stdout.GetAwaiter().GetResult()+[Environment]::NewLine+$stderr.GetAwaiter().GetResult()).Trim()
        if ($process.ExitCode -ne 0) {
            throw ("{0} failed ({1}).{2}{3}" -f [IO.Path]::GetFileName($File),$process.ExitCode,[Environment]::NewLine,$log)
        }
        return $log
    } finally { $process.Dispose() }
}

function Install-WinGet([string]$Id,[string[]]$Extra = @()) {
    $winget = Get-Command winget.exe -CommandType Application -ErrorAction SilentlyContinue
    if (!$winget) { throw 'Windows Package Manager (WinGet) is needed for the selected download.' }
    [void](Run-Program $winget.Source (@('install','--exact','--id',$Id,'--source','winget','--no-upgrade',
        '--disable-interactivity','--accept-source-agreements','--accept-package-agreements')+$Extra))
    $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' +
                [Environment]::GetEnvironmentVariable('Path','User') + ';' + $env:Path
}

function Install-Libraries([string]$App,[string]$Selected) {
    Set-ProgressLabel 'Downloading and installing conversion libraries…'
    [void](Run-Program $App @('engines','install',$Selected,'--yes'))
}

function Close-Workbench([string]$Folder) {
    $old = Join-Path $Folder 'MalafatyUI.exe'
    if (Test-Path -LiteralPath $old -PathType Leaf) {
        [void](Run-Program $old @('--quit'))
    }
    $names = @('Malafaty','MalafatyUI','MalafatyShell')
    $paths = @($names | ForEach-Object { Join-Path $Folder ($_+'.exe') })
    $deadline = [DateTime]::UtcNow.AddSeconds(6)
    do {
        $active = @(Get-Process -Name $names -ErrorAction SilentlyContinue | Where-Object { $_.Path -in $paths })
        if (!$active.Count) { return }
        Start-Sleep -Milliseconds 150
    } while ([DateTime]::UtcNow -lt $deadline)
    throw 'Close the remaining Malafaty windows and let active conversions finish, then try again.'
}

function CertificateStore {
    return [Security.Cryptography.X509Certificates.X509Store]::new('TrustedPeople','CurrentUser')
}

function Remove-LegacyMachineCertificate([string]$Fingerprint) {
    if ($Fingerprint -notmatch '^[A-Fa-f0-9]{40}$') { throw 'Invalid Malafaty certificate fingerprint.' }
    # Only legacy uninstall needs to remove a certificate added by older setup releases.
    $operation = @'
$ErrorActionPreference = 'Stop'
$fingerprint = '{FINGERPRINT}'
$name = 'CN=Malafaty Local Release'
$store = [Security.Cryptography.X509Certificates.X509Store]::new('TrustedPeople','LocalMachine')
try {
    $store.Open('ReadWrite')
    $match = @($store.Certificates | Where-Object { $_.Thumbprint -eq $fingerprint -and $_.Subject -eq $name })
    foreach ($item in $match) { $store.Remove($item) }
    exit 0
} catch { exit 5 }
finally { $store.Dispose() }
'@
    $operation = $operation.Replace('{FINGERPRINT}',$Fingerprint)
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($operation))
    $process = Start-Process -FilePath $systemPS -ArgumentList @('-NoProfile','-NonInteractive','-EncodedCommand',$encoded) -Verb RunAs -WindowStyle Hidden -Wait -PassThru
    if ($process.ExitCode -ne 0) { throw ('Windows did not remove the old Malafaty certificate. Exit code '+$process.ExitCode+'.') }
}

function Remove-MenuIdentity([string]$Folder) {
    $legacyIdentity = Join-Path $Folder 'MalafatyIdentity.exe'
    if ((Test-Path -LiteralPath $legacyIdentity -PathType Leaf) -and (Get-Command Get-AppxPackage -ErrorAction SilentlyContinue)) {
        $package = Get-AppxPackage -Name $packageName
        if ($package) { Remove-AppxPackage -Package $package.PackageFullName -ErrorAction Stop }
    }
    $ownership = Join-Path $Folder '.malafaty-certificate'
    if (Test-Path -LiteralPath $ownership -PathType Leaf) {
        $fingerprint = [IO.File]::ReadAllText($ownership).Trim()
        if ($fingerprint -match '^[A-Fa-f0-9]{40}$') {
            $store = CertificateStore
            try {
                $store.Open('ReadWrite')
                foreach ($cert in @($store.Certificates | Where-Object { $_.Thumbprint -eq $fingerprint -and $_.Subject -eq 'CN=Malafaty Local Release' })) {
                    $store.Remove($cert)
                }
            } finally { $store.Dispose() }
        }
        Remove-Item -LiteralPath $ownership
    }
    $machineOwnership = Join-Path $Folder '.malafaty-machine-certificate'
    if (Test-Path -LiteralPath $machineOwnership -PathType Leaf) {
        $fingerprint = [IO.File]::ReadAllText($machineOwnership).Trim()
        Remove-LegacyMachineCertificate $fingerprint
        Remove-Item -LiteralPath $machineOwnership
    }
}

function Remove-Installation([string]$Path) {
    $folder = InstallationPath $Path
    if (!(Test-Path -LiteralPath (Join-Path $folder $markerName) -PathType Leaf)) {
        throw 'The Malafaty installation marker is missing.'
    }
    $registered = Read-RegistryValue $previous 'InstallLocation'
    if (!$FilesOnly) {
        if ($registered -ne $folder) { throw 'This folder does not match the registered Malafaty installation.' }
        $prompt = 'Remove Malafaty from this Windows account? Your files, conversion history, and libraries will be kept.'
        if ([Windows.Forms.MessageBox]::Show($prompt,'Uninstall Malafaty','YesNo','Question','Button2') -ne 'Yes') { return }
        Close-Workbench $folder
        $app = Join-Path $folder 'Malafaty.exe'
        if (Test-Path -LiteralPath $app) { [void](Run-Program $app @('unintegrate')) }
        Remove-MenuIdentity $folder
    } elseif ($registered -eq $folder) {
        throw 'The file-only option cannot remove a registered installation.'
    }
    foreach ($name in $identityAssets) {
        $asset = Join-Path $folder ('Assets\'+$name)
        if (Test-Path -LiteralPath $asset) { Remove-Item -LiteralPath $asset }
    }
    foreach ($name in $payloadNames + @('MalafatyIdentity.exe','Malafaty-Desktop.msix','malafaty-signing.cer',$markerName)) {
        $file = Join-Path $folder $name
        if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
    }
    foreach ($dir in @((Join-Path $folder 'Assets'),$folder)) {
        if ((Test-Path -LiteralPath $dir) -and !@(Get-ChildItem -LiteralPath $dir -Force).Count) {
            [IO.Directory]::Delete($dir)
        }
    }
    if (!$FilesOnly) {
        Remove-Item -LiteralPath $shortcutPath,$uninstallShortcut -ErrorAction SilentlyContinue
        if (Test-Path -LiteralPath $previous) { Remove-Item -LiteralPath $previous }
        [void][Windows.Forms.MessageBox]::Show('Malafaty was removed.','Uninstall Malafaty','OK','Information')
    }
}

if ($Uninstall) {
    if (!$FilesOnly) { Use-WindowsForms }
    try {
        if ($WaitForUninstaller) { Wait-Process -Id $WaitForUninstaller -Timeout 10 -ErrorAction SilentlyContinue }
        $targetFolder = if ($Destination) { $Destination } else { $PSScriptRoot }
        Remove-Installation $targetFolder
    } catch {
        if (!$FilesOnly) { [void][Windows.Forms.MessageBox]::Show($_.Exception.Message,'Uninstall Malafaty','OK','Error') }
        throw
    } finally {
        if ($WaitForUninstaller -and (Split-Path -Leaf $PSScriptRoot) -like 'malafaty-uninstall-*') {
            Set-Location -LiteralPath ([IO.Path]::GetTempPath())
            Remove-Item -LiteralPath $PSCommandPath -ErrorAction SilentlyContinue
            if (!@(Get-ChildItem -LiteralPath $PSScriptRoot -Force).Count) { [IO.Directory]::Delete($PSScriptRoot) }
        }
    }
    return
}

if ($isWizard) {
    $options = Get-SetupOptions
    if (!$options) { return }
    $Destination = $options.Destination
    $Profile = $options.Profile
    $WithOffice = $options.WithOffice
    $WithMedia = $options.WithMedia
}
if (!$Destination) { throw 'Choose an installation folder.' }
$folder = InstallationPath $Destination
if (!$FilesOnly) {
    $installed = Read-RegistryValue $previous 'InstallLocation'
    if ($installed -and $installed -ne $folder -and (Test-Path -LiteralPath (Join-Path $installed $markerName))) {
        throw "Malafaty is already installed in $installed. Uninstall that copy before changing folders."
    }
}
if ($FilesOnly -and ($Profile -ne 'core' -or $WithOffice -or $WithMedia)) {
    throw 'File-only installation copies the portable app and uses only already installed engines.'
}
if ($isWizard) {
    $progressForm = New-Form 'Installing Malafaty' 550 118
    $progressForm.ControlBox = $false
    $progressLabel = Add-Label $progressForm 'Copying Malafaty…' 24 22 502 28
    $bar = [Windows.Forms.ProgressBar]::new()
    $bar.SetBounds(24,60,502,18)
    $bar.Style = 'Marquee'
    $progressForm.Controls.Add($bar)
    $progressForm.Show()
    [Windows.Forms.Application]::DoEvents()
}
$messages = [Collections.Generic.List[string]]::new()
try {
    if (!$FilesOnly) { Close-Workbench $folder }
    [void][IO.Directory]::CreateDirectory($folder)
    Assert-SafeDirectory (Join-Path $folder 'Assets')
    $assets = Join-Path $folder 'Assets'
    [void][IO.Directory]::CreateDirectory($assets)
    foreach ($name in $payloadNames) {
        try { Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination (Join-Path $folder $name) -Force }
        catch { throw ("Windows could not update $name. Quit Malafaty from the tray and run setup again. "+$_.Exception.Message) }
    }
    foreach ($name in $identityAssets) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination (Join-Path $assets $name) -Force
    }
    [IO.File]::WriteAllText((Join-Path $folder $markerName),'Malafaty 0.6.0')
    if ($FilesOnly) { return }

    $app = Join-Path $folder 'Malafaty.exe'
    try { if ($Profile -ne 'core') { Install-Libraries $app $Profile } }
    catch { $messages.Add('Python conversion libraries: '+$_.Exception.Message) }
    try {
        if ($WithOffice) {
            Set-ProgressLabel 'Installing LibreOffice…'
            Install-WinGet 'TheDocumentFoundation.LibreOffice'
        }
    } catch { $messages.Add('LibreOffice: '+$_.Exception.Message) }
    try {
        if ($WithMedia) {
            Set-ProgressLabel 'Installing FFmpeg…'
            Install-WinGet 'Gyan.FFmpeg' @('--scope','user')
        }
    } catch { $messages.Add('FFmpeg: '+$_.Exception.Message) }

    Set-ProgressLabel 'Adding the Windows right-click menu…'
    [void](Run-Program $app @('integrate'))

    $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcutPath)
    $shortcut.TargetPath = Join-Path $folder 'MalafatyUI.exe'
    $shortcut.IconLocation = (Join-Path $folder 'Malafaty.ico')+',0'
    $shortcut.WorkingDirectory = $folder
    $shortcut.Description = 'Open Malafaty'
    $shortcut.Save()

    $uninstaller = Join-Path $folder 'MalafatyUninstall.exe'
    $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($uninstallShortcut)
    $shortcut.TargetPath = $uninstaller
    $shortcut.IconLocation = (Join-Path $folder 'Malafaty.ico')+',0'
    $shortcut.WorkingDirectory = $folder
    $shortcut.Description = 'Uninstall Malafaty'
    $shortcut.Save()

    New-Item -Path $previous -Force | Out-Null
    $uninstallCommand = '"{0}"' -f $uninstaller
    foreach ($entry in @{
        DisplayName='Malafaty'; DisplayVersion='0.6.0'; DisplayIcon=(Join-Path $folder 'Malafaty.ico')
        InstallLocation=$folder; UninstallString=$uninstallCommand
    }.GetEnumerator()) { New-ItemProperty -LiteralPath $previous -Name $entry.Key -Value $entry.Value -Force | Out-Null }
} finally {
    if ($progressForm) { $progressForm.Close(); $progressForm.Dispose() }
}
if ($isWizard) {
    $place = 'Right-click a file on your desktop or in File Explorer. Use Open with and choose Malafaty, or use Malafaty · Convert To under Show more options on Windows 11.'
    $report = @("Malafaty is installed in $folder.",$place)
    if ($messages.Count) { $report += @('Some optional components need attention.') + $messages }
    [void][Windows.Forms.MessageBox]::Show(($report -join ([Environment]::NewLine*2)),'Malafaty Setup')
    Start-Process -FilePath (Join-Path $folder 'MalafatyUI.exe') -WindowStyle Normal
}
