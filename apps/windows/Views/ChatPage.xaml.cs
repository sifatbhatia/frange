using Hermes.ViewModels;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Navigation;
using Windows.System;
using Windows.UI.Core;

namespace Hermes;

public sealed partial class ChatPage : Page
{
    public ChatViewModel ViewModel { get; private set; } = null!;

    // Follow the newest line while the user is at the bottom; stop following once they scroll up.
    private bool _stick = true;

    public ChatPage()
    {
        InitializeComponent();
    }

    protected override async void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        ViewModel = new ChatViewModel(App.Bridge!);
        Bindings.Update();
        ViewModel.Updated += OnUpdated;
        await ViewModel.InitAsync();
        Input.Focus(Microsoft.UI.Xaml.FocusState.Programmatic);
    }

    private void OnUpdated()
    {
        if (!_stick) return;
        DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, () => Scroller.ChangeView(null, Scroller.ScrollableHeight, null, true));
    }

    private void OnViewChanged(object? sender, ScrollViewerViewChangedEventArgs e) =>
        _stick = Scroller.ScrollableHeight - Scroller.VerticalOffset < 120;

    /// <summary>Enter sends; Shift+Enter adds a line.</summary>
    private void OnInputKeyDown(object sender, KeyRoutedEventArgs e)
    {
        if (e.Key != VirtualKey.Enter) return;
        var shift = Microsoft.UI.Input.InputKeyboardSource.GetKeyStateForCurrentThread(VirtualKey.Shift).HasFlag(CoreVirtualKeyStates.Down);
        if (shift) return;
        e.Handled = true;
        if (ViewModel.SendCommand.CanExecute(null)) ViewModel.SendCommand.Execute(null);
    }
}
