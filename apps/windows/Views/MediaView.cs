using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using Windows.Media.Core;
using Windows.Media.Playback;
using Windows.Storage.Streams;
using System.Runtime.InteropServices.WindowsRuntime;
using Windows.System;
using Hermes.Services;

namespace Hermes.Views;

/// <summary>
/// <c>frange-media:</c> blocks: images render inline (tap → full-window viewer),
/// audio gets a compact player row, everything else a name · size chip with
/// Open / Save. Fetches go through <see cref="MediaService"/> (bearer authed,
/// cached per id). Failures are one quiet line.
/// </summary>
public static class MediaView
{
    private static Brush Res(string key) => (Brush)Application.Current.Resources[key];

    public static UIElement Create(MediaRef media, string label)
    {
        if (media.IsImage) return ImageBlock(media, label);
        if (media.IsAudio) return AudioRow(media);
        return FileChip(media);
    }

    private static TextBlock ErrorLine(MediaRef media) => new()
    {
        Text = $"Couldn't load {media.Name}",
        FontFamily = new FontFamily("Cascadia Mono, Consolas"),
        FontSize = 13,
        Foreground = Res("HermesTextFaint"),
    };

    private static Button Action(string label)
    {
        var button = new Button
        {
            Content = label,
            Style = (Style)Application.Current.Resources["QuietButtonStyle"],
            Foreground = Res("HermesLink"),
            FontSize = 13,
            Padding = new Thickness(6, 2, 6, 2),
        };
        return button;
    }

    // ── image ────────────────────────────────────────────────────────────────

    private static UIElement ImageBlock(MediaRef media, string label)
    {
        var host = new StackPanel { Spacing = 6 };
        var spinner = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 10,
            Children = { new BlocksSpinner { Size = 14 } },
        };
        host.Children.Add(spinner);
        var image = new Image { Stretch = Stretch.Uniform, MaxHeight = 480 };
        var frame = new Border
        {
            CornerRadius = new CornerRadius(10),
            BorderBrush = Res("HermesBorder"),
            BorderThickness = new Thickness(1),
            Background = Res("HermesBg"),
            Child = image,
            Visibility = Visibility.Collapsed,
        };
        host.Children.Add(frame);

        _ = Load();
        async Task Load()
        {
            var bytes = await MediaService.BytesAsync(media);
            if (bytes is null)
            {
                host.Children.Clear();
                host.Children.Add(ErrorLine(media));
                return;
            }
            var bmp = new BitmapImage();
            try
            {
                using var stream = new InMemoryRandomAccessStream();
                await stream.WriteAsync(bytes.AsBuffer());
                stream.Seek(0);
                await bmp.SetSourceAsync(stream);
            }
            catch
            {
                // Unsupported or invalid image data can still be saved or opened.
                host.Children.Clear();
                host.Children.Add(FileChip(media));
                return;
            }
            image.Source = bmp;
            frame.Visibility = Visibility.Visible;
            host.Children.Remove(spinner);
            host.Children.Add(new TextBlock
            {
                Text = $"{label} · {media.SizeLabel}",
                FontFamily = new FontFamily("Cascadia Mono, Consolas"),
                FontSize = 12,
                Foreground = Res("HermesTextFaint"),
            });
            frame.Tapped += (_, e) =>
            {
                OpenViewer(media, bmp, frame.XamlRoot);
                e.Handled = true;
            };
        }
        return host;
    }

    /// Full-window overlay: zoomable image on a dark canvas, top bar with
    /// name + Save + Open + Close. Esc or Close dismisses it.
    private static void OpenViewer(MediaRef media, BitmapSource bitmap, XamlRoot root)
    {
        var popup = new Popup { XamlRoot = root };
        var grid = new Grid { Background = new SolidColorBrush(Windows.UI.Color.FromArgb(0xFF, 0x0D, 0x0C, 0x0B)) };
        grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        void Close() { popup.IsOpen = false; }

        // Actions hug the left: the window caption buttons own the top-right.
        var bar = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 4,
            Margin = new Thickness(14, 10, 140, 10),
        };
        bar.Children.Add(new TextBlock
        {
            Text = media.Name,
            FontFamily = new FontFamily("Cascadia Mono, Consolas"),
            FontSize = 13,
            Foreground = Res("HermesTextDim"),
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(0, 0, 14, 0),
        });
        var save = Action("Save");
        var open = Action("Open");
        var close = Action("Close");
        bar.Children.Add(save);
        bar.Children.Add(open);
        bar.Children.Add(close);
        grid.Children.Add(bar);

        var viewer = new ScrollViewer
        {
            ZoomMode = ZoomMode.Enabled,
            MinZoomFactor = 0.5f,
            MaxZoomFactor = 8f,
            HorizontalScrollBarVisibility = ScrollBarVisibility.Auto,
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            Content = new Image { Source = bitmap, Stretch = Stretch.Uniform },
        };
        Grid.SetRow(viewer, 1);
        grid.Children.Add(viewer);

        save.Click += async (_, _) => { await MediaService.SaveAsAsync(media); };
        open.Click += async (_, _) => { await MediaService.OpenAsync(media); };
        close.Click += (_, _) => Close();
        grid.KeyDown += (_, e) => { if (e.Key == VirtualKey.Escape) { Close(); e.Handled = true; } };
        var esc = new KeyboardAccelerator { Key = VirtualKey.Escape };
        esc.Invoked += (_, a) => { Close(); a.Handled = true; };
        grid.KeyboardAccelerators.Add(esc);

        // Size the overlay to the window whenever the host size is known.
        grid.Width = root.Size.Width;
        grid.Height = root.Size.Height;
        root.Changed += (_, _) => { grid.Width = root.Size.Width; grid.Height = root.Size.Height; };

        popup.Child = grid;
        popup.IsOpen = true;
        // Keyboard focus must land inside the popup or Esc goes to the composer.
        close.Focus(FocusState.Programmatic);
    }

    // ── audio ────────────────────────────────────────────────────────────────

    private static UIElement AudioRow(MediaRef media)
    {
        var play = Action("▶");
        var time = new TextBlock
        {
            Text = "--:-- / --:--",
            FontFamily = new FontFamily("Cascadia Mono, Consolas"),
            FontSize = 12,
            Foreground = Res("HermesTextDim"),
            VerticalAlignment = VerticalAlignment.Center,
        };
        var slider = new Slider { Minimum = 0, Maximum = 1, StepFrequency = 0.001, VerticalAlignment = VerticalAlignment.Center };
        var grid = new Grid { ColumnSpacing = 12, Padding = new Thickness(12, 6, 12, 6) };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        Grid.SetColumn(slider, 1);
        Grid.SetColumn(time, 2);
        grid.Children.Add(play);
        grid.Children.Add(slider);
        grid.Children.Add(time);
        var card = new Border
        {
            Background = Res("HermesBg"),
            BorderBrush = Res("HermesBorder"),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(10),
            Child = grid,
        };
        var host = new StackPanel { Children = { card } };

        MediaPlayer? player = null;
        var timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(500) };
        var seeking = false;

        static string Fmt(TimeSpan t) => t.TotalSeconds < 0 ? "--:--" : $"{(int)t.TotalMinutes}:{t.Seconds:D2}";

        void Refresh()
        {
            if (player is null) return;
            var session = player.PlaybackSession;
            if (!seeking && session.NaturalDuration.TotalMilliseconds > 0)
            {
                slider.Maximum = session.NaturalDuration.TotalMilliseconds;
                slider.Value = session.Position.TotalMilliseconds;
            }
            time.Text = $"{Fmt(session.Position)} / {Fmt(session.NaturalDuration)}";
            if (session.PlaybackState != MediaPlaybackState.Playing) play.Content = "▶";
        }
        timer.Tick += (_, _) => Refresh();

        slider.PointerPressed += (_, _) => seeking = true;
        slider.PointerReleased += (_, _) =>
        {
            seeking = false;
            if (player is not null)
                player.PlaybackSession.Position = TimeSpan.FromMilliseconds(slider.Value);
        };

        var failed = false;
        play.Click += async (_, _) =>
        {
            if (failed) return;
            if (player is null)
            {
                var file = await MediaService.FileAsync(media);
                if (file is null)
                {
                    failed = true;
                    host.Children.Clear();
                    host.Children.Add(ErrorLine(media));
                    return;
                }
                player = new MediaPlayer();
                player.Source = MediaSource.CreateFromStorageFile(file);
                player.MediaEnded += (_, _) =>
                {
                    play.Content = "▶";
                    timer.Stop();
                };
            }
            if (player.PlaybackSession.PlaybackState == MediaPlaybackState.Playing)
            {
                player.Pause();
                play.Content = "▶";
                timer.Stop();
            }
            else
            {
                player.Play();
                play.Content = "❚❚";
                timer.Start();
            }
        };
        card.Unloaded += (_, _) =>
        {
            timer.Stop();
            player?.Dispose();
            player = null;
        };
        return host;
    }

    // ── generic file chip ────────────────────────────────────────────────────

    private static UIElement FileChip(MediaRef media)
    {
        var notice = new TextBlock
        {
            FontFamily = new FontFamily("Cascadia Mono, Consolas"),
            FontSize = 12,
            Foreground = Res("HermesTextFaint"),
            VerticalAlignment = VerticalAlignment.Center,
            Visibility = Visibility.Collapsed,
        };
        var open = Action("Open");
        var save = Action("Save");
        var name = new TextBlock
        {
            Text = media.Name + (media.Size >= 0 ? $" · {media.SizeLabel}" : ""),
            FontFamily = new FontFamily("Cascadia Mono, Consolas"),
            FontSize = 13,
            Foreground = Res("HermesTextDim"),
            VerticalAlignment = VerticalAlignment.Center,
            TextTrimming = TextTrimming.CharacterEllipsis,
        };
        var grid = new Grid { ColumnSpacing = 10, Padding = new Thickness(12, 6, 12, 6) };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        Grid.SetColumn(notice, 1);
        Grid.SetColumn(open, 2);
        Grid.SetColumn(save, 3);
        grid.Children.Add(name);
        grid.Children.Add(notice);
        grid.Children.Add(open);
        grid.Children.Add(save);
        var card = new Border
        {
            Background = Res("HermesBg"),
            BorderBrush = Res("HermesBorder"),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(10),
            Child = grid,
        };

        var busy = false;
        open.Click += async (_, _) =>
        {
            if (busy) return;
            busy = true;
            var ok = await MediaService.OpenAsync(media);
            if (!ok) { notice.Text = $"Couldn't open {media.Name}"; notice.Visibility = Visibility.Visible; }
            busy = false;
        };
        save.Click += async (_, _) =>
        {
            var ok = await MediaService.SaveAsAsync(media);
            notice.Text = ok ? "Saved" : "Save failed";
            notice.Visibility = Visibility.Visible;
        };
        return card;
    }
}
