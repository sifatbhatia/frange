using System.Text.Json.Nodes;
using Hermes.Models;

namespace Hermes.Services;

/// <summary>Pure payload construction shared by the native automation surfaces.</summary>
public static class CronContract
{
    public static JsonObject Create(string? name, string schedule, string prompt, string? deliver)
    {
        var cleanSchedule = schedule.Trim();
        var cleanPrompt = prompt.Trim();
        if (cleanSchedule.Length == 0 || cleanPrompt.Length == 0)
            throw new ArgumentException("Schedule and prompt are required.");

        var body = new JsonObject
        {
            ["action"] = "add",
            ["schedule"] = cleanSchedule,
            ["prompt"] = cleanPrompt,
        };
        AddOptional(body, "name", name);
        AddOptional(body, "deliver", deliver);
        return body;
    }

    public static JsonObject Mutation(AutomationItem item, string action)
    {
        if (!item.IsCron || string.IsNullOrWhiteSpace(item.JobId))
            throw new InvalidOperationException("A cron job id is required for this action.");
        if (action is not ("pause" or "resume" or "remove"))
            throw new ArgumentException("Unsupported cron action.", nameof(action));

        var body = new JsonObject
        {
            ["action"] = action,
            ["job_id"] = item.JobId.Trim(),
        };
        AddOptional(body, "profile", item.ScopedProfile);
        return body;
    }

    private static void AddOptional(JsonObject body, string key, string? value)
    {
        var clean = value?.Trim();
        if (!string.IsNullOrEmpty(clean)) body[key] = clean;
    }
}
