using System.Net;
using System.Net.Http.Headers;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Text;
using System.Text.Json.Nodes;
using Hermes.Services;
using Microsoft.UI;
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
/// Hark-Pro-inspired inline live browser viewport card + expandable full-screen
/// interactive takeover modal (click, scroll, type, keys, back, reload, navigate).
/// </summary>
public sealed class BrowserLiveView : UserControl
{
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
    private string _currentLabel = "Using browser…";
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
            Text = "Starting live browser…",
            FontFamily = new FontFamily("Cascadia Mono, Consolas"),
            FontSize = 13,
            Foreground = Res("HermesTextFaint"),
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        };

        _liveSpinner = new BlocksSpinner { Size = 13, Visibility = Visibility.Collapsed };
        _doneIcon = new TextBlock
        {
            Text = "✓",
            FontSize = 14,
            FontWeight = FontWeights.Bold,
            Foreground = new SolidColorBrush(Color.FromArgb(255, 34, 197, 94)),
            VerticalAlignment = VerticalAlignment.Center,
            Visibility = Visibility.Collapsed,
        };
        _statusLabel = new TextBlock
        {
            Text = "Using browser…",
            FontSize = 13.5,
            FontWeight = FontWeights.Medium,
            Foreground = Res("HermesTextBright"),
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxLines = 1,
            VerticalAlignment = VerticalAlignment.Center,
        };
        _urlLine = new TextBlock
        {
            Text = "",
            FontFamily = new FontFamily("Cascadia Mono, Consolas"),
            FontSize = 11,
            Foreground = Res("HermesTextDim"),
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxLines = 1,
            Visibility = Visibility.Collapsed,
        };

        var labelCol = new StackPanel { Spacing = 1, VerticalAlignment = VerticalAlignment.Center };
        labelCol.Children.Add(_statusLabel);
        labelCol.Children.Add(_urlLine);

        var statusRow = new Grid { ColumnSpacing = 9 };
        statusRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        statusRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        var iconHost = new Grid { VerticalAlignment = VerticalAlignment.Center };
        iconHost.Children.Add(_liveSpinner);
        iconHost.Children.Add(_doneIcon);
        statusRow.Children.Add(iconHost);
        Grid.SetColumn(labelCol, 1);
        statusRow.Children.Add(labelCol);

        var statusPill = new Border
        {
            CornerRadius = new CornerRadius(18),
            Padding = new Thickness(14, 9, 16, 9),
            Background = new SolidColorBrush(Color.FromArgb(232, 22, 24, 30)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(75, 255, 255, 255)),
            BorderThickness = new Thickness(1),
            Child = statusRow,
            HorizontalAlignment = HorizontalAlignment.Left,
            VerticalAlignment = VerticalAlignment.Bottom,
            MaxWidth = 440,
        };

        var expandBtn = new Button
        {
            Width = 40,
            Height = 40,
            Padding = new Thickness(0),
            CornerRadius = new CornerRadius(20),
            Background = new SolidColorBrush(Color.FromArgb(232, 22, 24, 30)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(75, 255, 255, 255)),
            BorderThickness = new Thickness(1),
            HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Bottom,
            Content = new FontIcon
            {
                Glyph = "\uE740", // FullScreen
                FontSize = 14,
                Foreground = Res("HermesTextBright"),
            },
        };
        ToolTipService.SetToolTip(expandBtn, "Expand live browser & take over");
        expandBtn.Click += (_, _) => _ = OpenTakeoverModalAsync();

        var overlayRow = new Grid
        {
            Margin = new Thickness(12),
            ColumnSpacing = 10,
            VerticalAlignment = VerticalAlignment.Bottom,
        };
        overlayRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        overlayRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        overlayRow.Children.Add(statusPill);
        Grid.SetColumn(expandBtn, 1);
        overlayRow.Children.Add(expandBtn);

        var viewport = new Grid
        {
            Height = 320,
            Background = new SolidColorBrush(Color.FromArgb(255, 14, 16, 22)),
        };
        viewport.Children.Add(_placeholderText);
        viewport.Children.Add(_previewImage);
        viewport.Children.Add(overlayRow);
        viewport.Tapped += (_, e) =>
        {
            if (e.OriginalSource is FrameworkElement fe && IsInsideButton(fe)) return;
            _ = OpenTakeoverModalAsync();
            e.Handled = true;
        };

        _cardBorder = new Border
        {
            CornerRadius = new CornerRadius(16),
            BorderBrush = Res("HermesBorder"),
            BorderThickness = new Thickness(1),
            Background = Res("HermesRaised"),
            MaxWidth = 600,
            HorizontalAlignment = HorizontalAlignment.Left,
            Margin = new Thickness(0, 6, 0, 6),
            Child = viewport,
        };

        Content = _cardBorder;
        Unloaded += (_, _) => StopPolling();
        Loaded += (_, _) =>
        {
            if (_isActive) StartPolling();
        };
    }

    private static bool IsInsideButton(DependencyObject? d)
    {
        while (d is not null)
        {
            if (d is Button) return true;
            d = VisualTreeHelper.GetParent(d);
        }
        return false;
    }

    private static Brush Res(string key) => (Brush)Application.Current.Resources[key];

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
            StartPolling();
        }
        else
        {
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
            _doneIcon.Foreground = new SolidColorBrush(_success
                ? Color.FromArgb(255, 34, 197, 94)
                : Color.FromArgb(255, 245, 158, 11));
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
        var tapRipple = new Ellipse
        {
            Width = 22,
            Height = 22,
            Stroke = new SolidColorBrush(Color.FromArgb(230, 99, 179, 237)),
            StrokeThickness = 2.5,
            Fill = new SolidColorBrush(Color.FromArgb(70, 99, 179, 237)),
            Visibility = Visibility.Collapsed,
            IsHitTestVisible = false,
            HorizontalAlignment = HorizontalAlignment.Left,
            VerticalAlignment = VerticalAlignment.Top,
        };

        var statusBadge = new TextBlock
        {
            Text = _isActive ? "● Live" : "Interactive",
            FontFamily = new FontFamily("Cascadia Mono, Consolas"),
            FontSize = 11.5,
            Foreground = new SolidColorBrush(Color.FromArgb(255, 74, 222, 128)),
            VerticalAlignment = VerticalAlignment.Center,
        };

        var urlBox = new TextBox
        {
            Text = _currentUrl,
            PlaceholderText = "https://…",
            FontFamily = new FontFamily("Cascadia Mono, Consolas"),
            FontSize = 12.5,
            VerticalAlignment = VerticalAlignment.Center,
        };

        var feedbackLine = new TextBlock
        {
            Text = "Click anywhere on the page to interact, scroll with mouse wheel, or type below.",
            FontSize = 11.5,
            Foreground = Res("HermesTextDim"),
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
                        statusBadge.Text = act ? "● Live" : (open ? "● Interactive" : "Snapshot");
                        statusBadge.Foreground = new SolidColorBrush(act || open
                            ? Color.FromArgb(255, 74, 222, 128)
                            : Color.FromArgb(255, 156, 163, 175));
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
                    var err = await resp.Content.ReadAsStringAsync(cts.Token);
                    DispatcherQueue.TryEnqueue(() => feedbackLine.Text = $"Browser takeover unavailable: {err}");
                    return;
                }
                await RefreshModalFrameAsync(force: false);
            }
            catch (Exception ex)
            {
                DispatcherQueue.TryEnqueue(() => feedbackLine.Text = ex.Message);
            }
        }

        Button SmallBtn(string text, Action onClick, string tip)
        {
            var b = new Button
            {
                Content = text,
                Padding = new Thickness(10, 5, 10, 5),
                FontSize = 13,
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
        var backBtn = SmallBtn("←", () => _ = SendInputAsync(new JsonObject { ["type"] = "back" }, "Going back…"), "Back");
        var reloadBtn = SmallBtn("↻", () => _ = SendInputAsync(new JsonObject { ["type"] = "reload" }, "Reloading…"), "Reload");
        navBar.Children.Add(backBtn);
        Grid.SetColumn(reloadBtn, 1); navBar.Children.Add(reloadBtn);
        Grid.SetColumn(urlBox, 2); navBar.Children.Add(urlBox);
        Grid.SetColumn(statusBadge, 3); navBar.Children.Add(statusBadge);

        var stage = new Grid
        {
            Background = new SolidColorBrush(Color.FromArgb(255, 10, 12, 18)),
            CornerRadius = new CornerRadius(12),
            Height = 520,
            MinWidth = 760,
        };
        stage.Children.Add(modalImage);
        stage.Children.Add(tapRipple);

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
            tapRipple.Margin = new Thickness(pt.X - 11, pt.Y - 11, 0, 0);
            tapRipple.Visibility = Visibility.Visible;
            _ = Task.Delay(320).ContinueWith(_ => DispatcherQueue.TryEnqueue(() => tapRipple.Visibility = Visibility.Collapsed));
            var right = e.GetCurrentPoint(stage).Properties.IsRightButtonPressed;
            _ = SendInputAsync(
                new JsonObject { ["type"] = "click", ["nx"] = nx, ["ny"] = ny, ["button"] = right ? "right" : "left" },
                $"Clicked ({Math.Round(nx * 100)}%, {Math.Round(ny * 100)}%)");
        };

        stage.PointerWheelChanged += (_, e) =>
        {
            var props = e.GetCurrentPoint(stage).Properties;
            var pt = e.GetCurrentPoint(stage).Position;
            TryComputeNormalized(pt, out var nx, out var ny);
            var dy = -props.MouseWheelDelta * 2.5;
            e.Handled = true;
            _ = SendInputAsync(new JsonObject { ["type"] = "wheel", ["nx"] = nx, ["ny"] = ny, ["deltaY"] = dy }, "Scrolled page");
        };

        var typeBox = new TextBox
        {
            PlaceholderText = "Type into focused browser field (Enter sends)…",
            FontSize = 13,
        };
        void SubmitText(bool pressEnter)
        {
            var t = typeBox.Text;
            if (string.IsNullOrEmpty(t) && !pressEnter) return;
            typeBox.Text = "";
            var payload = string.IsNullOrEmpty(t)
                ? new JsonObject { ["type"] = "key", ["key"] = "Enter" }
                : new JsonObject { ["type"] = "type", ["text"] = t, ["submit"] = pressEnter };
            _ = SendInputAsync(payload, string.IsNullOrEmpty(t) ? "Pressed Enter" : "Typed text");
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
        var sendTextBtn = SmallBtn("Type", () => SubmitText(false), "Insert text");
        var enterBtn = SmallBtn("↵", () => _ = SendInputAsync(new JsonObject { ["type"] = "key", ["key"] = "Enter" }, "Enter"), "Enter key");
        var bkspBtn = SmallBtn("⌫", () => _ = SendInputAsync(new JsonObject { ["type"] = "key", ["key"] = "Backspace" }, "Backspace"), "Backspace");
        var upBtn = SmallBtn("↑", () => _ = SendInputAsync(new JsonObject { ["type"] = "wheel", ["nx"] = 0.5, ["ny"] = 0.5, ["deltaY"] = -420 }, "Scroll up"), "Scroll up");
        var downBtn = SmallBtn("↓", () => _ = SendInputAsync(new JsonObject { ["type"] = "wheel", ["nx"] = 0.5, ["ny"] = 0.5, ["deltaY"] = 420 }, "Scroll down"), "Scroll down");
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
            Title = string.IsNullOrWhiteSpace(_currentTitle) ? "Live Browser" : _currentTitle,
            CloseButtonText = "Done",
            Content = body,
            Background = Res("HermesRaised"),
            Resources = { ["ContentDialogMaxWidth"] = 980.0 },
        };

        // Live refresh loop while the takeover modal is open.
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
