using System.Text.Json.Nodes;

namespace Hermes.Models;

public sealed record AutomationSourceStatus(
    bool Available,
    string Mode,
    string? Scoped,
    bool? GatewayRunning,
    string? Error);

public sealed record KanbanBoardSummary(
    string Slug,
    string Name,
    string Description,
    bool Archived,
    int TaskCount,
    int ArchivedCount,
    string? Error);

public sealed record KanbanTaskRunSummary(
    int Id,
    string? Profile,
    string Status,
    string? Outcome,
    long StartedAt,
    long? EndedAt,
    string? Summary,
    string? Error)
{
    public string Header => string.IsNullOrWhiteSpace(Profile)
        ? $"Run #{Id} · {Status}"
        : $"Run #{Id} · {Profile} · {Status}";

    public string Detail => !string.IsNullOrWhiteSpace(Error)
        ? Error!
        : !string.IsNullOrWhiteSpace(Summary)
            ? Summary!
            : Outcome ?? "No summary recorded.";
}

public sealed record AutomationItem(
    string Kind,
    string Id,
    string Title,
    string Group,
    bool NeedsAttention,
    // Cron fields
    string? JobId,
    bool Enabled,
    string? State,
    string? Schedule,
    string? Repeat,
    string? Deliver,
    string? NextRunAt,
    string? LastRunAt,
    string? LastStatus,
    string? LastError,
    string? PromptPreview,
    IReadOnlyList<string> Skills,
    bool Continuity,
    string? ScopedProfile,
    // Kanban fields
    string? BoardSlug,
    string? BoardName,
    string? TaskId,
    string? KanbanStatus,
    string? Assignee,
    int Priority,
    int ConsecutiveFailures,
    string? LastFailureError,
    string? BlockKind,
    IReadOnlyList<string> ParentIds,
    IReadOnlyList<string> ChildIds,
    string? SessionId)
{
    public bool IsCron => string.Equals(Kind, "cron", StringComparison.OrdinalIgnoreCase);
    public bool IsKanban => string.Equals(Kind, "kanban", StringComparison.OrdinalIgnoreCase);

    public string SourceBadge => IsCron
        ? "CRON"
        : string.IsNullOrWhiteSpace(BoardName) ? "KANBAN" : $"KANBAN · {BoardName.ToUpperInvariant()}";

    public string StatusBadge => IsCron
        ? (Enabled ? "scheduled" : "paused")
        : (KanbanStatus ?? "todo");

    public string Subtitle
    {
        get
        {
            if (IsCron)
            {
                var parts = new List<string>();
                if (!string.IsNullOrWhiteSpace(Schedule)) parts.Add(Schedule);
                if (!string.IsNullOrWhiteSpace(Deliver)) parts.Add($"deliver: {Deliver}");
                if (!string.IsNullOrWhiteSpace(LastError)) parts.Add($"error: {LastError}");
                else if (!string.IsNullOrWhiteSpace(LastStatus)) parts.Add($"last: {LastStatus}");
                return string.Join("  ·  ", parts);
            }
            else
            {
                var parts = new List<string> { KanbanStatus ?? "todo" };
                if (string.Equals(KanbanStatus, "scheduled", StringComparison.OrdinalIgnoreCase))
                    parts.Add("queued (no timer)");
                if (!string.IsNullOrWhiteSpace(Assignee)) parts.Add($"@{Assignee}");
                if (ParentIds.Count > 0) parts.Add($"{ParentIds.Count} parent(s)");
                if (ChildIds.Count > 0) parts.Add($"{ChildIds.Count} child(ren)");
                if (!string.IsNullOrWhiteSpace(LastFailureError)) parts.Add($"err: {LastFailureError}");
                return string.Join("  ·  ", parts);
            }
        }
    }

    public string ToggleLabel => Enabled ? "Pause" : "Resume";
}

public sealed record KanbanTaskDetail(
    AutomationItem Base,
    string? Body,
    string? Result,
    string? CreatedBy,
    string WorkspaceKind,
    string? BranchName,
    string? ModelOverride,
    string? ProviderOverride,
    IReadOnlyList<string> Skills,
    IReadOnlyList<KanbanTaskRunSummary> Runs);

public sealed record AutomationSnapshot(
    IReadOnlyList<AutomationItem> Items,
    AutomationSourceStatus CronSource,
    AutomationSourceStatus KanbanSource,
    IReadOnlyList<KanbanBoardSummary> Boards);

public static class AutomationParser
{
    public static AutomationSnapshot ParseSnapshot(JsonNode? root)
    {
        var items = new List<AutomationItem>();
        if (root?["items"] is JsonArray arr)
        {
            foreach (var node in arr)
            {
                if (node is JsonObject obj && ParseItem(obj) is { } item) items.Add(item);
            }
        }

        var cronSource = ParseSource(root?["sources"]?["cron"], "gateway");
        var kanbanSource = ParseSource(root?["sources"]?["kanban"], "local-readonly");

        var boards = new List<KanbanBoardSummary>();
        if (root?["boards"] is JsonArray bArr)
        {
            foreach (var node in bArr)
            {
                if (node is not JsonObject b) continue;
                boards.Add(new KanbanBoardSummary(
                    Slug: Str(b["slug"]) ?? "",
                    Name: Str(b["name"]) ?? Str(b["slug"]) ?? "",
                    Description: Str(b["description"]) ?? "",
                    Archived: Bool(b["archived"]),
                    TaskCount: Int(b["taskCount"]),
                    ArchivedCount: Int(b["archivedCount"]),
                    Error: Str(b["error"])));
            }
        }

        return new AutomationSnapshot(items, cronSource, kanbanSource, boards);
    }

    public static KanbanTaskDetail? ParseKanbanTaskDetail(JsonNode? root)
    {
        if (root is not JsonObject obj) return null;
        var baseItem = ParseItem(obj);
        if (baseItem is null) return null;
        var runs = new List<KanbanTaskRunSummary>();
        if (obj["runs"] is JsonArray rArr)
        {
            foreach (var node in rArr)
            {
                if (node is not JsonObject r) continue;
                runs.Add(new KanbanTaskRunSummary(
                    Id: Int(r["id"]),
                    Profile: Str(r["profile"]),
                    Status: Str(r["status"]) ?? "",
                    Outcome: Str(r["outcome"]),
                    StartedAt: Long(r["startedAt"]),
                    EndedAt: NullableLong(r["endedAt"]),
                    Summary: Str(r["summary"]),
                    Error: Str(r["error"])));
            }
        }
        return new KanbanTaskDetail(
            Base: baseItem,
            Body: Str(obj["body"]),
            Result: Str(obj["result"]),
            CreatedBy: Str(obj["createdBy"]),
            WorkspaceKind: Str(obj["workspaceKind"]) ?? "scratch",
            BranchName: Str(obj["branchName"]),
            ModelOverride: Str(obj["modelOverride"]),
            ProviderOverride: Str(obj["providerOverride"]),
            Skills: StrList(obj["skills"]),
            Runs: runs);
    }

    public static IReadOnlyList<AutomationItem> FilterByGroup(IEnumerable<AutomationItem> items, string group)
    {
        if (string.IsNullOrWhiteSpace(group) || string.Equals(group, "all", StringComparison.OrdinalIgnoreCase))
            return items.ToList();

        if (string.Equals(group, "needs_you", StringComparison.OrdinalIgnoreCase))
            return items.Where(i => string.Equals(i.Group, "needs_you", StringComparison.OrdinalIgnoreCase) || i.NeedsAttention).ToList();

        return items.Where(i => string.Equals(i.Group, group, StringComparison.OrdinalIgnoreCase)).ToList();
    }

    public static string BuildSourceSummary(AutomationSnapshot snapshot)
    {
        var parts = new List<string>();
        if (snapshot.CronSource.Available)
        {
            var scope = string.IsNullOrWhiteSpace(snapshot.CronSource.Scoped)
                ? "launch-profile store"
                : $"profile {snapshot.CronSource.Scoped}";
            parts.Add($"Cron: {scope}");
        }
        else
        {
            parts.Add($"Cron unavailable ({snapshot.CronSource.Error ?? "unknown error"})");
        }

        if (snapshot.KanbanSource.Available)
        {
            var boardCount = snapshot.Boards.Count;
            var archivedTotal = snapshot.Boards.Sum(b => b.ArchivedCount);
            var errBoards = snapshot.Boards.Count(b => !string.IsNullOrWhiteSpace(b.Error));
            var kb = $"Kanban (local read-only): {boardCount} board(s)";
            if (archivedTotal > 0) kb += $", {archivedTotal} archived";
            if (errBoards > 0) kb += $", {errBoards} unreadable";
            parts.Add(kb);
        }
        else
        {
            parts.Add($"Kanban unavailable ({snapshot.KanbanSource.Error ?? "local host only"})");
        }

        return string.Join("  ·  ", parts);
    }

    private static AutomationItem? ParseItem(JsonObject obj)
    {
        var kind = Str(obj["kind"]);
        var id = Str(obj["id"]);
        if (string.IsNullOrWhiteSpace(kind) || string.IsNullOrWhiteSpace(id)) return null;

        return new AutomationItem(
            Kind: kind,
            Id: id,
            Title: Str(obj["title"]) ?? id,
            Group: Str(obj["group"]) ?? "paused",
            NeedsAttention: Bool(obj["needsAttention"]),
            JobId: CronJobId(obj),
            Enabled: Bool(obj["enabled"]),
            State: Str(obj["state"]),
            Schedule: Str(obj["schedule"]),
            Repeat: Str(obj["repeat"]),
            Deliver: Str(obj["deliver"]),
            NextRunAt: Str(obj["nextRunAt"]),
            LastRunAt: Str(obj["lastRunAt"]),
            LastStatus: Str(obj["lastStatus"]),
            LastError: Str(obj["lastError"]),
            PromptPreview: Str(obj["promptPreview"]),
            Skills: StrList(obj["skills"]),
            Continuity: Bool(obj["continuity"]),
            ScopedProfile: Str(obj["scopedProfile"]),
            BoardSlug: Str(obj["boardSlug"]),
            BoardName: Str(obj["boardName"]),
            TaskId: Str(obj["taskId"]),
            KanbanStatus: Str(obj["status"]),
            Assignee: Str(obj["assignee"]),
            Priority: Int(obj["priority"]),
            ConsecutiveFailures: Int(obj["consecutiveFailures"]),
            LastFailureError: Str(obj["lastFailureError"]),
            BlockKind: Str(obj["blockKind"]),
            ParentIds: StrList(obj["parentIds"]),
            ChildIds: StrList(obj["childIds"]),
            SessionId: Str(obj["sessionId"]));
    }

    /// <summary>Accept both the unified field and the gateway/native row aliases.</summary>
    private static string? CronJobId(JsonObject obj)
    {
        var direct = Str(obj["jobId"]) ?? Str(obj["job_id"]);
        if (!string.IsNullOrWhiteSpace(direct)) return direct;
        var raw = obj["raw"] as JsonObject;
        var fromRaw = raw is null ? null : Str(raw["job_id"]) ?? Str(raw["id"]);
        if (!string.IsNullOrWhiteSpace(fromRaw)) return fromRaw;
        var id = Str(obj["id"]);
        return id?.StartsWith("cron:", StringComparison.Ordinal) == true ? id[5..] : null;
    }

    private static AutomationSourceStatus ParseSource(JsonNode? node, string defaultMode) =>
        new(
            Available: Bool(node?["available"]),
            Mode: Str(node?["mode"]) ?? defaultMode,
            Scoped: Str(node?["scoped"]),
            GatewayRunning: NullableBool(node?["gatewayRunning"]),
            Error: Str(node?["error"]));

    private static string? Str(JsonNode? n)
    {
        if (n is null) return null;
        try { var s = n.GetValue<string>(); return string.IsNullOrEmpty(s) ? null : s; } catch { return null; }
    }

    private static bool Bool(JsonNode? n)
    {
        if (n is null) return false;
        try { return n.GetValue<bool>(); } catch { return false; }
    }

    private static bool? NullableBool(JsonNode? n)
    {
        if (n is null) return null;
        try { return n.GetValue<bool>(); } catch { return null; }
    }

    private static int Int(JsonNode? n)
    {
        if (n is null) return 0;
        try { return n.GetValue<int>(); } catch { return 0; }
    }

    private static long Long(JsonNode? n)
    {
        if (n is null) return 0;
        try { return n.GetValue<long>(); } catch { return 0; }
    }

    private static long? NullableLong(JsonNode? n)
    {
        if (n is null) return null;
        try { return n.GetValue<long>(); } catch { return null; }
    }

    private static IReadOnlyList<string> StrList(JsonNode? n)
    {
        var list = new List<string>();
        if (n is JsonArray arr)
        {
            foreach (var item in arr)
            {
                if (Str(item) is { } s) list.Add(s);
            }
        }
        return list;
    }
}
