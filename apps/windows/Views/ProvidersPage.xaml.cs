using System.Text.Json.Nodes;
using Hermes.Services;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Navigation;

namespace Hermes;

/// <summary>
/// Providers &amp; Models: the gateway's provider inventory, key save/disconnect,
/// custom OpenAI-compatible endpoints, the ordered fallback chain and the
/// profile's default model. All writes go through the bridge to the gateway;
/// keys are never kept on this page.
/// </summary>
public sealed partial class ProvidersPage : Page
{
    private static Brush Res(string key) => (Brush)Application.Current.Resources[key];

    private JsonArray _providers = [];
    private JsonArray _custom = [];
    private JsonArray _fallback = [];
    private string? _defaultModel;
    private string? _defaultProvider;
    private bool _busy;

    public ProvidersPage()
    {
        InitializeComponent();
    }

    protected override async void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        await LoadAllAsync();
    }

    private void OnBack(object sender, RoutedEventArgs e)
    {
        if (Frame.CanGoBack) Frame.GoBack();
    }

    private void Status(string text, bool error = false)
    {
        StatusText.Text = text;
        StatusText.Foreground = Res(error ? "HermesError" : "HermesTextDim");
    }

    private async Task LoadAllAsync(bool refresh = false)
    {
        var bridge = App.Bridge;
        if (bridge is null) { Status("Not connected.", true); return; }
        if (_busy) return;
        _busy = true;
        try
        {
            Status(refresh ? "Refreshing providers…" : "Loading…");
            var inventoryTask = bridge.ProvidersAsync(refresh);
            var customTask = bridge.CustomProvidersAsync();
            var fallbackTask = bridge.FallbackProvidersAsync();
            await Task.WhenAll(inventoryTask, customTask, fallbackTask);
            var inventory = await inventoryTask;
            _providers = inventory["providers"]?.AsArray() ?? [];
            _defaultModel = inventory["model"]?.GetValue<string>();
            _defaultProvider = inventory["provider"]?.GetValue<string>();
            _custom = (await customTask)["providers"]?.AsArray() ?? [];
            _fallback = (await fallbackTask)["providers"]?.AsArray() ?? [];
            Status("");
            RenderProviders();
            RenderCustom();
            RenderFallback();
            RenderDefault();
        }
        catch (Exception ex)
        {
            Status($"Couldn’t load providers — {Errors.Friendly(ex, bridge)}", true);
        }
        finally { _busy = false; }
    }

    // ── Provider inventory ──────────────────────────────────────────────────

    private void RenderProviders()
    {
        ProvidersPanel.Children.Clear();
        if (_providers.Count == 0)
        {
            ProvidersPanel.Children.Add(new TextBlock { Text = "No providers found.", FontSize = 14, Foreground = Res("HermesTextDim") });
            return;
        }
        foreach (var node in _providers)
        {
            if (node is null) continue;
            var provider = node;
            var slug = provider["slug"]?.GetValue<string>() ?? "";
            var name = provider["name"]?.GetValue<string>() ?? slug;
            var authenticated = provider["authenticated"]?.GetValue<bool>() == true;
            var isDefault = provider["isDefault"]?.GetValue<bool>() == true;
            var count = provider["modelCount"]?.GetValue<int>() ?? 0;
            var warning = provider["warning"]?.GetValue<string>();
            var authType = provider["authType"]?.GetValue<string>();

            var row = new Grid { ColumnSpacing = 12 };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            var text = new StackPanel { Spacing = 2 };
            var title = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
            title.Children.Add(new TextBlock { Text = name, FontSize = 16, Foreground = Res("HermesTextBright") });
            if (isDefault) title.Children.Add(new FontIcon { Glyph = "", FontSize = 12, Foreground = Res("HermesLink"), VerticalAlignment = VerticalAlignment.Center });
            text.Children.Add(title);
            var detail = $"{(authenticated ? "connected" : "not connected")} · {count} model{(count == 1 ? "" : "s")}";
            if (!authenticated && !string.IsNullOrEmpty(warning)) detail += $" · {warning}";
            text.Children.Add(new TextBlock { Text = detail, FontSize = 13, Foreground = Res("HermesTextFaint"), TextWrapping = TextWrapping.Wrap });

            var edit = new Button
            {
                Content = new TextBlock { Text = "Edit", FontSize = 14, Foreground = Res("HermesLink") },
                Style = (Style)Application.Current.Resources["QuietButtonStyle"],
                VerticalAlignment = VerticalAlignment.Center,
            };
            var slugLocal = slug;
            edit.Click += async (_, _) => await EditProviderAsync(provider);
            Grid.SetColumn(edit, 1);
            row.Children.Add(text);
            row.Children.Add(edit);
            ProvidersPanel.Children.Add(row);
        }
    }

    private async Task EditProviderAsync(JsonNode provider)
    {
        var bridge = App.Bridge;
        if (bridge is null) return;
        var slug = provider["slug"]?.GetValue<string>() ?? "";
        var name = provider["name"]?.GetValue<string>() ?? slug;
        var authType = provider["authType"]?.GetValue<string>();
        var keyEnv = provider["keyEnv"]?.GetValue<string>();
        var authenticated = provider["authenticated"]?.GetValue<bool>() == true;
        var key = new PasswordBox { PlaceholderText = keyEnv is null ? "API key" : keyEnv, Width = 340 };
        var note = new TextBlock
        {
            FontSize = 13,
            Foreground = Res("HermesTextDim"),
            TextWrapping = TextWrapping.Wrap,
            Text = authType == "api_key" || authType is null
                ? "The key is saved to your Hermes profile and never stored by Interfrange."
                : "This provider uses OAuth. Run `hermes model` on the PC to sign in, then refresh.",
        };
        var panel = new StackPanel { Spacing = 10 };
        panel.Children.Add(new TextBlock { Text = name, FontSize = 16, Foreground = Res("HermesTextBright") });
        panel.Children.Add(note);
        if (authType == "api_key" || authType is null) panel.Children.Add(key);
        ContentDialog? dialog = null;
        if (authenticated)
        {
            var disconnect = new Button { Content = "Disconnect", HorizontalAlignment = HorizontalAlignment.Left };
            panel.Children.Add(disconnect);
            disconnect.Click += async (_, _) =>
            {
                disconnect.IsEnabled = false;
                try
                {
                    await bridge.DisconnectProviderAsync(slug);
                    dialog?.Hide();
                    await LoadAllAsync(refresh: true);
                    Status($"Disconnected {name}.");
                }
                catch (Exception ex)
                {
                    disconnect.IsEnabled = true;
                    note.Text = Errors.Friendly(ex, bridge);
                }
            };
        }

        dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = "Provider",
            Content = panel,
            PrimaryButtonText = authType == "api_key" || authType is null ? "Save key" : "Done",
            CloseButtonText = "Close",
            DefaultButton = ContentDialogButton.Primary,
            Background = Res("HermesRaised"),
        };
        if (await dialog.ShowAsync() != ContentDialogResult.Primary) return;
        if (!(authType == "api_key" || authType is null)) return;
        if (string.IsNullOrWhiteSpace(key.Password)) { Status("Enter an API key.", true); return; }
        try
        {
            Status("Saving key…");
            await bridge.SaveProviderKeyAsync(slug, key.Password.Trim());
            await LoadAllAsync(refresh: true);
            Status("Provider updated.");
        }
        catch (Exception ex) { Status($"Couldn’t save the key — {Errors.Friendly(ex, bridge)}", true); }
    }

    private async void OnAddProvider(object sender, RoutedEventArgs e)
    {
        var bridge = App.Bridge;
        if (bridge is null) return;
        var choices = _providers.Where(p => p is not null).ToList();
        var list = new ListView { SelectionMode = ListViewSelectionMode.Single, MaxHeight = 420, MinWidth = 380 };
        foreach (var provider in choices)
        {
            var name = provider?["name"]?.GetValue<string>() ?? provider?["slug"]?.GetValue<string>() ?? "Provider";
            var authType = provider?["authType"]?.GetValue<string>();
            var connected = provider?["authenticated"]?.GetValue<bool>() == true;
            var detail = connected ? "connected" : authType == "api_key" ? "paste a key" : "sign in on the PC";
            list.Items.Add(new ListViewItem
            {
                Tag = provider,
                Content = new StackPanel
                {
                    Spacing = 2,
                    Children =
                    {
                        new TextBlock { Text = name, FontSize = 15, Foreground = Res("HermesText") },
                        new TextBlock { Text = detail, FontSize = 12, Foreground = Res("HermesTextFaint") },
                    },
                },
            });
        }
        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = "Add provider",
            Content = list,
            CloseButtonText = "Close",
            Background = Res("HermesRaised"),
        };
        JsonNode? pickedProvider = null;
        list.SelectionChanged += (_, _) =>
        {
            if (list.SelectedItem is not ListViewItem { Tag: JsonNode provider }) return;
            pickedProvider = provider;
            dialog.Hide();
        };
        await dialog.ShowAsync();
        if (pickedProvider is not null) await EditProviderAsync(pickedProvider);
    }

    // ── Default model ───────────────────────────────────────────────────────

    private void RenderDefault()
    {
        DefaultText.Text = string.IsNullOrEmpty(_defaultModel)
            ? "No default model set."
            : string.IsNullOrEmpty(_defaultProvider) ? _defaultModel : $"{ModelNames.Pretty(_defaultModel)}  ·  {_defaultProvider}";
    }

    private async void OnChooseDefault(object sender, RoutedEventArgs e)
    {
        var bridge = App.Bridge;
        if (bridge is null) return;
        try
        {
            var options = new JsonObject
            {
                ["providers"] = _providers.DeepClone(),
                ["model"] = _defaultModel,
                ["provider"] = _defaultProvider,
            };
            var pick = await Views.ModelPicker.PickAsync(XamlRoot, options, _defaultModel ?? "", title: "Default model");
            if (!IsLoaded || bridge != App.Bridge || pick is not { } choice || string.IsNullOrWhiteSpace(choice.Provider)) return;
            Status("Saving default model…");
            await bridge.SetDefaultModelAsync(choice.Model, choice.Provider);
            await LoadAllAsync();
            Status("Default model saved. New chats use it; existing chats keep their model.");
        }
        catch (Exception ex) { Status($"Couldn’t set the default — {Errors.Friendly(ex, bridge)}", true); }
    }

    // ── Custom endpoints ────────────────────────────────────────────────────

    private void RenderCustom()
    {
        CustomPanel.Children.Clear();
        if (_custom.Count == 0)
        {
            CustomPanel.Children.Add(new TextBlock { Text = "No custom endpoints.", FontSize = 14, Foreground = Res("HermesTextDim") });
            return;
        }
        foreach (var node in _custom)
        {
            if (node is null) continue;
            var name = node["name"]?.GetValue<string>() ?? "";
            var url = node["base_url"]?.GetValue<string>() ?? "";
            var keyEnv = node["key_env"]?.GetValue<string>();
            var row = new Grid { ColumnSpacing = 12 };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var text = new StackPanel { Spacing = 2 };
            text.Children.Add(new TextBlock { Text = name, FontSize = 15, Foreground = Res("HermesText") });
            text.Children.Add(new TextBlock { Text = url + (keyEnv is null ? "" : $"  ·  {keyEnv}"), FontSize = 12, Foreground = Res("HermesTextFaint"), TextWrapping = TextWrapping.Wrap });
            var edit = new Button
            {
                Content = new TextBlock { Text = "Edit", FontSize = 14, Foreground = Res("HermesLink") },
                Style = (Style)Application.Current.Resources["QuietButtonStyle"],
                VerticalAlignment = VerticalAlignment.Center,
            };
            var nameLocal = name;
            edit.Click += async (_, _) => await EditCustomAsync(nameLocal);
            var remove = new Button
            {
                Content = new TextBlock { Text = "Remove", FontSize = 14, Foreground = Res("HermesError") },
                Style = (Style)Application.Current.Resources["QuietButtonStyle"],
                VerticalAlignment = VerticalAlignment.Center,
            };
            remove.Click += async (_, _) => await RemoveCustomAsync(nameLocal);
            Grid.SetColumn(edit, 1);
            Grid.SetColumn(remove, 2);
            row.Children.Add(text);
            row.Children.Add(edit);
            row.Children.Add(remove);
            CustomPanel.Children.Add(row);
        }
    }

    private async Task EditCustomAsync(string? existingName)
    {
        var bridge = App.Bridge;
        if (bridge is null) return;
        var existing = _custom.FirstOrDefault(n => n?["name"]?.GetValue<string>() == existingName);
        var url = new TextBox { Text = existing?["base_url"]?.GetValue<string>() ?? "", PlaceholderText = "https://api.example.com/v1" };
        var apiKey = new PasswordBox { PlaceholderText = existingName is null ? "API key (optional)" : "New API key (leave blank to keep)" };
        var panel = new StackPanel { Spacing = 8, Width = 380 };
        panel.Children.Add(new TextBlock { Text = "API base URL", FontSize = 13, Foreground = Res("HermesTextFaint") });
        panel.Children.Add(url);
        panel.Children.Add(new TextBlock { Text = "API key", FontSize = 13, Foreground = Res("HermesTextFaint") });
        panel.Children.Add(apiKey);
        panel.Children.Add(new TextBlock { Text = "Name, env var, and models are configured automatically.", FontSize = 12, Foreground = Res("HermesTextFaint"), TextWrapping = TextWrapping.Wrap });
        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = existingName is null ? "Add custom provider" : $"Edit {existingName}",
            Content = panel,
            PrimaryButtonText = "Save",
            CloseButtonText = "Cancel",
            DefaultButton = ContentDialogButton.Primary,
            Background = Res("HermesRaised"),
        };
        if (await dialog.ShowAsync() != ContentDialogResult.Primary) return;
        if (string.IsNullOrWhiteSpace(url.Text)) { Status("API base URL is required.", true); return; }
        try
        {
            var body = new JsonObject
            {
                ["base_url"] = url.Text.Trim(),
            };
            if (!string.IsNullOrWhiteSpace(apiKey.Password)) body["api_key"] = apiKey.Password.Trim();
            if (!string.IsNullOrWhiteSpace(existingName))
            {
                body["name"] = existingName;
                body["originalName"] = existingName;
            }
            else
            {
                var uri = new Uri(url.Text.Trim(), UriKind.Absolute);
                if (uri.Scheme is not ("http" or "https") || uri.UserInfo.Length != 0)
                    throw new FormatException("Enter an HTTP or HTTPS URL without credentials.");
                var names = (await bridge.CustomProvidersAsync())["providers"]!.AsArray()
                    .Select(p => p?["name"]?.GetValue<string>()).ToHashSet(StringComparer.OrdinalIgnoreCase);
                var stem = System.Text.RegularExpressions.Regex.Replace(uri.IdnHost.ToLowerInvariant(), "[^a-z0-9-]+", "-").Trim('-');
                if (stem.Length == 0) stem = "custom";
                var name = stem;
                for (int i = 2; names.Contains(name); i++) name = $"{stem}-{i}";
                body["name"] = name;
            }
            await bridge.SaveCustomProviderAsync(body);
            await LoadAllAsync(refresh: true);
        }
        catch (Exception ex) { Status($"Couldn’t save the endpoint — {Errors.Friendly(ex, bridge)}", true); }
    }

    private async Task RemoveCustomAsync(string name)
    {
        var bridge = App.Bridge;
        if (bridge is null) return;
        try
        {
            Status($"Removing {name}…");
            await bridge.SaveCustomProviderAsync(new JsonObject { ["name"] = name, ["remove"] = true });
            await LoadAllAsync(refresh: true);
            Status($"Removed {name}.");
        }
        catch (Exception ex) { Status($"Couldn’t remove the endpoint — {Errors.Friendly(ex, bridge)}", true); }
    }

    private async void OnAddCustom(object sender, RoutedEventArgs e) => await EditCustomAsync(null);

    // ── Fallback chain ──────────────────────────────────────────────────────

    private void RenderFallback()
    {
        FallbackPanel.Children.Clear();
        if (_fallback.Count == 0)
        {
            FallbackPanel.Children.Add(new TextBlock { Text = "No fallback providers.", FontSize = 14, Foreground = Res("HermesTextDim") });
            return;
        }
        for (var i = 0; i < _fallback.Count; i++)
        {
            var index = i;
            var node = _fallback[i];
            var provider = node?["provider"]?.GetValue<string>() ?? "";
            var model = node?["model"]?.GetValue<string>() ?? "";
            var keyEnv = node?["key_env"]?.GetValue<string>();
            var row = new Grid { ColumnSpacing = 10 };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var text = new StackPanel { Spacing = 2 };
            text.Children.Add(new TextBlock { Text = $"{index + 1}. {ModelNames.Pretty(model)}", FontSize = 15, Foreground = Res("HermesText") });
            text.Children.Add(new TextBlock { Text = provider + (keyEnv is null ? "" : $"  ·  {keyEnv}"), FontSize = 12, Foreground = Res("HermesTextFaint") });
            var up = ArrowButton("", index > 0, () => MoveFallback(index, -1));
            var down = ArrowButton("", index < _fallback.Count - 1, () => MoveFallback(index, 1));
            var remove = new Button
            {
                Content = new TextBlock { Text = "Remove", FontSize = 14, Foreground = Res("HermesError") },
                Style = (Style)Application.Current.Resources["QuietButtonStyle"],
                VerticalAlignment = VerticalAlignment.Center,
            };
            remove.Click += (_, _) => { _fallback.RemoveAt(index); RenderFallback(); };
            Grid.SetColumn(text, 1);
            Grid.SetColumn(up, 2);
            Grid.SetColumn(down, 3);
            Grid.SetColumn(remove, 4);
            row.Children.Add(new TextBlock { Text = "", Width = 4 });
            row.Children.Add(text);
            row.Children.Add(up);
            row.Children.Add(down);
            row.Children.Add(remove);
            FallbackPanel.Children.Add(row);
        }
    }

    private Button ArrowButton(string glyph, bool enabled, Action move)
    {
        var button = new Button
        {
            Content = new FontIcon { Glyph = glyph, FontSize = 12, Foreground = Res("HermesTextDim") },
            Style = (Style)Application.Current.Resources["QuietButtonStyle"],
            IsEnabled = enabled,
            VerticalAlignment = VerticalAlignment.Center,
            Padding = new Thickness(6, 2, 6, 2),
        };
        button.Click += (_, _) => move();
        return button;
    }

    private void MoveFallback(int index, int delta)
    {
        var to = index + delta;
        if (to < 0 || to >= _fallback.Count) return;
        var item = _fallback[index];
        _fallback.RemoveAt(index);
        _fallback.Insert(to, item);
        RenderFallback();
    }

    private async void OnAddFallback(object sender, RoutedEventArgs e)
    {
        try
        {
        var providerChoices = _providers.Where(p => p is not null).Select(p => p!).ToList();
        if (providerChoices.Count == 0) { Status("No providers available.", true); return; }
        var providerBox = new ComboBox { MinWidth = 220, ItemsSource = providerChoices.Select(p => p["name"]?.GetValue<string>() ?? p["slug"]?.GetValue<string>() ?? "Provider").ToList() };
        var modelBox = new ComboBox { MinWidth = 260 };
        providerBox.SelectionChanged += (_, _) =>
        {
            modelBox.Items.Clear();
            if (providerBox.SelectedIndex < 0) return;
            var provider = providerChoices[providerBox.SelectedIndex];
            var models = (provider["models"]?.AsArray() ?? []).Select(m => m?.GetValue<string>()).Where(m => !string.IsNullOrEmpty(m)).Cast<string>();
            foreach (var model in models) modelBox.Items.Add(model);
            if (modelBox.Items.Count > 0) modelBox.SelectedIndex = 0;
        };
        providerBox.SelectedIndex = 0;
        var error = new TextBlock { FontSize = 13, Foreground = Res("HermesError"), TextWrapping = TextWrapping.Wrap, Visibility = Visibility.Collapsed };
        var panel = new StackPanel { Spacing = 8, Width = 400 };
        panel.Children.Add(new TextBlock { Text = "Provider", FontSize = 13, Foreground = Res("HermesTextFaint") });
        panel.Children.Add(providerBox);
        panel.Children.Add(new TextBlock { Text = "Model", FontSize = 13, Foreground = Res("HermesTextFaint") });
        panel.Children.Add(modelBox);
        panel.Children.Add(error);
        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = "Add fallback",
            Content = panel,
            PrimaryButtonText = "Add",
            CloseButtonText = "Cancel",
            DefaultButton = ContentDialogButton.Primary,
            Background = Res("HermesRaised"),
        };
        if (await dialog.ShowAsync() != ContentDialogResult.Primary) return;
        var selectedIndex = providerBox.SelectedIndex;
        var model = modelBox.SelectedItem as string;
        if (selectedIndex < 0 || selectedIndex >= providerChoices.Count || string.IsNullOrWhiteSpace(model))
        {
            Status("Choose a provider and a model.", true);
            return;
        }
        var provider = providerChoices[selectedIndex];
        _fallback.Add(new JsonObject
        {
            ["provider"] = provider["slug"]?.GetValue<string>() ?? "",
            ["model"] = model,
        });
        RenderFallback();
        }
        catch (Exception ex) { Status($"Couldn’t add fallback — {ex.Message}", true); }
    }

    private async void OnSaveFallback(object sender, RoutedEventArgs e)
    {
        var bridge = App.Bridge;
        if (bridge is null) return;
        try
        {
            Status("Saving fallback chain…");
            await bridge.SaveFallbackProvidersAsync(_fallback);
            await LoadAllAsync();
            Status("Fallback chain saved.");
        }
        catch (Exception ex) { Status($"Couldn’t save the fallback chain — {Errors.Friendly(ex, bridge)}", true); }
    }
}
