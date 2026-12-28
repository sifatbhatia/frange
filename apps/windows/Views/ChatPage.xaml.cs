using Hermes.Models;
using Hermes.Services;
using Hermes.ViewModels;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Text.Json;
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
        if (!Uri.TryCreate(args.Uri, UriKind.Absolute, out var target) || origin is null || target != origin || args.IsRedirected)
            args.Cancel = true;
    }

    private async void OnTerminalNavigationCompleted(WebView2 sender, Microsoft.Web.WebView2.Core.CoreWebView2NavigationCompletedEventArgs args)
    {
        var vm = ViewModel;
        var thread = vm.ThreadId;
        if (!vm.IsTerminal || sender != AgentTerminal || vm.TerminalUrl is not { } terminal || sender.Source != terminal) return;
        if (args.IsSuccess)
        {
            try
            {
                await sender.EnsureCoreWebView2Async();
                // x:Load can detach the terminal or switch agents while the view initializes.
                if (ViewModel != vm || thread != vm.ThreadId || !vm.IsTerminal || sender != AgentTerminal ||
                    sender.Source != terminal || vm.TerminalUrl != terminal) return;
                var page = JsonSerializer.Serialize(terminal.AbsoluteUri);
                var id = JsonSerializer.Serialize(thread);
                var key = JsonSerializer.Serialize(vm.Bridge.Pairing.Token);
                var status = await sender.ExecuteScriptAsync($"location.href === {page} && (window.interfrangeConnect({id},{key}), true)");
                if (status == "true") return;
            }
            catch (InvalidOperationException) { return; } // WebView detached during navigation.
            catch (System.Runtime.InteropServices.COMException) { /* Report the current terminal failure below. */ }
        }
        if (ViewModel == vm && vm.IsTerminal && thread == vm.ThreadId && sender == AgentTerminal)
            vm.Error = "Could not open the terminal. Check the Interfrange bridge on your PC.";
    }
    private Views.FileViewer? _fileViewer;

    private void OnTranscriptFileRequested(Views.MarkdownView sender, SmartSegment file) => OpenTranscriptFile(file);

    private void OnStructuredFileClick(object sender, RoutedEventArgs args)
    {
        if (sender is HyperlinkButton { Tag: ToolLine { IsFile: true } row })
            OpenTranscriptFile(new SmartSegment("file", row.Text, Path: row.FilePath, Line: row.Line, EndLine: row.EndLine));
    }

    private void OnCopyToolText(object sender, RoutedEventArgs args)
    {
        if (sender is not Button { Tag: string text }) return;
        var data = new DataPackage();
        data.SetText(text);
        Clipboard.SetContent(data);
    }

    private async void OpenTranscriptFile(SmartSegment file)
    {
        if (_fileViewer is not null || ViewModel is not { IsOpening: false } vm) return;
        var viewer = new Views.FileViewer(XamlRoot, file);
        _fileViewer = viewer;
        try
        {
            await viewer.ShowAsync(vm.Bridge, vm.ThreadId);
        }
        finally
        {
            _fileViewer = null;
        }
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

    private bool _openingTail;
    private int _tailRequest = -1;
    private double _requestedEnd;
    private bool _sidebarOpen = true;
    private bool _wide = true;
    private bool _pagingHooked;
    private bool _selectingConversations;
    private bool _deletingConversations;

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
            Sidebar.StopSync();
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

        ViewModel.DraftReplaced += () => DispatcherQueue.TryEnqueue(() =>
        {
            Input.Focus(FocusState.Programmatic);
            Input.SelectionStart = Input.Text.Length;
        });
        ViewModel.ModelPickerRequested += () => DispatcherQueue.TryEnqueue(() => OnModelClick(this, new RoutedEventArgs()));
        ViewModel.ConfirmModelChange += async message =>
        {
            // The picker stays open over the challenge; navigating away in the meantime must not
            // let the answer land on a different conversation.
            var conversation = ViewModel;
            var dialog = new ContentDialog
            {
                XamlRoot = XamlRoot,
                Title = "Confirm model change",
                Content = new ScrollViewer
                {
                    MaxHeight = 360,
                    VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
                    Content = new TextBlock { Text = message, TextWrapping = TextWrapping.Wrap },
                },
                PrimaryButtonText = "Confirm switch",
                CloseButtonText = "Cancel",
                DefaultButton = ContentDialogButton.Close,
            };
            var answer = await dialog.ShowAsync();
            return answer == ContentDialogResult.Primary && ReferenceEquals(conversation, ViewModel);
        };
        ViewModel.SessionChanged += id =>
        {
            _fileViewer?.Hide();
            App.ActiveThreadId = id;
            // A Hermes/agent conversation and a room are mutually exclusive occupants of the main pane.
            CloseRoomSurface();
            Sidebar.SetActive(id);
            // Learning the permanent id of a new chat is not a navigation.
            _openingTail = ViewModel.IsOpening && !ViewModel.IsTerminal && !ViewModel.IsEmpty;
        };
        ViewModel.RunFinished += Sidebar.RefreshAfterRun;
        ViewModel.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(ChatViewModel.IsRunning)) DispatcherQueue.TryEnqueue(SyncRunningDots);
        };
        Notifications.OpenThread += OnToastOpenThread;

        // Phase 3 push SSE (`/api/frange/events`) updates the sidebar immediately; the sidebar model
        // owns that loop plus the quiet 60s backstop for older bridges or dropped sockets (I4).
        Sidebar.StartSync(
            () => ViewModel.SessionId,
            () => ViewModel.SessionId ?? ViewModel.ThreadId,
            (title, onlyIfMissing) =>
            {
                if (onlyIfMissing) ViewModel.ThreadTitle ??= title;
                else ViewModel.ThreadTitle = title ?? ViewModel.ThreadTitle;
            },
            () => ViewModel.RefreshActiveTurnOnResyncAsync());

        HookPaging();
        Input.Loaded += FocusInitialComposer;
        ViewModel.Init();
        _ = Sidebar.LoadAsync();
        await ConsumePendingHandoffsAsync();
        await OpenQueuedBotAsync();
    }

    private void FocusInitialComposer(object sender, RoutedEventArgs args)
    {
        Input.Loaded -= FocusInitialComposer;
        if (!ViewModel.IsTerminal && !ViewModel.IsOpening) Input.Focus(FocusState.Programmatic);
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

    // ----- Layout -----

    private void OnSizeChanged(object sender, SizeChangedEventArgs e)
    {
        var wide = e.NewSize.Width >= WideBreakpoint;
        if (wide == _wide) return;
        _wide = wide;
        SetSidebar(wide);
    }

    private void OnHeaderSizeChanged(object sender, SizeChangedEventArgs e) =>
        ActivityLabel.Visibility = AutomationLabel.Visibility = SettingsLabel.Visibility = Ui.Show(e.NewSize.Width >= 720);

    private static readonly string[] Waves = [.. Fringes.Lines("wave"), "(＾▽＾)ノ", "(づ｡◕‿‿◕｡)づ", "(・ω・)ノ"];
    private string FirstWave => Waves[0];
    private int _wave;
    private void OnWave(object sender, RoutedEventArgs e) => Greeting.Text = Waves[++_wave % Waves.Length];

    private void SetSidebar(bool open)
    {
        _sidebarOpen = open;
        Sidebar?.SetPaneOpen(open);
        SidebarColumn.Width = open ? new GridLength(264) : new GridLength(0);
        SidebarPane.Visibility = open ? Visibility.Visible : Visibility.Collapsed;
        ShowSidebarButton.Visibility = open ? Visibility.Collapsed : Visibility.Visible;
        RoomSurface?.SetShowSidebarButton(!open);
        // Hiding the pane that held focus would drop it out of the page and silence every shortcut; keep it in the composer.
        if (!open && RoomSurface?.Visibility != Visibility.Visible) Input.Focus(FocusState.Programmatic);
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
        if (_fileViewer is not null)
        {
            args.Handled = true;
            _fileViewer.Hide();
            return;
        }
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
        if (RoomSurface?.Visibility == Visibility.Visible)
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

    // ----- Transcript scrolling -----

    private static readonly ScrollingScrollOptions Immediate = new(ScrollingAnimationMode.Disabled, ScrollingSnapPointsMode.Ignore);

    private void OnTranscriptExtentChanged(ScrollView sender, object args)
    {
        if (_openingTail)
        {
            _openingTail = false;
            if (sender.ScrollableHeight > 0) JumpToEnd();
        }
        OnTranscriptViewChanged(sender, args);
    }

    private void OnTranscriptViewChanged(ScrollView sender, object args)
    {
        LatestButton.Visibility = Ui.Show(!ViewModel.IsTerminal && sender.ScrollableHeight - sender.VerticalOffset > 90);
    }

    private void OnLatest(object sender, RoutedEventArgs args) => JumpToEnd();

    private void JumpToEnd()
    {
        _requestedEnd = Scroller.ScrollableHeight;
        _tailRequest = Scroller.ScrollTo(0, _requestedEnd, Immediate);
    }

    private void OnTranscriptScrollCompleted(ScrollView sender, ScrollingScrollCompletedEventArgs args)
    {
        if (_tailRequest < 0 || args.CorrelationId != _tailRequest) return;
        _tailRequest = -1;
        // ScrollTo is asynchronous even without animation. Only catch up if this
        // exact jump landed at its old target while a new block was arriving.
        if (Math.Abs(sender.VerticalOffset - _requestedEnd) < 1 &&
            sender.ScrollableHeight - sender.VerticalOffset > 0.5 &&
            sender.State == ScrollingInteractionState.Idle)
            JumpToEnd();
    }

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
        var surface = (Views.RoomView)FindName(nameof(RoomSurface));
        surface.Open(room, Sidebar.Rooms);
        ChatSurface.Visibility = Visibility.Collapsed;
        surface.Visibility = Visibility.Visible;
        surface.SetShowSidebarButton(!_sidebarOpen);
        if (!_wide) SetSidebar(false);
    }

    private void CloseRoomSurface()
    {
        if (RoomSurface?.Visibility != Visibility.Visible) return;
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
        if (RoomSurface?.Visibility != Visibility.Visible && row.AgentId is null &&
            row.Active && ViewModel.Exists && !ViewModel.IsOfflineSnapshot && !ViewModel.IsOpening)
        {
            if (!_wide) SetSidebar(false);
            Input.Focus(FocusState.Programmatic);
            return;
        }
        try
        {
            string? project = null;
            if (row.AgentId is not null && Sidebar.AgentProjects.Count > 1)
            {
                var projects = new ComboBox { ItemsSource = Sidebar.AgentProjects, SelectedIndex = 0, HorizontalAlignment = HorizontalAlignment.Stretch };
                var choose = new ContentDialog
                {
                    XamlRoot = XamlRoot, Title = $"Start {row.Title} in", Content = projects,
                    PrimaryButtonText = "Start", CloseButtonText = "Cancel", DefaultButton = ContentDialogButton.Primary,
                };
                if (await choose.ShowAsync() != ContentDialogResult.Primary || !IsLoaded || !ViewModel.CanChangeThread) return;
                project = projects.SelectedItem as string;
            }
            CloseRoomSurface();
            ViewModel.ThreadTitle = row.Title;
            if (row.AgentId is { } agent)
            {
                await ViewModel.StartAgentAsync(agent, row.Title, project);
                _ = Sidebar.LoadAsync();
            }
            else await ViewModel.OpenAsync(row.Id);
            if (!_wide) SetSidebar(false);
            if (!ViewModel.IsTerminal) Input.Focus(FocusState.Programmatic);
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
        DeleteSelectionLabel.Text = $"Delete ({count})";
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

    private void OnLoadEarlier(object sender, RoutedEventArgs e)
    {
        if (!ViewModel.CanLoadEarlier || TranscriptList.ContainerFromIndex(0) is not FrameworkElement anchor) return;
        var before = anchor.TransformToVisual(Scroller).TransformPoint(default).Y;
        ViewModel.LoadEarlier();
        // This is the one explicit paging action, not the per-token layout path.
        Scroller.UpdateLayout();
        var after = anchor.TransformToVisual(Scroller).TransformPoint(default).Y;
        Scroller.ScrollTo(0, Math.Max(0, Scroller.VerticalOffset + after - before), Immediate);
    }

    /// <summary>Right-click on a history or agent-thread row: the single delete affordance.</summary>
    private void OnSidebarRowRightTapped(object sender, RightTappedRoutedEventArgs e)
    {
        if (sender is not FrameworkElement el || el.DataContext is not SidebarRow row || !row.Deletable) return;
        e.Handled = true;
        var flyout = new MenuFlyout();
        if (Sidebar.CanRename(row))
        {
            var rename = new MenuFlyoutItem { Text = "Rename conversation", Icon = new SymbolIcon(Symbol.Rename) };
            rename.Click += async (_, _) => await RenameConversationAsync(row);
            flyout.Items.Add(rename);
        }
        var item = new MenuFlyoutItem
        {
            Text = "Delete conversation",
            Icon = new SymbolIcon(Symbol.Delete),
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

    private async void OnActivity(object sender, RoutedEventArgs e) => await Views.ActivityDialog.ShowAsync(XamlRoot, ViewModel);

    private void OnSettings(object sender, RoutedEventArgs e) => Frame.Navigate(typeof(SettingsPage));

    // ----- Model -----

    private bool _pickingModel;
    private async void OnModelClick(object sender, RoutedEventArgs e)
    {
        var vm = ViewModel;
        if (_pickingModel || vm.IsOpening || vm.IsOfflineSnapshot || vm.IsTerminal || vm.IsRunning) return;
        var thread = vm.ThreadId;
        var agent = vm.AgentName;
        bool Current() => IsLoaded && ReferenceEquals(vm, ViewModel) && thread == vm.ThreadId &&
            !vm.IsOpening && !vm.IsOfflineSnapshot && !vm.IsTerminal && agent == vm.AgentName;
        _pickingModel = true;
        try
        {
            var pick = agent is null
                ? await Views.ModelPicker.PickAsync(XamlRoot, vm.CachedModels, vm.ModelName,
                    vm.ModelOptionsAsync, vm.Bridge.FusionStatusAsync, vm.FusionActive,
                    offerReasoning: true, currentEffort: vm.ReasoningEffort)
                : await Views.ModelPicker.PickAsync(XamlRoot, null, vm.ModelName, vm.ModelOptionsAsync,
                    title: $"{agent} models", agent: true);
            if (!Current() || vm.IsRunning || pick is not { } choice) return;
            if (!string.IsNullOrWhiteSpace(choice.SidekickModel) && !string.IsNullOrWhiteSpace(choice.Provider) && !string.IsNullOrWhiteSpace(choice.SidekickProvider))
            {
                await ViewModel.EnableFusionAsync(choice.Model, choice.Provider, choice.SidekickModel, choice.SidekickProvider);
            }
            else await vm.SelectModelAsync(choice.Model, agent is null ? choice.Provider : null, choice.Reasoning);
        }
        catch (Exception ex)
        {
            if (Current()) ViewModel.Error = $"Couldn’t change the model — {Errors.Friendly(ex, ViewModel.Bridge)}";
        }
        finally { _pickingModel = false; }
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

    /// <summary>The composer field takes the accent edge while the text box has focus.</summary>
    private void OnInputGotFocus(object sender, RoutedEventArgs e) =>
        ComposerField.BorderBrush = (Microsoft.UI.Xaml.Media.Brush)Application.Current.Resources["HermesLink"];

    private void OnInputLostFocus(object sender, RoutedEventArgs e) =>
        ComposerField.BorderBrush = (Microsoft.UI.Xaml.Media.Brush)Application.Current.Resources["HermesBorder"];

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
