using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Animation;
using Microsoft.UI.Xaml.Media.Imaging;
using Windows.Foundation;
using Windows.UI.ViewManagement;

namespace Hermes.Views;

/// <summary>Interfrange's original SVG timings, sampled by scripts/render-windows-motion.mjs.
/// Only the transform changes; frames never remeasure the chat or dispatch timer ticks.</summary>
public sealed class BrandMotion : UserControl
{
    public static readonly DependencyProperty IsActiveProperty = DependencyProperty.Register(
        nameof(IsActive), typeof(bool), typeof(BrandMotion), new PropertyMetadata(true, (d, _) => ((BrandMotion)d).Update()));

    public string Kind { get; set; } = "phase";
    public double Size
    {
        get => Width;
        set => Width = Height = Math.Max(16, value);
    }

    public bool IsActive
    {
        get => (bool)GetValue(IsActiveProperty);
        set => SetValue(IsActiveProperty, value);
    }

    private const int Columns = 8;
    private Storyboard? _storyboard;
    private bool _started;
    private static bool _launched;

    public BrandMotion()
    {
        IsTabStop = false;
        IsHitTestVisible = false;
        RegisterPropertyChangedCallback(VisibilityProperty, (_, _) => Update());
        Loaded += (_, _) => Update();
        Unloaded += (_, _) => Stop();
    }

    private void Update()
    {
        if (!IsLoaded || !IsActive || Visibility != Visibility.Visible)
        {
            Stop();
            return;
        }
        if (_started) return;
        _started = true;
        var launch = Kind == "launch";
        if ((launch && _launched) || !new UISettings().AnimationsEnabled)
        {
            Rest();
            return;
        }
        var (count, ms) = Kind switch
        {
            "launch" => (64, 2060),
            "opening" => (80, 2480),
            _ => (88, 2800),
        };
        var transform = new TranslateTransform();
        var sheet = new Image
        {
            Width = Width * Columns,
            Height = Height * count / Columns,
            RenderTransform = transform,
            Stretch = Stretch.Fill,
        };
        Content = new Canvas
        {
            Width = Width, Height = Height,
            Clip = new RectangleGeometry { Rect = new Rect(0, 0, Width, Height) },
            Children = { sheet },
        };
        var story = _storyboard = new Storyboard { Duration = TimeSpan.FromMilliseconds(ms) };
        if (!launch) story.RepeatBehavior = RepeatBehavior.Forever;
        foreach (var axis in new[] { "X", "Y" })
        {
            var frames = new DoubleAnimationUsingKeyFrames { Duration = story.Duration };
            for (int i = 0; i < count; i++)
            {
                if (axis == "Y" && i % Columns != 0) continue;
                frames.KeyFrames.Add(new DiscreteDoubleKeyFrame
                {
                    KeyTime = KeyTime.FromTimeSpan(TimeSpan.FromMilliseconds(ms * (double)i / count)),
                    Value = axis == "X" ? -(i % Columns) * Width : -(i / Columns) * Height,
                });
            }
            Storyboard.SetTarget(frames, transform);
            Storyboard.SetTargetProperty(frames, axis);
            story.Children.Add(frames);
        }
        sheet.ImageOpened += (_, _) =>
        {
            if (story != _storyboard) return;
            if (launch) _launched = true;
            story.Begin();
        };
        sheet.ImageFailed += (_, _) => { if (story == _storyboard) Rest(); };
        sheet.Source = new BitmapImage(new Uri($"ms-appx:///Assets/Brand/{Kind}-frames.png"));
    }

    private void Rest()
    {
        var launch = Kind == "launch";
        var name = launch ? "lockup-horizontal" : "emblem";
        Content = new Image
        {
            Width = launch ? Width * 0.884 : Kind == "opening" ? Width * 0.72 : Width,
            Stretch = Stretch.Uniform,
            Source = new SvgImageSource(new Uri($"ms-appx:///Assets/Brand/{name}.svg")),
        };
    }

    private void Stop()
    {
        _storyboard?.Stop();
        _storyboard = null;
        _started = false;
        Content = null;
    }
}
