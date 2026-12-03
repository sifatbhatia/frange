namespace Hermes.Services;

/// <summary>
/// Dependency-free syntax highlighting: a single-pass tokenizer producing
/// (kind, range) spans. Ranges are UTF-16 offsets into the source text, so they
/// map directly onto .NET string indices. Fast enough for multi-thousand-line
/// blocks — no regex backtracking, one linear scan per language. Unknown
/// languages return empty (plain). HTML/XML/SVG recurse: &lt;script&gt; bodies
/// highlight as JS, &lt;style&gt; as CSS.
/// Ported from the Android app (app.frange.kit.Highlight) — same languages,
/// token kinds and ranges.
/// </summary>
public static class Highlight
{
    public enum Kind { Keyword, String, Number, Comment, Type, Attribute, Function, Punctuation }
    public readonly record struct Span(Kind Kind, int Start, int End);

    public static List<Span> Spans(string text, string language)
    {
        var lang = language.Trim().ToLowerInvariant();
        if (Clike.Contains(lang))
            return new WordScanner(text, ClikeWords, slashComments: true, hashComments: lang == "php",
                tripleDouble: true, rustRaw: lang == "rust").Run();
        if (Py.Contains(lang))
            return new WordScanner(text, PyWords, hashComments: true, tripleDouble: true, tripleSingle: true).Run();
        if (Shell.Contains(lang))
            return new WordScanner(text, ShellWords, hashComments: true).Run();
        if (lang == "json")
            return new JsonScanner(text).Run();
        if (YamlLangs.Contains(lang))
            return new YamlScanner(text, toml: lang == "toml").Run();
        if (Css.Contains(lang))
            return new CssScanner(text).Run();
        if (lang == "sql")
            return new WordScanner(text, SqlWords, dashComments: true).Run();
        if (Html.Contains(lang))
            return new HtmlScanner(text).Run();
        if (Md.Contains(lang))
            return new MarkdownScanner(text).Run();
        return [];
    }

    private static readonly HashSet<string> Clike =
    [
        "kotlin", "java", "swift", "js", "jsx", "ts", "tsx", "javascript", "typescript",
        "c", "cpp", "c++", "cs", "csharp", "go", "rust", "dart", "php",
    ];
    private static readonly HashSet<string> Py = ["python", "py", "python3"];
    private static readonly HashSet<string> Shell = ["bash", "sh", "zsh", "shell", "powershell", "ps1"];
    private static readonly HashSet<string> YamlLangs = ["yaml", "yml", "toml"];
    private static readonly HashSet<string> Css = ["css", "scss", "less"];
    private static readonly HashSet<string> Html = ["html", "htm", "xml", "svg"];
    private static readonly HashSet<string> Md = ["md", "markdown"];

    private static readonly HashSet<string> ClikeWords =
    [
        "abstract", "as", "async", "await", "break", "case", "catch", "class", "const",
        "continue", "default", "defer", "delete", "do", "else", "enum", "export", "extends",
        "extern", "final", "finally", "for", "from", "fun", "func", "function", "go", "goto", "if",
        "impl", "implements", "import", "in", "init", "inline", "instanceof", "interface",
        "internal", "is", "lateinit", "let", "match", "mod", "mut", "new", "nil", "null",
        "nullptr", "object", "open", "operator", "out", "override", "package", "private",
        "protected", "pub", "public", "reified", "return", "sealed", "self", "sizeof",
        "static", "struct", "super", "switch", "this", "throw", "throws", "trait", "try",
        "typedef", "typeof", "union", "unsafe", "use", "using", "val", "var", "void",
        "when", "where", "while", "yield",
        "true", "false", "none", "some", "undefined", "nan",
    ];
    private static readonly HashSet<string> PyWords =
    [
        "and", "as", "assert", "async", "await", "break", "class", "continue", "def",
        "del", "elif", "else", "except", "finally", "for", "from", "global", "if",
        "import", "in", "is", "lambda", "nonlocal", "not", "or", "pass", "raise",
        "return", "try", "while", "with", "yield",
        "True", "False", "None", "self", "cls",
    ];
    private static readonly HashSet<string> ShellWords =
    [
        "if", "then", "else", "elif", "fi", "for", "while", "until", "do", "done",
        "case", "esac", "in", "function", "select", "local", "export", "readonly",
        "return", "shift", "source", "set", "unset", "true", "false", "param", "foreach",
        "try", "catch", "finally", "throw", "switch", "break", "continue",
    ];
    private static readonly HashSet<string> SqlWords =
    [
        "select", "insert", "update", "delete", "from", "where", "join", "left", "right",
        "inner", "outer", "on", "group", "by", "order", "having", "limit", "offset",
        "union", "all", "distinct", "as", "and", "or", "not", "null", "in", "is", "like",
        "between", "exists", "case", "when", "then", "else", "end", "create", "table",
        "alter", "drop", "index", "view", "into", "values", "set", "primary", "key",
        "foreign", "references", "default", "constraint", "unique", "check", "asc",
        "desc", "count", "sum", "avg", "min", "max", "true", "false", "begin", "commit",
        "rollback", "transaction", "with", "recursive",
    ];
    private static readonly HashSet<string> YamlWords = ["true", "false", "yes", "no", "null", "on", "off"];

    private static bool Starts(string text, int i, string pat) =>
        i + pat.Length <= text.Length && string.CompareOrdinal(text, i, pat, 0, pat.Length) == 0;

    private static int IndexOf(string text, char c, int from)
    {
        var i = text.IndexOf(c, from);
        return i < 0 ? text.Length : i;
    }

    /// Generic scanner for word-based languages: comments, strings, numbers, identifiers, punctuation.
    private sealed class WordScanner(
        string text,
        HashSet<string> words,
        bool slashComments = false,
        bool hashComments = false,
        bool dashComments = false,
        bool blockComments = true,
        bool backtickStrings = true,
        bool tripleDouble = false,
        bool tripleSingle = false,
        bool rustRaw = false)
    {
        private readonly List<Span> _out = [];
        private int _i;
        private readonly int _n = text.Length;

        private char At(int k) => _i + k < _n ? text[_i + k] : ' ';
        private void Add(Kind kind, int s, int e) { if (e > s) _out.Add(new Span(kind, s, e)); }

        private int BlockCommentEnd(int start)
        {
            // /* ... */ with nesting (harmless for languages without nesting)
            var depth = 1;
            var j = start;
            while (j < _n)
            {
                if (Starts(text, j, "/*")) { depth += 1; j += 2; }
                else if (Starts(text, j, "*/")) { depth -= 1; j += 2; if (depth == 0) return j; }
                else j += 1;
            }
            return _n;
        }

        private int StringEnd(char quote, int start)
        {
            var j = start;
            while (j < _n)
            {
                var c = text[j];
                if (c == '\\') { j += 2; continue; }
                if (c == quote) return j + 1;
                if (quote != '`' && c == '\n') return j; // unterminated: stop at line end
                j += 1;
            }
            return _n;
        }

        /// """ / ''' multi-line literal: ends at a run of 3+ of the quote char, else EOF.
        private int TripleEnd(char quote, int start)
        {
            var j = start;
            while (j < _n)
            {
                if (text[j] == quote)
                {
                    var k = j;
                    while (k < _n && text[k] == quote) k += 1;
                    if (k - j >= 3) return k; // extra quotes belong to the literal
                    j = k;
                }
                else j += 1;
            }
            return _n;
        }

        /// C# @"..." verbatim: "" is an escaped quote.
        private int VerbatimEnd(int start)
        {
            var j = start;
            while (j < _n)
            {
                if (text[j] == '"')
                {
                    if (j + 1 < _n && text[j + 1] == '"') { j += 2; continue; }
                    return j + 1;
                }
                j += 1;
            }
            return _n;
        }

        /// Rust r"..."/r#"..."#/br##"..."## etc: word letters + #* + ", closes on " + same #s.
        private int? RawStringEnd(int start)
        {
            var j = start;
            if (text[j] == 'b') j += 1;
            if (j >= _n || text[j] != 'r') return null;
            j += 1;
            var hashes = 0;
            while (j + hashes < _n && text[j + hashes] == '#') hashes += 1;
            j += hashes;
            if (j >= _n || text[j] != '"') return null;
            var p = j + 1;
            while (p < _n)
            {
                if (text[p] == '"')
                {
                    var ok = true;
                    for (var m = 0; m < hashes; m++)
                        if (p + 1 + m >= _n || text[p + 1 + m] != '#') { ok = false; break; }
                    if (ok) return p + 1 + hashes;
                }
                p += 1;
            }
            return _n; // unterminated raw string runs to end
        }

        public List<Span> Run()
        {
            while (_i < _n)
            {
                var c = text[_i];
                if (slashComments && c == '/' && At(1) == '/')
                {
                    var e = IndexOf(text, '\n', _i);
                    Add(Kind.Comment, _i, e); _i = e;
                }
                else if (blockComments && c == '/' && At(1) == '*')
                {
                    var e = BlockCommentEnd(_i + 2);
                    Add(Kind.Comment, _i, e); _i = e;
                }
                else if (hashComments && c == '#')
                {
                    var e = IndexOf(text, '\n', _i);
                    Add(Kind.Comment, _i, e); _i = e;
                }
                else if (dashComments && c == '-' && At(1) == '-')
                {
                    var e = IndexOf(text, '\n', _i);
                    Add(Kind.Comment, _i, e); _i = e;
                }
                else if (tripleDouble && c == '"' && At(1) == '"' && At(2) == '"')
                {
                    var e = TripleEnd('"', _i + 3);
                    Add(Kind.String, _i, e); _i = e;
                }
                else if (tripleSingle && c == '\'' && At(1) == '\'' && At(2) == '\'')
                {
                    var e = TripleEnd('\'', _i + 3);
                    Add(Kind.String, _i, e); _i = e;
                }
                else if (c == '"' || c == '\'' || (backtickStrings && c == '`'))
                {
                    var e = c == '"' && _i > 0 && text[_i - 1] == '@' ? VerbatimEnd(_i + 1) : StringEnd(c, _i + 1);
                    Add(Kind.String, _i, e); _i = e;
                }
                else if (rustRaw && (c == 'r' || c == 'b'))
                {
                    var e = RawStringEnd(_i);
                    if (e.HasValue) { Add(Kind.String, _i, e.Value); _i = e.Value; } else _i += 1;
                }
                else if (char.IsDigit(c) || (c == '.' && char.IsDigit(At(1))))
                {
                    var j = _i + 1;
                    while (j < _n && (char.IsLetterOrDigit(text[j]) || text[j] == '.' || text[j] == '_')) j += 1;
                    Add(Kind.Number, _i, j); _i = j;
                }
                else if (char.IsLetter(c) || c == '_' || c == '$')
                {
                    var j = _i + 1;
                    while (j < _n && (char.IsLetterOrDigit(text[j]) || text[j] == '_' || text[j] == '$' || text[j] == '-')) j += 1;
                    var word = text.Substring(_i, j - _i);
                    var lower = word.ToLowerInvariant();
                    if (words.Contains(word) || words.Contains(lower))
                    {
                        Add(Kind.Keyword, _i, j);
                    }
                    else if (char.IsUpper(word[0]))
                    {
                        Add(Kind.Type, _i, j);
                    }
                    else
                    {
                        // function call: identifier immediately followed by (
                        var k = j;
                        while (k < _n && (text[k] == ' ' || text[k] == '\t')) k += 1;
                        if (k < _n && text[k] == '(') Add(Kind.Function, _i, j);
                    }
                    _i = j;
                }
                else if (!char.IsWhiteSpace(c))
                {
                    Add(Kind.Punctuation, _i, _i + 1); _i += 1;
                }
                else _i += 1;
            }
            return _out;
        }
    }

    /// JSON: keys → Attribute, string values → String, numbers + literals → Number.
    private sealed class JsonScanner(string text)
    {
        public List<Span> Run()
        {
            var outSpans = new List<Span>();
            var i = 0;
            var n = text.Length;
            while (i < n)
            {
                var c = text[i];
                if (c == '"')
                {
                    var j = i + 1;
                    while (j < n)
                    {
                        if (text[j] == '\\') { j += 2; continue; }
                        if (text[j] == '"') { j += 1; break; }
                        j += 1;
                    }
                    var k = j;
                    while (k < n && char.IsWhiteSpace(text[k])) k += 1;
                    outSpans.Add(new Span(k < n && text[k] == ':' ? Kind.Attribute : Kind.String, i, Math.Min(j, n)));
                    i = j;
                }
                else if (c is 't' or 'f' or 'n')
                {
                    foreach (var lit in new[] { "true", "false", "null" })
                    {
                        if (Starts(text, i, lit))
                        {
                            outSpans.Add(new Span(Kind.Number, i, i + lit.Length));
                            i += lit.Length;
                            break;
                        }
                    }
                    if (i < n && c == text[i]) i += 1; // not a literal (or trailing same char)
                }
                else if (char.IsDigit(c) || c == '-')
                {
                    var j = i + 1;
                    while (j < n && (char.IsDigit(text[j]) || ".eE+-".Contains(text[j]))) j += 1;
                    outSpans.Add(new Span(Kind.Number, i, j)); i = j;
                }
                else if (!char.IsWhiteSpace(c))
                {
                    outSpans.Add(new Span(Kind.Punctuation, i, i + 1)); i += 1;
                }
                else i += 1;
            }
            return outSpans;
        }
    }

    /// YAML/TOML: `key:` names → Attribute, strings, numbers, # comments, true/false.
    /// TOML additionally has """ / ''' multi-line strings (unterminated runs to EOF).
    private sealed class YamlScanner(string text, bool toml = false)
    {
        public List<Span> Run()
        {
            var outSpans = new List<Span>();
            var lineStart = 0;
            var resume = 0;
            var n = text.Length;
            int TripleEnd(char q, int start)
            {
                var j = start;
                while (j < n)
                {
                    if (text[j] == q)
                    {
                        var k = j;
                        while (k < n && text[k] == q) k += 1;
                        if (k - j >= 3) return k;
                        j = k;
                    }
                    else j += 1;
                }
                return n;
            }
            while (lineStart < n)
            {
                lineStart = Math.Max(lineStart, resume);
                var e = IndexOf(text, '\n', lineStart);
                var i = lineStart;
                var expectKey = true;
                while (i < e)
                {
                    var c = text[i];
                    if (c == '#' && (i == lineStart || char.IsWhiteSpace(text[i - 1])))
                    {
                        outSpans.Add(new Span(Kind.Comment, i, e)); i = e;
                    }
                    else if (toml && (Starts(text, i, "\"\"\"") || Starts(text, i, "'''")))
                    {
                        var sEnd = TripleEnd(c, i + 3);
                        outSpans.Add(new Span(Kind.String, i, sEnd));
                        resume = Math.Max(resume, sEnd);
                        i = Math.Min(sEnd, e); expectKey = false;
                    }
                    else if (c == '"' || c == '\'')
                    {
                        var j = i + 1;
                        while (j < e && text[j] != c) j += 1;
                        var end = Math.Min(j + 1, e);
                        var k = end;
                        while (k < e && char.IsWhiteSpace(text[k])) k += 1;
                        outSpans.Add(new Span(expectKey && k < e && text[k] == ':' ? Kind.Attribute : Kind.String, i, end));
                        i = end; expectKey = false;
                    }
                    else if (char.IsLetterOrDigit(c) || c == '_' || c == '-' || c == '.')
                    {
                        var j = i + 1;
                        while (j < e && (char.IsLetterOrDigit(text[j]) || "_.-".Contains(text[j]))) j += 1;
                        var k = j;
                        while (k < e && char.IsWhiteSpace(text[k])) k += 1;
                        var word = text.Substring(i, j - i);
                        if (expectKey && k < e && text[k] == ':') { outSpans.Add(new Span(Kind.Attribute, i, j)); expectKey = false; }
                        else if (YamlWords.Contains(word.ToLowerInvariant())) outSpans.Add(new Span(Kind.Keyword, i, j));
                        else if (double.TryParse(word, out _)) outSpans.Add(new Span(Kind.Number, i, j));
                        i = j;
                    }
                    else if (c == '=')
                    {
                        expectKey = false; outSpans.Add(new Span(Kind.Punctuation, i, i + 1)); i += 1;
                    }
                    else i += 1;
                }
                lineStart = e + 1;
            }
            return outSpans;
        }
    }

    /// CSS: `prop:` → Attribute, at-rules → Keyword, strings/comments/numbers, braces.
    private sealed class CssScanner(string text)
    {
        public List<Span> Run()
        {
            var outSpans = new List<Span>();
            var i = 0;
            var n = text.Length;
            var inBlock = false;
            while (i < n)
            {
                var c = text[i];
                if (c == '/' && i + 1 < n && text[i + 1] == '*')
                {
                    var j = text.IndexOf("*/", i + 2, StringComparison.Ordinal);
                    j = j < 0 ? n : j + 2;
                    outSpans.Add(new Span(Kind.Comment, i, j)); i = j;
                }
                else if (c == '"' || c == '\'')
                {
                    var j = i + 1;
                    while (j < n && text[j] != c && text[j] != '\n') j += 1;
                    outSpans.Add(new Span(Kind.String, i, Math.Min(j + 1, n))); i = j + 1;
                }
                else if (c == '@')
                {
                    var j = i + 1;
                    while (j < n && (char.IsLetterOrDigit(text[j]) || text[j] == '-')) j += 1;
                    outSpans.Add(new Span(Kind.Keyword, i, j)); i = j;
                }
                else if (c == '{') { inBlock = true; outSpans.Add(new Span(Kind.Punctuation, i, i + 1)); i += 1; }
                else if (c == '}') { inBlock = false; outSpans.Add(new Span(Kind.Punctuation, i, i + 1)); i += 1; }
                else if (char.IsLetter(c) || c == '-' || c == '#' || c == '.')
                {
                    var j = i + 1;
                    while (j < n && (char.IsLetterOrDigit(text[j]) || "-_.#%".Contains(text[j]))) j += 1;
                    var k = j;
                    while (k < n && char.IsWhiteSpace(text[k])) k += 1;
                    var word = text.Substring(i, j - i);
                    if (inBlock && k < n && text[k] == ':') outSpans.Add(new Span(Kind.Attribute, i, j));
                    else if (word.EndsWith("px", StringComparison.Ordinal) || word.EndsWith("em", StringComparison.Ordinal) ||
                             word.EndsWith("rem", StringComparison.Ordinal) || word.EndsWith('%') ||
                             double.TryParse(word, out _)) outSpans.Add(new Span(Kind.Number, i, j));
                    else if (inBlock) outSpans.Add(new Span(Kind.String, i, j));
                    else outSpans.Add(new Span(Kind.Type, i, j));
                    i = j;
                }
                else if (char.IsDigit(c))
                {
                    var j = i + 1;
                    while (j < n && (char.IsLetterOrDigit(text[j]) || text[j] == '.' || text[j] == '%')) j += 1;
                    outSpans.Add(new Span(Kind.Number, i, j)); i = j;
                }
                else if (!char.IsWhiteSpace(c)) { outSpans.Add(new Span(Kind.Punctuation, i, i + 1)); i += 1; }
                else i += 1;
            }
            return outSpans;
        }
    }

    /// HTML/XML/SVG: tags → Type, attr names → Attribute, attr values → String,
    /// comments → Comment; &lt;script&gt;/&lt;style&gt; bodies highlight as JS/CSS.
    private sealed class HtmlScanner(string text)
    {
        public List<Span> Run()
        {
            var outSpans = new List<Span>();
            var i = 0;
            var n = text.Length;
            void Add(Kind kind, int s, int e) { if (e > s) outSpans.Add(new Span(kind, s, e)); }
            while (i < n)
            {
                if (text[i] != '<') { i += 1; continue; }
                if (Starts(text, i, "<!--"))
                {
                    var e = text.IndexOf("-->", i + 4, StringComparison.Ordinal);
                    e = e < 0 ? n : e + 3;
                    Add(Kind.Comment, i, e); i = e;
                }
                else if (Starts(text, i, "<!") || Starts(text, i, "<?"))
                {
                    var e = text.IndexOf('>', i + 2);
                    e = e < 0 ? n : e + 1;
                    Add(Kind.Keyword, i, e); i = e;
                }
                else
                {
                    var j = i + 1;
                    var isClose = j < n && text[j] == '/';
                    if (isClose) j += 1;
                    var nameStart = j;
                    while (j < n && (char.IsLetterOrDigit(text[j]) || "-_:".Contains(text[j]))) j += 1;
                    if (j == nameStart) { i += 1; continue; }
                    var name = text.Substring(nameStart, j - nameStart).ToLowerInvariant();
                    Add(Kind.Type, i, j);
                    // attributes until '>'
                    var gt = j;
                    var closing = false;
                    while (gt < n && !closing)
                    {
                        switch (text[gt])
                        {
                            case '>':
                                closing = true;
                                break;
                            case '<':
                                closing = true; gt -= 1; // stray '<' ends the tag scan
                                break;
                            case '/':
                                gt += 1; // '/' inside tag (self-closing)
                                break;
                            case '"':
                            case '\'':
                            {
                                var q = text[gt];
                                var k = gt + 1;
                                while (k < n && text[k] != q) k += 1;
                                Add(Kind.String, gt, Math.Min(k + 1, n)); gt = k + 1;
                                break;
                            }
                            case '=':
                                Add(Kind.Punctuation, gt, gt + 1); gt += 1;
                                break;
                            default:
                                if (char.IsLetterOrDigit(text[gt]) || "-_:".Contains(text[gt]))
                                {
                                    var k = gt + 1;
                                    while (k < n && (char.IsLetterOrDigit(text[k]) || "-_:".Contains(text[k]))) k += 1;
                                    Add(Kind.Attribute, gt, k); gt = k;
                                }
                                else gt += 1;
                                break;
                        }
                    }
                    if (gt >= 0 && gt < n && text[gt] == '>')
                    {
                        Add(Kind.Punctuation, gt, gt + 1);
                        i = gt + 1;
                    }
                    else
                    {
                        i = gt < 0 ? 0 : Math.Min(gt, n);
                    }
                    if (!isClose && (name == "script" || name == "style"))
                    {
                        var p = text.IndexOf("</" + name, i, StringComparison.OrdinalIgnoreCase);
                        var bodyEnd = p < 0 ? n : p;
                        if (bodyEnd > i)
                        {
                            var inner = Spans(text.Substring(i, bodyEnd - i), name == "script" ? "js" : "css");
                            foreach (var s in inner) outSpans.Add(new Span(s.Kind, s.Start + i, s.End + i));
                        }
                        i = bodyEnd;
                    }
                }
            }
            return outSpans;
        }
    }

    /// Markdown: headings → Type, fenced code → String, inline code → String, emphasis → Attribute.
    private sealed class MarkdownScanner(string text)
    {
        public List<Span> Run()
        {
            var outSpans = new List<Span>();
            var i = 0;
            var n = text.Length;
            while (i < n)
            {
                var lineStart = i == 0 || text[i - 1] == '\n';
                if (lineStart && Starts(text, i, "```"))
                {
                    var e = text.IndexOf("```", i + 3, StringComparison.Ordinal);
                    e = e < 0 ? n : IndexOf(text, '\n', e + 3);
                    outSpans.Add(new Span(Kind.String, i, e)); i = e;
                }
                else if (lineStart && text[i] == '#')
                {
                    var e = IndexOf(text, '\n', i);
                    outSpans.Add(new Span(Kind.Type, i, e)); i = e;
                }
                else if (text[i] == '`')
                {
                    var e = text.IndexOf('`', i + 1);
                    e = e < 0 ? n : e + 1;
                    outSpans.Add(new Span(Kind.String, i, e)); i = e;
                }
                else if (Starts(text, i, "**"))
                {
                    var e = text.IndexOf("**", i + 2, StringComparison.Ordinal);
                    e = e < 0 ? n : e + 2;
                    outSpans.Add(new Span(Kind.Attribute, i, e)); i = e;
                }
                else i += 1;
            }
            return outSpans;
        }
    }
}
