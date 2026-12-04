using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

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
        CheckUpdatePrompt(entry, false);
        CheckUpdatePrompt(entry, true);
        Console.WriteLine("The update prompt distinguished Update from Skip.");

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

    private static void CheckUpdatePrompt(Workbench entry, bool update)
    {
        Exception failure = null;
        entry.Window.Dispatcher.BeginInvoke(DispatcherPriority.ApplicationIdle, new Action(delegate {
            var prompt = Application.Current.Windows.Cast<Window>().FirstOrDefault(window => window.Owner == entry.Window);
            if (prompt == null)
            {
                failure = new Exception("Could not find the update dialog.");
                return;
            }
            try
            {
                var buttons = ((StackPanel)((StackPanel)prompt.Content).Children[2]).Children.OfType<Button>().ToArray();
                var button = buttons.Single(candidate => (string)candidate.Content == (update ? "Update" : "Skip"));
                button.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                if (prompt.IsVisible) throw new Exception("The choice did not close the update dialog.");
            }
            catch (Exception error) { failure = error; prompt.Close(); }
        }));
        var selected = entry.ConfirmUpdate("9.0.0");
        if (failure != null || selected != update) throw new Exception("Unexpected update prompt result.", failure);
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
        ((Button)window.FindName("NavToolbox")).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        var cards = (ItemsControl)window.FindName("ToolCards");
        window.UpdateLayout();
        if (cards.Items.Count != 5) throw new Exception("The PDF Toolbox does not show five distinct tools.");
        var available = entry.Formats.Select(format => format.id).ToArray();
        if (!cards.Items.Cast<PDFToolCard>().All(card => available.Contains(card.Id)))
            throw new Exception("A tool offered by the Toolbox is missing from the installed PDF libraries.");
        Render(window, folder, "pdf-toolbox");
        var first = cards.ItemContainerGenerator.ContainerFromIndex(0);
        var rotate = FindButton(first);
        if (rotate == null || (string)rotate.Tag != "rotate") throw new Exception("Rotate card is unavailable.");
        rotate.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        timeout = DateTime.UtcNow.AddSeconds(12);
        var rotation = (ComboBox)window.FindName("RotationInput");
        while ((!rotation.IsVisible || !((Button)window.FindName("ConvertButton")).IsEnabled) && DateTime.UtcNow < timeout)
            await Task.Delay(125);
        var choice = list.SelectedItem as FormatChoice;
        if (!rotation.IsVisible || choice == null || choice.id != "rotate")
            throw new Exception("The Toolbox did not open rotation controls. Current choice: " + (choice == null ? "none" : choice.id));
        rotation.SelectedIndex = 1;
        await entry.Convert();
        timeout = DateTime.UtcNow.AddSeconds(15);
        var serializer = new JavaScriptSerializer();
        while (DateTime.UtcNow < timeout)
        {
            var jobs = serializer.Deserialize<ConversionJob[]>(await Worker.Run("history", "--json"));
            var job = jobs == null ? null : jobs.FirstOrDefault(candidate => candidate.target == "rotate" && candidate.status == "completed");
            if (job != null && job.outputs.Length == 1 && File.Exists(job.outputs[0])) break;
            await Task.Delay(150);
        }
        var output=Path.Combine(folder, Path.GetFileNameWithoutExtension(file) + "-rotate.pdf");
        if (!File.Exists(output)) throw new Exception("The Toolbox did not save the edited PDF.");
        Console.WriteLine("The Toolbox displayed five cards and rotated the selected PDF through the queue.");
        window.Close();
    }

    private static Button FindButton(DependencyObject parent)
    {
        if (parent == null || parent is Button) return parent as Button;
        for (int i = 0; i < VisualTreeHelper.GetChildrenCount(parent); i++)
        {
            var button = FindButton(VisualTreeHelper.GetChild(parent, i));
            if (button != null) return button;
        }
        return null;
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
