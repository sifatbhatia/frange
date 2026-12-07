using System.Text.Json.Nodes;
using Hermes.Models;
using Xunit;

namespace Frange.Tests;

/// <summary>Bot detail parsing/projection is fed by captures from the live bridge, not hand-invented shapes.</summary>
public class BotDetailTests
{
    private static JsonNode ReadFixture(string name)
    {
        foreach (var start in new[] { AppContext.BaseDirectory, Directory.GetCurrentDirectory() })
        {
            var dir = new DirectoryInfo(start);
            while (dir is not null)
            {
                foreach (var candidate in new[]
                {
                    Path.Combine(dir.FullName, "Fixtures", name),
                    Path.Combine(dir.FullName, "apps", "windows.tests", "Fixtures", name),
                })
                {
                    if (File.Exists(candidate)) return JsonNode.Parse(File.ReadAllText(candidate))!;
                }
                dir = dir.Parent;
            }
        }
        throw new FileNotFoundException($"fixture {name} not found");
    }

    [Fact]
    public void ArtDirectorDescribeProjectsTheRealCapabilityShape()
    {
        var detail = BotDetailParser.ParseProfile(ReadFixture("bot-artdirector.describe.json"));

        Assert.Equal("artdirector", detail.Name);
        Assert.StartsWith("Thorns & Theory art director.", detail.Description);
        Assert.StartsWith("# Art Director, Thorns & Theory", detail.Soul);
        Assert.Equal(10_594, detail.Soul.Length);
        Assert.Equal("alibaba-token-plan", detail.ModelProvider);
        Assert.Equal("deepseek-v4.1-flash-1017", detail.ModelDefault);
        Assert.False(detail.ToolsetsPinned);
        Assert.Equal(31, detail.Skills.Count);
        Assert.Equal(20, detail.Toolsets.Count);
        Assert.Equal(10, detail.McpServers.Count);

        var skill = detail.Skills.First(row => row.Name == "apple-notes");
        Assert.True(skill.Enabled);
        var web = detail.Toolsets.First(row => row.Name == "web");
        Assert.True(web.Enabled);
        Assert.True(web.ToolCount > 0);
        Assert.False(string.IsNullOrWhiteSpace(web.Description));
        var neon = detail.McpServers.First(row => row.Name == "Neon");
        Assert.True(neon.Enabled);
        Assert.Equal("http", neon.Transport);
    }

    [Fact]
    public void SparseDescribeIsEmptyRatherThanInvented()
    {
        var detail = BotDetailParser.ParseProfile(JsonNode.Parse("""{"name":"plain","model":{},"skills":[{}],"toolsets":[{}],"mcp_servers":[{}]}"""));
        Assert.Equal("plain", detail.Name);
        Assert.Null(detail.ModelProvider);
        Assert.Null(detail.ModelDefault);
        Assert.Empty(detail.Skills);
        Assert.Empty(detail.Toolsets);
        Assert.Empty(detail.McpServers);
    }

    [Fact]
    public void LiveCronRowsProjectWithPauseStateAndTiming()
    {
        var jobs = BotDetailParser.ParseCronJobs(ReadFixture("cron.manage.list.json"));
        var job = Assert.Single(jobs);

        Assert.Equal("b16005d960a5", job.Id);
        Assert.Equal("journal-neon-pulse", job.Name);
        Assert.Equal("0 6 * * *", job.Schedule);
        Assert.True(job.Paused);
        Assert.Equal("resume", job.ActionLabel);
        Assert.Equal("ok", job.LastStatus);
        Assert.Contains("paused", job.Detail);
    }

    [Fact]
    public void LiveResumeSnapshotIsIdleWhenNothingRunsOrAsks()
    {
        var state = BotDetailParser.PresenceFromResume(ReadFixture("bot-artdirector.resume.presence.json"));
        Assert.Equal(BotPresenceState.Idle, state);
    }

    [Fact]
    public void NeedsAnswerOutranksRunning()
    {
        var state = BotDetailParser.PresenceFromResume(JsonNode.Parse("""
        {"running":true,"prompts":[{"prompt_id":"p1"}],"open_requests":[],"pending":[]}
        """));
        Assert.Equal(BotPresenceState.NeedsAnswer, state);
    }

    [Fact]
    public void OpenServerRequestsAlsoMeanNeedsAnswer()
    {
        var state = BotDetailParser.PresenceFromResume(JsonNode.Parse("""
        {"running":false,"prompts":[],"open_requests":[{"method":"approval"}],"pending":[]}
        """));
        Assert.Equal(BotPresenceState.NeedsAnswer, state);
    }

    [Fact]
    public void RunningOrAdmittedWorkIsWorking()
    {
        Assert.Equal(BotPresenceState.Working, BotDetailParser.PresenceFromResume(JsonNode.Parse("""{"running":true,"pending":[],"prompts":[],"open_requests":[]}""")));
        Assert.Equal(BotPresenceState.Working, BotDetailParser.PresenceFromResume(JsonNode.Parse("""{"running":false,"pending":[{"status":"queued"}],"prompts":[],"open_requests":[]}""")));
    }

    [Fact]
    public void MissingPresenceDataIsUnknownNotIdle()
    {
        Assert.Equal(BotPresenceState.Unknown, BotDetailParser.PresenceFromResume(null));
    }

    [Fact]
    public void ThreadReferencesParseBothTheBridgeEnvelopeAndItsRows()
    {
        var rows = ReadFixture("threads.presence-shape.json");
        var wrapped = new JsonObject { ["threads"] = rows.DeepClone() };
        Assert.Equal(
            BotDetailParser.ParseThreadReferences(rows).Select(row => row.ThreadId),
            BotDetailParser.ParseThreadReferences(wrapped).Select(row => row.ThreadId));
    }

    [Fact]
    public void PresenceRoutingUsesTheRealProfileOwnedThread()
    {
        var threads = BotDetailParser.ParseThreadReferences(ReadFixture("threads.presence-shape.json"));
        var owned = Assert.Single(threads, row => row.Profile == "artdirector");
        var access = BotDetailParser.SelectPresenceAccess("artdirector", null, threads);

        Assert.Equal(BotPresenceAccessKind.DirectThread, access.Kind);
        Assert.Equal(owned.ThreadId, access.ThreadId);
    }

    [Fact]
    public void PresenceRoutingMatchesDefaultCanonicalWithoutAssigningEveryDefaultThread()
    {
        var threads = BotDetailParser.ParseThreadReferences(ReadFixture("threads.presence-shape.json"));
        var access = BotDetailParser.SelectPresenceAccess("default", "20260928_221238_2004da", threads);

        Assert.Equal(BotPresenceAccessKind.DirectThread, access.Kind);
        Assert.Equal("20260928_221238_2004da", access.ThreadId);
    }

    [Fact]
    public void BareCanonicalOutsideTheRegistryMustOpenThroughTheBotEndpoint()
    {
        var access = BotDetailParser.SelectPresenceAccess("writer", "canonical-session", []);
        Assert.Equal(BotPresenceAccessKind.OpenBotFirst, access.Kind);
        Assert.Equal("canonical-session", access.ThreadId);
    }

    [Fact]
    public void NeverOpenedHiddenBotPresenceIsUnavailable()
    {
        var access = BotDetailParser.SelectPresenceAccess("writer", null, []);
        Assert.Equal(BotPresenceAccessKind.Unavailable, access.Kind);
    }

    private static string FixturePath(string name)
    {
        foreach (var start in new[] { AppContext.BaseDirectory, Directory.GetCurrentDirectory() })
        {
            var dir = new DirectoryInfo(start);
            while (dir is not null)
            {
                foreach (var candidate in new[]
                {
                    Path.Combine(dir.FullName, "Fixtures", name),
                    Path.Combine(dir.FullName, "apps", "windows.tests", "Fixtures", name),
                })
                {
                    if (File.Exists(candidate)) return candidate;
                }
                dir = dir.Parent;
            }
        }
        throw new FileNotFoundException($"fixture {name} not found");
    }
}
