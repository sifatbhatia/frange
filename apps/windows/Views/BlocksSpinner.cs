using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Animation;
using Microsoft.UI.Xaml.Shapes;
using Windows.UI.ViewManagement;

namespace Hermes.Views;

/// <summary>
/// Nine blocks shrinking and growing in a diagonal sweep across a 3x3 grid (the "Blocks" loader from loading.dev,
/// MIT). Tinted with the app's accent. Holds still, at rest, when Windows animations are off.
/// </summary>
public sealed class BlocksSpinner : UserControl
{
    private const int CycleMs = 1400;
    private const int StepMs = 130;

    public static readonly DependencyProperty SizeProperty = DependencyProperty.Register(
        nameof(Size), typeof(double), typeof(BlocksSpinner), new PropertyMetadata(18d, (d, _) => ((BlocksSpinner)d).Build()));

    public static readonly DependencyProperty IsActiveProperty = DependencyProperty.Register(
        nameof(IsActive), typeof(bool), typeof(BlocksSpinner), new PropertyMetadata(true, (d, _) => ((BlocksSpinner)d).Update()));

    public double Size
    {
        get => (double)GetValue(SizeProperty);
        set => SetValue(SizeProperty, value);
    }

    public bool IsActive
    {
        get => (bool)GetValue(IsActiveProperty);
        set => SetValue(IsActiveProperty, value);
    }

    private readonly Grid _grid = new() { HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
    private readonly List<ScaleTransform> _scales = [];
    private Storyboard? _storyboard;

    public BlocksSpinner()
    {
        Content = _grid;
        IsTabStop = false;
        Loaded += (_, _) => Update();
        Unloaded += (_, _) => Stop();
        Build();
    }

    private void Build()
    {
        Stop();
        _grid.Children.Clear();
        _grid.RowDefinitions.Clear();
        _grid.ColumnDefinitions.Clear();
        _scales.Clear();

        var size = Size;
        var gap = Math.Max(1, size * 0.1);
        var block = (size - gap * 2) / 3;
        _grid.Width = _grid.Height = size;
        for (var i = 0; i < 3; i++)
        {
            _grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(block + (i < 2 ? gap : 0)) });
            _grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(block + (i < 2 ? gap : 0)) });
        }

        var tint = (Brush)Application.Current.Resources["HermesLink"];
        for (var i = 0; i < 9; i++)
        {
            var scale = new ScaleTransform { ScaleX = 1, ScaleY = 1 };
            var rect = new Rectangle
            {
                Width = block,
                Height = block,
                RadiusX = block * 0.22,
                RadiusY = block * 0.22,
                Fill = tint,
                HorizontalAlignment = HorizontalAlignment.Left,
                VerticalAlignment = VerticalAlignment.Top,
                RenderTransform = scale,
                RenderTransformOrigin = new Windows.Foundation.Point(0.5, 0.5),
            };
            Grid.SetRow(rect, i / 3);
            Grid.SetColumn(rect, i % 3);
            _grid.Children.Add(rect);
            _scales.Add(scale);
        }
        Update();
    }

    private void Update()
    {
        if (IsLoaded && IsActive && new UISettings().AnimationsEnabled) Start();
        else Stop();
    }

    private void Start()
    {
        if (_storyboard is not null || _scales.Count == 0) return;
        var story = new Storyboard();
        for (var i = 0; i < 9; i++)
        {
            // Diagonal sweep: a block starts shrinking after the ones above and to the left of it.
            var delay = (i / 3 + i % 3) * StepMs;
            foreach (var axis in new[] { "ScaleX", "ScaleY" })
            {
                var frames = new DoubleAnimationUsingKeyFrames { Duration = new Duration(TimeSpan.FromMilliseconds(CycleMs)), RepeatBehavior = RepeatBehavior.Forever };
                frames.KeyFrames.Add(new LinearDoubleKeyFrame { KeyTime = KeyTime.FromTimeSpan(TimeSpan.Zero), Value = 1 });
                frames.KeyFrames.Add(new LinearDoubleKeyFrame { KeyTime = KeyTime.FromTimeSpan(TimeSpan.FromMilliseconds(delay)), Value = 1 });
                frames.KeyFrames.Add(new EasingDoubleKeyFrame
                {
                    KeyTime = KeyTime.FromTimeSpan(TimeSpan.FromMilliseconds(delay + 380)),
                    Value = 0.3,
                    EasingFunction = new CubicEase { EasingMode = EasingMode.EaseInOut },
                });
                frames.KeyFrames.Add(new EasingDoubleKeyFrame
                {
                    KeyTime = KeyTime.FromTimeSpan(TimeSpan.FromMilliseconds(delay + 760)),
                    Value = 1,
                    EasingFunction = new CubicEase { EasingMode = EasingMode.EaseInOut },
                });
                frames.KeyFrames.Add(new LinearDoubleKeyFrame { KeyTime = KeyTime.FromTimeSpan(TimeSpan.FromMilliseconds(CycleMs)), Value = 1 });
                Storyboard.SetTarget(frames, _scales[i]);
                Storyboard.SetTargetProperty(frames, axis);
                story.Children.Add(frames);
            }
        }
        _storyboard = story;
        story.Begin();
    }

    private void Stop()
    {
        if (_storyboard is null) return;
        _storyboard.Stop();
        _storyboard = null;
        foreach (var scale in _scales) scale.ScaleX = scale.ScaleY = 1;
    }
}
