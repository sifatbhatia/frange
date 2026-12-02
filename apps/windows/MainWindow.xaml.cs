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
                RootFrame.Content = Starting("starting");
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

    private static Microsoft.UI.Xaml.Controls.StackPanel Starting(string text)
    {
        var panel = new Microsoft.UI.Xaml.Controls.StackPanel
        {
            Spacing = 14,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        };
        panel.Children.Add(new Views.BlocksSpinner { Size = 30, HorizontalAlignment = HorizontalAlignment.Center });
        panel.Children.Add(new Microsoft.UI.Xaml.Controls.TextBlock
        {
            Text = text,
            FontFamily = new Microsoft.UI.Xaml.Media.FontFamily("Cascadia Mono"),
            FontSize = 12,
            HorizontalAlignment = HorizontalAlignment.Center,
            Foreground = (Microsoft.UI.Xaml.Media.Brush)Application.Current.Resources["HermesTextFaint"],
        });
        return panel;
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

    /// <summary>Minimize, maximize and close take the app's own colours, so the whole top edge reads as one bar.</summary>
    private void StyleCaptionButtons()
    {
        static Windows.UI.Color Rgb(byte r, byte g, byte b) => Windows.UI.Color.FromArgb(255, r, g, b);
        var bar = AppWindow.TitleBar;
        bar.PreferredHeightOption = Microsoft.UI.Windowing.TitleBarHeightOption.Standard;

        var background = Rgb(0x16, 0x15, 0x14);
        bar.ButtonBackgroundColor = background;
        bar.ButtonInactiveBackgroundColor = background;
        bar.ButtonForegroundColor = Rgb(0xD6, 0xD3, 0xC8);
        bar.ButtonInactiveForegroundColor = Rgb(0x6E, 0x6C, 0x65);
        bar.ButtonHoverBackgroundColor = Rgb(0x23, 0x22, 0x20);
        bar.ButtonHoverForegroundColor = Rgb(0xEF, 0xEB, 0xDF);
        bar.ButtonPressedBackgroundColor = Rgb(0x2B, 0x2A, 0x27);
        bar.ButtonPressedForegroundColor = Rgb(0xEF, 0xEB, 0xDF);
    }

    public MainWindow()
    {
        InitializeComponent();

        ExtendsContentIntoTitleBar = true;
        SetTitleBar(AppTitleBar);

        AppWindow.SetIcon("Assets/AppIcon.ico");
        StyleCaptionButtons();

        // A window that is not in front reads quieter, like the system's own.
        Activated += (_, e) => AppTitleText.Opacity = e.WindowActivationState == WindowActivationState.Deactivated ? 0.55 : 1;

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
