using System.Net;
using System.Net.Http.Headers;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Text;
using System.Text.Json.Nodes;
using Hermes.Services;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using Microsoft.UI.Xaml.Shapes;
using Windows.Storage.Streams;
using Windows.System;
using Windows.UI;

namespace Hermes.Views;

/// <summary>
/// Quiet editorial inline live browser viewport card + expandable full-screen
/// interactive takeover modal using the Interfrange warm charcoal & sky palette.
/// </summary>
public sealed class BrowserLiveView : UserControl
{
    // Exact Interfrange palette tokens
    private static readonly Color ColCanvas = Color.FromArgb(255, 0x12, 0x11, 0x10);
    private static readonly Color ColCharcoal = Color.FromArgb(255, 0x1A, 0x19, 0x18);
    private static readonly Color ColRaised = Color.FromArgb(255, 0x23, 0x22, 0x20);
    private static readonly Color ColBorder = Color.FromArgb(255, 0x30, 0x2E, 0x2B);
    private static readonly Color ColBorderStrong = Color.FromArgb(255, 0x41, 0x3F, 0x3A);
    private static readonly Color ColTextBright = Color.FromArgb(255, 0xEF, 0xEB, 0xDF);
    private static readonly Color ColTextDim = Color.FromArgb(255, 0x9A, 0x97, 0x8D);
    private static readonly Color ColTextFaint = Color.FromArgb(255, 0x6E, 0x6C, 0x65);
    private static readonly Color ColSky = Color.FromArgb(255, 0x8D, 0xB8, 0xE8);
    private static readonly Color ColError = Color.FromArgb(255, 0xE0, 0x7B, 0x6A);
    private static readonly Color ColSage = Color.FromArgb(255, 0xB5, 0xC9, 0x9A);

    public static readonly DependencyProperty PayloadProperty = DependencyProperty.Register(
        nameof(Payload), typeof(JsonObject), typeof(BrowserLiveView),
        new PropertyMetadata(null, (d, _) => ((BrowserLiveView)d).ApplyPayload()));

    public JsonObject? Payload
    {
        get => (JsonObject?)GetValue(PayloadProperty);
        set => SetValue(PayloadProperty, value);
    }

    private readonly Image _previewImage;
    private readonly TextBlock _placeholderText;
    private readonly BlocksSpinner _liveSpinner;
    private readonly TextBlock _doneIcon;
    private readonly TextBlock _statusLabel;
    private readonly TextBlock _urlLine;
    private readonly Border _cardBorder;

    private CancellationTokenSource? _pollCts;
    private string _sessionId = "latest";
    private string _frameUrl = "";
    private string _statusUrl = "";
    private string _inputUrl = "";
    private string _snapshotUrl = "";
    private string _currentUrl = "";
    private string _currentTitle = "";
    private string _currentLabel = "Browser";
    private bool _isActive;
    private bool _success = true;
    private string? _lastEtag;

    private static HttpClient? _http;
    private static string? _httpBase;

    public BrowserLiveView()
    {
        _previewImage = new Image
        {
            Stretch = Stretch.UniformToFill,
            HorizontalAlignment = HorizontalAlignment.Stretch,
            VerticalAlignment = VerticalAlignment.Stretch,
        };

        _placeholderText = new TextBlock
        {
            Text = "Loading browser view…",
            FontFamily = new FontFamily("Cascadia Mono, Consolas"),
            FontSize = 12,
            Foreground = new SolidColorBrush(ColTextFaint),
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        };

        var viewport = new Grid
        {
            Height = 310,
            Background = new SolidColorBrush(ColCanvas),
        };
        viewport.Children.Add(_placeholderText);
        viewport.Children.Add(_previewImage);
        viewport.Tapped += (_, e) =>
        {
            _ = OpenTakeoverModalAsync();
            e.Handled = true;
        };

        _liveSpinner = new BlocksSpinner { Size = 12, Visibility = Visibility.Collapsed };
        _doneIcon = new TextBlock
        {
            Text = "✓",
            FontFamily = new FontFamily("Cascadia Mono, Consolas"),
            FontSize = 12,
            Foreground = new SolidColorBrush(ColSage),
            VerticalAlignment = VerticalAlignment.Center,
            Visibility = Visibility.Collapsed,
        };
        _statusLabel = new TextBlock
        {
            Text = "Browser",
            FontSize = 13,
            Foreground = new SolidColorBrush(ColTextBright),
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxLines = 1,
            VerticalAlignment = VerticalAlignment.Center,
        };
        _urlLine = new TextBlock
        {
            Text = "",
            FontFamily = new FontFamily("Cascadia Mono, Consolas"),
            FontSize = 11,
            Foreground = new SolidColorBrush(ColTextFaint),
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxLines = 1,
            Visibility = Visibility.Collapsed,
        };

        var labelCol = new StackPanel { Spacing = 1, VerticalAlignment = VerticalAlignment.Center };
        labelCol.Children.Add(_statusLabel);
        labelCol.Children.Add(_urlLine);

        var expandBtn = new Button
        {
            Content = "Control",
            Style = (Style)Application.Current.Resources["QuietButtonStyle"],
            Foreground = new SolidColorBrush(ColSky),
            FontFamily = new FontFamily("Cascadia Mono, Consolas"),
            FontSize = 12,
            Padding = new Thickness(8, 4, 8, 4),
            VerticalAlignment = VerticalAlignment.Center,
        };
        ToolTipService.SetToolTip(expandBtn, "Open full browser view and take control");
        expandBtn.Click += (_, _) => _ = OpenTakeoverModalAsync();

        var footerGrid = new Grid { ColumnSpacing = 10 };
        footerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        footerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        footerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var iconHost = new Grid { VerticalAlignment = VerticalAlignment.Center };
        iconHost.Children.Add(_liveSpinner);
        iconHost.Children.Add(_doneIcon);
        footerGrid.Children.Add(iconHost);
        Grid.SetColumn(labelCol, 1);
        footerGrid.Children.Add(labelCol);
        Grid.SetColumn(expandBtn, 2);
        footerGrid.Children.Add(expandBtn);

        var footerBar = new Border
        {
            Background = new SolidColorBrush(ColCharcoal),
            BorderBrush = new SolidColorBrush(ColBorder),
            BorderThickness = new Thickness(0, 1, 0, 0),
            Padding = new Thickness(12, 9, 10, 9),
            Child = footerGrid,
        };

        var stack = new StackPanel { Spacing = 0 };
        stack.Children.Add(viewport);
        stack.Children.Add(footerBar);

        _cardBorder = new Border
        {
            CornerRadius = new CornerRadius(10),
            BorderBrush = new SolidColorBrush(ColBorder),
            BorderThickness = new Thickness(1),
            Background = new SolidColorBrush(ColCharcoal),
            MaxWidth = 580,
            HorizontalAlignment = HorizontalAlignment.Left,
            Margin = new Thickness(0, 4, 0, 4),
            Child = stack,
        };

        Content = _cardBorder;
        Unloaded += (_, _) => StopPolling();
        Loaded += (_, _) =>
        {
            if (_isActive) StartPolling();
        };
    }

    private static (HttpClient? Http, string? BaseUrl) Client()
    {
        var pairing = App.Bridge?.Pairing;
        if (pairing is null) return (null, null);
        var url = BridgeHost.Loopback(pairing.BaseUrl).TrimEnd('/');
        if (_http is null || _httpBase != url)
        {
            _http = new HttpClient { Timeout = TimeSpan.FromSeconds(25) };
            _http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", pairing.Token);
            _httpBase = url;
        }
        return (_http, _httpBase);
    }

    private void ApplyPayload()
    {
        var p = Payload;
        if (p is null) return;
        _sessionId = p["sessionId"]?.GetValue<string>() ?? "latest";
        _isActive = p["active"]?.GetValue<bool>() == true;
        _success = p["success"]?.GetValue<bool>() != false;
        _frameUrl = p["frameUrl"]?.GetValue<string>() ?? $"/api/browser/live/{Uri.EscapeDataString(_sessionId)}/frame";
        _statusUrl = p["statusUrl"]?.GetValue<string>() ?? $"/api/browser/live/{Uri.EscapeDataString(_sessionId)}/status";
        _inputUrl = p["inputUrl"]?.GetValue<string>() ?? $"/api/browser/live/{Uri.EscapeDataString(_sessionId)}/input";
        _snapshotUrl = p["snapshotUrl"]?.GetValue<string>() ?? "";
        _currentTitle = p["title"]?.GetValue<string>() ?? _currentTitle;
        _currentUrl = p["url"]?.GetValue<string>() ?? _currentUrl;
        _currentLabel = p["label"]?.GetValue<string>() ?? _currentLabel;

        UpdateStatusChrome();
        StopPolling();

        if (_isActive)
        {
            _placeholderText.Text = "Loading browser view…";
            StartPolling();
        }
        else
        {
            _placeholderText.Text = _success ? "No preview captured" : "Browser step did not complete";
            _ = LoadSettledFrameAsync();
        }
    }

    private void UpdateStatusChrome()
    {
        _liveSpinner.Visibility = _isActive ? Visibility.Visible : Visibility.Collapsed;
        _doneIcon.Visibility = _isActive ? Visibility.Collapsed : Visibility.Visible;
        if (!_isActive)
        {
            _doneIcon.Text = _success ? "✓" : "!";
            _doneIcon.Foreground = new SolidColorBrush(_success ? ColSage : ColError);
        }

        var headline = !string.IsNullOrWhiteSpace(_currentTitle) && !_isActive
            ? _currentTitle
            : (!string.IsNullOrWhiteSpace(_currentLabel) ? _currentLabel : (!string.IsNullOrWhiteSpace(_currentTitle) ? _currentTitle : "Browser"));
        _statusLabel.Text = headline;

        if (!string.IsNullOrWhiteSpace(_currentUrl))
        {
            _urlLine.Text = ShortHost(_currentUrl);
            _urlLine.Visibility = Visibility.Visible;
        }
        else
        {
            _urlLine.Visibility = Visibility.Collapsed;
        }
    }

    private static string ShortHost(string url)
    {
        if (Uri.TryCreate(url, UriKind.Absolute, out var u))
        {
            var path = u.AbsolutePath.TrimEnd('/');
            return string.IsNullOrEmpty(path) ? u.Host : $"{u.Host}{path}";
        }
        return url;
    }

    private void StartPolling()
    {
        StopPolling();
        _pollCts = new CancellationTokenSource();
        var ct = _pollCts.Token;
        _ = PollLoopAsync(ct);
    }

    private void StopPolling()
    {
        try { _pollCts?.Cancel(); } catch { }
        _pollCts = null;
    }

    private async Task PollLoopAsync(CancellationToken ct)
    {
        var tick = 0;
        while (!ct.IsCancellationRequested && _isActive)
        {
            try
            {
                await FetchAndApplyFrameAsync(_frameUrl, forceRefresh: false, ct);
                if (tick % 2 == 0) await FetchStatusAsync(ct);
                tick++;
            }
            catch (OperationCanceledException) { return; }
            catch { }
            try { await Task.Delay(650, ct); } catch (OperationCanceledException) { return; }
        }
    }

    private async Task LoadSettledFrameAsync()
    {
        var path = !string.IsNullOrEmpty(_snapshotUrl) ? _snapshotUrl : _frameUrl;
        try
        {
            var ok = await FetchAndApplyFrameAsync(path, forceRefresh: false, CancellationToken.None);
            if (!ok && path != _frameUrl)
                await FetchAndApplyFrameAsync(_frameUrl, forceRefresh: false, CancellationToken.None);
        }
        catch { }
    }

    private async Task FetchStatusAsync(CancellationToken ct)
    {
        var (http, baseUrl) = Client();
        if (http is null || baseUrl is null) return;
        using var resp = await http.GetAsync($"{baseUrl}{_statusUrl}", ct);
        if (!resp.IsSuccessStatusCode) return;
        var text = await resp.Content.ReadAsStringAsync(ct);
        if (JsonNode.Parse(text) is not JsonObject obj) return;
        var url = obj["url"]?.GetValue<string>();
        var title = obj["title"]?.GetValue<string>();
        var label = obj["label"]?.GetValue<string>();
        DispatcherQueue.TryEnqueue(() =>
        {
            if (!string.IsNullOrWhiteSpace(url)) _currentUrl = url;
            if (!string.IsNullOrWhiteSpace(title)) _currentTitle = title;
            if (!string.IsNullOrWhiteSpace(label)) _currentLabel = label;
            UpdateStatusChrome();
        });
    }

    private async Task<bool> FetchAndApplyFrameAsync(string relativePath, bool forceRefresh, CancellationToken ct)
    {
        var (http, baseUrl) = Client();
        if (http is null || baseUrl is null || string.IsNullOrEmpty(relativePath)) return false;
        var url = $"{baseUrl}{relativePath}" + (forceRefresh && !relativePath.Contains("refresh=")
            ? (relativePath.Contains('?') ? "&refresh=1" : "?refresh=1") : "");
        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        if (!forceRefresh && !string.IsNullOrEmpty(_lastEtag) && relativePath == _frameUrl)
            req.Headers.TryAddWithoutValidation("If-None-Match", _lastEtag);

        using var resp = await http.SendAsync(req, ct);
        if (resp.StatusCode == HttpStatusCode.NotModified) return true;
        if (!resp.IsSuccessStatusCode || resp.StatusCode == HttpStatusCode.NoContent) return false;
        if (resp.Headers.ETag is { } etag) _lastEtag = etag.Tag;
        var bytes = await resp.Content.ReadAsByteArrayAsync(ct);
        if (bytes.Length == 0) return false;

        var tcs = new TaskCompletionSource<bool>();
        DispatcherQueue.TryEnqueue(async () =>
        {
            try
            {
                var bmp = await DecodeBitmapAsync(bytes);
                if (bmp is not null)
                {
                    _previewImage.Source = bmp;
                    _placeholderText.Visibility = Visibility.Collapsed;
                }
                tcs.TrySetResult(bmp is not null);
            }
            catch { tcs.TrySetResult(false); }
        });
        return await tcs.Task;
    }

    private static async Task<BitmapImage?> DecodeBitmapAsync(byte[] bytes)
    {
        try
        {
            var bmp = new BitmapImage();
            using var stream = new InMemoryRandomAccessStream();
            await stream.WriteAsync(bytes.AsBuffer());
            stream.Seek(0);
            await bmp.SetSourceAsync(stream);
            return bmp;
        }
        catch { return null; }
    }

    // ── Full-screen interactive browser takeover modal ────────────────────────

    private async Task OpenTakeoverModalAsync()
    {
        if (XamlRoot is null) return;
        var cts = new CancellationTokenSource();
        var (http, baseUrl) = Client();
        if (http is null || baseUrl is null) return;

        var modalImage = new Image
        {
            Stretch = Stretch.Uniform,
            HorizontalAlignment = HorizontalAlignment.Stretch,
            VerticalAlignment = VerticalAlignment.Stretch,
            Source = _previewImage.Source,
        };
        var tapMarker = new Ellipse
        {
            Width = 18,
            Height = 18,
            Stroke = new SolidColorBrush(ColSky),
            StrokeThickness = 2,
            Fill = new SolidColorBrush(Color.FromArgb(48, 0x8D, 0xB8, 0xE8)),
            Visibility = Visibility.Collapsed,
            IsHitTestVisible = false,
            HorizontalAlignment = HorizontalAlignment.Left,
            VerticalAlignment = VerticalAlignment.Top,
        };

        var stateText = new TextBlock
        {
            Text = _isActive ? "live" : "ready",
            FontFamily = new FontFamily("Cascadia Mono, Consolas"),
            FontSize = 11,
            Foreground = new SolidColorBrush(ColTextDim),
            VerticalAlignment = VerticalAlignment.Center,
        };

        var urlBox = new TextBox
        {
            Text = _currentUrl,
            PlaceholderText = "https://…",
            FontFamily = new FontFamily("Cascadia Mono, Consolas"),
            FontSize = 12,
            Foreground = new SolidColorBrush(ColTextBright),
            Background = new SolidColorBrush(ColRaised),
            BorderBrush = new SolidColorBrush(ColBorder),
            VerticalAlignment = VerticalAlignment.Center,
        };

        var feedbackLine = new TextBlock
        {
            Text = "Click the page to interact, scroll with the wheel, or type below.",
            FontFamily = new FontFamily("Cascadia Mono, Consolas"),
            FontSize = 11,
            Foreground = new SolidColorBrush(ColTextFaint),
            TextTrimming = TextTrimming.CharacterEllipsis,
        };

        async Task RefreshModalFrameAsync(bool force)
        {
            try
            {
                var framePath = $"{_frameUrl}" + (force ? "?refresh=1" : "");
                using var resp = await http.GetAsync($"{baseUrl}{framePath}", cts.Token);
                if (resp.IsSuccessStatusCode && resp.StatusCode != HttpStatusCode.NoContent)
                {
                    var bytes = await resp.Content.ReadAsByteArrayAsync(cts.Token);
                    if (bytes.Length > 0)
                    {
                        DispatcherQueue.TryEnqueue(async () =>
                        {
                            var bmp = await DecodeBitmapAsync(bytes);
                            if (bmp is not null)
                            {
                                modalImage.Source = bmp;
                                _previewImage.Source = bmp;
                                _placeholderText.Visibility = Visibility.Collapsed;
                            }
                        });
                    }
                }
                using var stResp = await http.GetAsync($"{baseUrl}{_statusUrl}", cts.Token);
                if (stResp.IsSuccessStatusCode)
                {
                    var json = JsonNode.Parse(await stResp.Content.ReadAsStringAsync(cts.Token)) as JsonObject;
                    var u = json?["url"]?.GetValue<string>();
                    var open = json?["browserOpen"]?.GetValue<bool>() == true;
                    var act = json?["active"]?.GetValue<bool>() == true;
                    DispatcherQueue.TryEnqueue(() =>
                    {
                        if (!string.IsNullOrWhiteSpace(u) && urlBox.FocusState == FocusState.Unfocused)
                        {
                            urlBox.Text = u;
                            _currentUrl = u;
                        }
                        stateText.Text = act ? "live" : (open ? "interactive" : "snapshot");
                        stateText.Foreground = new SolidColorBrush(act ? ColSage : (open ? ColTextDim : ColTextFaint));
                    });
                }
            }
            catch { }
        }

        async Task SendInputAsync(JsonObject body, string hint)
        {
            try
            {
                DispatcherQueue.TryEnqueue(() => feedbackLine.Text = hint);
                using var content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
                using var resp = await http.PostAsync($"{baseUrl}{_inputUrl}", content, cts.Token);
                if (!resp.IsSuccessStatusCode)
                {
                    DispatcherQueue.TryEnqueue(() =>
                    {
                        feedbackLine.Text = "Browser session is closed (read-only snapshot).";
                        feedbackLine.Foreground = new SolidColorBrush(ColError);
                    });
                    return;
                }
                DispatcherQueue.TryEnqueue(() => feedbackLine.Foreground = new SolidColorBrush(ColTextFaint));
                await RefreshModalFrameAsync(force: false);
            }
            catch (Exception ex)
            {
                DispatcherQueue.TryEnqueue(() =>
                {
                    feedbackLine.Text = ex.Message;
                    feedbackLine.Foreground = new SolidColorBrush(ColError);
                });
            }
        }

        Button KeyBtn(string text, Action onClick, string tip)
        {
            var b = new Button
            {
                Content = text,
                Padding = new Thickness(10, 5, 10, 5),
                FontFamily = new FontFamily("Cascadia Mono, Consolas"),
                FontSize = 12,
                Foreground = new SolidColorBrush(ColSky),
                Style = (Style)Application.Current.Resources["QuietButtonStyle"],
            };
            ToolTipService.SetToolTip(b, tip);
            b.Click += (_, _) => onClick();
            return b;
        }

        urlBox.KeyDown += (_, e) =>
        {
            if (e.Key == VirtualKey.Enter && !string.IsNullOrWhiteSpace(urlBox.Text))
            {
                e.Handled = true;
                _ = SendInputAsync(new JsonObject { ["type"] = "navigate", ["url"] = urlBox.Text.Trim() }, $"Navigating to {urlBox.Text.Trim()}…");
            }
        };

        var navBar = new Grid { ColumnSpacing = 6 };
        navBar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        navBar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        navBar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        navBar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var backBtn = KeyBtn("←", () => _ = SendInputAsync(new JsonObject { ["type"] = "back" }, "Back"), "Back");
        var reloadBtn = KeyBtn("↻", () => _ = SendInputAsync(new JsonObject { ["type"] = "reload" }, "Reloading…"), "Reload");
        navBar.Children.Add(backBtn);
        Grid.SetColumn(reloadBtn, 1); navBar.Children.Add(reloadBtn);
        Grid.SetColumn(urlBox, 2); navBar.Children.Add(urlBox);
        Grid.SetColumn(stateText, 3); navBar.Children.Add(stateText);

        var stage = new Grid
        {
            Background = new SolidColorBrush(ColCanvas),
            CornerRadius = new CornerRadius(8),
            BorderBrush = new SolidColorBrush(ColBorder),
            BorderThickness = new Thickness(1),
            Height = 520,
            MinWidth = 760,
        };
        stage.Children.Add(modalImage);
        stage.Children.Add(tapMarker);

        bool TryComputeNormalized(Windows.Foundation.Point pt, out double nx, out double ny)
        {
            nx = 0.5; ny = 0.5;
            var sw = stage.ActualWidth;
            var sh = stage.ActualHeight;
            if (sw <= 0 || sh <= 0) return false;
            double bw = 1280, bh = 800;
            if (modalImage.Source is BitmapImage bi && bi.PixelWidth > 0 && bi.PixelHeight > 0)
            {
                bw = bi.PixelWidth; bh = bi.PixelHeight;
            }
            var scale = Math.Min(sw / bw, sh / bh);
            var rw = bw * scale;
            var rh = bh * scale;
            var ox = (sw - rw) / 2.0;
            var oy = (sh - rh) / 2.0;
            if (pt.X < ox || pt.X > ox + rw || pt.Y < oy || pt.Y > oy + rh) return false;
            nx = Math.Clamp((pt.X - ox) / rw, 0.0, 1.0);
            ny = Math.Clamp((pt.Y - oy) / rh, 0.0, 1.0);
            return true;
        }

        stage.PointerPressed += (_, e) =>
        {
            var pt = e.GetCurrentPoint(stage).Position;
            if (!TryComputeNormalized(pt, out var nx, out var ny)) return;
            tapMarker.Margin = new Thickness(pt.X - 9, pt.Y - 9, 0, 0);
            tapMarker.Visibility = Visibility.Visible;
            _ = Task.Delay(260).ContinueWith(_ => DispatcherQueue.TryEnqueue(() => tapMarker.Visibility = Visibility.Collapsed));
            var right = e.GetCurrentPoint(stage).Properties.IsRightButtonPressed;
            _ = SendInputAsync(
                new JsonObject { ["type"] = "click", ["nx"] = nx, ["ny"] = ny, ["button"] = right ? "right" : "left" },
                $"Click {Math.Round(nx * 100)}%, {Math.Round(ny * 100)}%");
        };

        stage.PointerWheelChanged += (_, e) =>
        {
            var props = e.GetCurrentPoint(stage).Properties;
            var pt = e.GetCurrentPoint(stage).Position;
            TryComputeNormalized(pt, out var nx, out var ny);
            var dy = -props.MouseWheelDelta * 2.5;
            e.Handled = true;
            _ = SendInputAsync(new JsonObject { ["type"] = "wheel", ["nx"] = nx, ["ny"] = ny, ["deltaY"] = dy }, "Scroll");
        };

        var typeBox = new TextBox
        {
            PlaceholderText = "Type into focused field…",
            FontSize = 13,
            Foreground = new SolidColorBrush(ColTextBright),
            Background = new SolidColorBrush(ColRaised),
            BorderBrush = new SolidColorBrush(ColBorder),
        };
        void SubmitText(bool pressEnter)
        {
            var t = typeBox.Text;
            if (string.IsNullOrEmpty(t) && !pressEnter) return;
            typeBox.Text = "";
            var payload = string.IsNullOrEmpty(t)
                ? new JsonObject { ["type"] = "key", ["key"] = "Enter" }
                : new JsonObject { ["type"] = "type", ["text"] = t, ["submit"] = pressEnter };
            _ = SendInputAsync(payload, string.IsNullOrEmpty(t) ? "Enter" : "Typed");
        }
        typeBox.KeyDown += (_, e) =>
        {
            if (e.Key == VirtualKey.Enter) { e.Handled = true; SubmitText(pressEnter: true); }
        };

        var inputBar = new Grid { ColumnSpacing = 6 };
        inputBar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        inputBar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        inputBar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        inputBar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        inputBar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        inputBar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        inputBar.Children.Add(typeBox);
        var sendTextBtn = KeyBtn("Type", () => SubmitText(false), "Insert text");
        var enterBtn = KeyBtn("↵", () => _ = SendInputAsync(new JsonObject { ["type"] = "key", ["key"] = "Enter" }, "Enter"), "Enter");
        var bkspBtn = KeyBtn("⌫", () => _ = SendInputAsync(new JsonObject { ["type"] = "key", ["key"] = "Backspace" }, "Backspace"), "Backspace");
        var upBtn = KeyBtn("↑", () => _ = SendInputAsync(new JsonObject { ["type"] = "wheel", ["nx"] = 0.5, ["ny"] = 0.5, ["deltaY"] = -420 }, "Scroll up"), "Scroll up");
        var downBtn = KeyBtn("↓", () => _ = SendInputAsync(new JsonObject { ["type"] = "wheel", ["nx"] = 0.5, ["ny"] = 0.5, ["deltaY"] = 420 }, "Scroll down"), "Scroll down");
        Grid.SetColumn(sendTextBtn, 1); inputBar.Children.Add(sendTextBtn);
        Grid.SetColumn(enterBtn, 2); inputBar.Children.Add(enterBtn);
        Grid.SetColumn(bkspBtn, 3); inputBar.Children.Add(bkspBtn);
        Grid.SetColumn(upBtn, 4); inputBar.Children.Add(upBtn);
        Grid.SetColumn(downBtn, 5); inputBar.Children.Add(downBtn);

        var body = new StackPanel { Spacing = 10 };
        body.Children.Add(navBar);
        body.Children.Add(stage);
        body.Children.Add(inputBar);
        body.Children.Add(feedbackLine);

        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = string.IsNullOrWhiteSpace(_currentTitle) ? "Browser" : _currentTitle,
            CloseButtonText = "Done",
            Content = body,
            Background = new SolidColorBrush(ColCharcoal),
            BorderBrush = new SolidColorBrush(ColBorderStrong),
            Resources = { ["ContentDialogMaxWidth"] = 980.0 },
        };

        _ = Task.Run(async () =>
        {
            while (!cts.IsCancellationRequested)
            {
                await RefreshModalFrameAsync(force: true);
                try { await Task.Delay(700, cts.Token); } catch { break; }
            }
        });

        try { await dialog.ShowAsync(); }
        finally { cts.Cancel(); }
    }
}
