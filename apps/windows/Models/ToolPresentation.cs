using System.Text.Json.Nodes;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Hermes.Models;

public sealed record ToolLine(
    string Text,
    string Detail = "",
    string Label = "",
    string FullText = "",
    string Kind = "field",
    string FilePath = "",
    int? Line = null,
    int? EndLine = null)
{
    public bool HasDetail => Detail.Length != 0;
    public bool HasLabel => Label.Length != 0;
    public bool HasFullText => FullText.Length > Text.Length;
    public bool IsFile => FilePath.Length != 0;
    public bool IsText => !IsFile && Kind != "markdown";
    public string Markdown => Kind == "markdown" ? Text : "";
    public bool IsMarkdown => Kind == "markdown";
    public bool CanCopy => IsPrompt || Kind is "question" or "markdown";
    public string CopyLabel => "Copy " + Label.ToLowerInvariant();
    public bool IsPrompt => Kind == "prompt";
    public string FullTextLabel => IsPrompt ? "Show full prompt" : "Show full " + Label.ToLowerInvariant();
}

/// <summary>Read-only formatted tool presentation. Keeps wire text on WorkEntry for raw inspection and copying.</summary>
internal static class ToolPresentation
{
    private static readonly Regex SecretKeyRe = new("(token|secret|password|passwd|api[_-]?key|authorization|cookie|private[_-]?key)", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex PartialPairRe = new("\"([A-Za-z0-9_.-]+)\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"", RegexOptions.Compiled);
    private static readonly Regex EscapedOnceRe = new(@"\\(r\n|n|r|t)", RegexOptions.Compiled);

    public static string Title(string name) => name switch
    {
        "vision_analyze" => "Analyze image",
        "web_search" => "Web search",
        "web_extract" => "Read web page",
        "todo_list" => "Tasks",
        "skill_view" => "Read skill",
        "image_generate" or "generate_image" or "create_image" => "Generate image",
        "read_file" or "view_file" => "Read file",
        "write_file" => "Write file",
        "patch" or "edit_file" => "Edit file",
        "terminal" or "run_command" => "Run command",
        "search_files" or "grep" => "Search files",
        "delegated_agent" => "Delegated agent",
        _ => name.Length == 0 ? "Tool" : char.ToUpperInvariant(name[0]) + name[1..].Replace('_', ' ')
    };

    public static string DecodeEscapedOnce(string value) =>
        value.Contains('\\') ? EscapedOnceRe.Replace(value, m => m.Groups[1].Value == "t" ? "\t" : "\n") : value;

    private static (JsonElement Obj, bool Partial, Dictionary<string, string> Fallback) Parse(string? text)
    {
        var fallback = new Dictionary<string, string>(StringComparer.Ordinal);
        if (text is not { Length: > 0 and <= 262144 } || !text.AsSpan().TrimStart().StartsWith("{"))
            return (default, false, fallback);
        try
        {
            return (JsonSerializer.Deserialize<JsonElement>(text), false, fallback);
        }
        catch (JsonException)
        {
            foreach (Match m in PartialPairRe.Matches(text))
            {
                var k = m.Groups[1].Value;
                var raw = m.Groups[2].Value;
                try { fallback[k] = JsonSerializer.Deserialize<string>($"\"{raw}\"") ?? raw; }
                catch { fallback[k] = raw; }
            }
            return (default, true, fallback);
        }
    }

    private static JsonElement Field(JsonElement obj, string key) =>
        obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(key, out var value) ? value : default;

    private static string Read(JsonElement obj, Dictionary<string, string> fallback, string key)
    {
        if (Field(obj, key) is { ValueKind: JsonValueKind.String } value)
        {
            try { return value.GetString()!.Trim(); }
            catch (InvalidOperationException) { return ""; }
        }
        return fallback.TryGetValue(key, out var fb) ? fb.Trim() : "";
    }

    private static string ReadRaw(JsonElement obj, Dictionary<string, string> fallback, string key)
    {
        if (Field(obj, key) is { ValueKind: JsonValueKind.String } value)
        {
            try { return value.GetString()!; }
            catch (InvalidOperationException) { return ""; }
        }
        return fallback.TryGetValue(key, out var fb) ? fb : "";
    }

    private static int? ReadInt(JsonElement obj, string key) =>
        Field(obj, key) is { ValueKind: JsonValueKind.Number } v && v.TryGetInt32(out var n) ? n : null;

    private static string Clip(string text, int limit = 240)
    {
        if (text.Length <= limit) return text;
        if (char.IsHighSurrogate(text[limit - 1])) limit--;
        return text[..limit].TrimEnd() + "\u2026";
    }

    private static string Excerpt(string text) =>
        Clip(Regex.Replace(Regex.Replace(Clip(text, 800), @"(?m)^\s*#{1,6} +", ""), @"\s+", " ").Trim());

    public static string RedactedDetails(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return "";
        try
        {
            var value = JsonNode.Parse(text);
            Redact(value);
            return value?.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) ?? "null";
        }
        catch (JsonException)
        {
            return "Structured details are unavailable.";
        }
    }

    private static void Redact(JsonNode? node)
    {
        if (node is JsonObject obj)
        {
            foreach (var (key, value) in obj.ToArray())
            {
                if (SecretKeyRe.IsMatch(key)) obj[key] = "[REDACTED]";
                else Redact(value);
            }
        }
        else if (node is JsonArray array)
            foreach (var item in array) Redact(item);
    }

    public static bool Failed(string? result)
    {
        var (output, _, fallback) = Parse(result);
        return Field(output, "success").ValueKind == JsonValueKind.False ||
            Read(output, fallback, "error").Length > 0;
    }

    private static void AddFields(List<ToolLine> rows, JsonElement fields, string prefix)
    {
        foreach (var field in fields.EnumerateObject().Take(24))
        {
            var value = SecretKeyRe.IsMatch(field.Name) ? "[REDACTED]"
                : field.Value.ValueKind == JsonValueKind.String ? field.Value.GetString() ?? ""
                : RedactedDetails(field.Value.GetRawText());
            if (value.Length == 0) continue;
            var label = prefix + field.Name.Replace('_', ' ');
            rows.Add(new(Clip(value), Label: label, FullText: value));
        }
    }

    private static void AddVisionInput(List<ToolLine> rows, JsonElement input, Dictionary<string, string> fallback)
    {
        var path = Read(input, fallback, "image_url");
        if (path.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
            rows.Add(new("Embedded image", Label: "Image"));
        else if (path.Length > 0)
        {
            var local = !Uri.TryCreate(path, UriKind.Absolute, out var uri) || uri.IsFile;
            var name = local ? Path.GetFileName(path) : path;
            rows.Add(new(name, Label: "Image", FilePath: local ? path : ""));
        }
        var question = ReadRaw(input, fallback, "question");
        if (question.Length > 0)
            rows.Add(new(Clip(question), Label: "Question", FullText: question, Kind: "question"));
    }

    public static IReadOnlyList<ToolLine> Lines(string name, string args, string? result)
    {
        var key = name.StartsWith("hermes_", StringComparison.Ordinal) ? name[7..] : name;
        var (input, partial, inputFallback) = Parse(args);
        var (output, _, outputFallback) = Parse(result);
        var rows = new List<ToolLine>();
        if (key == "vision_analyze") AddVisionInput(rows, input, inputFallback);
        var error = Read(output, outputFallback, "error");
        if (Field(output, "success").ValueKind == JsonValueKind.False || error.Length > 0)
        {
            rows.Add(new(error.Length > 0 ? Clip(error) : "Tool reported a failure", Label: "Error", Kind: "error", FullText: error));
            return rows;
        }
        if (key == "vision_analyze")
        {
            var analysis = ReadRaw(output, outputFallback, "analysis");
            if (analysis.Length > 0)
            {
                rows.Add(new(analysis, Label: "Analysis", FullText: analysis, Kind: "markdown"));
                return rows;
            }
        }

        if (key is "image_generate" or "generate_image" or "create_image")
        {
            var aspect = Read(input, inputFallback, "aspect_ratio");
            if (aspect.Length == 0) aspect = Read(input, inputFallback, "aspectRatio");
            if (aspect.Length > 0)
            {
                var niceAspect = aspect.ToLowerInvariant() switch
                {
                    "landscape" => "Landscape", "portrait" => "Portrait", "square" => "Square",
                    "wide" => "Wide", "tall" => "Tall", _ => aspect
                };
                rows.Add(new(niceAspect, Label: "Aspect ratio", Kind: "field"));
            }
            var rawPrompt = ReadRaw(input, inputFallback, "prompt");
            if (rawPrompt.Trim().Length > 0)
            {
                var decoded = DecodeEscapedOnce(rawPrompt);
                rows.Add(new(Clip(decoded, 220), Label: "Prompt", FullText: decoded, Kind: "prompt"));
            }
            var refsEl = Field(input, "references");
            if (refsEl.ValueKind != JsonValueKind.Array) refsEl = Field(input, "reference_images");
            if (refsEl.ValueKind != JsonValueKind.Array) refsEl = Field(input, "images");
            if (refsEl.ValueKind == JsonValueKind.Array && refsEl.GetArrayLength() > 0)
            {
                foreach (var reference in refsEl.EnumerateArray())
                {
                    var path = reference.ValueKind == JsonValueKind.String ? reference.GetString() : Read(reference, inputFallback, "path");
                    if (string.IsNullOrWhiteSpace(path))
                        rows.Add(new("Image reference", Label: "References"));
                    else
                    {
                        var file = SmartLinks.Parse(path, allowBareFile: true) is [{ Kind: "file" }] ? path : "";
                        rows.Add(new(path, Label: "References", FilePath: file));
                    }
                }
            }
            var outPath = Read(output, outputFallback, "image_path");
            if (outPath.Length == 0) outPath = Read(output, outputFallback, "path");
            if (outPath.Length > 0) rows.Add(new(outPath, Label: "Result", Kind: "media", FilePath: outPath));
            if (rows.Count > 0) return rows;
        }
        else if (key is "read_file" or "view_file" or "write_file" or "patch" or "edit_file")
        {
            var path = Read(input, inputFallback, "path");
            if (path.Length == 0) path = Read(input, inputFallback, "file_path");
            var startLine = ReadInt(input, "start_line") ?? ReadInt(input, "offset");
            var endLine = ReadInt(input, "end_line");
            if (path.Length > 0)
            {
                var suffix = startLine is int s ? (endLine is int e && e != s ? $":{s}-{e}" : $":{s}") : "";
                rows.Add(new($"{path}{suffix}", Label: "File", Kind: "file", FilePath: path, Line: startLine, EndLine: endLine));
            }
            var diff = Read(output, outputFallback, "diff");
            if (diff.Length == 0) diff = Read(output, outputFallback, "inline_diff");
            if (diff.Length > 0) rows.Add(new(Clip(diff, 400), Label: "Diff", FullText: diff, Kind: "diff"));
            if (rows.Count > 0) return rows;
        }
        else if (key is "terminal" or "run_command" or "bash" or "powershell")
        {
            var cmd = Read(input, inputFallback, "command");
            if (cmd.Length == 0) cmd = Read(input, inputFallback, "cmd");
            var cwd = Read(input, inputFallback, "workdir");
            if (cwd.Length == 0) cwd = Read(input, inputFallback, "cwd");
            if (cmd.Length > 0) rows.Add(new(Clip(cmd, 320), Label: "Command", FullText: cmd, Kind: "code"));
            if (cwd.Length > 0) rows.Add(new(cwd, Label: "Directory", Kind: "field"));
            if (ReadInt(output, "exit_code") is int exitCode) rows.Add(new(exitCode.ToString(), Label: "Exit status", Kind: "field"));
            if (rows.Count > 0) return rows;
        }
        else if (key is "search_files" or "grep")
        {
            var query = Read(input, inputFallback, "pattern");
            if (query.Length == 0) query = Read(input, inputFallback, "query");
            if (query.Length > 0) rows.Add(new(Clip(query), Label: "Query"));
            var matches = Field(output, "matches");
            if (matches.ValueKind == JsonValueKind.Array)
            {
                foreach (var match in matches.EnumerateArray().Take(20))
                {
                    var path = Read(match, outputFallback, "path");
                    if (path.Length == 0) path = Read(match, outputFallback, "file");
                    if (path.Length == 0) continue;
                    var number = ReadInt(match, "line") ?? ReadInt(match, "line_number");
                    var label = number is int line ? $"{path}:{line}" : path;
                    rows.Add(new(label, Clip(Read(match, outputFallback, "content")), FilePath: path, Line: number));
                }
                if (rows.Count > 0) return rows;
            }
        }
        else if (key == "web_search")
        {
            var query = Read(input, inputFallback, "query");
            var hits = Field(Field(output, "data"), "web");
            if (query.Length > 0) rows.Add(new(Clip(query, 400)));
            if (hits.ValueKind == JsonValueKind.Array)
            {
                foreach (var hit in hits.EnumerateArray().Take(4))
                {
                    var url = Read(hit, outputFallback, "url");
                    var title = Read(hit, outputFallback, "title");
                    var host = Uri.TryCreate(url, UriKind.Absolute, out var uri) && uri.Scheme is "http" or "https" ? uri.Host : "";
                    if (title.Length + host.Length > 0) rows.Add(new(Clip(title.Length > 0 ? title : host, 140),
                        string.Join("  \u00b7  ", new[] { title.Length > 0 ? host : "", Excerpt(Read(hit, outputFallback, "description")) }.Where(s => s.Length > 0))));
                }
                if (hits.GetArrayLength() == 0) rows.Add(new("No results"));
                if (hits.GetArrayLength() > 4) rows.Add(new($"{hits.GetArrayLength() - 4} more in raw details"));
                if (rows.Count > (query.Length > 0 ? 1 : 0)) return rows;
            }
        }
        else if (key == "todo_list")
        {
            var todos = Field(string.IsNullOrEmpty(result) ? input : output, "todos");
            if (todos.ValueKind == JsonValueKind.Array)
            {
                if (todos.GetArrayLength() == 0) return [new("No tasks")];
                foreach (var todo in todos.EnumerateArray().Take(12))
                {
                    var task = Read(todo, outputFallback, "content");
                    var status = Read(todo, outputFallback, "status") switch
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
        else if (key == "skill_view")
        {
            var skill = Read(output, outputFallback, "name");
            var file = Read(output, outputFallback, "file");
            var content = Read(output, outputFallback, "content");
            if (skill.Length == 0) skill = Read(input, inputFallback, "name");
            if (file.Length == 0) file = Read(input, inputFallback, "file_path");
            if (skill.Length + file.Length > 0) rows.Add(new(Clip(skill.Length > 0 ? skill : file), skill.Length > 0 ? Clip(file) : ""));
            if (content.Length > 0) { rows.Add(new(Excerpt(content))); return rows; }
        }

        if (rows.Count == 0 && input.ValueKind == JsonValueKind.Object)
            AddFields(rows, input, "");
        else if (rows.Count == 0 && !partial && args.Trim() is not ("" or "{}"))
            rows.Add(new(Clip(args), Label: "Input", FullText: args));
        if (output.ValueKind == JsonValueKind.Object)
            AddFields(rows, output, "Result · ");
        else if (!string.IsNullOrWhiteSpace(result))
            rows.Add(new(Clip(result), Label: "Result", FullText: result));
        return rows;
    }
}
