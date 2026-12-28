using System.Net.Http.Headers;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json.Nodes;

namespace Hermes.Services;

public sealed class BridgeException(string message, int status, JsonObject? body = null) : Exception(message)
{
    public int Status { get; } = status;

    /// <summary>The bridge's structured error body when it sent one (room sends use admitted:false).</summary>
    public JsonObject? Body { get; } = body;
}

/// <summary>The bridge's HTTP surface: control calls, plus the AG-UI event stream for a chat run.</summary>
public sealed class BridgeClient
{
    private readonly HttpClient _http;

    public PairingInfo Pairing { get; }

    /// <summary>Raised when the bridge refuses the token, so the app can send the user back to pairing.</summary>
    public event Action? Unauthorized;

    public BridgeClient(PairingInfo pairing)
    {
        Pairing = pairing;
        _http = new HttpClient { BaseAddress = new Uri(BridgeHost.Loopback(pairing.BaseUrl)), Timeout = Timeout.InfiniteTimeSpan };
        _http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", pairing.Token);
    }

    private static bool? s_reachable;

    /// <summary>Every request answers "is the PC reachable"; the connection monitor listens.</summary>
    public static event Action<bool>? ReachabilityNoted;

    /// <summary>Plays a sound when the bridge goes away or comes back; the first answer is silent.</summary>
    private static void NoteReachable(bool ok)
    {
        if (s_reachable == true && !ok) Sounds.Play("lost");
        else if (s_reachable == false && ok) Sounds.Play("connected");
        s_reachable = ok;
        ReachabilityNoted?.Invoke(ok);
    }

    /// <summary>Shared inside the app assembly so small control-surface clients keep the same auth/error behaviour.</summary>
    internal async Task<JsonNode> SendAsync(HttpMethod method, string path, JsonNode? body, CancellationToken ct)
    {
        try
        {
            var result = await SendCoreAsync(method, path, body, ct);
            NoteReachable(true);
            return result;
        }
        catch (HttpRequestException)
        {
            NoteReachable(false);
            throw;
        }
    }

    private async Task<JsonNode> SendCoreAsync(HttpMethod method, string path, JsonNode? body, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(method, path);
        if (body is not null) request.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
        using var response = await _http.SendAsync(request, ct);
        var text = await response.Content.ReadAsStringAsync(ct);
        JsonNode? json = null;
        try { json = string.IsNullOrWhiteSpace(text) ? null : JsonNode.Parse(text); } catch { /* not json */ }
        if (!response.IsSuccessStatusCode)
        {
            if ((int)response.StatusCode == 401) Unauthorized?.Invoke();
            throw new BridgeException(json?["error"]?.GetValue<string>() ?? $"HTTP {(int)response.StatusCode}", (int)response.StatusCode, json as JsonObject);
        }
        return json ?? new JsonObject();
    }

    /// <summary>
    /// Open a streaming response with the same pairing/auth and error translation as the control calls.
    /// The caller owns the returned response and must dispose it.
    /// </summary>
    internal async Task<HttpResponseMessage> SendStreamAsync(HttpMethod method, string path, CancellationToken ct)
    {
        try
        {
            using var request = new HttpRequestMessage(method, path);
            var response = await _http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
            if (response.IsSuccessStatusCode)
            {
                NoteReachable(true);
                return response;
            }

            var text = await response.Content.ReadAsStringAsync(ct);
            JsonNode? json = null;
            try { json = string.IsNullOrWhiteSpace(text) ? null : JsonNode.Parse(text); } catch { /* not json */ }
            var status = (int)response.StatusCode;
            response.Dispose();
            if (status == 401) Unauthorized?.Invoke();
            throw new BridgeException(json?["error"]?.GetValue<string>() ?? $"HTTP {status}", status, json as JsonObject);
        }
        catch (HttpRequestException)
        {
            NoteReachable(false);
            throw;
        }
    }

    public Task<JsonNode> HealthAsync(CancellationToken ct = default) => SendAsync(HttpMethod.Get, "/health", null, ct);

    public Task<JsonNode> PairingLinksAsync(CancellationToken ct = default) => SendAsync(HttpMethod.Get, "/api/pairing", null, ct);

    public Task<JsonNode> SessionsAsync(int limit = 40, string? cursor = null, string? query = null, CancellationToken ct = default)
    {
        var path = $"/api/sessions?limit={limit}";
        if (!string.IsNullOrEmpty(cursor)) path += $"&cursor={Uri.EscapeDataString(cursor)}";
        if (!string.IsNullOrWhiteSpace(query)) path += $"&query={Uri.EscapeDataString(query)}";
        return SendAsync(HttpMethod.Get, path, null, ct);
    }

    public Task<JsonNode> BotsAsync(CancellationToken ct = default) => SendAsync(HttpMethod.Get, "/api/bots", null, ct);

    /// <summary>Coding-agent CLIs the bridge can drive (OpenCode, Devin, Claude Code...), and which are installed.</summary>
    public Task<JsonNode> AgentsAsync(CancellationToken ct = default) => SendAsync(HttpMethod.Get, "/api/agents", null, ct);

    public Task<JsonNode> AgentThreadsAsync(CancellationToken ct = default) => SendAsync(HttpMethod.Get, "/api/agents/threads", null, ct);

    public Task<JsonNode> NewAgentThreadAsync(string agentId, string? project = null, CancellationToken ct = default) =>
        SendAsync(HttpMethod.Post, "/api/agents/threads", new JsonObject { ["agentId"] = agentId, ["project"] = project }, ct);

    public Task<JsonNode> OpenBotAsync(string profile, bool statusOnly = false, CancellationToken ct = default) =>
        SendAsync(HttpMethod.Post, "/api/bots/open", new JsonObject { ["profile"] = profile, ["lazyTools"] = true, ["statusOnly"] = statusOnly }, ct);

    /// <summary>History with tool outputs left out (fetched on demand); statusOnly answers running state and info only.</summary>
    public Task<JsonNode> OpenThreadAsync(string sessionId, bool statusOnly = false, CancellationToken ct = default) =>
        SendAsync(HttpMethod.Post, "/api/threads/open", new JsonObject { ["sessionId"] = sessionId, ["lazyTools"] = true, ["statusOnly"] = statusOnly }, ct);

    public Task<JsonNode> ReadFileAsync(Models.SmartSegment file, string threadId, CancellationToken ct) =>
        SendAsync(HttpMethod.Post, "/api/files/read", new JsonObject
        {
            ["path"] = file.Path,
            ["threadId"] = threadId,
            ["line"] = file.Line,
            ["endLine"] = file.EndLine,
            ["column"] = file.Column,
        }, ct);

    /// <summary>One tool output a history marked contentPending; null when the bridge no longer has it.</summary>
    public async Task<string?> ToolResultAsync(string sessionId, string toolCallId, CancellationToken ct = default)
    {
        try
        {
            var r = await SendAsync(HttpMethod.Get, $"/api/threads/tool-result?sessionId={Uri.EscapeDataString(sessionId)}&toolCallId={Uri.EscapeDataString(toolCallId)}", null, ct);
            return r["content"]?.GetValue<string>();
        }
        catch (BridgeException) { return null; }
    }

    /// <summary>
    /// The hermes session a client-minted thread became (null while unknown or after a bridge restart).
    /// Opening a conversation takes the session id, so toasts and titles need this mapping.
    /// </summary>
    public async Task<string?> SessionIdForAsync(string threadId, CancellationToken ct = default)
    {
        var result = await SendAsync(HttpMethod.Get, "/api/threads", null, ct);
        foreach (var record in result["threads"]?.AsArray() ?? [])
            if (record?["threadId"]?.GetValue<string>() == threadId)
                return record["sessionId"]?.GetValue<string>();
        return null;
    }

    /// <summary>Every conversation the bridge knows, newest first — the settings refresh picker reads this.</summary>
    public Task<JsonNode> ThreadsAsync(CancellationToken ct = default) =>
        SendAsync(HttpMethod.Get, "/api/threads", null, ct);

    /// <summary>Permanently delete a hermes session or a coding-agent thread (the id the sidebar shows).</summary>
    public Task<JsonNode> DeleteSessionAsync(string sessionId, CancellationToken ct = default) =>
        SendAsync(HttpMethod.Post, "/api/sessions/delete", new JsonObject { ["sessionId"] = sessionId }, ct);

    /// <summary>The provider/model list; <paramref name="refresh"/> re-asks every provider instead of using the cache (can take a while).</summary>
    public Task<JsonNode> ModelOptionsAsync(string? threadId = null, bool refresh = false, CancellationToken ct = default) =>
        threadId is null
            ? RpcAsync("model.options", refresh ? new JsonObject { ["refresh"] = true } : new JsonObject(), null, refresh ? 180_000 : null, ct)
            : SendAsync(HttpMethod.Get, $"/api/threads/model?threadId={Uri.EscapeDataString(threadId)}{(refresh ? "&refresh=1" : "")}", null, ct);

    public Task<JsonNode> SetModelAsync(string threadId, string model, string? provider, CancellationToken ct = default,
        string? confirm = null, string? reasoning = null)
    {
        var body = new JsonObject { ["threadId"] = threadId, ["model"] = model, ["provider"] = provider };
        // A confirmation token goes only on the explicit retry the user approved — never invented.
        if (!string.IsNullOrEmpty(confirm)) body["confirm"] = confirm;
        if (!string.IsNullOrEmpty(reasoning)) body["reasoning"] = reasoning;
        return SendAsync(HttpMethod.Post, "/api/threads/model", body, ct);
    }

    public Task<JsonNode> ProvidersAsync(bool refresh = false, CancellationToken ct = default) =>
        SendAsync(HttpMethod.Get, refresh ? "/api/providers?refresh=1" : "/api/providers", null, ct);

    public Task<JsonNode> CustomProvidersAsync(CancellationToken ct = default) => SendAsync(HttpMethod.Get, "/api/providers/custom", null, ct);

    public Task<JsonNode> SaveCustomProviderAsync(JsonObject provider, CancellationToken ct = default) =>
        SendAsync(HttpMethod.Post, "/api/providers/custom", provider, ct);

    public Task<JsonNode> FallbackProvidersAsync(CancellationToken ct = default) => SendAsync(HttpMethod.Get, "/api/providers/fallback", null, ct);

    public Task<JsonNode> SaveFallbackProvidersAsync(JsonArray providers, CancellationToken ct = default) =>
        SendAsync(HttpMethod.Post, "/api/providers/fallback", new JsonObject { ["providers"] = providers }, ct);

    public Task<JsonNode> SaveProviderKeyAsync(string slug, string apiKey, CancellationToken ct = default) =>
        SendAsync(HttpMethod.Post, "/api/providers/save-key", new JsonObject { ["slug"] = slug, ["apiKey"] = apiKey }, ct);

    public Task<JsonNode> DisconnectProviderAsync(string slug, CancellationToken ct = default) =>
        SendAsync(HttpMethod.Post, "/api/providers/disconnect", new JsonObject { ["slug"] = slug }, ct);

    public Task<JsonNode> SetDefaultModelAsync(string model, string provider, CancellationToken ct = default) =>
        SendAsync(HttpMethod.Post, "/api/providers/default", new JsonObject { ["model"] = model, ["provider"] = provider }, ct);

    public Task<JsonNode> BotConfigAsync(string profile, CancellationToken ct = default) =>
        SendAsync(HttpMethod.Get, $"/api/bots/config?profile={Uri.EscapeDataString(profile)}", null, ct);

    public Task<JsonNode> SaveBotConfigAsync(JsonObject body, CancellationToken ct = default) =>
        SendAsync(HttpMethod.Post, "/api/bots/config", body, ct);

    public Task<JsonNode> CreateBotAsync(JsonObject body, CancellationToken ct = default) =>
        SendAsync(HttpMethod.Post, "/api/bots/create", body, ct);

    public Task<JsonNode> McpServersAsync(string? profile = null, CancellationToken ct = default) =>
        SendAsync(HttpMethod.Get, string.IsNullOrWhiteSpace(profile) ? "/api/mcp/servers" : $"/api/mcp/servers?profile={Uri.EscapeDataString(profile)}", null, ct);

    public Task<JsonNode> ToggleMcpServerAsync(string name, bool enabled, string? profile = null, CancellationToken ct = default)
    {
        var body = new JsonObject { ["name"] = name, ["enabled"] = enabled };
        if (!string.IsNullOrWhiteSpace(profile)) body["profile"] = profile;
        return SendAsync(HttpMethod.Post, "/api/mcp/toggle", body, ct);
    }

    public Task<JsonNode> TestMcpServerAsync(string name, string? profile = null, CancellationToken ct = default)
    {
        var body = new JsonObject { ["name"] = name };
        if (!string.IsNullOrWhiteSpace(profile)) body["profile"] = profile;
        return SendAsync(HttpMethod.Post, "/api/mcp/test", body, ct);
    }

    public Task<JsonNode> SystemMachinesAsync(CancellationToken ct = default) =>
        SendAsync(HttpMethod.Get, "/api/system/machines", null, ct);

    public Task RestartGatewayAsync(CancellationToken ct = default) =>
        SendAsync(HttpMethod.Post, "/api/restart", new JsonObject(), ct);

    public Task<JsonNode> RenameSnapshotAsync(string sessionId, CancellationToken ct = default) =>
        SendAsync(HttpMethod.Get, $"/api/threads/rename?sessionId={Uri.EscapeDataString(sessionId)}", null, ct);

    public Task<JsonNode> RenameSessionAsync(string sessionId, string title, int revision, int? generation, CancellationToken ct = default) =>
        SendAsync(HttpMethod.Post, "/api/threads/rename", new JsonObject
        {
            ["sessionId"] = sessionId, ["title"] = title, ["revision"] = revision, ["generation"] = generation,
        }, ct);

    public Task<JsonNode> RefreshRuntimeAsync(string threadId, string mode, bool confirm, CancellationToken ct = default) =>
        SendAsync(HttpMethod.Post, $"/api/threads/{Uri.EscapeDataString(threadId)}/refresh-runtime", new JsonObject { ["mode"] = mode, ["confirm"] = confirm }, ct);

    public Task<JsonNode> FusionStatusAsync(CancellationToken ct = default) => SendAsync(HttpMethod.Get, "/api/fusion/status", null, ct);

    public Task<JsonNode> EnableFusionAsync(string threadId, string leadModel, string leadProvider, string sideModel, string sideProvider, CancellationToken ct = default, string? confirm = null)
    {
        var body = new JsonObject
        {
            ["threadId"] = threadId, ["enabled"] = true,
            ["lead"] = new JsonObject { ["model"] = leadModel, ["provider"] = leadProvider },
            ["sidekick"] = new JsonObject { ["model"] = sideModel, ["provider"] = sideProvider },
        };
        // A confirmation token is only ever serialized when the user explicitly confirmed — never stored, never repeated.
        if (!string.IsNullOrWhiteSpace(confirm)) body["confirm"] = confirm;
        return SendAsync(HttpMethod.Post, "/api/threads/fusion", body, ct);
    }

    /// <summary>
    /// Answers a fusion route challenge after the user explicitly confirmed the switch. The gateway
    /// verifies the token and applies the pick; nothing is sent and the pair is not altered here.
    /// </summary>
    public Task<JsonNode> ConfirmFusionRouteAsync(string threadId, string route, string model, string provider, string confirm, CancellationToken ct = default) =>
        SendAsync(HttpMethod.Post, "/api/threads/fusion", new JsonObject
        {
            ["threadId"] = threadId,
            ["confirmRoute"] = route,
            ["model"] = model,
            ["provider"] = provider,
            ["confirm"] = confirm,
        }, ct);

    /// <summary>The gateway's own read of which bots need an answer or are working; missing profiles mean unknown, never idle.</summary>
    public Task<JsonNode> BotPresenceAsync(CancellationToken ct = default) =>
        SendAsync(HttpMethod.Get, "/api/bots/presence", null, ct);

    /// <summary>Hands text to the reply that is running now. Returns the gateway's verdict: queued, redirected or rejected.</summary>
    public async Task<string> SteerAsync(string threadId, string text, CancellationToken ct = default)
    {
        var result = await SendAsync(HttpMethod.Post, "/api/threads/steer", new JsonObject { ["threadId"] = threadId, ["text"] = text }, ct);
        return result["status"]?.GetValue<string>() ?? "queued";
    }

    /// <summary>Ask the gateway to stop the thread's run. Throws unless the bridge explicitly acks with ok:true —
    /// anything less is not evidence the reply actually stopped.</summary>
    public async Task InterruptAsync(string threadId, CancellationToken ct = default)
    {
        var result = await SendAsync(HttpMethod.Post, "/api/threads/interrupt", new JsonObject { ["threadId"] = threadId }, ct);
        if (result["ok"]?.GetValue<bool>() != true)
            throw new InvalidOperationException(result["error"]?.GetValue<string>() ?? "The bridge did not confirm the interruption.");
    }

    public Task RespondPromptAsync(string threadId, string kind, string promptId, string value, int? generation, CancellationToken ct = default) =>
        SendAsync(HttpMethod.Post, "/api/prompts/respond", new JsonObject
        {
            ["threadId"] = threadId,
            ["kind"] = kind,
            ["promptId"] = promptId,
            ["value"] = value,
            ["generation"] = generation,
        }, ct);

    public async Task<string> UploadAsync(string name, string mimeType, byte[] bytes, CancellationToken ct = default)
    {
        var result = await SendAsync(HttpMethod.Post, "/api/uploads", new JsonObject
        {
            ["name"] = name,
            ["mimeType"] = mimeType,
            ["base64"] = Convert.ToBase64String(bytes),
        }, ct);
        return result["id"]!.GetValue<string>();
    }

    /// <summary>Any hermes-gateway-v1 method; pass a thread id to target that conversation's session.</summary>
    public async Task<JsonNode> RpcAsync(string method, JsonObject args, string? threadId = null, int? timeoutMs = null, CancellationToken ct = default)
    {
        var body = new JsonObject { ["method"] = method, ["params"] = args };
        if (threadId is not null) body["threadId"] = threadId;
        if (timeoutMs is { } ms) body["timeoutMs"] = ms;
        var result = await SendAsync(HttpMethod.Post, "/api/rpc", body, ct);
        return result["result"] ?? new JsonObject();
    }

    /// <summary>
    /// Run one turn: POST the user message and read the Server-Sent Events the bridge streams back.
    /// <paramref name="content"/> is a string, or an array of AG-UI content parts for attachments.
    /// </summary>
    public async IAsyncEnumerable<JsonObject> RunAsync(string threadId, JsonNode content, [EnumeratorCancellation] CancellationToken ct = default)
    {
        var body = new JsonObject
        {
            ["threadId"] = threadId,
            ["runId"] = Guid.NewGuid().ToString(),
            ["state"] = new JsonObject(),
            ["tools"] = new JsonArray(),
            ["context"] = new JsonArray(),
            ["forwardedProps"] = new JsonObject(),
            ["messages"] = new JsonArray(new JsonObject
            {
                ["id"] = "user-" + Guid.NewGuid().ToString("N"),
                ["role"] = "user",
                ["content"] = content,
            }),
        };
        using var request = new HttpRequestMessage(HttpMethod.Post, "/copilotkit/agent/hermes/run")
        {
            Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json"),
        };
        request.Headers.Accept.ParseAdd("text/event-stream");

        using var response = await _http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
        if (!response.IsSuccessStatusCode)
        {
            if ((int)response.StatusCode == 401) Unauthorized?.Invoke();
            throw new BridgeException($"HTTP {(int)response.StatusCode}", (int)response.StatusCode);
        }

        await using var stream = await response.Content.ReadAsStreamAsync(ct);
        using var reader = new StreamReader(stream, Encoding.UTF8);
        var data = new StringBuilder();
        while (await reader.ReadLineAsync(ct) is { } line)
        {
            if (line.Length == 0)
            {
                if (data.Length > 0)
                {
                    var parsed = Parse(data.ToString());
                    data.Clear();
                    if (parsed is not null) yield return parsed;
                }
                continue;
            }
            if (!line.StartsWith("data:", StringComparison.Ordinal)) continue;
            if (data.Length > 0) data.Append('\n');
            data.Append(line.AsSpan(5).TrimStart());
        }
    }

    /// <summary>Subscribe to multiplexed push change events (`/api/frange/events`) to replace 15s polling.</summary>
    public async IAsyncEnumerable<string> StreamPushEventsAsync([EnumeratorCancellation] CancellationToken ct = default)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/frange/events");
        request.Headers.Accept.ParseAdd("text/event-stream");
        using var response = await _http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
        if (!response.IsSuccessStatusCode) yield break;

        await using var stream = await response.Content.ReadAsStreamAsync(ct);
        using var reader = new StreamReader(stream, Encoding.UTF8);
        var eventName = "";
        var data = new StringBuilder();
        while (await reader.ReadLineAsync(ct) is { } line)
        {
            if (line.Length == 0)
            {
                if (data.Length > 0 || string.Equals(eventName, "resync", StringComparison.Ordinal))
                {
                    var ev = eventName;
                    var raw = data.ToString();
                    eventName = "";
                    data.Clear();
                    if (string.Equals(ev, "resync", StringComparison.Ordinal))
                    {
                        yield return "resync";
                        continue;
                    }
                    var parsed = Parse(raw);
                    var kind = parsed?["kind"]?.GetValue<string>();
                    if (!string.IsNullOrEmpty(kind)) yield return kind;
                }
                else
                {
                    eventName = "";
                }
                continue;
            }
            if (line.StartsWith("event:", StringComparison.Ordinal))
            {
                eventName = line.AsSpan(6).Trim().ToString();
                continue;
            }
            if (!line.StartsWith("data:", StringComparison.Ordinal)) continue;
            if (data.Length > 0) data.Append('\n');
            data.Append(line.AsSpan(5).TrimStart());
        }
    }

    private static JsonObject? Parse(string text)
    {
        try { return JsonNode.Parse(text) as JsonObject; } catch { return null; }
    }
}
