using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.Web.WebView2.Core;
using Windows.System;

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

    private const string ImportMap = """
        {"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js","echarts":"https://cdn.jsdelivr.net/npm/echarts@5.5.1/dist/echarts.esm.min.js","chart.js":"https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js"}}
        """;

    private const string DocumentTemplate = """
        <!doctype html>
        <html><head>
        <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <script type="importmap">__IMPORTMAP__</script>
        <style>
          html,body{margin:0;padding:0;background:transparent;color:#D6D3C8;font-family:ui-sans-serif,system-ui,"Segoe UI Variable Text","Segoe UI",sans-serif}
          *{box-sizing:border-box}
          __CSS__
        </style>
        </head><body>
        __HTML__
        <script>
        function post(m){ if (window.chrome && window.chrome.webview) window.chrome.webview.postMessage(JSON.stringify(m)) }
        function sendPrompt(text){ post({type:'sendPrompt',text:text}) }
        function openLink(url){ if(!/^https:\/\//.test(url)) return; post({type:'openLink',url:url}) }
        function reportHeight(){ post({type:'resize',height:document.body.scrollHeight}) }
        window.addEventListener('load', function(){ setTimeout(reportHeight, 60); setTimeout(reportHeight, 400) })
        new ResizeObserver(reportHeight).observe(document.body)
        __FUNCTIONS__
        __EXPRESSIONS__
        </script>
        </body></html>
        """;

    private static Brush Res(string key) => (Brush)Application.Current.Resources[key];

    /// <summary>Height clamp for the measured web view; previews use a tighter range.</summary>
    public double WebMinHeight { get; set; } = 60;
    public double WebMaxHeight { get; set; } = 1600;

    private readonly Border _frame;
    private readonly StackPanel _placeholder;
    private readonly TextBlock _placeholderText;
    private WebView2? _web;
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
            _loadedDocument = null;
        };
    }

    private static bool HasText(JsonNode? node) => node is JsonValue v && v.TryGetValue<string>(out var s) && s.Length > 0;

    private void Render()
    {
        var spec = Spec;
        if (spec is null) return;
        var ready = spec["status"]?.GetValue<string>() == "ready" && (HasText(spec["html"]) || HasText(spec["css"]));
        if (!ready)
        {
            _placeholderText.Text = (spec["placeholderMessages"] as JsonArray)?.FirstOrDefault()?.GetValue<string>() ?? "Building card…";
            return;
        }
        var document = BuildDocument(spec);
        if (document == _loadedDocument) return;
        _loadedDocument = document;
        _ = LoadAsync(spec, document);
    }

    private static string BuildDocument(JsonObject spec)
    {
        static string Entries(JsonNode? node, Func<string, string, string> line) =>
            node is JsonObject obj ? string.Join('\n', obj.Select(kv => line(JsonValue.Create(kv.Key)!.ToJsonString(), kv.Value?.GetValue<string>() ?? "undefined"))) : "";

        return DocumentTemplate
            .Replace("__IMPORTMAP__", ImportMap)
            .Replace("__CSS__", spec["css"]?.GetValue<string>() ?? "")
            .Replace("__HTML__", spec["html"]?.GetValue<string>() ?? "")
            .Replace("__FUNCTIONS__", Entries(spec["jsFunctions"], (name, body) => $"window[{name}] = {body};"))
            .Replace("__EXPRESSIONS__", Entries(spec["jsExpressions"], (name, body) => $"try {{ window[{name}] = ({body}); }} catch (e) {{ console.error(e) }}"));
    }

    private async Task LoadAsync(JsonObject spec, string document)
    {
        try
        {
            if (_web is null)
            {
                var height = spec["initialHeight"] is JsonValue h && h.TryGetValue<double>(out var initial) ? initial : 240;
                _web = new WebView2 { Height = Math.Clamp(height, WebMinHeight, WebMaxHeight), DefaultBackgroundColor = Colors.Transparent };
                _frame.Child = _web;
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
        }
    }

    private static void OpenHttps(string? url)
    {
        if (Uri.TryCreate(url, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps) _ = Launcher.LaunchUriAsync(uri);
    }
}
