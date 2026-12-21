using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace Hermes.Models;

/// <summary>JSON settings for the bridge's room wire shapes. Unknown fields are ignored by System.Text.Json.</summary>
public static class RoomJson
{
    public static readonly JsonSerializerOptions Options = new()
    {
        PropertyNameCaseInsensitive = true,
        AllowTrailingCommas = true,
        ReadCommentHandling = JsonCommentHandling.Skip,
    };

    public static T Deserialize<T>(string json) where T : new() =>
        JsonSerializer.Deserialize<T>(json, Options) ?? new T();

    public static T Deserialize<T>(JsonNode? node) where T : new() =>
        node is null ? new T() : node.Deserialize<T>(Options) ?? new T();
}

/// <summary>Error body returned by /api/rooms*. `admitted == false` means a send never entered the log.</summary>
public sealed class RoomErrorResponse
{
    public string? Error { get; set; }
    public bool? Admitted { get; set; }
    public string? Reason { get; set; }
    public string? Text { get; set; }
    public string? EventId { get; set; }
}

public sealed class RoomMember
{
    public string? MemberId { get; set; }
    public string? Profile { get; set; }
    public string? Handle { get; set; }
    public string? DisplayName { get; set; }
    public int? ColorIndex { get; set; }
    public JsonObject? Target { get; set; }
}

public sealed class RoomDriverSummary
{
    public bool? Working { get; set; }
    public bool? Blocked { get; set; }
    public Dictionary<string, int>? Counts { get; set; }
}

public sealed class RoomSummary
{
    public string? Id { get; set; }
    public string? RoomId { get; set; }
    public string? Name { get; set; }
    public List<RoomMember>? Members { get; set; }
    public string? AuthorityGatewayId { get; set; }
    public int? AuthorityEpoch { get; set; }
    public int? Revision { get; set; }
    public double? CreatedAt { get; set; }
    public double? UpdatedAt { get; set; }
    public long? LatestSeq { get; set; }
    public double? DisbandedAt { get; set; }
    public string? State { get; set; }
    public RoomDriverSummary? Driver { get; set; }

    [JsonIgnore] public string StableId => RoomId ?? Id ?? "";
    [JsonIgnore] public int MemberCount => Members?.Count ?? 0;
}

public sealed class RoomListResponse
{
    public bool OfflineFallback { get; set; }
    public bool? Available { get; set; }
    public bool? Driver { get; set; }
    public string? Reason { get; set; }
    public List<string>? SeatableProfiles { get; set; }
    public List<string>? Methods { get; set; }
    public List<string>? Features { get; set; }
    public int? MaxLogLimit { get; set; }
    public List<RoomSummary>? Rooms { get; set; }
    public int? NextOffset { get; set; }
}

public sealed class RoomContext
{
    public string? Purpose { get; set; }
    public string? Notes { get; set; }
    public string? Routing { get; set; }
    [JsonPropertyName("lead_member_id")] public string? LeadMemberId { get; set; }
}

public sealed class RoomMemberActivity
{
    [JsonPropertyName("member_id")] public string? MemberId { get; set; }
    public string? Status { get; set; }
    [JsonPropertyName("thread_id")] public string? ThreadId { get; set; }
    [JsonPropertyName("round_index")] public int? RoundIndex { get; set; }
    [JsonPropertyName("started_at")] public double? StartedAt { get; set; }
    public string? Tool { get; set; }
    [JsonPropertyName("progress_at")] public double? ProgressAt { get; set; }
}

/// <summary>Raw gateway driver status. The app renders the projected `presence` entries instead.</summary>
public sealed class RoomDriverStatus
{
    public bool? Running { get; set; }
    public bool? Working { get; set; }
    public bool? Blocked { get; set; }
    public Dictionary<string, int>? Counts { get; set; }
    [JsonPropertyName("pending_actions")] public List<JsonObject>? PendingActions { get; set; }
    [JsonPropertyName("member_activity")] public List<RoomMemberActivity>? MemberActivity { get; set; }
    [JsonPropertyName("last_error")] public string? LastError { get; set; }
    [JsonPropertyName("max_rounds")] public int? MaxRounds { get; set; }
    [JsonPropertyName("max_continues")] public int? MaxContinues { get; set; }
    [JsonPropertyName("routing_modes")] public List<string>? RoutingModes { get; set; }
    [JsonPropertyName("peer_routes")] public List<JsonObject>? PeerRoutes { get; set; }
}

public sealed class RoomCapabilities
{
    public bool? Driver { get; set; }
    public List<string>? Methods { get; set; }
    public List<string>? Features { get; set; }
    public int? MaxLogLimit { get; set; }
}

public sealed class RoomSpeaker
{
    public string? MemberId { get; set; }
    public string? Profile { get; set; }
    public string? Handle { get; set; }
    public string? DisplayName { get; set; }
    public int? ColorIndex { get; set; }
}

public sealed class RoomToolRecord
{
    public string? Name { get; set; }
    public string? Status { get; set; }
    [JsonPropertyName("duration_s")] public double? DurationSeconds { get; set; }
}

public sealed class RoomRetry
{
    public string? TaskId { get; set; }
    public string? MemberId { get; set; }
}

public sealed class RoomContinueDiscussion
{
    public string? DiscussionEventId { get; set; }
    public string? ThreadId { get; set; }
}

public sealed class RoomToolCallFunction
{
    public string? Name { get; set; }
    public string? Arguments { get; set; }
}

public sealed class RoomToolCall
{
    public string? Id { get; set; }
    public string? Type { get; set; }
    public RoomToolCallFunction? Function { get; set; }
}

public sealed class RoomTranscriptRow
{
    public string? Id { get; set; }
    public string? Role { get; set; }
    public string? Content { get; set; }
    public string? Summary { get; set; }
    public string? Detail { get; set; }
    public string? Tone { get; set; }
    public double? Ts { get; set; }
    public long? Seq { get; set; }
    public string? EventId { get; set; }
    public string? Kind { get; set; }
    public RoomSpeaker? Speaker { get; set; }
    public string? ThreadId { get; set; }
    public string? DiscussionEventId { get; set; }
    public int? RoundIndex { get; set; }
    public int? MemberIndex { get; set; }
    public string? TaskId { get; set; }
    public string? TurnId { get; set; }
    public List<JsonObject>? Attachments { get; set; }
    public List<RoomToolRecord>? ToolRecords { get; set; }
    public int? ToolsOmitted { get; set; }
    public RoomRetry? Retry { get; set; }
    public RoomContinueDiscussion? ContinueDiscussion { get; set; }
    public List<RoomToolCall>? ToolCalls { get; set; }
}

public sealed class RoomPresenceEntry
{
    public string? MemberId { get; set; }
    public string? Status { get; set; }
    public string? ThreadId { get; set; }
    public int? RoundIndex { get; set; }
    public double? StartedAt { get; set; }
    public string? Tool { get; set; }
    public double? ProgressAt { get; set; }
    public RoomSpeaker? Speaker { get; set; }
    public string? Label { get; set; }

    [JsonIgnore]
    public string DisplayLabel => !string.IsNullOrWhiteSpace(Label)
        ? Label!
        : string.Join(" · ", new[] { Speaker?.DisplayName ?? MemberId, Status, Tool }.Where(part => !string.IsNullOrWhiteSpace(part)));

    [JsonIgnore] public int EffectiveColorIndex => Speaker?.ColorIndex ?? 0;
}

public sealed class RoomPaging
{
    public string? Mode { get; set; }
    public long? Cursor { get; set; }
    public long? LatestSeq { get; set; }
    public long? OldestSeq { get; set; }
    public long? NewestSeq { get; set; }
    public bool? HasMore { get; set; }
    public bool? HasOlder { get; set; }
    public bool? HasNewer { get; set; }
    public int? Limit { get; set; }
}

public sealed class RoomOpenResponse
{
    public RoomSummary? Room { get; set; }
    public RoomContext? Context { get; set; }
    public RoomDriverStatus? Driver { get; set; }
    public bool? ChangeEvents { get; set; }
    public RoomCapabilities? Capabilities { get; set; }
    public List<RoomTranscriptRow>? Rows { get; set; }
    public List<RoomPresenceEntry>? Presence { get; set; }
    public List<JsonObject>? PendingActions { get; set; }
    public RoomPaging? Paging { get; set; }
}

/// <summary>Raw room event shape returned by send/continue/control responses.</summary>
public sealed class RoomEvent
{
    [JsonPropertyName("room_id")] public string? RoomId { get; set; }
    public long? Seq { get; set; }
    [JsonPropertyName("event_id")] public string? EventId { get; set; }
    public string? Kind { get; set; }
    public JsonObject? Actor { get; set; }
    public JsonObject? Payload { get; set; }
    [JsonPropertyName("created_at")] public double? CreatedAt { get; set; }
}

public sealed class RoomCreateResponse
{
    public RoomSummary? Room { get; set; }
    public List<string>? SeatableProfiles { get; set; }
}

public sealed class RoomSendResponse
{
    public bool? Ok { get; set; }
    public RoomEvent? Event { get; set; }
    public string? ClientEventId { get; set; }
    public bool? Accepted { get; set; }
    public bool? DriverStarted { get; set; }
}

public sealed class RoomControlResponse
{
    public bool? Ok { get; set; }
    public int? Cancelled { get; set; }
    public string? CancelId { get; set; }
    public bool? Continued { get; set; }
    public RoomEvent? Event { get; set; }
}

public sealed class RoomMembersResponse
{
    public RoomSummary? Room { get; set; }
    public int? Revision { get; set; }
}

public sealed class RoomRenameResponse
{
    public RoomSummary? Room { get; set; }
    public string? EventId { get; set; }
}

public sealed class RoomContextResponse
{
    public RoomContext? Context { get; set; }
    public RoomEvent? Event { get; set; }
    public string? EventId { get; set; }
}

public sealed class RoomDisbandResponse
{
    public bool? Ok { get; set; }
}

public sealed class RoomChangeEvent
{
    [JsonPropertyName("room_ids")] public List<string>? RoomIds { get; set; }
    [JsonPropertyName("broadcast_id")] public string? BroadcastId { get; set; }
}

public sealed class RoomMemberSpec
{
    public RoomMemberSpec(string profile, string? displayName = null)
    {
        Profile = profile;
        DisplayName = displayName;
    }

    public string Profile { get; }
    public string? DisplayName { get; }
}

/// <summary>A room approval's user-facing prompt, decoded from the canonical Hermes approval arguments.</summary>
public sealed class RoomPrompt
{
    public required string PromptId { get; init; }
    public int? Generation { get; init; }
    public required string Question { get; init; }
    public string Detail { get; init; } = "";
    public List<RoomPromptChoice> Choices { get; init; } = [];
}

public sealed class RoomPromptChoice(string label, string value)
{
    public string Label { get; } = label;
    public string Value { get; } = value;
}

/// <summary>One room approval row decoded back into the fields /api/rooms/control action=approve needs.</summary>
public sealed class RoomApproval
{
    public required RoomPrompt Prompt { get; init; }
    public required string MemberId { get; init; }
    public required string TaskId { get; init; }
    public required string RequestId { get; init; }
    public required int Generation { get; init; }
    public RoomSpeaker? Speaker { get; init; }

    private static string? Text(JsonNode? node)
    {
        if (node is null) return null;
        try { return node.GetValue<string>(); } catch { return node.ToString(); }
    }

    private static int? Int(JsonNode? node)
    {
        if (node is null) return null;
        try { return node.GetValue<int>(); } catch { return null; }
    }

    public static RoomPrompt? ParsePrompt(string arguments)
    {
        JsonObject? args;
        try { args = JsonNode.Parse(arguments) as JsonObject; } catch { return null; }
        if (args is null) return null;
        var promptId = Text(args["promptId"] ?? args["prompt_id"] ?? args["request_id"]);
        if (string.IsNullOrEmpty(promptId)) return null;
        var generation = Int(args["execution_generation"]);
        var question = Text(args["description"]);
        if (string.IsNullOrEmpty(question)) question = "Hermes wants to run something";
        var detail = Text(args["command"]) ?? Text(args["path"]) ?? Text(args["host"]) ?? Text(args["label"]) ?? "";
        var offered = (args["choices"] as JsonArray ?? [])
            .Select(choice => choice is JsonValue value && value.TryGetValue<string>(out var text) ? text : choice?["value"]?.GetValue<string>())
            .Where(choice => !string.IsNullOrEmpty(choice))
            .Cast<string>()
            .ToList();
        if (offered.Count == 0) offered = ["once", "deny"];
        var known = new[]
        {
            new RoomPromptChoice("Allow once", "once"),
            new RoomPromptChoice("Allow for this session", "session"),
            new RoomPromptChoice("Always allow", "always"),
            new RoomPromptChoice("Deny", "deny"),
        };
        return new RoomPrompt
        {
            PromptId = promptId,
            Generation = generation,
            Question = question,
            Detail = detail,
            Choices = known.Where(choice => offered.Contains(choice.Value)).ToList(),
        };
    }

    public static RoomApproval? Parse(RoomTranscriptRow row)
    {
        var call = row.ToolCalls?.FirstOrDefault(call => call.Function?.Name == "hermes_prompt_approval");
        var arguments = call?.Function?.Arguments;
        if (string.IsNullOrEmpty(arguments)) return null;
        JsonObject? json;
        try { json = JsonNode.Parse(arguments) as JsonObject; } catch { return null; }
        if (json is null) return null;
        var prompt = ParsePrompt(arguments);
        if (prompt is null) return null;
        var memberId = Text(json["member_id"]) ?? row.Speaker?.MemberId;
        var taskId = Text(json["task_id"]) ?? row.TaskId;
        var requestId = Text(json["request_id"]) ?? Text(json["promptId"]) ?? prompt.PromptId;
        var generation = Int(json["execution_generation"]) ?? prompt.Generation;
        if (string.IsNullOrEmpty(memberId) || string.IsNullOrEmpty(taskId) || string.IsNullOrEmpty(requestId) || generation is null or <= 0) return null;
        return new RoomApproval
        {
            Prompt = prompt,
            MemberId = memberId,
            TaskId = taskId,
            RequestId = requestId,
            Generation = generation.Value,
            Speaker = row.Speaker,
        };
    }
}

/// <summary>
/// Immutable room-log rows merged by stable projection id; approval rows are a projection of
/// current driver state and are replaced wholesale. This is the Android merge algorithm exactly.
/// </summary>
public sealed class RoomTranscriptProjection
{
    private readonly List<RoomTranscriptRow> _logRows = [];
    private readonly Dictionary<string, int> _positions = [];
    private List<RoomTranscriptRow> _approvalRows = [];

    public IReadOnlyList<RoomTranscriptRow> LogRows => _logRows;
    public IReadOnlyList<RoomTranscriptRow> ApprovalRows => _approvalRows;
    public IReadOnlyList<RoomTranscriptRow> Rows => _logRows.Concat(_approvalRows).ToArray();

    public static bool IsApproval(RoomTranscriptRow row) =>
        row.Id?.StartsWith("approval-", StringComparison.Ordinal) == true ||
        row.ToolCalls?.Any(call => call.Function?.Name == "hermes_prompt_approval") == true;

    public static string RowKey(RoomTranscriptRow row, int index) =>
        row.Id ?? row.EventId ?? $"seq-{row.Seq?.ToString() ?? "-1"}-{index}";

    private void Reindex()
    {
        _positions.Clear();
        for (var i = 0; i < _logRows.Count; i++) _positions[RowKey(_logRows[i], i)] = i;
    }

    public void Replace(IEnumerable<RoomTranscriptRow> incoming)
    {
        _logRows.Clear();
        var rows = incoming.ToList();
        for (var i = 0; i < rows.Count; i++)
        {
            if (!IsApproval(rows[i])) _logRows.Add(rows[i]);
        }
        _approvalRows = rows.Where(IsApproval).ToList();
        Reindex();
    }

    public void Merge(IEnumerable<RoomTranscriptRow> incoming)
    {
        var rows = incoming.ToList();
        for (var i = 0; i < rows.Count; i++)
        {
            var row = rows[i];
            if (IsApproval(row)) continue;
            var key = RowKey(row, i);
            if (_positions.TryGetValue(key, out var at)) _logRows[at] = row;
            else
            {
                _positions[key] = _logRows.Count;
                _logRows.Add(row);
            }
        }
        _approvalRows = rows.Where(IsApproval).ToList();
    }

    public void Prepend(IEnumerable<RoomTranscriptRow> incoming)
    {
        var rows = incoming.ToList();
        var older = new List<RoomTranscriptRow>();
        var seen = new HashSet<string>();
        for (var i = 0; i < rows.Count; i++)
        {
            var row = rows[i];
            if (IsApproval(row)) continue;
            var key = RowKey(row, i);
            if (seen.Add(key)) older.Add(row);
        }
        // A backward page can overlap the anchor row of the page already shown. That row is a
        // merge duplicate, not a newer copy to move to the top; stable ids keep their positions.
        for (var i = older.Count - 1; i >= 0; i--)
        {
            var key = RowKey(older[i], i);
            if (_positions.ContainsKey(key))
            {
                seen.Remove(key);
                older.RemoveAt(i);
            }
        }
        foreach (var row in _logRows)
        {
            var key = RowKey(row, older.Count);
            if (seen.Add(key)) older.Add(row);
        }
        _logRows.Clear();
        _logRows.AddRange(older);
        Reindex();
    }
}

/// <summary>The @mention fragment at the caret, or null. Mirrors the Android composer rules.</summary>
public sealed record RoomMentionContext(int Start, int End, string Query);

public static class RoomMentions
{
    public static RoomMentionContext? ActiveMention(string text, int caret, int selectionLength = 0)
    {
        if (selectionLength != 0) return null;
        caret = Math.Clamp(caret, 0, text.Length);
        var beforeCursor = text[..caret];
        var at = beforeCursor.LastIndexOf('@');
        if (at < 0) return null;
        if (at > 0 && !char.IsWhiteSpace(beforeCursor[at - 1])) return null;
        var query = beforeCursor[(at + 1)..];
        if (query.Length > 48 || query.Any(char.IsWhiteSpace)) return null;
        return new RoomMentionContext(at, caret, query);
    }

    public static (string Text, int Caret) Complete(string text, RoomMentionContext context, string handle)
    {
        var replacement = "@" + handle + " ";
        var prefix = text[..context.Start];
        var suffix = context.End <= text.Length ? text[context.End..] : "";
        var merged = prefix + replacement + suffix;
        return (merged, prefix.Length + replacement.Length);
    }
}
