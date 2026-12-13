using System.Text.Json.Nodes;
using Hermes.Models;
using Hermes.Services;
using Xunit;

namespace Frange.Tests;

/// <summary>
/// The shared pure-contract fixtures in tests-shared/contracts — the same canonical cases the
/// Android, Apple and bridge suites run. Cron cases evaluate CronContract, media cases evaluate
/// MediaRef.Parse, and the reconnect case pins StreamRecovery.BackoffMs to the shared ladder.
/// </summary>
public class ContractFixtureTests
{
    private static readonly string FixtureRoot = LocateFixtureRoot();

    private static string LocateFixtureRoot()
    {
        foreach (var start in new[] { AppContext.BaseDirectory, Directory.GetCurrentDirectory() })
        {
            var dir = new DirectoryInfo(start);
            while (dir is not null)
            {
                var candidate = Path.Combine(dir.FullName, "tests-shared", "contracts");
                if (Directory.Exists(candidate)) return candidate;
                dir = dir.Parent;
            }
        }
        throw new DirectoryNotFoundException("tests-shared/contracts not found above the test output — is the test running inside the repo?");
    }

    private static JsonObject ReadFixture(string file) =>
        JsonNode.Parse(File.ReadAllText(Path.Combine(FixtureRoot, file)))!.AsObject();

    private static string? Str(JsonObject obj, string key) =>
        obj[key] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    private static bool Bool(JsonObject obj, string key) =>
        obj[key] is JsonValue value && value.TryGetValue<bool>(out var flag) && flag;

    // ── Cron cases ─────────────────────────────────────────────────────────────

    [Fact]
    public void CronCasesBuildTheCanonicalPayloads()
    {
        var fixture = ReadFixture("cron.json");
        var cases = fixture["cases"]!.AsArray();
        Assert.NotEmpty(cases);

        foreach (var node in cases)
        {
            var testCase = node!.AsObject();
            var name = Str(testCase, "name") ?? "?";
            var op = Str(testCase, "op") ?? "";
            var input = testCase["input"]!.AsObject();
            var expectError = Str(testCase, "expectError");

            try
            {
                var body = op switch
                {
                    "create" => CronContract.Create(
                        Str(input, "name"), Str(input, "schedule") ?? "", Str(input, "prompt") ?? "", Str(input, "deliver")),
                    "pause" or "resume" or "remove" => CronContract.Mutation(CronItem(input), op),
                    "toggle" => CronContract.Mutation(CronItem(input), Bool(input, "enabled") ? "pause" : "resume"),
                    "mutation" => CronContract.Mutation(CronItem(input), Str(input, "action") ?? ""),
                    _ => throw new InvalidOperationException($"unknown op {op}"),
                };

                Assert.True(expectError is null, $"{name}: expected rejection '{expectError}', got a payload");
                var want = new Dictionary<string, string>();
                foreach (var (key, value) in testCase["expect"]!.AsObject())
                    want[key] = value!.GetValue<string>();
                var got = new Dictionary<string, string>();
                foreach (var (key, value) in body)
                    got[key] = value!.GetValue<string>();
                Assert.True(want.Count == got.Count,
                    $"{name}: payload keys [{string.Join(", ", got.Keys)}], expected [{string.Join(", ", want.Keys)}]");
                foreach (var (key, value) in want)
                    Assert.True(got.TryGetValue(key, out var actual) && actual == value,
                        $"{name}: {key} is '{(got.TryGetValue(key, out var a) ? a : "<missing>")}', expected '{value}'");
            }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException)
            {
                Assert.True(expectError is not null, $"{name}: unexpected rejection: {ex.Message}");
                Assert.Contains(expectError!, ex.Message);
            }
        }
    }

    private static AutomationItem CronItem(JsonObject input) => new(
        Kind: Str(input, "kind") ?? "cron",
        Id: "cron:x",
        Title: "T",
        Group: "paused",
        NeedsAttention: false,
        JobId: Str(input, "jobId"),
        Enabled: Bool(input, "enabled"),
        State: null, Schedule: null, Repeat: null, Deliver: null,
        NextRunAt: null, LastRunAt: null, LastStatus: null, LastError: null, PromptPreview: null,
        Skills: [], Continuity: false,
        ScopedProfile: Str(input, "profile"),
        BoardSlug: null, BoardName: null, TaskId: null, KanbanStatus: null, Assignee: null,
        Priority: 0, ConsecutiveFailures: 0, LastFailureError: null, BlockKind: null,
        ParentIds: [], ChildIds: [], SessionId: null);

    // ── Media cases ────────────────────────────────────────────────────────────

    [Fact]
    public void MediaCasesParseToTheCanonicalRefs()
    {
        var fixture = ReadFixture("media.json");
        var cases = fixture["cases"]!.AsArray();
        Assert.NotEmpty(cases);

        foreach (var node in cases)
        {
            var testCase = node!.AsObject();
            var name = Str(testCase, "name") ?? "?";
            var url = Str(testCase, "url") ?? "";
            var at = $"media/{name}";
            if (!testCase.ContainsKey("expect")) Assert.Fail($"{at}: no expect");
            var parsed = MediaRef.Parse(url);

            if (testCase["expect"] is null)
            {
                Assert.True(parsed is null, $"{at}: expected rejection, got '{parsed}'");
                continue;
            }

            Assert.True(parsed is not null, $"{at}: parse returned null for {url}");
            var want = testCase["expect"]!.AsObject();
            if (want["id"] is JsonValue id) Assert.Equal(id.GetValue<string>(), parsed!.Id);
            if (want["name"] is JsonValue text) Assert.Equal(text.GetValue<string>(), parsed!.Name);
            if (want["mime"] is JsonValue mime) Assert.Equal(mime.GetValue<string>(), parsed!.Mime);
            if (want["size"] is JsonValue size) Assert.Equal(size.GetValue<long>(), parsed!.Size);
            if (want["isImage"] is JsonValue isImage) Assert.Equal(isImage.GetValue<bool>(), parsed!.IsImage);
            if (want["isAudio"] is JsonValue isAudio) Assert.Equal(isAudio.GetValue<bool>(), parsed!.IsAudio);

            if (Bool(testCase, "roundTrip"))
            {
                var rebuilt = $"frange-media:{parsed!.Id}?n={Uri.EscapeDataString(parsed.Name)}&t={Uri.EscapeDataString(parsed.Mime)}"
                    + (parsed.Size >= 0 ? $"&s={parsed.Size}" : "");
                Assert.Equal(parsed, MediaRef.Parse(rebuilt));
            }
        }
    }

    // ── Reconnect case ─────────────────────────────────────────────────────────

    [Fact]
    public void ReconnectCasePinsTheBackoffLadder()
    {
        var fixture = ReadFixture("reconnect.json");
        var ladderSeconds = fixture["backoffSeconds"]!.AsArray().Select(v => v!.GetValue<int>()).ToArray();
        Assert.NotEmpty(ladderSeconds);
        Assert.Equal(ladderSeconds.Select(s => s * 1000).ToArray(), StreamRecovery.BackoffMs);
    }
}
