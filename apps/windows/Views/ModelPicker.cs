using System.Text.Json.Nodes;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Hermes.Services;

namespace Hermes.Views;

/// <summary>A searchable list of every model, grouped by provider. Returns the choice, or null if dismissed.</summary>
public static class ModelPicker
{
    private sealed record Choice(string Model, string? Provider);

    private const int PerProviderCap = 60;

    private static Brush Res(string key) => (Brush)Application.Current.Resources[key];

    /// <param name="refresh">Re-asks every provider for its live list (slow); null hides the Refresh button.</param>
    public static async Task<(string Model, string? Provider)?> PickAsync(XamlRoot root, JsonNode options, string currentModel, string? agentName = null, bool fusionActive = false, Func<Task<JsonNode>>? refresh = null)
    {
        Choice? picked = null;
        var search = new TextBox { PlaceholderText = "Search models", Margin = new Thickness(0, 0, 0, 10) };
        var list = new ListView { SelectionMode = ListViewSelectionMode.Single, MaxHeight = 420 };
        var providers = (options["providers"]?.AsArray() ?? []).Where(p => p is not null).Cast<JsonNode>().ToList();
        var current = options["model"]?.GetValue<string>() ?? currentModel;
        // Agent threads pass "<agent> · <display name>" as the current label; match raw value or display name.
        var currentDisplay = currentModel.Contains("· ") ? currentModel[(currentModel.IndexOf("· ") + 2)..] : currentModel;

        var refreshing = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 8,
            Margin = new Thickness(0, 0, 0, 10),
            Visibility = Visibility.Collapsed,
            Children =
            {
                new BlocksSpinner { Size = 14, VerticalAlignment = VerticalAlignment.Center },
                new TextBlock { Text = "Refreshing providers…", FontSize = 12, FontFamily = new FontFamily("Cascadia Mono"), Foreground = Res("HermesTextDim"), VerticalAlignment = VerticalAlignment.Center },
            },
        };
        var refreshError = new TextBlock { FontSize = 13, Foreground = Res("HermesError"), Margin = new Thickness(0, 0, 0, 8), Visibility = Visibility.Collapsed };
        var refreshButton = new Button
        {
            Content = new TextBlock { Text = "Refresh", FontSize = 13, FontFamily = new FontFamily("Cascadia Mono"), Foreground = Res("HermesTextDim") },
            Style = (Style)Application.Current.Resources["QuietButtonStyle"],
            Padding = new Thickness(8, 2, 0, 2),
            VerticalAlignment = VerticalAlignment.Center,
            Visibility = refresh is null ? Visibility.Collapsed : Visibility.Visible,
        };
        var searchRow = new Grid { Margin = new Thickness(0, 0, 0, 10), ColumnSpacing = 8 };
        searchRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        searchRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        search.Margin = new Thickness(0);
        searchRow.Children.Add(search);
        Grid.SetColumn(refreshButton, 1);
        searchRow.Children.Add(refreshButton);

        var dialog = new ContentDialog
        {
            XamlRoot = root,
            Title = fusionActive ? "Choose the Fusion lead" : "Choose a model",
            CloseButtonText = "Close",
            DefaultButton = ContentDialogButton.None,
            Background = Res("HermesRaised"),
            Content = new StackPanel { Width = 460, Children =
            {
                new TextBlock { Text = $"Lead: {currentModel}. The lead delegates when useful.", FontSize = 13,
                    Foreground = Res("HermesTextDim"), TextWrapping = TextWrapping.Wrap,
                    Margin = new Thickness(0, 0, 0, 10), Visibility = fusionActive ? Visibility.Visible : Visibility.Collapsed },
                searchRow, refreshing, refreshError, list,
            } },
        };

        var running = false;
        refreshButton.Click += async (_, _) =>
        {
            if (running || refresh is null) return;
            running = true;
            refreshButton.IsEnabled = false;
            refreshError.Visibility = Visibility.Collapsed;
            refreshing.Visibility = Visibility.Visible;
            try
            {
                var fresh = await refresh();
                providers.Clear();
                foreach (var provider in (fresh["providers"]?.AsArray() ?? []).Where(p => p is not null)) providers.Add(provider!);
                Fill();
            }
            catch (Exception ex)
            {
                refreshError.Text = ex.Message;
                refreshError.Visibility = Visibility.Visible;
            }
            finally
            {
                running = false;
                refreshing.Visibility = Visibility.Collapsed;
                refreshButton.IsEnabled = true;
            }
        };

        void Fill()
        {
            list.Items.Clear();
            var query = search.Text.Trim();
            foreach (var provider in providers)
            {
                var slug = provider["slug"]?.GetValue<string>() ?? "";
                var name = provider["name"]?.GetValue<string>() ?? slug;
                var names = provider["names"] as JsonObject;
                var models = (provider["models"]?.AsArray() ?? []).Select(m => m?.GetValue<string>()).Where(m => !string.IsNullOrEmpty(m)).Cast<string>().ToList();
                string Display(string m) => names?[m]?.GetValue<string>() ?? ModelNames.Pretty(m);
                var shown = query.Length == 0
                    ? models.Take(PerProviderCap).ToList()
                    : models.Where(m => m.Contains(query, StringComparison.OrdinalIgnoreCase) || Display(m).Contains(query, StringComparison.OrdinalIgnoreCase)).Take(PerProviderCap).ToList();
                if (shown.Count == 0) continue;

                list.Items.Add(new ListViewItem
                {
                    IsHitTestVisible = false,
                    Padding = new Thickness(12, 14, 12, 4),
                    Content = new TextBlock { Text = name, FontSize = 12, Foreground = Res("HermesTextFaint") },
                });
                foreach (var model in shown)
                {
                    var active = model == current || model == currentDisplay || Display(model) == current || Display(model) == currentDisplay;
                    var row = new Grid();
                    row.Children.Add(new TextBlock { Text = Display(model), FontSize = 15, Foreground = Res(active ? "HermesTextBright" : "HermesText") });
                    if (active) row.Children.Add(new FontIcon { Glyph = "\uE73E", FontSize = 13, HorizontalAlignment = HorizontalAlignment.Right, Foreground = Res("HermesLink") });
                    list.Items.Add(new ListViewItem { Tag = new Choice(model, slug), Padding = new Thickness(12, 8, 12, 8), CornerRadius = new CornerRadius(8), Content = row });
                }
            }
            if (list.Items.Count == 0)
            {
                var empty = providers.Count == 0
                    ? agentName is not null ? $"{agentName} doesn't offer a model choice." : "No models available."
                    : "No models match.";
                list.Items.Add(new ListViewItem { IsHitTestVisible = false, Content = new TextBlock { Text = empty, Foreground = Res("HermesTextDim") } });
            }
        }

        search.TextChanged += (_, _) => Fill();
        // Selecting a row (mouse, touch, or arrow keys and Enter) is the choice. Headers carry no tag, so they never pick.
        list.SelectionChanged += (_, _) =>
        {
            if (list.SelectedItem is not ListViewItem { Tag: Choice choice }) return;
            picked = choice;
            dialog.Hide();
        };
        Fill();
        await dialog.ShowAsync();
        return picked is null ? null : (picked.Model, picked.Provider);
    }
}
