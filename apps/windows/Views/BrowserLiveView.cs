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
    private long _frameSeq = -1;
    private bool _takeoverOpen;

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
        var sessionId = p["sessionId"]?.GetValue<string>() ?? "latest";
        if (sessionId != _sessionId)
        {
            _frameSeq = -1;
            _lastEtag = null;
        }
        _sessionId = sessionId;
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
        long lastStatusAt = 0;
        while (!ct.IsCancellationRequested && _isActive)
        {
            var started = Environment.TickCount64;
            try
            {
                // Long-poll: Hermes answers as soon as a newer frame exists, so there is no fixed
                // polling interval to wait out and an unchanged page costs one 304.
                await FetchAndApplyFrameAsync(LongPollPath(_frameUrl, _frameSeq, refresh: false), forceRefresh: false, ct);
                if (started - lastStatusAt >= StatusIntervalMs)
                {
                    lastStatusAt = started;
                    await FetchStatusAsync(ct);
                }
            }
            catch (OperationCanceledException) { return; }
            catch { }
            // Floor between requests: an older gateway that answers immediately must not spin.
            var spent = Environment.TickCount64 - started;
            if (spent < MinPollGapMs)
            {
                try { await Task.Delay((int)(MinPollGapMs - spent), ct); } catch (OperationCanceledException) { return; }
            }
        }
    }

    private const int StatusIntervalMs = 2000;
    private const int MinPollGapMs = 150;

    private static string LongPollPath(string frameUrl, long seq, bool refresh) =>
        BrowserTakeoverLayout.LongPollPath(frameUrl, seq, refresh);

    private static long? ReadSeq(HttpResponseMessage resp) =>
        resp.Headers.TryGetValues("X-Browser-Seq", out var values)
        && long.TryParse(values.FirstOrDefault(), out var seq) ? seq : null;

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
        var isLiveFrame = relativePath.StartsWith(_frameUrl, StringComparison.Ordinal);
        if (!forceRefresh && !string.IsNullOrEmpty(_lastEtag) && isLiveFrame)
            req.Headers.TryAddWithoutValidation("If-None-Match", _lastEtag);

        using var resp = await http.SendAsync(req, ct);
        if (isLiveFrame && ReadSeq(resp) is { } seq) _frameSeq = seq;
        if (resp.StatusCode == HttpStatusCode.NotModified) return true;
        if (!resp.IsSuccessStatusCode || resp.StatusCode == HttpStatusCode.NoContent) return false;
        if (isLiveFrame && resp.Headers.ETag is { } etag) _lastEtag = etag.Tag;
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

    // ── Interactive browser takeover ──────────────────────────────────────────
    //
    // A full-fit overlay sized from the window (XamlRoot.Size), not a ContentDialog: one hairline
    // panel whose viewport is the star row, so the address bar and typing bar are always whole
    // however small the window gets. The viewport takes keyboard focus on click and forwards real
    // typing, Enter, Backspace, Escape, arrows and the mouse wheel straight to the page.

    private static readonly Color ColSkyHover = Color.FromArgb(255, 0xA5, 0xC8, 0xEE);
    private static readonly Color ColScrim = Color.FromArgb(0xD9, 0x12, 0x11, 0x10);

    private static readonly FontFamily Mono = new("Cascadia Mono, Consolas");

    /// <summary>A flat, hairline-bordered control button: Sky label, stronger border on hover.</summary>
    private static Button TakeoverButton(string text, string tip, Action onClick)
    {
        var label = new TextBlock
        {
            Text = text,
            FontFamily = Mono,
            FontSize = 12,
            Foreground = new SolidColorBrush(ColSky),
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        };
        var face = new Border
        {
            Background = new SolidColorBrush(ColRaised),
            BorderBrush = new SolidColorBrush(ColBorder),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(6),
            Padding = new Thickness(10, 0, 10, 0),
            Height = 32,
            MinWidth = 32,
            Child = label,
        };
        var button = new Button
        {
            Content = face,
            Padding = new Thickness(0),
            Style = (Style)Application.Current.Resources["QuietButtonStyle"],
            VerticalAlignment = VerticalAlignment.Center,
        };
        button.PointerEntered += (_, _) =>
        {
            face.BorderBrush = new SolidColorBrush(ColBorderStrong);
            label.Foreground = new SolidColorBrush(ColSkyHover);
        };
        button.PointerExited += (_, _) =>
        {
            face.BorderBrush = new SolidColorBrush(ColBorder);
            label.Foreground = new SolidColorBrush(ColSky);
        };
        ToolTipService.SetToolTip(button, tip);
        button.Click += (_, _) => onClick();
        return button;
    }

    private static TextBox TakeoverTextBox(string placeholder, bool mono) => new()
    {
        PlaceholderText = placeholder,
        FontFamily = mono ? Mono : FontFamily.XamlAutoFontFamily,
        FontSize = mono ? 12 : 13,
        Foreground = new SolidColorBrush(ColTextBright),
        Background = new SolidColorBrush(ColRaised),
        BorderBrush = new SolidColorBrush(ColBorder),
        CornerRadius = new CornerRadius(6),
        MinHeight = 32,
        VerticalAlignment = VerticalAlignment.Center,
    };

    /// <summary>Playwright key name for a non-character key, or null when the key is not forwarded.</summary>
    internal static string? BrowserKeyName(VirtualKey key) => key switch
    {
        VirtualKey.Enter => "Enter",
        VirtualKey.Back => "Backspace",
        VirtualKey.Tab => "Tab",
        VirtualKey.Escape => "Escape",
        VirtualKey.Delete => "Delete",
        VirtualKey.Up => "ArrowUp",
        VirtualKey.Down => "ArrowDown",
        VirtualKey.Left => "ArrowLeft",
        VirtualKey.Right => "ArrowRight",
        VirtualKey.Home => "Home",
        VirtualKey.End => "End",
        VirtualKey.PageUp => "PageUp",
        VirtualKey.PageDown => "PageDown",
        _ => null,
    };

    private async Task OpenTakeoverModalAsync()
    {
        if (XamlRoot is null || _takeoverOpen) return;
        var (http, baseUrl) = Client();
        if (http is null || baseUrl is null) return;
        _takeoverOpen = true;

        var cts = new CancellationTokenSource();
        var closed = new TaskCompletionSource();
        var xamlRoot = XamlRoot;

        // ── Top bar: back · reload · address · Done ──
        var urlBox = TakeoverTextBox("https://…", mono: true);
        urlBox.Text = _currentUrl;

        var feedbackLine = new TextBlock
        {
            Text = "Click the page to take control. Typing, Enter, arrows and the wheel go to the page.",
            FontFamily = Mono,
            FontSize = 11,
            Foreground = new SolidColorBrush(ColTextFaint),
            TextTrimming = TextTrimming.CharacterEllipsis,
            VerticalAlignment = VerticalAlignment.Center,
        };
        var stateText = new TextBlock
        {
            Text = _isActive ? "live" : "ready",
            FontFamily = Mono,
            FontSize = 11,
            Foreground = new SolidColorBrush(ColTextDim),
            VerticalAlignment = VerticalAlignment.Center,
        };

        void Feedback(string text, bool error = false) => DispatcherQueue.TryEnqueue(() =>
        {
            feedbackLine.Text = text;
            feedbackLine.Foreground = new SolidColorBrush(error ? ColError : ColTextFaint);
        });

        async Task SendInputAsync(JsonObject body, string hint)
        {
            try
            {
                Feedback(hint);
                using var content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
                using var resp = await http.PostAsync($"{baseUrl}{_inputUrl}", content, cts.Token);
                // No follow-up fetch: Hermes captures once after the action and the frame
                // long-poll below delivers that frame the moment it exists.
                if (!resp.IsSuccessStatusCode)
                    Feedback("The browser is closed. This is a saved snapshot and can't be controlled.", error: true);
            }
            catch (OperationCanceledException) { }
            catch (Exception)
            {
                Feedback("Couldn't reach the browser. Check that Hermes is running.", error: true);
            }
        }

        void Navigate()
        {
            var target = urlBox.Text.Trim();
            if (target.Length == 0) return;
            _ = SendInputAsync(new JsonObject { ["type"] = "navigate", ["url"] = target }, $"Opening {target}…");
        }

        // ── Viewport ──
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
        var stageSurface = new Grid { Background = new SolidColorBrush(ColCanvas) };
        stageSurface.Children.Add(modalImage);
        stageSurface.Children.Add(tapMarker);

        // The focusable host: keyboard input lands here once the page has been clicked.
        var stage = new ContentControl
        {
            Content = stageSurface,
            IsTabStop = true,
            UseSystemFocusVisuals = false,
            HorizontalAlignment = HorizontalAlignment.Stretch,
            VerticalAlignment = VerticalAlignment.Stretch,
            HorizontalContentAlignment = HorizontalAlignment.Stretch,
            VerticalContentAlignment = VerticalAlignment.Stretch,
        };
        var stageFrame = new Border
        {
            BorderBrush = new SolidColorBrush(ColBorder),
            BorderThickness = new Thickness(1),
            Child = stage,
        };
        var stageFocused = false;
        var stageHovered = false;
        void PaintStageFrame() => stageFrame.BorderBrush = new SolidColorBrush(
            stageFocused ? ColSky : (stageHovered ? ColBorderStrong : ColBorder));
        stage.GotFocus += (_, _) => { stageFocused = true; PaintStageFrame(); };
        stage.LostFocus += (_, _) => { stageFocused = false; PaintStageFrame(); };
        stage.PointerEntered += (_, _) => { stageHovered = true; PaintStageFrame(); };
        stage.PointerExited += (_, _) => { stageHovered = false; PaintStageFrame(); };

        bool Normalize(Windows.Foundation.Point pt, out double nx, out double ny)
        {
            double fw = 1280, fh = 800;
            if (modalImage.Source is BitmapImage bi && bi.PixelWidth > 0 && bi.PixelHeight > 0)
            {
                fw = bi.PixelWidth; fh = bi.PixelHeight;
            }
            return BrowserTakeoverLayout.TryNormalizePoint(pt.X, pt.Y, stageSurface.ActualWidth, stageSurface.ActualHeight, fw, fh, out nx, out ny);
        }

        stage.PointerPressed += (_, e) =>
        {
            stage.Focus(FocusState.Pointer);
            var point = e.GetCurrentPoint(stageSurface);
            if (!Normalize(point.Position, out var nx, out var ny)) return;
            e.Handled = true;
            tapMarker.Margin = new Thickness(point.Position.X - 9, point.Position.Y - 9, 0, 0);
            tapMarker.Visibility = Visibility.Visible;
            _ = Task.Delay(260).ContinueWith(_ => DispatcherQueue.TryEnqueue(() => tapMarker.Visibility = Visibility.Collapsed));
            _ = SendInputAsync(
                new JsonObject
                {
                    ["type"] = "click", ["nx"] = nx, ["ny"] = ny,
                    ["button"] = point.Properties.IsRightButtonPressed ? "right" : "left",
                },
                $"Click {Math.Round(nx * 100)}%, {Math.Round(ny * 100)}%");
        };

        // Wheel: notches arrive in bursts, so they are summed and sent as one scroll per tick.
        double pendingWheel = 0, wheelNx = 0.5, wheelNy = 0.5;
        var wheelTimer = DispatcherQueue.CreateTimer();
        wheelTimer.Interval = TimeSpan.FromMilliseconds(60);
        wheelTimer.IsRepeating = false;
        wheelTimer.Tick += (_, _) =>
        {
            var dy = pendingWheel;
            pendingWheel = 0;
            if (dy != 0)
                _ = SendInputAsync(new JsonObject { ["type"] = "wheel", ["nx"] = wheelNx, ["ny"] = wheelNy, ["deltaY"] = dy }, "Scroll");
        };
        stage.PointerWheelChanged += (_, e) =>
        {
            var point = e.GetCurrentPoint(stageSurface);
            if (Normalize(point.Position, out var nx, out var ny)) { wheelNx = nx; wheelNy = ny; }
            pendingWheel += -point.Properties.MouseWheelDelta * 2.5;
            e.Handled = true;
            if (!wheelTimer.IsRunning) wheelTimer.Start();
        };

        // Typing: characters are batched for a moment so a fast typist sends words, not one
        // request per keystroke; a control key flushes first so order is preserved.
        var typed = new StringBuilder();
        var typeTimer = DispatcherQueue.CreateTimer();
        typeTimer.Interval = TimeSpan.FromMilliseconds(70);
        typeTimer.IsRepeating = false;
        void FlushTyped()
        {
            typeTimer.Stop();
            if (typed.Length == 0) return;
            var text = typed.ToString();
            typed.Clear();
            _ = SendInputAsync(new JsonObject { ["type"] = "type", ["text"] = text }, "Typing");
        }
        typeTimer.Tick += (_, _) => FlushTyped();

        static bool Down(VirtualKey key) =>
            Microsoft.UI.Input.InputKeyboardSource.GetKeyStateForCurrentThread(key)
                .HasFlag(Windows.UI.Core.CoreVirtualKeyStates.Down);

        stage.CharacterReceived += (_, e) =>
        {
            if (char.IsControl(e.Character) || Down(VirtualKey.Control)) return;
            typed.Append(e.Character);
            typeTimer.Start();
            e.Handled = true;
        };
        stage.KeyDown += (_, e) =>
        {
            var ctrl = Down(VirtualKey.Control);
            var name = BrowserKeyName(e.Key);
            // Ctrl+letter shortcuts (select all, copy, paste…) go to the page as chords.
            if (name is null && ctrl && e.Key is >= VirtualKey.A and <= VirtualKey.Z)
                name = ((char)('a' + (e.Key - VirtualKey.A))).ToString();
            if (name is null) return;
            e.Handled = true;
            FlushTyped();
            // Playwright modifier bits: Alt 1, Control 2, Meta 4, Shift 8.
            var modifiers = (Down(VirtualKey.Menu) ? 1 : 0) | (ctrl ? 2 : 0) | (Down(VirtualKey.Shift) ? 8 : 0);
            var key = new JsonObject { ["type"] = "key", ["key"] = name };
            if (modifiers != 0) key["modifiers"] = modifiers;
            _ = SendInputAsync(key, name);
        };

        // ── Typing bar (for pasting or composing text before sending it to the page) ──
        var typeBox = TakeoverTextBox("Type into focused field…", mono: false);
        void SubmitText(bool pressEnter)
        {
            var text = typeBox.Text;
            if (string.IsNullOrEmpty(text) && !pressEnter) return;
            typeBox.Text = "";
            var payload = string.IsNullOrEmpty(text)
                ? new JsonObject { ["type"] = "key", ["key"] = "Enter" }
                : new JsonObject { ["type"] = "type", ["text"] = text, ["submit"] = pressEnter };
            _ = SendInputAsync(payload, string.IsNullOrEmpty(text) ? "Enter" : "Typed");
        }

        // ── Layout: Auto bar / star viewport / Auto bar / Auto status ──
        var popup = new Microsoft.UI.Xaml.Controls.Primitives.Popup { XamlRoot = xamlRoot, IsLightDismissEnabled = false };

        void Close()
        {
            if (!popup.IsOpen) return;
            popup.IsOpen = false;
        }

        var topBar = new Grid { ColumnSpacing = 6 };
        topBar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        topBar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        topBar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        topBar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        void AddColumn(Grid grid, FrameworkElement child, int column)
        {
            Grid.SetColumn(child, column);
            grid.Children.Add(child);
        }
        AddColumn(topBar, TakeoverButton("←", "Back", () => _ = SendInputAsync(new JsonObject { ["type"] = "back" }, "Back")), 0);
        AddColumn(topBar, TakeoverButton("↻", "Reload", () => _ = SendInputAsync(new JsonObject { ["type"] = "reload" }, "Reloading…")), 1);
        AddColumn(topBar, urlBox, 2);
        AddColumn(topBar, TakeoverButton("Done", "Close the browser view (Esc)", Close), 3);

        var inputBar = new Grid { ColumnSpacing = 6 };
        inputBar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        for (var i = 0; i < 5; i++) inputBar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        AddColumn(inputBar, typeBox, 0);
        AddColumn(inputBar, TakeoverButton("Type", "Insert the text", () => SubmitText(false)), 1);
        AddColumn(inputBar, TakeoverButton("↵", "Enter", () => _ = SendInputAsync(new JsonObject { ["type"] = "key", ["key"] = "Enter" }, "Enter")), 2);
        AddColumn(inputBar, TakeoverButton("⌫", "Backspace", () => _ = SendInputAsync(new JsonObject { ["type"] = "key", ["key"] = "Backspace" }, "Backspace")), 3);
        AddColumn(inputBar, TakeoverButton("↑", "Scroll up", () => _ = SendInputAsync(new JsonObject { ["type"] = "wheel", ["nx"] = 0.5, ["ny"] = 0.5, ["deltaY"] = -420 }, "Scroll up")), 4);
        AddColumn(inputBar, TakeoverButton("↓", "Scroll down", () => _ = SendInputAsync(new JsonObject { ["type"] = "wheel", ["nx"] = 0.5, ["ny"] = 0.5, ["deltaY"] = 420 }, "Scroll down")), 5);

        var statusBar = new Grid { ColumnSpacing = 12 };
        statusBar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        statusBar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        AddColumn(statusBar, feedbackLine, 0);
        AddColumn(statusBar, stateText, 1);

        var layout = new Grid { RowSpacing = 10, Padding = new Thickness(12) };
        layout.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        layout.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        layout.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        layout.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        void AddRow(FrameworkElement child, int row)
        {
            Grid.SetRow(child, row);
            layout.Children.Add(child);
        }
        AddRow(topBar, 0);
        AddRow(stageFrame, 1);
        AddRow(inputBar, 2);
        AddRow(statusBar, 3);

        var panel = new Border
        {
            Background = new SolidColorBrush(ColCharcoal),
            BorderBrush = new SolidColorBrush(ColBorderStrong),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(10),
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
            Child = layout,
        };
        var scrim = new Grid { Background = new SolidColorBrush(ColScrim) };
        scrim.Children.Add(panel);
        popup.Child = scrim;

        void FitToWindow()
        {
            var size = xamlRoot.Size;
            scrim.Width = size.Width;
            scrim.Height = size.Height;
            (panel.Width, panel.Height) = BrowserTakeoverLayout.PanelSize(size.Width, size.Height);
        }
        void OnRootChanged(XamlRoot _, XamlRootChangedEventArgs __) => FitToWindow();

        urlBox.KeyDown += (_, e) =>
        {
            if (e.Key != VirtualKey.Enter) return;
            e.Handled = true;
            Navigate();
            stage.Focus(FocusState.Programmatic);
        };
        typeBox.KeyDown += (_, e) =>
        {
            if (e.Key != VirtualKey.Enter) return;
            e.Handled = true;
            SubmitText(pressEnter: true);
        };
        // Escape closes the view from anywhere except the viewport, where it belongs to the page.
        scrim.KeyDown += (_, e) =>
        {
            if (e.Key != VirtualKey.Escape || e.Handled) return;
            e.Handled = true;
            Close();
        };

        popup.Closed += (_, _) =>
        {
            cts.Cancel();
            wheelTimer.Stop();
            typeTimer.Stop();
            xamlRoot.Changed -= OnRootChanged;
            closed.TrySetResult();
        };

        // ── Frames: long-poll, so each frame arrives as it is captured ──
        async Task StreamFramesAsync()
        {
            long seq = -1;
            long lastStatusAt = 0;
            while (!cts.IsCancellationRequested)
            {
                var started = Environment.TickCount64;
                try
                {
                    using var resp = await http.GetAsync($"{baseUrl}{LongPollPath(_frameUrl, seq, refresh: true)}", cts.Token);
                    if (ReadSeq(resp) is { } next) seq = next;
                    if (resp.StatusCode == HttpStatusCode.OK)
                    {
                        var bytes = await resp.Content.ReadAsByteArrayAsync(cts.Token);
                        if (bytes.Length > 0)
                        {
                            DispatcherQueue.TryEnqueue(async () =>
                            {
                                var bmp = await DecodeBitmapAsync(bytes);
                                if (bmp is null || cts.IsCancellationRequested) return;
                                modalImage.Source = bmp;
                                _previewImage.Source = bmp;
                                _placeholderText.Visibility = Visibility.Collapsed;
                            });
                        }
                    }
                    if (started - lastStatusAt >= StatusIntervalMs)
                    {
                        lastStatusAt = started;
                        using var statusResp = await http.GetAsync($"{baseUrl}{_statusUrl}", cts.Token);
                        if (statusResp.IsSuccessStatusCode
                            && JsonNode.Parse(await statusResp.Content.ReadAsStringAsync(cts.Token)) is JsonObject json)
                        {
                            var pageUrl = json["url"]?.GetValue<string>();
                            var open = json["browserOpen"]?.GetValue<bool>() == true;
                            var active = json["active"]?.GetValue<bool>() == true;
                            DispatcherQueue.TryEnqueue(() =>
                            {
                                if (!string.IsNullOrWhiteSpace(pageUrl) && urlBox.FocusState == FocusState.Unfocused)
                                {
                                    urlBox.Text = pageUrl;
                                    _currentUrl = pageUrl;
                                }
                                stateText.Text = active ? "live" : (open ? "interactive" : "snapshot");
                                stateText.Foreground = new SolidColorBrush(active ? ColSage : (open ? ColTextDim : ColTextFaint));
                            });
                        }
                    }
                }
                catch (OperationCanceledException) { return; }
                catch { }
                var spent = Environment.TickCount64 - started;
                if (spent < MinPollGapMs)
                {
                    try { await Task.Delay((int)(MinPollGapMs - spent), cts.Token); } catch (OperationCanceledException) { return; }
                }
            }
        }

        try
        {
            FitToWindow();
            xamlRoot.Changed += OnRootChanged;
            popup.IsOpen = true;
            stage.Focus(FocusState.Programmatic);
            _ = StreamFramesAsync();
            await closed.Task;
        }
        finally
        {
            cts.Cancel();
            _takeoverOpen = false;
        }
    }
}
