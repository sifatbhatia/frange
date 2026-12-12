using System.Text.Json.Nodes;

namespace Hermes.Services;

/// <summary>Pure contract helpers for bot configuration and canonical cron RPC results.</summary>
public static class BotControlContracts
{
    /// <summary>
    /// The detail editor exposes only the first fallback. Preserve the loaded chain unless
    /// that entry was edited; a failed config read must not silently clear fallbacks.
    /// </summary>
    public static JsonArray? FallbacksForSave(
        bool configLoaded,
        JsonArray? loadedFallbacks,
        string loadedProvider,
        string loadedModel,
        string editedProvider,
        string editedModel)
    {
        if (!configLoaded) return null;
        var provider = editedProvider.Trim();
        var model = editedModel.Trim();
        if (provider == loadedProvider.Trim() && model == loadedModel.Trim())
            return loadedFallbacks is null ? new JsonArray() : (JsonArray)loadedFallbacks.DeepClone();

        var result = new JsonArray();
        if (provider.Length > 0 && model.Length > 0)
            result.Add(new JsonObject { ["provider"] = provider, ["model"] = model });
        return result;
    }

    public static void EnsureCronSuccess(JsonNode result, string action)
    {
        var error = result["error"]?.GetValue<string>();
        var failed = result["success"]?.GetValue<bool>() == false;
        if (!string.IsNullOrWhiteSpace(error) || failed)
            throw new InvalidOperationException(string.IsNullOrWhiteSpace(error) ? $"Cron {action} failed." : error);
    }
}
