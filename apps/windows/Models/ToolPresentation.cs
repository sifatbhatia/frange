using System.Text.Json;
using System.Text.RegularExpressions;

namespace Hermes.Models;

public sealed record ToolLine(string Text, string Detail = "")
{
    public bool HasDetail => Detail.Length != 0;
}

/// <summary>Read-only excerpts. Keep the wire text on WorkEntry for inspection and copying.</summary>
internal static class ToolPresentation
{
    public static string Title(string name) => name switch
    {
        "web_search" => "Web search",
        "todo_list" => "Tasks",
        "skill_view" => "Read skill",
        "delegated_agent" => "Delegated agent",
        _ => name.Length == 0 ? "Tool" : char.ToUpperInvariant(name[0]) + name[1..].Replace('_', ' ')
    };

    private static JsonElement Parse(string? text)
    {
        if (text is not { Length: > 0 and <= 262144 } || !text.AsSpan().TrimStart().StartsWith("{")) return default;
        try { return JsonSerializer.Deserialize<JsonElement>(text); }
        catch (JsonException) { return default; }
    }

    private static JsonElement Field(JsonElement obj, string key) =>
        obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(key, out var value) ? value : default;

    private static string Read(JsonElement obj, string key)
    {
        if (Field(obj, key) is not { ValueKind: JsonValueKind.String } value) return "";
        try { return value.GetString()!.Trim(); }
        catch (InvalidOperationException) { return ""; } // Unpaired surrogate from a truncated tool response.
    }

    private static string Clip(string text, int limit = 240)
    {
        if (text.Length <= limit) return text;
        if (char.IsHighSurrogate(text[limit - 1])) limit--;
        return text[..limit].TrimEnd() + "\u2026";
    }

    private static string Excerpt(string text) =>
        Clip(Regex.Replace(Regex.Replace(Clip(text, 800), @"(?m)^\s*#{1,6} +", ""), @"\s+", " ").Trim());

    public static IReadOnlyList<ToolLine> Lines(string name, string args, string? result)
    {
        var input = Parse(args);
        var output = Parse(result);
        var rows = new List<ToolLine>();
        var error = Read(output, "error");
        if (Field(output, "success").ValueKind == JsonValueKind.False || error.Length > 0)
            return [new(error.Length > 0 ? Clip(error) : "Tool reported a failure", Clip(args))];

        if (name == "web_search")
        {
            var query = Read(input, "query");
            var hits = Field(Field(output, "data"), "web");
            if (query.Length > 0) rows.Add(new(Clip(query, 400)));
            if (hits.ValueKind == JsonValueKind.Array)
            {
                foreach (var hit in hits.EnumerateArray().Take(4))
                {
                    var url = Read(hit, "url");
                    var title = Read(hit, "title");
                    var host = Uri.TryCreate(url, UriKind.Absolute, out var uri) && uri.Scheme is "http" or "https"
                        ? uri.Host : "";
                    if (title.Length + host.Length > 0) rows.Add(new(Clip(title.Length > 0 ? title : host, 140),
                        string.Join("  \u00b7  ", new[] { title.Length > 0 ? host : "", Excerpt(Read(hit, "description")) }.Where(s => s.Length > 0))));
                }
                if (hits.GetArrayLength() == 0) rows.Add(new("No results"));
                if (hits.GetArrayLength() > 4) rows.Add(new($"{hits.GetArrayLength() - 4} more in raw details"));
                if (rows.Count > (query.Length > 0 ? 1 : 0)) return rows;
            }
        }
        else if (name == "todo_list")
        {
            var todos = Field(string.IsNullOrEmpty(result) ? input : output, "todos");
            if (todos.ValueKind == JsonValueKind.Array)
            {
                if (todos.GetArrayLength() == 0) return [new("No tasks")];
                foreach (var todo in todos.EnumerateArray().Take(12))
                {
                    var task = Read(todo, "content");
                    var status = Read(todo, "status") switch
                    {
                        "completed" => "Done", "in_progress" => "In progress", "pending" => "Pending",
                        "cancelled" or "canceled" => "Cancelled", var other => Clip(other, 40)
                    };
                    if (task.Length > 0) rows.Add(new(Clip(task), status));
                }
                if (todos.GetArrayLength() > 12) rows.Add(new($"{todos.GetArrayLength() - 12} more in raw details"));
                if (rows.Count > 0) return rows;
            }
        }
        else if (name == "skill_view")
        {
            var skill = Read(output, "name");
            var file = Read(output, "file");
            var content = Read(output, "content");
            if (skill.Length == 0) skill = Read(input, "name");
            if (file.Length == 0) file = Read(input, "file_path");
            if (skill.Length + file.Length > 0) rows.Add(new(Clip(skill.Length > 0 ? skill : file), skill.Length > 0 ? Clip(file) : ""));
            if (content.Length > 0) { rows.Add(new(Excerpt(content))); return rows; }
        }

        if (rows.Count == 0 && args.Trim() is not ("" or "{}"))
        {
            var subject = new[] { "command", "path", "file_path", "query" }.Select(k => Read(input, k)).FirstOrDefault(s => s.Length > 0);
            rows.Add(new(Clip(subject ?? args)));
        }
        if (!string.IsNullOrWhiteSpace(result)) rows.Add(new(Clip(result)));
        return rows;
    }
}
