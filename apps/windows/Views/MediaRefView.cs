using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Hermes.Services;

namespace Hermes.Views;

/// <summary>
/// XAML host for one <see cref="MediaRef"/>: builds the matching <see cref="MediaView"/>
/// (inline image, compact audio player, file chip) when the ref is set, so ItemsControl
/// templates — the sent-media rows on user messages — can render media declaratively.
/// </summary>
public sealed class MediaRefView : ContentControl
{
    public static readonly DependencyProperty MediaProperty = DependencyProperty.Register(
        nameof(Media), typeof(MediaRef), typeof(MediaRefView),
        new PropertyMetadata(null, (d, _) => ((MediaRefView)d).Rebuild()));

    public MediaRef? Media
    {
        get => (MediaRef?)GetValue(MediaProperty);
        set => SetValue(MediaProperty, value);
    }

    private void Rebuild()
    {
        Content = Media is { } media ? MediaView.Create(media, media.Name) : null;
    }
}
