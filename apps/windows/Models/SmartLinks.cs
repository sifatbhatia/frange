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

    private static readonly Regex TokenRe = new(
        @"(https://[^\s<>()\[\]""'`]+)" +
        @"|(file://[^\s<>()\[\]""'`]+)" +
        @"|""([A-Za-z]:[\\/][^""\r\n]+?\.[A-Za-z0-9]{1,8}(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?)?)""" +
        @"|([A-Za-z]:[\\/][^\s<>()\[\]""'`,;]+?\.[A-Za-z0-9]{1,8}(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?)?)" +
        @"|((?:/[A-Za-z0-9._-]+)+\.[A-Za-z0-9]{1,8}(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?)?)" +
        @"|((?:[A-Za-z0-9._-]+/)+[A-Za-z0-9._-]+\.[A-Za-z0-9]{1,8}(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?)?)" +
        @"|([A-Za-z0-9._-]+\.[A-Za-z0-9]{1,8}(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?))",
        RegexOptions.Compiled);

    private static readonly Regex HashLineRe = new(@"^(.*?)#L(\d+)(?:-L?(\d+))?$", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex ColonLineRe = new(@"^(.*?):(\d+)(?::(\d+))?$", RegexOptions.Compiled);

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
                int.Parse(hm.Groups[2].Value),
                hm.Groups[3].Success ? int.Parse(hm.Groups[3].Value) : null,
                null);
        }
        var cm = ColonLineRe.Match(raw);
        if (cm.Success)
        {
            return (
                cm.Groups[1].Value,
                int.Parse(cm.Groups[2].Value),
                null,
                cm.Groups[3].Success ? int.Parse(cm.Groups[3].Value) : null);
        }
        return (raw, null, null, null);
    }

    private static bool HasKnownExt(string path)
    {
        var ext = System.IO.Path.GetExtension(path).TrimStart('.');
        return ext.Length > 0 && KnownExts.Contains(ext);
    }

    public static IReadOnlyList<SmartSegment> Parse(string? input)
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
            if (m.Index > 0 && !m.Value.StartsWith('"') && (char.IsLetterOrDigit(input[m.Index - 1]) || input[m.Index - 1] is '_' or '@' or '/' or '-'))
                continue;
            if (m.Index > last) PushText(input[last..m.Index]);

            if (m.Groups[1].Success)
            {
                var (core, trail) = StripTrailing(m.Groups[1].Value);
                result.Add(new SmartSegment("url", core, Url: core));
                PushText(trail);
            }
            else if (m.Groups[2].Success)
            {
                var (core, trail) = StripTrailing(m.Groups[2].Value);
                var (p, line, endLine, col) = ParseLineSpec(core);
                result.Add(new SmartSegment("file", core, Path: p, Line: line, EndLine: endLine, Column: col));
                PushText(trail);
            }
            else
            {
                var quoted = m.Groups[3].Success;
                var inner = quoted ? m.Groups[3].Value
                    : m.Groups[4].Success ? m.Groups[4].Value
                    : m.Groups[5].Success ? m.Groups[5].Value
                    : m.Groups[6].Success ? m.Groups[6].Value
                    : m.Groups[7].Value;
                var (core, trail) = quoted ? (inner, "") : StripTrailing(inner);
                var (p, line, endLine, col) = ParseLineSpec(core);
                if (!p.StartsWith(@"\\", StringComparison.Ordinal) && !p.StartsWith("//", StringComparison.Ordinal) && HasKnownExt(p))
                {
                    if (quoted) PushText("\"");
                    result.Add(new SmartSegment("file", core, Path: p, Line: line, EndLine: endLine, Column: col));
                    if (quoted) PushText("\"");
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
