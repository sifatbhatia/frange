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

    public static async Task<(string Model, string? Provider)?> PickAsync(XamlRoot root, JsonNode options, string currentModel)
    {
        Choice? picked = null;
        var search = new TextBox { PlaceholderText = "Search models", Margin = new Thickness(0, 0, 0, 10) };
        var list = new ListView { SelectionMode = ListViewSelectionMode.Single, MaxHeight = 420 };
        var providers = (options["providers"]?.AsArray() ?? []).Where(p => p is not null).Cast<JsonNode>().ToList();
        var current = options["model"]?.GetValue<string>() ?? currentModel;

        var dialog = new ContentDialog
        {
            XamlRoot = root,
            Title = "Choose a model",
            CloseButtonText = "Close",
            DefaultButton = ContentDialogButton.None,
            Background = Res("HermesRaised"),
            Content = new StackPanel { Width = 460, Children = { search, list } },
        };

        void Fill()
        {
            list.Items.Clear();
            var query = search.Text.Trim();
            foreach (var provider in providers)
            {
                var slug = provider["slug"]?.GetValue<string>() ?? "";
                var name = provider["name"]?.GetValue<string>() ?? slug;
                var models = (provider["models"]?.AsArray() ?? []).Select(m => m?.GetValue<string>()).Where(m => !string.IsNullOrEmpty(m)).Cast<string>().ToList();
                var shown = query.Length == 0
                    ? models.Take(PerProviderCap).ToList()
                    : models.Where(m => m.Contains(query, StringComparison.OrdinalIgnoreCase) || ModelNames.Pretty(m).Contains(query, StringComparison.OrdinalIgnoreCase)).Take(PerProviderCap).ToList();
                if (shown.Count == 0) continue;

                list.Items.Add(new ListViewItem
                {
                    IsHitTestVisible = false,
                    Padding = new Thickness(12, 14, 12, 4),
                    Content = new TextBlock { Text = name, FontSize = 12, Foreground = Res("HermesTextFaint") },
                });
                foreach (var model in shown)
                {
                    var active = model == current;
                    var row = new Grid();
                    row.Children.Add(new TextBlock { Text = ModelNames.Pretty(model), FontSize = 15, Foreground = Res(active ? "HermesTextBright" : "HermesText") });
                    if (active) row.Children.Add(new FontIcon { Glyph = "\uE73E", FontSize = 13, HorizontalAlignment = HorizontalAlignment.Right, Foreground = Res("HermesLink") });
                    list.Items.Add(new ListViewItem { Tag = new Choice(model, slug), Padding = new Thickness(12, 8, 12, 8), CornerRadius = new CornerRadius(8), Content = row });
                }
            }
            if (list.Items.Count == 0)
                list.Items.Add(new ListViewItem { IsHitTestVisible = false, Content = new TextBlock { Text = "No models match.", Foreground = Res("HermesTextDim") } });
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
