using Hermes.Services;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace Hermes.Views;

/// <summary>Renders room message MediaRef attachments inline via MediaView (images, audio, file chips).</summary>
public sealed class RoomAttachmentsPanel : StackPanel
{
    public static readonly DependencyProperty ItemsSourceProperty = DependencyProperty.Register(
        nameof(ItemsSource),
        typeof(IReadOnlyList<MediaRef>),
        typeof(RoomAttachmentsPanel),
        new PropertyMetadata(null, OnItemsChanged));

    public IReadOnlyList<MediaRef>? ItemsSource
    {
        get => (IReadOnlyList<MediaRef>?)GetValue(ItemsSourceProperty);
        set => SetValue(ItemsSourceProperty, value);
    }

    public RoomAttachmentsPanel()
    {
        Spacing = 8;
    }

    private static void OnItemsChanged(DependencyObject d, DependencyPropertyChangedEventArgs e)
    {
        if (d is not RoomAttachmentsPanel panel) return;
        panel.Children.Clear();
        if (e.NewValue is not IReadOnlyList<MediaRef> items) return;
        foreach (var media in items)
        {
            panel.Children.Add(MediaView.Create(media, media.Name));
        }
    }
}
