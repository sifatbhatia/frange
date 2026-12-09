using System.Text.Json.Nodes;

namespace Hermes.Models;

/// <summary>The per-bot state the apps can prove. Unknown is explicit: idle is a positive answer, not a lack of data.</summary>
public enum BotPresenceState
{
    None,
    Unknown,
    Idle,
    Working,
    NeedsAnswer,
}

public sealed class BotSkillEntry(string name, bool enabled)
{
    public string Name { get; } = name;
    public bool Enabled { get; } = enabled;
    public string StateText => Enabled ? "enabled" : "disabled";
}

public sealed class BotToolsetEntry(string name, string label, string description, int toolCount, bool enabled)
{
    public string Name { get; } = name;
    public string Label { get; } = label;
    public string Description { get; } = description;
    public int ToolCount { get; } = toolCount;
    public bool Enabled { get; } = enabled;
    public string Title => string.IsNullOrWhiteSpace(Label) || Label == Name ? Name : Label;
    public string Detail => $"{Name}  ·  {ToolCount} tool{(ToolCount == 1 ? "" : "s")}  ·  {(Enabled ? "enabled" : "disabled")}";
    public bool HasDescription => Description.Length > 0 && Description != Name;
}

public sealed class BotMcpServerEntry(string name, bool enabled, string transport)
{
    public string Name { get; } = name;
    public bool Enabled { get; } = enabled;
    public string Transport { get; } = transport;
    public string Detail => $"{(string.IsNullOrWhiteSpace(Transport) ? "transport unknown" : Transport)}  ·  {(Enabled ? "enabled" : "disabled")}";
}

public sealed class BotCronJob
{
    public string Id { get; init; } = "";
    public string Name { get; init; } = "";
    public string Schedule { get; init; } = "";
    public string? NextRunAt { get; init; }
    public string? LastStatus { get; init; }
    public string? LastRunAt { get; init; }
    public bool? Enabled { get; init; }
    public string? State { get; init; }
    public string? PromptPreview { get; init; }

    public string Title => string.IsNullOrWhiteSpace(Name) ? Id : Name;
    public bool Paused => Enabled == false || string.Equals(State, "paused", StringComparison.OrdinalIgnoreCase);
    public string ActionLabel => Paused ? "resume" : "pause";

    public string Detail
    {
        get
        {
            var parts = new List<string>();
            if (!string.IsNullOrWhiteSpace(Schedule)) parts.Add(Schedule);
            parts.Add(Paused ? "paused" : NextRunText is { } next ? $"next {next}" : "enabled");
            if (!string.IsNullOrWhiteSpace(LastStatus)) parts.Add($"last {LastStatus}");
            return string.Join("  ·  ", parts);
        }
    }

    public string? NextRunText
    {
        get
        {
            if (!DateTimeOffset.TryParse(NextRunAt, out var when)) return null;
            return when.LocalDateTime.ToString(when.LocalDateTime.Date == DateTime.Today ? "HH:mm" : "ddd HH:mm");
        }
    }
}

/// <summary>`profiles.describe`, projected into the rows every app renders.</summary>
public sealed class BotProfileDetail
{
    public string Name { get; init; } = "";
    public string Description { get; init; } = "";
    public string Soul { get; init; } = "";
    public string? ModelProvider { get; init; }
    public string? ModelDefault { get; init; }
    public bool ToolsetsPinned { get; init; }
    public IReadOnlyList<BotSkillEntry> Skills { get; init; } = [];
    public IReadOnlyList<BotToolsetEntry> Toolsets { get; init; } = [];
    public IReadOnlyList<BotMcpServerEntry> McpServers { get; init; } = [];
}

/// <summary>A thread↔session row from the bridge registry, reduced to what presence selection needs.</summary>
public sealed class BotThreadReference
{
    public string ThreadId { get; init; } = "";
    public string SessionId { get; init; } = "";
    public string? Profile { get; init; }
    public double CreatedAt { get; init; }
    public bool ProfileConnected { get; init; } = true;
}

public enum BotPresenceAccessKind
{
    Unavailable,
    DirectThread,
    OpenBotFirst,
}

public sealed class BotPresenceAccess
{
    public BotPresenceAccessKind Kind { get; init; }
    public string? ThreadId { get; init; }
    public bool ProfileConnected { get; init; } = true;

    public static readonly BotPresenceAccess Unavailable = new() { Kind = BotPresenceAccessKind.Unavailable };
}

public sealed class BotPresenceTarget(string profile, string? canonicalId)
{
    public string Profile { get; } = profile;
    public string? CanonicalId { get; } = canonicalId;
}

/// <summary>Pure projections for the bot detail surface; the network-shaped JSON never reaches XAML.</summary>
public static class BotDetailParser
{
    private static string Text(JsonNode? node) => node?.GetValue<string>() ?? "";
    private static bool Bool(JsonNode? node, bool fallback = false)
    {
        if (node is null) return fallback;
        try { return node.GetValue<bool>(); } catch { return fallback; }
    }

    private static int Int(JsonNode? node)
    {
        if (node is null) return 0;
        try { return node.GetValue<int>(); } catch { return 0; }
    }

    public static BotProfileDetail ParseProfile(JsonNode? result)
    {
        static string? EmptyToNull(string value) => string.IsNullOrWhiteSpace(value) ? null : value;
        var model = result?["model"];
        return new BotProfileDetail
        {
            Name = Text(result?["name"]),
            Description = Text(result?["description"]),
            Soul = Text(result?["soul"]),
            ModelProvider = EmptyToNull(Text(model?["provider"])),
            ModelDefault = EmptyToNull(Text(model?["default"])),
            ToolsetsPinned = Bool(result?["toolsets_pinned"]),
            Skills = (result?["skills"] as JsonArray ?? [])
                .Where(row => row is not null)
                .Select(row => new BotSkillEntry(Text(row!["name"]), Bool(row!["enabled"], true)))
                .Where(row => row.Name.Length > 0)
                .ToArray(),
            Toolsets = (result?["toolsets"] as JsonArray ?? [])
                .Where(row => row is not null)
                .Select(row => new BotToolsetEntry(
                    Text(row!["name"]), Text(row!["label"]), Text(row!["description"]), Int(row!["tool_count"]), Bool(row!["enabled"], true)))
                .Where(row => row.Name.Length > 0)
                .ToArray(),
            McpServers = (result?["mcp_servers"] as JsonArray ?? [])
                .Where(row => row is not null)
                .Select(row => new BotMcpServerEntry(Text(row!["name"]), Bool(row!["enabled"], true), Text(row!["transport"])))
                .Where(row => row.Name.Length > 0)
                .ToArray(),
        };
    }

    public static IReadOnlyList<BotCronJob> ParseCronJobs(JsonNode? result) =>
        (result?["jobs"] as JsonArray ?? [])
            .Where(row => row is not null)
            .Select(row => new BotCronJob
            {
                Id = Text(row!["job_id"]),
                Name = Text(row!["name"]),
                Schedule = Text(row!["schedule"]),
                NextRunAt = row!["next_run_at"]?.GetValue<string>(),
                LastRunAt = row!["last_run_at"]?.GetValue<string>(),
                LastStatus = row!["last_status"]?.GetValue<string>(),
                Enabled = row!["enabled"] is null ? null : Bool(row!["enabled"], true),
                State = row!["state"]?.GetValue<string>(),
                PromptPreview = row!["prompt_preview"]?.GetValue<string>(),
            })
            .Where(job => job.Id.Length > 0 || job.Name.Length > 0)
            .ToArray();

    /// <summary>
    /// A canonical `session.resume` snapshot is the only existing bridge-visible shape that carries both
    /// liveness (`running`, `pending`) and open questions (`prompts`, `open_requests`) together.
    /// </summary>
    public static BotPresenceState PresenceFromResume(JsonNode? result)
    {
        static int Count(JsonNode? node) => node is JsonArray rows ? rows.Count : node is null ? 0 : 1;
        if (result is null) return BotPresenceState.Unknown;
        if (Count(result["prompts"]) > 0 || Count(result["open_requests"]) > 0 || result["pending_connection"] is not null)
            return BotPresenceState.NeedsAnswer;

        var running = Bool(result["running"]) || Bool(result["info"]?["running"]);
        var admitted = (result["pending"] as JsonArray ?? []).Any(row =>
        {
            var status = row?["status"]?.GetValue<string>();
            return status is "queued" or "started";
        });
        return running || admitted ? BotPresenceState.Working : BotPresenceState.Idle;
    }

    public static IReadOnlyList<BotThreadReference> ParseThreadReferences(JsonNode? result)
    {
        var rows = result is JsonArray array ? array : result?["threads"] as JsonArray ?? [];
        return rows
            .Where(row => row is not null)
            .Select(row => new BotThreadReference
            {
                ThreadId = Text(row!["threadId"]),
                SessionId = Text(row!["sessionId"]),
                Profile = row!["profile"]?.GetValue<string>(),
                CreatedAt = row!["createdAt"]?.GetValue<double>() ?? 0,
                ProfileConnected = Bool(row!["profileConnected"], true),
            })
            .Where(row => row.ThreadId.Length > 0)
            .ToArray();
    }

    /// <summary>
    /// Pick the safest existing route to a bot's canonical session. A bare canonical id is NOT enough for
    /// `/api/rpc`: an unknown thread id would make the bridge create a default-profile session, so those rows
    /// must go through `/api/bots/open` once, which routes by profile explicitly.
    /// </summary>
    public static BotPresenceAccess SelectPresenceAccess(string profile, string? canonicalId, IEnumerable<BotThreadReference> threads)
    {
        var rows = threads.ToArray();
        if (!string.IsNullOrWhiteSpace(canonicalId))
        {
            var exact = rows.FirstOrDefault(row => row.ThreadId == canonicalId || row.SessionId == canonicalId);
            if (exact is not null) return new BotPresenceAccess { Kind = BotPresenceAccessKind.DirectThread, ThreadId = exact.ThreadId, ProfileConnected = exact.ProfileConnected };
        }

        if (!string.Equals(profile, "default", StringComparison.OrdinalIgnoreCase))
        {
            var owned = rows
                .Where(row => string.Equals(row.Profile, profile, StringComparison.OrdinalIgnoreCase))
                .OrderByDescending(row => row.CreatedAt)
                .FirstOrDefault();
            if (owned is not null) return new BotPresenceAccess { Kind = BotPresenceAccessKind.DirectThread, ThreadId = owned.ThreadId, ProfileConnected = owned.ProfileConnected };
        }

        return string.IsNullOrWhiteSpace(canonicalId)
            ? BotPresenceAccess.Unavailable
            : new BotPresenceAccess { Kind = BotPresenceAccessKind.OpenBotFirst, ThreadId = canonicalId, ProfileConnected = false };
    }
}
