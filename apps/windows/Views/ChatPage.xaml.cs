using Hermes.Models;
using Hermes.Services;
using Hermes.ViewModels;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Text.Json.Nodes;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Navigation;
using Windows.ApplicationModel.DataTransfer;
using Windows.Storage;
using Windows.Storage.Pickers;
using Windows.System;
using Windows.UI.Core;

namespace Hermes;

public sealed partial class ChatPage : Page
{
    private void OnTerminalNavigationStarting(WebView2 sender, Microsoft.Web.WebView2.Core.CoreWebView2NavigationStartingEventArgs args)
    {
        var origin = ViewModel?.TerminalUrl;
        if (!Uri.TryCreate(args.Uri, UriKind.Absolute, out var target) || origin is null ||
            target.Scheme != origin.Scheme || target.Host != origin.Host || target.Port != origin.Port || target.AbsolutePath != "/terminal")
            args.Cancel = true;
    }
    private const double WideBreakpoint = 900;

    public ChatViewModel ViewModel { get; private set; } = null!;
    public SidebarViewModel Sidebar { get; private set; } = null!;

    private static string? _pendingBotProfile;
    private static string? _pendingBotTitle;

    /// <summary>Bot details asks the cached chat page to open the existing bot flow when Back lands here.</summary>
    public static void QueueBotOpen(string profile, string title)
    {
        _pendingBotProfile = profile;
        _pendingBotTitle = title;
    }

    public static void ClearTransientHandoffs()
    {
        _pendingBotProfile = null;
        _pendingBotTitle = null;
        Notifications.ClearTransientHandoffs();
    }

    // Follow the newest line while the user is at the bottom; stop following once they scroll up.
    private bool _stick = true;
    private bool _sidebarOpen = true;
    private bool _wide = true;
    private bool _pagingHooked;
    private bool _selectingConversations;
    private bool _deletingConversations;
    private CancellationTokenSource? _pushCts;

    public ChatPage()
    {
        InitializeComponent();
        SizeChanged += OnSizeChanged;
        Views.GeneratedUiView.PromptRequested += text => DispatcherQueue.TryEnqueue(() => ViewModel?.SendPrompt(text));
    }

    protected override async void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        // Coming back from Settings or a bot detail page: nothing to rebuild unless the bridge changed.
        if (ViewModel is not null && ViewModel.Bridge != App.Bridge)
        {
            ClearTransientHandoffs();
            _refreshTimer?.Stop();
            _pushCts?.Cancel();
            _pushCts?.Dispose();
            _pushCts = null;
            Notifications.OpenThread -= OnToastOpenThread;
            ViewModel.Dispose();
        }
        if (ViewModel is not null && ViewModel.Bridge == App.Bridge)
        {
            await ConsumePendingHandoffsAsync();
            await OpenQueuedBotAsync();
            return;
        }

        ViewModel = new ChatViewModel(App.Bridge!);
        Sidebar = new SidebarViewModel(App.Bridge!);
        // An invalid token anywhere means pairing is the only way forward.
        App.Bridge!.Unauthorized += () => DispatcherQueue.TryEnqueue(() =>
        {
            ClearTransientHandoffs();
            Pairing.Clear();
            App.Bridge = null;
            Frame.BackStack.Clear();
            Frame.Navigate(typeof(ConnectPage), "The token isn’t valid any more. Pair again.");
        });
        Bindings.Update();

        ViewModel.Updated += OnUpdated;
        ViewModel.DraftReplaced += () => DispatcherQueue.TryEnqueue(() =>
        {
            Input.Focus(FocusState.Programmatic);
            Input.SelectionStart = Input.Text.Length;
        });
        ViewModel.ModelPickerRequested += () => DispatcherQueue.TryEnqueue(() => OnModelClick(this, new RoutedEventArgs()));
        ViewModel.SessionChanged += id =>
        {
            App.ActiveThreadId = id;
            // A Hermes/agent conversation and a room are mutually exclusive occupants of the main pane.
            CloseRoomSurface();
            Sidebar.SetActive(id);
            _stick = true;
        };
        ViewModel.RunFinished += () => _ = RefreshSidebarAfterRunAsync();
        ViewModel.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(ChatViewModel.IsRunning)) DispatcherQueue.TryEnqueue(SyncRunningDots);
        };
        Notifications.OpenThread += OnToastOpenThread;

        // Phase 3 push SSE (`/api/frange/events`) updates the sidebar immediately; keep a quiet 60s
        // backstop timer for older bridges or dropped sockets.
        _refreshTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(60) };
        _refreshTimer.Tick += (_, _) =>
        {
            // The backstop only polls while the push stream is down; SSE is the primary path.
            if (_sidebarOpen && App.IsActive && !_pushAlive) _ = Sidebar.LoadAsync(isPeriodic: true);
        };
        _refreshTimer.Start();

        _pushCts?.Cancel();
        _pushCts = new CancellationTokenSource();
        _ = RunPushSyncAsync(App.Bridge!, _pushCts.Token);

        await ViewModel.InitAsync();
        await Sidebar.LoadAsync();
        Input.Focus(FocusState.Programmatic);
        HookPaging();
        await ConsumePendingHandoffsAsync();
        await OpenQueuedBotAsync();
    }

    /// <summary>Consume restart and toast handoffs independently, in that order.</summary>
    private async Task ConsumePendingHandoffsAsync()
    {
        if (Notifications.PendingRestartThreadId is { } restartPending)
        {
            Notifications.PendingRestartThreadId = null;
            await ReopenAfterRestartAsync(restartPending);
        }
        if (Notifications.PendingThreadId is { } pending)
        {
            Notifications.PendingThreadId = null;
            await ReopenAfterRestartAsync(pending);
        }
    }

    private bool _pushAlive;

    private async Task RunPushSyncAsync(BridgeClient bridge, CancellationToken ct)
    {
        var backoffMs = 2000;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await foreach (var kind in bridge.StreamPushEventsAsync(ct))
                {
                    _pushAlive = true;
                    backoffMs = 2000;
                    if (App.IsActive && (_sidebarOpen || kind == "sessions"))
                    {
                        DispatcherQueue.TryEnqueue(async () =>
                        {
                            await Sidebar.RefreshKindAsync(kind);
                            if (kind == "sessions" && ViewModel.SessionId is { } id && Sidebar.FindRow(id) is { } row)
                                ViewModel.ThreadTitle = row.Title;
                        });
                    }
                }
            }
            catch (OperationCanceledException)
            {
                return;
            }
            catch
            {
                // Older bridge without /api/frange/events or transient disconnect: back off quietly.
            }
            _pushAlive = false;
            try { await Task.Delay(backoffMs, ct); } catch (OperationCanceledException) { return; }
            backoffMs = Math.Min(backoffMs * 2, 30_000);
        }
    }

    // ----- Layout -----

    private void OnSizeChanged(object sender, SizeChangedEventArgs e)
    {
        var wide = e.NewSize.Width >= WideBreakpoint;
        if (wide == _wide) return;
        _wide = wide;
        SetSidebar(wide);
    }

    private void SetSidebar(bool open)
    {
        _sidebarOpen = open;
        SidebarColumn.Width = open ? new GridLength(264) : new GridLength(0);
        SidebarPane.Visibility = open ? Visibility.Visible : Visibility.Collapsed;
        ShowSidebarButton.Visibility = open ? Visibility.Collapsed : Visibility.Visible;
        RoomSurface.SetShowSidebarButton(!open);
        // Hiding the pane that held focus would drop it out of the page and silence every shortcut; keep it in the composer.
        if (!open && RoomSurface.Visibility != Visibility.Visible) Input.Focus(FocusState.Programmatic);
    }

    private int _titleRefresh;

    /// <summary>
    /// Hermes names a chat in two steps: words from your first message at once, then a short summary from a small
    /// model a second or two after the reply. Look again shortly after each run so the better title appears
    /// without a manual refresh (the reload only touches rows that changed, so it does not flicker).
    /// </summary>
    private async Task RefreshSidebarAfterRunAsync()
    {
        var mine = ++_titleRefresh;
        await Sidebar.LoadAsync();
        // Sidebar rows are keyed by session id; a fresh chat's ThreadId only maps once the run minted a session.
        ViewModel.ThreadTitle ??= Sidebar.FindRow(ViewModel.SessionId ?? ViewModel.ThreadId)?.Title;
        foreach (var wait in new[] { 2500, 5000 })
        {
            await Task.Delay(wait);
            if (mine != _titleRefresh) return;
            await Sidebar.LoadAsync();
            ViewModel.ThreadTitle = Sidebar.FindRow(ViewModel.SessionId ?? ViewModel.ThreadId)?.Title ?? ViewModel.ThreadTitle;
        }
    }

    /// <summary>The only path that opens a bot DM: BotDetailPage navigates back, this page uses the existing flow.</summary>
    private async Task OpenQueuedBotAsync()
    {
        if (!ViewModel.CanChangeThread || _pendingBotProfile is not { } profile) return;
        var title = _pendingBotTitle;
        _pendingBotProfile = null;
        _pendingBotTitle = null;
        CloseRoomSurface();
        ViewModel.ThreadTitle = title ?? ViewModel.ThreadTitle;
        await ViewModel.OpenAsync("bot:" + profile, profile);
        if (!_wide) SetSidebar(false);
        Input.Focus(FocusState.Programmatic);
    }

    /// <summary>A clicked toast activates the window (done by Notifications) and opens that conversation.</summary>
    private void OnToastOpenThread(string threadId)
    {
        DispatcherQueue.TryEnqueue(async () =>
        {
            if (!ViewModel.CanChangeThread) return;
            try
            {
                ViewModel.ThreadTitle = Sidebar.FindRow(threadId)?.Title ?? ViewModel.ThreadTitle;
                await ViewModel.OpenAsync(threadId);
                Input.Focus(FocusState.Programmatic);
            }
            catch (Exception ex) { ViewModel.Error = Errors.Friendly(ex, ViewModel.Bridge); }
        });
    }

    private async Task ReopenAfterRestartAsync(string threadId)
    {
        if (!ViewModel.CanChangeThread) return;
        ViewModel.ThreadTitle = Sidebar.FindRow(threadId)?.Title ?? ViewModel.ThreadTitle;
        var botProfile = threadId.StartsWith("bot:", StringComparison.Ordinal) ? threadId[4..] : null;
        await ViewModel.OpenAsync(threadId, botProfile);
        if (ViewModel.HasError)
            ViewModel.Error = $"Hermes restarted, but the conversation couldn’t reopen. Select it from the conversation list to try again. {ViewModel.Error}";
        Input.Focus(FocusState.Programmatic);
    }

    private DispatcherTimer? _refreshTimer;

    private void SyncRunningDots()
    {
        var ids = new[] { ViewModel.ThreadId, ViewModel.SessionId, Sidebar.ActiveId }.Where(id => id is not null).Cast<string>();
        Sidebar.SetLocalRunning(ids, ViewModel.IsRunning);
    }

    private void OnToggleSidebar(object sender, RoutedEventArgs e) => SetSidebar(!_sidebarOpen);

    // ----- Keyboard -----

    private void OnNewChatAccelerator(KeyboardAccelerator sender, KeyboardAcceleratorInvokedEventArgs args)
    {
        args.Handled = true;
        OnNewChat(sender, new RoutedEventArgs());
    }

    private void OnSearchAccelerator(KeyboardAccelerator sender, KeyboardAcceleratorInvokedEventArgs args)
    {
        args.Handled = true;
        SetSidebar(true);
        SearchBox.Focus(FocusState.Keyboard);
    }

    private void OnToggleAccelerator(KeyboardAccelerator sender, KeyboardAcceleratorInvokedEventArgs args)
    {
        args.Handled = true;
        SetSidebar(!_sidebarOpen);
    }

    /// <summary>Esc stops a running reply. When nothing is running it is left alone so dialogs and menus keep their Esc.</summary>
    private void OnStopAccelerator(KeyboardAccelerator sender, KeyboardAcceleratorInvokedEventArgs args)
    {
        // Escape leaves search first; it must not stop a reply the user was still reading.
        if (SearchBox.FocusState != FocusState.Unfocused)
        {
            args.Handled = true;
            Input.Focus(FocusState.Programmatic);
            return;
        }
        if (_selectingConversations && !_deletingConversations)
        {
            args.Handled = true;
            OnCancelSelection(sender, new RoutedEventArgs());
            return;
        }
        if (RoomSurface.Visibility == Visibility.Visible)
        {
            if (RoomSurface.ViewModel?.Running != true) return;
            args.Handled = true;
            RoomSurface.ViewModel.StopCommand.Execute(null);
            return;
        }
        if (!ViewModel.IsRunning) return;
        args.Handled = true;
        ViewModel.StopCommand.Execute(null);
    }

    // ----- Transcript column -----

    /// <summary>
    /// The reading column is 780 wide plus 24 of padding each side (828), centred, and never wider than the pane.
    /// It is sized explicitly so it lines up with the input below whatever the text inside is.
    /// </summary>
    private void OnScrollerSizeChanged(object sender, SizeChangedEventArgs e) =>
        TranscriptColumn.Width = Math.Min(828, e.NewSize.Width);

    // ----- Transcript scrolling -----

    private void OnUpdated()
    {
        if (!_stick) return;
        DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, () => Scroller.ChangeView(null, Scroller.ScrollableHeight, null, true));
    }

    private void OnViewChanged(object? sender, ScrollViewerViewChangedEventArgs e) =>
        _stick = Scroller.ScrollableHeight - Scroller.VerticalOffset < 120;

    // ----- Sidebar -----

    private void HookPaging()
    {
        if (_pagingHooked) return;
        SessionList.Loaded += (_, _) =>
        {
            if (_pagingHooked || FindScrollViewer(SessionList) is not { } scroller) return;
            _pagingHooked = true;
            scroller.ViewChanged += async (_, _) =>
            {
                if (scroller.ScrollableHeight - scroller.VerticalOffset < 240) await Sidebar.MoreAsync();
            };
        };
    }

    private static ScrollViewer? FindScrollViewer(DependencyObject root)
    {
        for (var i = 0; i < VisualTreeHelper.GetChildrenCount(root); i++)
        {
            var child = VisualTreeHelper.GetChild(root, i);
            if (child is ScrollViewer sv) return sv;
            if (FindScrollViewer(child) is { } found) return found;
        }
        return null;
    }

    private void OpenRoomSurface(RoomSummary room)
    {
        if (room.StableId.Length == 0) return;
        CloseRoomSurface();
        App.ActiveThreadId = null;
        Sidebar.SetActive("room:" + room.StableId);
        RoomSurface.Open(room, Sidebar.Rooms);
        ChatSurface.Visibility = Visibility.Collapsed;
        RoomSurface.Visibility = Visibility.Visible;
        RoomSurface.SetShowSidebarButton(!_sidebarOpen);
        if (!_wide) SetSidebar(false);
    }

    private void CloseRoomSurface()
    {
        if (RoomSurface.Visibility != Visibility.Visible) return;
        RoomSurface.Close();
        RoomSurface.Visibility = Visibility.Collapsed;
        ChatSurface.Visibility = Visibility.Visible;
    }

    private async void OnSidebarHeaderAction(object sender, RoutedEventArgs e)
    {
        if (sender is not FrameworkElement { DataContext: SidebarHeader header } || header.ActionLabel != "+ New room") return;
        try
        {
            var created = await Views.CreateRoomDialog.CreateAsync(XamlRoot, Sidebar.Rooms, Sidebar.SeatableProfiles);
            if (created is null) return;
            await Sidebar.LoadAsync();
            OpenRoomSurface(Sidebar.FindRoom(created.StableId)?.Room ?? created);
        }
        catch (Exception ex) { ViewModel.Error = Errors.Friendly(ex, ViewModel.Bridge); }
    }

    private async void OnSessionClick(object sender, ItemClickEventArgs e)
    {
        if (e.ClickedItem is not SidebarRow row || !ViewModel.CanChangeThread) return;
        if (row.RoomId is not null)
        {
            if (row.Room is not null) OpenRoomSurface(row.Room);
            return;
        }
        if (row.BotProfile is not null)
        {
            Frame.Navigate(typeof(BotDetailPage), new BotDetailNavigation(row.BotProfile, row.Title, row.BotCanonicalId, row));
            return;
        }
        CloseRoomSurface();
        ViewModel.ThreadTitle = row.Title;
        try
        {
            if (row.AgentId is { } agent) await ViewModel.StartAgentAsync(agent, row.Title);
            else await ViewModel.OpenAsync(row.Id);
            if (!_wide) SetSidebar(false);
            Input.Focus(FocusState.Programmatic);
        }
        catch (Exception ex) { ViewModel.Error = Errors.Friendly(ex, ViewModel.Bridge); }
    }

    private void OnSelectConversations(object sender, RoutedEventArgs e)
    {
        _selectingConversations = true;
        Sidebar.SetSelecting(true);
        SessionList.IsItemClickEnabled = false;
        SessionList.SelectionMode = ListViewSelectionMode.Multiple;
        SelectConversationsButton.Visibility = Visibility.Collapsed;
        CancelSelectionButton.Visibility = Visibility.Visible;
        DeleteSelectedButton.Visibility = Visibility.Visible;
        UpdateBulkSelection();
    }

    private void OnCancelSelection(object sender, RoutedEventArgs e)
    {
        if (_deletingConversations) return;
        _selectingConversations = false;
        SessionList.SelectedItems.Clear();
        SessionList.SelectionMode = ListViewSelectionMode.None;
        SessionList.IsItemClickEnabled = true;
        Sidebar.SetSelecting(false);
        SelectConversationsButton.Visibility = Visibility.Visible;
        CancelSelectionButton.Visibility = Visibility.Collapsed;
        DeleteSelectedButton.Visibility = Visibility.Collapsed;
    }

    private void OnBulkSelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (!_selectingConversations) return;
        foreach (var item in e.AddedItems.ToArray())
            if (item is not SidebarRow row || !row.Deletable || IsRowRunning(row)) SessionList.SelectedItems.Remove(item);
        UpdateBulkSelection();
    }

    private void UpdateBulkSelection()
    {
        var count = SessionList.SelectedItems.OfType<SidebarRow>().Count();
        DeleteSelectedButton.Content = $"Delete ({count})";
        DeleteSelectedButton.IsEnabled = count > 0 && !_deletingConversations;
    }

    private async void OnDeleteSelected(object sender, RoutedEventArgs e)
    {
        try
        {
        var rows = SessionList.SelectedItems.OfType<SidebarRow>().Where(row => row.Deletable && !IsRowRunning(row)).ToArray();
        if (rows.Length == 0 || _deletingConversations) return;
        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = $"Delete {rows.Length} conversations?",
            Content = "These conversations are removed from Hermes for good.",
            PrimaryButtonText = "Delete",
            CloseButtonText = "Cancel",
            DefaultButton = ContentDialogButton.None,
            Background = (Brush)Application.Current.Resources["HermesRaised"],
        };
        if (await dialog.ShowAsync() != ContentDialogResult.Primary) return;
        _deletingConversations = true;
        CancelSelectionButton.IsEnabled = false;
        SessionList.IsEnabled = false;
        UpdateBulkSelection();
        var failed = 0;
        foreach (var row in rows)
        {
            try
            {
                if (IsRowRunning(row)) { failed++; continue; }
                await Sidebar.DeleteAsync(row);
                if (row.Id == ViewModel.ThreadId || row.Id == Sidebar.ActiveId) ViewModel.NewChat();
            }
            catch { failed++; }
        }
        _deletingConversations = false;
        CancelSelectionButton.IsEnabled = true;
        SessionList.IsEnabled = true;
        OnCancelSelection(sender, e);
        if (failed > 0) Sidebar.Error = $"Couldn’t delete {failed} conversation(s). Try again.";
        }
        catch (Exception ex)
        {
            _deletingConversations = false;
            CancelSelectionButton.IsEnabled = true;
            SessionList.IsEnabled = true;
            ViewModel.Error = Errors.Friendly(ex, ViewModel.Bridge);
        }
    }

    private void OnNewChat(object sender, RoutedEventArgs e)
    {
        ViewModel.NewChat();
        Input.Focus(FocusState.Programmatic);
    }

    private void OnLoadEarlier(object sender, RoutedEventArgs e) => ViewModel.LoadEarlier();

    /// <summary>Right-click on a history or agent-thread row: the single delete affordance.</summary>
    private void OnSidebarRowRightTapped(object sender, RightTappedRoutedEventArgs e)
    {
        if (sender is not FrameworkElement el || el.DataContext is not SidebarRow row || !row.Deletable) return;
        e.Handled = true;
        var flyout = new MenuFlyout();
        if (Sidebar.CanRename(row))
        {
            var rename = new MenuFlyoutItem { Text = "Rename conversation" };
            rename.Click += async (_, _) => await RenameConversationAsync(row);
            flyout.Items.Add(rename);
        }
        var item = new MenuFlyoutItem
        {
            Text = "Delete conversation",
            Foreground = (Brush)Application.Current.Resources["HermesError"],
            IsEnabled = !IsRowRunning(row),
        };
        item.Click += async (_, _) => await DeleteConversationAsync(row);
        flyout.Items.Add(item);
        flyout.ShowAt(el, e.GetPosition(el));
    }

    /// <summary>Delete key on a focused sidebar row.</summary>
    private async void OnSessionListKeyDown(object sender, KeyRoutedEventArgs e)
    {
        try
        {
        if (e.Key != VirtualKey.Delete) return;
        if (FocusManager.GetFocusedElement(XamlRoot) is not DependencyObject focused) return;
        for (DependencyObject? d = focused; d is not null; d = VisualTreeHelper.GetParent(d))
        {
            if (d is ListViewItem item && item.Content is SidebarRow row && row.Deletable && !IsRowRunning(row))
            {
                e.Handled = true;
                await DeleteConversationAsync(row);
                return;
            }
        }
        }
        catch (Exception ex) { ViewModel.Error = Errors.Friendly(ex, ViewModel.Bridge); }
    }

    private bool IsRowRunning(SidebarRow row) => ViewModel.IsRunning && (row.Id == ViewModel.ThreadId || row.Id == Sidebar.ActiveId);

    private async Task RenameConversationAsync(SidebarRow row)
    {
        JsonNode snapshot;
        try { snapshot = await ViewModel.Bridge.RenameSnapshotAsync(row.Id); }
        catch (Exception ex) { ViewModel.Error = $"Couldn’t prepare rename. {Errors.Friendly(ex, ViewModel.Bridge)}"; return; }
        var revision = snapshot["revision"]?.GetValue<int>();
        if (revision is null) { ViewModel.Error = "Couldn’t read the conversation revision. Try again."; return; }
        var input = new TextBox { Text = snapshot["title"]?.GetValue<string>() is { Length: > 0 } existing ? existing : row.Title, MaxLength = 200, Header = "Conversation name" };
        var message = new TextBlock { TextWrapping = TextWrapping.Wrap, Foreground = (Brush)Application.Current.Resources["HermesError"] };
        var content = new StackPanel { Spacing = 8 };
        content.Children.Add(input);
        content.Children.Add(message);
        var dialog = new ContentDialog { XamlRoot = XamlRoot, Title = "Rename conversation", Content = content,
            PrimaryButtonText = "Save", SecondaryButtonText = "Refresh", CloseButtonText = "Cancel", DefaultButton = ContentDialogButton.Primary };
        dialog.SecondaryButtonClick += async (_, args) =>
        {
            var deferral = args.GetDeferral();
            args.Cancel = true;
            try { snapshot = await ViewModel.Bridge.RenameSnapshotAsync(row.Id); revision = snapshot["revision"]?.GetValue<int>(); message.Text = "Conversation refreshed. Review your name and select Save."; }
            catch (Exception ex) { message.Text = Errors.Friendly(ex, ViewModel.Bridge); }
            finally { deferral.Complete(); }
        };
        dialog.PrimaryButtonClick += async (_, args) =>
        {
            var deferral = args.GetDeferral();
            try
            {
                var title = input.Text.Trim();
                if (title.Length == 0) { args.Cancel = true; message.Text = "Enter a conversation name."; return; }
                if (revision is null) { args.Cancel = true; message.Text = "Refresh to read the conversation revision."; return; }
                var result = await ViewModel.Bridge.RenameSessionAsync(row.Id, title, revision.Value, snapshot["generation"]?.GetValue<int>());
                var saved = result["title"]?.GetValue<string>() ?? throw new InvalidOperationException("Hermes did not return the saved title. Refresh the conversation list.");
                if (row.Id == ViewModel.SessionId || row.Id == ViewModel.ThreadId || row.Id == Sidebar.ActiveId) ViewModel.ThreadTitle = saved;
                await Sidebar.LoadAsync();
            }
            catch (Exception ex)
            {
                args.Cancel = true;
                message.Text = $"Couldn’t rename. Your text is kept here. {Errors.Friendly(ex, ViewModel.Bridge)}";
            }
            finally { deferral.Complete(); }
        };
        try { await dialog.ShowAsync(); }
        catch (Exception ex) { ViewModel.Error = Errors.Friendly(ex, ViewModel.Bridge); }
    }

    private async Task DeleteConversationAsync(SidebarRow row)
    {
        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = "Delete this conversation?",
            Content = new TextBlock { Text = "It is removed from Hermes for good.", Foreground = (Brush)Application.Current.Resources["HermesText"] },
            PrimaryButtonText = "Delete",
            CloseButtonText = "Cancel",
            DefaultButton = ContentDialogButton.None,
            Background = (Brush)Application.Current.Resources["HermesRaised"],
            PrimaryButtonStyle = new Style(typeof(Button))
            {
                Setters =
                {
                    new Setter(Control.ForegroundProperty, Application.Current.Resources["HermesError"]),
                    new Setter(Control.BackgroundProperty, new SolidColorBrush(Windows.UI.Color.FromArgb(0, 0, 0, 0))),
                },
            },
        };
        try
        {
            if (await dialog.ShowAsync() != ContentDialogResult.Primary) return;
            await Sidebar.DeleteAsync(row);
            if (row.Id == ViewModel.ThreadId || row.Id == Sidebar.ActiveId) ViewModel.NewChat();
        }
        catch (Exception ex)
        {
            ViewModel.Error = $"Couldn’t delete the conversation — {Errors.Friendly(ex, ViewModel.Bridge)}";
        }
    }

    private void OnAutomation(object sender, RoutedEventArgs e) => Frame.Navigate(typeof(AutomationPage));

    private void OnSettings(object sender, RoutedEventArgs e) => Frame.Navigate(typeof(SettingsPage));

    // ----- Model -----

    private async void OnModelClick(object sender, RoutedEventArgs e)
    {
        try
        {
            var options = await ViewModel.ModelOptionsAsync();
            JsonNode? fusionStatus = null;
            if (!ViewModel.IsAgentThread) { try { fusionStatus = await ViewModel.FusionStatusAsync(); } catch { } }
            var pick = await Views.ModelPicker.PickAsync(XamlRoot, options, ViewModel.ModelName, ViewModel.AgentName, ViewModel.FusionActive,
                refresh: () => ViewModel.ModelOptionsAsync(refresh: true), fusionStatus: fusionStatus, showFusion: !ViewModel.IsAgentThread);
            if (pick is not { } choice) return;
            if (choice.Model == "__fusion_defaults__")
            {
                var pair = fusionStatus?["defaults"];
                if (pair?["lead"]?["model"]?.GetValue<string>() is not { } lead || pair["lead"]?["provider"]?.GetValue<string>() is not { } leadProvider ||
                    pair["sidekick"]?["model"]?.GetValue<string>() is not { } side || pair["sidekick"]?["provider"]?.GetValue<string>() is not { } sideProvider)
                    throw new InvalidOperationException("The Hermes pair is unavailable.");
                await ViewModel.EnableFusionAsync(lead, leadProvider, side, sideProvider);
            }
            else if (!string.IsNullOrWhiteSpace(choice.SidekickModel) && !string.IsNullOrWhiteSpace(choice.Provider) && !string.IsNullOrWhiteSpace(choice.SidekickProvider))
            {
                await ViewModel.EnableFusionAsync(choice.Model, choice.Provider, choice.SidekickModel, choice.SidekickProvider);
            }
            else await ViewModel.SelectModelAsync(choice.Model, choice.Provider);
        }
        catch (Exception ex)
        {
            ViewModel.Error = $"Couldn’t change the model — {Errors.Friendly(ex, ViewModel.Bridge)}";
        }
    }

    // ----- Composer -----

    /// <summary>Enter sends; Shift+Enter adds a line.</summary>
    private void OnInputKeyDown(object sender, KeyRoutedEventArgs e)
    {
        if (e.Key == VirtualKey.Tab && ViewModel.Suggestions.Count > 0)
        {
            e.Handled = true;
            ViewModel.ApplySuggestion(ViewModel.Suggestions[0]);
            return;
        }
        if (e.Key != VirtualKey.Enter) return;
        var shift = Microsoft.UI.Input.InputKeyboardSource.GetKeyStateForCurrentThread(VirtualKey.Shift).HasFlag(CoreVirtualKeyStates.Down);
        if (shift) return;
        e.Handled = true;
        if (ViewModel.CanRedirect) ViewModel.RedirectCommand.Execute(null);
        else if (ViewModel.CanSend && ViewModel.SendCommand.CanExecute(null)) ViewModel.SendCommand.Execute(null);
    }

    private async void OnAttach(object sender, RoutedEventArgs e)
    {
        try
        {
            var picker = new FileOpenPicker();
            WinRT.Interop.InitializeWithWindow.Initialize(picker, App.WindowHandle);
            picker.FileTypeFilter.Add("*");
            var files = await picker.PickMultipleFilesAsync();
            if (files is not null) await AddItemsAsync(files);
        }
        catch (Exception ex) { ViewModel.Error = $"Couldn’t attach files — {ex.Message}"; }
    }

    private void OnRemoveAttachment(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: AttachmentItem item }) ViewModel.RemoveAttachment(item);
    }

    private async Task AddItemsAsync(IEnumerable<IStorageItem> items)
    {
        foreach (var item in items.OfType<StorageFile>())
        {
            try
            {
                var bytes = await File.ReadAllBytesAsync(item.Path);
                var mime = string.IsNullOrEmpty(item.ContentType) ? "application/octet-stream" : item.ContentType;
                ViewModel.AddAttachment(item.Name, mime, bytes);
            }
            catch (Exception ex)
            {
                ViewModel.Error = $"Couldn’t read {item.Name} — {ex.Message}";
            }
        }
    }

    /// <summary>Pasting files or a screenshot attaches them; pasting text works as usual.</summary>
    private async void OnPaste(object sender, TextControlPasteEventArgs e)
    {
        try
        {
            var view = Clipboard.GetContent();
            if (view.Contains(StandardDataFormats.StorageItems))
            {
                e.Handled = true;
                await AddItemsAsync(await view.GetStorageItemsAsync());
            }
            else if (view.Contains(StandardDataFormats.Bitmap))
            {
                e.Handled = true;
                var reference = await view.GetBitmapAsync();
                using var source = await reference.OpenReadAsync();
                var decoder = await Windows.Graphics.Imaging.BitmapDecoder.CreateAsync(source);
                using var bitmap = await decoder.GetSoftwareBitmapAsync();
                using var output = new Windows.Storage.Streams.InMemoryRandomAccessStream();
                var encoder = await Windows.Graphics.Imaging.BitmapEncoder.CreateAsync(Windows.Graphics.Imaging.BitmapEncoder.PngEncoderId, output);
                encoder.SetSoftwareBitmap(bitmap);
                await encoder.FlushAsync();
                var bytes = new byte[output.Size];
                output.Seek(0);
                await output.ReadAsync(bytes.AsBuffer(), (uint)bytes.Length, Windows.Storage.Streams.InputStreamOptions.None);
                ViewModel.AddAttachment($"pasted-{DateTime.Now:HHmmss}.png", "image/png", bytes);
            }
        }
        catch (Exception ex) { ViewModel.Error = $"Couldn’t paste attachment — {ex.Message}"; }
    }

    private void OnDragOver(object sender, DragEventArgs e)
    {
        if (!e.DataView.Contains(StandardDataFormats.StorageItems)) return;
        e.AcceptedOperation = DataPackageOperation.Copy;
        e.DragUIOverride.Caption = "Attach";
    }

    private async void OnDrop(object sender, DragEventArgs e)
    {
        if (!e.DataView.Contains(StandardDataFormats.StorageItems)) return;
        try { await AddItemsAsync(await e.DataView.GetStorageItemsAsync()); }
        catch (Exception ex) { ViewModel.Error = $"Couldn’t attach dropped files — {ex.Message}"; }
    }
}
