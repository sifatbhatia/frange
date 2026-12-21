using System.Text;
using System.Text.Json.Nodes;
using Hermes.Models;

namespace Hermes.Services;

/// <summary>Pre-commit room-send refusal. Only this failure is safe to put back into the composer.</summary>
public sealed class RoomNotAdmittedException(string message, string? text, string? eventId, string? reason) : Exception(message)
{
    public string? Text { get; } = text;
    public string? EventId { get; } = eventId;
    public string? Reason { get; } = reason;
}

/// <summary>
/// Client for the bridge's allow-listed /api/rooms* surface. It uses BridgeClient's shared
/// request path, so bearer auth, loopback normalization, reachability and 401 handling are identical.
/// </summary>
public sealed class RoomsService(BridgeClient bridge)
{
    public BridgeClient Bridge { get; } = bridge;

    private static bool? Bool(JsonNode? node)
    {
        if (node is null) return null;
        try { return node.GetValue<bool>(); } catch { return null; }
    }

    private static async Task<T> CallAsync<T>(Func<Task<T>> work)
    {
        try
        {
            return await work();
        }
        catch (BridgeException error) when (Bool(error.Body?["admitted"]) == false)
        {
            throw new RoomNotAdmittedException(
                error.Body?["error"]?.GetValue<string>() ?? error.Message,
                error.Body?["text"]?.GetValue<string>(),
                error.Body?["eventId"]?.GetValue<string>(),
                error.Body?["reason"]?.GetValue<string>());
        }
    }

    private static T Decode<T>(JsonNode node) where T : new() => RoomJson.Deserialize<T>(node);

    private async Task<T> GetAsync<T>(string path, CancellationToken ct) where T : new() =>
        await CallAsync(async () => Decode<T>(await Bridge.SendAsync(HttpMethod.Get, path, null, ct)));

    private async Task<T> PostAsync<T>(string path, JsonObject body, CancellationToken ct) where T : new() =>
        await CallAsync(async () => Decode<T>(await Bridge.SendAsync(HttpMethod.Post, path, body, ct)));

    public Task<RoomListResponse> ListAsync(int limit = 40, int offset = 0, bool includeDisbanded = false, CancellationToken ct = default)
    {
        var path = $"/api/rooms?limit={limit}&offset={offset}";
        if (includeDisbanded) path += "&includeDisbanded=1";
        return GetAsync<RoomListResponse>(path, ct);
    }

    public async Task<RoomListResponse?> DirectoryAsync(Func<bool> current)
    {
        var rooms = new Dictionary<string, RoomSummary>();
        RoomListResponse? first = null;
        for (int offset = 0; current();)
        {
            var page = await ListAsync(limit: 100, offset: offset);
            if (!current()) return null;
            if (page.OfflineFallback || page.Rooms is null) throw new InvalidDataException("Room list unavailable");
            first ??= page;
            foreach (var room in page.Rooms)
                if (room.StableId.Length > 0 && room.DisbandedAt is null && room.State != "disbanded")
                    rooms[room.StableId] = room;
            if (page.NextOffset is not int next)
            {
                first.Rooms = [.. rooms.Values];
                first.NextOffset = null;
                return first;
            }
            if (next <= offset || page.Rooms.Count == 0) throw new InvalidDataException("Incomplete room list");
            offset = next;
        }
        return null;
    }

    public Task<RoomCreateResponse> CreateAsync(string name, IReadOnlyList<RoomMemberSpec> members, CancellationToken ct = default)
    {
        var roster = new JsonArray();
        foreach (var member in members)
        {
            roster.Add(string.IsNullOrWhiteSpace(member.DisplayName)
                ? JsonValue.Create(member.Profile)
                : new JsonObject { ["profile"] = member.Profile, ["displayName"] = member.DisplayName });
        }
        return PostAsync<RoomCreateResponse>("/api/rooms", new JsonObject
        {
            ["name"] = name,
            ["members"] = roster,
        }, ct);
    }

    public Task<RoomOpenResponse> OpenAsync(
        string roomId,
        long? sinceSeq = null,
        long? beforeSeq = null,
        int? limit = null,
        bool statusOnly = false,
        CancellationToken ct = default)
    {
        var body = new JsonObject { ["roomId"] = roomId };
        if (sinceSeq is { } since) body["sinceSeq"] = since;
        if (beforeSeq is { } before) body["beforeSeq"] = before;
        if (limit is { } rows) body["limit"] = rows;
        if (statusOnly) body["statusOnly"] = true;
        return PostAsync<RoomOpenResponse>("/api/rooms/open", body, ct);
    }

    public Task<RoomSendResponse> SendAsync(string roomId, string text, string? eventId = null, IReadOnlyList<JsonObject>? attachments = null, CancellationToken ct = default)
    {
        var body = new JsonObject
        {
            ["roomId"] = roomId,
            ["eventId"] = eventId ?? Guid.NewGuid().ToString(),
            ["text"] = text,
        };
        if (attachments is { Count: > 0 })
        {
            var arr = new JsonArray();
            foreach (var a in attachments) arr.Add(a.DeepClone());
            body["attachments"] = arr;
        }
        return PostAsync<RoomSendResponse>("/api/rooms/send", body, ct);
    }

    public Task<JsonNode> UpdateContextAsync(string roomId, string purpose, string notes, string routing, string? leadMemberId = null, CancellationToken ct = default)
    {
        var body = new JsonObject
        {
            ["roomId"] = roomId,
            ["purpose"] = purpose,
            ["notes"] = notes,
            ["routing"] = routing,
        };
        if (!string.IsNullOrWhiteSpace(leadMemberId)) body["leadMemberId"] = leadMemberId;
        return Bridge.SendAsync(HttpMethod.Post, "/api/rooms/context", body, ct);
    }

    private Task<RoomControlResponse> ControlAsync(string roomId, JsonObject fields, CancellationToken ct)
    {
        fields["roomId"] = roomId;
        return PostAsync<RoomControlResponse>("/api/rooms/control", fields, ct);
    }

    public Task<RoomControlResponse> StopAsync(string roomId, string? cancelId = null, CancellationToken ct = default)
    {
        var body = new JsonObject { ["action"] = "stop" };
        if (!string.IsNullOrWhiteSpace(cancelId)) body["cancelId"] = cancelId;
        return ControlAsync(roomId, body, ct);
    }

    public Task<RoomControlResponse> ContinueAsync(string roomId, string discussionEventId, CancellationToken ct = default) =>
        ControlAsync(roomId, new JsonObject
        {
            ["action"] = "continue",
            ["discussionEventId"] = discussionEventId,
        }, ct);

    public Task<RoomControlResponse> RetryAsync(string roomId, string taskId, string? memberId = null, int? executionGeneration = null, CancellationToken ct = default)
    {
        var body = new JsonObject
        {
            ["action"] = "retry",
            ["taskId"] = taskId,
        };
        if (!string.IsNullOrWhiteSpace(memberId)) body["memberId"] = memberId;
        if (executionGeneration is { } generation) body["executionGeneration"] = generation;
        return ControlAsync(roomId, body, ct);
    }

    public Task<RoomControlResponse> ApproveAsync(
        string roomId,
        string memberId,
        string taskId,
        string requestId,
        int executionGeneration,
        string choice,
        CancellationToken ct = default) =>
        ControlAsync(roomId, new JsonObject
        {
            ["action"] = "approve",
            ["memberId"] = memberId,
            ["taskId"] = taskId,
            ["requestId"] = requestId,
            ["executionGeneration"] = executionGeneration,
            ["choice"] = choice,
        }, ct);

    public Task<RoomMembersResponse> UpdateMembersAsync(string roomId, IReadOnlyList<RoomMemberSpec> members, string? eventId = null, CancellationToken ct = default)
    {
        var roster = new JsonArray();
        foreach (var member in members)
        {
            roster.Add(string.IsNullOrWhiteSpace(member.DisplayName)
                ? JsonValue.Create(member.Profile)
                : new JsonObject { ["profile"] = member.Profile, ["displayName"] = member.DisplayName });
        }
        return PostAsync<RoomMembersResponse>("/api/rooms/members", new JsonObject
        {
            ["roomId"] = roomId,
            ["eventId"] = eventId ?? Guid.NewGuid().ToString(),
            ["members"] = roster,
        }, ct);
    }

    public Task<RoomRenameResponse> RenameAsync(string roomId, string name, string? eventId = null, CancellationToken ct = default) =>
        PostAsync<RoomRenameResponse>("/api/rooms/rename", new JsonObject
        {
            ["roomId"] = roomId,
            ["eventId"] = eventId ?? Guid.NewGuid().ToString(),
            ["name"] = name,
        }, ct);

    public Task<RoomContextResponse> SetContextAsync(
        string roomId,
        string purpose = "",
        string notes = "",
        string? routing = null,
        string? leadMemberId = null,
        string? eventId = null,
        CancellationToken ct = default)
    {
        var body = new JsonObject
        {
            ["roomId"] = roomId,
            ["eventId"] = eventId ?? Guid.NewGuid().ToString(),
            ["purpose"] = purpose,
            ["notes"] = notes,
        };
        if (!string.IsNullOrWhiteSpace(routing)) body["routing"] = routing;
        if (!string.IsNullOrWhiteSpace(leadMemberId)) body["leadMemberId"] = leadMemberId;
        return PostAsync<RoomContextResponse>("/api/rooms/context", body, ct);
    }

    public Task<RoomDisbandResponse> DisbandAsync(string roomId, string? cancelId = null, CancellationToken ct = default)
    {
        var body = new JsonObject { ["roomId"] = roomId };
        if (!string.IsNullOrWhiteSpace(cancelId)) body["cancelId"] = cancelId;
        return PostAsync<RoomDisbandResponse>("/api/rooms/disband", body, ct);
    }

    /// <summary>
    /// Consume /api/rooms/events until cancelled or the stream ends. Malformed payloads are ignored;
    /// heartbeat comments never become change events.
    /// </summary>
    public async Task EventsAsync(Func<RoomChangeEvent, Task> onEvent, CancellationToken ct = default)
    {
        using var response = await Bridge.SendStreamAsync(HttpMethod.Get, "/api/rooms/events", ct);
        await using var stream = await response.Content.ReadAsStreamAsync(ct);
        using var reader = new StreamReader(stream, Encoding.UTF8);
        var data = new StringBuilder();
        while (await reader.ReadLineAsync(ct) is { } line)
        {
            if (line.Length == 0)
            {
                if (data.Length == 0) continue;
                var payload = data.ToString();
                data.Clear();
                RoomChangeEvent? change = null;
                try { change = RoomJson.Deserialize<RoomChangeEvent>(payload); } catch { /* malformed invalidation: ignore */ }
                if (change is not null) await onEvent(change);
                continue;
            }
            if (!line.StartsWith("data:", StringComparison.Ordinal)) continue;
            if (data.Length > 0) data.Append('\n');
            data.Append(line.AsSpan(5).TrimStart());
        }
    }
}
