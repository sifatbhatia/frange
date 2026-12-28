using System.Collections.ObjectModel;
using System.Diagnostics;
using System.Text;
using System.Text.Json.Nodes;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Hermes.Models;
using Hermes.Services;

namespace Hermes.ViewModels;

/// <summary>One conversation: turns the bridge's AG-UI event stream into the items the page shows.</summary>
public sealed partial class ChatViewModel(BridgeClient bridge) : ObservableObject, IDisposable
{
    private static string NewId() => "c-" + Guid.NewGuid().ToString("N")[..16];

    private CancellationTokenSource? _cts;
    private CancellationTokenSource? _remoteCts;
    private CancellationTokenSource? _openingCts;
    private CancellationTokenSource? _uploadCts;
    private int _runVersion;
    private readonly HashSet<string> _workingSubagents = [];
    private WorkItem? _work;
    private WorkEntry? _thought;
    private readonly Dictionary<string, WorkEntry> _tools = [];
    private readonly Dictionary<string, (string Name, System.Text.StringBuilder Args)> _prompts = [];
    private readonly Dictionary<string, PromptItem> _promptItems = [];
    private readonly Dictionary<string, ActivityItem> _activities = [];
    private readonly ComparisonChoices _choices = new();
    private readonly Dictionary<string, BrowserLiveItem> _browserCards = [];

    public BridgeClient Bridge { get; } = bridge;

    private readonly ConnectionMonitor _monitor = new(bridge);

    /// <summary>Reachability of the PC, for the header line: nothing extra while Connected.</summary>
    public BridgeConnection Connection => _monitor.State;

    /// <summary>The quiet header line: the agent's name. The model lives on the composer chip, where it is changed.</summary>
    public string StatusName => AgentName ?? "Hermes";

    public string StatusLine
    {
        get
        {
            var line = StatusName;
            return Connection switch
            {
                BridgeConnection.Reconnecting => "Reconnecting…  ·  " + line,
                BridgeConnection.Offline => "Can't reach your PC  ·  " + line,
                BridgeConnection.GatewayDown => "Hermes is restarting on your PC  ·  " + line,
                _ => line,
            };
        }
    }

    public string ConnectionAutomation => Connection switch
    {
        BridgeConnection.Reconnecting => $"Reconnecting to {StatusName}",
        BridgeConnection.Offline => "Can't reach your PC",
        BridgeConnection.GatewayDown => "Hermes is restarting on your PC",
        _ => $"Connected to {StatusName}",
    };

    private void OnMonitorChanged()
    {
        _ = App.RunOnUiAsync(() =>
        {
            OnPropertyChanged(nameof(Connection));
            OnPropertyChanged(nameof(StatusLine));
            OnPropertyChanged(nameof(ConnectionAutomation));
            return Task.CompletedTask;
        });
    }

    public string ThreadId { get; private set; } = NewId();

    [ObservableProperty]
    public partial bool IsTerminal { get; set; }
    public Uri? TerminalUrl => IsTerminal ? new Uri(BridgeHost.Loopback(Bridge.Pairing.BaseUrl).TrimEnd('/') + "/terminal") : null;
    partial void OnIsTerminalChanged(bool value) => OnPropertyChanged(nameof(TerminalUrl));

    /// <summary>
    /// The hermes session behind this thread. Fresh chats mint ThreadId client-side and the
    /// session only exists once the first run starts; opening conversations and toasts need it.
    /// </summary>
    public string? SessionId { get; private set; }
    private string? _botProfile;

    /// <summary>The sidebar's name for this conversation once known; set by the page when a row is opened or a title lands.</summary>
    public string? ThreadTitle { get; set; }
    public TranscriptWindow Items { get; } = [];
    public ObservableCollection<AttachmentItem> Attachments { get; } = [];
    public ObservableCollection<SlashSuggestion> Suggestions { get; } = [];
    public bool HasSuggestions => Suggestions.Count > 0;
    private int _slashVersion;

    public ObservableCollection<ChatItem> WindowedItems => Items.Visible;
    public bool CanLoadEarlier => Items.HasEarlier;

    public void LoadEarlier()
    {
        Items.LoadEarlier();
        OnPropertyChanged(nameof(CanLoadEarlier));
    }

    private void ReplaceHistory(JsonArray messages)
    {
        var history = HistoryBuilder.Build(messages);
        if (history.Count > MaxHistoryItems)
        {
            var skipped = history.Count - MaxHistoryItems;
            history.RemoveRange(0, skipped);
            history.Insert(0, new NoteItem { Text = $"{skipped:N0} earlier items are not shown here." });
        }
        foreach (var item in history.OfType<ActivityItem>()) item.Comparison = _choices.Read(ThreadId, item.Content);
        Items.ReplaceHistory(history);
    }

    /// <summary>Raised after a suggestion rewrites the draft so the page can put the caret at the end.</summary>
    public event Action? DraftReplaced;

    /// <summary>"/model" with no argument asks the page to open the model picker.</summary>
    public event Action? ModelPickerRequested;

    /// <summary>The gateway only knows a thread once it has had a message or been opened from history.</summary>
    public bool Exists { get; private set; }

    public const int MaxAttachments = 10;

    /// <summary>How many transcript items a chat shows when opened.</summary>
    public const int MaxHistoryItems = 200;

    /// <summary>Raised when a run ends, so the sidebar can pick up the new or updated conversation.</summary>
    public event Action? RunFinished;

    /// <summary>Raised with the session id when a stored conversation is opened (null for a fresh chat).</summary>
    public event Action<string?>? SessionChanged;

    public RunPresence Presence { get; } = new();
    private readonly Stopwatch _elapsed = new();
    private int _clockVersion;

    [ObservableProperty]
    public partial string Draft { get; set; } = "";

    [ObservableProperty]
    public partial bool IsRunning { get; set; }

    /// <summary>True while the transcript on screen is the bridge's cached copy (gateway restarting):
    /// read-only — sending and model changes would target a session the live gateway may not have.</summary>
    [ObservableProperty]
    public partial bool IsOfflineSnapshot { get; set; }
    partial void OnIsOfflineSnapshotChanged(bool value) => OnPropertyChanged(nameof(CanSend));

    [ObservableProperty]
    public partial string ModelName { get; set; } = "Model";

    [ObservableProperty]
    public partial bool FusionActive { get; set; }

    public bool FusionRoutingActive { get; private set; }
    [ObservableProperty]
    public partial string FusionRouteStatus { get; set; } = "";
    partial void OnFusionRouteStatusChanged(string value) => OnPropertyChanged(nameof(TurnDetails));

    [ObservableProperty]
    public partial string TurnMetricsStatus { get; set; } = "";
    partial void OnTurnMetricsStatusChanged(string value) => OnPropertyChanged(nameof(TurnDetails));

    public string ModelDisplayName => FusionActive && !IsAgentThread ? "Fusion" : ModelName;
    partial void OnFusionActiveChanged(bool value) => OnPropertyChanged(nameof(ModelDisplayName));
    partial void OnModelNameChanged(string value)
    {
        OnPropertyChanged(nameof(ModelDisplayName));
        OnPropertyChanged(nameof(StatusLine));
    }

    [ObservableProperty]
    public partial int WorkingSubagentCount { get; set; }
    private string SubagentStatus => WorkingSubagentCount switch
    {
        0 => "",
        1 => "Subagent working…",
        _ => $"{WorkingSubagentCount} subagents working…",
    };
    public string TurnDetails => string.Join(" · ", new[] { SubagentStatus, FusionRouteStatus, TurnMetricsStatus }.Where(s => s.Length > 0));
    partial void OnWorkingSubagentCountChanged(int value) => OnPropertyChanged(nameof(TurnDetails));

    private void SetWorkingSubagents(JsonNode? nodes)
    {
        _workingSubagents.Clear();
        if (nodes is JsonArray ids)
            foreach (var id in ids)
                if (id?.GetValue<string>() is { Length: > 0 } value) _workingSubagents.Add(value);
        WorkingSubagentCount = _workingSubagents.Count;
    }

    [ObservableProperty]
    public partial string? Error { get; set; }

    public bool CanSend => !IsOfflineSnapshot && !IsOpening && (!string.IsNullOrWhiteSpace(Draft) || (!IsRunning && Attachments.Count > 0));
    // Once accepted, the turn belongs to the gateway. Leaving only detaches
    // the local reader; Stop is the only navigation-independent interrupt.
    private bool _accepted;
    public bool CanChangeThread => (!IsOpening || _openingCts is not null) &&
        (!IsRunning || _accepted || _remoteCts is not null) && !_redirecting && !_stopping;

    /// <summary>While a reply runs and nothing is typed, the button is Stop; typing turns it back into Send (steer).</summary>
    public bool ShowStop => IsRunning && string.IsNullOrWhiteSpace(Draft);

    /// <summary>True for a few seconds after a steer: pressing Enter again redirects.</summary>
    public bool CanRedirect => IsRunning && _lastSteer is not null && string.IsNullOrWhiteSpace(Draft);

    public string Hint => !IsRunning ? "enter sends · shift+enter new line"
        : SteerNote ?? "enter steers · enter twice redirects";

    private (string Text, UserItem Item)? _lastSteer;
    private int _steerVersion;
    public bool HasAttachments => Attachments.Count > 0;
    public bool HasError => !string.IsNullOrEmpty(Error);
    public bool IsEmpty => Items.Count == 0;

    /// <summary>A stored chat is loading (a bot's permanent chat can take a few seconds).</summary>
    [ObservableProperty]
    public partial bool IsOpening { get; set; }

    public bool ShowEmpty => IsEmpty && !IsOpening;

    /// <summary>Set while the conversation is with a coding-agent CLI (OpenCode, Devin...) instead of Hermes.</summary>
    [ObservableProperty]
    public partial string? AgentName { get; set; }

    public bool IsAgentThread => AgentName is not null;

    public string Placeholder => IsRunning && AgentName is not null ? $"Send to stop {AgentName} and ask this instead…" : $"Message {AgentName ?? "Hermes"}";

    partial void OnAgentNameChanged(string? value)
    {
        OnPropertyChanged(nameof(ModelDisplayName));
        OnPropertyChanged(nameof(IsAgentThread));
        OnPropertyChanged(nameof(Placeholder));
        OnPropertyChanged(nameof(StatusName));
        OnPropertyChanged(nameof(StatusLine));
        OnPropertyChanged(nameof(ConnectionAutomation));
    }

    partial void OnIsOpeningChanged(bool value)
    {
        OnPropertyChanged(nameof(CanSend));
        OnPropertyChanged(nameof(ShowEmpty));
        OnPropertyChanged(nameof(CanChangeThread));
    }

    partial void OnDraftChanged(string value)
    {
        _ = UpdateSuggestionsAsync(value);
        OnPropertyChanged(nameof(CanSend));
        OnPropertyChanged(nameof(ShowStop));
        OnPropertyChanged(nameof(CanRedirect));
        PersistDraftDebounced(value);
    }

    private readonly ConversationDrafts _drafts = new(bridge.Pairing.BaseUrl);
    // Lazy: the save lambda may only capture the store once construction is underway.
    private DraftBuffer? _draftBufferBacking;
    private DraftBuffer _draftBuffer => _draftBufferBacking ??= new DraftBuffer((destination, text) => _ = _drafts.SaveAsync(destination, text));



    private bool _draftMute;

    /// <summary>250ms debounce on the UI thread: every keystroke edits the buffer and invalidates the
    /// previous timer through the revision, so only the quiet tail flushes. Programmatic transient
    /// swaps (prompt replays, redirect staging, resets) are muted and never reach the disk.</summary>
    private async void PersistDraftDebounced(string value)
    {
        if (_draftMute) return;
        _draftBuffer.Edit(value);
        var revision = _draftBuffer.Revision;
        await Task.Delay(250);
        if (revision != _draftBuffer.Revision) return;
        _draftBuffer.Flush();
    }

    /// <summary>Restore only when nothing was typed — even typing then clearing counts — and the
    /// conversation did not move since the open began. Never automatic: nothing here sends anything.</summary>
    private async Task RestoreDraftAsync(string destination, int revision, int version)
    {
        var stored = await _drafts.LoadAsync(destination);
        if (!ConversationDrafts.ShouldRestore(stored, userTyped: _draftBuffer.Revision != revision, switched: version != _openVersion)) return;
        if (destination != _draftBuffer.Destination) return;
        _draftMute = true;
        Draft = stored!;
        _draftMute = false;
    }

    [ObservableProperty]
    public partial string? SteerNote { get; set; }

    partial void OnSteerNoteChanged(string? value) => OnPropertyChanged(nameof(Hint));
    partial void OnErrorChanged(string? value) => OnPropertyChanged(nameof(HasError));
    partial void OnIsRunningChanged(bool value)
    {
        OnPropertyChanged(nameof(CanSend));
        OnPropertyChanged(nameof(CanChangeThread));
        OnPropertyChanged(nameof(Placeholder));
        OnPropertyChanged(nameof(ShowStop));
        OnPropertyChanged(nameof(CanRedirect));
        OnPropertyChanged(nameof(Hint));
        _clockVersion++;
        if (value)
        {
            TurnMetricsStatus = "";
            _elapsed.Restart();
            Presence.Begin();
            _ = TickPresenceAsync(_clockVersion);
        }
        else
        {
            _elapsed.Stop();
            if (!Presence.Complete) Presence.End();
            _accepted = false;
            _lastSteer = null;
            SteerNote = null;
        }
    }

    public void Dispose()
    {
        _draftBuffer.Flush();
        _openVersion++;
        _runVersion++;
        _openingCts?.Cancel();
        _uploadCts?.Cancel();
        _cts?.Cancel();
        _cts?.Dispose();
        _cts = null;
        _remoteCts?.Cancel();
        _remoteCts?.Dispose();
        _remoteCts = null;
        _clockVersion++;
        _monitor.Changed -= OnMonitorChanged;
        _monitor.Dispose();
    }

    public void Init()
    {
        _monitor.Changed += OnMonitorChanged;
        Items.CollectionChanged += (_, _) =>
        {
            OnPropertyChanged(nameof(IsEmpty));
            OnPropertyChanged(nameof(ShowEmpty));
            OnPropertyChanged(nameof(CanLoadEarlier));
        };
        Suggestions.CollectionChanged += (_, _) => OnPropertyChanged(nameof(HasSuggestions));
        Attachments.CollectionChanged += (_, _) =>
        {
            OnPropertyChanged(nameof(CanSend));
            OnPropertyChanged(nameof(HasAttachments));
        };
        _ = RestoreDraftAsync("new", _draftBuffer.Revision, _openVersion);
        _ = RefreshModelAsync();
    }

    private void ResetTranscript()
    {
        ReasoningEffort = null;
        CachedModels = null;
        // Whatever was typed belongs to the conversation being left: submit it before the reset,
        // and mute the reset's own empty write so it can never delete that stored draft.
        _draftBuffer.Flush();
        _draftMute = true;
        _runVersion++;
        _openingCts?.Cancel();
        _openingCts = null;
        _uploadCts?.Cancel();
        _steerVersion++;
        _monitor.SetReconnecting(false);
        _cts?.Cancel();
        _cts = null;
        _remoteCts?.Cancel();
        _remoteCts = null;
        SetWorkingSubagents(null);
        Items.Clear();
        Attachments.Clear();
        _tools.Clear();
        _prompts.Clear();
        _promptItems.Clear();
        _activities.Clear();
        _browserCards.Clear();
        FusionActive = false;
        FusionRoutingActive = false;
        FusionRouteStatus = "";
        TurnMetricsStatus = "";
        SessionId = null;
        _botProfile = null;
        _lastSteer = null;
        SteerNote = null;
        Presence.SetRequest(null);
        Presence.End();
        _work = null;
        _thought = null;
        Error = null;
        IsRunning = false;
        Draft = "";
        _draftMute = false;
    }

    public void NewChat()
    {
        if (!CanChangeThread) return;
        Sounds.Play("newchat");
        _openVersion++;
        IsOpening = false;
        AgentName = null;
        IsTerminal = false;
        IsOfflineSnapshot = false;
        ResetTranscript();
        ThreadId = NewId();
        Exists = false;
        _draftBuffer.Select("new");
        SessionChanged?.Invoke(null);
        _ = RefreshModelAsync();
        // A new chat gets only its own unsent text back — a message already sent anywhere never reappears.
        _ = RestoreDraftAsync("new", _draftBuffer.Revision, _openVersion);
    }

    private int _openVersion;
    private bool _heardReply;

    /// <summary>Only send project names supplied by the PC, never a path or command.</summary>
    public async Task StartAgentAsync(string agentId, string name, string? project = null)
    {
        if (!CanChangeThread) return;
        var version = ++_openVersion;
        AgentName = null;
        IsTerminal = false;
        IsOfflineSnapshot = false;
        ResetTranscript();
        _draftBuffer.Select("new");
        IsOpening = true;
        try
        {
            var created = await Bridge.NewAgentThreadAsync(agentId, project);
            if (version != _openVersion) return;
            ThreadId = created["threadId"]!.GetValue<string>();
            Exists = true;
            _draftBuffer.Select("thread:" + ThreadId);
            _ = RestoreDraftAsync("thread:" + ThreadId, _draftBuffer.Revision, version);
            AgentName = name;
            IsTerminal = created["transport"]?.GetValue<string>() == "terminal";
            ModelName = name;
            SessionChanged?.Invoke(ThreadId);
            Sounds.Play("newchat");
        }
        catch (Exception e)
        {
            if (version != _openVersion) return;
            ThreadId = NewId();
            Exists = false;
            Error = $"Couldn’t start {name} — {Errors.Friendly(e, Bridge)}";
        }
        finally
        {
            if (version == _openVersion) IsOpening = false;
        }
    }

    public async Task OpenAsync(string sessionId, string? botProfile = null)
    {
        if (!CanChangeThread) return;
        // Only the latest open may fill the transcript: a double-click otherwise appends the history twice.
        var version = ++_openVersion;
        AgentName = null;
        IsTerminal = false;
        IsOfflineSnapshot = false;
        ResetTranscript();
        using var opening = new CancellationTokenSource(TimeSpan.FromSeconds(25));
        _openingCts = opening;
        IsOpening = true;
        // The destination is keyed on the requested id immediately — before any await — so text typed
        // while the open is in flight already belongs to this conversation, never the previous one.
        var destination = botProfile is null ? "thread:" + sessionId : "bot:" + botProfile;
        _draftBuffer.Select(destination);
        var revision = _draftBuffer.Revision;
        try
        {
            var opened = botProfile is null ? await Bridge.OpenThreadAsync(sessionId, ct: opening.Token)
                : await Bridge.OpenBotAsync(botProfile, ct: opening.Token);
            if (version != _openVersion) return;
            var cached = opened["offlineFallback"]?.GetValue<bool>() == true;
            IsOfflineSnapshot = cached;
            _botProfile = botProfile;
            // A live answer must name its thread — a blank one is no conversation at all. A cached copy
            // may only fall back to the id it was asked for, never to the previous thread.
            var openedId = opened["threadId"]?.GetValue<string>();
            ThreadId = !string.IsNullOrWhiteSpace(openedId) ? openedId
                : cached ? sessionId
                : throw new InvalidOperationException("The bridge did not name the thread.");
            SessionId = opened["sessionId"]?.GetValue<string>() ?? sessionId;
            var historySession = SessionId;
            WorkEntry.LoadOutput = callId => Bridge.ToolResultAsync(historySession, callId);
            Exists = true;
            ReplaceHistory(opened["messages"]?.AsArray() ?? []);
            ReasoningEffort = opened["info"]?["reasoning_effort"]?.GetValue<string>();
            ModelName = ModelNames.Pretty(opened["info"]?["model"]?.GetValue<string>());
            FusionRoutingActive = opened["info"]?["fusion_routing"]?.GetValue<bool>() == true && opened["agent"] is null;
            FusionActive = opened["info"]?["fusion_active"]?.GetValue<bool>() == true && opened["agent"] is null;
            SetWorkingSubagents(cached ? null : opened["info"]?["active_subagents"]);
            // Pending prompts ride the canonical list on a live open; a cached copy carries nothing trustworthy.
            if (!cached) ReconcilePrompts(opened["prompts"]);
            // A coding-agent thread reopens as that agent's; the model slot shows "<agent> · <model>".
            if (opened["agent"]?["name"]?.GetValue<string>() is { } agentName)
            {
                AgentName = agentName;
                IsTerminal = opened["agent"]?["transport"]?.GetValue<string>() == "terminal";
                var display = opened["info"]?["model"]?.GetValue<string>();
                ModelName = display is not null && display != agentName ? $"{agentName} · {display}" : agentName;
            }
            SessionChanged?.Invoke(botProfile is null ? sessionId : "bot:" + botProfile);
            if (cached)
            {
                // Read-only copy: running state in it is meaningless, and the id it names may not
                // exist on the live gateway. Keep the history visible but sendless, and retry
                // the same open until a live answer can replace it.
                Exists = false;
                Error = "Showing a cached copy while the gateway restarts.";
                if (!string.IsNullOrWhiteSpace(ThreadId)) _ = RetryLiveOpenAsync(sessionId, botProfile, version);
            }
            else if (opened["running"]?.GetValue<bool>() == true && !IsTerminal)
            {
                IsRunning = true;
                _remoteCts = new CancellationTokenSource();
                _ = WatchRemoteAsync(sessionId, botProfile, version, _remoteCts.Token);
            }
            if (botProfile is not null) Sounds.Play("bot");
            _ = RestoreDraftAsync(destination, revision, version);
        }
        catch (Exception e)
        {
            if (version != _openVersion) return;
            ThreadId = NewId();
            Exists = false;
            // A failed open is no conversation: text must not be stored against, or sent to, its id.
            _draftBuffer.Select("new");
            Error = $"Couldn’t open that conversation — {Errors.Friendly(e, Bridge)}";
        }
        finally
        {
            if (version == _openVersion)
            {
                _openingCts = null;
                IsOpening = false;
            }
        }
    }

    /// <summary>
    /// A cached open retries the same probe every five seconds until the gateway answers live,
    /// then replaces the read-only copy through the normal open path. The version fence ends it
    /// on navigation or disposal, and because each replacement bumps the version there is only
    /// ever one loop per conversation — a recursive open that lands cached again spawns the next one.
    /// </summary>
    private async Task RetryLiveOpenAsync(string sessionId, string? botProfile, int version)
    {
        while (version == _openVersion && IsOfflineSnapshot)
        {
            try { await Task.Delay(5000); } catch (OperationCanceledException) { return; }
            if (version != _openVersion || !IsOfflineSnapshot) return;
            try
            {
                if (botProfile is null && string.IsNullOrWhiteSpace(sessionId)) return;
                using var budget = new CancellationTokenSource(TimeSpan.FromSeconds(10));
                var probe = botProfile is null ? await Bridge.OpenThreadAsync(sessionId, statusOnly: true, budget.Token)
                    : await Bridge.OpenBotAsync(botProfile, statusOnly: true, budget.Token);
                if (version != _openVersion) return;
                if (probe["offlineFallback"]?.GetValue<bool>() == true) continue;
                // Verified live: the full open renders it. If the gateway drops again in between,
                // that open is itself cached and starts its own loop — never two loops at once.
                _ = OpenAsync(sessionId, botProfile);
                return;
            }
            catch { /* bridge still down — try again */ }
        }
    }

    private async Task WatchRemoteAsync(string sessionId, string? botProfile, int version, CancellationToken cancellation)
    {
        var thread = ThreadId;
        bool Stale() => cancellation.IsCancellationRequested || version != _openVersion || thread != ThreadId;
        async Task<JsonNode?> TryOpenAsync(bool statusOnly)
        {
            // Every read is bounded: a hung gateway must not pin the watcher forever.
            using var bounded = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
            bounded.CancelAfter(TimeSpan.FromSeconds(10));
            return botProfile is null
                ? await Bridge.OpenThreadAsync(sessionId, statusOnly, bounded.Token)
                : await Bridge.OpenBotAsync(botProfile, statusOnly, bounded.Token);
        }
        async Task<bool> WaitAsync(int ms)
        {
            try { await Task.Delay(ms, cancellation); return true; }
            catch (OperationCanceledException) { return false; }
        }
        while (!cancellation.IsCancellationRequested)
        {
            if (!await WaitAsync(3000)) return;
            JsonNode opened;
            try
            {
                opened = await TryOpenAsync(true) ?? throw new InvalidOperationException("empty");
            }
            catch (OperationCanceledException) when (cancellation.IsCancellationRequested) { return; }
            catch
            {
                // A transient outage is not the end of the turn: back off and ask again rather
                // than declaring the reply stopped.
                continue;
            }
            if (Stale()) return;
            // Only a live answer for this exact thread is evidence: a cached copy or a foreign
            // thread can neither confirm the run nor end it.
            if (!LiveConversation.IsLive(opened, thread)) continue;
            if (opened["info"]?["model"]?.GetValue<string>() is { } model)
                ModelName = ModelNames.Pretty(model);
            FusionRoutingActive = opened["info"]?["fusion_routing"]?.GetValue<bool>() == true;
            FusionActive = opened["info"]?["fusion_active"]?.GetValue<bool>() == true;
            SetWorkingSubagents(opened["info"]?["active_subagents"]);
            ReconcilePrompts(opened["prompts"]);
            if (opened["running"]?.GetValue<bool>() != false) continue;
            JsonNode finished;
            try
            {
                finished = await TryOpenAsync(false) ?? throw new InvalidOperationException("empty");
            }
            catch (OperationCanceledException) when (cancellation.IsCancellationRequested) { return; }
            catch { continue; }
            if (Stale()) return;
            // The full read must answer for this exact thread AND still say stopped — a new run
            // started in the meantime means this watcher's turn is not the one that ended.
            if (!LiveConversation.HasStopped(finished, thread)) continue;
            var messages = finished["messages"]?.AsArray();
            if (messages is null || messages.Count == 0)
            {
                // An empty history can never prove the turn ended: the local transcript is never
                // wiped for it — keep watching instead.
                continue;
            }
            ReplaceHistory(messages);
            // The rebuild detached every prompt row the index still references: clear it so the
            // canonical list re-adds whatever is genuinely pending, then reconcile on top.
            _promptItems.Clear();
            Presence.SetRequest(null);
            ReconcilePrompts(finished["prompts"]);
            _work = null;
            _thought = null;
            SetWorkingSubagents(null);
            IsRunning = false;
            _remoteCts = null;
            RunFinished?.Invoke();
            return;
        }
    }

    /// <summary>Refresh active turn state and pending prompts when `/api/frange/events` emits a `resync`.</summary>
    public async Task RefreshActiveTurnOnResyncAsync()
    {
        var version = _openVersion;
        var thread = ThreadId;
        var sessionId = SessionId;
        var botProfile = _botProfile;
        if (botProfile is null && string.IsNullOrWhiteSpace(sessionId)) return;
        try
        {
            using var budget = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            var opened = botProfile is null
                ? await Bridge.OpenThreadAsync(sessionId!, statusOnly: true, budget.Token)
                : await Bridge.OpenBotAsync(botProfile, statusOnly: true, budget.Token);
            if (version != _openVersion || thread != ThreadId) return;
            if (!LiveConversation.IsLive(opened, thread)) return;
            ReconcilePrompts(opened["prompts"]);
            var remoteRunning = opened["running"]?.GetValue<bool>() == true;
            if (remoteRunning && !IsRunning)
            {
                IsRunning = true;
                _remoteCts?.Cancel();
                _remoteCts?.Dispose();
                _remoteCts = new CancellationTokenSource();
                _ = WatchRemoteAsync(sessionId ?? thread, botProfile, version, _remoteCts.Token);
            }
            else if (!remoteRunning && IsRunning && _remoteCts is not null)
            {
                _ = OpenAsync(sessionId ?? thread, botProfile);
            }
        }
        catch { /* transient resync failure — next poll/resync will retry */ }
    }

    private async Task RefreshModelAsync()
    {
        if (AgentName is not null) return;
        var selection = _modelSelection;
        var version = _openVersion;
        try
        {
            var options = await ModelOptionsAsync();
            // A model chosen (or being chosen) while this cosmetic refresh was in flight wins.
            if (selection != _modelSelection || version != _openVersion) return;
            ModelName = ModelNames.Pretty(options["model"]?.GetValue<string>());
        }
        catch
        {
            // Cosmetic.
        }
    }

    public JsonNode? CachedModels { get; private set; }
    private int _catalogRequest;
    public async Task<JsonNode> ModelOptionsAsync(bool refresh = false, CancellationToken ct = default)
    {
        var version = _openVersion;
        var selection = _modelSelection;
        var request = ++_catalogRequest;
        var options = await Bridge.ModelOptionsAsync(Exists ? ThreadId : null, refresh, ct);
        if (!ct.IsCancellationRequested && version == _openVersion && selection == _modelSelection && request == _catalogRequest)
            CachedModels = options;
        return options;
    }

    /// <summary>The view answers confirmation challenges here; unset means nobody can approve, so they fail closed.</summary>
    public event Func<string, Task<bool>>? ConfirmModelChange;

    public string? ReasoningEffort { get; private set; }
    private int _modelSelection;

    public async Task SelectModelAsync(string model, string? provider, string? reasoning = null)
    {
        if (IsOfflineSnapshot) throw new InvalidOperationException("This is a cached copy while the gateway restarts — the model cannot be changed yet.");
        // Nothing optimistic: the name, fusion flags and existence change only after a live readback
        // proves the switch, and only if this is still the latest selection on the same conversation.
        var selection = ++_modelSelection;
        var thread = ThreadId;
        var version = _openVersion;
        bool Current() => selection == _modelSelection && version == _openVersion && thread == ThreadId;
        var snapshot = await LiveConversation.ChangeModelAsync(thread, model, provider,
            async token =>
            {
                // The bridge creates the gateway session on demand, so this also works before the first message.
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(25));
                return await Bridge.SetModelAsync(thread, model, provider, timeout.Token, token, reasoning);
            },
            async () =>
            {
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(25));
                return await Bridge.OpenThreadAsync(thread, statusOnly: true, timeout.Token);
            },
            message => ConfirmModelChange is null ? Task.FromResult(false) : ConfirmModelChange.Invoke(message),
            Current, reasoning);
        if (snapshot is null || !Current()) return;
        ReasoningEffort = snapshot["info"]?["reasoning_effort"]?.GetValue<string>();
        CachedModels = null;
        var display = snapshot["info"]?["model"]?.GetValue<string>();
        ModelName = AgentName is not null && display is not null && display != AgentName
            ? $"{AgentName} · {display}"
            : ModelNames.Pretty(display ?? model);
        FusionRoutingActive = false;
        FusionActive = false;
        FusionRouteStatus = "";
        Sounds.Play("model");
        Exists = true;
    }

    public async Task EnableFusionAsync(string leadModel, string leadProvider, string sideModel, string sideProvider)
    {
        if (IsOfflineSnapshot || IsOpening) throw new InvalidOperationException("The live conversation is not ready — the pair cannot be changed yet.");
        // Nothing optimistic, the same contract as a plain model change: the fusion flags change only
        // after the gateway's echo carries the exact pair and a live readback proves routing is on.
        var selection = ++_modelSelection;
        var thread = ThreadId;
        var version = _openVersion;
        bool Current() => selection == _modelSelection && version == _openVersion && thread == ThreadId;
        var snapshot = await LiveConversation.ChangeModelAsync(thread, leadModel, leadProvider,
            async token =>
            {
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(25));
                var result = await Bridge.EnableFusionAsync(thread, leadModel, leadProvider, sideModel, sideProvider, timeout.Token, token);
                // A non-challenge answer must echo the exact pair before it counts as applied.
                var challenged = result["status"]?.GetValue<string>() == "confirmation_required" || result["confirm_required"]?.GetValue<bool>() == true;
                if (!challenged && result["error"] is null && result["ok"]?.GetValue<bool>() != false)
                    FusionVerify.ValidateEnableEcho(result, leadModel, leadProvider, sideModel, sideProvider);
                return result;
            },
            async () =>
            {
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(25));
                return await Bridge.OpenThreadAsync(thread, statusOnly: true, timeout.Token);
            },
            message => ConfirmModelChange is null ? Task.FromResult(false) : ConfirmModelChange.Invoke(message),
            Current);
        if (snapshot is null || !Current()) return;
        if (snapshot["info"]?["fusion_routing"]?.GetValue<bool>() != true)
            throw new InvalidOperationException("Fusion routing is not active on the live conversation; the pair was not applied.");
        CachedModels = null;
        ModelName = ModelNames.Pretty(leadModel);
        FusionRoutingActive = true;
        FusionActive = true;
        FusionRouteStatus = "";
        Exists = true;
        Sounds.Play("model");
    }

    public void AddAttachment(string name, string mimeType, byte[] bytes)
    {
        if (IsAgentThread)
        {
            Error = "Attachments are not available in direct agent conversations.";
            return;
        }
        if (bytes.Length == 0) return;
        if (Attachments.Count >= MaxAttachments)
        {
            Error = $"You can attach up to {MaxAttachments} files at a time.";
            return;
        }
        Error = null;
        Attachments.Add(new AttachmentItem(name, mimeType, bytes));
    }

    public void RemoveAttachment(AttachmentItem item) => Attachments.Remove(item);

    // A reply can last minutes; a second Enter during it must still reach the steer path.
    [RelayCommand(AllowConcurrentExecutions = true)]
    private async Task SendAsync()
    {
        var text = Draft.Trim();
        var files = Attachments.ToList();
        var originalModes = files.Select(file => file.SendOriginal).ToArray();
        if (text.Length == 0 && files.Count == 0) return;
        // A redirect in flight owns the composer: a second Enter must not race its replacement turn.
        if (_redirecting || _stopping || _uploadCts is not null) return;
        if (IsOfflineSnapshot)
        {
            Error = "This is a cached copy while the gateway restarts — wait for the live conversation before sending.";
            return;
        }
        if (IsOpening) return;
        if (IsRunning)
        {
            if (files.Count > 0)
            {
                Error = "Files can be sent once the reply has finished.";
                return;
            }
            if (AgentName is null)
            {
                await SteerAsync(text);
                return;
            }
            // A coding agent has no way to read a note mid-turn: stop it, then send this as the next turn.
            if (!await ConfirmStopAsync()) return;
            if (Draft.Trim() != text) return;
        }
        if (!IsAgentThread && files.Count == 0 && text.StartsWith('/'))
        {
            Draft = "";
            await RunSlashAsync(text);
            return;
        }
        Error = null;
        IsRunning = true;

        var generation = _openVersion;
        JsonNode content;
        var uploadedFiles = new List<AttachmentPreparation.Prepared>();
        try
        {
            if (files.Count == 0)
            {
                content = JsonValue.Create(text)!;
            }
            else
            {
                using var upload = new CancellationTokenSource();
                _uploadCts = upload;
                var parts = new JsonArray();
                if (text.Length > 0) parts.Add((JsonNode)new JsonObject { ["type"] = "text", ["text"] = text });
                for (var i = 0; i < files.Count; i++)
                {
                    var file = files[i];
                    var prepared = await AttachmentPreparation.PrepareAsync(file.Name, file.MimeType, file.Bytes, originalModes[i], upload.Token);
                    var id = await Bridge.UploadAsync(prepared.Name, prepared.Mime, prepared.Bytes, upload.Token);
                    uploadedFiles.Add(prepared);
                    upload.Token.ThrowIfCancellationRequested();
                    parts.Add((JsonNode)new JsonObject
                    {
                        ["type"] = file.IsImage ? "image" : "document",
                        ["source"] = new JsonObject { ["type"] = "url", ["value"] = "upload:" + id, ["mimeType"] = prepared.Mime },
                        ["metadata"] = new JsonObject { ["filename"] = prepared.Name },
                    });
                }
                content = parts;
            }
        }
        catch (Exception e)
        {
            if (generation != _openVersion) return;
            // Nothing is committed until every upload succeeds. Restore the exact draft and
            // attachment snapshot, while preserving anything the user added during the upload.
            if (Draft.Length == 0) Draft = text;
            foreach (var file in files)
                if (!Attachments.Contains(file)) Attachments.Add(file);
            Error = e is OperationCanceledException ? null : $"Couldn’t upload — {Errors.Friendly(e, Bridge)}";
            IsRunning = false;
            return;
        }
        finally { _uploadCts = null; }
        if (generation != _openVersion) return;

        if (Draft.Trim() == text) Draft = "";
        foreach (var file in files) Attachments.Remove(file);
        var media = uploadedFiles.Select(f => MediaService.StageLocal(f.Name, f.Mime, f.Bytes)).ToList();
        Items.Add(new UserItem { Text = text, Media = media });
        Sounds.Play("send");
        if (!Exists)
        {
            // The first send consumes the unsent new-chat text for good — flush the cleared draft to
            // the "new" key before re-keying, so reopening a new chat cannot resurrect a sent message.
            _draftBuffer.Edit("");
            _draftBuffer.Select("thread:" + ThreadId);
            if (Draft.Length > 0) _draftBuffer.Edit(Draft);
        }
        Exists = true;
        // An explicit refusal before anything ran (a fusion pick that never applied) puts the exact
        // text and files back — anything typed or attached in the meantime is never overwritten.
        void RestoreUnsent()
        {
            if (Draft.Length == 0) Draft = text;
            foreach (var file in files)
                if (!Attachments.Contains(file)) Attachments.Add(file);
        }
        await RunAsync(content, RestoreUnsent);
    }

    /// <summary>Slash completions come from the gateway's own completer, so they match the CLI and Desktop.</summary>
    private async Task UpdateSuggestionsAsync(string text)
    {
        var version = ++_slashVersion;
        if (IsAgentThread || !text.StartsWith('/') || text.Contains('\n'))
        {
            if (Suggestions.Count > 0) Suggestions.Clear();
            return;
        }
        await Task.Delay(140);
        if (version != _slashVersion) return;
        try
        {
            var result = await Bridge.RpcAsync("complete.slash", new JsonObject { ["text"] = text });
            if (version != _slashVersion) return;
            Suggestions.Clear();
            foreach (var item in (result["items"] as JsonArray ?? []).Take(6))
            {
                var completion = item?["text"]?.GetValue<string>() ?? "";
                if (completion.Length == 0) continue;
                Suggestions.Add(new SlashSuggestion(completion, item?["display"]?.GetValue<string>() ?? completion, item?["meta"]?.GetValue<string>(), ApplySuggestion));
            }
        }
        catch
        {
            if (version == _slashVersion) Suggestions.Clear();
        }
    }

    public void ApplySuggestion(SlashSuggestion suggestion)
    {
        var cut = Draft.LastIndexOf(' ') + 1;
        var next = Draft.StartsWith('/') && !Draft.Contains(' ') ? suggestion.Text : Draft[..cut] + suggestion.Text;
        Draft = next.EndsWith(' ') ? next : next + " ";
        DraftReplaced?.Invoke();
    }

    private async Task RunSlashAsync(string text)
    {
        Error = null;
        Items.Add(new UserItem { Text = text });
        var name = text[1..].Split(' ', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault()?.ToLowerInvariant() ?? "";
        var hasArguments = text.Trim().Contains(' ');
        if (name is "new" or "clear")
        {
            NewChat();
            return;
        }
        if (name == "model" && !hasArguments)
        {
            ModelPickerRequested?.Invoke();
            return;
        }
        try
        {
            var result = await Bridge.RpcAsync("slash.exec", new JsonObject { ["command"] = text }, ThreadId);
            Exists = true;
            if (result["type"]?.GetValue<string>() == "skill" && result["message"]?.GetValue<string>() is { Length: > 0 } skill)
            {
                // A skill command expands into an ordinary prompt.
                Draft = skill;
                await SendAsync();
                return;
            }
            var output = new[] { "output", "message", "notice", "warning", "display" }
                .Select(key => result[key]?.ToString())
                .FirstOrDefault(value => !string.IsNullOrWhiteSpace(value));
            Items.Add(new NoteItem { Text = output ?? $"{text} ran." });
        }
        catch (Exception e)
        {
            Items.Add(new NoteItem { Text = $"{text} — {Errors.Friendly(e, Bridge)}" });
        }
    }

    /// <summary>Enter while a reply runs: hand the text to the running turn without interrupting it.</summary>
    private async Task SteerAsync(string text)
    {
        var run = _runVersion;
        var opened = _openVersion;
        Draft = "";
        Error = null;
        var item = new UserItem { Text = text, IsSteer = true };
        _flushReply?.Invoke();
        Items.Add(item);
        try
        {
            var status = await Bridge.SteerAsync(ThreadId, text);
            if (opened != _openVersion || run != _runVersion) return;
            if (status == "rejected") throw new InvalidOperationException("Hermes can’t take a note in the middle of this step.");
        }
        catch (Exception e)
        {
            if (opened != _openVersion || run != _runVersion) return;
            Items.Remove(item);
            if (Draft.Length == 0) Draft = text;
            Error = Errors.Friendly(e, Bridge);
            return;
        }
        if (!IsRunning) return;
        _lastSteer = (text, item);
        Sounds.Play("steer");
        OnPropertyChanged(nameof(CanRedirect));
        SteerNote = "steered · press enter again to redirect instead";
        var version = ++_steerVersion;
        _ = Task.Delay(4000).ContinueWith(_ => App.DispatcherQueue.TryEnqueue(() =>
        {
            if (version != _steerVersion) return;
            _lastSteer = null;
            SteerNote = null;
            OnPropertyChanged(nameof(CanRedirect));
        }), TaskScheduler.Default);
    }

    /// <summary>Enter again right after a steer: stop the current reply and send that message as a fresh turn.</summary>
    private bool _redirecting;

    [RelayCommand]
    private async Task RedirectAsync()
    {
        if (_lastSteer is not { } last || _redirecting || _stopping) return;
        // Everything is fenced against the run, the open conversation and the thread as they were
        // before the interrupt: a navigation or a newer run anywhere in the wait abandons the redirect.
        var thread = ThreadId;
        var run = _runVersion;
        var opened = _openVersion;
        bool Current() => thread == ThreadId && run == _runVersion && opened == _openVersion;
        _redirecting = true;
        _lastSteer = null;
        SteerNote = "redirecting…";
        void Restore(string note, string error)
        {
            // The steer stays accessible for another try; text you typed in the meantime is never overwritten.
            _lastSteer = last;
            SteerNote = note;
            if (string.IsNullOrWhiteSpace(Draft)) Draft = last.Text;
            Error = error;
            OnPropertyChanged(nameof(CanRedirect));
        }
        try
        {
            try
            {
                if (!await InterruptAndWaitAsync(thread, Current)) return;
            }
            catch (Exception e)
            {
                if (!Current()) return;
                Restore("couldn’t stop the original reply", $"Couldn’t stop the original reply — {Errors.Friendly(e, Bridge)}");
                return;
            }
            if (!Current()) return;
            EndInterruptedRun();
            Items.Remove(last.Item);
            SteerNote = null;
            var kept = Draft;
            // Attachments you added after steering belong to your next message, not to this replay.
            var aside = Attachments.ToList();
            Attachments.Clear();
            _draftMute = true;
            Draft = last.Text;
            _redirecting = false;
            var send = SendAsync();
            if (Draft.Length == 0) Draft = kept;
            _draftMute = false;
            foreach (var file in aside)
                if (!Attachments.Contains(file)) Attachments.Add(file);
            await send;
        }
        finally
        {
            _redirecting = false;
        }
    }

    /// <summary>A generated card asked to send a prompt: send it without losing what you were typing.</summary>
    public void SendPrompt(string text)
    {
        if (IsRunning || string.IsNullOrWhiteSpace(text)) return;
        _draftMute = true;
        var kept = Draft;
        Draft = text;
        if (SendCommand.CanExecute(null)) SendCommand.Execute(null);
        Draft = kept;
        _draftMute = false;
    }

    [RelayCommand]
    private async Task StopAsync()
    {
        if (_uploadCts is { } upload)
        {
            upload.Cancel();
            return;
        }
        await ConfirmStopAsync();
    }

    private bool _stopping;
    private Action? _flushReply;

    private async Task<bool> ConfirmStopAsync()
    {
        if (_stopping || _redirecting || !IsRunning) return false;
        var thread = ThreadId;
        var run = _runVersion;
        var opened = _openVersion;
        bool Current() => thread == ThreadId && run == _runVersion && opened == _openVersion;
        _stopping = true;
        try
        {
            if (!await InterruptAndWaitAsync(thread, Current) || !Current()) return false;
            if (IsRunning)
            {
                EndInterruptedRun();
                RunFinished?.Invoke();
            }
            Sounds.Play("stop");
            return true;
        }
        catch (Exception e)
        {
            if (Current() && IsRunning) Error = $"Couldn’t confirm the stop — {Errors.Friendly(e, Bridge)}";
            return false;
        }
        finally { _stopping = false; }
    }

    // Only retry reads, never the mutation. The stream remains live until this
    // exact conversation acknowledges the interruption and reports it stopped.
    private async Task<bool> InterruptAndWaitAsync(string thread, Func<bool> current)
    {
        using var budget = new CancellationTokenSource(TimeSpan.FromSeconds(8));
        await Bridge.InterruptAsync(thread, budget.Token);
        while (current() && !budget.IsCancellationRequested)
        {
            try
            {
                var snapshot = await Bridge.OpenThreadAsync(thread, statusOnly: true, budget.Token);
                if (LiveConversation.HasStopped(snapshot, thread)) return current();
            }
            catch (OperationCanceledException) { break; }
            catch { /* transient read failure */ }
            await Task.Delay(300, budget.Token);
        }
        if (!current()) return false;
        throw new TimeoutException("The turn did not stop in time.");
    }

    private void EndInterruptedRun()
    {
        _flushReply?.Invoke();
        _runVersion++;
        _cts?.Cancel();
        _remoteCts?.Cancel();
        _remoteCts = null;
        SetWorkingSubagents(null);
        CloseWork();
        if (Items.StreamingTail is { } reply) reply.Streaming = false;
        ReconcilePrompts(new JsonArray());
        IsRunning = false;
    }

    /// <summary>
    /// The stream died but the bridge keeps the turn: retry the same open call with backoff,
    /// then either reattach (WatchRemoteAsync polls it to completion like the open path) or
    /// take the finished transcript. Runs inside the run's task, so Stop and thread-switching
    /// cancel it through the same token. True when the failure was handled here.
    /// </summary>
    private async Task<bool> TryResumeAsync(Exception error)
    {
        if (!StreamRecovery.IsTransportFailure(error)) return false;
        // A coding-agent thread reopens by its thread id; a Hermes chat by its session, which a
        // chat started here only learns after its first run, so it is looked up while retrying.
        if (SessionId is null && _botProfile is null && !Exists) return false;
        var botProfile = _botProfile;
        var isAgent = AgentName is not null;
        var thread = ThreadId;
        var version = _openVersion;
        var token = _cts?.Token ?? CancellationToken.None;
        _resumedToRemote = false;
        _monitor.SetReconnecting(true);
        try
        {
            foreach (var wait in StreamRecovery.BackoffMs)
            {
                try { await Task.Delay(wait, token); }
                catch (OperationCanceledException) { return true; }
                using var read = CancellationTokenSource.CreateLinkedTokenSource(token);
                read.CancelAfter(TimeSpan.FromSeconds(12));
                JsonNode opened;
                string? sessionId = null;
                try
                {
                    if (botProfile is null)
                    {
                        sessionId = isAgent ? thread : SessionId ?? await Bridge.SessionIdForAsync(thread, read.Token) ?? thread;
                    }
                    Task<JsonNode> Open(bool statusOnly) => botProfile is null
                        ? Bridge.OpenThreadAsync(sessionId!, statusOnly, read.Token)
                        : Bridge.OpenBotAsync(botProfile, statusOnly, read.Token);
                    opened = await Open(true);
                    if (token.IsCancellationRequested || version != _openVersion || thread != ThreadId) return true;
                    if (!LiveConversation.IsLive(opened, thread)) continue;
                    if (LiveConversation.HasStopped(opened, thread))
                    {
                        opened = await Open(false);
                        if (!LiveConversation.IsLive(opened, thread)) continue;
                    }
                }
                catch (OperationCanceledException) when (token.IsCancellationRequested) { return true; }
                catch { continue; }
                if (token.IsCancellationRequested || version != _openVersion || thread != ThreadId) return true;
                if (opened["running"]?.GetValue<bool>() is not bool running) continue;
                if (!running)
                {
                    if (opened["messages"] is not JsonArray { Count: > 0 } messages) continue;
                    ReplaceHistory(messages);
                    _tools.Clear();
                    _promptItems.Clear();
                    Presence.SetRequest(null);
                    _work = null;
                    _thought = null;
                }
                ReconcilePrompts(opened["prompts"]);
                if (running)
                {
                    _resumedToRemote = true;
                    _remoteCts?.Cancel();
                    _remoteCts = new CancellationTokenSource();
                    _ = WatchRemoteAsync(sessionId ?? "", botProfile, version, _remoteCts.Token);
                }
                _resumed = true;
                return true;
            }
            _monitor.NoteReachable(false);
            Error = Errors.Friendly(error, Bridge);
            Sounds.Play("error");
            return true;
        }
        finally
        {
            if (version == _openVersion && thread == ThreadId) _monitor.SetReconnecting(false);
        }
    }

    private bool _resumedToRemote;
    private bool _resumed;

    /// <summary>
    /// Answers a fusion route challenge off a terminal FUSION_NOT_APPLIED: the gateway's full warning
    /// with the actual pick, an explicit confirm only, then verification against the acknowledgement
    /// and a live readback. Nothing is resent here; the failure never goes down transport recovery.
    /// </summary>
    private async Task ResolveFusionChallengeAsync(FusionChallenge challenge, string threadId, Func<bool> current)
    {
        if (ConfirmModelChange is null) return;
        var message = challenge.Warning + "\n\n" + challenge.Route + " · " + challenge.Model + " · " + challenge.Provider;
        bool approved;
        try
        {
            approved = await ConfirmModelChange.Invoke(message);
        }
        catch (Exception e)
        {
            // A dialog failure is a local error on this conversation — never transport recovery.
            if (current()) Error = "Couldn’t confirm the switch — " + Errors.Friendly(e, Bridge);
            return;
        }
        if (!approved || !current()) return;
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(25));
            var ack = await Bridge.ConfirmFusionRouteAsync(threadId, challenge.Route, challenge.Model, challenge.Provider, challenge.Token, timeout.Token);
            if (!current()) return;
            FusionVerify.ValidateConfirmAck(ack, challenge.Route, challenge.Model, challenge.Provider);
            var readback = await Bridge.OpenThreadAsync(threadId, statusOnly: true, timeout.Token);
            if (!current()) return;
            FusionVerify.ValidateReadback(readback, threadId, true, challenge.Model, challenge.Provider);
            // The switch is proven live; the refused message waits in the composer for an explicit send.
            FusionRoutingActive = true;
            FusionActive = true;
            Error = null;
        }
        catch (Exception e)
        {
            if (current()) Error = "Couldn’t confirm the switch — " + Errors.Friendly(e, Bridge);
        }
    }

    private async Task RunAsync(JsonNode content, Action restoreUnsent)
    {
        var runVersion = ++_runVersion;
        var openVersion = _openVersion;
        var threadId = ThreadId;
        bool Current() => runVersion == _runVersion && openVersion == _openVersion && threadId == ThreadId;
        _tools.Clear();
        _prompts.Clear();
        _activeMessage = null;
        // Coalesce bursts on the UI thread. A boundary (tool, card, stop or EOF)
        // always drains the pending text first, even when the next frame is late.
        var buffer = new StringBuilder();
        AssistantItem? pending = null;
        var scheduled = false;
        void Flush()
        {
            if (pending is null) return;
            if (Current()) pending.Text += buffer.ToString();
            pending = null;
            buffer.Clear();
        }
        async Task DrainSoon()
        {
            scheduled = true;
            await Task.Delay(32);
            scheduled = false;
            Flush();
        }
        _flushReply = Flush;
        var finished = false;
        var terminal = false;
        _accepted = false;
        var fusionRefused = false;
        FusionChallenge? fusionChallenge = null;
        FusionRouteStatus = "";
        _heardReply = false;
        IsRunning = true;
        _cts = new CancellationTokenSource();
        _resumedToRemote = false;
        _resumed = false;
        try
        {
            await foreach (var ev in Bridge.RunAsync(threadId, content, _cts.Token))
            {
                if (!Current()) return;
                var type = ev["type"]?.GetValue<string>();
                if (type == "RUN_STARTED")
                {
                    _accepted = true;
                    OnPropertyChanged(nameof(CanChangeThread));
                }
                if (type == "TEXT_MESSAGE_CONTENT" && (ev["messageId"]?.GetValue<string>() ?? _activeMessage) is { } id
                    && Items.StreamingTail is { } reply && reply.MessageId == id && _work is null)
                {
                    Presence.Write();
                    if (!ReferenceEquals(reply, pending)) Flush();
                    pending = reply;
                    buffer.Append(ev["delta"]?.GetValue<string>());
                    if (!scheduled) _ = DrainSoon();
                    continue;
                }
                Flush();
                Handle(ev);
                if (ev["type"]?.GetValue<string>() == "RUN_ERROR" && ev["code"]?.GetValue<string>() == "FUSION_NOT_APPLIED")
                {
                    fusionRefused = true;
                    fusionChallenge = FusionVerify.ParseChallenge(ev["fusionConfirmation"]);
                    // The refusal is terminal: stop consuming the stream at once rather than
                    // waiting for more frames or risking any retry path.
                    break;
                }
                if (type is "RUN_FINISHED" or "RUN_ERROR")
                {
                    if (type == "RUN_ERROR" && !_accepted) restoreUnsent();
                    terminal = true;
                    break;
                }
            }
            if (!terminal && !fusionRefused && Current() && !_cts.IsCancellationRequested)
                throw new EndOfStreamException("Reply stream closed before the turn finished.");
            if (fusionRefused && Current())
            {
                // The message never ran: the text and its files belong back in the composer, and a
                // valid challenge is answered explicitly — never resent, never auto-confirmed.
                restoreUnsent();
                if (fusionChallenge is { } challenge)
                    await ResolveFusionChallengeAsync(challenge, threadId, Current);
            }
            // A refused turn is never a finished turn, even when the switch was confirmed after it.
            finished = Error is null && !fusionRefused;
        }
        catch (OperationCanceledException)
        {
            // Stopped by the user.
        }
        catch (Exception e)
        {
            if (!Current()) return;
            Flush();
            if (!_accepted)
            {
                restoreUnsent();
                Error = "The message may not have been sent. Check this conversation before trying again.";
            }
            else if (!await TryResumeAsync(e))
            {
                Error = Errors.Friendly(e, Bridge);
                Sounds.Play("error");
            }
        }
        finally
        {
            Flush();
            if (_flushReply == Flush) _flushReply = null;
            // A reattached turn is still running on the PC; WatchRemoteAsync ends it.
            if (Current() && !_resumedToRemote)
            {
                if (_resumed && Error is null) finished = true;
                SetWorkingSubagents(null);
                CloseWork();
                if (Items.StreamingTail is { } reply) reply.Streaming = false;
                if (finished)
                {
                    Presence.Tick((int)_elapsed.Elapsed.TotalSeconds, animate: false);
                    Presence.End(completed: true);
                }
                IsRunning = false;
                RunFinished?.Invoke();
                // Only worth a sound if you went elsewhere while Hermes worked.
                // A quiet chime while you watch, a clearer one if you went elsewhere.
                if (finished) Sounds.Play("done", App.IsActive ? 0.14 : 0.3);
                // The session is minted lazily by the first run; pick it up so toasts can reopen the chat.
                if (SessionId is null && AgentName is null)
                {
                    try
                    {
                        using var budget = new CancellationTokenSource(TimeSpan.FromSeconds(10));
                        var learned = await Bridge.SessionIdForAsync(threadId, budget.Token);
                        if (Current() && learned is { Length: > 0 })
                        {
                            SessionId = learned;
                            SessionChanged?.Invoke(learned);
                        }
                    }
                    catch { }
                }
                // And a toast when the window is not in front (stopped runs say nothing).
                if (Current() && !App.IsActive)
                {
                    if (finished) Notifications.Show($"Done · {ToastTitle()}", ReplyPreview(), OpenId());
                    else if (Error is not null) Notifications.Show($"Error · {ToastTitle()}", null, OpenId());
                }
            }
        }
    }

    private async Task TickPresenceAsync(int version)
    {
        var settings = new Windows.UI.ViewManagement.UISettings();
        while (version == _clockVersion)
        {
            await Task.Delay(1000);
            if (version == _clockVersion && App.IsActive)
                Presence.Tick((int)_elapsed.Elapsed.TotalSeconds, settings.AnimationsEnabled);
        }
    }

    private void CloseWork()
    {
        _work?.Finish();
        _work = null;
        _thought = null;
    }

    private WorkItem EnsureWork()
    {
        if (_work is { Live: true }) return _work;
        _work = new WorkItem();
        Items.Add(_work);
        Presence.SetStatus(null, (int)_elapsed.Elapsed.TotalSeconds);
        return _work;
    }

    private string? _activeMessage;

    private void Handle(JsonObject ev)
    {
        switch (ev["type"]?.GetValue<string>())
        {
            case "TEXT_MESSAGE_START":
            {
                // The gateway can announce a message before reasoning, with no text yet.
                _activeMessage = ev["messageId"]?.GetValue<string>() ?? Guid.NewGuid().ToString();
                break;
            }
            case "TEXT_MESSAGE_CONTENT":
            {
                var delta = ev["delta"]?.GetValue<string>() ?? "";
                if (delta.Length == 0) break;
                var mid = ev["messageId"]?.GetValue<string>() ?? _activeMessage ?? Guid.NewGuid().ToString();
                _activeMessage = mid;
                CloseWork();
                if (!_heardReply)
                {
                    _heardReply = true;
                    Sounds.Play("receive", App.IsActive ? 0.16 : 0.3);
                }
                Presence.Write();
                Items.AppendReply(mid, delta);
                break;
            }
            case "TEXT_MESSAGE_END":
            {
                var id = ev["messageId"]?.GetValue<string>() ?? _activeMessage;
                if (Items.StreamingTail is { } item && item.MessageId == id) item.Streaming = false;
                if (_activeMessage == id) _activeMessage = null;
                break;
            }

            case "REASONING_MESSAGE_START":
                _thought = new WorkEntry { IsTool = false };
                EnsureWork().Entries.Add(_thought);
                break;
            case "REASONING_MESSAGE_CONTENT":
                if (_thought is null)
                {
                    _thought = new WorkEntry { IsTool = false };
                    EnsureWork().Entries.Add(_thought);
                }
                _thought.Text += ev["delta"]?.GetValue<string>() ?? "";
                break;
            case "REASONING_MESSAGE_END":
                _thought = null;
                break;

            case "TOOL_CALL_START":
            {
                var id = ev["toolCallId"]!.GetValue<string>();
                var name = ev["toolCallName"]?.GetValue<string>() ?? "tool";
                if (name.StartsWith("hermes_prompt_", StringComparison.Ordinal))
                {
                    _prompts[id] = (name, new System.Text.StringBuilder());
                    break;
                }
                _thought = null;
                var entry = new WorkEntry { IsTool = true, CallId = id, Name = name };
                _tools[id] = entry;
                var work = EnsureWork();
                work.Entries.Add(entry);
                work.Label = "Using tools…";
                Presence.SetStatus(name, (int)_elapsed.Elapsed.TotalSeconds, tool: true);
                break;
            }
            case "TOOL_CALL_ARGS":
            {
                var id = ev["toolCallId"]!.GetValue<string>();
                var delta = ev["delta"]?.GetValue<string>() ?? "";
                if (_prompts.TryGetValue(id, out var prompt)) prompt.Args.Append(delta);
                else if (_tools.TryGetValue(id, out var tool)) tool.Text += delta;
                break;
            }
            case "TOOL_CALL_END":
                if (ev["toolCallId"]?.GetValue<string>() is { } endId && _prompts.Remove(endId, out var done))
                    AddPrompt(done.Name, done.Args.ToString());
                break;
            case "TOOL_CALL_RESULT":
                if (ev["toolCallId"]?.GetValue<string>() is { } rid && _tools.TryGetValue(rid, out var finished))
                {
                    finished.Result = ev["content"]?.GetValue<string>();
                    finished.Done = true;
                }
                break;

            case "CUSTOM" when ev["name"]?.GetValue<string>() == "hermes.thinking":
            {
                if (Items.StreamingTail is not null) break;
                var status = ev["value"]?["text"]?.GetValue<string>();
                Presence.SetStatus(status, (int)_elapsed.Elapsed.TotalSeconds);
                break;
            }

            case "CUSTOM" when ev["name"]?.GetValue<string>() == "hermes.reaction":
            {
                // The targeting itself is pure in HistoryBuilder.ReactionTarget so the shared
                // transcript fixtures can drive it: exact row match first, live-turn fallback next,
                // a row that scrolled out of the window paints nothing.
                var value = ev["value"];
                long? rowId = value?["rowId"] is JsonValue rowValue && rowValue.TryGetValue<long>(out var row) ? row : null;
                var role = value?["role"]?.GetValue<string>() ?? "user";
                var reactions = HistoryBuilder.ReactionsOf(value?["reactions"]);
                var target = HistoryBuilder.ReactionTarget(Items, rowId, role);
                if (target is not null) target.Reactions = reactions;
                break;
            }
            case "CUSTOM" when ev["name"]?.GetValue<string>() == "hermes.request.settled":
                if (ev["value"]?["promptId"]?.GetValue<string>() is { } settled && _promptItems.TryGetValue(settled, out var item2) && item2.IsOpen)
                    item2.Answer = "handled on another device";
                break;

            case "CUSTOM" when ev["name"]?.GetValue<string>() == "hermes.system":
            {
                // An adopted automation turn paints its machinery notice ahead of the reply,
                // same as the history read does.
                var notice = ev["value"];
                var summary = notice?["summary"]?.GetValue<string>();
                CloseWork();
                Items.Add(new SystemItem
                {
                    Summary = string.IsNullOrWhiteSpace(summary) ? "Background notice" : summary,
                    Detail = notice?["detail"]?.GetValue<string>() ?? "",
                });
                break;
            }

            case "CUSTOM" when ev["name"]?.GetValue<string>() == "hermes.fusion":
                if (!IsAgentThread) FusionActive = FusionRoutingActive || ev["value"]?["active"]?.GetValue<bool>() == true;
                break;

            case "CUSTOM" when ev["name"]?.GetValue<string>() == "hermes.fusion.route":
                if (!IsAgentThread)
                {
                    FusionRoutingActive = true;
                    FusionActive = true;
                    var selectedModel = ModelNames.Pretty(ev["value"]?["model"]?.GetValue<string>());
                    FusionRouteStatus = ev["value"]?["reason"]?.GetValue<string>() switch
                    {
                        "unavailable" => $"{selectedModel} · router unavailable",
                        "uncertain" => $"{selectedModel} · unsure, using lead",
                        "private" => $"{selectedModel} · using lead",
                        "context" => $"{selectedModel} · context unavailable",
                        _ => $"Routed to {selectedModel}",
                    };
                }
                break;

            case "CUSTOM" when ev["name"]?.GetValue<string>() == "hermes.turn.metrics":
            {
                var v = ev["value"];
                var ms = v?["durationMs"]?.GetValue<long>() ?? 0;
                var model = v?["model"]?.GetValue<string>();
                var cachePct = v?["cacheHitPct"]?.GetValue<int>();
                var parts = new List<string>();
                if (ms > 0) parts.Add(ms < 1000 ? $"{ms}ms" : $"{ms / 1000.0:F1}s");
                if (!string.IsNullOrWhiteSpace(model)) parts.Add(ModelNames.Pretty(model));
                if (cachePct is { } pct) parts.Add($"{pct}% cache");
                TurnMetricsStatus = string.Join(" · ", parts);
                break;
            }

            case "CUSTOM" when ev["name"]?.GetValue<string>() == "hermes.subagent":
                if (ev["value"]?["id"]?.GetValue<string>() is { Length: > 0 } child)
                {
                    var phase = ev["value"]?["phase"]?.GetValue<string>();
                    if (phase == "running") _workingSubagents.Add(child);
                    else if (phase == "finished") _workingSubagents.Remove(child);
                    WorkingSubagentCount = _workingSubagents.Count;
                }
                break;

            case "ACTIVITY_SNAPSHOT" when ev["activityType"]?.GetValue<string>() == "hermes-browser-live" && ev["content"] is JsonObject browserCard:
            {
                var id = ev["messageId"]?.GetValue<string>() ?? Guid.NewGuid().ToString();
                var item = new BrowserLiveItem { MessageId = id, Content = (JsonObject)browserCard.DeepClone() };
                if (_browserCards.TryGetValue(id, out var prev) && Items.IndexOf(prev) is var idx and >= 0) Items[idx] = item;
                else Items.Add(item);
                _browserCards[id] = item;
                break;
            }

            case "ACTIVITY_SNAPSHOT" when ev["activityType"]?.GetValue<string>() == "open-generative-ui" && ev["content"] is JsonObject card:
            {
                var id = ev["messageId"]?.GetValue<string>() ?? Guid.NewGuid().ToString();
                CloseWork();
                var activity = new ActivityItem { MessageId = id, Content = (JsonObject)card.DeepClone(), Comparison = _choices.Read(ThreadId, card) };
                if (_activities.TryGetValue(id, out var previous) && Items.IndexOf(previous) is var at and >= 0)
                {
                    // Keep the slider and its pointer capture alive as rows arrive.
                    if (previous.Comparison?.Update(activity.Comparison) == true) break;
                    Items[at] = activity;
                }
                else Items.Add(activity);
                _activities[id] = activity;
                break;
            }

            case "RUN_ERROR":
                Error = ev["message"]?.GetValue<string>() ?? "The run failed.";
                Sounds.Play("error");
                break;
        }
    }

    /// <summary>
    /// The canonical pending-prompt list carried by a live open or status. A row already on screen
    /// with the same generation is left untouched — no duplicate, no repeated notification; a newer
    /// generation supersedes it; anything still open that the list no longer carries has expired,
    /// which also disables its buttons.
    /// </summary>
    private void ReconcilePrompts(JsonNode? node)
    {
        if (node is not JsonArray prompts) return;
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var entry in prompts.OfType<JsonObject>())
        {
            var promptId = entry["prompt_id"]?.GetValue<string>() ?? entry["promptId"]?.GetValue<string>();
            if (string.IsNullOrEmpty(promptId)) continue;
            seen.Add(promptId);
            var generation = entry["execution_generation"]?.GetValue<int>();
            if (_promptItems.TryGetValue(promptId, out var existing))
            {
                if (existing.Generation == generation) continue;
                if (existing.IsOpen) existing.Answer = "superseded";
            }
            var toolName = entry["kind"]?.GetValue<string>() == "approval" ? "hermes_prompt_approval" : "hermes_prompt_clarify";
            var args = (JsonObject)entry.DeepClone();
            args["promptId"] = promptId;
            AddPrompt(toolName, args.ToJsonString());
        }
        foreach (var (id, item) in _promptItems)
            if (item.IsOpen && !seen.Contains(id))
                item.Answer = "no longer pending";
    }

    private void AddPrompt(string toolName, string argsJson)
    {
        JsonObject? args;
        try { args = JsonNode.Parse(argsJson) as JsonObject; } catch { return; }
        if (args is null) return;

        var promptId = (args["promptId"] ?? args["prompt_id"] ?? args["request_id"])?.ToString();
        if (string.IsNullOrEmpty(promptId)) return;
        var isApproval = toolName.EndsWith("approval", StringComparison.Ordinal);
        var kind = isApproval ? "approval" : "clarify";
        var generation = args["execution_generation"]?.GetValue<int>();

        CloseWork();
        var item = new PromptItem
        {
            Kind = kind,
            PromptId = promptId,
            Generation = generation,
            Question = isApproval
                ? (args["description"]?.GetValue<string>() is { Length: > 0 } d ? d : "Hermes wants to run something")
                : (args["question"]?.GetValue<string>() ?? "Hermes has a question"),
            Detail = isApproval ? (args["command"] ?? args["path"] ?? args["host"] ?? args["label"])?.ToString() ?? "" : "",
        };
        var responding = false;
        var promptThread = ThreadId;
        var promptVersion = _openVersion;
        item.Responder = async (value, label) =>
        {
            // A double-click or a tap on a settled row must never answer twice — and a row that no
            // longer belongs to this conversation (navigated away, superseded, transcript rebuilt)
            // must never reach the bridge at all.
            if (responding || !item.IsOpen) return;
            if (promptThread != ThreadId || promptVersion != _openVersion) return;
            if (!_promptItems.TryGetValue(promptId, out var current) || !ReferenceEquals(current, item)) return;
            responding = true;
            item.Error = null;
            try
            {
                await Bridge.RespondPromptAsync(promptThread, kind, promptId, value, generation);
                item.Answer = isApproval ? (value == "deny" ? "denied" : $"approved — {label.ToLowerInvariant()}") : $"answered — {label}";
            }
            catch (Exception e)
            {
                item.Error = e.Message.Contains("stale", StringComparison.OrdinalIgnoreCase) ? "This request has expired." : e.Message;
            }
            finally
            {
                responding = false;
            }
        };

        if (isApproval)
        {
            var offered = (args["choices"] as JsonArray)?.Select(c => c?.GetValue<string>()).Where(c => c is not null).Cast<string>().ToList()
                          ?? ["once", "deny"];
            var labels = new Dictionary<string, string> { ["once"] = "Allow once", ["session"] = "Allow for this session", ["always"] = "Always allow", ["deny"] = "Deny" };
            foreach (var choice in new[] { "once", "session", "always", "deny" }.Where(offered.Contains))
                item.Choices.Add(new PromptChoice(labels[choice], choice, item.Responder));
        }
        else
        {
            var choices = args["choices"] as JsonArray ?? (args["questions"] as JsonArray)?.FirstOrDefault()?["choices"] as JsonArray;
            foreach (var choice in choices ?? [])
                if (choice?.GetValue<string>() is { } text) item.Choices.Add(new PromptChoice(text, text, item.Responder));
        }

        _promptItems[promptId] = item;
        item.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(PromptItem.Answer) && promptVersion == _openVersion)
                Presence.SetRequest(_promptItems.Values.FirstOrDefault(p => p.IsOpen)?.Kind);
        };
        Presence.SetRequest(kind);
        Items.Add(item);
        Sounds.Play("attention");
        if (!App.IsActive)
            Notifications.Show($"{ToastTitle()} {(isApproval ? "needs your approval" : "has a question")}", null, OpenId());
    }

    /// <summary>The id a clicked toast reopens: agent threads open by thread id, hermes chats by session id.</summary>
    private string OpenId() => AgentName is not null ? ThreadId : SessionId ?? ThreadId;

    /// <summary>Toasts name the conversation: the sidebar title, else the first message, else the app name.</summary>
    private string ToastTitle()
    {
        var title = ThreadTitle;
        if (string.IsNullOrWhiteSpace(title)) title = Items.OfType<UserItem>().FirstOrDefault(u => !u.IsSteer)?.Text;
        title = System.Text.RegularExpressions.Regex.Replace(title ?? "", @"\s+", " ").Trim();
        if (title.Length > 60) title = title[..60].TrimEnd() + "…";
        return title.Length == 0 ? "Interfrange" : title;
    }

    /// <summary>The first ~80 chars of the last reply, one line, for the "Done" toast.</summary>
    private string? ReplyPreview()
    {
        var text = System.Text.RegularExpressions.Regex.Replace(Items.OfType<AssistantItem>().LastOrDefault()?.Text ?? "", @"\s+", " ").Trim();
        if (text.Length == 0) return null;
        return text.Length > 80 ? text[..80].TrimEnd() + "…" : text;
    }
}
