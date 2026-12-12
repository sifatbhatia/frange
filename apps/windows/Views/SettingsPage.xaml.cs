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
        RestartResumeToggle.IsOn = RestartResume.Enabled;
        SoundsToggle.IsOn = Sounds.Enabled;
        NotificationsToggle.IsOn = Notifications.Enabled;
        await Task.WhenAll(CheckAsync(bridge), LoadMachinesAsync(bridge), LoadMcpAsync(bridge), LoadJobsAsync(bridge), LoadSkillsAsync(bridge));
    }

    private void OnRestartResumeToggled(object sender, RoutedEventArgs e) => RestartResume.Enabled = RestartResumeToggle.IsOn;

    private async void OnRestartHermes(object sender, RoutedEventArgs e)
    {
        var bridge = App.Bridge;
        if (bridge is null) return;

        var plan = RestartResume.Plan(RestartResumeToggle.IsOn, App.ActiveThreadId);
        Notifications.PendingThreadId = null;
        RestartResume.Enabled = RestartResumeToggle.IsOn;
        RestartButton.IsEnabled = false;
        RestartStatusText.Visibility = Visibility.Collapsed;
        RestartStatusText.Text = "";
        try
        {
            await bridge.RestartGatewayAsync();
        }
        catch (Exception ex)
        {
            RestartStatusText.Text = $"Couldn’t restart Hermes. {Errors.Friendly(ex, bridge)}";
            RestartStatusText.Visibility = Visibility.Visible;
            RestartButton.IsEnabled = true;
            return;
        }
        if (plan.Resume && plan.ThreadId is { } threadId) Notifications.PendingThreadId = threadId;
        try
        {
            if (Frame.CanGoBack && Frame.BackStack.Last().SourcePageType == typeof(ChatPage)) Frame.GoBack();
            else if (!Frame.Navigate(typeof(ChatPage))) throw new InvalidOperationException("The conversation view could not be opened.");
        }
        catch (Exception ex)
        {
            Notifications.PendingThreadId = null;
            RestartStatusText.Text = $"Hermes restarted, but the conversation view couldn’t open. Select it from the conversation list. {Errors.Friendly(ex, bridge)}";
            RestartStatusText.Visibility = Visibility.Visible;
            RestartButton.IsEnabled = true;
        }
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

    private async void OnChangeAddress(object sender, RoutedEventArgs e)
    {
        var currentBridge = App.Bridge;
        if (currentBridge is null) return;

        var current = currentBridge.Pairing;
        var address = new TextBox { Text = current.BaseUrl, PlaceholderText = "localhost:8787 or name.ts.net:8787", Header = "Bridge address" };
        var token = new PasswordBox { PlaceholderText = "Leave blank to keep the current token", Header = "New token (optional)" };
        var message = new TextBlock { Foreground = Res("HermesError"), TextWrapping = TextWrapping.Wrap };
        var panel = new StackPanel { Spacing = 10, Width = 380 };
        panel.Children.Add(address);
        panel.Children.Add(token);
        panel.Children.Add(new TextBlock { FontSize = 12, Foreground = Res("HermesTextFaint"), TextWrapping = TextWrapping.Wrap,
            Text = "The new connection is checked before it replaces your existing pairing." });
        panel.Children.Add(message);
        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = "Change connection",
            Content = panel,
            PrimaryButtonText = "Connect",
            CloseButtonText = "Cancel",
            DefaultButton = ContentDialogButton.Primary,
        };

        while (true)
        {
            if (await dialog.ShowAsync() != ContentDialogResult.Primary) return;
            message.Text = "";

            var baseUrl = Pairing.NormalizeBaseUrl(address.Text);
            if (baseUrl is null)
            {
                message.Text = "Enter a valid bridge address.";
                continue;
            }
            var suppliedToken = token.Password.Trim();
            var secret = suppliedToken.Length == 0 ? current.Token : suppliedToken;
            if (secret.Length == 0)
            {
                message.Text = "Enter the bridge token.";
                continue;
            }

            var next = new PairingInfo(baseUrl, secret);
            try
            {
                var candidate = new BridgeClient(next); // no Unauthorized hook: failed checks cannot clear active pairing
                var health = await candidate.HealthAsync();
                if (health["ok"]?.GetValue<bool>() != true) throw new InvalidOperationException("The bridge is not healthy.");
                await candidate.SessionsAsync(limit: 1); // verify authenticated route before saving
                if (!ReferenceEquals(App.Bridge, currentBridge))
                    throw new InvalidOperationException("The connection changed while verifying. Try again.");

                Pairing.Save(next);
                App.Bridge = candidate;
                AddressText.Text = baseUrl;
                return;
            }
            catch (Exception ex)
            {
                message.Text = $"Couldn’t change connection. {Errors.Friendly(ex, currentBridge)} Your existing pairing is unchanged.";
                // Keep the dialog open, retaining the user's address/token for correction.
            }
        }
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

    private async Task LoadMachinesAsync(BridgeClient bridge)
    {
        try
        {
            var res = await bridge.SystemMachinesAsync();
            var list = res["machines"]?.AsArray() ?? [];
            MachinesPanel.Children.Clear();
            MachinesNote.Visibility = list.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
            MachinesNote.Text = "No machines reported.";
            foreach (var item in list)
            {
                if (item is not JsonObject m) continue;
                var name = m["name"]?.GetValue<string>() ?? "local";
                var plat = m["platform"]?.GetValue<string>() ?? "";
                var status = m["status"]?.GetValue<string>() ?? "unknown";
                var profiles = m["profilesCount"]?.GetValue<int>() ?? 0;
                var rooms = m["roomsCount"]?.GetValue<int>() ?? 0;
                var addrs = (m["addresses"] as JsonArray)?.Select(a => a?.GetValue<string>()).Where(a => !string.IsNullOrWhiteSpace(a)).ToArray() ?? [];
                var block = new StackPanel { Spacing = 2 };
                block.Children.Add(new TextBlock { Text = $"{name}  ·  {status}", FontSize = 15, Foreground = Res(status == "online" ? "HermesText" : "HermesTextDim") });
                var sub = $"{plat}  ·  {profiles} profiles  ·  {rooms} rooms" + (addrs.Length > 0 ? $"  ·  {string.Join(", ", addrs)}" : "");
                block.Children.Add(new TextBlock { Text = sub, FontFamily = new FontFamily("Cascadia Mono"), FontSize = 12, Foreground = Res("HermesTextFaint"), TextWrapping = TextWrapping.Wrap });
                MachinesPanel.Children.Add(block);
            }
        }
        catch (Exception ex)
        {
            MachinesNote.Text = $"Couldn’t load machine status — {ex.Message}";
        }
    }

    private async Task LoadMcpAsync(BridgeClient bridge)
    {
        try
        {
            var res = await bridge.McpServersAsync();
            var servers = res["servers"]?.AsArray() ?? [];
            McpTitle.Text = $"MCP SERVERS  ·  {servers.Count}";
            McpPanel.Children.Clear();
            McpNote.Visibility = servers.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
            McpNote.Text = "No MCP servers configured.";
            foreach (var item in servers)
            {
                if (item is not JsonObject s) continue;
                var name = s["name"]?.GetValue<string>() ?? "";
                if (string.IsNullOrEmpty(name)) continue;
                var status = s["status"]?.GetValue<string>() ?? "configured";
                var transport = s["transport"]?.GetValue<string>() ?? "stdio";
                var tools = s["tools"]?.GetValue<int>() ?? 0;
                var disabled = s["disabled"]?.GetValue<bool>() == true;
                var source = s["source"]?.GetValue<string>() ?? "config";

                var row = new Grid { ColumnSpacing = 12 };
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

                var text = new StackPanel { Spacing = 2 };
                text.Children.Add(new TextBlock { Text = name, FontFamily = new FontFamily("Cascadia Mono"), FontSize = 14, Foreground = Res(disabled ? "HermesTextDim" : "HermesText") });
                var statusBlock = new TextBlock { Text = $"{status}  ·  {tools} tools  ·  {transport}", FontFamily = new FontFamily("Cascadia Mono"), FontSize = 11, Foreground = Res("HermesTextFaint") };
                text.Children.Add(statusBlock);
                row.Children.Add(text);

                var testBtn = new Button
                {
                    Content = new TextBlock { Text = "test", FontSize = 13, Foreground = Res("HermesTextDim") },
                    Style = (Style)Application.Current.Resources["QuietButtonStyle"],
                    VerticalAlignment = VerticalAlignment.Center,
                };
                testBtn.Click += async (_, _) =>
                {
                    statusBlock.Text = "testing…";
                    try
                    {
                        await bridge.TestMcpServerAsync(name);
                        statusBlock.Text = "test ok";
                        await LoadMcpAsync(bridge);
                    }
                    catch (Exception ex) { statusBlock.Text = $"test failed — {ex.Message}"; }
                };
                Grid.SetColumn(testBtn, 1);
                row.Children.Add(testBtn);

                if (source == "config")
                {
                    var toggleBtn = new Button
                    {
                        Content = new TextBlock { Text = disabled ? "enable" : "disable", FontSize = 13, Foreground = Res("HermesLink") },
                        Style = (Style)Application.Current.Resources["QuietButtonStyle"],
                        VerticalAlignment = VerticalAlignment.Center,
                    };
                    toggleBtn.Click += async (_, _) =>
                    {
                        try { await bridge.ToggleMcpServerAsync(name, disabled); } catch { }
                        await LoadMcpAsync(bridge);
                    };
                    Grid.SetColumn(toggleBtn, 2);
                    row.Children.Add(toggleBtn);
                }

                McpPanel.Children.Add(row);
            }
        }
        catch (Exception ex)
        {
            McpNote.Text = $"Couldn’t load MCP servers — {ex.Message}";
        }
    }
}
