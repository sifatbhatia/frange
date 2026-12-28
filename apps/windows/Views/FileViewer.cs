using Hermes.Models;
using Hermes.Services;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using System.Text.Json.Nodes;
using Windows.ApplicationModel.DataTransfer;
using Windows.Media.Core;

namespace Hermes.Views;

internal sealed class FileViewer
{
    private readonly SmartSegment _file;
    private readonly ContentDialog _dialog;
    private readonly StackPanel _content = new() { Spacing = 10 };
    private readonly TextBlock _status = new() { TextWrapping = TextWrapping.Wrap, Text = "Opening file…" };

    public FileViewer(XamlRoot root, SmartSegment file)
    {
        _file = file;
        _content.Width = Math.Clamp(root.Size.Width - 100, 160, 460);
        _content.MaxHeight = Math.Max(180, root.Size.Height - 180);
        _content.Children.Add(_status);
        _dialog = new ContentDialog
        {
            XamlRoot = root,
            Title = "File preview",
            Content = _content,
            CloseButtonText = "Close",
        };
    }

    public void Hide() => _dialog.Hide();

    public async Task ShowAsync(BridgeClient bridge, string threadId)
    {
        using var read = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var dialog = _dialog.ShowAsync();
        var load = LoadAsync(bridge, threadId, read.Token);
        try { await dialog; }
        finally
        {
            read.Cancel();
            await load;
        }
    }

    private async Task LoadAsync(BridgeClient bridge, string threadId, CancellationToken ct)
    {
        try
        {
            var response = await bridge.ReadFileAsync(_file, threadId, ct);
            if (ct.IsCancellationRequested) return;
            var name = response["name"]?.GetValue<string>() ?? "File preview";
            _dialog.Title = name;
            _status.Text = response["displayPath"]?.GetValue<string>() ?? _file.Path ?? "";
            _status.IsTextSelectionEnabled = true;
            if (response["content"]?.GetValue<string>() is { } content)
            {
                ShowText(content, response["truncated"]?.GetValue<bool>() == true);
                return;
            }
            if (response["fileRef"]?.GetValue<string>() is { Length: > 0 } id)
            {
                var media = new MediaRef(id, name, response["mimeType"]?.GetValue<string>() ?? "", response["size"]?.GetValue<long>() ?? -1);
                _content.Children.Add(new ScrollViewer
                {
                    MaxHeight = Math.Max(100, _content.MaxHeight - 100),
                    VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
                    Content = media.Mime.StartsWith("video/", StringComparison.Ordinal)
                        ? VideoPreview(media, ct)
                        : MediaView.Create(media, name),
                });
                return;
            }
            _content.Children.Add(new TextBlock { Text = "A preview is unavailable for this file.", TextWrapping = TextWrapping.Wrap });
        }
        catch (BridgeException error)
        {
            _status.Text = error.Status switch
            {
                401 => "Pair with the host to open this file.",
                403 => "The host did not grant this conversation access to that file.",
                404 => "The file is unavailable on the host. Check that it still exists and the host supports file previews.",
                _ => "The host could not open this file.",
            };
        }
        catch (OperationCanceledException)
        {
            _status.Text = "The host did not return the file in time.";
        }
        catch (HttpRequestException)
        {
            _status.Text = "Could not reach the host. Check the connection and try again.";
        }
        catch (Exception error) when (error is InvalidOperationException or FormatException)
        {
            _status.Text = "The host returned a file preview the app could not display.";
        }
    }

    private static UIElement VideoPreview(MediaRef media, CancellationToken ct)
    {
        var panel = new StackPanel { Spacing = 8 };
        var feedback = new TextBlock { Text = "Opening video…", TextWrapping = TextWrapping.Wrap };
        var player = new MediaPlayerElement { AreTransportControlsEnabled = true, MaxHeight = 320 };
        panel.Children.Add(feedback);
        panel.Children.Add(player);
        panel.Children.Add(MediaView.Create(media, media.Name));
        panel.Loaded += LoadVideo;
        panel.Unloaded += (_, _) => player.Source = null;
        return panel;

        async void LoadVideo(object sender, RoutedEventArgs args)
        {
            panel.Loaded -= LoadVideo;
            if (await MediaService.FileAsync(media) is not { } file || ct.IsCancellationRequested || !panel.IsLoaded)
            {
                feedback.Text = "A video preview is unavailable.";
                return;
            }
            try
            {
                player.Source = MediaSource.CreateFromStorageFile(file);
                feedback.Visibility = Visibility.Collapsed;
            }
            catch (Exception failure) when (failure is ArgumentException or System.Runtime.InteropServices.COMException)
            {
                feedback.Text = "This video could not be previewed.";
            }
        }
    }

    private void ShowText(string content, bool truncated)
    {
        var normalized = content.Replace("\r\n", "\n").Replace('\r', '\n');
        var lines = normalized.Split('\n');
        if (lines.Length > 1 && lines[^1].Length == 0) lines = lines[..^1];
        var width = lines.Length.ToString().Length;
        var numbered = lines.Select((line, index) => $"{(index + 1).ToString().PadLeft(width)}  {line}").ToArray();
        var blocks = new StackPanel();
        var viewer = new ScrollViewer
        {
            Content = blocks,
            MaxHeight = Math.Max(70, _content.MaxHeight - 165),
            HorizontalScrollMode = ScrollMode.Enabled,
            HorizontalScrollBarVisibility = ScrollBarVisibility.Auto,
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
        };
        AutomationProperties.SetName(viewer, "File contents");
        AutomationProperties.SetAutomationId(viewer, "FilePreviewEditor");
        var search = new TextBox { PlaceholderText = "Find in file", MinWidth = 110, MaxWidth = 220 };
        var next = new Button { Content = "Find next", IsEnabled = false };
        var copy = new Button { Content = truncated ? "Copy preview" : "Copy file" };
        var tools = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6, Children = { next, copy } };
        var feedback = new TextBlock { Text = truncated ? "The host returned a truncated preview." : "", TextWrapping = TextWrapping.Wrap };

        var startAt = 0;
        var target = _file.Line is >= 1 && _file.Line <= lines.Length ? _file.Line : null;
        var lastTarget = target is { } first ? Math.Clamp(_file.EndLine ?? first, first, lines.Length) : 0;
        Render(target, lastTarget);
        if (_file.Line.HasValue && !target.HasValue)
            feedback.Text = $"Line {_file.Line.Value} is outside the available preview.";
        search.TextChanged += (_, _) => { startAt = 0; next.IsEnabled = search.Text.Length > 0; };
        void FindNext()
        {
            if (search.Text.Length == 0) return;
            for (var i = 0; i <= lines.Length; i++)
            {
                var row = (startAt + i) % lines.Length;
                if (!lines[row].Contains(search.Text, StringComparison.OrdinalIgnoreCase)) continue;
                startAt = (row + 1) % lines.Length;
                Render(row + 1, row + 1);
                feedback.Text = $"Match on line {row + 1}.";
                return;
            }
            feedback.Text = "No matches in the preview.";
        }
        next.Click += (_, _) => FindNext();
        search.KeyDown += (_, e) =>
        {
            if (e.Key != Windows.System.VirtualKey.Enter) return;
            e.Handled = true;
            FindNext();
        };
        copy.Click += (_, _) =>
        {
            var data = new DataPackage();
            data.SetText(content);
            Clipboard.SetContent(data);
        };
        _content.Children.Add(search);
        _content.Children.Add(tools);
        _content.Children.Add(feedback);
        _content.Children.Add(viewer);

        TextBlock MakeText(IEnumerable<string> section) => new()
        {
            Text = string.Join('\n', section),
            FontFamily = new FontFamily("Cascadia Mono"),
            IsTextSelectionEnabled = true,
            TextWrapping = TextWrapping.NoWrap,
        };

        void Render(int? start, int end)
        {
            blocks.Children.Clear();
            if (start is not { } line)
            {
                blocks.Children.Add(MakeText(numbered));
                return;
            }
            if (line > 1) blocks.Children.Add(MakeText(numbered[..(line - 1)]));
            var selected = MakeText(numbered[(line - 1)..end]);
            selected.Foreground = new SolidColorBrush(Windows.UI.Color.FromArgb(255, 255, 244, 215));
            AutomationProperties.SetAutomationId(selected, "FilePreviewHighlight");
            var highlight = new Border
            {
                Background = new SolidColorBrush(Windows.UI.Color.FromArgb(255, 105, 76, 25)),
                Child = selected,
            };
            highlight.Loaded += (_, _) => highlight.StartBringIntoView(new BringIntoViewOptions
            {
                AnimationDesired = false,
                VerticalAlignmentRatio = 0,
            });
            blocks.Children.Add(highlight);
            if (end < numbered.Length) blocks.Children.Add(MakeText(numbered[end..]));
        }
    }
}
