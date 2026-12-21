using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Hermes.Models;

namespace Hermes.Services;

/// <summary>Turns a stored Hermes transcript (as the bridge returns it) into the items the chat shows.</summary>
public static partial class HistoryBuilder
{
    /// <summary>A message's reactions as one line of emoji (blank ones dropped).</summary>
    public static string ReactionsOf(JsonNode? reactions) =>
        string.Join(" ", (reactions as JsonArray ?? []).Select(r => r?["emoji"]?.GetValue<string>()?.Trim() ?? "").Where(e => e.Length > 0));

    /// <summary>The Hermes row id behind a history item id (`h-<rowId>`, with `-r`/`-p<n>` pieces), or null.</summary>
    public static long? RowIdOf(string? id)
    {
        if (id is null || !id.StartsWith("h-")) return null;
        var digits = id[2..].TakeWhile(char.IsDigit).ToArray();
        return digits.Length > 0 && long.TryParse(digits, out var row) ? row : null;
    }

    /// <summary>
    /// Which user message a hermes.reaction event paints. An exact row-id match paints the very message
    /// Hermes chose — even one far back. A reaction to the message that triggered the live turn belongs
    /// to a row newer than anything history loaded: those fall back to the latest user message. A row id
    /// inside the loaded range but not in view means the target scrolled out of the window — painting a
    /// stranger is worse than painting nothing. Pure so the shared transcript fixtures can drive it.
    /// </summary>
    public static UserItem? ReactionTarget(IEnumerable<ChatItem> items, long? rowId, string role)
    {
        var list = items as IReadOnlyList<ChatItem> ?? items.ToList();
        UserItem? target = null;
        if (rowId is { } wanted)
            target = list.OfType<UserItem>().FirstOrDefault(item => RowIdOf(item.MessageId) == wanted);
        if (target is null)
        {
            var maxRow = list.Select(item => RowIdOf(item switch
            {
                UserItem user => user.MessageId,
                AssistantItem assistant => assistant.MessageId,
                ActivityItem activity => activity.MessageId,
        BrowserLiveItem browser => browser.MessageId,
                _ => null,
            })).Where(r => r is not null).Max();
            var liveTarget = rowId is null || maxRow is null || rowId > maxRow;
            if (!liveTarget) return null;
            if (role != "assistant")
                target = list.OfType<UserItem>().LastOrDefault();
        }
        return target;
    }

    [GeneratedRegex(@"\n*\[Companion app\][^\n]*")]
    private static partial Regex CompanionNote();

    // Model-facing vision scaffolding the gateway injects into a user turn when an image arrives:
    // the auto-description + its vision_analyze hint, a standalone hint, and the failure notes.
    // They are addressed to the model; the bubble shows the caption and the image (the gateway's
    // `_clean_user_message` strips the same blocks server-side, this keeps old rows clean too).
    [GeneratedRegex(@"\[The (?:user|assistant) (?:sent an image~ Here's what I can see|attached an image\. Here's what it contains)[^\n]*\n")]
    private static partial Regex VisionNoteHead();

    [GeneratedRegex(@"\n\[If you need a closer look, use vision_analyze with image_url:[^\n]*?\]")]
    private static partial Regex VisionCloserLook();

    [GeneratedRegex(@"\s*\[If you need a closer look, use vision_analyze with image_url:[^\n]*?\]")]
    private static partial Regex VisionHintOnly();

    [GeneratedRegex(@"\]\s*(?:\n|$)")]
    private static partial Regex VisionNoteEnd();

    [GeneratedRegex(@"\[The (?:user|assistant) (?:sent|attached) an image but [^\n]*?\]")]
    private static partial Regex VisionFailedNote();

    /// <summary>Drops gateway vision notes (image descriptions + vision_analyze hints) from user text.</summary>
    public static string StripVisionNotes(string text)
    {
        var s = text;
        while (true)
        {
            var head = VisionNoteHead().Match(s);
            if (!head.Success) break;
            var from = head.Index + head.Length;
            var hint = VisionCloserLook().Match(s, from);
            int end;
            if (hint.Success && s[from..hint.Index].TrimEnd().EndsWith(']')) end = hint.Index + hint.Length;
            else
            {
                var e = VisionNoteEnd().Match(s, from);
                end = e.Success ? e.Index + e.Length : s.Length;
            }
            s = SpliceOut(s, head.Index, end);
        }
        s = VisionHintOnly().Replace(s, "");
        s = VisionFailedNote().Replace(s, "");
        return s;
    }

    private static string SpliceOut(string text, int start, int end)
    {
        var left = text[..start].TrimEnd(' ', '\t');
        var right = text[end..].TrimStart(' ', '\t');
        if (left.Length == 0) return right.TrimStart('\n');
        if (right.Length == 0) return left;
        if (right.StartsWith("\n\n", StringComparison.Ordinal)) return left + right;
        if (right.StartsWith('\n')) return left + "\n" + right.TrimStart('\n', ' ', '\t');
        if (left.EndsWith('\n')) return left + right;
        return left + " " + right;
    }

    [GeneratedRegex(@"\n*---\s*Attached Context\s*---")]
    private static partial Regex ContextMarker();

    [GeneratedRegex(@"@file:(.+?)(?:\s+[(—]|$)", RegexOptions.Multiline)]
    private static partial Regex ContextFile();

    [GeneratedRegex(@"\s+\(\d+ tokens?\)$")]
    private static partial Regex TokenSuffix();

    [GeneratedRegex(@"^\[User attached (?:image|file): ([^\]]+)\]")]
    private static partial Regex AttachedMarker();

    private static string FileName(string path) => TokenSuffix().Replace(path.Trim(), "").Split('/', '\\').Last();

    /// <summary>
    /// User-message split: the text the user typed, dead-file badge names, and real media refs.
    /// <c>frange-media:</c> markdown lines (what the bridge now embeds in user content) flow into
    /// <c>Media</c> so they render as inline media, never as raw text or badges; <c>@file:</c> refs
    /// and the bridge's dead-file fallback markers stay filename badges.
    /// </summary>
    public static (string Body, List<string> Files, List<MediaRef> Media) SplitAttachmentRefs(string text)
    {
        var files = new List<string>();
        var media = new List<MediaRef>();
        var marker = ContextMarker().Match(text);
        var head = marker.Success ? text[..marker.Index] : text;
        if (marker.Success)
            foreach (Match m in ContextFile().Matches(text[marker.Index..])) files.Add(FileName(m.Groups[1].Value));
        var kept = new List<string>();
        foreach (var line in head.Split('\n'))
        {
            if (MediaRef.TagLine(line) is { } tag) { if (media.All(r => r.Id != tag.Ref.Id)) media.Add(tag.Ref); }
            else if (line.StartsWith("@file:", StringComparison.Ordinal)) files.Add(FileName(line[6..]));
            else if (AttachedMarker().Match(line) is { Success: true } attached) files.Add(attached.Groups[1].Value);
            else kept.Add(line);
        }
        return (string.Join('\n', kept).Trim(), files.Distinct().ToList(), media);
    }

    private static DateTime? At(JsonNode m) =>
        m["ts"]?.GetValue<double>() is { } ts ? DateTimeOffset.FromUnixTimeMilliseconds((long)(ts * 1000)).UtcDateTime : null;

    public static List<ChatItem> Build(JsonArray messages)
    {
        var items = new List<ChatItem>();
        var tools = new Dictionary<string, WorkEntry>();
        WorkItem? work = null;
        DateTime? lastAt = null;

        void CloseWork(DateTime? end)
        {
            if (work is null) return;
            if (work.HasTimes) work.Finish(end ?? lastAt);
            else work.FinishUntimed();
            work = null;
        }

        WorkItem Ensure(DateTime? at)
        {
            if (work is not null) return work;
            work = new WorkItem { StartedAt = at ?? DateTime.UtcNow, HasTimes = at is not null };
            items.Add(work);
            return work;
        }

        foreach (var m in messages)
        {
            if (m is null) continue;
            var at = At(m);
            if (at is not null) lastAt = at;
            var role = m["role"]?.GetValue<string>();
            var content = m["content"] is JsonValue v && v.TryGetValue<string>(out var s) ? s : "";

            switch (role)
            {
                case "user":
                {
                    CloseWork(at);
                    var (body, files, media) = SplitAttachmentRefs(StripVisionNotes(CompanionNote().Replace(content, "")));
                    if (body.Length > 0 || files.Count > 0 || media.Count > 0) items.Add(new UserItem { Text = body, Files = files, Media = media, MessageId = m["id"]?.GetValue<string>(), Reactions = ReactionsOf(m["reactions"]) });
                    break;
                }
                case "assistant":
                {
                    // A stored message may include both the lead-in and its tool calls.
                    if (content.Trim().Length > 0)
                    {
                        CloseWork(at);
                        items.Add(new AssistantItem { MessageId = m["id"]?.GetValue<string>() ?? Guid.NewGuid().ToString(), Text = content });
                    }
                    foreach (var call in m["toolCalls"]?.AsArray() ?? [])
                    {
                        var name = call?["function"]?["name"]?.GetValue<string>() ?? "tool";
                        if (name == "hermes_clarify") continue;
                        var id = call?["id"]?.GetValue<string>() ?? Guid.NewGuid().ToString();
                        var entry = new WorkEntry { IsTool = true, CallId = id, Name = name, Text = call?["function"]?["arguments"]?.GetValue<string>() ?? "", Done = true };
                        tools[id] = entry;
                        Ensure(at).Entries.Add(entry);
                    }
                    break;
                }
                case "reasoning":
                    if (content.Trim().Length > 0) Ensure(at).Entries.Add(new WorkEntry { IsTool = false, Text = content });
                    break;
                case "tool":
                    if (m["toolCallId"]?.GetValue<string>() is { } call2 && tools.TryGetValue(call2, out var t))
                    {
                        if (content.Length > 0) t.Result = content;
                        else if (m["contentPending"]?.GetValue<bool>() == true) t.Pending = true;
                    }
                    break;
                case "activity":
                    CloseWork(at);
                    if (m["activityContent"] is JsonObject card)
                    {
                        var actType = m["activityType"]?.GetValue<string>();
                        var actId = m["id"]?.GetValue<string>() ?? Guid.NewGuid().ToString();
                        if (actType == "hermes-browser-live")
                            items.Add(new BrowserLiveItem { MessageId = actId, Content = card });
                        else
                            items.Add(new ActivityItem { MessageId = actId, Content = card });
                    }
                    break;
                case "system":
                {
                    // A machinery notice the bridge re-classified out of the user stream.
                    CloseWork(at);
                    var summary = m["summary"]?.GetValue<string>();
                    items.Add(new SystemItem
                    {
                        MessageId = m["id"]?.GetValue<string>(),
                        Summary = string.IsNullOrWhiteSpace(summary) ? "Background notice" : summary,
                        Detail = m["detail"]?.GetValue<string>() ?? "",
                    });
                    break;
                }
            }
        }
        CloseWork(lastAt);
        return items;
    }
}
