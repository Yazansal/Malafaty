using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;

internal static class WorkbenchSmoke
{
    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length < 3 || args.Length > 4) return 2;
        var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
        int result = 1;
        app.Startup += async delegate {
            try { await Run(args); result = 0; }
            catch (Exception error) { Console.Error.WriteLine(error); }
            finally { app.Shutdown(); }
        };
        app.Run();
        return result;
    }

    private static async Task Run(string[] args)
    {
        var entry = new Workbench(false, args.Skip(1).Take(2), true);
        var window = entry.Window;
        window.ShowInTaskbar = false;
        window.WindowStartupLocation = WindowStartupLocation.Manual;
        window.Left = -15000;
        window.Top = -15000;
        window.Show();

        var timeout = DateTime.UtcNow.AddSeconds(12);
        while (entry.Formats.Length == 0 && DateTime.UtcNow < timeout) await Task.Delay(125);
        if (entry.FileCount != 2 || !entry.Formats.Any(f => f.id == "html"))
            throw new Exception("The format picker did not load the existing two-file selection.");

        var search = (TextBox)window.FindName("SearchFormats");
        var list = (ListBox)window.FindName("FormatsList");
        search.Text = "impossible-match";
        if (list.Items.Count != 0) throw new Exception("The format search did not filter the list.");
        search.Text = "html";
        if (list.Items.Count != 1 || ((FormatChoice)list.SelectedItem).id != "html")
            throw new Exception("The format search did not return HTML.");
        search.Text = "";
        list.SelectedItem = entry.Formats.Single(f => f.id == "html");
        Render(window, args[0], "converter");

        await entry.Convert();
        var json = new JavaScriptSerializer();
        timeout = DateTime.UtcNow.AddSeconds(20);
        while (DateTime.UtcNow < timeout)
        {
            var jobs = json.Deserialize<ConversionJob[]>(await Worker.Run("history","--json"));
            var job = jobs == null ? null : jobs.FirstOrDefault(x => x.status == "completed");
            if (job != null && job.outputs.Length == 2 && job.outputs.All(file => File.Exists(file) && File.ReadAllText(file).Contains("<!doctype html>")))
            {
                ((Button)window.FindName("NavLibraries")).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                await Task.Delay(500);
                Render(window, args[0], "libraries");
                Console.WriteLine("WPF picker loaded the shell selection, filtered formats, and converted both files.");
                window.Close();
                if (args.Length == 4) await PreviewPDF(args[0], args[3]);
                return;
            }
            await Task.Delay(200);
        }
        throw new Exception("The GUI conversion did not produce both HTML outputs.");
    }

    private static async Task PreviewPDF(string folder, string file)
    {
        var entry = new Workbench(false, new[] { file }, true);
        var window = entry.Window;
        window.ShowInTaskbar = false;
        window.WindowStartupLocation = WindowStartupLocation.Manual;
        window.Left = -15000;
        window.Top = -15000;
        window.Show();
        var timeout = DateTime.UtcNow.AddSeconds(12);
        while (entry.Formats.Length == 0 && DateTime.UtcNow < timeout) await Task.Delay(125);
        if (!entry.Formats.Any(f => f.id == "docx" && f.Name.Contains("editable")) ||
            !entry.Formats.Any(f => f.id == "docx-layout"))
            throw new Exception("The PDF picker did not distinguish the editable and appearance-preserving options.");
        var search = (TextBox)window.FindName("SearchFormats");
        var list = (ListBox)window.FindName("FormatsList");
        search.Text = "word";
        list.SelectedItem = entry.Formats.Single(f => f.id == "docx-layout");
        ((Expander)window.FindName("AdvancedPanel")).IsExpanded = true;
        Render(window, folder, "pdf-to-word");
        Console.WriteLine("The PDF picker distinguishes both Word modes and offers resolution control.");
        window.Close();
    }

    private static void Render(Window window, string folder, string name)
    {
        var view = (FrameworkElement)window.Content;
        view.UpdateLayout();
        var image = new RenderTargetBitmap((int)view.ActualWidth,(int)view.ActualHeight,96,96,PixelFormats.Pbgra32);
        image.Render(view);
        var png = new PngBitmapEncoder();
        png.Frames.Add(BitmapFrame.Create(image));
        using (var file = File.Create(Path.Combine(folder,name+".png"))) png.Save(file);
    }
}
