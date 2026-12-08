using System.Text.Json.Nodes;
using Hermes.Models;

namespace Hermes.Services;

/// <summary>Bridge HTTP client for the unified Automation surface (`/api/automation*`).</summary>
public sealed class AutomationService(BridgeClient bridge)
{
    public async Task<AutomationSnapshot> ListAsync(bool includeArchived = false, CancellationToken ct = default)
    {
        var path = includeArchived ? "/api/automation?includeArchived=1" : "/api/automation";
        var node = await bridge.SendAsync(HttpMethod.Get, path, null, ct);
        return AutomationParser.ParseSnapshot(node);
    }

    public async Task<KanbanTaskDetail?> GetKanbanTaskDetailAsync(string boardSlug, string taskId, CancellationToken ct = default)
    {
        var path = $"/api/automation/kanban/tasks/{Uri.EscapeDataString(boardSlug)}/{Uri.EscapeDataString(taskId)}";
        var node = await bridge.SendAsync(HttpMethod.Get, path, null, ct);
        return AutomationParser.ParseKanbanTaskDetail(node);
    }

    public Task<JsonNode> CreateCronAsync(string? name, string schedule, string prompt, string? deliver = null, CancellationToken ct = default)
    {
        var body = new JsonObject
        {
            ["action"] = "add",
            ["schedule"] = schedule.Trim(),
            ["prompt"] = prompt.Trim(),
        };
        if (!string.IsNullOrWhiteSpace(name)) body["name"] = name.Trim();
        if (!string.IsNullOrWhiteSpace(deliver)) body["deliver"] = deliver.Trim();
        return bridge.SendAsync(HttpMethod.Post, "/api/automation/cron", body, ct);
    }

    public Task<JsonNode> ToggleCronAsync(AutomationItem item, CancellationToken ct = default)
    {
        if (!item.IsCron || string.IsNullOrWhiteSpace(item.JobId))
            throw new InvalidOperationException("Only cron items can be paused or resumed.");
        var body = new JsonObject
        {
            ["action"] = item.Enabled ? "pause" : "resume",
            ["name"] = item.JobId,
        };
        if (!string.IsNullOrWhiteSpace(item.ScopedProfile)) body["profile"] = item.ScopedProfile;
        return bridge.SendAsync(HttpMethod.Post, "/api/automation/cron", body, ct);
    }

    public Task<JsonNode> RemoveCronAsync(AutomationItem item, CancellationToken ct = default)
    {
        if (!item.IsCron || string.IsNullOrWhiteSpace(item.JobId))
            throw new InvalidOperationException("Only cron items can be removed.");
        var body = new JsonObject
        {
            ["action"] = "remove",
            ["name"] = item.JobId,
        };
        if (!string.IsNullOrWhiteSpace(item.ScopedProfile)) body["profile"] = item.ScopedProfile;
        return bridge.SendAsync(HttpMethod.Post, "/api/automation/cron", body, ct);
    }
}
