using System.Text.Json.Nodes;

namespace Hermes.Services;

/// <summary>
/// Live-truth checks for a conversation, pure so tests can pin them down. The bridge can answer
/// from a cache while the gateway restarts (offlineFallback): a cached snapshot proves nothing
/// about running state, the active model, or even whether the thread still exists, so nothing
/// here ever treats one as evidence.
/// </summary>
public static class LiveConversation
{
    /// <summary>True only for a fresh (non-cached) snapshot that answers for exactly this thread.</summary>
    public static bool IsLive(JsonNode snapshot, string id) =>
        snapshot["offlineFallback"]?.GetValue<bool>() != true &&
        snapshot["threadId"]?.GetValue<string>() == id;

    /// <summary>True only when a live snapshot explicitly says running:false — a missing flag is not a stop.</summary>
    public static bool HasStopped(JsonNode snapshot, string id) =>
        IsLive(snapshot, id) && snapshot["running"]?.GetValue<bool>() == false;

    /// <summary>
    /// Change the active model with no optimism: the mutation's own response is never believed,
    /// a confirmation challenge reaches the user exactly once and is resubmitted only with the
    /// exact same selection plus the returned token, and success is a live readback naming the
    /// requested model (and provider, when one was requested). Returns the verified snapshot, or
    /// null when the user cancelled or the conversation moved on. Throws when the change did not
    /// happen or cannot be verified.
    /// </summary>
    /// <param name="mutate">POSTs the model change; the argument is the confirm token (null first time).</param>
    /// <param name="read">Re-reads the same thread with statusOnly.</param>
    /// <param name="confirm">Asks the user; true means Confirm, false means Cancel.</param>
    /// <param name="current">Freshness fence, re-checked after every await.</param>
    public static async Task<JsonNode?> ChangeModelAsync(
        string threadId, string model, string? provider,
        Func<string?, Task<JsonNode>> mutate,
        Func<Task<JsonNode>> read,
        Func<string, Task<bool>> confirm,
        Func<bool> current, string? reasoning = null)
    {
        string? token = null;
        for (var attempt = 0; ; attempt++)
        {
            var result = await mutate(token);
            if (!current()) return null;
            if (result["error"]?.GetValue<string>() is { } error) throw new InvalidOperationException(error);
            if (result["ok"]?.GetValue<bool>() == false) throw new InvalidOperationException("The bridge declined this change.");
            var challenged = result["status"]?.GetValue<string>() == "confirmation_required" || result["confirm_required"]?.GetValue<bool>() == true;
            if (challenged)
            {
                // A second challenge means the first confirmation did not take: never loop approvals.
                if (attempt > 0) throw new InvalidOperationException("Hermes asked for confirmation again; the model was not changed.");
                token = result["confirm"]?.GetValue<string>();
                if (string.IsNullOrEmpty(token))
                    throw new InvalidOperationException("Hermes asked for confirmation without a token; the model was not changed.");
                var message = result["confirm_message"]?.GetValue<string>() ?? "Hermes asks you to confirm this change.";
                if (!await confirm(message) || !current()) return null;
                continue;
            }

            JsonNode snapshot;
            try { snapshot = await read(); }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                throw new InvalidOperationException("Could not verify the active model. Refresh and try again.");
            }
            if (!current()) return null;
            if (!IsLive(snapshot, threadId) || snapshot["info"]?["model"]?.GetValue<string>() is not { } actual)
                throw new InvalidOperationException("Could not verify the active model. Refresh and try again.");
            if (actual != model || (provider is not null && snapshot["info"]?["provider"]?.GetValue<string>() != provider))
                throw new InvalidOperationException($"Hermes is still using {actual}. Model not changed.");
            if (reasoning is not null && snapshot["info"]?["reasoning_effort"]?.GetValue<string>() != reasoning)
                throw new InvalidOperationException("The model is active, but the gateway could not confirm the reasoning level. Refresh the chat.");
            return snapshot;
        }
    }
}
