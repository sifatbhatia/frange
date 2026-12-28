using System.Text.RegularExpressions;

namespace Hermes.Models;

public sealed record SmartSegment(
    string Kind,
    string Text,
    string? Url = null,
    string? Path = null,
    int? Line = null,
    int? EndLine = null,
    int? Column = null);

/// <summary>Shared smart-link parser for Windows (mirrors Lynx/Web/Apple fixtures).</summary>
public static class SmartLinks
{
    private static readonly HashSet<string> KnownExts = new(StringComparer.OrdinalIgnoreCase)
    {
        "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "cs", "xaml", "csproj", "sln",
        "swift", "rs", "go", "java", "kt", "c", "cpp", "cc", "h", "hpp",
        "json", "yaml", "yml", "toml", "xml", "html", "htm", "css", "scss",
        "md", "txt", "csv", "log", "sh", "bash", "ps1", "bat", "cmd", "sql",
        "png", "jpg", "jpeg", "webp", "gif", "bmp", "heic", "heif", "avif", "svg",
        "mp4", "mov", "mkv", "webm", "avi", "m4v", "pdf", "docx", "xlsx", "pptx",
    };

    private const string Suffix = @"(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?)";
    private const string Extension = @"\.[A-Za-z0-9]{1,8}";
    private const string Word = @"[\p{L}\p{M}\p{N}_.\-]+";
    private static readonly Regex TokenRe = new(
        @"(?<url>https?://[^\s<>()\[\]""'\x60]+)" +
        @"|(?<uri>file://[^\s<>()\[\]""'\x60]+)" +
        @"|""(?<quoted>[^""\r\n<>|?*]+?" + Extension + Suffix + @"?)""(?<tail>" + Suffix + @")?" +
        @"|(?<path>[A-Za-z]:[\\/][^\r\n<>""'|\[\]()\x60,;!?*:#]+?" + Extension + Suffix + @"?)(?![\p{L}\p{M}\p{N}_\\/])" +
        @"|(?<path>/?(?:" + Word + @"[\\/])+" + Word + Extension + Suffix + @"?)(?![\p{L}\p{M}\p{N}_\\/])" +
        @"|(?<path>" + Word + Extension + Suffix + @"?)(?![\p{L}\p{M}\p{N}_]|\.[\p{L}\p{M}\p{N}_])",
        RegexOptions.Compiled | RegexOptions.IgnoreCase);

    private static readonly Regex HashLineRe = new(@"^(.*?)#L(\d+)(?:-L?(\d+))?$", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex ColonLineRe = new(@"^(.*?):(\d+)(?::(\d+))?$", RegexOptions.Compiled);

    private static int? Position(Group group)
        => group.Success && int.TryParse(group.Value, out var value) && value > 0 ? value : null;
    private static (string Core, string Trail) StripTrailing(string raw)
    {
        var core = raw;
        var trail = "";
        while (core.Length > 0 && ".,;:!?)".Contains(core[^1]))
        {
            if (core[^1] == ')' && core.Count(c => c == '(') >= core.Count(c => c == ')')) break;
            trail = core[^1] + trail;
            core = core[..^1];
        }
        return (core, trail);
    }

    private static (string Path, int? Line, int? EndLine, int? Column) ParseLineSpec(string raw)
    {
        var hm = HashLineRe.Match(raw);
        if (hm.Success)
        {
            return (
                hm.Groups[1].Value,
                Position(hm.Groups[2]),
                Position(hm.Groups[3]),
                null);
        }
        var cm = ColonLineRe.Match(raw);
        if (cm.Success)
        {
            return (
                cm.Groups[1].Value,
                Position(cm.Groups[2]),
                null,
                Position(cm.Groups[3]));
        }
        return (raw, null, null, null);
    }

    private static bool HasKnownExt(string path)
    {
        var ext = System.IO.Path.GetExtension(path).TrimStart('.');
        return ext.Length > 0 && KnownExts.Contains(ext);
    }

    public static IReadOnlyList<SmartSegment> Parse(string? input, bool allowBareFile = false)
    {
        if (string.IsNullOrEmpty(input)) return [];
        var result = new List<SmartSegment>();
        var last = 0;

        void PushText(string text)
        {
            if (text.Length == 0) return;
            if (result.Count > 0 && result[^1].Kind == "text")
                result[^1] = result[^1] with { Text = result[^1].Text + text };
            else
                result.Add(new SmartSegment("text", text));
        }

        foreach (Match m in TokenRe.Matches(input))
        {
            if (m.Index > 0 && !m.Value.StartsWith('"') && (char.IsLetterOrDigit(input[m.Index - 1]) || input[m.Index - 1] is '_' or '@' or '/' or '\\' or '-'))
                continue;
            if (m.Index > last) PushText(input[last..m.Index]);

            if (m.Groups["url"].Success)
            {
                var (core, trail) = StripTrailing(m.Value);
                result.Add(new SmartSegment("url", core, Url: core));
                PushText(trail);
            }
            else
            {
                var uri = m.Groups["uri"].Success;
                var quoted = m.Groups["quoted"].Success;
                var inner = uri ? m.Value : quoted ? m.Groups["quoted"].Value : m.Groups["path"].Value;
                var (core, trail) = quoted ? (inner, "") : StripTrailing(inner);
                var (path, line, endLine, column) = ParseLineSpec(core);
                if (m.Groups["tail"].Success)
                    (_, line, endLine, column) = ParseLineSpec(path + m.Groups["tail"].Value);

                if (!path.StartsWith('\\') && !path.StartsWith("//", StringComparison.Ordinal) &&
                    (uri || (HasKnownExt(path) && path.IndexOf(':', Math.Min(2, path.Length)) < 0 &&
                    (quoted || allowBareFile || line is not null || path.Contains('/') || path.Contains('\\')))))
                {
                    var label = quoted && m.Groups["tail"].Success ? m.Value : core;
                    if (quoted && !m.Groups["tail"].Success) PushText("\"");
                    result.Add(new SmartSegment("file", label, Path: path, Line: line, EndLine: endLine, Column: column));
                    if (quoted && !m.Groups["tail"].Success) PushText("\"");
                    PushText(trail);
                }
                else
                {
                    PushText(m.Value);
                }
            }
            last = m.Index + m.Length;
        }

        if (last < input.Length) PushText(input[last..]);
        return result;
    }
}
