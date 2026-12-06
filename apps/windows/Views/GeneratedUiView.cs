using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.Web.WebView2.Core;
using Windows.System;

using Hermes.Services;

namespace Hermes.Views;

/// <summary>
/// An interactive card the agent generated (html, css and small functions), run in an isolated WebView2.
/// Same contract as the web and phone app: the page can ask the host to send a prompt, open an https link,
/// or report its height. Nothing else leaves the page, and it cannot navigate away.
/// </summary>
public sealed class GeneratedUiView : UserControl
{
    /// <summary>Raised when a card asks to send a prompt into the chat.</summary>
    public static event Action<string>? PromptRequested;

    public static readonly DependencyProperty SpecProperty = DependencyProperty.Register(
        nameof(Spec), typeof(JsonObject), typeof(GeneratedUiView), new PropertyMetadata(null, (d, _) => ((GeneratedUiView)d).Render()));

    public JsonObject? Spec
    {
        get => (JsonObject?)GetValue(SpecProperty);
        set => SetValue(SpecProperty, value);
    }

    private static Brush Res(string key) => (Brush)Application.Current.Resources[key];

    /// <summary>Height clamp for the measured web view; previews use a tighter range.</summary>
    public double WebMinHeight { get; set; } = 60;
    public double WebMaxHeight { get; set; } = 1600;

    private readonly Border _frame;
    private readonly StackPanel _placeholder;
    private readonly TextBlock _placeholderText;
    private WebView2? _web;
    private StackPanel? _webPanel;
    private TextBlock? _scriptErrorLine;
    private string? _loadedDocument;
    private bool _navigated;

    public GeneratedUiView()
    {
        _placeholderText = new TextBlock
        {
            FontSize = 12,
            FontFamily = new FontFamily("Cascadia Mono, Consolas"),
            Foreground = Res("HermesTextDim"),
            Text = "Building card…",
            VerticalAlignment = VerticalAlignment.Center,
        };
        _placeholder = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 10,
            Margin = new Thickness(16, 14, 16, 14),
            Children = { new BlocksSpinner { Size = 14 }, _placeholderText },
        };
        _frame = new Border
        {
            CornerRadius = new CornerRadius(12),
            BorderThickness = new Thickness(1),
            BorderBrush = Res("HermesBorder"),
            Background = Res("HermesBg"),
            Child = _placeholder,
        };
        Content = _frame;
        Unloaded += (_, _) =>
        {
            _web?.Close();
            _web = null;
            _webPanel = null;
            _scriptErrorLine = null;
            _loadedDocument = null;
        };
    }

    private static bool HasText(JsonNode? node) => node is JsonValue v && v.TryGetValue<string>(out var s) && s.Length > 0;

    private void Render()
    {
        var spec = Spec;
        if (spec is null) return;
        if (spec["status"]?.GetValue<string>() == "error")
        {
            _frame.Child = new TextBlock
            {
                Text = spec["error"]?.GetValue<string>() ?? "The interactive answer could not be rendered.",
                Foreground = Res("HermesError"),
                FontSize = 13,
                TextWrapping = TextWrapping.Wrap,
                Margin = new Thickness(16, 12, 16, 12),
            };
            return;
        }
        var ready = spec["status"]?.GetValue<string>() == "ready" && (HasText(spec["html"]) || HasText(spec["css"]));
        if (!ready)
        {
            if (_frame.Child != _placeholder) _frame.Child = _placeholder;
            _placeholderText.Text = (spec["placeholderMessages"] as JsonArray)?.FirstOrDefault()?.GetValue<string>() ?? "Building card…";
            return;
        }
        var document = CardDocument.Build(spec);
        if (document == _loadedDocument) return;
        _loadedDocument = document;
        _ = LoadAsync(spec, document);
    }

    private async Task LoadAsync(JsonObject spec, string document)
    {
        try
        {
            if (_web is null)
            {
                var height = spec["initialHeight"] is JsonValue h && h.TryGetValue<double>(out var initial) ? initial : 240;
                _web = new WebView2 { Height = Math.Clamp(height, WebMinHeight, WebMaxHeight), DefaultBackgroundColor = Colors.Transparent };
                _scriptErrorLine = new TextBlock
                {
                    Text = "This card ran into a script error, so it may be incomplete.",
                    Foreground = Res("HermesTextFaint"),
                    FontSize = 12,
                    Margin = new Thickness(16, 0, 16, 10),
                    Visibility = Visibility.Collapsed,
                };
                _webPanel = new StackPanel { Children = { _web, _scriptErrorLine } };
                await _web.EnsureCoreWebView2Async();

                var settings = _web.CoreWebView2.Settings;
                settings.AreDevToolsEnabled = false;
                settings.AreDefaultContextMenusEnabled = false;
                settings.AreHostObjectsAllowed = false;
                settings.IsStatusBarEnabled = false;
                settings.IsZoomControlEnabled = false;
                settings.IsWebMessageEnabled = true;

                // The card may load once. Any later navigation (a link, location.href) is refused.
                _web.CoreWebView2.NavigationStarting += (_, e) => { if (_navigated) e.Cancel = true; };
                _web.CoreWebView2.NavigationCompleted += (_, _) => _navigated = true;
                _web.CoreWebView2.NewWindowRequested += (_, e) =>
                {
                    e.Handled = true;
                    OpenHttps(e.Uri);
                };
                _web.CoreWebView2.WebMessageReceived += (_, e) => OnMessage(e.TryGetWebMessageAsString());
            }
            // The control is reused across spec states: whatever the frame showed before
            // (placeholder, error text), a ready document always means the web panel.
            if (_webPanel is not null && _frame.Child != _webPanel) _frame.Child = _webPanel;
            if (_scriptErrorLine is not null) _scriptErrorLine.Visibility = Visibility.Collapsed;
            _navigated = false;
            _web.NavigateToString(document);
        }
        catch (Exception ex)
        {
            _frame.Child = new TextBlock
            {
                Text = $"Couldn’t show this card — {ex.Message}",
                Foreground = Res("HermesError"),
                FontSize = 13,
                TextWrapping = TextWrapping.Wrap,
                Margin = new Thickness(16, 12, 16, 12),
            };
        }
    }

    private void OnMessage(string raw)
    {
        JsonNode? message;
        try { message = JsonNode.Parse(raw); } catch (JsonException) { return; }
        switch (message?["type"]?.GetValue<string>())
        {
            case "resize" when message["height"] is JsonValue h && h.TryGetValue<double>(out var height) && _web is not null:
                _web.Height = Math.Clamp(height, WebMinHeight, WebMaxHeight);
                break;
            case "openLink":
                OpenHttps(message["url"]?.GetValue<string>());
                break;
            case "sendPrompt" when message["text"]?.GetValue<string>() is { } text && text.Trim().Length > 0:
                PromptRequested?.Invoke(text.Trim()[..Math.Min(text.Trim().Length, 2000)]);
                break;
            case "cardError":
                if (_scriptErrorLine is not null) _scriptErrorLine.Visibility = Visibility.Visible;
                break;
        }
    }

    private static void OpenHttps(string? url)
    {
        if (Uri.TryCreate(url, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps) _ = Launcher.LaunchUriAsync(uri);
    }
}
