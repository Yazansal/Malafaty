# Invoked only by the per-user NSIS preinstall hook. Its private plug-in
# directory holds the uninstaller copy and staged tools until setup exits.
param(
    [Parameter(Mandatory)][string]$Destination,
    [Parameter(Mandatory)][string]$Registration
)
$ErrorActionPreference = 'Stop'

function Confirm-V2Binary([string]$Path) {
    $file = [IO.FileInfo]::new($Path)
    if (!$file.Exists -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        $file.VersionInfo.ProductName -ne 'Malafaty V2' -or $file.VersionInfo.ProductMajorPart -ne 2) {
        throw "Cannot verify the Malafaty V2 file at $Path. Repair V2 or remove it in Windows Settings."
    }
}

function Confirm-LocalFolder([string]$Path) {
    if ($Path -notmatch '^[A-Za-z]:\\' -or $Path.Contains('"')) {
        throw 'Malafaty setup requires a local installation folder.'
    }
    $dir = [IO.DirectoryInfo]::new($Path)
    if (!$dir.Exists -or !$dir.Parent -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Cannot verify the installation folder at $Path."
    }
    return $dir.FullName.TrimEnd('\')
}

# Do not stage files from linked directories or let the old uninstaller
# traverse a junction out of its own tool cache.
function Confirm-ToolFolders([IO.DirectoryInfo]$Folder) {
    if (!$Folder.Exists) { return }
    if ($Folder.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "Cannot safely migrate the linked folder $($Folder.FullName)."
    }
    foreach ($child in $Folder.EnumerateDirectories()) { Confirm-ToolFolders $child }
}

function Save-ToolFile([string]$RelativePath) {
    $source = [IO.Path]::Combine($oldTools, $RelativePath)
    $target = [IO.Path]::Combine($newTools, $RelativePath)
    if (![IO.File]::Exists($source) -or ($oldTools -ne $newTools -and [IO.File]::Exists($target))) { return }
    if ([IO.File]::GetAttributes($source) -band [IO.FileAttributes]::ReparsePoint) { return }
    $copy = [IO.Path]::Combine($stage, $RelativePath)
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($copy))
    [IO.File]::Copy($source, $copy)
    $saved.Add($RelativePath)
}

try {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($Registration)
    if (!$key) { exit 0 }
    try {
        $old = Confirm-LocalFolder ([string]$key.GetValue('InstallLocation')).Trim('"')
        $uninstaller = [IO.Path]::Combine($old, 'uninstall.exe')
        # Never execute a command line taken from the registry.
        if ($key.GetValue('DisplayName') -ne 'Malafaty V2' -or
            $key.GetValue('DisplayVersion') -notmatch '^2\.' -or
            ([string]$key.GetValue('UninstallString')).Trim('"') -ne $uninstaller) {
            throw 'Cannot confirm the Malafaty V2 registration. Remove V2 in Windows Settings and retry.'
        }
    } finally {
        $key.Dispose()
    }
    $new = Confirm-LocalFolder $Destination
    $oldApp = [IO.Path]::Combine($old, 'malafaty.exe')
    Confirm-V2Binary $oldApp
    Confirm-V2Binary $uninstaller

    # A silent V2 uninstall can force-close an open editor. Leave both
    # versions untouched until the user has quit them.
    foreach ($process in [Diagnostics.Process]::GetProcessesByName('malafaty')) {
        if ($process.MainModule.FileName -in @($oldApp, [IO.Path]::Combine($new, 'malafaty.exe'))) {
            throw 'Save your work, quit Malafaty and Malafaty V2 from the system tray, then retry.'
        }
    }

    $oldTools = [IO.Path]::Combine($old, 'engines')
    $newTools = [IO.Path]::Combine($new, 'engines')
    if ($new.StartsWith("$oldTools\", [StringComparison]::OrdinalIgnoreCase) -or $new -eq $oldTools) {
        throw 'Choose a destination outside the Malafaty V2 engines folder.'
    }
    Confirm-ToolFolders $oldTools
    if ($newTools -ne $oldTools) { Confirm-ToolFolders $newTools }
    $stage = [IO.Path]::Combine($PSScriptRoot, [IO.Path]::GetRandomFileName())
    $saved = [Collections.Generic.List[string]]::new()
    # Limit core files to the new package manifest. The normal --prepare-runtime
    # pass checks every restored file and repairs any changed or missing bytes.
    foreach ($line in [IO.File]::ReadLines("$PSScriptRoot\runtime.index")) {
        Save-ToolFile ($line.Split([char]9)[2])
    }
    # Both V2 converter packages contain only top-level files. Keep an existing
    # destination installation intact and ignore tools the app doesn't own.
    foreach ($tool in 'pandoc', 'imagemagick') {
        $folder = [IO.Path]::Combine($oldTools, $tool)
        if (![IO.File]::Exists("$folder\.malafaty-tool")) { continue }
        if ($oldTools -ne $newTools -and [IO.Directory]::Exists("$newTools\$tool")) { continue }
        foreach ($path in [IO.Directory]::GetFiles($folder)) {
            Save-ToolFile ([IO.Path]::Combine($tool, [IO.Path]::GetFileName($path)))
        }
    }

    # NSIS _?= must be the final argument, with no quotes around the path.
    # The copy lets the uninstaller delete its original and makes WaitForExit
    # wait for actual removal. Omit /DELETEAPPDATA and /UPDATE to keep user
    # data while removing the old shortcuts, menu items and registration.
    $copy = [IO.Path]::Combine($PSScriptRoot, 'remove-v2.exe')
    [IO.File]::Copy($uninstaller, $copy, $true)
    Confirm-V2Binary $copy
    $start = [Diagnostics.ProcessStartInfo]::new($copy, "/S _?=$old")
    $start.UseShellExecute = $false
    $start.WorkingDirectory = $PSScriptRoot
    $removal = [Diagnostics.Process]::Start($start)
    $removal.WaitForExit()
    if ($removal.ExitCode -ne 0 -or [IO.File]::Exists($oldApp) -or [IO.File]::Exists($uninstaller) -or
        [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($Registration)) {
        throw 'V2 did not finish uninstalling. Close Malafaty and check Installed apps in Windows Settings.'
    }

    foreach ($relative in $saved) {
        $target = [IO.Path]::Combine($newTools, $relative)
        if ([IO.File]::Exists($target)) { continue }
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
        [IO.File]::Move([IO.Path]::Combine($stage, $relative), $target)
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
