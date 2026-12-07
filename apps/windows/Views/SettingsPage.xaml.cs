using System.Text.Json.Nodes;
using Hermes.Services;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Navigation;

namespace Hermes;

public sealed partial class SettingsPage : Page
{
    private static Brush Res(string key) => (Brush)Application.Current.Resources[key];

    public SettingsPage()
    {
        InitializeComponent();
    }

    protected override async void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        var bridge = App.Bridge;
        if (bridge is null) return;
        AddressText.Text = bridge.Pairing.BaseUrl;
        SoundsToggle.IsOn = Sounds.Enabled;
        NotificationsToggle.IsOn = Notifications.Enabled;
        await Task.WhenAll(CheckAsync(bridge), LoadJobsAsync(bridge), LoadSkillsAsync(bridge));
    }

    private void OnSoundsToggled(object sender, RoutedEventArgs e)
    {
        Sounds.Enabled = SoundsToggle.IsOn;
        if (SoundsToggle.IsOn) Sounds.Play("send");
    }

    private void OnNotificationsToggled(object sender, RoutedEventArgs e) => Notifications.Enabled = NotificationsToggle.IsOn;

    private void OnBack(object sender, RoutedEventArgs e)
    {
        if (Frame.CanGoBack) Frame.GoBack();
    }

    protected override void OnNavigatedFrom(NavigationEventArgs e)
    {
        base.OnNavigatedFrom(e);
        HidePairing();
    }

    private sealed record PairLink(string Kind, string Address, string Link, string[] Qr);

    private List<PairLink>? _pairLinks;
    private int _pairIndex;

    private async void OnPairPhone(object sender, RoutedEventArgs e)
    {
        if (PairPanel.Visibility == Visibility.Visible) { HidePairing(); return; }
        PairPanel.Visibility = Visibility.Visible;
        var bridge = App.Bridge;
        if (bridge is null) { ShowPairError(); return; }
        try
        {
            var result = await bridge.PairingLinksAsync();
            var links = (result["links"] as JsonArray) ?? [];
            _pairLinks = links.Select(node => new PairLink(
                node?["kind"]?.GetValue<string>() ?? "network",
                node?["address"]?.GetValue<string>() ?? "",
                node?["link"]?.GetValue<string>() ?? "",
                (node?["qr"] as JsonArray)?.Select(row => row?.GetValue<string>() ?? "").ToArray() ?? [])).ToList();
            if (_pairLinks.Count == 0) { ShowPairError(); return; }
            PairErrorText.Visibility = Visibility.Collapsed;
            PairContent.Visibility = Visibility.Visible;
            PairLinkPicker.Items.Clear();
            foreach (var link in _pairLinks) PairLinkPicker.Items.Add($"{link.Address} · {(link.Kind == "tailscale" ? "Tailscale" : "Network")}");
            PairLinkPicker.Visibility = _pairLinks.Count > 1 ? Visibility.Visible : Visibility.Collapsed;
            ShowPairLink(0);
        }
        catch
        {
            ShowPairError();
        }
    }

    private void ShowPairError()
    {
        _pairLinks = null;
        PairContent.Visibility = Visibility.Collapsed;
        PairErrorText.Visibility = Visibility.Visible;
    }

    private void OnPairLinkChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_pairLinks is not null && PairLinkPicker.SelectedIndex >= 0) ShowPairLink(PairLinkPicker.SelectedIndex);
    }

    private void ShowPairLink(int index)
    {
        if (_pairLinks is null || index >= _pairLinks.Count) return;
        _pairIndex = index;
        var link = _pairLinks[index];
        if (PairLinkPicker.SelectedIndex != index) PairLinkPicker.SelectedIndex = index;
        PairAddressText.Text = $"{link.Address} · {(link.Kind == "tailscale" ? "Tailscale" : "Network")}";
        DrawQr(link.Qr);
    }

    private void DrawQr(string[] matrix)
    {
        QrCanvas.Children.Clear();
        if (matrix.Length == 0) return;
        const int quiet = 4;
        var modules = Hermes.Services.QrGeometry.ModulePixels(matrix.Length, quiet, 200);
        var plate = Hermes.Services.QrGeometry.PlatePixels(matrix.Length, quiet, modules);
        QrCanvas.Width = plate;
        QrCanvas.Height = plate;
        var dark = new SolidColorBrush(Windows.UI.Color.FromArgb(255, 0x1A, 0x19, 0x18));
        foreach (var run in Hermes.Services.QrGeometry.DarkRuns(matrix))
        {
            var rect = new Microsoft.UI.Xaml.Shapes.Rectangle
            {
                Width = run.Width * modules,
                Height = modules,
                Fill = dark,
            };
            Canvas.SetLeft(rect, (run.X + quiet) * modules);
            Canvas.SetTop(rect, (run.Y + quiet) * modules);
            QrCanvas.Children.Add(rect);
        }
    }

    private void OnCopyPairLink(object sender, RoutedEventArgs e)
    {
        if (_pairLinks is null) return;
        var package = new Windows.ApplicationModel.DataTransfer.DataPackage();
        package.SetText(_pairLinks[_pairIndex].Link);
        Windows.ApplicationModel.DataTransfer.Clipboard.SetContent(package);
    }

    private void OnHidePairing(object sender, RoutedEventArgs e) => HidePairing();

    private void HidePairing()
    {
        PairPanel.Visibility = Visibility.Collapsed;
        PairContent.Visibility = Visibility.Collapsed;
        PairErrorText.Visibility = Visibility.Collapsed;
        QrCanvas.Children.Clear();
        _pairLinks = null;
    }

    private void OnProviders(object sender, RoutedEventArgs e) => Frame.Navigate(typeof(ProvidersPage));

    private async void OnRefreshRuntime(object sender, RoutedEventArgs e)
    {
        var bridge = App.Bridge;
        if (bridge is null) return;
        System.Collections.Generic.List<(string Id, string Title)> threads;
        try
        {
            var result = await bridge.ThreadsAsync();
            threads = [];
            foreach (var record in result["threads"]?.AsArray() ?? new System.Text.Json.Nodes.JsonArray())
            {
                if (record?["agent"]?.GetValue<string>() is { Length: > 0 }) continue;  // refresh is hermes-only
                if (record?["threadId"]?.GetValue<string>() is not { } id) continue;
                threads.Add((id, record["title"]?.GetValue<string>() is { Length: > 0 } t ? t : id));
            }
        }
        catch (Exception ex)
        {
            await NoteAsync($"Couldn’t load chats — {Errors.Friendly(ex, bridge)}");
            return;
        }
        if (threads.Count == 0) { await NoteAsync("No Hermes chats yet."); return; }

        var list = new ListView { SelectionMode = ListViewSelectionMode.Single, MaxHeight = 320 };
        foreach (var (id, title) in threads) list.Items.Add(new TextBlock { Text = title, Tag = id, FontSize = 14 });
        var pickDialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = "Pick a chat to refresh",
            Content = new ScrollViewer { Content = list },
            PrimaryButtonText = "Refresh",
            CloseButtonText = "Cancel",
            DefaultButton = ContentDialogButton.Primary,
        };
        if (await pickDialog.ShowAsync() != ContentDialogResult.Primary) return;
        if ((list.SelectedItem as TextBlock)?.Tag is not string threadId) return;

        var choice = await Views.RefreshRuntimeDialog.ShowAsync(XamlRoot);
        if (choice is null) return;
        try
        {
            var refreshed = await bridge.RefreshRuntimeAsync(threadId, choice, confirm: false);
            if (refreshed["consentRequired"]?.GetValue<bool>() == true)
            {
                var confirmed = await Views.RefreshRuntimeDialog.ConfirmAsync(XamlRoot,
                    refreshed["warnings"]?.AsArray().FirstOrDefault()?.GetValue<string>());
                if (!confirmed) return;
                refreshed = await bridge.RefreshRuntimeAsync(threadId, choice, confirm: true);
            }
            await NoteAsync(refreshed["summary"]?.GetValue<string>() ?? "Runtime refreshed.");
        }
        catch (Exception ex)
        {
            await NoteAsync($"Couldn’t refresh the runtime — {Errors.Friendly(ex, bridge)}");
        }
    }

    private async Task NoteAsync(string message)
    {
        var dialog = new ContentDialog { XamlRoot = XamlRoot, Content = new TextBlock { Text = message, TextWrapping = TextWrapping.Wrap, FontSize = 14 }, CloseButtonText = "OK" };
        await dialog.ShowAsync();
    }

    private void OnDisconnect(object sender, RoutedEventArgs e)
    {
        Pairing.Clear();
        App.Bridge = null;
        Frame.BackStack.Clear();
        Frame.Navigate(typeof(ConnectPage));
    }

    private async Task CheckAsync(BridgeClient bridge)
    {
        try
        {
            var health = await bridge.HealthAsync();
            var gateway = health["gateway"]?.GetValue<bool>() == true;
            StatusText.Text = gateway ? "Connected — the Hermes gateway is healthy." : "The bridge is up, but the Hermes gateway isn’t attached yet.";
            StatusText.Foreground = Res(gateway ? "HermesText" : "HermesError");
        }
        catch (Exception ex)
        {
            StatusText.Text = $"Can’t reach the bridge — {ex.Message}";
            StatusText.Foreground = Res("HermesError");
        }
    }

    private async Task LoadJobsAsync(BridgeClient bridge)
    {
        try
        {
            var result = await bridge.RpcAsync("cron.manage", new JsonObject { ["action"] = "list", ["include_disabled"] = true });
            var jobs = result["jobs"]?.AsArray() ?? [];
            JobsPanel.Children.Clear();
            JobsNote.Visibility = jobs.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
            JobsNote.Text = "No scheduled jobs. Ask Hermes to schedule one.";
            foreach (var job in jobs) if (job is not null) JobsPanel.Children.Add(JobRow(bridge, job));
        }
        catch (Exception ex)
        {
            JobsNote.Text = $"Couldn’t load jobs — {ex.Message}";
        }
    }

    private UIElement JobRow(BridgeClient bridge, JsonNode job)
    {
        var id = job["job_id"]?.GetValue<string>() ?? "";
        var name = job["name"]?.GetValue<string>() ?? id;
        var paused = job["enabled"]?.GetValue<bool>() == false || job["state"]?.GetValue<string>() == "paused";
        var next = DateTimeOffset.TryParse(job["next_run_at"]?.GetValue<string>(), out var when) ? when.LocalDateTime.ToString("ddd HH:mm") : "—";
        var last = job["last_status"]?.GetValue<string>();
        var detail = $"{job["schedule"]?.GetValue<string>()}  ·  {(paused ? "paused" : $"next {next}")}{(last is null ? "" : $"  ·  last {last}")}";

        var row = new Grid { ColumnSpacing = 16 };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var text = new StackPanel { Spacing = 2 };
        text.Children.Add(new TextBlock { Text = name, FontSize = 16, Foreground = Res(paused ? "HermesTextDim" : "HermesText"), TextTrimming = TextTrimming.CharacterEllipsis });
        text.Children.Add(new TextBlock { Text = detail, FontSize = 13, Foreground = Res("HermesTextFaint"), TextTrimming = TextTrimming.CharacterEllipsis });

        var toggle = new Button
        {
            Content = new TextBlock { Text = paused ? "resume" : "pause", FontSize = 14, Foreground = Res("HermesLink") },
            Style = (Style)Application.Current.Resources["QuietButtonStyle"],
            VerticalAlignment = VerticalAlignment.Center,
        };
        toggle.Click += async (_, _) =>
        {
            try { await bridge.RpcAsync("cron.manage", new JsonObject { ["action"] = paused ? "resume" : "pause", ["name"] = id }); } catch { /* the list reloads either way */ }
            await LoadJobsAsync(bridge);
        };
        Grid.SetColumn(toggle, 1);
        row.Children.Add(text);
        row.Children.Add(toggle);
        return row;
    }

    private async Task LoadSkillsAsync(BridgeClient bridge)
    {
        try
        {
            var result = await bridge.RpcAsync("skills.manage", new JsonObject { ["action"] = "list" });
            var groups = (result["skills"] as JsonObject)?.ToList() ?? [];
            var total = groups.Sum(g => g.Value?.AsArray().Count ?? 0);
            SkillsTitle.Text = $"SKILLS  ·  {total}";
            SkillsNote.Visibility = Visibility.Collapsed;
            SkillsPanel.Children.Clear();
            foreach (var (group, names) in groups)
            {
                var list = (names?.AsArray() ?? []).Select(n => n?.GetValue<string>()).Where(n => n is not null);
                var block = new StackPanel { Spacing = 2 };
                block.Children.Add(new TextBlock { Text = group, FontSize = 14, Foreground = Res("HermesTextDim") });
                block.Children.Add(new TextBlock { Text = string.Join("  ·  ", list), FontSize = 13, Foreground = Res("HermesTextFaint"), TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true });
                SkillsPanel.Children.Add(block);
            }
        }
        catch (Exception ex)
        {
            SkillsNote.Text = $"Couldn’t load skills — {ex.Message}";
        }
    }
}
