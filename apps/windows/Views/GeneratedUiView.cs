using System.Text.Json.Nodes;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace Hermes.Views;

/// <summary>Interactive cards the agent generates. WebView2 rendering lands in phase 4; for now a quiet placeholder.</summary>
public sealed class GeneratedUiView : UserControl
{
    public static readonly DependencyProperty SpecProperty = DependencyProperty.Register(
        nameof(Spec), typeof(JsonObject), typeof(GeneratedUiView), new PropertyMetadata(null));

    public JsonObject? Spec
    {
        get => (JsonObject?)GetValue(SpecProperty);
        set => SetValue(SpecProperty, value);
    }

    public GeneratedUiView()
    {
        Content = new Border
        {
            CornerRadius = new CornerRadius(22),
            BorderThickness = new Thickness(1),
            BorderBrush = (Microsoft.UI.Xaml.Media.Brush)Application.Current.Resources["HermesBorderStrong"],
            Padding = new Thickness(20),
            Child = new TextBlock
            {
                Text = "Interactive card",
                Foreground = (Microsoft.UI.Xaml.Media.Brush)Application.Current.Resources["HermesTextDim"],
            },
        };
    }
}
