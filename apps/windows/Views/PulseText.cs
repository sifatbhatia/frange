using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Animation;
using Windows.UI.ViewManagement;

namespace Hermes.Views;

/// <summary>
/// A dim line of text that breathes while something is happening (state indication).
/// Holds still when Windows has animations turned off.
/// </summary>
public sealed class PulseText : UserControl
{
    public static readonly DependencyProperty TextProperty = DependencyProperty.Register(
        nameof(Text), typeof(string), typeof(PulseText), new PropertyMetadata("", (d, _) => ((PulseText)d)._label.Text = ((PulseText)d).Text));

    public static readonly DependencyProperty IsPulsingProperty = DependencyProperty.Register(
        nameof(IsPulsing), typeof(bool), typeof(PulseText), new PropertyMetadata(false, (d, _) => ((PulseText)d).Update()));

    public string Text
    {
        get => (string)GetValue(TextProperty);
        set => SetValue(TextProperty, value);
    }

    public bool IsPulsing
    {
        get => (bool)GetValue(IsPulsingProperty);
        set => SetValue(IsPulsingProperty, value);
    }

    private readonly TextBlock _label = new()
    {
        FontSize = 15,
        Foreground = (Brush)Application.Current.Resources["HermesTextDim"],
    };

    private Storyboard? _storyboard;

    public PulseText()
    {
        Content = _label;
        Loaded += (_, _) => Update();
        Unloaded += (_, _) => Stop();
    }

    private void Update()
    {
        if (IsLoaded && IsPulsing && new UISettings().AnimationsEnabled) Start();
        else Stop();
    }

    private void Start()
    {
        if (_storyboard is not null) return;
        var fade = new DoubleAnimation
        {
            From = 1,
            To = 0.45,
            Duration = new Duration(TimeSpan.FromMilliseconds(700)), // one half of the 1400 ms working pulse
            AutoReverse = true,
            RepeatBehavior = RepeatBehavior.Forever,
            EasingFunction = new QuadraticEase { EasingMode = EasingMode.EaseInOut },
        };
        Storyboard.SetTarget(fade, _label);
        Storyboard.SetTargetProperty(fade, "Opacity");
        _storyboard = new Storyboard();
        _storyboard.Children.Add(fade);
        _storyboard.Begin();
    }

    private void Stop()
    {
        _storyboard?.Stop();
        _storyboard = null;
        _label.Opacity = 1;
    }
}
