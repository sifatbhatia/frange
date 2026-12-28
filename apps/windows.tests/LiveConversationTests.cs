using System.Text.Json.Nodes;
using Hermes.Services;
using Xunit;

namespace Frange.Tests;

public class LiveConversationTests
{
    [Fact]
    public void EffortsRespectProviderRestrictionsAndExtendedContext()
    {
        var catalog = JsonNode.Parse("""
            {"providers":[{"slug":"p","models":["a-900k","b"],"capabilities":{
              "a":{"reasoning_efforts":["none","HIGH","high","other"],"can_disable_reasoning":false},
              "b":{"reasoning":false}}}]}
            """)!;
        var rows = ModelOption.Catalog(catalog, "a-900k");
        Assert.Equal("high", Assert.Single(rows[0].Efforts));
        Assert.Empty(rows[1].Efforts);
    }

    [Fact]
    public async Task ReasoningRequiresLiveReadbackEvenWhenModelIsAlreadyActive()
    {
        var snapshot = JsonNode.Parse("""{"threadId":"t","info":{"model":"m","reasoning_effort":"high"}}""")!;
        Task<JsonNode?> Select(string level) => LiveConversation.ChangeModelAsync("t", "m", null,
            _ => Task.FromResult<JsonNode>(new JsonObject()), () => Task.FromResult(snapshot),
            _ => Task.FromResult(false), () => true, level);
        Assert.Same(snapshot, await Select("high"));
        await Assert.ThrowsAsync<InvalidOperationException>(() => Select("none"));
    }

    [Fact]
    public void AgentPickerUsesExactSessionIdsAndIgnoresUnrelatedProviders()
    {
        var data = JsonNode.Parse("""
          {"model":"local/b-900k","providers":[{"models":["hermes-only"]}],
           "agentModels":[{"name":"Review","value":"local/a"},{"name":"Review","value":"local/b-900k"}]}
          """)!;
        var rows = ModelOption.AgentCatalog(data);
        Assert.Equal(2, rows.Length);
        Assert.Equal("local/b-900k", Assert.Single(rows, row => row.Active).Model);
        Assert.NotEqual(rows[0].ProviderName, rows[1].ProviderName);
        data.AsObject().Remove("agentModels");
        Assert.Empty(ModelOption.AgentCatalog(data));
    }

    private static JsonNode Snapshot(string thread, string? model, string? provider = null, bool running = false, bool fallback = false)
    {
        var node = new JsonObject
        {
            ["threadId"] = thread,
            ["running"] = running,
            ["info"] = new JsonObject
            {
                ["model"] = model,
                ["provider"] = provider,
            },
        };
        if (fallback) node["offlineFallback"] = true;
        return node;
    }

    private static JsonNode Accepted => new JsonObject { ["ok"] = true };

    private static Func<string?, Task<JsonNode>> MutateOk(List<string?> tokens, Func<int, JsonNode>? byCall = null)
    {
        var calls = 0;
        return token =>
        {
            tokens.Add(token);
            return Task.FromResult(byCall?.Invoke(calls++) ?? Accepted);
        };
    }

    private static Func<Task<JsonNode>> Read(JsonNode snapshot) => () => Task.FromResult(snapshot);

    [Fact]
    public async Task HappyPathReturnsTheVerifiedSnapshot()
    {
        var tokens = new List<string?>();
        var snapshot = await LiveConversation.ChangeModelAsync("t1", "gpt-5", "openai",
            MutateOk(tokens), Read(Snapshot("t1", "gpt-5", "openai")), _ => Task.FromResult(false), () => true);
        Assert.NotNull(snapshot);
        Assert.Equal("gpt-5", snapshot!["info"]!["model"]!.GetValue<string>());
        Assert.Single(tokens);
        Assert.Null(tokens[0]);
    }

    [Fact]
    public async Task MutationErrorAndDeclinedOkAreRejected()
    {
        await Assert.ThrowsAsync<InvalidOperationException>(() => LiveConversation.ChangeModelAsync("t1", "m", null,
            _ => Task.FromResult<JsonNode>(new JsonObject { ["error"] = "provider missing" }),
            Read(Snapshot("t1", "m")), _ => Task.FromResult(true), () => true));
        await Assert.ThrowsAsync<InvalidOperationException>(() => LiveConversation.ChangeModelAsync("t1", "m", null,
            _ => Task.FromResult<JsonNode>(new JsonObject { ["ok"] = false }),
            Read(Snapshot("t1", "m")), _ => Task.FromResult(true), () => true));
    }

    [Fact]
    public async Task ConfirmationResubmitsOnceWithTheExactSameSelectionAndToken()
    {
        var tokens = new List<string?>();
        var calls = 0;
        Func<string?, Task<JsonNode>> mutate = token =>
        {
            tokens.Add(token);
            return Task.FromResult(calls++ == 0
                ? (JsonNode)new JsonObject { ["status"] = "confirmation_required", ["confirm"] = "tok-1", ["confirm_message"] = "Switch providers?" }
                : Accepted);
        };
        var asked = new List<string>();
        var snapshot = await LiveConversation.ChangeModelAsync("t1", "claude-x", "anthropic", mutate,
            Read(Snapshot("t1", "claude-x", "anthropic")),
            message => { asked.Add(message); return Task.FromResult(true); }, () => true);
        Assert.NotNull(snapshot);
        Assert.Equal(new string?[] { null, "tok-1" }, tokens);
        Assert.Equal(["Switch providers?"], asked);
    }

    [Fact]
    public async Task RefusalCancelsWithoutResubmittingOrReadback()
    {
        var tokens = new List<string?>();
        Func<string?, Task<JsonNode>> mutate = token =>
        {
            tokens.Add(token);
            return Task.FromResult((JsonNode)new JsonObject { ["confirm_required"] = true, ["confirm"] = "tok" });
        };
        var reads = 0;
        var result = await LiveConversation.ChangeModelAsync("t1", "m", null, mutate,
            () => { reads++; return Task.FromResult(Snapshot("t1", "m")); },
            _ => Task.FromResult(false), () => true);
        Assert.Null(result);
        Assert.Single(tokens);
        Assert.Equal(0, reads);
    }

    [Fact]
    public async Task RepeatedChallengeAndMissingTokenAreRejected()
    {
        var challenge = new JsonObject { ["status"] = "confirmation_required", ["confirm"] = "tok" };
        await Assert.ThrowsAsync<InvalidOperationException>(() => LiveConversation.ChangeModelAsync("t1", "m", null,
            _ => Task.FromResult((JsonNode)challenge.DeepClone()), Read(Snapshot("t1", "m")),
            _ => Task.FromResult(true), () => true));
        var noToken = new JsonObject { ["status"] = "confirmation_required", ["confirm_message"] = "sure?" };
        var failure = await Assert.ThrowsAsync<InvalidOperationException>(() => LiveConversation.ChangeModelAsync("t1", "m", null,
            _ => Task.FromResult((JsonNode)noToken.DeepClone()), Read(Snapshot("t1", "m")),
            _ => Task.FromResult(true), () => true));
        Assert.Contains("without a token", failure.Message);
    }

    [Fact]
    public async Task MismatchedModelOrProviderNamesTheActualModel()
    {
        var failure = await Assert.ThrowsAsync<InvalidOperationException>(() => LiveConversation.ChangeModelAsync("t1", "nvidia-model", "nvidia",
            MutateOk(new List<string?>()), Read(Snapshot("t1", "gpt-5", "openai")),
            _ => Task.FromResult(true), () => true));
        Assert.Contains("still using gpt-5", failure.Message);
        await Assert.ThrowsAsync<InvalidOperationException>(() => LiveConversation.ChangeModelAsync("t1", "shared-model", "nvidia",
            MutateOk(new List<string?>()), Read(Snapshot("t1", "shared-model", "openai")),
            _ => Task.FromResult(true), () => true));
    }

    [Fact]
    public async Task OfflineNullOrWrongThreadReadbacksAreUnverifiableNeverSuccessful()
    {
        foreach (var snapshot in new[]
        {
            Snapshot("t1", "m", fallback: true),
            Snapshot("other", "m"),
            Snapshot("t1", null),
        })
        {
            var failure = await Assert.ThrowsAsync<InvalidOperationException>(() => LiveConversation.ChangeModelAsync("t1", "m", null,
                MutateOk(new List<string?>()), Read(snapshot), _ => Task.FromResult(true), () => true));
            Assert.Contains("Could not verify", failure.Message);
        }
        // A readback that throws is just as unverifiable.
        await Assert.ThrowsAsync<InvalidOperationException>(() => LiveConversation.ChangeModelAsync("t1", "m", null,
            MutateOk(new List<string?>()), () => throw new HttpRequestException("down"), _ => Task.FromResult(true), () => true));
    }

    [Fact]
    public async Task StaleAfterNavigationReturnsNullWithoutTouchingAnythingElse()
    {
        var fresh = true;
        Func<string?, Task<JsonNode>> mutate = _ => { fresh = false; return Task.FromResult(Accepted); };
        var reads = 0;
        var result = await LiveConversation.ChangeModelAsync("t1", "m", null, mutate,
            () => { reads++; return Task.FromResult(Snapshot("t1", "m")); },
            _ => Task.FromResult(true), () => fresh);
        Assert.Null(result);
        Assert.Equal(0, reads);
    }

    [Fact]
    public void HasStoppedRequiresALiveExplicitFalse()
    {
        Assert.True(LiveConversation.HasStopped(Snapshot("t1", "m", running: false), "t1"));
        Assert.False(LiveConversation.HasStopped(Snapshot("t1", "m", running: true), "t1"));
        Assert.False(LiveConversation.HasStopped(Snapshot("t1", "m", running: false, fallback: true), "t1"));
        Assert.False(LiveConversation.HasStopped(Snapshot("other", "m"), "t1"));
        var missing = new JsonObject { ["threadId"] = "t1" };
        Assert.False(LiveConversation.HasStopped(missing, "t1"));
        Assert.True(LiveConversation.IsLive(Snapshot("t1", "m"), "t1"));
        Assert.False(LiveConversation.IsLive(Snapshot("t1", "m", fallback: true), "t1"));
    }
}
