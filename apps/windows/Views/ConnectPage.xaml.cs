using Hermes.Services;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;

namespace Hermes;

public sealed partial class ConnectPage : Page
{
    public ConnectPage()
    {
        InitializeComponent();
    }

    protected override async void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        // On the machine running the bridge its token is on disk: fill it in so there is nothing to type.
        var local = Pairing.LocalBridge();
        if (local is null && BridgeHost.ExePath is not null)
        {
            ErrorText.Text = "Starting the bridge on this PC…";
            ErrorText.Visibility = Visibility.Visible;
            await BridgeHost.EnsureAsync("http://localhost:8787");
            ErrorText.Visibility = Visibility.Collapsed;
            local = Pairing.LocalBridge();
        }
        AddressBox.Text = local?.BaseUrl ?? "";
        TokenBox.Password = local?.Token ?? "";
        if (e.Parameter is string note) Fail(note);
    }

    private async void OnConnect(object sender, RoutedEventArgs e)
    {
        var baseUrl = Pairing.NormalizeBaseUrl(AddressBox.Text);
        var token = TokenBox.Password.Trim();
        if (baseUrl is null) { Fail("Enter the bridge address, like 192.168.1.20:8787."); return; }
        if (token.Length == 0) { Fail("Enter the token the bridge printed."); return; }

        ConnectButton.IsEnabled = false;
        ErrorText.Visibility = Visibility.Collapsed;
        var info = new PairingInfo(baseUrl, token);
        try
        {
            var client = new BridgeClient(info);
            await client.HealthAsync();
            // /health is open: prove the token against an authenticated route before saving it.
            await client.SessionsAsync(limit: 1);
            Pairing.Save(info);
            App.Bridge = client;
            Frame.Navigate(typeof(ChatPage));
        }
        catch (BridgeException ex) when (ex.Status == 401)
        {
            Fail("That token isn’t right.");
        }
        catch
        {
            Fail($"Couldn’t reach {baseUrl}. Check the address and that the bridge is running.");
        }
        finally
        {
            ConnectButton.IsEnabled = true;
        }
    }

    private void Fail(string message)
    {
        ErrorText.Text = message;
        ErrorText.Visibility = Visibility.Visible;
    }
}
