using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Microsoft.Web.WebView2.Core;
using Windows.Foundation;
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

    /// <summary>
    /// Document previews are thumbnails: inline taps are intercepted and open the full-window viewer.
    /// Interactive activity cards leave this off and answer taps where they are.
    /// </summary>
    public bool TapToFullscreen { get; set; }

    private readonly Border _frame;
    private readonly StackPanel _placeholder;
    private readonly TextBlock _placeholderText;
    private CardWeb? _web;
    private StackPanel? _webPanel;
    private TextBlock? _scriptErrorLine;
    private string? _loadedDocument;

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
                _web = CardWeb.Create(
                    resize: measured =>
                    {
                        if (_web is not null) _web.View.Height = Math.Clamp(measured, WebMinHeight, WebMaxHeight);
                    },
                    cardError: () =>
                    {
                        if (_scriptErrorLine is not null) _scriptErrorLine.Visibility = Visibility.Visible;
                    });
                _web.View.Height = Math.Clamp(height, WebMinHeight, WebMaxHeight);
                _scriptErrorLine = new TextBlock
                {
                    Text = "This card ran into a script error, so it may be incomplete.",
                    Foreground = Res("HermesTextFaint"),
                    FontSize = 12,
                    Margin = new Thickness(16, 0, 16, 10),
                    Visibility = Visibility.Collapsed,
                };

                var surface = new Grid();
                surface.Children.Add(_web.View);
                if (TapToFullscreen)
                {
                    var overlay = new Border
                    {
                        Background = new SolidColorBrush(Colors.Transparent),
                        IsHitTestVisible = true,
                    };
                    ToolTipService.SetToolTip(overlay, "Open full preview");
                    overlay.Tapped += (_, e) =>
                    {
                        OpenPreviewFullscreen();
                        e.Handled = true;
                    };
                    surface.Children.Add(overlay);
                }
                _webPanel = new StackPanel { Children = { surface, _scriptErrorLine } };
            }
            // The control is reused across spec states: whatever the frame showed before
            // (placeholder, error text), a ready document always means the web panel.
            if (_webPanel is not null && _frame.Child != _webPanel) _frame.Child = _webPanel;
            if (_scriptErrorLine is not null) _scriptErrorLine.Visibility = Visibility.Collapsed;
            await _web.NavigateAsync(document);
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

    private void OpenPreviewFullscreen()
    {
        if (!TapToFullscreen || _loadedDocument is not { } document || XamlRoot is not { } root) return;
        OpenFullscreen(document, root);
    }

    private static Button OverlayAction(string label)
    {
        return new Button
        {
            Content = label,
            Style = (Style)Application.Current.Resources["QuietButtonStyle"],
            Foreground = Res("HermesLink"),
            FontSize = 13,
            Padding = new Thickness(6, 2, 6, 2),
        };
    }

    /// <summary>
    /// Full-window document viewer, shaped after the image viewer: a popup sized to the window,
    /// a quiet top bar, and Esc or Close to dismiss it. Actions stay left of the caption buttons.
    /// </summary>
    private static void OpenFullscreen(string document, XamlRoot root)
    {
        var popup = new Popup { XamlRoot = root };
        var grid = new Grid { Background = Res("HermesBg") };
        grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        void Close() { popup.IsOpen = false; }

        var bar = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 4,
            Margin = new Thickness(14, 10, 140, 10),
        };
        bar.Children.Add(new TextBlock
        {
            Text = "Preview",
            FontFamily = new FontFamily("Cascadia Mono, Consolas"),
            FontSize = 13,
            Foreground = Res("HermesTextDim"),
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(0, 0, 14, 0),
        });
        var close = OverlayAction("Close");
        bar.Children.Add(close);
        grid.Children.Add(bar);

        var webContainer = new Grid();
        Grid.SetRow(webContainer, 1);
        grid.Children.Add(webContainer);

        CardWeb? web = null;
        TypedEventHandler<XamlRoot, XamlRootChangedEventArgs> sizeChanged = (_, _) =>
        {
            grid.Width = root.Size.Width;
            grid.Height = root.Size.Height;
        };
        root.Changed += sizeChanged;
        popup.Closed += (_, _) =>
        {
            root.Changed -= sizeChanged;
            web?.Close();
            web = null;
        };
        close.Click += (_, _) => Close();
        grid.KeyDown += (_, e) => { if (e.Key == VirtualKey.Escape) { Close(); e.Handled = true; } };
        var esc = new KeyboardAccelerator { Key = VirtualKey.Escape };
        esc.Invoked += (_, a) => { Close(); a.Handled = true; };
        grid.KeyboardAccelerators.Add(esc);

        // Size the overlay to the window whenever the host size is known.
        grid.Width = root.Size.Width;
        grid.Height = root.Size.Height;

        popup.Child = grid;
        popup.IsOpen = true;
        // Keyboard focus must land inside the popup or Esc goes to the composer.
        close.Focus(FocusState.Programmatic);

        _ = LoadAsync();
        async Task LoadAsync()
        {
            try
            {
                var created = CardWeb.Create(escape: Close);
                web = created;
                webContainer.Children.Add(created.View);
                await created.NavigateAsync(document);
            }
            catch (Exception ex)
            {
                if (!popup.IsOpen) return;
                webContainer.Children.Add(new TextBlock
                {
                    Text = $"Couldn’t show this preview — {ex.Message}",
                    Foreground = Res("HermesError"),
                    FontSize = 13,
                    TextWrapping = TextWrapping.Wrap,
                    Margin = new Thickness(16, 12, 16, 12),
                });
            }
        }
    }

    /// <summary>
    /// One locked-down WebView2 instance. Navigation is allowed only for the document load itself;
    /// links and window.open are sent to the browser, and the small host-message contract is handled here.
    /// </summary>
    private sealed class CardWeb
    {
        private const string EscapeScript = """
            window.addEventListener('keydown', function(e) {
              if (e.key === 'Escape' && window.chrome && window.chrome.webview)
                window.chrome.webview.postMessage(JSON.stringify({type:'escape'}))
            }, true)
            """;

        private readonly Action<double>? _resize;
        private readonly Action? _cardError;
        private readonly Action? _escape;
        private readonly Task _ready;
        private bool _navigated;

        private CardWeb(Action<double>? resize, Action? cardError, Action? escape)
        {
            _resize = resize;
            _cardError = cardError;
            _escape = escape;
            View = new WebView2 { DefaultBackgroundColor = Colors.Transparent };
            _ready = InitializeAsync();
        }

        public WebView2 View { get; }

        public static CardWeb Create(Action<double>? resize = null, Action? cardError = null, Action? escape = null) =>
            new(resize, cardError, escape);

        private async Task InitializeAsync()
        {
            await View.EnsureCoreWebView2Async();

            var settings = View.CoreWebView2.Settings;
            settings.AreDevToolsEnabled = false;
            settings.AreDefaultContextMenusEnabled = false;
            settings.AreHostObjectsAllowed = false;
            settings.IsStatusBarEnabled = false;
            settings.IsZoomControlEnabled = false;
            settings.IsWebMessageEnabled = true;

            // The card may load once. Any later navigation (a link, location.href) is refused.
            View.CoreWebView2.NavigationStarting += (_, e) => { if (_navigated) e.Cancel = true; };
            View.CoreWebView2.NavigationCompleted += (_, _) => _navigated = true;
            View.CoreWebView2.NewWindowRequested += (_, e) =>
            {
                e.Handled = true;
                OpenHttps(e.Uri);
            };
            View.CoreWebView2.WebMessageReceived += (_, e) => OnMessage(e.TryGetWebMessageAsString());
            if (_escape is not null) await View.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(EscapeScript);
        }

        public async Task NavigateAsync(string document)
        {
            await _ready;
            _navigated = false;
            View.NavigateToString(document);
        }

        public void Close() => View.Close();

        private void OnMessage(string raw)
        {
            JsonNode? message;
            try { message = JsonNode.Parse(raw); } catch (JsonException) { return; }
            switch (message?["type"]?.GetValue<string>())
            {
                case "resize" when message["height"] is JsonValue h && h.TryGetValue<double>(out var height):
                    _resize?.Invoke(height);
                    break;
                case "openLink":
                    OpenHttps(message["url"]?.GetValue<string>());
                    break;
                case "sendPrompt" when message["text"]?.GetValue<string>() is { } text && text.Trim().Length > 0:
                    PromptRequested?.Invoke(text.Trim()[..Math.Min(text.Trim().Length, 2000)]);
                    break;
                case "cardError":
                    _cardError?.Invoke();
                    break;
                case "escape":
                    _escape?.Invoke();
                    break;
            }
        }
    }

    private static void OpenHttps(string? url)
    {
        if (Uri.TryCreate(url, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps) _ = Launcher.LaunchUriAsync(uri);
    }
}
