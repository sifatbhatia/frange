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
