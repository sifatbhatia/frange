using System.Text.Json.Nodes;
using Hermes.Models;

namespace Hermes.Services;

/// <summary>
/// Reads bot presence without inventing a second control channel: the bridge registry tells us which
/// profile-owned thread is safe to resume, and `session.resume` answers running / queued / unanswered state.
/// Bots with no known canonical thread are Unknown rather than guessed idle.
/// </summary>
public sealed class BotPresenceService(BridgeClient bridge)
{
    public async Task<IReadOnlyDictionary<string, BotPresenceState>> ReadManyAsync(IReadOnlyList<BotPresenceTarget> targets, CancellationToken ct = default)
    {
        if (targets.Count == 0) return new Dictionary<string, BotPresenceState>();
        JsonNode threads;
        try
        {
            threads = await bridge.ThreadsAsync(ct);
        }
        catch
        {
            return targets.ToDictionary(t => t.Profile, _ => BotPresenceState.Unknown);
        }

        var references = BotDetailParser.ParseThreadReferences(threads);
        // A resume is a real gateway operation. Keep the fan-out small so first paint does not seize every
        // profile authority at once; the sidebar stays interactive because this whole probe is already async.
        using var gate = new SemaphoreSlim(3);
        var answers = await Task.WhenAll(targets.Select(async target =>
        {
            await gate.WaitAsync(ct);
            try
            {
                var access = BotDetailParser.SelectPresenceAccess(target.Profile, target.CanonicalId, references);
                var state = await ReadOneAsync(target, access, ct);
                return (target.Profile, state);
            }
            finally
            {
                gate.Release();
            }
        }));
        return answers.ToDictionary(answer => answer.Profile, answer => answer.state);
    }

    public async Task<BotPresenceState> ReadOneAsync(BotPresenceTarget target, CancellationToken ct = default) =>
        (await ReadManyAsync([target], ct)).TryGetValue(target.Profile, out var state) ? state : BotPresenceState.Unknown;

    private async Task<BotPresenceState> ReadOneAsync(BotPresenceTarget target, BotPresenceAccess access, CancellationToken ct)
    {
        if (access.Kind == BotPresenceAccessKind.Unavailable || string.IsNullOrWhiteSpace(access.ThreadId)) return BotPresenceState.Unknown;

        var threadId = access.ThreadId;
        if (access.Kind == BotPresenceAccessKind.OpenBotFirst)
        {
            threadId = await OpenKnownCanonicalAsync(target.Profile, ct);
            if (threadId is null) return BotPresenceState.Unknown;
        }

        var state = await ResumePresenceAsync(threadId, ct);
        if (state is not null) return state.Value;

        // A registry row can predate profile routing or belong to a rotated lineage. If the roster knows a
        // canonical chat, let the bot endpoint resolve it by profile instead of guessing from the stale row.
        if (access.Kind != BotPresenceAccessKind.OpenBotFirst && !string.IsNullOrWhiteSpace(target.CanonicalId))
        {
            var opened = await OpenKnownCanonicalAsync(target.Profile, ct);
            if (opened is not null && await ResumePresenceAsync(opened, ct) is { } retried) return retried;
        }
        return BotPresenceState.Unknown;
    }

    /// <summary>Open only a canonical chat the roster already says exists; presence reads must not create one.</summary>
    private async Task<string?> OpenKnownCanonicalAsync(string profile, CancellationToken ct)
    {
        try
        {
            var opened = await bridge.OpenBotAsync(profile, statusOnly: true, ct);
            return opened["threadId"]?.GetValue<string>();
        }
        catch
        {
            return null;
        }
    }

    private async Task<BotPresenceState?> ResumePresenceAsync(string threadId, CancellationToken ct)
    {
        try
        {
            var resumed = await bridge.RpcAsync("session.resume", new JsonObject { ["omit_messages"] = true }, threadId, 60_000, ct);
            return BotDetailParser.PresenceFromResume(resumed);
        }
        catch
        {
            return null;
        }
    }
}
