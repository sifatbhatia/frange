using System.Text.Json.Nodes;
using Hermes.Services;
using Xunit;

namespace Frange.Tests;

public class ActivitySnapshotTests
{
    // ----- presence -----

    [Fact]
    public void PresenceParsesAllStates()
    {
        var node = JsonNode.Parse("""{"presence":{"ada":"needsAnswer","grace":"working","linus":"idle","ken":"unknown"}}""");
        var rows = ActivitySnapshot.ParsePresence(node);
        Assert.Equal(4, rows.Count);
        Assert.Equal(new PresenceRow("ada", "needsAnswer"), rows[0]);
        Assert.Equal(new PresenceRow("grace", "working"), rows[1]);
        Assert.Equal(new PresenceRow("linus", "idle"), rows[2]);
        Assert.Equal(new PresenceRow("ken", "unknown"), rows[3]);
    }

    [Fact]
    public void MissingPresenceYieldsNoRows()
    {
        Assert.Empty(ActivitySnapshot.ParsePresence(JsonNode.Parse("""{"other":1}""")));
        Assert.Empty(ActivitySnapshot.ParsePresence(null));
    }

    [Fact]
    public void BlankStateIsUnknownNotIdle()
    {
        var rows = ActivitySnapshot.ParsePresence(JsonNode.Parse("""{"presence":{"ada":""}}"""));
        Assert.Single(rows);
        Assert.Equal("unknown", rows[0].State);
    }

    // ----- usage -----

    [Fact]
    public void FullUsageParsesEveryField()
    {
        var node = JsonNode.Parse("""{"input":1200,"output":300,"cache_read":800,"cache_hit_pct":66,"context_used":45000,"context_max":128000,"context_estimated":true,"cost_usd":0.0123,"cost_status":"final"}""");
        var usage = ActivitySnapshot.ParseUsage(node);
        Assert.Equal(1200, usage.Input);
        Assert.Equal(300, usage.Output);
        Assert.Equal(800, usage.CacheRead);
        Assert.Equal(66, usage.CacheHitPct);
        Assert.Equal(45000, usage.ContextUsed);
        Assert.Equal(128000, usage.ContextMax);
        Assert.True(usage.ContextEstimated);
        Assert.Equal(0.0123, usage.CostUsd);
        Assert.Equal("final", usage.CostStatus);
    }

    [Fact]
    public void MissingFieldsStayNull()
    {
        var usage = ActivitySnapshot.ParseUsage(JsonNode.Parse("""{"input":5}"""));
        Assert.Equal(5, usage.Input);
        Assert.Null(usage.Output);
        Assert.Null(usage.CacheRead);
        Assert.Null(usage.CacheHitPct);
        Assert.Null(usage.ContextUsed);
        Assert.Null(usage.ContextMax);
        Assert.False(usage.ContextEstimated);
        Assert.Null(usage.CostUsd);
        Assert.Null(usage.CostStatus);
    }

    [Fact]
    public void NilCostStaysNull()
    {
        var usage = ActivitySnapshot.ParseUsage(JsonNode.Parse("""{"cost_usd":null}"""));
        Assert.Null(usage.CostUsd);
    }

    [Fact]
    public void ExplicitZeroIsARealZero()
    {
        var usage = ActivitySnapshot.ParseUsage(JsonNode.Parse("""{"cost_usd":0,"input":0}"""));
        Assert.Equal(0.0, usage.CostUsd);
        Assert.Equal(0, usage.Input);
    }

    [Fact]
    public void EstimatedContextReadsTrue()
    {
        Assert.True(ActivitySnapshot.ParseUsage(JsonNode.Parse("""{"context_estimated":true}""")).ContextEstimated);
        Assert.False(ActivitySnapshot.ParseUsage(JsonNode.Parse("""{"context_estimated":false}""")).ContextEstimated);
    }

    [Fact]
    public void ErrorAndNullNodesYieldEmptyUsage()
    {
        var usage = ActivitySnapshot.ParseUsage(JsonNode.Parse("""{"error":"session.usage failed"}"""));
        Assert.Null(usage.Input);
        Assert.Null(usage.CostUsd);
        Assert.Null(ActivitySnapshot.ParseUsage(null).Input);
    }

    // ----- running agents -----

    [Fact]
    public void OnlyRunningThreadsAreListed()
    {
        var node = JsonNode.Parse("""{"threads":[{"title":"fix the tests","running":true},{"title":"done one","running":false},{"name":"unnamed run","running":true}]}""");
        var running = ActivitySnapshot.ParseRunningAgents(node);
        Assert.Equal(2, running.Count);
        Assert.Contains("fix the tests", running);
        Assert.Contains("unnamed run", running);
    }

    [Fact]
    public void MissingThreadsArrayYieldsNothing()
    {
        Assert.Empty(ActivitySnapshot.ParseRunningAgents(JsonNode.Parse("""{"error":"down"}""")));
        Assert.Empty(ActivitySnapshot.ParseRunningAgents(null));
    }
}
