namespace Hermes.Models;

/// <summary>One truthful typing indicator row at the tail of a room transcript.</summary>
public sealed record RoomTypingIndicator(
    string Key,
    string MemberId,
    string DisplayName,
    int ColorIndex,
    string Label);

/// <summary>
/// Presentation-only human-cadence controller for group rooms:
///  - Initial open and scrollback history (`seq <= OpenWatermarkSeq`) render instantly.
///  - Non-member rows (user messages, system notices, round dividers, approvals) render instantly.
///  - Live committed member replies (`seq > OpenWatermarkSeq`) serialize through a FIFO queue
///    in strict `seq` order with a short length-scaled stagger (350ms..1800ms), or 0ms when
///    reduced motion is active.
///  - Typing indicators combine the head of the reveal queue with live `groups.state` working presence.
/// </summary>
public sealed class RoomCadenceQueue(bool reducedMotion = false)
{
    public const int BaseDelayMs = 350;
    public const int MinDelayMs = 350;
    public const int MaxDelayMs = 1800;
    public const int MsPerChar = 3;

    private readonly HashSet<string> _revealedKeys = [];
    private readonly Queue<(string Key, RoomTranscriptRow Row)> _pending = new();
    private readonly HashSet<string> _pendingKeys = [];

    public long OpenWatermarkSeq { get; private set; }
    public bool HasPending => _pending.Count > 0;
    public int PendingCount => _pending.Count;

    public void MarkInitialOpen(IEnumerable<RoomTranscriptRow> rows)
    {
        _pending.Clear();
        _pendingKeys.Clear();
        _revealedKeys.Clear();
        long maxSeq = 0;
        var index = 0;
        foreach (var row in rows)
        {
            var key = RoomTranscriptProjection.RowKey(row, index++);
            _revealedKeys.Add(key);
            if (row.Seq is { } s && s > maxSeq) maxSeq = s;
        }
        OpenWatermarkSeq = maxSeq;
    }

    public void IngestHistory(IEnumerable<RoomTranscriptRow> rows)
    {
        var index = 0;
        foreach (var row in rows)
        {
            var key = RoomTranscriptProjection.RowKey(row, index++);
            _revealedKeys.Add(key);
        }
    }

    public bool IngestLive(IEnumerable<RoomTranscriptRow> rows)
    {
        var indexed = rows.Select((row, i) => (Key: RoomTranscriptProjection.RowKey(row, i), Row: row))
            .OrderBy(x => x.Row.Seq ?? long.MaxValue);
        var enqueued = false;
        foreach (var (key, row) in indexed)
        {
            if (_revealedKeys.Contains(key) || _pendingKeys.Contains(key)) continue;
            var isMemberReply = row.Role == "assistant" && !RoomTranscriptProjection.IsApproval(row);
            var isLiveTail = (row.Seq ?? 0) > OpenWatermarkSeq;
            if (reducedMotion || !isMemberReply || !isLiveTail)
            {
                _revealedKeys.Add(key);
            }
            else
            {
                _pending.Enqueue((key, row));
                _pendingKeys.Add(key);
                enqueued = true;
            }
        }
        return enqueued;
    }

    public bool IsHidden(string key) => _pendingKeys.Contains(key);

    public int NextDelayMs()
    {
        if (_pending.Count == 0 || reducedMotion) return 0;
        var len = _pending.Peek().Row.Content?.Length ?? 0;
        return Math.Clamp(BaseDelayMs + len * MsPerChar, MinDelayMs, MaxDelayMs);
    }

    public RoomTranscriptRow? RevealNext()
    {
        if (_pending.Count == 0) return null;
        var (key, row) = _pending.Dequeue();
        _pendingKeys.Remove(key);
        _revealedKeys.Add(key);
        return row;
    }

    public IReadOnlyList<RoomTypingIndicator> TypingIndicators(IEnumerable<RoomPresenceEntry> presence)
    {
        var outList = new List<RoomTypingIndicator>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        if (_pending.Count > 0)
        {
            var head = _pending.Peek().Row;
            var memberId = head.Speaker?.MemberId ?? head.Speaker?.Handle ?? head.Id ?? "member";
            var name = head.Speaker?.DisplayName ?? head.Speaker?.Handle ?? memberId;
            if (seen.Add(memberId))
            {
                outList.Add(new RoomTypingIndicator(
                    Key: $"typing:{memberId}",
                    MemberId: memberId,
                    DisplayName: name,
                    ColorIndex: head.Speaker?.ColorIndex ?? 0,
                    Label: $"{name} is typing…"));
            }
        }

        foreach (var entry in presence)
        {
            var status = entry.Status?.ToLowerInvariant() ?? "";
            if (status is not ("running" or "queued")) continue;
            var memberId = !string.IsNullOrWhiteSpace(entry.MemberId) ? entry.MemberId : entry.Speaker?.MemberId;
            if (string.IsNullOrWhiteSpace(memberId) || !seen.Add(memberId)) continue;
            var name = entry.Speaker?.DisplayName ?? entry.Speaker?.Handle ?? memberId;
            var tool = string.IsNullOrWhiteSpace(entry.Tool) ? null : entry.Tool;
            var label = tool is not null ? $"{name} is typing · {tool}…" : $"{name} is typing…";
            outList.Add(new RoomTypingIndicator(
                Key: $"typing:{memberId}",
                MemberId: memberId,
                DisplayName: name,
                ColorIndex: entry.EffectiveColorIndex,
                Label: label));
        }
        return outList;
    }

    private static readonly System.Text.RegularExpressions.Regex MentionRegex =
        new(@"@([A-Za-z0-9][A-Za-z0-9._:-]*)", System.Text.RegularExpressions.RegexOptions.Compiled);

    /// <summary>Mirrors gateway `resolve_mentions` so the composer shows who Round 0 will address.</summary>
    public static string AddressingLabel(string draft, IReadOnlyList<RoomMember>? members, string? routing, string? leadMemberId)
    {
        var list = members ?? [];
        var byHandle = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var m in list)
        {
            var h = !string.IsNullOrWhiteSpace(m.Handle) ? m.Handle : m.Profile;
            if (!string.IsNullOrWhiteSpace(h)) byHandle[h] = h;
        }
        var everyone = false;
        var mentioned = new List<string>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (System.Text.RegularExpressions.Match match in MentionRegex.Matches(draft ?? ""))
        {
            var h = match.Groups[1].Value;
            if (h.Equals("all", StringComparison.OrdinalIgnoreCase) || h.Equals("everyone", StringComparison.OrdinalIgnoreCase))
            {
                everyone = true;
            }
            else if (byHandle.TryGetValue(h, out var canonical) && seen.Add(canonical))
            {
                mentioned.Add(canonical);
            }
        }
        if (everyone) return $"→ everyone ({list.Count})";
        if (mentioned.Count > 0) return "→ " + string.Join(", ", mentioned.Select(h => "@" + h));
        if (string.Equals(routing, "auto", StringComparison.OrdinalIgnoreCase)) return "→ auto";
        if (string.Equals(routing, "lead", StringComparison.OrdinalIgnoreCase))
        {
            var lead = list.FirstOrDefault(m => m.MemberId == leadMemberId);
            var leadHandle = lead?.Handle ?? lead?.Profile ?? leadMemberId;
            if (!string.IsNullOrWhiteSpace(leadHandle)) return $"→ lead (@{leadHandle})";
        }
        return $"→ everyone ({list.Count})";
    }
}
