using Microsoft.UI.Xaml;

// To learn more about WinUI, the WinUI project structure,
// and more about our project templates, see: http://aka.ms/winui-project-info.

namespace Hermes;

/// <summary>
/// The application window. This hosts a Frame that displays pages. Add your
/// UI and logic to MainPage.xaml / MainPage.xaml.cs instead of here so you
/// can use Page features such as navigation events and the Loaded lifecycle.
/// </summary>
public sealed partial class MainWindow : Window
{
    private async Task OpenChatAsync(Hermes.Services.PairingInfo saved)
    {
        try
        {
            // A bridge on this machine that is not running yet is started for the user; a remote one is just tried.
            if (Hermes.Services.BridgeHost.IsLocal(saved.BaseUrl) && Hermes.Services.BridgeHost.ExePath is not null)
            {
                RootFrame.Content = Note("Starting…");
                await Hermes.Services.BridgeHost.EnsureAsync(saved.BaseUrl);
            }
            App.Bridge = new Hermes.Services.BridgeClient(saved);
            RootFrame.Navigate(typeof(ChatPage));
        }
        catch (Exception e)
        {
            // Never sit on "Starting…": say what happened and offer the connect screen.
            RootFrame.Content = Note("Couldn’t start: " + e.Message);
            await Task.Delay(2500);
            RootFrame.Navigate(typeof(ConnectPage));
        }
    }

    private static Microsoft.UI.Xaml.Controls.TextBlock Note(string text) => new()
    {
        Text = text,
        FontSize = 15,
        TextWrapping = TextWrapping.Wrap,
        HorizontalAlignment = HorizontalAlignment.Center,
        VerticalAlignment = VerticalAlignment.Center,
        Foreground = (Microsoft.UI.Xaml.Media.Brush)Application.Current.Resources["HermesTextDim"],
    };

    public MainWindow()
    {
        InitializeComponent();

        ExtendsContentIntoTitleBar = true;
        SetTitleBar(AppTitleBar);

        AppWindow.SetIcon("Assets/AppIcon.ico");

        // Paired before? Go straight to the chat; otherwise ask for the bridge.
        if (Hermes.Services.Pairing.Load() is { } saved)
        {
            _ = OpenChatAsync(saved);
        }
        else
        {
            RootFrame.Navigate(typeof(ConnectPage));
        }
    }
}
