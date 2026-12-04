using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Forms = System.Windows.Forms;

internal static class Desktop
{
    internal static readonly string Folder = AppDomain.CurrentDomain.BaseDirectory;
    private const string Session = @"Local\Malafaty.Workbench";
    private const string Reveal = Session + ".Open";
    private const string Exit = Session + ".Quit";

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length == 1 && args[0] == "--quit") { Signal(Exit); return 0; }
        var files = args.SkipWhile(arg => arg != "--").Skip(1).ToArray();
        var openOptions = args.Contains("--advanced");
        var toolArgument = args.TakeWhile(arg => arg != "--").FirstOrDefault(arg => arg.StartsWith("--tool=", StringComparison.Ordinal));
        var openToolbox = args.Contains("--toolbox");
        var fromExplorer = args.Contains("--formats") || openOptions || openToolbox || toolArgument != null || files.Length > 0;
        bool primary;
        using (var single = new Mutex(true, Session, out primary))
        {
            if (!primary && !fromExplorer) { Signal(Reveal); return 0; }

            var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
            Workbench desk = null;
            try
            {
                desk = new Workbench(primary, files, fromExplorer, toolArgument == null ? null : toolArgument.Substring(7));
                if (openToolbox) desk.SelectPage("toolbox");
                if (openOptions) ((Expander)desk.Window.FindName("AdvancedPanel")).IsExpanded = true;
                if (!primary)
                {
                    desk.Window.Closed += delegate { app.Shutdown(); };
                    app.Run(desk.Window);
                    return 0;
                }

                using (var show = new EventWaitHandle(false, EventResetMode.AutoReset, Reveal))
                using (var quit = new EventWaitHandle(false, EventResetMode.AutoReset, Exit))
                using (var icon = CreateTray(desk))
                {
                    var showWait = ThreadPool.RegisterWaitForSingleObject(
                        show, delegate { app.Dispatcher.BeginInvoke(new Action(desk.Show)); }, null, -1, false);
                    var quitWait = ThreadPool.RegisterWaitForSingleObject(
                        quit, delegate { app.Dispatcher.BeginInvoke(new Action(desk.Quit)); }, null, -1, true);
                    try
                    {
                        icon.Visible = true;
                        app.Startup += async delegate { await desk.CheckForUpdate(); };
                        app.MainWindow = desk.Window;
                        if (!args.Contains("--tray")) desk.Show();
                        app.Run();
                    }
                    finally
                    {
                        showWait.Unregister(null);
                        quitWait.Unregister(null);
                        icon.Visible = false;
                        icon.ContextMenuStrip.Dispose();
                        icon.Icon.Dispose();
                    }
                }
                return 0;
            }
            catch (Exception ex)
            {
                MessageBox.Show("Malafaty could not open the desktop window.\n\n" + ex.Message, "Malafaty",
                                MessageBoxButton.OK, MessageBoxImage.Error);
                return 1;
            }
            finally { if (primary) single.ReleaseMutex(); }
        }
    }

    private static void Signal(string namedEvent)
    {
        try { using (var signal = EventWaitHandle.OpenExisting(namedEvent)) signal.Set(); }
        catch (WaitHandleCannotBeOpenedException) { }
    }

    private static Forms.NotifyIcon CreateTray(Workbench desk)
    {
        var tray = new Forms.NotifyIcon {
            Text = "Malafaty",
            Icon = new System.Drawing.Icon(Path.Combine(Folder, "Malafaty.ico")),
            ContextMenuStrip = new Forms.ContextMenuStrip()
        };
        var open = tray.ContextMenuStrip.Items.Add("Open Malafaty");
        open.Click += delegate { desk.Show(); };
        var uninstall = tray.ContextMenuStrip.Items.Add("Uninstall Malafaty");
        uninstall.Click += delegate { desk.OpenUninstaller(); };
        var quit = tray.ContextMenuStrip.Items.Add("Quit Malafaty");
        quit.Click += delegate { desk.Quit(); };
        tray.MouseClick += delegate(object sender, Forms.MouseEventArgs e) {
            if (e.Button == Forms.MouseButtons.Left) desk.Show();
        };
        return tray;
    }
}

internal static class Worker
{
    internal static async Task<string> Run(params string[] args)
    {
        var info = new ProcessStartInfo(Path.Combine(Desktop.Folder, "Malafaty.exe"),
                                        string.Join(" ", args.Select(Quote))) {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
            WorkingDirectory = Desktop.Folder
        };
        using (var process = Process.Start(info))
        {
            var output = process.StandardOutput.ReadToEndAsync();
            var errors = process.StandardError.ReadToEndAsync();
            await Task.Run(new Action(process.WaitForExit));
            await Task.WhenAll(output, errors);
            if (process.ExitCode != 0)
            {
                var message = errors.Result.Trim();
                throw new InvalidOperationException(string.IsNullOrEmpty(message) ? "The operation did not finish." : message);
            }
            return output.Result.Trim();
        }
    }

    private static string Quote(string argument)
    {
        var value = new StringBuilder("\"");
        var slashes = 0;
        foreach (var ch in argument)
        {
            if (ch == '\\') { slashes++; continue; }
            value.Append('\\', ch == '"' ? slashes * 2 + 1 : slashes).Append(ch);
            slashes = 0;
        }
        return value.Append('\\', slashes * 2).Append('"').ToString();
    }
}

public sealed class SourceFile
{
    public string Path { get; private set; }
    public string Name { get; private set; }
    public SourceFile(string path) { Path = path; Name = System.IO.Path.GetFileName(path); }
}

public sealed class FormatChoice
{
    public string id { get; set; }
    public string en { get; set; }
    public string ar { get; set; }
    public string warning { get; set; }
    public bool parameter { get; set; }
    public string Name { get; set; }
}

public sealed class ConversionJob
{
    public string id { get; set; }
    public string target { get; set; }
    public string status { get; set; }
    public string[] inputs { get; set; }
    public string[] outputs { get; set; }
    public string[] errors { get; set; }
    public string Name { get; set; }
    public bool HasOutput { get { return outputs != null && outputs.Length > 0; } }
    public bool CanRetry { get { return status == "failed" || status == "partial" || status == "interrupted"; } }
}

public sealed class EngineInfo
{
    public Dictionary<string,string> python_packages { get; set; }
    public string[] ocr_languages { get; set; }
}

public sealed class LibraryCatalog { public EngineInfo Availability { get; set; } }
public sealed class AppSettings { public string language { get; set; } }
public sealed class AppUpdate { public string version { get; set; } }

public sealed class PDFToolCard
{
    public string Id { get; private set; }
    public string Glyph { get; private set; }
    public Brush Accent { get; private set; }
    public string Title { get; private set; }
    public string Description { get; private set; }

    internal PDFToolCard(string id, string glyph, Color accent, string title, string description)
    {
        Id = id;
        Glyph = glyph;
        Accent = new SolidColorBrush(accent);
        Title = title;
        Description = description;
    }
}

internal sealed class Workbench
{
    internal readonly Window Window;
    private readonly bool keepTray;
    private readonly List<SourceFile> files = new List<SourceFile>();
    private readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };
    private readonly DispatcherTimer historyTimer;
    private FormatChoice[] choices = new FormatChoice[0];
    private PDFToolCard[] pdfCards;
    private EngineInfo engineInfo;
    private string page = "convert";
    private string selectedTool, displayedToolOption;
    private bool arabic, closing, busy, loadingJobs, checkingFormats;
    private int routeRevision;
    internal int FileCount { get { return files.Count; } }
    internal FormatChoice[] Formats { get { return choices; } }

    internal Workbench(bool keepTray, IEnumerable<string> selected, bool fromExplorer, string initialTool = null)
    {
        this.keepTray = keepTray;
        using (var stream = typeof(Workbench).Assembly.GetManifestResourceStream("Workbench.xaml"))
            Window = (Window)XamlReader.Load(stream);

        var logo = new BitmapImage(new Uri(Path.Combine(Desktop.Folder, "Malafaty.png")));
        Window.Icon = logo;
        Get<Image>("BrandIcon").Source = Get<Image>("HeroLogo").Source = logo;
        Button("NavConvert").Click += delegate { SelectPage("convert"); };
        Button("NavToolbox").Click += delegate { SelectPage("toolbox"); };
        Button("NavHistory").Click += delegate { SelectPage("history"); };
        Button("NavLibraries").Click += delegate { SelectPage("libraries"); };
        Button("AddFormatsButton").Click += delegate { SelectPage("libraries"); };
        Button("FavoritesButton").Click += async delegate {
            await BusyAction(Text("Opening favorites…", "جارٍ فتح المفضلة…"), async delegate {
                await Worker.Run("preferences-ui");
                await ReloadFormats();
                SetStatus(Text("Choose a format to convert your files.", "اختر صيغة لتحويل ملفاتك."));
            });
        };
        Button("BrowseButton").Click += delegate { Browse(); };
        Button("AllFormats").Click += delegate { selectedTool = null; FilterFormats(); };
        Get<ItemsControl>("ToolCards").AddHandler(System.Windows.Controls.Primitives.ButtonBase.ClickEvent, new RoutedEventHandler(ChoosePDFTool));
        Get<ComboBox>("RotationInput").ItemsSource = new[] { "90°", "180°", "270°" };
        Button("RemoveFileButton").Click += delegate {
            var selectedFile = List("FilesList").SelectedItem as SourceFile;
            if (selectedFile != null) { files.Remove(selectedFile); FilesChanged(); }
        };
        Button("ClearButton").Click += delegate { files.Clear(); FilesChanged(); };
        List("FilesList").SelectionChanged += delegate {
            Button("RemoveFileButton").IsEnabled = List("FilesList").SelectedItem != null;
        };

        Get<Border>("DropCard").DragOver += OnDrag;
        Get<Border>("DropCard").DragLeave += delegate { Get<Border>("DropCard").ClearValue(Border.BorderBrushProperty); };
        Get<Border>("DropCard").Drop += OnDrop;
        Box("SearchFormats").TextChanged += delegate { FilterFormats(); };
        List("FormatsList").SelectionChanged += delegate { FormatChanged(); };
        Box("PagesInput").TextChanged += delegate { FormatChanged(); };
        Box("PdfValueInput").TextChanged += delegate { FormatChanged(); };
        Button("ConvertButton").Click += async delegate { await Convert(); };

        Button("HistoryRefresh").Click += async delegate { await ReloadHistory(); };
        List("HistoryList").SelectionChanged += delegate { JobChanged(); };
        Button("OpenFileButton").Click += async delegate { await OpenOutput("file"); };
        Button("OpenFolderButton").Click += async delegate { await OpenOutput("folder"); };
        Button("RetryButton").Click += async delegate { await Retry(); };

        Button("InstallRecommended").Click += async delegate { await Install("minimal"); };
        Button("InstallStandard").Click += async delegate { await Install("standard"); };
        Button("InstallFull").Click += async delegate { await Install("full"); };
        Button("LibraryRefresh").Click += async delegate { await ReloadLibraries(true); };
        Button("RemoveLibraries").Click += async delegate { await RemoveLibraries(); };
        Button("LanguageButton").Click += async delegate { await ChangeLanguage(); };

        historyTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
        historyTimer.Tick += async delegate { if (Window.IsVisible && page == "history") await ReloadHistory(); };
        historyTimer.Start();
        Window.Closing += delegate(object sender, System.ComponentModel.CancelEventArgs e) {
            if (keepTray && !closing) { e.Cancel = true; Window.Hide(); }
        };
        Window.Closed += delegate { historyTimer.Stop(); };
        ApplyLanguage();
        selectedTool = pdfCards.Any(tool => tool.Id == initialTool) ? initialTool : null;
        AddFiles(selected, false);
        SetStatus(fromExplorer
            ? Text("Choose an output for the selected files.", "اختر صيغة للملفات المحددة.")
            : Text("Conversions run on this device.", "تُجرى التحويلات على هذا الجهاز."));
        SelectPage("convert");
        Window.Loaded += async delegate { await Initialize(); };
    }

    internal void Show()
    {
        if (!Window.IsVisible) Window.Show();
        if (Window.WindowState == WindowState.Minimized) Window.WindowState = WindowState.Normal;
        Window.Activate();
    }

    internal void Quit()
    {
        closing = true;
        Application.Current.Shutdown();
    }

    internal async Task CheckForUpdate()
    {
        AppUpdate update;
        try
        {
            update = json.Deserialize<AppUpdate>(await Worker.Run("updates", "check"));
        }
        catch (Exception) { return; }
        if (closing || update == null || String.IsNullOrEmpty(update.version)) return;
        Show();
        if (!ConfirmUpdate(update.version)) return;
        await BusyAction(Text("Downloading the update…", "جارٍ تنزيل التحديث…"), async delegate {
            await Worker.Run("updates", "apply", update.version);
            SetStatus(Text("Finish the update in Malafaty Setup.", "أكمل التحديث في نافذة تثبيت ملفاتي."));
        });
    }

    internal void OpenUninstaller()
    {
        try { Process.Start(Path.Combine(Desktop.Folder, "MalafatyUninstall.exe")); }
        catch (Exception error) { ShowFailure(error, Text("Could not open the uninstaller.", "تعذّر فتح أداة إزالة التثبيت.")); }
    }

    internal bool ConfirmUpdate(string version)
    {
        var dialog = new Window {
            Owner = Window, ShowInTaskbar = false, ResizeMode = ResizeMode.NoResize,
            Width = 430, SizeToContent = SizeToContent.Height, WindowStartupLocation = WindowStartupLocation.CenterOwner,
            FlowDirection = Window.FlowDirection, FontFamily = Window.FontFamily, FontSize = Window.FontSize,
            Background = Window.Background, Foreground = Window.Foreground, Icon = Window.Icon,
            Title = Text("Malafaty update", "تحديث ملفاتي")
        };
        var panel = new StackPanel { Margin = new Thickness(22) };
        dialog.Content = panel;
        panel.Children.Add(new TextBlock { FontSize = 21, FontWeight = FontWeights.SemiBold, Text =
            Text("Malafaty " + version + " is ready", "الإصدار " + version + " من ملفاتي متاح") });
        panel.Children.Add(new TextBlock { Margin = new Thickness(0, 10, 0, 18), TextWrapping = TextWrapping.Wrap,
            Text = Text("Download the update from GitHub and open setup?", "هل تريد تنزيل التحديث من GitHub وفتح نافذة التثبيت؟") });
        var row = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right };
        panel.Children.Add(row);
        var skip = new Button { Content = Text("Skip", "تخطٍ"), IsCancel = true, IsDefault = true,
            Style = (Style)Window.Resources[typeof(Button)], Margin = new Thickness(0,0,8,0) };
        var apply = new Button { Content = Text("Update", "تحديث"), Style = (Style)Window.Resources["Primary"] };
        skip.Click += delegate { dialog.DialogResult = false; };
        apply.Click += delegate { dialog.DialogResult = true; };
        row.Children.Add(skip);
        row.Children.Add(apply);
        return dialog.ShowDialog() == true;
    }

    private async Task Initialize()
    {
        try
        {
            var settings = json.Deserialize<AppSettings>(await Worker.Run("settings"));
            if (settings != null && settings.language == "ar") { arabic = true; ApplyLanguage(); }
        }
        catch (Exception) { }
        await ReloadFormats();
    }

    private T Get<T>(string key) where T : FrameworkElement { return (T)Window.FindName(key); }
    private Button Button(string key) { return Get<Button>(key); }
    private TextBox Box(string key) { return Get<TextBox>(key); }
    private ListBox List(string key) { return Get<ListBox>(key); }
    private TextBlock Label(string key) { return Get<TextBlock>(key); }
    private string Text(string english, string arabicText) { return arabic ? arabicText : english; }
    private void SetStatus(string message) { Label("Status").Text = message; }
    private void ShowElement(string name, bool on) { Get<FrameworkElement>(name).Visibility = on ? Visibility.Visible : Visibility.Collapsed; }

    internal void SelectPage(string next)
    {
        var changed = page != next;
        page = next;
        ShowElement("ConvertPage", next == "convert");
        ShowElement("ToolboxPage", next == "toolbox");
        ShowElement("HistoryPage", next == "history");
        ShowElement("LibrariesPage", next == "libraries");
        var keys = new[] { "Convert", "Toolbox", "History", "Libraries" };
        if (changed) Get<ScrollViewer>("PageScroll").ScrollToTop();
        foreach (var key in keys)
        {
            var active = next.Equals(key, StringComparison.OrdinalIgnoreCase);
            Button("Nav" + key).Background = active
                ? new SolidColorBrush(Color.FromArgb(122, 77, 166, 165)) : Brushes.Transparent;
        }
        if (changed && SystemParameters.ClientAreaAnimation)
        {
            var pane = keys.Single(key => next.Equals(key, StringComparison.OrdinalIgnoreCase)) + "Page";
            Get<FrameworkElement>(pane).BeginAnimation(UIElement.OpacityProperty,
                new DoubleAnimation(.8, 1, TimeSpan.FromMilliseconds(160)) { FillBehavior = FillBehavior.Stop });
        }
        if (next == "history") Watch(ReloadHistory());
        if (next == "libraries") Watch(ReloadLibraries(false));
        if (next == "toolbox") SetStatus(Text("PDF edits run on this device.", "تُجرى تعديلات PDF على هذا الجهاز."));
    }

    private async void Watch(Task action)
    {
        try { await action; }
        catch (Exception ex) { ShowFailure(ex, Text("Malafaty could not complete this action.", "تعذّر إكمال هذا الإجراء.")); }
    }

    private void Browse()
    {
        var picker = new Microsoft.Win32.OpenFileDialog { Multiselect = true, CheckFileExists = true };
        if (selectedTool != null) picker.Filter = Text("PDF files|*.pdf", "ملفات PDF|*.pdf");
        if (picker.ShowDialog(Window) == true) AddFiles(picker.FileNames, true);
    }

    private PDFToolCard[] PDFCards()
    {
        return new[] {
            new PDFToolCard("rotate", "↻", Color.FromRgb(140,232,222), Text("Rotate pages", "تدوير الصفحات"),
                Text("Turn sideways or upside-down pages.", "عدّل اتجاه الصفحات الجانبية أو المقلوبة.")),
            new PDFToolCard("remove-pages", "−", Color.FromRgb(250,181,172), Text("Remove pages", "حذف الصفحات"),
                Text("Leave unwanted pages out of the copy.", "احذف الصفحات غير المطلوبة من النسخة.")),
            new PDFToolCard("crop", "⌜", Color.FromRgb(153,194,253), Text("Crop margins", "قص الهوامش"),
                Text("Trim the same amount from every edge.", "قص المقدار نفسه من كل جانب.")),
            new PDFToolCard("page-numbers", "#", Color.FromRgb(221,196,255), Text("Add page numbers", "إضافة أرقام الصفحات"),
                Text("Number the bottom of selected pages.", "أضف أرقاماً أسفل الصفحات المحددة.")),
            new PDFToolCard("watermark", "Aa", Color.FromRgb(253,222,151), Text("Add text watermark", "إضافة علامة مائية نصية"),
                Text("Stamp translucent text across the page.", "ضع نصاً شفافاً على الصفحة."))
        };
    }

    private void ChoosePDFTool(object sender, RoutedEventArgs e)
    {
        var button = e.OriginalSource as Button;
        var id = button == null ? null : button.Tag as string;
        if (id == null || busy) return;
        if (files.Count == 0 || files.Any(file => !Path.GetExtension(file.Path).Equals(".pdf", StringComparison.OrdinalIgnoreCase)))
        {
            var picker = new Microsoft.Win32.OpenFileDialog { Multiselect = true, CheckFileExists = true,
                Filter = Text("PDF files|*.pdf", "ملفات PDF|*.pdf") };
            if (picker.ShowDialog(Window) != true) return;
            files.Clear();
            AddFiles(picker.FileNames, false);
        }
        selectedTool = id;
        Box("PagesInput").Clear();
        SelectPage("convert");
        Watch(ReloadFormats());
    }

    private void OnDrag(object sender, DragEventArgs e)
    {
        var hasFiles = e.Data.GetDataPresent(DataFormats.FileDrop);
        e.Effects = hasFiles ? DragDropEffects.Copy : DragDropEffects.None;
        if (hasFiles) Get<Border>("DropCard").BorderBrush = (Brush)Window.Resources["Jade"];
        e.Handled = true;
    }

    private void OnDrop(object sender, DragEventArgs e)
    {
        Get<Border>("DropCard").ClearValue(Border.BorderBrushProperty);
        var dropped = e.Data.GetData(DataFormats.FileDrop) as string[];
        if (dropped != null) AddFiles(dropped, true);
        e.Handled = true;
    }

    private void AddFiles(IEnumerable<string> incoming, bool refresh)
    {
        var known = new HashSet<string>(files.Select(f => f.Path), StringComparer.OrdinalIgnoreCase);
        foreach (var path in incoming)
        {
            if (files.Count >= 64)
            {
                SetStatus(Text("You can convert up to 64 files at a time.", "يمكن تحويل 64 ملفاً في المرة الواحدة."));
                break;
            }
            if (Path.IsPathRooted(path) && File.Exists(path) && known.Add(path)) files.Add(new SourceFile(path));
        }
        List("FilesList").ItemsSource = files.ToArray();
        Button("ClearButton").IsEnabled = files.Count > 0;
        if (refresh) Watch(ReloadFormats());
    }

    private void FilesChanged()
    {
        AddFiles(new string[0], true);
    }

    internal async Task ReloadFormats()
    {
        var revision = ++routeRevision;
        var paths = files.Select(file => file.Path).ToArray();
        choices = new FormatChoice[0];
        checkingFormats = paths.Length > 0;
        FilterFormats();
        if (paths.Length == 0) return;
        try
        {
            var result = await Worker.Run(new[] { "menu", "--" }.Concat(paths).ToArray());
            if (revision != routeRevision) return;
            checkingFormats = false;
            choices = json.Deserialize<FormatChoice[]>(result) ?? new FormatChoice[0];
            foreach (var choice in choices) choice.Name = arabic ? choice.ar : choice.en;
            FilterFormats();
        }
        catch (Exception ex)
        {
            if (revision != routeRevision) return;
            checkingFormats = false;
            FilterFormats();
            ShowFailure(ex, Text("Available formats could not be loaded.", "تعذّر تحميل الصيغ المتاحة."));
        }
    }

    private void FilterFormats()
    {
        var query = Box("SearchFormats").Text.Trim();
        var selected = List("FormatsList").SelectedItem as FormatChoice;
        var matches = choices.Where(item => selectedTool != null ? item.id == selectedTool : String.IsNullOrEmpty(query)
            || item.Name.IndexOf(query, StringComparison.CurrentCultureIgnoreCase) >= 0
            || item.id.IndexOf(query, StringComparison.OrdinalIgnoreCase) >= 0).ToArray();
        List("FormatsList").ItemsSource = matches;
        if (matches.Length > 0)
        {
            List("FormatsList").SelectedItem = selected != null && matches.Contains(selected) ? selected : matches[0];
        }
        Label("FormatEmpty").Text = files.Count == 0
            ? Text("Choose files to see available formats.", "اختر ملفات لعرض الصيغ المتاحة.")
            : checkingFormats ? Text("Checking formats…", "جارٍ التحقق من الصيغ…")
            : choices.Length == 0 ? Text("No shared formats. Check Libraries for more options.", "لا توجد صيغ مشتركة. راجع المكتبات للمزيد.")
            : Text("No matching formats.", "لا توجد صيغ مطابقة.");
        ShowElement("FormatEmpty", matches.Length == 0);
        ShowElement("AllFormats", selectedTool != null);
        ShowElement("FormatSearch", selectedTool == null);
        ShowElement("FormatResults", selectedTool == null);
        ShowElement("ToolUnavailable", selectedTool != null && matches.Length == 0);
        Label("FormatTitle").Text = selectedTool == null ? Text("Output format", "صيغة الإخراج") : pdfCards.Single(tool => tool.Id == selectedTool).Title;
        Label("ToolUnavailable").Text = files.Count == 0
            ? Text("Choose a PDF to continue.", "اختر ملف PDF للمتابعة.")
            : checkingFormats
                ? Label("FormatEmpty").Text
                : Text("Select only PDF files. If the tool is still unavailable, install the Recommended libraries.",
                       "حدّد ملفات PDF فقط. إذا لم تتوفر الأداة، فثبّت المكتبات الموصى بها.");
        FormatChanged();
    }

    private void FormatChanged()
    {
        var choice = List("FormatsList").SelectedItem as FormatChoice;
        var id = choice == null ? "" : choice.id;
        var dpi = id == "png" || id == "jpg" || id == "webp" || id == "pptx" ||
            id == "docx" || id == "docx-layout" || id.StartsWith("ocr-");
        var jpeg = id == "jpg";
        var ocr = id.StartsWith("ocr-");
        ShowElement("AdvancedPanel", dpi || jpeg || ocr);
        ShowElement("DpiPanel", dpi);
        ShowElement("JpegPanel", jpeg);
        ShowElement("OcrPanel", ocr);
        if (ocr && Get<ComboBox>("OcrInput").ItemsSource == null)
            Get<ComboBox>("OcrInput").ItemsSource = new[] { "eng", "ara", "eng+ara" };
        var pdfEdit = pdfCards.Any(tool => tool.Id == id);
        ShowElement("PagesPanel", choice != null && (choice.parameter || pdfEdit));
        Label("PagesLabel").Text = id == "remove-pages" ? Text("Pages to remove (e.g. 1,3-5)", "الصفحات المطلوب حذفها (مثلاً 1,3-5)")
            : pdfEdit ? Text("Pages (blank for all, e.g. 1,3-5)", "الصفحات (اترك الحقل فارغاً للكل، مثلاً 1,3-5)")
            : Text("Pages to extract", "الصفحات المطلوب استخراجها");
        var hasValue = id == "crop" || id == "page-numbers" || id == "watermark";
        ShowElement("PdfToolOptions", hasValue || id == "rotate");
        ShowElement("RotationInput", id == "rotate");
        ShowElement("PdfValueInput", hasValue);
        if (pdfEdit && displayedToolOption != id)
        {
            displayedToolOption = id;
            Get<ComboBox>("RotationInput").SelectedIndex = 0;
            Box("PdfValueInput").Text = id == "crop" ? "12" : id == "page-numbers" ? "1" : "";
        }
        Label("PdfValueLabel").Text = id == "rotate" ? Text("Clockwise rotation", "التدوير باتجاه عقارب الساعة")
            : id == "crop" ? Text("Margin per edge (points)", "الهامش لكل جانب (بالنقاط)")
            : id == "page-numbers" ? Text("Start numbering at", "ابدأ الترقيم من")
            : Text("Watermark text (up to 80 Western European characters)", "نص العلامة المائية (حتى 80 حرفاً من لغات أوروبا الغربية)");
        AutomationProperties.SetName(Box("PagesInput"), Label("PagesLabel").Text);
        AutomationProperties.SetName(Box("PdfValueInput"), Label("PdfValueLabel").Text);
        AutomationProperties.SetName(Get<ComboBox>("RotationInput"), Label("PdfValueLabel").Text);
        Label("FormatWarning").Text = choice == null ? "" : choice.warning;
        ShowElement("FormatWarning", choice != null && !String.IsNullOrWhiteSpace(choice.warning));
        Button("ConvertButton").Content = pdfEdit ? Text("Save edited PDFs", "احفظ ملفات PDF المعدّلة") : Text("Convert files", "حوّل الملفات");
        Button("ConvertButton").IsEnabled = !busy && choice != null &&
            (!choice.parameter || !String.IsNullOrWhiteSpace(Box("PagesInput").Text)) &&
            (!hasValue || !String.IsNullOrWhiteSpace(Box("PdfValueInput").Text));
    }

    internal async Task Convert()
    {
        var choice = List("FormatsList").SelectedItem as FormatChoice;
        if (!Button("ConvertButton").IsEnabled || choice == null || files.Count == 0) return;
        var args = new List<string> { "convert", "--to", choice.id };
        if (choice.parameter || pdfCards.Any(tool => tool.Id == choice.id))
            args.AddRange(new[] { "--pages", Box("PagesInput").Text.Trim() });
        switch (choice.id)
        {
            case "rotate": args.AddRange(new[] { "--rotation", ((Get<ComboBox>("RotationInput").SelectedIndex + 1) * 90).ToString() }); break;
            case "crop": args.AddRange(new[] { "--margin", Box("PdfValueInput").Text.Trim() }); break;
            case "page-numbers": args.AddRange(new[] { "--start", Box("PdfValueInput").Text.Trim() }); break;
            case "watermark": args.AddRange(new[] { "--watermark", Box("PdfValueInput").Text.Trim() }); break;
        }
        if (Get<Expander>("AdvancedPanel").IsExpanded)
        {
            if (Get<StackPanel>("DpiPanel").IsVisible) args.AddRange(new[] { "--dpi", Box("DpiInput").Text.Trim() });
            if (Get<StackPanel>("JpegPanel").IsVisible) args.AddRange(new[] { "--jpeg-quality", Box("JpegInput").Text.Trim() });
            var ocr = Get<ComboBox>("OcrInput").SelectedItem as string;
            if (Get<StackPanel>("OcrPanel").IsVisible && ocr != null) args.AddRange(new[] { "--language", ocr });
        }
        args.Add("--");
        args.AddRange(files.Select(file => file.Path));
        await BusyAction(Text("Adding files to the conversion queue…", "جارٍ إضافة الملفات إلى قائمة التحويل…"), async delegate {
            await Worker.Run(args.ToArray());
            SelectPage("history");
            SetStatus(Text("Conversion queued. Follow its progress in History.", "أُضيف التحويل إلى القائمة. تابع التقدّم في السجل."));
        });
    }

    private async Task ReloadHistory()
    {
        if (loadingJobs) return;
        loadingJobs = true;
        try
        {
            var previous = List("HistoryList").SelectedItem as ConversionJob;
            var jobs = json.Deserialize<ConversionJob[]>(await Worker.Run("history", "--json")) ?? new ConversionJob[0];
            foreach (var job in jobs)
            {
                string name = job.inputs != null && job.inputs.Length > 0 ? Path.GetFileName(job.inputs[0]) : "";
                var count = job.inputs == null ? 0 : job.inputs.Length;
                var destination = job.target == "docx-layout" ? Text("Word page layout", "وورد بشكل الصفحات") : job.target.ToUpperInvariant();
                job.Name = StatusName(job.status) + "  ·  " + name + (count > 1 ? "  +" + (count - 1) : "") + "  →  " + destination;
            }
            List("HistoryList").ItemsSource = jobs;
            if (jobs.Length > 0)
                List("HistoryList").SelectedItem = jobs.FirstOrDefault(job => previous != null && job.id == previous.id) ?? jobs[0];
            ShowElement("HistoryEmpty", jobs.Length == 0);
            JobChanged();
        }
        catch (Exception ex) { ShowFailure(ex, Text("History could not be loaded.", "تعذّر تحميل السجل.")); }
        finally { loadingJobs = false; }
    }

    private string StatusName(string status)
    {
        switch (status) {
            case "queued": return Text("Queued", "في الانتظار");
            case "running": return Text("Converting", "جارٍ التحويل");
            case "completed": return Text("Completed", "مكتمل");
            case "partial": return Text("Partially completed", "مكتمل جزئياً");
            case "interrupted": return Text("Interrupted", "متوقف");
            default: return Text("Failed", "فشل");
        }
    }

    private void JobChanged()
    {
        var job = List("HistoryList").SelectedItem as ConversionJob;
        Button("OpenFileButton").IsEnabled = Button("OpenFolderButton").IsEnabled = job != null && job.HasOutput;
        Button("RetryButton").IsEnabled = !busy && job != null && job.CanRetry;
        Label("HistoryDetails").Text = job == null ? "" : job.errors != null && job.errors.Length > 0
            ? FirstLine(job.errors[0]) : job.HasOutput
            ? String.Join("\n", job.outputs.Take(3).Select(Path.GetFileName)) : StatusName(job.status);
    }

    private async Task OpenOutput(string mode)
    {
        var job = List("HistoryList").SelectedItem as ConversionJob;
        if (job == null || !job.HasOutput) return;
        try { await Worker.Run("open", mode, job.id); }
        catch (Exception ex) { ShowFailure(ex, Text("This output could not be opened.", "تعذّر فتح الملف الناتج.")); }
    }

    private async Task Retry()
    {
        var job = List("HistoryList").SelectedItem as ConversionJob;
        if (job == null || !job.CanRetry) return;
        await BusyAction(Text("Retrying conversion…", "جارٍ إعادة التحويل…"), async delegate {
            await Worker.Run("retry", job.id);
            await ReloadHistory();
            SetStatus(Text("Conversion queued again.", "أُعيدت إضافة التحويل إلى القائمة."));
        });
    }

    private async Task ReloadLibraries(bool refresh)
    {
        if (busy && refresh) return;
        try
        {
            Label("LibraryStatus").Text = Text("Checking installed libraries…", "جارٍ التحقق من المكتبات المثبّتة…");
            if (refresh) await Worker.Run("engines", "refresh");
            var result = json.Deserialize<LibraryCatalog>(await Worker.Run("engines", "--json"));
            engineInfo = result == null ? null : result.Availability;
            UpdateLibraryStatus();
        }
        catch (Exception ex)
        {
            Label("LibraryStatus").Text = Text("Libraries could not be checked.", "تعذّر التحقق من المكتبات.");
            ShowFailure(ex, Label("LibraryStatus").Text);
        }
    }

    private void UpdateLibraryStatus()
    {
        var packages = engineInfo == null ? null : engineInfo.python_packages;
        var installed = packages != null &&
            new[] { "pypdf", "pypdfium2", "pdfplumber", "docx", "PIL", "reportlab" }.All(packages.ContainsKey);
        Label("LibraryStatus").Text = installed
            ? Text("PDF toolbox and Word libraries are ready.", "أدوات PDF ومكتبات وورد جاهزة.")
            : Text("Install Recommended for all PDF tools and Word exports with pictures and tables.", "ثبّت الموصى بها لكل أدوات PDF وتصدير الصور والجداول إلى وورد.");
    }

    private async Task Install(string profile)
    {
        if (busy) return;
        var estimate = profile == "minimal" ? "25–65 MB" : profile == "standard" ? "70–170 MB" : "140–270 MB";
        var question = Text("Download and install this library set? Allow " + estimate +
            " for the libraries and about 22 MB if Malafaty needs its private Python runtime.",
            "هل تريد تنزيل هذه المكتبات وتثبيتها؟ الحجم التقريبي للمكتبات " + estimate +
            " ويُضاف 22 ميغابايت تقريباً في حال الحاجة إلى بايثون.");
        if (MessageBox.Show(Window, question, "Malafaty", MessageBoxButton.YesNo, MessageBoxImage.Question) != MessageBoxResult.Yes) return;
        var installing = Text("Downloading and installing libraries…", "جارٍ تنزيل المكتبات وتثبيتها…");
        await BusyAction(installing, async delegate {
            Label("LibraryStatus").Text = installing;
            try { await Worker.Run("engines", "install", profile, "--yes"); }
            catch (Exception)
            {
                Label("LibraryStatus").Text = Text("Install failed. Check your connection and try again.", "تعذّر التثبيت. تحقّق من الاتصال وحاول مجدداً.");
                SetStatus(Label("LibraryStatus").Text);
                return;
            }
            await ReloadLibraries(false);
            await ReloadFormats();
            SetStatus(Text("Libraries installed. New formats are ready to use.", "ثُبّتت المكتبات وأصبحت الصيغ الجديدة جاهزة."));
        });
    }

    private async Task RemoveLibraries()
    {
        var question = Text("Remove the conversion libraries installed by Malafaty?",
                            "هل تريد إزالة مكتبات التحويل التي ثبّتها ملفاتي؟");
        if (MessageBox.Show(Window, question, "Malafaty", MessageBoxButton.YesNo, MessageBoxImage.Question) != MessageBoxResult.Yes) return;
        await BusyAction(Text("Removing libraries…", "جارٍ إزالة المكتبات…"), async delegate {
            await Worker.Run("engines", "remove", "--yes");
            await ReloadLibraries(false);
            await ReloadFormats();
            SetStatus(Text("Malafaty’s libraries were removed.", "تمت إزالة مكتبات ملفاتي."));
        });
    }

    private async Task BusyAction(string message, Func<Task> run)
    {
        if (busy) return;
        busy = true;
        SetStatus(message);
        EnableControls();
        try { await run(); }
        catch (Exception ex) { ShowFailure(ex, Text("Malafaty could not complete this action.", "تعذّر إكمال هذا الإجراء.")); }
        finally { busy = false; EnableControls(); }
    }

    private void EnableControls()
    {
        foreach (var key in new[] {"InstallRecommended","InstallStandard","InstallFull","LibraryRefresh","RemoveLibraries","LanguageButton","FavoritesButton"})
            Button(key).IsEnabled = !busy;
        ShowElement("BusyProgress", busy);
        FormatChanged();
        JobChanged();
    }

    private static string FirstLine(string message)
    {
        var value = (message ?? "").Split('\n')[0].Trim();
        return value.Length > 210 ? value.Substring(0, 207) + "…" : value;
    }

    private void ShowFailure(Exception error, string label)
    {
        var detail = FirstLine(error.Message);
        SetStatus(String.IsNullOrEmpty(detail) ? label : label + " " + detail);
    }

    private async Task ChangeLanguage()
    {
        await BusyAction(Text("Updating language…", "جارٍ تحديث اللغة…"), async delegate {
            var next = !arabic;
            await Worker.Run("settings", "language", next ? "ar" : "en");
            arabic = next;
            ApplyLanguage();
            await ReloadFormats();
            if (page == "history") await ReloadHistory();
            SetStatus(Text("Language updated.", "تم تحديث اللغة."));
        });
    }

    private void ApplyLanguage()
    {
        Window.FlowDirection = arabic ? FlowDirection.RightToLeft : FlowDirection.LeftToRight;
        foreach (var item in new[] {
            new[] {"NavConvert","Convert","تحويل"}, new[] {"NavHistory","History","السجل"},
            new[] {"NavToolbox","Toolbox","الأدوات"}, new[] {"AllFormats","All formats","كل الصيغ"},
            new[] {"NavLibraries","Libraries","المكتبات"}, new[] {"LanguageButton","العربية","English"},
            new[] {"FavoritesButton","Favorites","المفضلة"}, new[] {"AddFormatsButton","Add formats","أضف صيغاً"},
            new[] {"BrowseButton","Choose files","اختر ملفات"}, new[] {"RemoveFileButton","Remove selected","إزالة المحدّد"},
            new[] {"ClearButton","Clear","مسح التحديد"}, new[] {"ConvertButton","Convert files","حوّل الملفات"},
            new[] {"OpenFileButton","Open output","افتح الملف"}, new[] {"OpenFolderButton","Show folder","اعرض المجلد"},
            new[] {"RetryButton","Retry","حاول مجدداً"}, new[] {"HistoryRefresh","Refresh","تحديث"},
            new[] {"InstallRecommended","Install recommended","ثبّت الموصى بها"},
            new[] {"InstallStandard","Install standard","ثبّت القياسية"}, new[] {"InstallFull","Install full","ثبّت الكاملة"},
            new[] {"RemoveLibraries","Remove libraries","أزل المكتبات"},
            new[] {"LibraryRefresh","Check installed libraries","تحقّق من المكتبات المثبّتة"}
        }) Button(item[0]).Content = Text(item[1], item[2]);
        foreach (var item in new[] {
            new[] {"HeroTitle","Convert your files","حوّل ملفاتك"},
            new[] {"ToolboxTitle","PDF toolbox","أدوات PDF"},
            new[] {"ToolboxIntro","Choose an edit and save a new PDF beside the original.","اختر أداة واحفظ ملف PDF جديداً بجانب الملف الأصلي."},
            new[] {"HeroNote","Choose a format and save a copy beside the original.","اختر صيغة واحفظ نسخة بجانب الملف الأصلي."},
            new[] {"FilesTitle","Source files","الملفات الأصلية"},
            new[] {"DropHint","Drop files here or browse your folders.","أفلت الملفات هنا أو تصفّح مجلّداتك."},
            new[] {"FormatTitle","Output format","صيغة الإخراج"}, new[] {"SearchLabel","Find a format","ابحث عن صيغة"},
            new[] {"PagesLabel","Pages to extract","الصفحات المطلوب استخراجها"},
            new[] {"QualityLabel","JPEG quality","جودة JPEG"}, new[] {"OcrLabel","OCR language","لغة التعرف على النص"},
            new[] {"HistoryTitle","Conversion history","سجلّ التحويل"},
            new[] {"HistoryEmpty","Converted files will appear here.","ستظهر هنا الملفات التي تم تحويلها."},
            new[] {"LibrariesTitle","Conversion libraries","مكتبات التحويل"},
            new[] {"LibrariesIntro","Add formats you use. Malafaty prepares Python automatically when needed.","أضف الصيغ التي تستخدمها. يجهّز ملفاتي بايثون تلقائياً عند الحاجة."},
            new[] {"RecommendedTitle","Recommended","الموصى بها"},
            new[] {"RecommendedNote","PDF pictures and tables in Word, plus spreadsheets and WebP.","الصور والجداول من PDF إلى وورد، بالإضافة إلى جداول البيانات وصور WebP."},
            new[] {"StandardTitle","Standard","القياسية"},
            new[] {"StandardNote","Recommended libraries plus Parquet.","المكتبات الموصى بها بالإضافة إلى Parquet."},
            new[] {"FullTitle","Full","الكاملة"}, new[] {"FullNote","Standard libraries, plus fonts, 3D meshes and CAD.","المكتبات القياسية مع الخطوط والنماذج ثلاثية الأبعاد وCAD."}
        }) Label(item[0]).Text = Text(item[1], item[2]);
        Get<Expander>("AdvancedPanel").Header = Text("Export options","خيارات التصدير");
        pdfCards = PDFCards();
        Get<ItemsControl>("ToolCards").ItemsSource = pdfCards;
        UpdateLibraryStatus();
        FilterFormats();
    }
}
