using System.Text.Json.Nodes;

namespace Hermes.Services;

/// <summary>A fusion route challenge the gateway asked the user to confirm: the pick, the token and the warning.</summary>
public sealed record FusionChallenge(string Route, string Model, string Provider, string Token, string Warning);

/// <summary>
/// Pure checks for the fusion enable/confirm exchange. The gateway's echo and the thread readback
/// are the only evidence a pick actually applied — anything less keeps the picker honest by throwing.
/// </summary>
public static class FusionVerify
{
    /// <summary>
    /// Reads a fusionConfirmation payload off a terminal FUSION_NOT_APPLIED event. Both a meaningful
    /// token and a warning message are required — without them there is nothing explicit to confirm.
    /// </summary>
    public static FusionChallenge? ParseChallenge(JsonNode? value)
    {
        if (value is not JsonObject offer) return null;
        var route = offer["route"]?.GetValue<string>()?.Trim();
        var model = offer["model"]?.GetValue<string>()?.Trim();
        var provider = offer["provider"]?.GetValue<string>()?.Trim();
        var token = offer["confirm"]?.GetValue<string>()?.Trim();
        var warning = offer["confirm_message"]?.GetValue<string>()?.Trim();
        if (route is not ("lead" or "sidekick")) return null;
        if (string.IsNullOrEmpty(model) || string.IsNullOrEmpty(provider) || string.IsNullOrEmpty(token) || string.IsNullOrEmpty(warning)) return null;
        return new FusionChallenge(route, model, provider, token, warning);
    }

    private static void RequireExact(JsonNode? entry, string role, string model, string provider)
    {
        var echoModel = entry?["model"]?.GetValue<string>();
        var echoProvider = entry?["provider"]?.GetValue<string>();
        if (echoModel != model || echoProvider != provider)
            throw new InvalidOperationException(
                $"The gateway echoed {role} as {echoModel ?? "nothing"} ({echoProvider ?? "no provider"}), not the requested {model} ({provider}).");
    }

    /// <summary>
    /// The enable answer must explicitly say enabled:true and echo BOTH pair entries exactly —
    /// a partial or missing echo is not evidence the pair the user picked is the pair Hermes holds.
    /// </summary>
    public static void ValidateEnableEcho(JsonNode result, string leadModel, string leadProvider, string sideModel, string sideProvider)
    {
        if (result["enabled"]?.GetValue<bool>() != true)
            throw new InvalidOperationException("The gateway did not confirm fusion is enabled.");
        RequireExact(result["lead"], "lead", leadModel, leadProvider);
        RequireExact(result["sidekick"], "sidekick", sideModel, sideProvider);
    }

    /// <summary>The confirm answer must ack exactly the route, model and provider that were confirmed.</summary>
    public static void ValidateConfirmAck(JsonNode ack, string route, string model, string provider)
    {
        if (ack["ok"]?.GetValue<bool>() != true)
            throw new InvalidOperationException(ack["error"]?.GetValue<string>() ?? "The gateway did not confirm the switch.");
        if (ack["route"]?.GetValue<string>() != route ||
            ack["model"]?.GetValue<string>() != model ||
            ack["provider"]?.GetValue<string>() != provider)
            throw new InvalidOperationException("The gateway's acknowledgement does not match the confirmed pick.");
    }

    /// <summary>
    /// A statusOnly readback proves the conversation's fusion state only when it is live, names the same
    /// thread, carries no error or cached-copy flag, and reports the exact expected routing flag — plus,
    /// for an enabled pair, the exact session model and provider.
    /// </summary>
    public static void ValidateReadback(JsonNode opened, string threadId, bool expectEnabled, string? expectModel, string? expectProvider)
    {
        if (opened["error"] is not null)
            throw new InvalidOperationException("The readback carried an error.");
        if (opened["offlineFallback"]?.GetValue<bool>() == true)
            throw new InvalidOperationException("The readback is a cached copy, not the live conversation.");
        var echoThread = opened["threadId"]?.GetValue<string>();
        if (echoThread != threadId)
            throw new InvalidOperationException("The readback named a different thread.");
        var routing = opened["info"]?["fusion_routing"]?.GetValue<bool>() == true;
        if (routing != expectEnabled)
            throw new InvalidOperationException(expectEnabled
                ? "Fusion routing is still off on the live conversation."
                : "Fusion routing is still on for the live conversation.");
        if (expectEnabled)
        {
            var actualModel = opened["info"]?["model"]?.GetValue<string>();
            var actualProvider = opened["info"]?["provider"]?.GetValue<string>();
            if (actualModel != expectModel || actualProvider != expectProvider)
                throw new InvalidOperationException(
                    $"Hermes is still using {actualModel ?? "another model"}, not the requested {expectModel}.");
        }
    }
}
