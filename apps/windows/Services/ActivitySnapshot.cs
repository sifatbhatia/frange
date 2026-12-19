using System.Text.Json.Nodes;

namespace Hermes.Services;

/// <summary>One bot's presence as the gateway reported it; State is the raw word (needsAnswer/working/idle/unknown).</summary>
public sealed record PresenceRow(string Profile, string State);

/// <summary>
/// Session usage exactly as reported. Every field is optional: an absent key stays null (never a
/// zero the gateway did not say), an explicit zero is a real zero, and a null cost stays null.
/// </summary>
public sealed record UsageSnapshot(
    long? Input,
    long? Output,
    long? CacheRead,
    int? CacheHitPct,
    long? ContextUsed,
    long? ContextMax,
    bool ContextEstimated,
    double? CostUsd,
    string? CostStatus);

/// <summary>
/// Pure parsing for the activity dialog. Nothing here invents state: unknown stays unknown, missing
/// stays missing, and no number is ever inferred for a key the gateway did not send.
/// </summary>
public static class ActivitySnapshot
{
    /// <summary>Reads {'presence':{profile:state}} into rows. A missing or malformed answer yields no rows — never guessed idle.</summary>
    public static IReadOnlyList<PresenceRow> ParsePresence(JsonNode? node)
    {
        if (node?["presence"] is not JsonObject presence) return [];
        var rows = new List<PresenceRow>();
        foreach (var (profile, stateNode) in presence)
        {
            if (string.IsNullOrWhiteSpace(profile)) continue;
            var state = stateNode?.GetValue<string>()?.Trim();
            rows.Add(new PresenceRow(profile, string.IsNullOrEmpty(state) ? "unknown" : state));
        }
        return rows;
    }

    private static long? Long(JsonObject? obj, string key)
    {
        if (obj?[key] is not JsonValue value) return null;
        if (value.TryGetValue<long>(out var l)) return l;
        if (value.TryGetValue<int>(out var i)) return i;
        if (value.TryGetValue<double>(out var d)) return (long)d;
        return null;
    }

    /// <summary>Reads the optional usage fields off a session.usage answer; absent keys stay null.</summary>
    public static UsageSnapshot ParseUsage(JsonNode? node)
    {
        var obj = node as JsonObject;
        int? cacheHitPct = null;
        if (obj?["cache_hit_pct"] is JsonValue pct)
        {
            if (pct.TryGetValue<int>(out var p)) cacheHitPct = p;
            else if (pct.TryGetValue<double>(out var pd)) cacheHitPct = (int)pd;
        }
        double? cost = null;
        if (obj?["cost_usd"] is JsonValue costValue)
        {
            if (costValue.TryGetValue<double>(out var c)) cost = c;
            else if (costValue.TryGetValue<long>(out var cl)) cost = cl;
        }
        return new UsageSnapshot(
            Input: Long(obj, "input"),
            Output: Long(obj, "output"),
            CacheRead: Long(obj, "cache_read"),
            CacheHitPct: cacheHitPct,
            ContextUsed: Long(obj, "context_used"),
            ContextMax: Long(obj, "context_max"),
            ContextEstimated: obj?["context_estimated"]?.GetValue<bool>() == true,
            CostUsd: cost,
            CostStatus: obj?["cost_status"]?.GetValue<string>());
    }

    /// <summary>Names of agent threads the bridge lists as running right now; anything else is left out.</summary>
    public static IReadOnlyList<string> ParseRunningAgents(JsonNode? node)
    {
        if (node?["threads"] is not JsonArray threads) return [];
        var running = new List<string>();
        foreach (var entry in threads.OfType<JsonObject>())
        {
            if (entry["running"]?.GetValue<bool>() != true) continue;
            var name = entry["title"]?.GetValue<string>()
                       ?? entry["name"]?.GetValue<string>()
                       ?? entry["agent"]?.GetValue<string>()
                       ?? entry["threadId"]?.GetValue<string>();
            if (!string.IsNullOrWhiteSpace(name)) running.Add(name);
        }
        return running;
    }
}
