using System.Text.Json.Nodes;
using Hermes.Services;
using Xunit;

namespace Frange.Tests;

public class FusionVerifyTests
{
    private static JsonNode EnableEcho(bool enabled = true, string leadModel = "lead-m", string leadProvider = "lead-p", string sideModel = "side-m", string sideProvider = "side-p") =>
        new JsonObject
        {
            ["enabled"] = enabled,
            ["lead"] = new JsonObject { ["model"] = leadModel, ["provider"] = leadProvider },
            ["sidekick"] = new JsonObject { ["model"] = sideModel, ["provider"] = sideProvider },
        };

    private static JsonNode Readback(string thread, bool routing, string? model = "lead-m", string? provider = "lead-p", bool fallback = false, bool withError = false)
    {
        var node = new JsonObject
        {
            ["threadId"] = thread,
            ["info"] = new JsonObject
            {
                ["fusion_routing"] = routing,
                ["model"] = model,
                ["provider"] = provider,
            },
        };
        if (fallback) node["offlineFallback"] = true;
        if (withError) node["error"] = "boom";
        return node;
    }

    // ----- enable echo -----

    [Fact]
    public void ValidEchoPasses()
    {
        FusionVerify.ValidateEnableEcho(EnableEcho(), "lead-m", "lead-p", "side-m", "side-p");
    }

    [Fact]
    public void MissingEnabledFlagThrows()
    {
        var echo = EnableEcho();
        ((System.Collections.Generic.IDictionary<string, System.Text.Json.Nodes.JsonNode?>)echo).Remove("enabled");
        Assert.Throws<InvalidOperationException>(() => FusionVerify.ValidateEnableEcho(echo, "lead-m", "lead-p", "side-m", "side-p"));
    }

    [Fact]
    public void EnabledFalseThrows()
    {
        Assert.Throws<InvalidOperationException>(() => FusionVerify.ValidateEnableEcho(EnableEcho(enabled: false), "lead-m", "lead-p", "side-m", "side-p"));
    }

    [Fact]
    public void LeadMismatchThrows()
    {
        var echo = EnableEcho(leadModel: "gpt-6-luna");
        var error = Assert.Throws<InvalidOperationException>(() => FusionVerify.ValidateEnableEcho(echo, "gpt-6.3-astra", "lead-p", "side-m", "side-p"));
        Assert.Contains("gpt-6-luna", error.Message);
    }

    [Fact]
    public void SidekickMismatchThrows()
    {
        var echo = EnableEcho(sideProvider: "other");
        Assert.Throws<InvalidOperationException>(() => FusionVerify.ValidateEnableEcho(echo, "lead-m", "lead-p", "side-m", "side-p"));
    }

    [Fact]
    public void MissingSidekickEntryThrows()
    {
        var echo = EnableEcho();
        ((System.Collections.Generic.IDictionary<string, System.Text.Json.Nodes.JsonNode?>)echo).Remove("sidekick");
        Assert.Throws<InvalidOperationException>(() => FusionVerify.ValidateEnableEcho(echo, "lead-m", "lead-p", "side-m", "side-p"));
    }

    // ----- readback -----

    [Fact]
    public void LiveMatchingReadbackPasses()
    {
        FusionVerify.ValidateReadback(Readback("t1", true), "t1", true, "lead-m", "lead-p");
    }

    [Fact]
    public void CachedReadbackThrows()
    {
        Assert.Throws<InvalidOperationException>(() => FusionVerify.ValidateReadback(Readback("t1", true, fallback: true), "t1", true, "lead-m", "lead-p"));
    }

    [Fact]
    public void WrongThreadReadbackThrows()
    {
        Assert.Throws<InvalidOperationException>(() => FusionVerify.ValidateReadback(Readback("other", true), "t1", true, "lead-m", "lead-p"));
    }

    [Fact]
    public void ErrorReadbackThrows()
    {
        Assert.Throws<InvalidOperationException>(() => FusionVerify.ValidateReadback(Readback("t1", true, withError: true), "t1", true, "lead-m", "lead-p"));
    }

    [Fact]
    public void RoutingOffAfterEnableThrows()
    {
        Assert.Throws<InvalidOperationException>(() => FusionVerify.ValidateReadback(Readback("t1", false), "t1", true, "lead-m", "lead-p"));
    }

    [Fact]
    public void DriftedModelThrowsAndNamesBoth()
    {
        var error = Assert.Throws<InvalidOperationException>(() =>
            FusionVerify.ValidateReadback(Readback("t1", true, model: "gpt-6-luna"), "t1", true, "gpt-6.3-astra", "lead-p"));
        Assert.Contains("gpt-6-luna", error.Message);
        Assert.Contains("gpt-6.3-astra", error.Message);
    }

    [Fact]
    public void DriftedProviderThrows()
    {
        Assert.Throws<InvalidOperationException>(() =>
            FusionVerify.ValidateReadback(Readback("t1", true, provider: "other"), "t1", true, "lead-m", "lead-p"));
    }

    // ----- confirm ack -----

    [Fact]
    public void MatchingAckPasses()
    {
        var ack = new JsonObject { ["ok"] = true, ["route"] = "sidekick", ["model"] = "side-m", ["provider"] = "side-p" };
        FusionVerify.ValidateConfirmAck(ack, "sidekick", "side-m", "side-p");
    }

    [Fact]
    public void MismatchedAckThrows()
    {
        var ack = new JsonObject { ["ok"] = true, ["route"] = "lead", ["model"] = "lead-m", ["provider"] = "lead-p" };
        Assert.Throws<InvalidOperationException>(() => FusionVerify.ValidateConfirmAck(ack, "sidekick", "side-m", "side-p"));
    }

    [Fact]
    public void DeclinedAckThrows()
    {
        var ack = new JsonObject { ["ok"] = false, ["error"] = "repeat the switch" };
        var error = Assert.Throws<InvalidOperationException>(() => FusionVerify.ValidateConfirmAck(ack, "sidekick", "side-m", "side-p"));
        Assert.Contains("repeat the switch", error.Message);
    }

    // ----- challenge parsing -----

    private static JsonNode Challenge(string route = "sidekick", string model = "side-m", string provider = "side-p", string token = "tok", string warning = "Switching model costs the cached prefix.") =>
        new JsonObject
        {
            ["route"] = route,
            ["model"] = model,
            ["provider"] = provider,
            ["confirm"] = token,
            ["confirm_message"] = warning,
        };

    [Fact]
    public void FullChallengeParsesWithWarning()
    {
        var parsed = FusionVerify.ParseChallenge(Challenge());
        Assert.NotNull(parsed);
        Assert.Equal("sidekick", parsed.Route);
        Assert.Equal("side-m", parsed.Model);
        Assert.Equal("side-p", parsed.Provider);
        Assert.Equal("tok", parsed.Token);
        Assert.Equal("Switching model costs the cached prefix.", parsed.Warning);
    }

    [Fact]
    public void BlankWarningYieldsNull()
    {
        Assert.Null(FusionVerify.ParseChallenge(Challenge(warning: "  ")));
    }

    [Fact]
    public void MissingTokenYieldsNull()
    {
        var node = Challenge();
        ((System.Collections.Generic.IDictionary<string, System.Text.Json.Nodes.JsonNode?>)node).Remove("confirm");
        Assert.Null(FusionVerify.ParseChallenge(node));
    }

    [Fact]
    public void UnknownRouteYieldsNull()
    {
        Assert.Null(FusionVerify.ParseChallenge(Challenge(route: "middle")));
    }

    [Fact]
    public void NonObjectYieldsNull()
    {
        Assert.Null(FusionVerify.ParseChallenge(null));
        Assert.Null(FusionVerify.ParseChallenge(JsonValue.Create("nope")));
    }
}
