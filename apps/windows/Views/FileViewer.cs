using Hermes.Models;
using Hermes.Services;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using System.Text;
using System.Text.Json.Nodes;
using Windows.ApplicationModel.DataTransfer;
using Windows.Media.Core;
using Microsoft.UI.Text;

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
        var offsets = new int[lines.Length];
        var numbered = new StringBuilder();
        var width = lines.Length.ToString().Length;
        for (var i = 0; i < lines.Length; i++)
        {
            if (i > 0) numbered.Append('\r');
            numbered.Append((i + 1).ToString().PadLeft(width)).Append("  ");
            offsets[i] = numbered.Length;
            numbered.Append(lines[i]);
        }
        var editor = new RichEditBox
        {
            IsReadOnly = true,
            IsSpellCheckEnabled = false,
            FontFamily = new FontFamily("Cascadia Mono, Consolas"),
            TextWrapping = TextWrapping.NoWrap,
            Height = Math.Max(70, _content.MaxHeight - 165),
        };
        AutomationProperties.SetName(editor, "File contents");
        AutomationProperties.SetAutomationId(editor, "FilePreviewEditor");
        var search = new TextBox { PlaceholderText = "Find in file", MinWidth = 110, MaxWidth = 220 };
        var next = new Button { Content = "Find next", IsEnabled = false };
        var copy = new Button { Content = truncated ? "Copy preview" : "Copy file" };
        var tools = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6, Children = { next, copy } };
        var feedback = new TextBlock { Text = truncated ? "The host returned a truncated preview." : "", TextWrapping = TextWrapping.Wrap };

        var startAt = 0;
        search.TextChanged += (_, _) => { startAt = 0; next.IsEnabled = search.Text.Length > 0; };
        void FindNext()
        {
            if (search.Text.Length == 0) return;
            for (var i = 0; i <= lines.Length; i++)
            {
                var row = (startAt + i) % lines.Length;
                var at = lines[row].IndexOf(search.Text, StringComparison.OrdinalIgnoreCase);
                if (at < 0) continue;
                startAt = (row + 1) % lines.Length;
                var position = offsets[row] + at;
                var match = editor.Document.GetRange(position, position + search.Text.Length);
                match.ScrollIntoView(PointOptions.Start);
                editor.Document.Selection.SetRange(match.StartPosition, match.EndPosition);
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
        editor.Loaded += InitializeEditor;
        _content.Children.Add(editor);

        void InitializeEditor(object sender, RoutedEventArgs args)
        {
            editor.Loaded -= InitializeEditor;
            try
            {
                var document = editor.Document;
                document.SetText(TextSetOptions.None, numbered.ToString());
                if (_file.Line is not { } first) return;
                if (first < 1 || first > lines.Length)
                {
                    feedback.Text = $"Line {first} is outside the available preview.";
                    return;
                }
                var last = Math.Clamp(_file.EndLine ?? first, first, lines.Length);
                var lineStart = offsets[first - 1] - width - 2;
                var lineEnd = offsets[last - 1] + lines[last - 1].Length;
                var range = document.GetRange(lineStart, lineEnd);
                range.CharacterFormat.BackgroundColor = Windows.UI.Color.FromArgb(255, 105, 76, 25);
                range.CharacterFormat.ForegroundColor = Windows.UI.Color.FromArgb(255, 255, 244, 215);
                var columnOffset = Math.Clamp((_file.Column ?? 1) - 1, 0, lines[first - 1].Length);
                var anchor = offsets[first - 1] + columnOffset;
                document.GetRange(anchor, anchor).ScrollIntoView(PointOptions.Start);
            }
            catch (Exception error) when (error is InvalidOperationException or System.Runtime.InteropServices.COMException)
            {
                feedback.Text = "The file could not be displayed in the preview.";
            }
        }
    }
}
