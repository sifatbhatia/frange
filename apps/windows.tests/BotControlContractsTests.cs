using System.Text.Json.Nodes;
using Hermes.Services;
using Xunit;

namespace Frange.Tests;

public sealed class BotControlContractsTests
{
    [Fact]
    public void UneditedFirstFallbackPreservesTheWholeChain()
    {
        var loaded = new JsonArray
        {
            new JsonObject { ["provider"] = "openai-codex", ["model"] = "gpt-6-luna" },
            new JsonObject { ["provider"] = "nvidia", ["model"] = "nemotron" },
        };
        var result = BotControlContracts.FallbacksForSave(true, loaded, "openai-codex", "gpt-6-luna", " openai-codex ", " gpt-6-luna ");
        Assert.NotNull(result);
        Assert.Equal(2, result!.Count);
        Assert.Equal("nvidia", result[1]!["provider"]!.GetValue<string>());
    }

    [Fact]
    public void EditedFirstFallbackReplacesOnlyTheEditableEntry()
    {
        var loaded = new JsonArray
        {
            new JsonObject { ["provider"] = "old", ["model"] = "old-model" },
            new JsonObject { ["provider"] = "second", ["model"] = "second-model" },
        };
        var result = BotControlContracts.FallbacksForSave(true, loaded, "old", "old-model", "new", "new-model");
        Assert.NotNull(result);
        Assert.Single(result!);
        Assert.Equal("new", result[0]!["provider"]!.GetValue<string>());
    }

    [Fact]
    public void FailedConfigLoadDoesNotSubmitFallbackReplacement()
    {
        Assert.Null(BotControlContracts.FallbacksForSave(false, null, "", "", "", ""));
    }

    [Fact]
    public void InBandCronFailuresAreErrors()
    {
        Assert.Throws<InvalidOperationException>(() => BotControlContracts.EnsureCronSuccess(new JsonObject { ["success"] = false, ["error"] = "job_id is required" }, "remove"));
        BotControlContracts.EnsureCronSuccess(new JsonObject { ["success"] = true, ["jobs"] = new JsonArray() }, "list");
    }
}
