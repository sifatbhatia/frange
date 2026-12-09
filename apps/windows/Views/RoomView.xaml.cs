using System.IO;
using System.Runtime.InteropServices.WindowsRuntime;
using Hermes.Models;
using Hermes.Services;
using Hermes.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Windows.ApplicationModel.DataTransfer;
using Windows.Graphics.Imaging;
using Windows.Storage;
using Windows.Storage.Pickers;
using Windows.Storage.Streams;
using Windows.System;
using Windows.UI.Core;

namespace Hermes.Views;

/// <summary>The full multi-party room surface, hosted inside the chat shell so its sidebar row stays selected.</summary>
public sealed partial class RoomView : UserControl
{
    public RoomViewModel ViewModel { get; private set; } = null!;
    public event RoutedEventHandler? SidebarToggleRequested;

    public void SetShowSidebarButton(bool show) =>
        ShowSidebarButton.Visibility = show ? Visibility.Visible : Visibility.Collapsed;

    private void OnShowSidebar(object sender, RoutedEventArgs e) =>
        SidebarToggleRequested?.Invoke(this, e);

    private async void OnAttach(object sender, RoutedEventArgs e)
    {
        if (ViewModel is null) return;
        var picker = new FileOpenPicker();
        WinRT.Interop.InitializeWithWindow.Initialize(picker, App.WindowHandle);
        picker.FileTypeFilter.Add("*");
        var files = await picker.PickMultipleFilesAsync();
        if (files is null) return;
        foreach (var file in files)
        {
            try
            {
                var bytes = await File.ReadAllBytesAsync(file.Path);
                var mime = string.IsNullOrEmpty(file.ContentType) ? "application/octet-stream" : file.ContentType;
                ViewModel.AddAttachment(file.Name, mime, bytes);
            }
            catch (Exception ex)
            {
                ViewModel.Error = $"Couldn’t read {file.Name} — {ex.Message}";
            }
        }
    }

    private void OnRemoveAttachment(object sender, RoutedEventArgs e)
    {
        if (ViewModel is not null && sender is FrameworkElement { DataContext: PendingRoomAttachment item })
            ViewModel.RemoveAttachment(item);
    }

    private void OnRoutingClick(object sender, RoutedEventArgs e)
    {
        if (ViewModel is null || sender is not FrameworkElement anchor) return;
        var flyout = new MenuFlyout();
        var auto = new MenuFlyoutItem { Text = "Auto (smart pick)" };
        auto.Click += async (_, _) => await ViewModel.SetRoutingAsync("auto", null);
        flyout.Items.Add(auto);
        var everyone = new MenuFlyoutItem { Text = "Everyone (all reply)" };
        everyone.Click += async (_, _) => await ViewModel.SetRoutingAsync("everyone", null);
        flyout.Items.Add(everyone);
        foreach (var member in ViewModel.Room.Members ?? [])
        {
            if (string.IsNullOrWhiteSpace(member.MemberId)) continue;
            var handle = member.Handle ?? member.Profile ?? member.MemberId;
            var mid = member.MemberId;
            var item = new MenuFlyoutItem { Text = $"Lead: @{handle}" };
            item.Click += async (_, _) => await ViewModel.SetRoutingAsync("lead", mid);
            flyout.Items.Add(item);
        }
        flyout.ShowAt(anchor);
    }

    private bool _stick = true;
    private bool _programmaticScroll;
    private bool _initialAnchorPending = true;
    private double? _prependExtent;
    private double _prependOffset;

    public RoomView()
    {
        InitializeComponent();
        Unloaded += (_, _) => Close();
    }

    public void Open(RoomSummary room, RoomsService rooms)
    {
        if (ViewModel is not null && ViewModel.RoomId == room.StableId)
        {
            Input.Focus(FocusState.Programmatic);
            return;
        }
        Close();
        ViewModel = new RoomViewModel(rooms, room);
        ViewModel.Updated += OnModelUpdated;
        ViewModel.DraftReplaced += OnDraftReplaced;
        _stick = true;
        _initialAnchorPending = true;
        _prependExtent = null;
        Bindings.Update();
        ViewModel.Start();
        DispatcherQueue.TryEnqueue(() => Input.Focus(FocusState.Programmatic));
    }

    public void Close()
    {
        if (ViewModel is null) return;
        ViewModel.Updated -= OnModelUpdated;
        ViewModel.DraftReplaced -= OnDraftReplaced;
        ViewModel.Close();
        ViewModel = null!;
    }

    private void OnScrollerSizeChanged(object sender, SizeChangedEventArgs e) =>
        TranscriptColumn.Width = Math.Min(828, e.NewSize.Width);

    private void OnModelUpdated()
    {
        DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, () =>
        {
            if (_prependExtent is { } oldExtent)
            {
                var delta = Scroller.ExtentHeight - oldExtent;
                if (delta > 0) Scroller.ChangeView(null, _prependOffset + delta, null, true);
                _prependExtent = null;
                return;
            }
            if (_stick) ScrollToBottom();
        });
    }

    private void ScrollToBottom()
    {
        _programmaticScroll = true;
        Scroller.ChangeView(null, Scroller.ScrollableHeight, null, true);
        _initialAnchorPending = false;
    }

    private void OnScrollerLayoutUpdated(object? sender, object e)
    {
        // ItemsControl layout can finish after the row publication that asked for bottom anchoring.
        // While the user is pinned, keep the tail attached as markdown measure settles.
        if (_stick && Scroller.ScrollableHeight > 0) ScrollToBottom();
    }

    private void OnViewChanged(object? sender, ScrollViewerViewChangedEventArgs e)
    {
        if (_initialAnchorPending && Scroller.VerticalOffset == 0) return;
        if (_programmaticScroll)
        {
            if (!e.IsIntermediate) _programmaticScroll = false;
        }
        else _stick = Scroller.ScrollableHeight - Scroller.VerticalOffset < 120;
        if (ViewModel is null || !ViewModel.CanLoadOlder || Scroller.VerticalOffset >= 40 || Scroller.ScrollableHeight <= 0) return;
        _prependExtent = Scroller.ExtentHeight;
        _prependOffset = Scroller.VerticalOffset;
        ViewModel.LoadOlder();
    }

    private void OnInputTextChanged(object sender, TextChangedEventArgs e)
    {
        ViewModel?.UpdateMentionSuggestions(Input.SelectionStart, Input.SelectionLength);
    }

    private void OnInputSelectionChanged(object sender, RoutedEventArgs e)
    {
        ViewModel?.UpdateMentionSuggestions(Input.SelectionStart, Input.SelectionLength);
    }

    private void OnDraftReplaced(int caret)
    {
        DispatcherQueue.TryEnqueue(() =>
        {
            Input.Focus(FocusState.Programmatic);
            Input.SelectionStart = Math.Min(caret, Input.Text.Length);
            Input.SelectionLength = 0;
        });
    }

    /// <summary>Enter sends; Shift+Enter adds a line. Tab accepts the first mention completion. Ctrl+V attaches pasted images/files.</summary>
    private async void OnInputKeyDown(object sender, KeyRoutedEventArgs e)
    {
        if (ViewModel is null) return;
        if (e.Key == VirtualKey.V)
        {
            var ctrl = Microsoft.UI.Input.InputKeyboardSource.GetKeyStateForCurrentThread(VirtualKey.Control).HasFlag(CoreVirtualKeyStates.Down);
            if (ctrl && await TryPasteClipboardAttachmentAsync())
            {
                e.Handled = true;
                return;
            }
        }
        if (e.Key == VirtualKey.Tab && ViewModel.MentionSuggestions.Count > 0)
        {
            e.Handled = true;
            ViewModel.ApplyMention(ViewModel.MentionSuggestions[0]);
            return;
        }
        if (e.Key != VirtualKey.Enter) return;
        var shift = Microsoft.UI.Input.InputKeyboardSource.GetKeyStateForCurrentThread(VirtualKey.Shift).HasFlag(CoreVirtualKeyStates.Down);
        if (shift) return;
        e.Handled = true;
        if (ViewModel.SendCommand.CanExecute(null)) ViewModel.SendCommand.Execute(null);
    }

    private async Task<bool> TryPasteClipboardAttachmentAsync()
    {
        if (ViewModel is null) return false;
        try
        {
            var data = Clipboard.GetContent();
            if (data.Contains(StandardDataFormats.StorageItems))
            {
                var items = await data.GetStorageItemsAsync();
                var attached = false;
                foreach (var item in items)
                {
                    if (item is StorageFile file)
                    {
                        var bytes = await File.ReadAllBytesAsync(file.Path);
                        var mime = string.IsNullOrEmpty(file.ContentType) ? "application/octet-stream" : file.ContentType;
                        ViewModel.AddAttachment(file.Name, mime, bytes);
                        attached = true;
                    }
                }
                if (attached) return true;
            }
            if (data.Contains(StandardDataFormats.Bitmap))
            {
                var bmpRef = await data.GetBitmapAsync();
                using var srcStream = await bmpRef.OpenReadAsync();
                var decoder = await BitmapDecoder.CreateAsync(srcStream);
                using var pixelBmp = await decoder.GetSoftwareBitmapAsync();
                using var outStream = new InMemoryRandomAccessStream();
                var encoder = await BitmapEncoder.CreateAsync(BitmapEncoder.PngEncoderId, outStream);
                encoder.SetSoftwareBitmap(pixelBmp);
                await encoder.FlushAsync();
                var bytes = new byte[outStream.Size];
                outStream.Seek(0);
                await outStream.ReadAsync(bytes.AsBuffer(), (uint)bytes.Length, InputStreamOptions.None);
                ViewModel.AddAttachment($"clipboard-{DateTime.Now:HHmmss}.png", "image/png", bytes);
                return true;
            }
        }
        catch (Exception ex)
        {
            ViewModel.Error = $"Couldn't paste attachment: {ex.Message}";
        }
        return false;
    }
}
