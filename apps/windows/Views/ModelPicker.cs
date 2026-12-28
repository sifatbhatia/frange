using System.Text.Json.Nodes;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Hermes.Services;
using Windows.System;

namespace Hermes.Views;

/// <summary>One virtualized catalogue for chat, default models and explicit Fusion pairing.</summary>
public static class ModelPicker
{
    public sealed record PickResult(
        string Model,
        string? Provider,
        string? SidekickModel = null,
        string? SidekickProvider = null,
        string? Reasoning = null);

    private static Brush Res(string key) => (Brush)Application.Current.Resources[key];

    private static Button Action(string label, string glyph)
    {
        var button = new Button
        {
            Style = (Style)Application.Current.Resources["QuietButtonStyle"],
            Padding = new Thickness(8, 7, 8, 7),
            Foreground = Res("HermesLink"),
            Content = new StackPanel
            {
                Orientation = Orientation.Horizontal, Spacing = 7,
                Children =
                {
                    new FontIcon { Glyph = glyph, FontSize = 13 },
                    new TextBlock { Text = label, FontFamily = Ui.Sans, FontSize = 13 },
                },
            },
        };
        AutomationProperties.SetName(button, label);
        return button;
    }

    public static async Task<PickResult?> PickAsync(XamlRoot root, JsonNode? options, string currentModel,
        Func<bool, CancellationToken, Task<JsonNode>>? load = null,
        Func<CancellationToken, Task<JsonNode>>? fusion = null, bool fusionActive = false, string title = "Choose a model",
        bool agent = false, bool offerReasoning = false, string? currentEffort = null)
    {
        using var lifetime = new CancellationTokenSource();
        var token = lifetime.Token;
        PickResult? picked = null;
        ModelOption[] catalog = [];
        ModelOption? lead = null;
        var pairing = false;
        var search = new TextBox
        {
            PlaceholderText = agent ? "Search agent models" : "Search models or providers", FontFamily = Ui.Sans,
            Background = Res("HermesCanvas"), BorderBrush = Res("HermesBorderStrong"),
            Padding = new Thickness(12, 9, 12, 9), CornerRadius = new CornerRadius(8),
        };
        AutomationProperties.SetName(search, "Search models or providers");
        var list = new ListView
        {
            IsItemClickEnabled = true, SelectionMode = ListViewSelectionMode.None,
            ItemTemplate = (DataTemplate)Application.Current.Resources["ModelOptionTemplate"],
            Height = Math.Clamp(root.Size.Height - 275, 110, 352),
        };
        var status = new TextBlock { FontFamily = Ui.Sans, FontSize = 12, Foreground = Res("HermesTextDim"), VerticalAlignment = VerticalAlignment.Center };
        var refresh = Action("Refresh", "\uE72C");
        refresh.Visibility = Ui.Show(load is not null);
        refresh.HorizontalAlignment = HorizontalAlignment.Right;
        var toolbar = new Grid { Children = { status, refresh } };
        var route = Action(fusionActive ? "Fusion is on" : "Set up Fusion", "\uE8FD");
        route.Visibility = Ui.Show(fusion is not null);
        var back = Action("Back to models", "\uE72B");
        back.Visibility = Visibility.Collapsed;
        var note = new TextBlock { TextWrapping = TextWrapping.Wrap, Foreground = Res("HermesTextDim"), FontSize = 13 };
        var usePair = Action("Use Hermes pair", "\uE73E");
        var custom = Action("Choose a different pair", "\uE8FD");
        var setup = new StackPanel { Spacing = 12, Visibility = Visibility.Collapsed, Children = { note, usePair, custom } };
        var models = new StackPanel { Spacing = 4, Children = { search, toolbar, list, route } };
        var effort = new ComboBox { Header = "Reasoning effort", HorizontalAlignment = HorizontalAlignment.Stretch };
        var apply = Action("Apply model", "");
        var thinking = new StackPanel { Spacing = 12, Visibility = Visibility.Collapsed, Children = { effort, apply } };
        ModelOption? pending = null;
        var dialog = new ContentDialog
        {
            XamlRoot = root, Title = title, Background = Res("HermesBg"), CloseButtonText = "Cancel",
            Content = new StackPanel { Width = Math.Clamp(root.Size.Width - 102, 208, 452), Spacing = 10, Children = { models, setup, thinking, back } },
        };
        var busy = false;
        var failed = false;
        void Filter()
        {
            var query = search.Text.Trim();
            var rows = catalog.Where(m => (!pairing || m.Provider.Length > 0) && m.Matches(query)).ToArray();
            list.ItemsSource = rows;
            if (rows.Length > 0) list.ScrollIntoView(rows[0]);
            if (!busy && !failed)
                status.Text = rows.Length switch
                {
                    0 when agent && catalog.Length == 0 => "No agent models offered",
                    0 => "No matching models", 1 => "1 model", _ => $"{rows.Length:N0} models"
                };
        }

        async Task Populate(bool force)
        {
            if (busy || token.IsCancellationRequested) return;
            busy = true;
            failed = false;
            refresh.IsEnabled = false;
            status.Foreground = Res("HermesTextDim");
            status.Text = force ? "Refreshing models..." : "Loading models...";
            try
            {
                var data = !force && options is not null ? options : await load!(force, token);
                var rows = await Task.Run(() => agent ? ModelOption.AgentCatalog(data) : ModelOption.Catalog(data, currentModel), token);
                if (token.IsCancellationRequested) return;
                catalog = rows;
                busy = false;
                Filter();
            }
            catch (Exception ex) when (!token.IsCancellationRequested)
            {
                failed = true;
                status.Text = "Could not load models. Try again.";
                status.Foreground = Res("HermesError");
                ToolTipService.SetToolTip(status, ex.Message);
            }
            catch (Exception) when (token.IsCancellationRequested) { }
            finally
            {
                busy = false;
                if (!token.IsCancellationRequested) refresh.IsEnabled = true;
            }
        }

        void Finish(PickResult choice)
        {
            picked = choice;
            dialog.Hide();
        }

        apply.Click += (_, _) =>
        {
            if (pending is null) return;
            var chosen = effort.SelectedIndex > 0 ? pending.Efforts[effort.SelectedIndex - 1] : null;
            Finish(new(pending.Model, pending.Provider, Reasoning: chosen));
        };

        void Choose(ModelOption option)
        {
            if (!pairing && offerReasoning && !agent && option.Efforts.Length > 0)
            {
                pending = option;
                dialog.Title = option.Label;
                effort.ItemsSource = new[] { "Keep current setting" }.Concat(option.Efforts).ToArray();
                effort.SelectedIndex = option.Active ? Array.IndexOf(option.Efforts, currentEffort) + 1 : 0;
                models.Visibility = Visibility.Collapsed;
                thinking.Visibility = back.Visibility = Visibility.Visible;
                effort.Focus(FocusState.Programmatic);
                return;
            }
            if (!pairing) Finish(new(option.Model, option.Provider));
            else if (lead is not null) Finish(new(lead.Model, lead.Provider, option.Model, option.Provider));
            else
            {
                lead = option;
                dialog.Title = "Choose a sidekick";
                search.Text = "";
                search.Focus(FocusState.Programmatic);
                ToolTipService.SetToolTip(back, $"Lead: {lead.Label}");
            }
        }

        search.TextChanged += (_, _) => Filter();
        search.KeyDown += (_, e) =>
        {
            if (list.Items.Count == 0) return;
            if (e.Key == VirtualKey.Down) { e.Handled = true; list.Focus(FocusState.Keyboard); }
            if (e.Key == VirtualKey.Enter && search.Text.Trim().Length > 0 && list.Items[0] is ModelOption option)
            {
                e.Handled = true;
                Choose(option);
            }
        };
        list.ItemClick += (_, e) => Choose((ModelOption)e.ClickedItem);
        refresh.Click += async (_, _) => await Populate(true);
        var routeRequest = 0;
        PickResult? defaults = null;
        route.Click += async (_, _) =>
        {
            if (fusion is null) return;
            var ticket = ++routeRequest;
            dialog.Title = "Fusion routing";
            models.Visibility = Visibility.Collapsed;
            setup.Visibility = back.Visibility = Visibility.Visible;
            usePair.Visibility = custom.Visibility = Visibility.Collapsed;
            note.Text = "Checking Fusion...";
            try
            {
                var config = await fusion(token);
                if (token.IsCancellationRequested || ticket != routeRequest) return;
                if (config["available"]?.GetValue<bool>() != true)
                {
                    note.Text = "Add an OpenRouter key on your PC to use Fusion.";
                    return;
                }
                note.Text = "Fusion sends your request and recent context to OpenRouter to choose between a lead and a sidekick.";
                custom.Visibility = Visibility.Visible;
                var pair = config["defaults"];
                if (pair?["lead"]?["model"]?.GetValue<string>() is { Length: > 0 } first &&
                    pair["lead"]?["provider"]?.GetValue<string>() is { Length: > 0 } firstProvider &&
                    pair["sidekick"]?["model"]?.GetValue<string>() is { Length: > 0 } second &&
                    pair["sidekick"]?["provider"]?.GetValue<string>() is { Length: > 0 } secondProvider)
                {
                    defaults = new(first, firstProvider, second, secondProvider);
                    note.Text += $"\n\nLead: {ModelNames.Pretty(first)}\nSidekick: {ModelNames.Pretty(second)}";
                    usePair.Visibility = Visibility.Visible;
                }
            }
            catch (Exception)
            {
                if (!token.IsCancellationRequested && ticket == routeRequest) note.Text = "Could not check Fusion. Go back and try again.";
            }
        };
        usePair.Click += (_, _) => { if (defaults is not null) Finish(defaults); };
        void ShowModels(bool pair)
        {
            routeRequest++;
            pairing = pair;
            lead = null;
            dialog.Title = pairing ? "Choose a lead" : title;
            setup.Visibility = thinking.Visibility = Visibility.Collapsed;
            pending = null;
            models.Visibility = Visibility.Visible;
            back.Visibility = Ui.Show(pairing);
            route.Visibility = Ui.Show(!pairing && fusion is not null);
            search.Text = "";
            Filter();
            search.Focus(FocusState.Programmatic);
        }
        custom.Click += (_, _) => ShowModels(true);
        back.Click += (_, _) => ShowModels(false);
        dialog.Opened += (_, _) => search.Focus(FocusState.Programmatic);
        dialog.Closing += (_, _) => lifetime.Cancel();
        var shown = dialog.ShowAsync();
        _ = Populate(false);
        await shown;
        return picked;
    }
}
