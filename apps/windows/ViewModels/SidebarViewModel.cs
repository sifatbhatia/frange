using System.Collections.ObjectModel;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using CommunityToolkit.Mvvm.ComponentModel;
using Hermes.Models;
using Hermes.Services;

namespace Hermes.ViewModels;

/// <summary>Every Hermes conversation, from every surface, grouped by day and searchable.</summary>
public sealed partial class SidebarViewModel(BridgeClient bridge) : ObservableObject
{
    private readonly List<SidebarRow> _rows = [];
    private readonly List<SidebarRow> _bots = [];
    private readonly List<SidebarRow> _rooms = [];
    private int _roomRead;
    private string? _roomStatus = "Loading rooms...";
    private readonly List<SidebarRow> _agents = [];
    private readonly List<SidebarRow> _agentThreads = [];
    public IReadOnlyList<string> AgentProjects { get; private set; } = ["Scratch"];
    private readonly BotPresenceService _presence = new(bridge);
    private string? _cursor;
    private bool _loading;
    private bool _loadInFlight;
    private DateTimeOffset _lastPresenceProbe = DateTimeOffset.MinValue;
    private int _generation;
    private int _sessionRead;
    private string? _loadedQuery;
    private string? _activeId;
    private CancellationTokenSource? _debounce;
    private bool _selecting;

    /// <summary>The allow-listed room API. It shares BridgeClient's auth/error/reachability path.</summary>
    public RoomsService Rooms { get; } = new(bridge);

    /// <summary>Live profiles the current gateway says can sit in rooms; the create dialog reads this exact list.</summary>
    public IReadOnlyList<string> SeatableProfiles { get; private set; } = [];

    public ObservableCollection<SidebarEntry> Entries { get; } = [];

    [ObservableProperty]
    public partial string Query { get; set; } = "";

    [ObservableProperty]
    public partial string? Error { get; set; }

    /// <summary>The loaded row for a conversation id, or null (used to name toasts).</summary>
    public SidebarRow? FindRow(string id) => _rows.FirstOrDefault(r => r.Id == id) ?? _agentThreads.FirstOrDefault(r => r.Id == id);
    public bool CanRename(SidebarRow row) => _rows.Contains(row) && row.Title != "Bot Chat";

    /// <summary>The loaded room row by its bare room id or sidebar row id.</summary>
    public SidebarRow? FindRoom(string roomId) => _rooms.FirstOrDefault(r => r.RoomId == roomId || r.Id == roomId || r.Id == "room:" + roomId);

    public bool HasError => !string.IsNullOrEmpty(Error);
    public bool IsEmpty => Entries.Count == 0 && !HasError;

    partial void OnErrorChanged(string? value) => OnPropertyChanged(nameof(HasError));

    partial void OnQueryChanged(string value)
    {
        _debounce?.Cancel();
        _debounce = new CancellationTokenSource();
        var token = _debounce.Token;
        _ = Task.Delay(250, token).ContinueWith(async t =>
        {
            if (!t.IsCanceled) await App.RunOnUiAsync(() => LoadAsync());
        }, TaskScheduler.Default);
    }

    [GeneratedRegex(@"\[Companion app\].*$", RegexOptions.Singleline)]
    private static partial Regex CompanionNote();

    private static string Clean(string? text) => CompanionNote().Replace(Regex.Replace(text ?? "", @"\s+", " "), "").Trim();

    private static bool HasContent(JsonNode s) =>
        (s["message_count"]?.GetValue<double>() ?? 0) > 0 || s["running"]?.GetValue<bool>() == true || Clean(s["title"]?.GetValue<string>() ?? s["preview"]?.GetValue<string>()).Length > 0;

    private static string Group(double ts)
    {
        if (ts <= 0) return "Earlier";
        var date = DateTimeOffset.FromUnixTimeSeconds((long)ts).LocalDateTime.Date;
        var days = (DateTime.Today - date).Days;
        if (days <= 0) return "Today";
        if (days == 1) return "Yesterday";
        if (days < 8) return "Previous 7 days";
        return date.Year == DateTime.Today.Year ? date.ToString("MMMM") : date.ToString("MMMM yyyy");
    }

    private SidebarRow ToRow(JsonNode s)
    {
        var id = s["id"]!.GetValue<string>();
        var title = Clean(s["title"]?.GetValue<string>());
        if (title.Length == 0) title = Clean(s["preview"]?.GetValue<string>());
        if (title.Length == 0) title = "Untitled";
        var source = s["source"]?.GetValue<string>();
        if (source is "gui" or "local" or "tui" or "cli" or "desktop") source = null;
        var at = s["last_active_at"]?.GetValue<double>() ?? s["started_at"]?.GetValue<double>() ?? 0;
        return new SidebarRow(id, title, source, at) { Active = id == _activeId, ServerRunning = s["running"]?.GetValue<bool>() == true };
    }

    public async Task LoadAsync(bool isPeriodic = false)
    {
        if (isPeriodic && _loadInFlight) return;
        var generation = ++_generation;
        _loadInFlight = true;
        try
        {
            // Fetch every section in parallel and paint progressively as each arrives instead of
            // holding the whole sidebar behind the slowest gateway RPC.
            await Task.WhenAll(
                LoadSessionsAsync(generation),
                LoadBotsAndPaintAsync(generation),
                LoadRoomsAndPaintAsync(generation),
                LoadAgentsAndPaintAsync(generation));
            if (generation == _generation) Rebuild();
        }
        finally
        {
            if (generation == _generation) _loadInFlight = false;
        }
    }

    /// <summary>Targeted push refresh driven by `/api/frange/events` so only the moved slice reloads.</summary>
    public async Task RefreshKindAsync(string kind)
    {
        var generation = _generation;
        switch (kind)
        {
            case "sessions":
                await LoadSessionsAsync(generation);
                break;
            case "rooms":
                await LoadRoomsAndPaintAsync(generation);
                break;
            case "bots":
            case "presence":
                await LoadBotsAndPaintAsync(generation);
                break;
            case "resync":
                await Task.WhenAll(
                    LoadSessionsAsync(generation),
                    LoadRoomsAndPaintAsync(generation),
                    LoadBotsAndPaintAsync(generation));
                if (_onResync is not null) await _onResync();
                break;
        }
    }

    // ----- Single sync owner (I4) -----
    // Push SSE, the quiet backstop and the post-run title settling are scheduled here, not in the
    // page: shells render, the model syncs. Gates are unchanged — App.IsActive, pane open, push alive.

    private CancellationTokenSource? _syncCts;
    private CancellationTokenSource? _titleCts;
    private bool _pushAlive;
    private bool _paneOpen = true;
    private Func<string?>? _chatSessionId;
    private Func<string>? _chatThreadId;
    private Action<string?, bool>? _setChatTitle;
    private Func<Task>? _onResync;
    private int _titleRefresh;

    /// <summary>Layout signal from the shell: whether the sidebar pane is visible.</summary>
    public void SetPaneOpen(bool open) => _paneOpen = open;

    /// <summary>
    /// Start the push stream and the 60s backstop. The callbacks link the open chat so session
    /// pushes and post-run reloads can settle its title without this model knowing ChatViewModel:
    /// sessionId (null for a fresh chat), threadId (sessionId ?? threadId), and a title setter
    /// whose bool is "only if the title is still missing".
    /// </summary>
    public void StartSync(Func<string?> chatSessionId, Func<string> chatThreadId, Action<string?, bool> setChatTitle, Func<Task>? onResync = null)
    {
        StopSync();
        _chatSessionId = chatSessionId;
        _chatThreadId = chatThreadId;
        _setChatTitle = setChatTitle;
        _onResync = onResync;
        _syncCts = new CancellationTokenSource();
        var ct = _syncCts.Token;
        _ = RunPushSyncAsync(ct);
        _ = RunBackstopAsync(ct);
    }

    /// <summary>Stop every scheduled loop (bridge change or teardown). Safe to call repeatedly.</summary>
    public void StopSync()
    {
        _syncCts?.Cancel();
        _syncCts?.Dispose();
        _syncCts = null;
        _titleCts?.Cancel();
        _titleCts?.Dispose();
        _titleCts = null;
        _debounce?.Cancel();
        _pushAlive = false;
    }

    private async Task RunPushSyncAsync(CancellationToken ct)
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
                    if (App.IsActive && (_paneOpen || kind == "sessions" || kind == "resync"))
                    {
                        // Fire-and-forget onto the UI thread: the stream must not wait on sidebar reloads.
                        _ = App.RunOnUiAsync(async () =>
                        {
                            await RefreshKindAsync(kind);
                            if ((kind == "sessions" || kind == "resync") && _chatSessionId?.Invoke() is { } id && FindRow(id) is { } row)
                                _setChatTitle?.Invoke(row.Title, false);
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

    private async Task RunBackstopAsync(CancellationToken ct)
    {
        try
        {
            while (!ct.IsCancellationRequested)
            {
                await Task.Delay(TimeSpan.FromSeconds(60), ct);
                // The backstop only polls while the push stream is down; SSE is the primary path.
                if (_paneOpen && App.IsActive && !_pushAlive)
                    await App.RunOnUiAsync(() => LoadAsync(isPeriodic: true));
            }
        }
        catch (OperationCanceledException)
        {
            // Stopped.
        }
    }

    /// <summary>
    /// Hermes names a chat in two steps: words from your first message at once, then a short summary from a small
    /// model a second or two after the reply. Look again shortly after each run so the better title appears
    /// without a manual refresh (the reload only touches rows that changed, so it does not flicker).
    /// A newer finish supersedes an older cascade; StopSync cancels it outright.
    /// </summary>
    public void RefreshAfterRun()
    {
        _titleCts?.Cancel();
        _titleCts?.Dispose();
        _titleCts = new CancellationTokenSource();
        var ct = _titleCts.Token;
        _ = App.RunOnUiAsync(() => RefreshAfterRunAsync(ct));
    }

    private async Task RefreshAfterRunAsync(CancellationToken ct)
    {
        var mine = ++_titleRefresh;
        try
        {
            await LoadAsync();
            if (ct.IsCancellationRequested || mine != _titleRefresh) return;
            // Sidebar rows are keyed by session id; a fresh chat's ThreadId only maps once the run minted a session.
            if (_chatThreadId is not null) _setChatTitle?.Invoke(FindRow(_chatThreadId())?.Title, true);
            foreach (var wait in new[] { 2500, 5000 })
            {
                await Task.Delay(wait, ct);
                if (mine != _titleRefresh) return;
                await LoadAsync();
                if (ct.IsCancellationRequested || mine != _titleRefresh) return;
                if (_chatThreadId is not null) _setChatTitle?.Invoke(FindRow(_chatThreadId())?.Title, false);
            }
        }
        catch (OperationCanceledException)
        {
            // Superseded or stopped.
        }
    }

    private async Task LoadSessionsAsync(int generation)
    {
        var request = ++_sessionRead;
        var query = Query;
        try
        {
            var page = await bridge.SessionsAsync(40, null, query);
            if (generation != _generation || request != _sessionRead || query != Query) return;
            var fresh = new List<SidebarRow>();
            foreach (var s in page["sessions"]?.AsArray() ?? []) if (s is not null && HasContent(s)) fresh.Add(ToRow(s));
            var next = page["next_cursor"]?.GetValue<string>();
            // Preserve already paged rows when a push refreshes only the first page.
            var keepPages = false;
            if (next is not null && query == _loadedQuery && _paged && fresh.Count > 0)
            {
                var at = _rows.FindIndex(row => row.Id == fresh[^1].Id);
                if (at >= 0 && _rows.Count > at + 1)
                {
                    var seen = fresh.Select(row => row.Id).ToHashSet();
                    fresh.AddRange(_rows.Skip(at + 1).Where(row => seen.Add(row.Id)));
                    next = _cursor;
                    keepPages = true;
                }
            }
            var reused = Reuse(fresh);
            _paged = keepPages;
            _loadedQuery = query;
            _rows.Clear();
            _rows.AddRange(reused);
            _cursor = next;
            Error = null;
            Rebuild();
        }
        catch (Exception e)
        {
            if (generation == _generation && request == _sessionRead && query == Query) Error = $"Couldn’t load conversations — {Errors.Friendly(e, bridge)}";
        }
    }

    private async Task LoadBotsAndPaintAsync(int generation)
    {
        await LoadBotsAsync(generation);
        if (generation != _generation) return;
        Rebuild();
        _ = RefreshBotPresenceAsync(generation);
    }

    private async Task LoadRoomsAndPaintAsync(int generation)
    {
        await LoadRoomsAsync(generation);
        if (generation == _generation) Rebuild();
    }

    private async Task LoadAgentsAndPaintAsync(int generation)
    {
        await LoadAgentsAsync(generation);
        if (generation == _generation) Rebuild();
    }

    private bool _paged;

    public async Task MoreAsync()
    {
        if (_loading || _cursor is null || _loadedQuery != Query) return;
        _loading = true;
        var generation = _generation;
        var cursor = _cursor;
        try
        {
            var page = await bridge.SessionsAsync(40, cursor, Query);
            if (generation != _generation || cursor != _cursor || _loadedQuery != Query) return;
            _paged = true;
            var seen = _rows.Select(row => row.Id).ToHashSet();
            foreach (var s in page["sessions"]?.AsArray() ?? [])
            {
                if (s is null || !HasContent(s)) continue;
                var row = ToRow(s);
                if (seen.Add(row.Id)) _rows.Add(row);
            }
            _cursor = page["next_cursor"]?.GetValue<string>();
            Rebuild();
        }
        catch
        {
            // Keep what is already shown.
        }
        finally
        {
            _loading = false;
        }
    }

    /// <summary>The roster: each Hermes profile is a bot. Optional, so a failure leaves the conversations as they are.</summary>
    private async Task LoadBotsAsync(int generation)
    {
        if (Query.Trim().Length > 0)
        {
            _bots.Clear();
            return;
        }
        try
        {
            var result = await bridge.BotsAsync();
            if (generation != _generation) return;
            var existing = _bots.ToDictionary(b => b.Id);
            var fresh = new List<SidebarRow>();
            foreach (var bot in result["bots"]?.AsArray() ?? [])
            {
                if (bot is null) continue;
                var name = bot["name"]!.GetValue<string>();
                var title = bot["title"]?.GetValue<string>() ?? name;
                var canonicalId = bot["canonicalId"]?.GetValue<string>();
                var id = "bot:" + name;
                fresh.Add(existing.TryGetValue(id, out var old) && old.Title == title && old.BotCanonicalId == canonicalId
                    ? old
                    : new SidebarRow(id, title, null, 0)
                    {
                        BotProfile = name,
                        BotCanonicalId = canonicalId,
                        Presence = BotPresenceState.Unknown,
                        Active = id == _activeId,
                    });
            }
            _bots.Clear();
            _bots.AddRange(fresh);
        }
        catch
        {
            // Keep the conversations; the roster is a bonus.
        }
    }

    private static string RoomActivityLabel(double? timestamp)
    {
        if (timestamp is null or <= 0) return "no activity yet";
        var elapsed = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() / 1000.0 - timestamp.Value;
        if (elapsed < 45) return "just now";
        if (elapsed < 90) return "1 min ago";
        if (elapsed < 60 * 60) return $"{(int)(elapsed / 60)} min ago";
        if (elapsed < 2 * 60 * 60) return "1 hr ago";
        if (elapsed < 24 * 60 * 60) return $"{(int)(elapsed / 3600)} hr ago";
        if (elapsed < 7 * 24 * 60 * 60) return $"{(int)(elapsed / 86400)} d ago";
        return DateTimeOffset.FromUnixTimeSeconds((long)timestamp.Value).LocalDateTime.ToString("MMM d");
    }

    /// <summary>
    /// Hosted rooms beside the bot roster. This deliberately runs inside LoadAsync — the sidebar's existing
    /// 15-second refresh — rather than owning a second global poller.
    /// </summary>
    private async Task LoadRoomsAsync(int generation)
    {
        var request = ++_roomRead;
        bool Current() => generation == _generation && request == _roomRead;
        try
        {
            var response = await Rooms.DirectoryAsync(Current);
            if (response is null || !Current()) return;
            bool writable = response.Available != false && response.Driver != false;
            SeatableProfiles = writable ? response.SeatableProfiles ?? [] : [];
            var existing = _rooms.ToDictionary(row => row.Id);
            var fresh = new List<SidebarRow>();
            foreach (var room in response.Rooms ?? [])
            {
                if (room.StableId.Length == 0 || room.DisbandedAt is not null) continue;
                var id = "room:" + room.StableId;
                var title = string.IsNullOrWhiteSpace(room.Name) ? "Untitled room" : room.Name!;
                var at = room.UpdatedAt ?? room.CreatedAt ?? 0;
                if (!existing.TryGetValue(id, out var row) || row.Title != title)
                {
                    row = new SidebarRow(id, title, null, at)
                    {
                        RoomId = room.StableId,
                        Active = id == _activeId,
                    };
                }
                row.Room = room;
                row.RoomState = room.State ?? "unknown";
                var count = room.Members?.Count ?? room.MemberCount;
                row.RoomSubtitle = $"{count} member{(count == 1 ? "" : "s")} · {RoomActivityLabel(room.UpdatedAt)}";
                row.RoomMemberDots = (room.Members ?? []).Take(6).Select(member => new SidebarRoomMemberDot(member.ColorIndex ?? 0)).ToArray();
                row.Active = id == _activeId;
                fresh.Add(row);
            }
            _rooms.Clear();
            _rooms.AddRange(fresh);
            _roomStatus = !writable ? "Room driver offline" : fresh.Count > 0 ? null :
                SeatableProfiles.Count >= 2 ? "No rooms yet" : "Two eligible profiles are needed to create a room";
        }
        catch
        {
            if (Current()) _roomStatus = "Could not refresh rooms";
        }
    }

    /// <summary>Probe only already-connected bots so dormant profiles are never cold-attached on sidebar refresh.</summary>
    private async Task RefreshBotPresenceAsync(int generation)
    {
        if (_bots.Count == 0 || Query.Trim().Length > 0) return;
        var now = DateTimeOffset.UtcNow;
        if (now - _lastPresenceProbe < TimeSpan.FromSeconds(30)) return;
        _lastPresenceProbe = now;
        try
        {
            var targets = _bots.Select(row => new BotPresenceTarget(row.BotProfile!, row.BotCanonicalId)).ToArray();
            var states = await _presence.ReadManyAsync(targets, allowColdOpen: false);
            if (generation != _generation) return;
            foreach (var row in _bots)
            {
                if (row.BotProfile is { } profile && states.TryGetValue(profile, out var state)) row.Presence = state;
            }
        }
        catch
        {
            // Presence is optional; the roster remains useful without it.
        }
    }

    /// <summary>Coding-agent CLIs installed on the PC. Optional like the roster.</summary>
    private async Task LoadAgentsAsync(int generation)
    {
        if (Query.Trim().Length > 0)
        {
            _agents.Clear();
            return;
        }
        try
        {
            var agentsTask = bridge.AgentsAsync();
            var threadsTask = LoadAgentThreadsAsync(generation);
            var result = await agentsTask;
            await threadsTask;
            if (generation != _generation) return;
            var existing = _agents.ToDictionary(a => a.Id);
            AgentProjects = (result["projects"] as JsonArray ?? []).OfType<JsonObject>()
                .Select(p => p["name"]?.GetValue<string>()).OfType<string>().Where(n => n.Length > 0)
                .Prepend("Scratch").Distinct().ToArray();
            var fresh = new List<SidebarRow>();
            foreach (var agent in result["agents"]?.AsArray() ?? [])
            {
                if (agent is null || agent["available"]?.GetValue<bool>() != true) continue;
                var id = agent["id"]!.GetValue<string>();
                var name = agent["name"]?.GetValue<string>() ?? id;
                var rowId = "agent:" + id;
                var transport = agent["transport"]?.GetValue<string>() == "terminal" ? "Terminal" : "ACP";
                fresh.Add(existing.TryGetValue(rowId, out var old) && old.Title == name && old.Source == transport
                    ? old
                    : new SidebarRow(rowId, name, transport, 0) { AgentId = id, Active = rowId == _activeId });
            }
            _agents.Clear();
            _agents.AddRange(fresh);
        }
        catch
        {
            // Keep the conversations; the agent list is a bonus.
        }
    }

    /// <summary>Recent conversations with coding agents, so they can be reopened.</summary>
    private async Task LoadAgentThreadsAsync(int generation)
    {
        try
        {
            var result = await bridge.AgentThreadsAsync();
            if (generation != _generation) return;
            var existing = _agentThreads.ToDictionary(r => r.Id);
            var fresh = new List<SidebarRow>();
            foreach (var t in (result["threads"]?.AsArray() ?? []).Take(8))
            {
                if (t is null) continue;
                var id = t["threadId"]!.GetValue<string>();
                var title = Clean(t["title"]?.GetValue<string>());
                if (title.Length == 0)
                {
                    var owner = t["agent"]?.GetValue<string>();
                    var name = _agents.FirstOrDefault(a => a.AgentId == owner)?.Title ?? (owner == "freebuff" ? "Freebuff" : owner);
                    title = $"{name} · {t["project"]?.GetValue<string>() ?? "Scratch"}";
                }
                var at = (t["updatedAt"]?.GetValue<double>() ?? 0) / 1000;
                var running = t["running"]?.GetValue<bool>() == true;
                fresh.Add(existing.TryGetValue(id, out var old) && old.Title == title && old.LastActive == at && old.ServerRunning == running ? old : new SidebarRow(id, title, null, at) { Active = id == _activeId, ServerRunning = running });
            }
            _agentThreads.Clear();
            _agentThreads.AddRange(fresh);
        }
        catch
        {
            // Optional.
        }
    }

    /// <summary>The id the open conversation is shown under, or null for a fresh chat.</summary>
    public string? ActiveId => _activeId;

    public void SetSelecting(bool selecting)
    {
        _selecting = selecting;
        Rebuild();
    }

    /// <summary>Delete a conversation for good, then reload so groups and other rows settle.</summary>
    public async Task DeleteAsync(SidebarRow row)
    {
        await bridge.DeleteSessionAsync(row.Id);
        _rows.RemoveAll(r => r.Id == row.Id);
        _agentThreads.RemoveAll(r => r.Id == row.Id);
        Rebuild();
        await LoadAsync();
    }

    /// <summary>The dot for the conversation open in the main panel while its reply runs locally.</summary>
    public void SetLocalRunning(IEnumerable<string> ids, bool running)
    {
        var match = ids.ToHashSet();
        foreach (var row in _rows.Concat(_agentThreads).Concat(_bots).Concat(_rooms)) row.LocalRunning = running && match.Contains(row.Id);
    }

    public void SetActive(string? id)
    {
        _activeId = id;
        foreach (var row in _agentThreads) row.Active = row.Id == id;
        foreach (var agent in _agents) agent.Active = agent.Id == id;
        foreach (var bot in _bots) bot.Active = bot.Id == id;
        foreach (var room in _rooms) room.Active = room.Id == id;
        foreach (var row in _rows) row.Active = row.Id == id;
    }

    /// <summary>Keep the row object already on screen when nothing about it changed, so it is not redrawn.</summary>
    private List<SidebarRow> Reuse(List<SidebarRow> fresh)
    {
        var existing = new Dictionary<string, SidebarRow>();
        foreach (var row in _rows) existing.TryAdd(row.Id, row);
        return fresh
            .Select(r => existing.TryGetValue(r.Id, out var old) && old.Title == r.Title && old.Source == r.Source && old.LastActive == r.LastActive && old.ServerRunning == r.ServerRunning ? old : r)
            .ToList();
    }

    private static bool Same(SidebarEntry a, SidebarEntry b) => a switch
    {
        SidebarHeader ha => b is SidebarHeader hb && ha.Label == hb.Label && ha.ActionLabel == hb.ActionLabel && ha.ActionEnabled == hb.ActionEnabled,
        SidebarNote na => b is SidebarNote nb && na.Text == nb.Text,
        _ => ReferenceEquals(a, b),
    };

    /// <summary>
    /// Bring the list to the new state by changing only what differs. Clearing and refilling it makes the
    /// whole sidebar blank and redraw (a flicker) every time a reply finishes.
    /// </summary>
    private void Rebuild()
    {
        var desired = new List<SidebarEntry>();
        // Conversations first: the reason the sidebar exists. Day groups, then the collections.
        string? last = null;
        foreach (var row in _rows)
        {
            var group = Group(row.LastActive);
            if (group != last)
            {
                if (!_selecting) desired.Add(new SidebarHeader(group));
                last = group;
            }
            desired.Add(row);
        }
        var search = Query.Trim();
        var matches = _rooms.Where(row => row.Title.Contains(search, StringComparison.OrdinalIgnoreCase)).ToList();
        if (!_selecting && (search.Length == 0 || matches.Count > 0))
        {
            desired.Add(new SidebarHeader("Rooms", "+ New room", SeatableProfiles.Count >= 2));
            if (_roomStatus != null) desired.Add(new SidebarNote(_roomStatus));
            desired.AddRange(matches);
        }
        if (!_selecting && _bots.Count > 0)
        {
            desired.Add(new SidebarHeader("Bots"));
            desired.AddRange(_bots);
        }
        if (!_selecting && _agents.Count > 0)
        {
            desired.Add(new SidebarHeader("Coding agents"));
            desired.AddRange(_agents);
        }
        if (_agentThreads.Count > 0)
        {
            if (!_selecting) desired.Add(new SidebarHeader("With agents"));
            desired.AddRange(_agentThreads);
        }

        // Discard missing rows first, then move survivors instead of replacing
        // every container below a new/removed conversation.
        var kept = desired.OfType<SidebarRow>().ToHashSet();
        for (var i = Entries.Count - 1; i >= 0; i--)
            if (Entries[i] is SidebarRow row && !kept.Contains(row)) Entries.RemoveAt(i);
        for (var i = 0; i < desired.Count; i++)
        {
            if (i < Entries.Count && Same(Entries[i], desired[i])) continue;
            var from = i + 1;
            while (from < Entries.Count && !Same(Entries[from], desired[i])) from++;
            if (from < Entries.Count) Entries.Move(from, i);
            else Entries.Insert(i, desired[i]);
        }
        while (Entries.Count > desired.Count) Entries.RemoveAt(Entries.Count - 1);
        OnPropertyChanged(nameof(IsEmpty));
    }
}
