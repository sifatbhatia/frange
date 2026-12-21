using System.Text.Json.Nodes;
using Hermes.Services;
using Hermes.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;

namespace Hermes.Views;

/// <summary>
/// The quiet activity sheet: which bots need an answer or are working, what this conversation has
/// used, and which agents are running. Nothing is fetched until the sheet is open, every call is
/// bounded, and closing the sheet cancels whatever is still in flight. Missing state is unavailable,
/// never guessed — no money or zeros are invented for usage the gateway did not report.
/// </summary>
public static class ActivityDialog
{
    private static Brush Res(string key) => (Brush)Application.Current.Resources[key];
    private static FontFamily Mono => new("Cascadia Mono");

    private static TextBlock Label(string text) => new()
    {
        Text = text,
        FontFamily = Mono,
        FontSize = 11,
        Foreground = Res("HermesTextDim"),
    };

    private static TextBlock Body(string text) => new()
    {
        Text = text,
        FontSize = 14,
        Foreground = Res("HermesText"),
        TextWrapping = TextWrapping.Wrap,
    };

    private static Border Hairline() => new()
    {
        Height = 1,
        Background = Res("HermesBorder"),
        Margin = new Thickness(0, 4, 0, 4),
    };

    public static async Task ShowAsync(XamlRoot root, ChatViewModel vm)
    {
        var bridge = vm.Bridge;
        // Identity captured up front: an answer landing after navigation must never open into it.
        var threadAtOpen = vm.ThreadId;
        var liveChat = vm.Exists && vm.AgentName is null && !vm.IsOfflineSnapshot;

        var cts = new CancellationTokenSource();
        string? openProfile = null;

        var presencePanel = new StackPanel { Spacing = 4 };
        var usagePanel = new StackPanel { Spacing = 4 };
        var agentsPanel = new StackPanel { Spacing = 4 };

        var column = new StackPanel { Spacing = 10 };
        column.Children.Add(Label("activity"));
        column.Children.Add(presencePanel);
        column.Children.Add(Hairline());
        column.Children.Add(usagePanel);
        column.Children.Add(Hairline());
        column.Children.Add(agentsPanel);

        var scroll = new ScrollViewer
        {
            MaxHeight = 480,
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            Content = column,
        };

        var refresh = new Button
        {
            Style = (Style)Application.Current.Resources["QuietButtonStyle"],
            HorizontalAlignment = HorizontalAlignment.Left,
            Content = new TextBlock { Text = "Refresh", FontSize = 13, Foreground = Res("HermesLink") },
        };
        refresh.SetValue(AutomationProperties.NameProperty, "Refresh activity");

        var layout = new StackPanel { Spacing = 10, MinWidth = 340 };
        layout.Children.Add(scroll);
        layout.Children.Add(refresh);

        var dialog = new ContentDialog
        {
            XamlRoot = root,
            Title = "Activity",
            Content = layout,
            CloseButtonText = "Close",
            DefaultButton = ContentDialogButton.Close,
        };
        dialog.Closed += (_, _) => cts.Cancel();

        Button BotRow(PresenceRow row)
        {
            var line = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10 };
            line.Children.Add(new TextBlock { Text = row.Profile, FontSize = 14, Foreground = Res("HermesText") });
            var button = new Button
            {
                Style = (Style)Application.Current.Resources["QuietButtonStyle"],
                HorizontalAlignment = HorizontalAlignment.Stretch,
                HorizontalContentAlignment = HorizontalAlignment.Left,
                Content = line,
            };
            button.SetValue(AutomationProperties.NameProperty, "Open " + row.Profile);
            button.Click += (_, _) =>
            {
                openProfile = row.Profile;
                dialog.Hide();
            };
            return button;
        }

        void FillPresence(IReadOnlyList<PresenceRow> rows)
        {
            presencePanel.Children.Clear();
            // No rows — or nothing but unknown — is unavailable, never read as "nothing waiting".
            if (rows.Count == 0 || rows.All(r => r.State == "unknown"))
            {
                presencePanel.Children.Add(Body("Presence unavailable."));
                return;
            }
            var needsAnswer = rows.Where(r => r.State == "needsAnswer").ToList();
            var working = rows.Where(r => r.State == "working").ToList();
            if (needsAnswer.Count == 0 && working.Count == 0)
            {
                presencePanel.Children.Add(Body("Nothing is waiting on you."));
                return;
            }
            if (needsAnswer.Count > 0)
            {
                presencePanel.Children.Add(Label("needs your answer"));
                foreach (var row in needsAnswer) presencePanel.Children.Add(BotRow(row));
            }
            if (working.Count > 0)
            {
                presencePanel.Children.Add(Label("working"));
                foreach (var row in working) presencePanel.Children.Add(BotRow(row));
            }
        }

        void PresenceUnavailable()
        {
            presencePanel.Children.Clear();
            presencePanel.Children.Add(Body("Presence unavailable."));
        }

        static string Count(long? value) => value is { } v ? v.ToString("N0") : "";

        void FillUsage(UsageSnapshot usage, string? model, string? provider)
        {
            usagePanel.Children.Clear();
            usagePanel.Children.Add(Label("this conversation"));
            var lines = new List<string>();
            if (usage.Input is not null || usage.Output is not null)
            {
                var io = new List<string>();
                if (usage.Input is not null) io.Add("input " + Count(usage.Input));
                if (usage.Output is not null) io.Add("output " + Count(usage.Output));
                lines.Add(string.Join(" · ", io));
            }
            if (usage.CacheRead is not null || usage.CacheHitPct is not null)
            {
                var cache = new List<string>();
                if (usage.CacheRead is not null) cache.Add("cache read " + Count(usage.CacheRead));
                if (usage.CacheHitPct is { } pct) cache.Add(pct + "% cache hits");
                lines.Add(string.Join(" · ", cache));
            }
            if (usage.ContextUsed is not null)
            {
                var context = "context " + Count(usage.ContextUsed);
                if (usage.ContextMax is not null) context += " of " + Count(usage.ContextMax);
                if (usage.ContextEstimated) context += " (estimated)";
                lines.Add(context);
            }
            if (usage.CostUsd is { } cost)
            {
                // Cost is always what the gateway reported, never inferred — and says so.
                var status = string.IsNullOrWhiteSpace(usage.CostStatus) ? "reported" : "reported · " + usage.CostStatus;
                lines.Add($"cost ${cost:0.####} ({status})");
            }
            if (!string.IsNullOrWhiteSpace(model))
                lines.Add("session model " + model + (string.IsNullOrWhiteSpace(provider) ? "" : " · " + provider));
            if (lines.Count == 0)
            {
                usagePanel.Children.Add(Body("No usage reported for this conversation."));
                return;
            }
            foreach (var line in lines)
                usagePanel.Children.Add(new TextBlock
                {
                    Text = line,
                    FontFamily = Mono,
                    FontSize = 12,
                    Foreground = Res("HermesTextDim"),
                    TextWrapping = TextWrapping.Wrap,
                });
        }

        void FillAgents(IReadOnlyList<string> running)
        {
            agentsPanel.Children.Clear();
            agentsPanel.Children.Add(Label("agents"));
            if (running.Count == 0)
            {
                agentsPanel.Children.Add(Body("No agents running."));
                return;
            }
            foreach (var name in running)
                agentsPanel.Children.Add(new TextBlock
                {
                    Text = name,
                    FontSize = 14,
                    Foreground = Res("HermesText"),
                });
        }

        void AgentsUnavailable()
        {
            agentsPanel.Children.Clear();
            agentsPanel.Children.Add(Label("agents"));
            agentsPanel.Children.Add(Body("Agent state unavailable."));
        }

        var loading = false;

        async Task LoadAsync()
        {
            // One load at a time: a second Refresh while calls are in flight must not overlap them.
            if (loading || cts.IsCancellationRequested) return;
            loading = true;
            refresh.IsEnabled = false;
            try
            {
                try
                {
                    JsonNode presenceNode;
                    using (var call = CancellationTokenSource.CreateLinkedTokenSource(cts.Token))
                    {
                        call.CancelAfter(TimeSpan.FromSeconds(10));
                        presenceNode = await bridge.BotPresenceAsync(call.Token);
                    }
                    if (!cts.IsCancellationRequested) FillPresence(ActivitySnapshot.ParsePresence(presenceNode));
                }
                // The sheet closing cancels everything; a per-call timeout only fails its own section.
                catch (OperationCanceledException) when (cts.IsCancellationRequested) { return; }
                catch { PresenceUnavailable(); }

                if (!liveChat)
                {
                    usagePanel.Children.Clear();
                    usagePanel.Children.Add(Label("this conversation"));
                    usagePanel.Children.Add(Body("Open a live conversation to read its usage."));
                }
                else
                {
                    UsageSnapshot? usage = null;
                    string? model = null;
                    string? provider = null;
                    try
                    {
                        JsonNode usageNode;
                        using (var call = CancellationTokenSource.CreateLinkedTokenSource(cts.Token))
                        {
                            call.CancelAfter(TimeSpan.FromSeconds(10));
                            usageNode = await bridge.RpcAsync("session.usage", new JsonObject(), threadAtOpen, timeoutMs: 10000, call.Token);
                        }
                        if (!cts.IsCancellationRequested) usage = ActivitySnapshot.ParseUsage(usageNode);
                    }
                    catch (OperationCanceledException) when (cts.IsCancellationRequested) { return; }
                    catch { /* usage stays unknown — nothing is inferred */ }
                    try
                    {
                        JsonNode status;
                        using (var call = CancellationTokenSource.CreateLinkedTokenSource(cts.Token))
                        {
                            call.CancelAfter(TimeSpan.FromSeconds(10));
                            status = await bridge.OpenThreadAsync(threadAtOpen, statusOnly: true, call.Token);
                        }
                        // Raw configured model/provider, only from a live same-thread answer.
                        if (!cts.IsCancellationRequested &&
                            status["offlineFallback"]?.GetValue<bool>() != true &&
                            status["threadId"]?.GetValue<string>() == threadAtOpen)
                        {
                            model = status["info"]?["model"]?.GetValue<string>();
                            provider = status["info"]?["provider"]?.GetValue<string>();
                        }
                    }
                    catch (OperationCanceledException) when (cts.IsCancellationRequested) { return; }
                    catch { /* model stays unknown */ }
                    if (!cts.IsCancellationRequested)
                        FillUsage(usage ?? new UsageSnapshot(null, null, null, null, null, null, false, null, null), model, provider);
                }

                try
                {
                    JsonNode agentNode;
                    using (var call = CancellationTokenSource.CreateLinkedTokenSource(cts.Token))
                    {
                        call.CancelAfter(TimeSpan.FromSeconds(10));
                        agentNode = await bridge.AgentThreadsAsync(call.Token);
                    }
                    if (!cts.IsCancellationRequested)
                    {
                        // A missing list is unavailable; an empty one genuinely means nothing is running.
                        if (agentNode["threads"] is JsonArray) FillAgents(ActivitySnapshot.ParseRunningAgents(agentNode));
                        else AgentsUnavailable();
                    }
                }
                catch (OperationCanceledException) when (cts.IsCancellationRequested) { return; }
                catch { AgentsUnavailable(); }
            }
            catch (OperationCanceledException) { }
            finally
            {
                loading = false;
                refresh.IsEnabled = true;
            }
        }

        refresh.Click += (_, _) => { _ = LoadAsync(); };
        // No network before the sheet is open: the first load fires with Opened, not construction.
        dialog.Opened += (_, _) => { _ = LoadAsync(); };

        await dialog.ShowAsync();
        cts.Cancel();

        // Opening a bot happens only after the sheet has closed, only into the conversation it left.
        if (openProfile is { } profile &&
            vm.CanChangeThread &&
            vm.ThreadId == threadAtOpen &&
            ReferenceEquals(vm.Bridge, bridge))
        {
            await vm.OpenAsync("bot:" + profile, profile);
        }
    }
}
