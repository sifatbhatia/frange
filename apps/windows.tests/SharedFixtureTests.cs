using System.Text.Json.Nodes;
using Hermes.Models;
using Hermes.Services;
using Xunit;

namespace Frange.Tests;

/// <summary>
/// The shared transcript fixtures in tests-shared/transcript — the same canonical cases the
/// Android, Apple and bridge suites run. History fixtures render through HistoryBuilder and
/// compare the outline; scenarios drive reaction events through HistoryBuilder.ReactionTarget,
/// the same pure seam ChatViewModel uses. Scenarios with non-reaction events are validated as
/// data only: the live transcript is bound to WinUI and cannot run in a unit test.
/// </summary>
public class SharedFixtureTests
{
    private static readonly string FixtureRoot = LocateFixtureRoot();

    private static string LocateFixtureRoot()
    {
        foreach (var start in new[] { AppContext.BaseDirectory, Directory.GetCurrentDirectory() })
        {
            var dir = new DirectoryInfo(start);
            while (dir is not null)
            {
                var candidate = Path.Combine(dir.FullName, "tests-shared", "transcript");
                if (Directory.Exists(candidate)) return candidate;
                dir = dir.Parent;
            }
        }
        throw new DirectoryNotFoundException("tests-shared/transcript not found above the test output — is the test running inside the repo?");
    }

    public static IEnumerable<object[]> HistoryFiles() =>
        Directory.GetFiles(Path.Combine(FixtureRoot, "history"), "*.json").OrderBy(f => f)
            .Select(f => new object[] { Path.GetFileName(f) });

    public static IEnumerable<object[]> ScenarioFiles() =>
        Directory.GetFiles(Path.Combine(FixtureRoot, "scenarios"), "*.json").OrderBy(f => f)
            .Select(f => new object[] { Path.GetFileName(f) });

    private static JsonObject ReadFixture(string kind, string file) =>
        JsonNode.Parse(File.ReadAllText(Path.Combine(FixtureRoot, kind, file)))!.AsObject();

    // ── History fixtures ─────────────────────────────────────────────────────

    [Fact]
    public void ReopeningPreservesTheTextBeforeAndAfterATool()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "Fixtures", "thread-open-tool.json");
        var snapshot = JsonNode.Parse(File.ReadAllText(path))!;
        var items = HistoryBuilder.Build(snapshot["messages"]!.AsArray());
        Assert.Collection(items,
            row => Assert.IsType<UserItem>(row),
            row => Assert.Equal("I will check the print queue.", Assert.IsType<AssistantItem>(row).Text),
            row => Assert.Equal("Proof 09 is packed.", Assert.Single(Assert.IsType<WorkItem>(row).Entries).Result),
            row => Assert.Equal("You can collect proof 09.", Assert.IsType<AssistantItem>(row).Text));
    }

    [Theory]
    [MemberData(nameof(HistoryFiles))]
    public void HistoryFixtureRendersTheCanonicalOutline(string file)
    {
        var fixture = ReadFixture("history", file);
        var items = HistoryBuilder.Build(fixture["messages"]!.AsArray());
        var expect = fixture["expect"]!.AsObject();

        if (expect["itemCount"] is JsonValue count)
            Assert.True(items.Count == count.GetValue<int>(), $"{file}: expected {count} items, got {items.Count}");

        if (expect["items"] is JsonArray full)
        {
            AssertOutline(items, full, file);
            Assert.True(items.Count == full.Count, $"{file}: expected exactly {full.Count} items, got {items.Count}");
        }
        if (expect["head"] is JsonArray head)
        {
            Assert.True(items.Count >= head.Count, $"{file}: fewer items than the head outline");
            AssertOutline(items.Take(head.Count).ToList(), head, file + " head");
        }
        if (expect["tail"] is JsonArray tail)
        {
            Assert.True(items.Count >= tail.Count, $"{file}: fewer items than the tail outline");
            AssertOutline(items.Skip(items.Count - tail.Count).ToList(), tail, file + " tail");
        }
    }

    private static void AssertOutline(IReadOnlyList<ChatItem> items, JsonArray outline, string where)
    {
        Assert.True(items.Count == outline.Count, $"{where}: outline has {outline.Count} entries but {items.Count} items rendered");
        for (var i = 0; i < outline.Count; i++)
        {
            var want = outline[i]!.AsObject();
            var at = $"{where} item {i} ({want["kind"]?.GetValue<string>()})";
            var item = items[i];
            switch (want["kind"]!.GetValue<string>())
            {
                case "user":
                {
                    var user = Assert.IsType<UserItem>(item);
                    if (want["text"] is JsonValue text) Assert.Equal(text.GetValue<string>(), user.Text);
                    if (want["files"] is JsonArray files) Assert.Equal(files.Select(f => f!.GetValue<string>()).ToArray(), user.Files.ToArray());
                    if (want["reactions"] is JsonArray reactions) Assert.Equal(ReactionsOf(user), reactions.Select(r => r!.GetValue<string>()).ToArray());
                    if (want["id"] is JsonValue id) Assert.Equal(id.GetValue<string>(), user.MessageId);
                    break;
                }
                case "assistant":
                {
                    var assistant = Assert.IsType<AssistantItem>(item);
                    if (want["text"] is JsonValue text) Assert.Equal(text.GetValue<string>(), assistant.Text);
                    if (want["id"] is JsonValue id) Assert.Equal(id.GetValue<string>(), assistant.MessageId);
                    // reactions on assistant items cannot be represented in the Windows model — skipped by design.
                    break;
                }
                case "work":
                {
                    var work = Assert.IsType<WorkItem>(item);
                    if (want["label"] is JsonValue label) Assert.True(label.GetValue<string>() == work.Label, $"{at}: label '{work.Label}', expected '{label.GetValue<string>()}'");
                    if (want["live"] is JsonValue live) Assert.Equal(live.GetValue<bool>(), work.Live);
                    if (want["entries"] is JsonArray entries)
                    {
                        Assert.True(work.Entries.Count == entries.Count, $"{at}: {work.Entries.Count} entries, expected {entries.Count}");
                        for (var e = 0; e < entries.Count; e++)
                        {
                            var wantEntry = entries[e]!.AsObject();
                            var entry = work.Entries[e];
                            var atEntry = $"{at} entry {e}";
                            switch (wantEntry["kind"]!.GetValue<string>())
                            {
                                case "reasoning":
                                    Assert.True(!entry.IsTool, $"{atEntry}: expected a reasoning entry");
                                    break;
                                case "tool":
                                    Assert.True(entry.IsTool, $"{atEntry}: expected a tool entry");
                                    if (wantEntry["name"] is JsonValue name) Assert.Equal(name.GetValue<string>(), entry.Title);
                                    break;
                            }
                            if (wantEntry["text"] is JsonValue entryText) Assert.Equal(entryText.GetValue<string>(), entry.Text);
                            if (wantEntry.ContainsKey("result"))
                            {
                                if (wantEntry["result"] is null) Assert.True(string.IsNullOrEmpty(entry.Result), $"{atEntry}: expected no result, got '{entry.Result}'");
                                else Assert.Equal(wantEntry["result"]!.GetValue<string>(), entry.Result);
                            }
                            if (wantEntry["done"] is JsonValue done) Assert.Equal(done.GetValue<bool>(), entry.Done);
                            if (wantEntry["pending"] is JsonValue pending) Assert.Equal(pending.GetValue<bool>(), entry.Pending);
                        }
                    }
                    break;
                }
                case "activity":
                {
                    var activity = Assert.IsType<ActivityItem>(item);
                    if (want["id"] is JsonValue id) Assert.Equal(id.GetValue<string>(), activity.MessageId);
                    if (want["status"] is JsonValue status) Assert.Equal(status.GetValue<string>(), activity.Content["status"]?.GetValue<string>());
                    if (want["html"] is JsonValue html) Assert.Equal(html.GetValue<string>(), activity.Content["html"]?.GetValue<string>());
                    if (want["initialHeight"] is JsonValue height) Assert.Equal(height.GetValue<double>(), activity.Content["initialHeight"]?.GetValue<double>());
                    break;
                }
                case "system":
                {
                    var system = Assert.IsType<SystemItem>(item);
                    if (want["id"] is JsonValue id) Assert.Equal(id.GetValue<string>(), system.MessageId);
                    if (want["summary"] is JsonValue summary) Assert.Equal(summary.GetValue<string>(), system.Summary);
                    if (want["detail"] is JsonValue detail) Assert.Equal(detail.GetValue<string>(), system.Detail);
                    break;
                }
                default:
                    Assert.Fail($"{at}: unknown outline kind");
                    break;
            }
        }
    }

    private static string[] ReactionsOf(UserItem user) =>
        user.Reactions.Length == 0 ? [] : user.Reactions.Split(' ');

    // ── Scenario fixtures ────────────────────────────────────────────────────

    [Theory]
    [MemberData(nameof(ScenarioFiles))]
    public void ReactionScenariosTargetTheSameMessages(string file)
    {
        var fixture = ReadFixture("scenarios", file);
        var events = fixture["events"]!.AsArray();
        var reactionEvents = events.Where(ev =>
            ev!["type"]?.GetValue<string>() == "CUSTOM" && ev["name"]?.GetValue<string>() == "hermes.reaction").ToArray();

        if (reactionEvents.Length != events.Count)
        {
            // The Windows live transcript is WinUI-bound: validate the data loads and stop.
            Assert.NotNull(fixture["expect"]);
            return;
        }

        // Seed: history through the builder, then live user messages appended in order.
        var seed = fixture["seed"]?.AsObject();
        var items = seed?["history"] is JsonArray history ? HistoryBuilder.Build(history) : new List<ChatItem>();
        var live = new List<UserItem>();
        foreach (var text in seed?["liveUser"]?.AsArray() ?? [])
        {
            var user = new UserItem { Text = text!.GetValue<string>() };
            items.Add(user);
            live.Add(user);
        }

        foreach (var ev in reactionEvents)
        {
            var value = ev!["value"];
            long? rowId = value?["rowId"] is JsonValue rowValue && rowValue.TryGetValue<long>(out var row) ? row : null;
            var role = value?["role"]?.GetValue<string>() ?? "user";
            var target = HistoryBuilder.ReactionTarget(items, rowId, role);
            if (target is not null) target.Reactions = HistoryBuilder.ReactionsOf(value?["reactions"]);
        }

        var expect = Expectations(fixture["expect"]!.AsObject(), "windows");
        if (expect["reactions"] is JsonObject reactions)
        {
            foreach (var (key, wantNode) in reactions)
            {
                var want = wantNode!.AsArray().Select(r => r!.GetValue<string>()).ToArray();
                UserItem? item = null;
                if (key.StartsWith("live:", StringComparison.Ordinal) && int.TryParse(key[5..], out var n))
                    item = n < live.Count ? live[n] : null;
                else
                    item = items.OfType<UserItem>().FirstOrDefault(u => u.MessageId == key);
                Assert.True(item is not null, $"{file}: no user item for expectation key {key}");
                Assert.True(ReactionsOf(item).SequenceEqual(want), $"{file}: {key} shows '{item.Reactions}', expected [{string.Join(", ", want)}]");
            }
        }
    }

    /// <summary>The expectations for this platform: per-key platform overrides replace the defaults.</summary>
    private static JsonObject Expectations(JsonObject expect, string platform)
    {
        var merged = new JsonObject();
        foreach (var (key, value) in expect)
        {
            if (key == "platforms") continue;
            merged[key] = value?.DeepClone();
        }
        if (expect["platforms"]?[platform] is JsonObject over)
            foreach (var (key, value) in over)
                merged[key] = value?.DeepClone();
        return merged;
    }
}
