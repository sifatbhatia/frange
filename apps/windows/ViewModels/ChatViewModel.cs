using System.Collections.ObjectModel;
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
    private int _runVersion;
    private readonly HashSet<string> _workingSubagents = [];
    private WorkItem? _work;
    private WorkEntry? _thought;
    private readonly Dictionary<string, AssistantItem> _messages = [];
    private readonly Dictionary<string, WorkEntry> _tools = [];
    private readonly Dictionary<string, (string Name, System.Text.StringBuilder Args)> _prompts = [];
    private readonly Dictionary<string, PromptItem> _promptItems = [];
    private readonly Dictionary<string, ActivityItem> _activities = [];
    private readonly Dictionary<string, BrowserLiveItem> _browserCards = [];

    public BridgeClient Bridge { get; } = bridge;

    private readonly ConnectionMonitor _monitor = new(bridge);

    /// <summary>Reachability of the PC, for the header line: nothing extra while Connected.</summary>
    public BridgeConnection Connection => _monitor.State;

    /// <summary>The quiet header line: the agent's name, and its model when that adds anything.</summary>
    public string StatusName => AgentName ?? "Hermes";

    public string StatusLine
    {
        get
        {
            var line = StatusName;
            if (ModelName.Length > 0 && ModelName != "Model" && ModelName != StatusName) line += "  ·  " + ModelName;
            return Connection switch
            {
                BridgeConnection.Reconnecting => "Reconnecting…  ·  " + line,
                BridgeConnection.Offline => "Can't reach your PC  ·  " + line,
                _ => line,
            };
        }
    }

    public string ConnectionAutomation => Connection switch
    {
        BridgeConnection.Reconnecting => $"Reconnecting to {StatusName}",
        BridgeConnection.Offline => "Can't reach your PC",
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
    public Uri? TerminalUrl => IsTerminal ? new Uri(BridgeHost.Loopback(Bridge.Pairing.BaseUrl).TrimEnd('/') + "/terminal#threadId=" + Uri.EscapeDataString(ThreadId) + "&token=" + Uri.EscapeDataString(Bridge.Pairing.Token)) : null;
    partial void OnIsTerminalChanged(bool value) => OnPropertyChanged(nameof(TerminalUrl));

    /// <summary>
    /// The hermes session behind this thread. Fresh chats mint ThreadId client-side and the
    /// session only exists once the first run starts; opening conversations and toasts need it.
    /// </summary>
    public string? SessionId { get; private set; }
    private string? _botProfile;

    /// <summary>The sidebar's name for this conversation once known; set by the page when a row is opened or a title lands.</summary>
    public string? ThreadTitle { get; set; }
    public ObservableCollection<ChatItem> Items { get; } = [];
    public ObservableCollection<AttachmentItem> Attachments { get; } = [];
    public ObservableCollection<SlashSuggestion> Suggestions { get; } = [];
    public bool HasSuggestions => Suggestions.Count > 0;
    private int _slashVersion;

    /// <summary>
    /// The realized tail of the transcript. WinUI's ItemsControl does not virtualize, so
    /// rendering every history row (each with a markdown tree) is expensive; only the last
    /// <see cref="_windowCount"/> items are bound, and "Load earlier" widens the window.
    /// </summary>
    public ObservableCollection<ChatItem> WindowedItems { get; } = [];
    private int _windowCount = 60;
    public bool CanLoadEarlier => WindowedItems.Count < Items.Count;

    public void LoadEarlier()
    {
        _windowCount = Math.Min(Items.Count, _windowCount + 60);
        SyncWindow();
    }

    private void SyncWindow()
    {
        var start = Math.Max(0, Items.Count - _windowCount);
        WindowedItems.Clear();
        for (var i = start; i < Items.Count; i++) WindowedItems.Add(Items[i]);
        OnPropertyChanged(nameof(CanLoadEarlier));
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

    /// <summary>Raised after every change to the transcript so the page can keep the latest line in view.</summary>
    public event Action? Updated;

    [ObservableProperty]
    public partial string Draft { get; set; } = "";

    [ObservableProperty]
    public partial bool IsRunning { get; set; }

    [ObservableProperty]
    public partial string ModelName { get; set; } = "Model";

    [ObservableProperty]
    public partial bool FusionActive { get; set; }

    public bool FusionRoutingActive { get; private set; }
    [ObservableProperty]
    public partial string FusionRouteStatus { get; set; } = "";
    public bool HasFusionRouteStatus => !string.IsNullOrEmpty(FusionRouteStatus);
    partial void OnFusionRouteStatusChanged(string value) => OnPropertyChanged(nameof(HasFusionRouteStatus));

    [ObservableProperty]
    public partial string TurnMetricsStatus { get; set; } = "";
    public bool HasTurnMetricsStatus => !string.IsNullOrEmpty(TurnMetricsStatus);
    partial void OnTurnMetricsStatusChanged(string value) => OnPropertyChanged(nameof(HasTurnMetricsStatus));

    public string ModelDisplayName => FusionActive && !IsAgentThread ? "Fusion" : ModelName;
    partial void OnFusionActiveChanged(bool value) => OnPropertyChanged(nameof(ModelDisplayName));
    partial void OnModelNameChanged(string value)
    {
        OnPropertyChanged(nameof(ModelDisplayName));
        OnPropertyChanged(nameof(StatusLine));
    }

    [ObservableProperty]
    public partial int WorkingSubagentCount { get; set; }
    public bool HasWorkingSubagents => WorkingSubagentCount > 0;
    public string SubagentStatus => WorkingSubagentCount == 1 ? "Subagent working…" : $"{WorkingSubagentCount} subagents working…";
    partial void OnWorkingSubagentCountChanged(int value)
    {
        OnPropertyChanged(nameof(HasWorkingSubagents));
        OnPropertyChanged(nameof(SubagentStatus));
    }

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

    public bool CanSend => !string.IsNullOrWhiteSpace(Draft) || (!IsRunning && Attachments.Count > 0);
    public bool CanChangeThread => !IsRunning && !IsOpening;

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
        OnPropertyChanged(nameof(ShowEmpty));
        OnPropertyChanged(nameof(CanChangeThread));
    }

    partial void OnDraftChanged(string value)
    {
        _ = UpdateSuggestionsAsync(value);
        OnPropertyChanged(nameof(CanSend));
        OnPropertyChanged(nameof(ShowStop));
        OnPropertyChanged(nameof(CanRedirect));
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
        if (!value)
        {
            _lastSteer = null;
            SteerNote = null;
        }
    }

    public void Dispose()
    {
        _runVersion++;
        _cts?.Cancel();
        _cts?.Dispose();
        _cts = null;
        _remoteCts?.Cancel();
        _remoteCts?.Dispose();
        _remoteCts = null;
        StopKaomojiLoop();
        _monitor.Changed -= OnMonitorChanged;
        _monitor.Dispose();
    }

    public async Task InitAsync()
    {
        _monitor.Changed += OnMonitorChanged;
        Items.CollectionChanged += (_, _) =>
        {
            OnPropertyChanged(nameof(IsEmpty));
            OnPropertyChanged(nameof(ShowEmpty));
            SyncWindow();
        };
        Suggestions.CollectionChanged += (_, _) => OnPropertyChanged(nameof(HasSuggestions));
        Attachments.CollectionChanged += (_, _) =>
        {
            OnPropertyChanged(nameof(CanSend));
            OnPropertyChanged(nameof(HasAttachments));
        };
        await RefreshModelAsync();
    }

    private void ResetTranscript()
    {
        _runVersion++;
        _cts?.Cancel();
        _cts = null;
        _remoteCts?.Cancel();
        _remoteCts = null;
        SetWorkingSubagents(null);
        _windowCount = 60;
        Items.Clear();
        Attachments.Clear();
        _messages.Clear();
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
        StopKaomojiLoop();
        _work = null;
        _thought = null;
        Error = null;
        IsRunning = false;
        Draft = "";
    }

    public void NewChat()
    {
        if (!CanChangeThread) return;
        Sounds.Play("newchat");
        _openVersion++;
        IsOpening = false;
        AgentName = null;
        IsTerminal = false;
        ResetTranscript();
        ThreadId = NewId();
        Exists = false;
        SessionChanged?.Invoke(null);
        _ = RefreshModelAsync();
    }

    private int _openVersion;
    private bool _heardReply;

    /// <summary>Start a new thread with a coding-agent CLI. The agent works in the bridge's scratch folder.</summary>
    public async Task StartAgentAsync(string agentId, string name)
    {
        if (!CanChangeThread) return;
        var version = ++_openVersion;
        AgentName = null;
        IsTerminal = false;
        ResetTranscript();
        IsOpening = true;
        try
        {
            var created = await Bridge.NewAgentThreadAsync(agentId);
            if (version != _openVersion) return;
            ThreadId = created["threadId"]!.GetValue<string>();
            Exists = true;
            AgentName = name;
            IsTerminal = created["transport"]?.GetValue<string>() == "terminal";
            ModelName = name;
            SessionChanged?.Invoke("agent:" + agentId);
            Sounds.Play("newchat");
            Updated?.Invoke();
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
        ResetTranscript();
        IsOpening = true;
        try
        {
            var opened = botProfile is null ? await Bridge.OpenThreadAsync(sessionId) : await Bridge.OpenBotAsync(botProfile);
            if (version != _openVersion) return;
            _botProfile = botProfile;
            ThreadId = opened["threadId"]!.GetValue<string>();
            SessionId = opened["sessionId"]?.GetValue<string>() ?? sessionId;
            var historySession = SessionId;
            WorkEntry.LoadOutput = callId => Bridge.ToolResultAsync(historySession, callId);
            Exists = true;
            var history = HistoryBuilder.Build(opened["messages"]?.AsArray() ?? []);
            // A long-lived chat (a bot's permanent one runs to thousands of rows) would build every element at once.
            if (history.Count > MaxHistoryItems)
            {
                Items.Add(new NoteItem { Text = $"{history.Count - MaxHistoryItems:N0} earlier items are not shown here." });
                history = history.GetRange(history.Count - MaxHistoryItems, MaxHistoryItems);
            }
            foreach (var item in history) Items.Add(item);
            ModelName = ModelNames.Pretty(opened["info"]?["model"]?.GetValue<string>());
            FusionRoutingActive = opened["info"]?["fusion_routing"]?.GetValue<bool>() == true && opened["agent"] is null;
            FusionActive = opened["info"]?["fusion_active"]?.GetValue<bool>() == true && opened["agent"] is null;
            SetWorkingSubagents(opened["info"]?["active_subagents"]);
            // A coding-agent thread reopens as that agent's; the model slot shows "<agent> · <model>".
            if (opened["agent"]?["name"]?.GetValue<string>() is { } agentName)
            {
                AgentName = agentName;
                IsTerminal = opened["agent"]?["transport"]?.GetValue<string>() == "terminal";
                var display = opened["info"]?["model"]?.GetValue<string>();
                ModelName = display is not null && display != agentName ? $"{agentName} · {display}" : agentName;
            }
            SessionChanged?.Invoke(botProfile is null ? sessionId : "bot:" + botProfile);
            if (opened["running"]?.GetValue<bool>() == true && AgentName is null)
            {
                IsRunning = true;
                _remoteCts = new CancellationTokenSource();
                _ = WatchRemoteAsync(sessionId, botProfile, version, _remoteCts.Token);
            }
            if (botProfile is not null) Sounds.Play("bot");
            Updated?.Invoke();
        }
        catch (Exception e)
        {
            if (version != _openVersion) return;
            ThreadId = NewId();
            Exists = false;
            Error = $"Couldn’t open that conversation — {Errors.Friendly(e, Bridge)}";
        }
        finally
        {
            if (version == _openVersion) IsOpening = false;
        }
    }

    private async Task WatchRemoteAsync(string sessionId, string? botProfile, int version, CancellationToken cancellation)
    {
        try
        {
            while (!cancellation.IsCancellationRequested)
            {
                await Task.Delay(3000, cancellation);
                // Running state only: the whole history is read once, when the reply has finished.
                var opened = botProfile is null ? await Bridge.OpenThreadAsync(sessionId, statusOnly: true) : await Bridge.OpenBotAsync(botProfile, statusOnly: true);
                if (cancellation.IsCancellationRequested || version != _openVersion) return;
                if (opened["info"]?["model"]?.GetValue<string>() is { } model)
                    ModelName = ModelNames.Pretty(model);
                FusionRoutingActive = opened["info"]?["fusion_routing"]?.GetValue<bool>() == true;
                FusionActive = opened["info"]?["fusion_active"]?.GetValue<bool>() == true;
                SetWorkingSubagents(opened["info"]?["active_subagents"]);
                if (opened["running"]?.GetValue<bool>() == true) continue;
                var finished = botProfile is null ? await Bridge.OpenThreadAsync(sessionId) : await Bridge.OpenBotAsync(botProfile);
                if (cancellation.IsCancellationRequested || version != _openVersion) return;
                Items.Clear();
                var history = HistoryBuilder.Build(finished["messages"]?.AsArray() ?? []);
                if (history.Count > MaxHistoryItems) history = history.GetRange(history.Count - MaxHistoryItems, MaxHistoryItems);
                foreach (var item in history) Items.Add(item);
                IsRunning = false;
                _remoteCts = null;
                Updated?.Invoke();
                RunFinished?.Invoke();
                return;
            }
        }
        catch (OperationCanceledException) { }
        catch (Exception e)
        {
            if (version == _openVersion) { SetWorkingSubagents(null); IsRunning = false; Error = Errors.Friendly(e, Bridge); }
        }
    }

    private async Task RefreshModelAsync()
    {
        if (AgentName is not null) return;
        try
        {
            var options = await Bridge.ModelOptionsAsync();
            ModelName = ModelNames.Pretty(options["model"]?.GetValue<string>());
        }
        catch
        {
            // Cosmetic.
        }
    }

    /// <summary>The provider list for the model picker, for this conversation if it exists.</summary>
    public Task<JsonNode> ModelOptionsAsync(bool refresh = false) => Exists ? Bridge.ModelOptionsAsync(ThreadId, refresh) : Bridge.ModelOptionsAsync(null, refresh);
    public Task<JsonNode> FusionStatusAsync() => Bridge.FusionStatusAsync();

    public async Task SelectModelAsync(string model, string? provider)
    {
        // Show the choice at once: on a fresh chat the gateway takes a few seconds to create the session.
        var previous = ModelName;
        ModelName = ModelNames.Pretty(model);
        try
        {
            // The bridge creates the gateway session on demand, so this also works before the first message.
            var result = await Bridge.SetModelAsync(ThreadId, model, provider);
            var display = result["info"]?["model"]?.GetValue<string>();
            ModelName = AgentName is not null && display is not null && display != AgentName
                ? $"{AgentName} · {display}"
                : ModelNames.Pretty(display ?? model);
            FusionRoutingActive = false;
            FusionActive = false;
            FusionRouteStatus = "";
            Sounds.Play("model");
            Exists = true;
        }
        catch
        {
            ModelName = previous;
            throw;
        }
    }

    public async Task EnableFusionAsync(string leadModel, string leadProvider, string sideModel, string sideProvider)
    {
        await Bridge.EnableFusionAsync(ThreadId, leadModel, leadProvider, sideModel, sideProvider);
        ModelName = ModelNames.Pretty(leadModel);
        FusionRoutingActive = true;
        FusionActive = true;
        FusionRouteStatus = "";
        Exists = true;
        Sounds.Play("model");
    }

    public void AddAttachment(string name, string mimeType, byte[] bytes)
    {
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
        if (text.Length == 0 && files.Count == 0) return;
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
            await StopAsync();
            if (IsRunning) return;
        }
        if (files.Count == 0 && text.StartsWith('/'))
        {
            Draft = "";
            await RunSlashAsync(text);
            return;
        }
        Error = null;
        IsRunning = true;
        Updated?.Invoke();

        JsonNode content;
        try
        {
            if (files.Count == 0)
            {
                content = JsonValue.Create(text)!;
            }
            else
            {
                var parts = new JsonArray();
                if (text.Length > 0) parts.Add((JsonNode)new JsonObject { ["type"] = "text", ["text"] = text });
                foreach (var file in files)
                {
                    var id = await Bridge.UploadAsync(file.Name, file.MimeType, file.Bytes);
                    parts.Add((JsonNode)new JsonObject
                    {
                        ["type"] = file.IsImage ? "image" : "document",
                        ["source"] = new JsonObject { ["type"] = "url", ["value"] = "upload:" + id, ["mimeType"] = file.MimeType },
                        ["metadata"] = new JsonObject { ["filename"] = file.Name },
                    });
                }
                content = parts;
            }
        }
        catch (Exception e)
        {
            // Nothing is committed until every upload succeeds. Restore the exact draft and
            // attachment snapshot, while preserving anything the user added during the upload.
            if (Draft.Length == 0) Draft = text;
            foreach (var file in files)
                if (!Attachments.Contains(file)) Attachments.Add(file);
            Error = $"Couldn’t upload — {Errors.Friendly(e, Bridge)}";
            IsRunning = false;
            Updated?.Invoke();
            return;
        }

        Draft = "";
        foreach (var file in files) Attachments.Remove(file);
        var media = files.Select(f => MediaService.StageLocal(f.Name, f.MimeType, f.Bytes)).ToList();
        Items.Add(new UserItem { Text = text, Media = media });
        Sounds.Play("send");
        Updated?.Invoke();
        Exists = true;
        EnsureWork();
        await RunAsync(content);
    }

    /// <summary>Slash completions come from the gateway's own completer, so they match the CLI and Desktop.</summary>
    private async Task UpdateSuggestionsAsync(string text)
    {
        var version = ++_slashVersion;
        if (!text.StartsWith('/') || text.Contains('\n'))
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
        Updated?.Invoke();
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
        Updated?.Invoke();
    }

    /// <summary>Enter while a reply runs: hand the text to the running turn without interrupting it.</summary>
    private async Task SteerAsync(string text)
    {
        Draft = "";
        Error = null;
        var item = new UserItem { Text = text, IsSteer = true };
        Items.Add(item);
        Updated?.Invoke();
        try
        {
            var status = await Bridge.SteerAsync(ThreadId, text);
            if (status == "rejected") throw new InvalidOperationException("Hermes can’t take a note in the middle of this step.");
        }
        catch (Exception e)
        {
            Items.Remove(item);
            Draft = text;
            Error = Errors.Friendly(e, Bridge);
            return;
        }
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
    [RelayCommand]
    private async Task RedirectAsync()
    {
        if (_lastSteer is not { } last) return;
        _lastSteer = null;
        SteerNote = "redirecting…";
        _cts?.Cancel();
        try
        {
            await Bridge.InterruptAsync(ThreadId);
        }
        catch (Exception e)
        {
            _lastSteer = last;
            SteerNote = "couldn’t stop the original reply";
            Draft = last.Text;
            Error = $"Couldn’t stop the original reply — {Errors.Friendly(e, Bridge)}";
            OnPropertyChanged(nameof(CanRedirect));
            return;
        }
        for (var i = 0; i < 60 && IsRunning; i++) await Task.Delay(100);
        if (IsRunning)
        {
            _lastSteer = last;
            SteerNote = "couldn’t stop the original reply";
            Draft = last.Text;
            Error = "The original reply is still running; your message was not sent.";
            OnPropertyChanged(nameof(CanRedirect));
            return;
        }
        Items.Remove(last.Item);
        SteerNote = null;
        Draft = last.Text;
        await SendAsync();
    }

    /// <summary>A generated card asked to send a prompt: send it without losing what you were typing.</summary>
    public void SendPrompt(string text)
    {
        if (IsRunning || string.IsNullOrWhiteSpace(text)) return;
        var kept = Draft;
        Draft = text;
        if (SendCommand.CanExecute(null)) SendCommand.Execute(null);
        Draft = kept;
    }

    [RelayCommand]
    private async Task StopAsync()
    {
        Sounds.Play("stop");
        _cts?.Cancel();
        var remote = _remoteCts;
        remote?.Cancel();
        _remoteCts = null;
        try { await Bridge.InterruptAsync(ThreadId); } catch (Exception e) { Error = Errors.Friendly(e, Bridge); }
        if (remote is not null) { SetWorkingSubagents(null); IsRunning = false; Updated?.Invoke(); }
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
                JsonNode? opened;
                string? sessionId = null;
                try
                {
                    if (botProfile is null)
                    {
                        sessionId = isAgent ? thread : SessionId ?? await Bridge.SessionIdForAsync(thread);
                        if (sessionId is null) continue;
                        if (!isAgent) SessionId = sessionId;
                    }
                    opened = botProfile is null ? await Bridge.OpenThreadAsync(sessionId!) : await Bridge.OpenBotAsync(botProfile);
                }
                catch (OperationCanceledException) { return true; }
                catch { continue; }
                if (version != _openVersion || thread != ThreadId) return true;
                var messages = opened["messages"]?.AsArray() ?? [];
                var running = opened["running"]?.GetValue<bool>() == true;
                // A still-running thread may have nothing stored: keep the bubbles on screen.
                if (StreamRecovery.ShouldReplaceTranscript(running, messages.Count))
                {
                    // Replace the transcript exactly like the open path does.
                    Items.Clear();
                    var history = HistoryBuilder.Build(messages);
                    if (history.Count > MaxHistoryItems)
                    {
                        Items.Add(new NoteItem { Text = $"{history.Count - MaxHistoryItems:N0} earlier items are not shown here." });
                        history = history.GetRange(history.Count - MaxHistoryItems, MaxHistoryItems);
                    }
                    foreach (var item in history) Items.Add(item);
                    _messages.Clear();
                    _tools.Clear();
                    _work = null;
                    _thought = null;
                }
                if (running)
                {
                    _resumedToRemote = true;
                    _remoteCts?.Cancel();
                    _remoteCts = new CancellationTokenSource();
                    _ = WatchRemoteAsync(sessionId ?? "", botProfile, version, _remoteCts.Token);
                }
                Updated?.Invoke();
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
            _monitor.SetReconnecting(false);
        }
    }

    private bool _resumedToRemote;
    private bool _resumed;

    private async Task RunAsync(JsonNode content)
    {
        var runVersion = ++_runVersion;
        var openVersion = _openVersion;
        var threadId = ThreadId;
        bool Current() => runVersion == _runVersion && openVersion == _openVersion && threadId == ThreadId;
        var finished = false;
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
                Handle(ev);
                Updated?.Invoke();
            }
            finished = Error is null;
        }
        catch (OperationCanceledException)
        {
            // Stopped by the user.
        }
        catch (Exception e)
        {
            if (!Current()) return;
            if (!await TryResumeAsync(e))
            {
                Error = Errors.Friendly(e, Bridge);
                Sounds.Play("error");
            }
        }
        finally
        {
            if (Current())
            {
            if (_resumedToRemote)
            {
                // The reply is still being written on the PC; WatchRemoteAsync ends it instead —
                // no end-of-run sound, toast or sidebar refresh for a run that has not ended.
                Updated?.Invoke();
            }
            else
            {
                if (_resumed && Error is null) finished = true;
                SetWorkingSubagents(null);
                CloseWork();
                foreach (var reply in Items.OfType<AssistantItem>()) reply.Streaming = false;
                IsRunning = false;
                Updated?.Invoke();
                RunFinished?.Invoke();
                // Only worth a sound if you went elsewhere while Hermes worked.
                // A quiet chime while you watch, a clearer one if you went elsewhere.
                if (finished) Sounds.Play("done", App.IsActive ? 0.14 : 0.3);
                // The session is minted lazily by the first run; pick it up so toasts can reopen the chat.
                if (SessionId is null && AgentName is null)
                {
                    try
                    {
                        var learned = await Bridge.SessionIdForAsync(threadId);
                        if (Current() && learned is { Length: > 0 })
                        {
                            SessionId = learned;
                            SessionChanged?.Invoke(learned);
                        }
                    }
                    catch { }
                }
                // And a toast when the window is not in front (stopped runs say nothing).
                if (!App.IsActive)
                {
                    if (finished) Notifications.Show($"Done · {ToastTitle()}", ReplyPreview(), OpenId());
                    else if (Error is not null) Notifications.Show($"Error · {ToastTitle()}", null, OpenId());
                }
            }
            }
        }
    }

    private CancellationTokenSource? _kaomojiCts;

    private void StopKaomojiLoop()
    {
        try { _kaomojiCts?.Cancel(); } catch { }
        _kaomojiCts = null;
    }

    private void StartKaomojiLoop(WorkItem work)
    {
        StopKaomojiLoop();
        var cts = new CancellationTokenSource();
        _kaomojiCts = cts;
        _ = RunKaomojiLoopAsync(work, cts.Token);
    }

    private async Task RunKaomojiLoopAsync(WorkItem work, CancellationToken ct)
    {
        try
        {
            while (!ct.IsCancellationRequested && work.Live)
            {
                await Task.Delay(2600, ct);
                if (!ct.IsCancellationRequested && work.Live)
                    work.AdvanceKaomoji();
            }
        }
        catch (OperationCanceledException) { }
    }

    private void CloseWork()
    {
        StopKaomojiLoop();
        if (_work is { } work)
        {
            // A run that answered straight away never worked: drop the empty row instead of claiming it did.
            if (work.Entries.Count == 0) Items.Remove(work);
            else work.Finish();
        }
        _work = null;
        _thought = null;
    }

    private WorkItem EnsureWork()
    {
        if (_work is { Live: true }) return _work;
        _work = new WorkItem();
        // Hermes opens the reply before it starts thinking: keep the fold above an answer that has not begun.
        if (Items.Count > 0 && Items[^1] is AssistantItem { Text.Length: 0 }) Items.Insert(Items.Count - 1, _work);
        else Items.Add(_work);
        StartKaomojiLoop(_work);
        return _work;
    }

    private void Handle(JsonObject ev)
    {
        switch (ev["type"]?.GetValue<string>())
        {
            case "TEXT_MESSAGE_START":
            {
                CloseWork();
                var id = ev["messageId"]?.GetValue<string>() ?? Guid.NewGuid().ToString();
                var item = new AssistantItem { MessageId = id, Streaming = true };
                _messages[id] = item;
                Items.Add(item);
                break;
            }
            case "TEXT_MESSAGE_CONTENT":
                if (ev["messageId"]?.GetValue<string>() is { } mid && _messages.TryGetValue(mid, out var message))
                {
                    var delta = ev["delta"]?.GetValue<string>() ?? "";
                    // The answer has started, so the thinking is over: freeze its duration now.
                    if (delta.Length > 0) CloseWork();
                    // The first words have arrived: a soft acknowledgement (quieter when you are looking at the window).
                    if (delta.Length > 0 && !_heardReply)
                    {
                        _heardReply = true;
                        Sounds.Play("receive", App.IsActive ? 0.16 : 0.3);
                    }
                    message.Text += delta;
                }
                break;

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
                work.SetToolStatus(name);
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
                var status = ev["value"]?["text"]?.GetValue<string>();
                EnsureWork().SetLiveStatus(status);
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
                var activity = new ActivityItem { MessageId = id, Content = (JsonObject)card.DeepClone() };
                if (_activities.TryGetValue(id, out var previous) && Items.IndexOf(previous) is var at and >= 0) Items[at] = activity;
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
        item.Responder = async (value, label) =>
        {
            item.Error = null;
            try
            {
                await Bridge.RespondPromptAsync(ThreadId, kind, promptId, value, generation);
                item.Answer = isApproval ? (value == "deny" ? "denied" : $"approved — {label.ToLowerInvariant()}") : $"answered — {label}";
            }
            catch (Exception e)
            {
                item.Error = e.Message.Contains("stale", StringComparison.OrdinalIgnoreCase) ? "This request has expired." : e.Message;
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
