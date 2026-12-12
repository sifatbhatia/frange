using System.Collections.ObjectModel;
using System.Text.Json.Nodes;
using System.Windows.Input;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Hermes.Models;
using Hermes.Services;

namespace Hermes.ViewModels;

/// <summary>One completion offered while typing @ in a room composer.</summary>
public sealed class RoomMentionSuggestion(string handle, string detail, Action<RoomMentionSuggestion> apply)
{
    private ICommand? _apply;
    public string Handle { get; } = handle;
    public string Detail { get; } = detail;
    public string Display => "@" + handle;
    public ICommand ApplyCommand => _apply ??= new RelayCommand(() => apply(this));
}

/// <summary>
/// Screen state for one hosted room. Event-log rows merge by stable projection id; approvals are
/// current-driver projections and are replaced wholesale, exactly like the Android room model.
/// </summary>
public sealed record PendingRoomAttachment(string Name, string Mime, string DataBase64, string SizeLabel);

public sealed partial class RoomViewModel : ObservableObject
{
    private readonly RoomsService _rooms;
    private readonly RoomTranscriptProjection _projection = new();
    private readonly SemaphoreSlim _refreshLock = new(1, 1);
    private readonly Dictionary<string, RoomRowItem> _rowItems = [];
    private readonly Dictionary<string, RoomApprovalRowItem> _approvalItems = [];
    private readonly HashSet<string> _retryingTasks = [];
    private readonly HashSet<string> _continuingDiscussions = [];
    private readonly HashSet<string> _continuedDiscussions = [];
    private readonly HashSet<string> _respondingApprovals = [];
    private readonly Dictionary<string, string> _approvalAnswers = [];
    private readonly Dictionary<string, string> _approvalErrors = [];
    private readonly List<RoomMentionSuggestion> _mentionTargets = [];
    private CancellationTokenSource? _cts;
    private bool _started;
    private bool _opened;
    private bool _openingCall;
    private long _cursorSeq;
    private long? _oldestEventSeq;
    private string _actionsFingerprint = "";
    private List<JsonObject> _pendingActions = [];
    private RoomMentionContext? _mention;
    private int _mentionCaret;

    public RoomViewModel(RoomsService rooms, RoomSummary initialRoom)
    {
        _rooms = rooms;
        Room = initialRoom;
        RoomId = initialRoom.StableId;
        var reducedMotion = false;
        try { reducedMotion = !new Windows.UI.ViewManagement.UISettings().AnimationsEnabled; } catch { }
        _cadence = new RoomCadenceQueue(reducedMotion);
        Rows.CollectionChanged += (_, _) =>
        {
            OnPropertyChanged(nameof(IsEmpty));
            OnPropertyChanged(nameof(ShowEmpty));
        };
        Presence.CollectionChanged += (_, _) => NotifyActivityState();
        TypingIndicators.CollectionChanged += (_, _) => OnPropertyChanged(nameof(HasTypingIndicators));
        MentionSuggestions.CollectionChanged += (_, _) => OnPropertyChanged(nameof(HasMentionSuggestions));
        RebuildMentionTargets();
    }

    public string RoomId { get; }

    [ObservableProperty] public partial RoomSummary Room { get; set; }
    [ObservableProperty] public partial RoomContext? Context { get; set; }
    [ObservableProperty] public partial RoomDriverStatus? Driver { get; set; }
    [ObservableProperty] public partial RoomPaging? Paging { get; set; }
    [ObservableProperty] public partial bool Opening { get; set; }
    [ObservableProperty] public partial bool LoadingOlder { get; set; }
    [ObservableProperty] public partial bool HasOlder { get; set; }
    [ObservableProperty] public partial bool Sending { get; set; }
    [ObservableProperty] public partial bool Stopping { get; set; }
    [ObservableProperty] public partial bool ChangeEvents { get; set; }
    [ObservableProperty] public partial string Draft { get; set; } = "";
    [ObservableProperty] public partial string? Error { get; set; }

    public ObservableCollection<RoomRowItem> Rows { get; } = [];
    public ObservableCollection<RoomPresenceEntry> Presence { get; } = [];
    public ObservableCollection<RoomTypingIndicator> TypingIndicators { get; } = [];
    public ObservableCollection<RoomMentionSuggestion> MentionSuggestions { get; } = [];

    private readonly RoomCadenceQueue _cadence;
    private Task? _revealTask;

    public bool HasTypingIndicators => TypingIndicators.Count > 0;

    /// <summary>Raised after transcript-affecting state changes so the view can maintain its scroll position.</summary>
    public event Action? Updated;

    /// <summary>Raised after mention completion rewrote the draft; the value is the caret position.</summary>
    public event Action<int>? DraftReplaced;

    public string Title => string.IsNullOrWhiteSpace(Room.Name) ? "Room" : Room.Name!;
    public int MemberCount => Room.Members?.Count ?? Room.MemberCount;
    public string MemberCountText => $"{MemberCount} member{(MemberCount == 1 ? "" : "s")}";
    public bool Running => Room.State is "running" or "blocked" || Presence.Count > 0;
    public bool IsEmpty => Rows.Count == 0;
    public bool ShowEmpty => IsEmpty && !Opening;
    public bool HasError => !string.IsNullOrEmpty(Error);
    public ObservableCollection<PendingRoomAttachment> PendingAttachments { get; } = [];
    public bool HasPendingAttachments => PendingAttachments.Count > 0;
    public bool CanSend => !Sending && !Opening && (!string.IsNullOrWhiteSpace(Draft) || PendingAttachments.Count > 0) && Room.State != "disbanded";

    public const int MaxAttachments = 10;

    public void AddAttachment(string name, string mime, byte[] bytes)
    {
        if (bytes.Length == 0) return;
        if (PendingAttachments.Count >= MaxAttachments)
        {
            Error = $"You can attach up to {MaxAttachments} files at a time.";
            return;
        }
        Error = null;
        var label = bytes.Length < 1024 ? $"{bytes.Length} B"
            : bytes.Length < 1024 * 1024 ? $"{bytes.Length / 1024.0:F0} KB"
            : $"{bytes.Length / (1024.0 * 1024.0):F1} MB";
        PendingAttachments.Add(new PendingRoomAttachment(name, mime, Convert.ToBase64String(bytes), label));
        OnPropertyChanged(nameof(HasPendingAttachments));
        OnPropertyChanged(nameof(CanSend));
    }

    public void RemoveAttachment(PendingRoomAttachment item)
    {
        if (PendingAttachments.Remove(item))
        {
            OnPropertyChanged(nameof(HasPendingAttachments));
            OnPropertyChanged(nameof(CanSend));
        }
    }
    public bool CanLoadOlder => HasOlder && !LoadingOlder && !Opening;
    public bool HasMentionSuggestions => MentionSuggestions.Count > 0;
    public string Placeholder => $"Message {Title}";
    public bool ShowPresence => Running || Presence.Count > 0;
    public bool PresenceIsEmpty => Presence.Count == 0;
    public bool PresenceAttention => Room.State == "blocked" || Driver?.Blocked == true;
    public string PresenceEmptyLabel => PresenceAttention ? "Attention needed" : Driver?.Working == true ? "Room working…" : "Room active…";
    public string StopLabel => Stopping ? "Stopping…" : "Stop";
    public bool StopButtonEnabled => !Stopping;

    public string RoutingLabel
    {
        get
        {
            if (string.Equals(Context?.Routing, "auto", StringComparison.OrdinalIgnoreCase))
                return "Auto";
            if (string.Equals(Context?.Routing, "lead", StringComparison.OrdinalIgnoreCase))
            {
                var lead = Room.Members?.FirstOrDefault(m => m.MemberId == Context?.LeadMemberId);
                var handle = lead?.Handle ?? lead?.Profile ?? Context?.LeadMemberId;
                if (!string.IsNullOrWhiteSpace(handle)) return $"Lead: @{handle}";
            }
            return "Everyone";
        }
    }

    public string AddressingHint =>
        RoomCadenceQueue.AddressingLabel(Draft, Room.Members, Context?.Routing, Context?.LeadMemberId);

    public async Task SetRoutingAsync(string routing, string? leadMemberId = null)
    {
        try
        {
            await _rooms.UpdateContextAsync(
                RoomId,
                Context?.Purpose ?? "",
                Context?.Notes ?? "",
                routing,
                leadMemberId);
            await RefreshNowAsync(forceRows: true);
        }
        catch (Exception ex)
        {
            Error = Errors.Friendly(ex, _rooms.Bridge);
        }
    }

    public RoomContinueDiscussion? VisibleContinueTarget
    {
        get
        {
            var row = _projection.Rows.LastOrDefault(candidate => candidate.ContinueDiscussion?.DiscussionEventId is { Length: > 0 });
            var target = row?.ContinueDiscussion;
            if (row is null || target?.DiscussionEventId is not { Length: > 0 } id || _continuedDiscussions.Contains(id)) return null;
            var seq = row.Seq ?? long.MaxValue;
            var superseded = _projection.Rows.Any(candidate => (candidate.Seq ?? 0) > seq && (candidate.Role == "user" || candidate.Kind == "room.continued"));
            return superseded ? null : target;
        }
    }

    public bool ShowHeaderContinue => VisibleContinueTarget is not null && !Running;
    public bool HeaderContinueEnabled => VisibleContinueTarget?.DiscussionEventId is { Length: > 0 } id && !_continuingDiscussions.Contains(id);
    public string HeaderContinueLabel => VisibleContinueTarget?.DiscussionEventId is { Length: > 0 } id && _continuingDiscussions.Contains(id) ? "Continuing…" : "Continue";

    partial void OnRoomChanged(RoomSummary value)
    {
        RebuildMentionTargets();
        NotifyActivityState();
        OnPropertyChanged(nameof(Title));
        OnPropertyChanged(nameof(MemberCount));
        OnPropertyChanged(nameof(MemberCountText));
        OnPropertyChanged(nameof(Placeholder));
        OnPropertyChanged(nameof(CanSend));
    }

    partial void OnDriverChanged(RoomDriverStatus? value) => NotifyActivityState();
    partial void OnOpeningChanged(bool value)
    {
        OnPropertyChanged(nameof(ShowEmpty));
        OnPropertyChanged(nameof(CanSend));
        OnPropertyChanged(nameof(CanLoadOlder));
    }

    partial void OnLoadingOlderChanged(bool value) => OnPropertyChanged(nameof(CanLoadOlder));
    partial void OnHasOlderChanged(bool value) => OnPropertyChanged(nameof(CanLoadOlder));
    partial void OnSendingChanged(bool value) => OnPropertyChanged(nameof(CanSend));
    partial void OnStoppingChanged(bool value)
    {
        OnPropertyChanged(nameof(StopLabel));
        OnPropertyChanged(nameof(StopButtonEnabled));
    }
    partial void OnErrorChanged(string? value) => OnPropertyChanged(nameof(HasError));

    partial void OnDraftChanged(string value)
    {
        OnPropertyChanged(nameof(CanSend));
        OnPropertyChanged(nameof(AddressingHint));
        UpdateMentionSuggestions(_mentionCaret);
    }

    partial void OnContextChanged(RoomContext? value)
    {
        OnPropertyChanged(nameof(RoutingLabel));
        OnPropertyChanged(nameof(AddressingHint));
    }

    private void NotifyActivityState()
    {
        OnPropertyChanged(nameof(Running));
        OnPropertyChanged(nameof(ShowPresence));
        OnPropertyChanged(nameof(PresenceIsEmpty));
        OnPropertyChanged(nameof(PresenceAttention));
        OnPropertyChanged(nameof(PresenceEmptyLabel));
        OnPropertyChanged(nameof(ShowHeaderContinue));
    }

    public void Start()
    {
        if (_started || RoomId.Length == 0) return;
        _started = true;
        _cts = new CancellationTokenSource();
        var token = _cts.Token;
        _ = OpenInitialAsync(token);
        _ = PollLoopAsync(token);
        _ = EventLoopAsync(token);
    }

    public void Close()
    {
        _cts?.Cancel();
        _cts = null;
        _started = false;
    }

    private static string Fingerprint(IEnumerable<JsonObject>? actions) =>
        string.Join("|", (actions ?? []).Select(action => action.ToJsonString()));

    private void ApplyMeta(RoomOpenResponse response)
    {
        if (response.Room is not null) Room = response.Room;
        if (response.Context is not null) Context = response.Context;
        if (response.Driver is not null) Driver = response.Driver;
        if (response.ChangeEvents is { } changeEvents) ChangeEvents = changeEvents;
        if (response.Paging is not null) Paging = response.Paging;
        if (response.Presence is { } presence)
        {
            Presence.Clear();
            foreach (var entry in presence) Presence.Add(entry);
        }
        if (response.PendingActions is { } actions) _pendingActions = actions;
        SyncTypingIndicators();
    }

    private void SyncTypingIndicators()
    {
        var desired = _cadence.TypingIndicators(Presence);
        for (var i = 0; i < desired.Count; i++)
        {
            if (i < TypingIndicators.Count)
            {
                if (TypingIndicators[i] != desired[i]) TypingIndicators[i] = desired[i];
            }
            else TypingIndicators.Add(desired[i]);
        }
        while (TypingIndicators.Count > desired.Count) TypingIndicators.RemoveAt(TypingIndicators.Count - 1);
    }

    private void ScheduleRevealIfNeeded()
    {
        if (!_cadence.HasPending || (_revealTask is not null && !_revealTask.IsCompleted)) return;
        var ct = _cts?.Token ?? CancellationToken.None;
        _revealTask = RevealLoopAsync(ct);
    }

    private async Task RevealLoopAsync(CancellationToken ct)
    {
        try
        {
            while (_cadence.HasPending && !ct.IsCancellationRequested)
            {
                var wait = _cadence.NextDelayMs();
                if (wait > 0) await Task.Delay(wait, ct);
                _cadence.RevealNext();
                PublishRows();
            }
        }
        catch (OperationCanceledException) { }
    }

    private async Task OpenInitialAsync(CancellationToken ct)
    {
        if (_openingCall) return;
        _openingCall = true;
        Opening = true;
        try
        {
            var response = await _rooms.OpenAsync(RoomId, limit: 100, ct: ct);
            ApplyMeta(response);
            _projection.Replace(response.Rows ?? []);
            _cadence.MarkInitialOpen(_projection.LogRows);
            _cursorSeq = response.Paging?.Cursor ?? response.Paging?.LatestSeq ?? response.Room?.LatestSeq ?? 0;
            _oldestEventSeq = response.Paging?.OldestSeq ?? _projection.LogRows.Select(row => row.Seq).Where(seq => seq is not null).Min();
            HasOlder = response.Paging?.HasOlder == true;
            _actionsFingerprint = Fingerprint(response.PendingActions);
            _opened = true;
            Error = null;
            PublishRows();
        }
        catch (OperationCanceledException) { }
        catch (Exception error)
        {
            Error = Errors.Friendly(error, _rooms.Bridge);
        }
        finally
        {
            _openingCall = false;
            Opening = false;
        }
    }

    private async Task PollLoopAsync(CancellationToken ct)
    {
        var idleTicks = 0;
        try
        {
            while (!ct.IsCancellationRequested)
            {
                await Task.Delay(3000, ct);
                if (!_opened)
                {
                    // The first open can race a bridge/gateway reconnect. Keep retrying quietly.
                    if (!_openingCall) await OpenInitialAsync(ct);
                    continue;
                }
                var active = Running || _pendingActions.Count > 0;
                idleTicks = active ? 0 : idleTicks + 1;
                // Active rooms are polled every tick. Idle rooms keep a slower backstop in case the
                // invalidation stream is down or the gateway does not emit groups.changed.
                var idleDue = idleTicks >= (ChangeEvents ? 5 : 3);
                if (!active && !idleDue) continue;
                if (idleDue) idleTicks = 0;
                await RefreshNowAsync(ct: ct);
            }
        }
        catch (OperationCanceledException) { }
    }

    private async Task EventLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await _rooms.EventsAsync(async change =>
                {
                    if (change.RoomIds is null || change.RoomIds.Contains(RoomId)) await RefreshNowAsync(forceRows: true, ct: ct);
                }, ct);
                await Task.Delay(1500, ct);
            }
            catch (OperationCanceledException)
            {
                return;
            }
            catch (BridgeException error) when (error.Status is >= 400 and < 500)
            {
                // A bridge without a stream-capable gateway connection answers 4xx; polling remains the honest path.
                return;
            }
            catch
            {
                try { await Task.Delay(2000, ct); } catch (OperationCanceledException) { return; }
            }
        }
    }

    private RoomRowItem Dress(RoomTranscriptRow row, int index)
    {
        var key = RoomTranscriptProjection.RowKey(row, index);
        RoomRowItem Create()
        {
            if (row.Role == "user") return new RoomUserRowItem(key, row);
            if (row.Role == "assistant")
            {
                if (RoomApproval.Parse(row) is { } approval)
                {
                    return new RoomApprovalRowItem(
                        key,
                        row,
                        approval,
                        ApproveAsync,
                        _approvalAnswers.TryGetValue(approval.Prompt.PromptId, out var answer) ? answer : null,
                        _approvalErrors.TryGetValue(approval.Prompt.PromptId, out var error) ? error : null,
                        _respondingApprovals.Contains(approval.Prompt.PromptId));
                }
                if (row.ToolCalls?.Any(call => call.Function?.Name == "hermes_prompt_approval") == true) return new RoomUnreadableApprovalRowItem(key, row);
                return new RoomMemberRowItem(key, row);
            }
            if (row.Role == "system" && row.Tone != "round" && row.Kind != "room.round")
            {
                return new RoomSystemRowItem(
                    key,
                    row,
                    expanded: false,
                    retrying: row.Retry?.TaskId is { } taskId && _retryingTasks.Contains(taskId),
                    continuing: row.ContinueDiscussion?.DiscussionEventId is { } discussion && _continuingDiscussions.Contains(discussion),
                    continued: row.ContinueDiscussion?.DiscussionEventId is { } done && _continuedDiscussions.Contains(done),
                    RetryAsync,
                    ContinueAsync);
            }
            if (row.Role == "system" || row.Tone == "round" || row.Kind == "room.round") return new RoomRoundRowItem(key, row);
            return new RoomSystemRowItem(key, row, false, false, false, false, RetryAsync, ContinueAsync);
        }

        var fresh = Create();
        if (_rowItems.TryGetValue(key, out var existing) && RoomRowReuse.CanReuse(existing, fresh, row))
        {
            if (existing is RoomSystemRowItem system)
            {
                system.UpdateState(
                    row.Retry?.TaskId is { } taskId && _retryingTasks.Contains(taskId),
                    row.ContinueDiscussion?.DiscussionEventId is { } discussion && _continuingDiscussions.Contains(discussion),
                    row.ContinueDiscussion?.DiscussionEventId is { } done && _continuedDiscussions.Contains(done));
                return existing;
            }
            if (existing is RoomApprovalRowItem approvalItem && fresh is RoomApprovalRowItem freshApproval)
            {
                var promptId = freshApproval.Approval.Prompt.PromptId;
                approvalItem.Answer = _approvalAnswers.TryGetValue(promptId, out var answer) ? answer : null;
                approvalItem.Error = _approvalErrors.TryGetValue(promptId, out var error) ? error : null;
                approvalItem.Responding = _respondingApprovals.Contains(promptId);
                _approvalItems[promptId] = approvalItem;
                return existing;
            }
            return existing;
        }
        if (fresh is RoomApprovalRowItem createdApproval) _approvalItems[createdApproval.Approval.Prompt.PromptId] = createdApproval;
        return fresh;
    }

    private void PublishRows()
    {
        var wire = _projection.Rows;
        var desired = new List<RoomRowItem>(wire.Count);
        var nextByKey = new Dictionary<string, RoomRowItem>();
        _approvalItems.Clear();
        var cleanMode = string.Equals(Context?.Routing, "auto", StringComparison.OrdinalIgnoreCase)
            || (Context?.Purpose?.Contains("group chat", StringComparison.OrdinalIgnoreCase) ?? false);
        for (var i = 0; i < wire.Count; i++)
        {
            var row = wire[i];
            if (cleanMode && row.Role == "system" && row.Tone != "error" && row.ContinueDiscussion is null
                && (row.Kind is "room.round" or "room.activity" or "room.routed" or "room.context_set" || row.Tone == "round"))
            {
                continue;
            }
            var key = RoomTranscriptProjection.RowKey(row, i);
            if (_cadence.IsHidden(key)) continue;
            var item = Dress(row, i);
            desired.Add(item);
            nextByKey[item.Key] = item;
        }

        _rowItems.Clear();
        foreach (var pair in nextByKey) _rowItems[pair.Key] = pair.Value;

        for (var i = 0; i < desired.Count; i++)
        {
            if (i < Rows.Count)
            {
                if (!ReferenceEquals(Rows[i], desired[i])) Rows[i] = desired[i];
            }
            else Rows.Add(desired[i]);
        }
        while (Rows.Count > desired.Count) Rows.RemoveAt(Rows.Count - 1);
        SyncTypingIndicators();
        OnPropertyChanged(nameof(VisibleContinueTarget));
        OnPropertyChanged(nameof(ShowHeaderContinue));
        OnPropertyChanged(nameof(HeaderContinueEnabled));
        OnPropertyChanged(nameof(HeaderContinueLabel));
        Updated?.Invoke();
    }

    /// <summary>Status first; rows only when the log sequence or the pending-action projection moved.</summary>
    private async Task RefreshLockedAsync(bool forceRows, CancellationToken ct)
    {
        var status = await _rooms.OpenAsync(RoomId, statusOnly: true, ct: ct);
        ApplyMeta(status);
        var remoteLatest = status.Paging?.LatestSeq ?? status.Room?.LatestSeq ?? Room.LatestSeq ?? _cursorSeq;
        var statusFingerprint = Fingerprint(status.PendingActions);
        var needRows = forceRows || remoteLatest > _cursorSeq || statusFingerprint != _actionsFingerprint;
        var newestFingerprint = statusFingerprint;
        var attempts = 0;
        while (needRows && attempts < 10)
        {
            attempts++;
            var delta = await _rooms.OpenAsync(RoomId, sinceSeq: _cursorSeq, limit: 100, ct: ct);
            ApplyMeta(delta);
            _projection.Merge(delta.Rows ?? []);
            _cadence.IngestLive(_projection.LogRows);
            _cursorSeq = Math.Max(_cursorSeq, delta.Paging?.Cursor ?? _cursorSeq);
            newestFingerprint = Fingerprint(delta.PendingActions);
            needRows = delta.Paging?.HasMore == true;
            PublishRows();
            ScheduleRevealIfNeeded();
        }
        _actionsFingerprint = newestFingerprint;
    }

    private async Task RefreshNowAsync(bool forceRows = false, CancellationToken ct = default)
    {
        await _refreshLock.WaitAsync(ct);
        try
        {
            await RefreshLockedAsync(forceRows, ct);
            Error = null;
        }
        catch (OperationCanceledException) { throw; }
        catch (Exception error)
        {
            Error = Errors.Friendly(error, _rooms.Bridge);
        }
        finally
        {
            _refreshLock.Release();
        }
    }

    public void LoadOlder()
    {
        if (!CanLoadOlder) return;
        var before = _oldestEventSeq ?? _projection.LogRows.Select(row => row.Seq).Where(seq => seq is not null).Min();
        if (before is null or <= 1)
        {
            HasOlder = false;
            return;
        }
        LoadingOlder = true;
        var ct = _cts?.Token ?? CancellationToken.None;
        _ = Task.Run(async () =>
        {
            try
            {
                var response = await _rooms.OpenAsync(RoomId, beforeSeq: before.Value, limit: 50, ct: ct);
                await App.RunOnUiAsync(() =>
                {
                    _projection.Prepend(response.Rows ?? []);
                    _cadence.IngestHistory(_projection.LogRows);
                    _oldestEventSeq = response.Paging?.OldestSeq;
                    HasOlder = response.Paging?.HasOlder == true;
                    Error = null;
                    PublishRows();
                    return Task.CompletedTask;
                });
            }
            catch (OperationCanceledException) { }
            catch (Exception error)
            {
                await App.RunOnUiAsync(() =>
                {
                    Error = Errors.Friendly(error, _rooms.Bridge);
                    return Task.CompletedTask;
                });
            }
            finally
            {
                await App.RunOnUiAsync(() =>
                {
                    LoadingOlder = false;
                    return Task.CompletedTask;
                });
            }
        }, ct);
    }

    [RelayCommand]
    private async Task SendAsync()
    {
        var text = Draft.Trim();
        var pending = PendingAttachments.ToList();
        if (Sending || Opening || (text.Length == 0 && pending.Count == 0) || Room.State == "disbanded") return;
        Sending = true;
        Error = null;
        Draft = "";
        PendingAttachments.Clear();
        OnPropertyChanged(nameof(HasPendingAttachments));
        OnPropertyChanged(nameof(CanSend));
        Sounds.Play("send");
        try
        {
            var payloadAttachments = pending.Count > 0
                ? pending.Select(a => new System.Text.Json.Nodes.JsonObject
                {
                    ["name"] = a.Name,
                    ["mime"] = a.Mime,
                    ["dataBase64"] = a.DataBase64,
                }).ToList()
                : null;
            await _rooms.SendAsync(RoomId, text, Guid.NewGuid().ToString(), payloadAttachments);
            await RefreshNowAsync(forceRows: true);
        }
        catch (RoomNotAdmittedException refusal)
        {
            // admitted:false is the only safe failure to hand back: nothing entered the room log.
            var returned = refusal.Text ?? text;
            Draft = string.IsNullOrWhiteSpace(Draft) ? returned : returned + "\n" + Draft;
            foreach (var a in pending) PendingAttachments.Add(a);
            OnPropertyChanged(nameof(HasPendingAttachments));
            OnPropertyChanged(nameof(CanSend));
            Error = refusal.Message;
        }
        catch (Exception error)
        {
            // After commit a failed preparation still means the user message may be in the room.
            Error = Errors.Friendly(error, _rooms.Bridge);
        }
        finally
        {
            Sending = false;
        }
    }

    [RelayCommand]
    private async Task StopAsync()
    {
        if (Stopping) return;
        Stopping = true;
        Sounds.Play("stop");
        try
        {
            await _rooms.StopAsync(RoomId);
            await RefreshNowAsync(forceRows: true);
        }
        catch (Exception error)
        {
            Error = Errors.Friendly(error, _rooms.Bridge);
        }
        finally
        {
            Stopping = false;
        }
    }

    public async Task RetryAsync(RoomRetry retry)
    {
        if (retry.TaskId is not { Length: > 0 } taskId || !_retryingTasks.Add(taskId)) return;
        PublishRows();
        try
        {
            await _rooms.RetryAsync(RoomId, taskId, retry.MemberId);
            await RefreshNowAsync(forceRows: true);
        }
        catch (Exception error)
        {
            Error = Errors.Friendly(error, _rooms.Bridge);
        }
        finally
        {
            _retryingTasks.Remove(taskId);
            PublishRows();
        }
    }

    [RelayCommand]
    private async Task ContinueHeaderAsync()
    {
        if (VisibleContinueTarget is { } target) await ContinueAsync(target);
    }

    public async Task ContinueAsync(RoomContinueDiscussion target)
    {
        if (target.DiscussionEventId is not { Length: > 0 } id || !_continuingDiscussions.Add(id)) return;
        PublishRows();
        try
        {
            await _rooms.ContinueAsync(RoomId, id);
            _continuedDiscussions.Add(id);
            await RefreshNowAsync(forceRows: true);
        }
        catch (Exception error)
        {
            Error = Errors.Friendly(error, _rooms.Bridge);
        }
        finally
        {
            _continuingDiscussions.Remove(id);
            PublishRows();
        }
    }

    private void UpdateApprovalItem(string promptId)
    {
        if (!_approvalItems.TryGetValue(promptId, out var item)) return;
        item.Answer = _approvalAnswers.TryGetValue(promptId, out var answer) ? answer : null;
        item.Error = _approvalErrors.TryGetValue(promptId, out var error) ? error : null;
        item.Responding = _respondingApprovals.Contains(promptId);
    }

    private async Task ApproveAsync(RoomApproval approval, string choice, string label)
    {
        var promptId = approval.Prompt.PromptId;
        if (!_respondingApprovals.Add(promptId) || _approvalAnswers.ContainsKey(promptId)) return;
        _approvalErrors.Remove(promptId);
        UpdateApprovalItem(promptId);
        try
        {
            await _rooms.ApproveAsync(RoomId, approval.MemberId, approval.TaskId, approval.RequestId, approval.Generation, choice);
            _approvalAnswers[promptId] = choice == "deny" ? "denied" : $"approved — {label.ToLowerInvariant()}";
            UpdateApprovalItem(promptId);
            await RefreshNowAsync(forceRows: true);
        }
        catch (Exception error)
        {
            var message = Errors.Friendly(error, _rooms.Bridge);
            if (message.Contains("stale", StringComparison.OrdinalIgnoreCase) ||
                message.Contains("expired", StringComparison.OrdinalIgnoreCase) ||
                message.Contains("no longer pending", StringComparison.OrdinalIgnoreCase))
            {
                _approvalAnswers[promptId] = "This request has expired.";
            }
            else _approvalErrors[promptId] = message;
        }
        finally
        {
            _respondingApprovals.Remove(promptId);
            UpdateApprovalItem(promptId);
        }
    }

    private void RebuildMentionTargets()
    {
        _mentionTargets.Clear();
        foreach (var member in Room.Members ?? [])
        {
            var handle = member.Handle ?? member.Profile ?? member.MemberId;
            if (string.IsNullOrWhiteSpace(handle)) continue;
            _mentionTargets.Add(new RoomMentionSuggestion(handle, member.DisplayName ?? member.Profile ?? handle, ApplyMention));
        }
        _mentionTargets.Add(new RoomMentionSuggestion("all", "everyone in the room", ApplyMention));
        _mentionTargets.Add(new RoomMentionSuggestion("everyone", "everyone in the room", ApplyMention));
    }

    /// <summary>Update completion from the TextBox's real caret; selection means no mention context.</summary>
    public void UpdateMentionSuggestions(int caret, int selectionLength = 0)
    {
        _mentionCaret = caret;
        _mention = RoomMentions.ActiveMention(Draft, caret, selectionLength);
        MentionSuggestions.Clear();
        if (_mention is null) return;
        foreach (var target in _mentionTargets.Where(target =>
            target.Handle.Contains(_mention.Query, StringComparison.OrdinalIgnoreCase) ||
            target.Detail.Contains(_mention.Query, StringComparison.OrdinalIgnoreCase)).Take(8))
            MentionSuggestions.Add(target);
    }

    public void ApplyMention(RoomMentionSuggestion suggestion)
    {
        if (_mention is null) return;
        var (text, caret) = RoomMentions.Complete(Draft, _mention, suggestion.Handle);
        Draft = text;
        _mentionCaret = caret;
        UpdateMentionSuggestions(caret);
        DraftReplaced?.Invoke(caret);
    }
}
