param(
    [Parameter(Mandatory=$true)][ValidateSet('plan','register','unregister','message','pages','advanced','notify','tray','history-ui','engines-ui','preferences-ui')][string]$Mode,
    [Parameter(Mandatory=$true)][string]$App,
    [Parameter(Mandatory=$true)][string]$State,
    [switch]$ReadPayload
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
$data = if ($ReadPayload) { [Console]::In.ReadToEnd() | ConvertFrom-Json }
$settingsFile = Join-Path $State 'settings.json'
$culture = if (Test-Path -LiteralPath $settingsFile) {
    (Get-Content -Raw -Encoding UTF8 -LiteralPath $settingsFile | ConvertFrom-Json).language
} else { 'en' }
if ($culture -ne 'ar') { $culture = 'en' }
function Local([string]$En,[string]$Ar) { if ($culture -eq 'ar') { $Ar } else { $En } }

$menuFile = Join-Path $State 'menus.json'
$allFilesVerb = 'Software\Classes\*\shell\OfflineConverter'
$applicationKey = 'Software\Classes\Applications\MalafatyShell.exe'
$openWithClass = 'Malafaty.File'
$openWithClassKey = 'Software\Classes\'+$openWithClass

function MenuPlan {
    $menu = Get-Content -Raw -Encoding UTF8 -LiteralPath $menuFile | ConvertFrom-Json
    $launcher = Join-Path (Split-Path -Parent $App) 'MalafatyShell.exe'
    $prefix = '"{0}" ' -f $launcher
    $result = [Collections.Generic.List[object]]::new()
    $title = (Local 'Malafaty' 'ملفاتي')+' · '+$menu.title.$culture
    $appIcon = Join-Path (Split-Path -Parent $App) 'Malafaty.ico'
    $result.Add(@{Key=$allFilesVerb;Label=$title;Icon=$appIcon;Command=($prefix+'formats -- "%1"')})
    foreach ($property in $menu.sources.PSObject.Properties) {
        $source = $property.Value
        $entries = @($source.entries | Where-Object { $_.minimum -lt 2 })
        if ($null -eq $entries -or $entries.Count -eq 0) { continue }
        foreach ($ext in $source.extensions) {
            $key = 'Software\Classes\SystemFileAssociations\.{0}\shell\OfflineConverter' -f $ext
            $result.Add(@{Key=$key;Label=$title;Icon=$appIcon;Submenu=$true})
            $index = 0
            $haveTools = $false
            foreach ($entry in @($entries | Where-Object {$_.group -ne 'more'})) {
                $index++
                $icon = switch -Wildcard ($entry.icon) {
                    '*image*' {'shell32.dll,143'}
                    '*audio*' {'shell32.dll,137'}
                    '*video*' {'shell32.dll,116'}
                    '*package*' {'shell32.dll,165'}
                    default {'shell32.dll,1'}
                }
                $flag = 0
                if ($entry.group -eq 'tool' -and !$haveTools) { $flag = 32; $haveTools = $true }
                $result.Add(@{
                    Key=('{0}\shell\{1:00}-{2}' -f $key,$index,$entry.id)
                    Label=$entry.$culture; Icon=$icon; Flags=$flag
                    Command=($prefix+'submit-shell --to '+$entry.id+' -- "%1"')
                })
            }
            $index++
            $result.Add(@{
                Key=('{0}\shell\{1:00}-more' -f $key,$index)
                Label=($menu.more.$culture+'…');Icon='shell32.dll,4';Flags=32
                Command=($prefix+'formats -- "%1"')
            })
            $index++
            $result.Add(@{
                Key=('{0}\shell\{1:00}-advanced' -f $key,$index)
                Label=$menu.advanced.$culture;Icon='shell32.dll,21'
                Command=($prefix+'advanced -- "%1"')
            })
        }
    }
    return $result
}

function RemoveMenu {
    $user = [Microsoft.Win32.Registry]::CurrentUser
    $user.DeleteSubKeyTree($allFilesVerb,$false)
    $types = $user.OpenSubKey($applicationKey+'\SupportedTypes')
    if ($types) {
        try { $extensions = $types.GetValueNames() } finally { $types.Dispose() }
        foreach ($ext in $extensions) {
            $with = $user.OpenSubKey(('Software\Classes\{0}\OpenWithProgids' -f $ext),$true)
            if ($with) {
                try { $with.DeleteValue($openWithClass,$false) } finally { $with.Dispose() }
            }
        }
    }
    $user.DeleteSubKeyTree($applicationKey,$false)
    $user.DeleteSubKeyTree($openWithClassKey,$false)
    $root = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Classes\SystemFileAssociations',$true)
    if ($null -eq $root) { return }
    try {
        foreach ($name in $root.GetSubKeyNames()) {
            $root.DeleteSubKeyTree($name+'\shell\OfflineConverter',$false)
        }
    } finally { $root.Dispose() }
}

function RegisterOpenWith($Plan) {
    $user = [Microsoft.Win32.Registry]::CurrentUser
    $fallback = $Plan | Where-Object { $_.Key -eq $allFilesVerb } | Select-Object -First 1
    $name = Local 'Malafaty' 'ملفاتي'
    [Microsoft.Win32.Registry]::SetValue('HKEY_CURRENT_USER\'+$applicationKey,'FriendlyAppName',$name)
    [Microsoft.Win32.Registry]::SetValue('HKEY_CURRENT_USER\'+$applicationKey+'\shell\open\command','',$fallback.Command)
    [Microsoft.Win32.Registry]::SetValue('HKEY_CURRENT_USER\'+$openWithClassKey,'',$name)
    [Microsoft.Win32.Registry]::SetValue('HKEY_CURRENT_USER\'+$openWithClassKey+'\DefaultIcon','',$fallback.Icon)
    [Microsoft.Win32.Registry]::SetValue('HKEY_CURRENT_USER\'+$openWithClassKey+'\shell\open\command','',$fallback.Command)
    $types = $user.CreateSubKey($applicationKey+'\SupportedTypes')
    try {
        foreach ($item in $Plan) {
            if (!$item.Submenu -or $item.Key -notmatch '\\SystemFileAssociations\\(\.[a-z0-9]+)\\shell\\OfflineConverter$') { continue }
            $ext = $Matches[1]
            $types.SetValue($ext,'')
            $with = $user.CreateSubKey(('Software\Classes\{0}\OpenWithProgids' -f $ext))
            try { $with.SetValue($openWithClass,[byte[]]@(),[Microsoft.Win32.RegistryValueKind]::None) }
            finally { $with.Dispose() }
        }
    } finally { $types.Dispose() }
}

if ($Mode -eq 'plan') {
    ConvertTo-Json -Depth 5 -InputObject @(MenuPlan)
    return
}
if ($Mode -in @('register','unregister')) {
    $plan = if ($Mode -eq 'register') { @(MenuPlan) } else { @() }
    RemoveMenu
    foreach ($item in $plan) {
        $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($item.Key)
        try {
            $key.SetValue('MUIVerb',$item.Label)
            $key.SetValue('Icon',$item.Icon)
            if ($item.Flags) {
                $key.SetValue('CommandFlags',[int]$item.Flags,[Microsoft.Win32.RegistryValueKind]::DWord)
            }
            if ($item.Submenu) { $key.SetValue('SubCommands','') }
            if ($item.Command) {
                $key.SetValue('MultiSelectModel','Document')
                $command = $key.CreateSubKey('command')
                try { $command.SetValue('',$item.Command) } finally { $command.Dispose() }
            }
        } finally { $key.Dispose() }
    }
    if ($Mode -eq 'register') { RegisterOpenWith $plan }
    return
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()

function ShowMessage([string]$Title,[string]$Body) {
    $f = NewForm $Title 680 400
    $box = [Windows.Forms.TextBox]::new()
    $box.Multiline = $true
    $box.ReadOnly = $true
    $box.ScrollBars = 'Both'
    $box.Dock = 'Fill'
    $box.Text = $Body
    $f.Controls.Add($box)
    [void]$f.ShowDialog()
    $f.Dispose()
}
function NewForm([string]$Title,[int]$Width,[int]$Height) {
    $f = [Windows.Forms.Form]::new()
    $f.Text = $Title
    $f.Width = $Width
    $f.Height = $Height
    $f.StartPosition = 'CenterScreen'
    $f.Font = [Drawing.SystemFonts]::MessageBoxFont
    if ($culture -eq 'ar') { $f.RightToLeft = 'Yes'; $f.RightToLeftLayout = $true }
    $theme = Get-ItemPropertyValue -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' -Name AppsUseLightTheme -ErrorAction SilentlyContinue
    if ($null -ne $theme -and $theme -eq 0 -and ![Windows.Forms.SystemInformation]::HighContrast) {
        $f.Add_Shown({ SetDarkColors $this })
    }
    return $f
}
function SetDarkColors($Control) {
    $Control.ForeColor = [Drawing.Color]::FromArgb(242,242,242)
    $Control.BackColor = [Drawing.Color]::FromArgb(32,32,32)
    if ($Control -is [Windows.Forms.TextBoxBase] -or $Control -is [Windows.Forms.ListControl] -or $Control -is [Windows.Forms.Button]) {
        $Control.BackColor = [Drawing.Color]::FromArgb(49,49,49)
    }
    if ($Control -is [Windows.Forms.Button]) {
        $Control.UseVisualStyleBackColor = $false
        $Control.FlatStyle = 'Flat'
    }
    foreach ($child in $Control.Controls) { SetDarkColors $child }
}
function ActionButton($Parent,[string]$Text,[scriptblock]$Action) {
    $button = [Windows.Forms.Button]::new()
    $button.AutoSize = $true
    $button.Text = $Text
    $button.Add_Click($Action)
    $Parent.Controls.Add($button)
    return $button
}
function AppCommand([string[]]$Arguments) {
    $result = & $App @Arguments 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) { throw $result.Trim() }
    return $result.Trim()
}
function AskText([string]$Title,[string]$Label,[string]$Starting='') {
    $f = NewForm $Title 480 165
    $f.FormBorderStyle = 'FixedDialog'
    $labelControl = [Windows.Forms.Label]::new()
    $labelControl.SetBounds(14,13,430,23)
    $labelControl.Text = $Label
    $entry = [Windows.Forms.TextBox]::new()
    $entry.SetBounds(14,41,430,25)
    $entry.Text = $Starting
    $ok = [Windows.Forms.Button]::new()
    $ok.SetBounds(343,77,101,29)
    $ok.Text = Local 'Continue' 'متابعة'
    $ok.DialogResult = 'OK'
    $f.Controls.AddRange(@($labelControl,$entry,$ok))
    $f.AcceptButton = $ok
    $v = if ($f.ShowDialog() -eq 'OK') { $entry.Text.Trim() }
    $f.Dispose()
    return $v
}
function JobDialog($Job) {
    $f = NewForm (Local 'Conversion details' 'تفاصيل التحويل') 750 430
    $bar = [Windows.Forms.FlowLayoutPanel]::new()
    $bar.Dock = 'Bottom'
    $bar.Height = 48
    $bar.Padding = [Windows.Forms.Padding]::new(6)
    $text = [Windows.Forms.TextBox]::new()
    $text.Multiline = $true
    $text.ReadOnly = $true
    $text.ScrollBars = 'Both'
    $text.Dock = 'Fill'
    $text.Text = (@($Job.target + ' · ' + $Job.status) + @($Job.inputs) + @($Job.outputs) + @($Job.warnings) + @($Job.errors) | Where-Object { $_ }) -join [Environment]::NewLine
    $f.Controls.Add($text)
    $f.Controls.Add($bar)
    $jobId = $Job.id
    if ($Job.outputs.Count -gt 0) {
        [void](ActionButton $bar (Local 'Open output' 'فتح الملف الناتج') { try { [void](AppCommand @('open','file',$jobId)) } catch { ShowMessage 'Malafaty' $_.Exception.Message } })
        [void](ActionButton $bar (Local 'Open folder' 'فتح المجلد') { try { [void](AppCommand @('open','folder',$jobId)) } catch { ShowMessage 'Malafaty' $_.Exception.Message } })
    }
    if ($Job.status -in @('failed','partial','interrupted')) {
        [void](ActionButton $bar (Local 'Retry' 'إعادة المحاولة') { try { [void](AppCommand @('retry',$jobId)); $f.Close() } catch { ShowMessage 'Malafaty' $_.Exception.Message } })
    }
    [void]$f.ShowDialog()
    $f.Dispose()
}
function ShowHistory {
    $jobs = AppCommand @('history','--json') | ConvertFrom-Json
    $f = NewForm (Local 'Conversion history' 'سجل التحويل') 730 420
    $list = [Windows.Forms.ListBox]::new()
    $list.Dock = 'Fill'
    foreach ($job in $jobs) {
        [void]$list.Items.Add(('{0}  ·  {1}  ·  {2}' -f $job.status,$job.target,($job.inputs | ForEach-Object {[IO.Path]::GetFileName($_)})))
    }
    $list.Add_DoubleClick({ if ($list.SelectedIndex -ge 0) { JobDialog @($jobs)[$list.SelectedIndex] } })
    $f.Controls.Add($list)
    [void]$f.ShowDialog()
    $f.Dispose()
}
function EngineDialog {
    $f = NewForm (Local 'Conversion engines' 'محركات التحويل') 800 510
    $bar = [Windows.Forms.FlowLayoutPanel]::new()
    $bar.Height = 48
    $bar.Dock = 'Bottom'
    $box = [Windows.Forms.TextBox]::new()
    $box.Multiline = $true
    $box.ReadOnly = $true
    $box.ScrollBars = 'Both'
    $box.Dock = 'Fill'
    $box.Text = AppCommand @('engines')
    [void](ActionButton $bar (Local 'Refresh' 'تحديث') {
        try { [void](AppCommand @('engines','refresh')); $box.Text = AppCommand @('engines') }
        catch { ShowMessage 'Malafaty' $_.Exception.Message }
    })
    [void](ActionButton $bar (Local 'Check for package updates' 'البحث عن تحديثات الحزم') {
        if ([Windows.Forms.MessageBox]::Show((Local 'Connect to PyPI to check for Python package updates?' 'هل تريد الاتصال بـ PyPI للتحقق من تحديثات حزم بايثون؟'),'Malafaty','YesNo') -eq 'Yes') {
            try { $box.Text = AppCommand @('engines','updates','--yes') }
            catch { ShowMessage 'Malafaty' $_.Exception.Message }
        }
    })
    [void](ActionButton $bar (Local 'Installation profiles' 'ملفات التثبيت') {
        try {
            $profile = AskText (Local 'Installation profiles' 'ملفات التثبيت') 'minimal / standard / full / custom'
            if (!$profile) { return }
            $selected = @()
            if ($profile -eq 'custom') {
                $names = AskText (Local 'Optional packages' 'الحزم الاختيارية') 'pypdf pypdfium2 python-docx python-pptx openpyxl Pillow pdfplumber pyarrow fonttools trimesh cadquery-ocp-novtk'
                if (!$names) { return }; $selected = @($names -split '\s+')
            }
            $estimate = AppCommand (@('engines','profile',$profile)+$selected)
            $question = $estimate+[Environment]::NewLine+(Local 'Download and install the Python packages?' 'هل تريد تنزيل حزم بايثون وتثبيتها؟')
            if ([Windows.Forms.MessageBox]::Show($question,'Malafaty','YesNo') -eq 'Yes') {
                $f.Cursor = [Windows.Forms.Cursors]::WaitCursor
                try { [void](AppCommand (@('engines','install',$profile,'--yes')+$selected)); $box.Text = AppCommand @('engines') }
                finally { $f.Cursor = [Windows.Forms.Cursors]::Default }
            }
        } catch { ShowMessage 'Malafaty' $_.Exception.Message }
    })
    [void](ActionButton $bar (Local 'Remove optional packages' 'إزالة الحزم الاختيارية') {
        if ([Windows.Forms.MessageBox]::Show((Local 'Remove the app-managed Python environment?' 'هل تريد إزالة بيئة بايثون التي يديرها التطبيق؟'),'Malafaty','YesNo') -eq 'Yes') {
            try { [void](AppCommand @('engines','remove','--yes')); $box.Text = AppCommand @('engines') }
            catch { ShowMessage 'Malafaty' $_.Exception.Message }
        }
    })
    $f.Controls.Add($box)
    $f.Controls.Add($bar)
    [void]$f.ShowDialog()
    $f.Dispose()
}
function ShowAdvanced($Arguments) {
    $files = @($Arguments.files | Where-Object { $_ })
    $options = @($Arguments.options | Where-Object { $_ })
    if (!$files.Count) {
        $picker = [Windows.Forms.OpenFileDialog]::new()
        $picker.Multiselect = $true
        if ($picker.ShowDialog() -ne 'OK') { $picker.Dispose(); return }
        $files = @($picker.FileNames)
        $picker.Dispose()
        $options = @(AppCommand (@('menu') + $files) | ConvertFrom-Json)
    }
    $f = NewForm (Local 'Advanced options' 'خيارات متقدمة') 760 460
    $bar = [Windows.Forms.FlowLayoutPanel]::new()
    $bar.Height = 48
    $bar.Dock = 'Bottom'
    $choice = [Windows.Forms.ComboBox]::new()
    $choice.DropDownStyle = 'DropDownList'
    $choice.Dock = 'Top'
    foreach ($option in $options) { if ($null -ne $option) { [void]$choice.Items.Add($option.$culture) } }
    $warning = [Windows.Forms.TextBox]::new()
    $warning.ReadOnly = $true
    $warning.Multiline = $true
    $warning.Dock = 'Fill'
    $warning.ScrollBars = 'Vertical'
    $choice.Add_SelectedIndexChanged({
        $warning.Text = (@($files) + @('',$options[$choice.SelectedIndex].warning)) -join [Environment]::NewLine
    })
    if ($choice.Items.Count) { $choice.SelectedIndex = 0 }
    else { $warning.Text = Local 'No routes available for this selection.' 'لا توجد تحويلات متاحة لهذا التحديد.' }
    $go = ActionButton $bar (Local 'Convert' 'تحويل') {
        try {
            $entry = $options[$choice.SelectedIndex]
            $argsList = @('convert','--to',$entry.id)
            if ($entry.parameter) {
                $pages = AskText (Local 'Extract pages' 'استخراج الصفحات') (Local 'Page range, for example 1,3-5' 'نطاق الصفحات، مثلاً 1,3-5')
                if (!$pages) { return }; $argsList += @('--pages',$pages)
            }
            if ($entry.id -match '^(png|jpg|webp|pptx|ocr-)') {
                $dpi = AskText (Local 'Rendering resolution' 'دقة العرض') (Local 'DPI (72–400)' 'الدقة (72–400)') '150'
                if (!$dpi) { return }; $argsList += @('--dpi',$dpi)
            }
            if ($entry.id -eq 'jpg') {
                $quality = AskText (Local 'JPEG quality' 'جودة JPEG') (Local 'Quality (1–100)' 'الجودة (1–100)') '90'
                if (!$quality) { return }; $argsList += @('--jpeg-quality',$quality)
            }
            if ($entry.id -match '^ocr-') {
                $lang = AskText (Local 'OCR language' 'لغة التعرف الضوئي') 'eng / ara / eng+ara' 'eng+ara'
                if (!$lang) { return }; $argsList += @('--language',$lang)
            }
            [void](AppCommand ($argsList + @('--') + $files))
            $f.Close()
        } catch { ShowMessage 'Malafaty' $_.Exception.Message }
    }
    $go.Enabled = $choice.Items.Count -gt 0
    [void](ActionButton $bar (Local 'Engine manager' 'إدارة المحركات') { EngineDialog })
    $f.Controls.Add($warning)
    $f.Controls.Add($choice)
    $f.Controls.Add($bar)
    [void]$f.ShowDialog()
    $f.Dispose()
}
function EditFavorites {
    $preferences = AppCommand @('settings') | ConvertFrom-Json
    $catalog = AppCommand @('menu') | ConvertFrom-Json
    $labels = @{}
    foreach ($source in $catalog.sources.PSObject.Properties) {
        foreach ($entry in $source.Value.entries) {
            if ($entry -and $entry.group -ne 'tool') { $labels[$entry.id] = $entry.$culture }
        }
    }
    $order = @($preferences.favorites | Where-Object { $_ })
    $added = @($labels.Keys | Where-Object { $_ -notin $order } | Sort-Object { $labels[$_] })
    $title = Local 'Favorite formats' 'الصيغ المفضلة'
    $form = NewForm $title 520 535
    $choices = [Windows.Forms.CheckedListBox]::new()
    $choices.CheckOnClick = $true
    $choices.DisplayMember = 'Label'
    $choices.Dock = 'Fill'
    $caption = [Windows.Forms.Label]::new()
    $caption.Text = Local 'Choose up to 12 formats. Move your favorites into the order you want.' 'اختر حتى 12 صيغة، ورتّبها حسب رغبتك.'
    $caption.Dock = 'Top'
    $caption.Height = 40
    $caption.Padding = [Windows.Forms.Padding]::new(8)
    foreach ($id in $order + $added) {
        $name = if ($labels.ContainsKey($id)) { $labels[$id] } else { $id.ToUpperInvariant() }
        [void]$choices.Items.Add([pscustomobject]@{Id=$id;Label=$name},($id -in $order))
    }
    $buttons = [Windows.Forms.FlowLayoutPanel]::new()
    $buttons.Dock = 'Bottom'
    $buttons.Height = 52
    $buttons.Padding = [Windows.Forms.Padding]::new(7)
    function Move-Choice([int]$Step) {
        $from = $choices.SelectedIndex
        $destination = $from + $Step
        if ($from -lt 0 -or $destination -lt 0 -or $destination -ge $choices.Items.Count) { return }
        $item = $choices.Items[$from]
        $isChecked = $choices.GetItemChecked($from)
        $choices.Items.RemoveAt($from)
        $choices.Items.Insert($destination,$item)
        $choices.SetItemChecked($destination,$isChecked)
        $choices.SelectedIndex = $destination
    }
    [void](ActionButton $buttons (Local 'Move up' 'حرّك لأعلى') { Move-Choice -1 })
    [void](ActionButton $buttons (Local 'Move down' 'حرّك لأسفل') { Move-Choice 1 })
    [void](ActionButton $buttons (Local 'Save favorites' 'احفظ المفضلة') {
        try {
            $saved = ($choices.CheckedItems | ForEach-Object { $_.Id }) -join ','
            if (!$saved) { $saved = ' ' }
            [void](AppCommand @('settings','favorites',$saved))
            $form.Close()
        } catch { ShowMessage $title $_.Exception.Message }
    })
    $form.Controls.AddRange(@($choices,$caption,$buttons))
    [void]$form.ShowDialog()
    $form.Dispose()
}
function ShowTray {
    $mutex = [Threading.Mutex]::new($false,'Local\MalafatyTray')
    if (!$mutex.WaitOne(0)) { $mutex.Dispose(); return }
    $icon = [Windows.Forms.NotifyIcon]::new()
    $icon.Icon = [Drawing.Icon]::new((Join-Path (Split-Path -Parent $App) 'Malafaty.ico'))
    $icon.Text = 'Malafaty'
    $icon.ContextMenuStrip = [Windows.Forms.ContextMenuStrip]::new()
    $open = $icon.ContextMenuStrip.Items.Add((Local 'Convert files' 'تحويل الملفات'))
    $open.Add_Click({ ShowAdvanced $null })
    $history = $icon.ContextMenuStrip.Items.Add((Local 'History' 'السجل'))
    $history.Add_Click({ ShowHistory })
    $engines = $icon.ContextMenuStrip.Items.Add((Local 'Conversion engines' 'محركات التحويل'))
    $engines.Add_Click({ EngineDialog })
    $favorites = $icon.ContextMenuStrip.Items.Add((Local 'Favorite formats' 'الصيغ المفضلة'))
    $favorites.Add_Click({ EditFavorites })
    $language = $icon.ContextMenuStrip.Items.Add((Local 'Language' 'اللغة'))
    $language.Add_Click({
        try {
            $next = AskText (Local 'Language' 'اللغة') 'en / ar' $culture
            if ($next) { [void](AppCommand @('settings','language',$next)); $script:culture = $next }
        } catch { ShowMessage 'Malafaty' $_.Exception.Message }
    })
    $exit = $icon.ContextMenuStrip.Items.Add((Local 'Exit' 'خروج'))
    $exit.Add_Click({ [Windows.Forms.Application]::ExitThread() })
    $icon.Visible = $true
    try { [Windows.Forms.Application]::Run() }
    finally { $icon.Dispose(); $mutex.ReleaseMutex(); $mutex.Dispose() }
}
function ShowNotification($Job) {
    $icon = [Windows.Forms.NotifyIcon]::new()
    $icon.Icon = [Drawing.Icon]::new((Join-Path (Split-Path -Parent $App) 'Malafaty.ico'))
    $icon.Text = 'Malafaty'
    $icon.Visible = $true
    $title = if ($Job.status -eq 'completed') { Local 'Conversion complete' 'اكتمل التحويل' } else { Local 'Conversion needs attention' 'التحويل يحتاج إلى متابعة' }
    $icon.BalloonTipTitle = $title
    $icon.BalloonTipText = [IO.Path]::GetFileName([string]$Job.inputs[0])
    $icon.BalloonTipIcon = if ($Job.status -eq 'completed') { 'Info' } else { 'Warning' }
    $timer = [Windows.Forms.Timer]::new()
    $timer.Interval = 18000
    $timer.Add_Tick({ $timer.Stop(); [Windows.Forms.Application]::ExitThread() })
    $icon.Add_BalloonTipClicked({ $timer.Stop(); try { JobDialog $Job } finally { [Windows.Forms.Application]::ExitThread() } })
    $icon.ShowBalloonTip(12000)
    $timer.Start()
    try { [Windows.Forms.Application]::Run() }
    finally { $timer.Dispose(); $icon.Dispose() }
}
switch ($Mode) {
    'message' { ShowMessage $data.title $data.body }
    'pages' { AskText (Local 'Extract pages' 'استخراج الصفحات') (Local 'Page range, for example 1,3-5' 'نطاق الصفحات، مثلاً 1,3-5') }
    'advanced' { ShowAdvanced $data }
    'notify' { ShowNotification $data }
    'tray' { ShowTray }
    'history-ui' { ShowHistory }
    'engines-ui' { EngineDialog }
    'preferences-ui' { EditFavorites }
}
