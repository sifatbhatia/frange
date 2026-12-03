import Foundation

/// Dependency-free syntax highlighting: a single-pass tokenizer producing
/// (kind, range) spans. Ranges are UTF-16 offsets into the source text so they
/// map directly onto `NSRange`/`AttributedString`. Fast enough for
/// multi-thousand-line blocks — no regex backtracking, one linear scan per
/// language. Unknown languages return empty (plain). HTML/XML/SVG recurse:
/// <script> bodies highlight as JS, <style> as CSS.
public enum Highlight {
    public enum Kind: Sendable, Equatable { case keyword, string, number, comment, type, attribute, function, punctuation }

    public struct Span: Sendable, Equatable {
        public let kind: Kind
        public let start: Int
        public let end: Int

        public init(kind: Kind, start: Int, end: Int) {
            self.kind = kind
            self.start = start
            self.end = end
        }
    }

    public static func spans(_ text: String, language: String) -> [Span] {
        let lang = language.trimmingCharacters(in: .whitespaces).lowercased()
        let t = Array(text.utf16)
        switch true {
        case clike.contains(lang):
            return WordScanner(t, clikeWords, slashComments: true, hashComments: lang == "php",
                               tripleDouble: true, rustRaw: lang == "rust").run()
        case py.contains(lang):
            return WordScanner(t, pyWords, hashComments: true, tripleDouble: true, tripleSingle: true).run()
        case shell.contains(lang):
            return WordScanner(t, shellWords, hashComments: true).run()
        case lang == "json":
            return JsonScanner(t).run()
        case yaml.contains(lang):
            return YamlScanner(t, toml: lang == "toml").run()
        case css.contains(lang):
            return CssScanner(t).run()
        case lang == "sql":
            return WordScanner(t, sqlWords, slashComments: false, dashComments: true, blockComments: true).run()
        case html.contains(lang):
            return HtmlScanner(t).run()
        case md.contains(lang):
            return MarkdownScanner(t).run()
        default:
            return []
        }
    }

    private static let clike: Set<String> = [
        "kotlin", "java", "swift", "js", "jsx", "ts", "tsx", "javascript", "typescript",
        "c", "cpp", "c++", "cs", "csharp", "go", "rust", "dart", "php",
    ]
    private static let py: Set<String> = ["python", "py", "python3"]
    private static let shell: Set<String> = ["bash", "sh", "zsh", "shell", "powershell", "ps1"]
    private static let yaml: Set<String> = ["yaml", "yml", "toml"]
    private static let css: Set<String> = ["css", "scss", "less"]
    private static let html: Set<String> = ["html", "htm", "xml", "svg"]
    private static let md: Set<String> = ["md", "markdown"]

    private static let clikeWords: Set<String> = [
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
    ]
    private static let pyWords: Set<String> = [
        "and", "as", "assert", "async", "await", "break", "class", "continue", "def",
        "del", "elif", "else", "except", "finally", "for", "from", "global", "if",
        "import", "in", "is", "lambda", "nonlocal", "not", "or", "pass", "raise",
        "return", "try", "while", "with", "yield",
        "True", "False", "None", "self", "cls",
    ]
    private static let shellWords: Set<String> = [
        "if", "then", "else", "elif", "fi", "for", "while", "until", "do", "done",
        "case", "esac", "in", "function", "select", "local", "export", "readonly",
        "return", "shift", "source", "set", "unset", "true", "false", "param", "foreach",
        "try", "catch", "finally", "throw", "switch", "break", "continue",
    ]
    private static let sqlWords: Set<String> = [
        "select", "insert", "update", "delete", "from", "where", "join", "left", "right",
        "inner", "outer", "on", "group", "by", "order", "having", "limit", "offset",
        "union", "all", "distinct", "as", "and", "or", "not", "null", "in", "is", "like",
        "between", "exists", "case", "when", "then", "else", "end", "create", "table",
        "alter", "drop", "index", "view", "into", "values", "set", "primary", "key",
        "foreign", "references", "default", "constraint", "unique", "check", "asc",
        "desc", "count", "sum", "avg", "min", "max", "true", "false", "begin", "commit",
        "rollback", "transaction", "with", "recursive",
    ]
    fileprivate static let yamlWords: Set<String> = ["true", "false", "yes", "no", "null", "on", "off"]
}

// MARK: - UTF-16 helpers (scanners work on [UInt16] for direct index math)

private func u(_ c: Character) -> UInt16 { c.utf16.first! }
private func us(_ s: String) -> [UInt16] { Array(s.utf16) }

private func starts(_ t: [UInt16], _ i: Int, _ pat: [UInt16]) -> Bool {
    i + pat.count <= t.count && t[i ..< i + pat.count].elementsEqual(pat)
}

private func lowerUnit(_ u: UInt16) -> UInt16 { u >= 65 && u <= 90 ? u + 32 : u }

/// Index of a pattern in the UTF-16 array at or after `from`; nil when absent.
private func indexOf(_ t: [UInt16], _ pat: [UInt16], from: Int, ignoreCase: Bool = false) -> Int? {
    var i = from
    while i + pat.count <= t.count {
        var ok = true
        for k in 0 ..< pat.count where (ignoreCase ? lowerUnit(t[i + k]) : t[i + k]) != pat[k] {
            ok = false
            break
        }
        if ok { return i }
        i += 1
    }
    return nil
}

/// Index of a single unit at or after `from`; `t.count` when absent.
private func indexOf(_ t: [UInt16], _ unit: UInt16, from: Int) -> Int {
    var i = from
    while i < t.count {
        if t[i] == unit { return i }
        i += 1
    }
    return t.count
}

private func scalar(_ u: UInt16) -> Character? {
    Unicode.Scalar(UInt32(u)).map(Character.init)
}

private func isLetter(_ u: UInt16) -> Bool {
    if u < 0x80 { return (u >= 65 && u <= 90) || (u >= 97 && u <= 122) }
    return scalar(u)?.isLetter ?? false
}

private func isDigit(_ u: UInt16) -> Bool { u >= 48 && u <= 57 }

private func isLetterOrDigit(_ u: UInt16) -> Bool {
    if u < 0x80 { return isLetter(u) || isDigit(u) }
    guard let c = scalar(u) else { return false }
    return c.isLetter || c.isNumber
}

private func isWhitespaceUnit(_ u: UInt16) -> Bool {
    u == 32 || u == 9 || u == 10 || u == 13 || u == 11 || u == 12
}

private func isUpperCase(_ u: UInt16) -> Bool {
    if u < 0x80 { return u >= 65 && u <= 90 }
    return scalar(u)?.isUppercase ?? false
}

private func substring(_ t: [UInt16], _ i: Int, _ j: Int) -> String {
    String(decoding: t[i ..< j], as: UTF16.self)
}

// MARK: - Scanners

/// Generic scanner for word-based languages: comments, strings, numbers, identifiers, punctuation.
private final class WordScanner {
    let t: [UInt16]
    let words: Set<String>
    let slashComments: Bool
    let hashComments: Bool
    let dashComments: Bool
    let blockComments: Bool
    let backtickStrings: Bool
    let tripleDouble: Bool
    let tripleSingle: Bool
    let rustRaw: Bool
    var out: [Highlight.Span] = []
    var i = 0
    var n: Int { t.count }

    init(_ t: [UInt16], _ words: Set<String>, slashComments: Bool = false, hashComments: Bool = false,
         dashComments: Bool = false, blockComments: Bool = true, backtickStrings: Bool = true,
         tripleDouble: Bool = false, tripleSingle: Bool = false, rustRaw: Bool = false) {
        self.t = t
        self.words = words
        self.slashComments = slashComments
        self.hashComments = hashComments
        self.dashComments = dashComments
        self.blockComments = blockComments
        self.backtickStrings = backtickStrings
        self.tripleDouble = tripleDouble
        self.tripleSingle = tripleSingle
        self.rustRaw = rustRaw
    }

    func at(_ k: Int) -> UInt16 { i + k < n ? t[i + k] : 0 }
    func add(_ kind: Highlight.Kind, _ s: Int, _ e: Int) {
        if e > s { out.append(Highlight.Span(kind: kind, start: s, end: e)) }
    }

    func blockCommentEnd(_ start: Int) -> Int {
        // /* ... */ with nesting (harmless for languages without nesting)
        var depth = 1
        var j = start
        while j < n {
            if starts(t, j, us("/*")) { depth += 1; j += 2 }
            else if starts(t, j, us("*/")) { depth -= 1; j += 2; if depth == 0 { return j } }
            else { j += 1 }
        }
        return n
    }

    func stringEnd(_ quote: UInt16, _ start: Int) -> Int {
        var j = start
        while j < n {
            let c = t[j]
            if c == u("\\") { j += 2; continue }
            if c == quote { return j + 1 }
            if quote != u("`") && c == u("\n") { return j } // unterminated: stop at line end
            j += 1
        }
        return n
    }

    /// """ / ''' multi-line literal: ends at a run of 3+ of the quote char, else EOF.
    func tripleEnd(_ quote: UInt16, _ start: Int) -> Int {
        var j = start
        while j < n {
            if t[j] == quote {
                var k = j
                while k < n && t[k] == quote { k += 1 }
                if k - j >= 3 { return k } // extra quotes belong to the literal
                j = k
            } else { j += 1 }
        }
        return n
    }

    /// C# @"..." verbatim: "" is an escaped quote.
    func verbatimEnd(_ start: Int) -> Int {
        var j = start
        while j < n {
            if t[j] == u("\"") {
                if j + 1 < n && t[j + 1] == u("\"") { j += 2; continue }
                return j + 1
            }
            j += 1
        }
        return n
    }

    /// Rust r"..."/r#"..."/br##"..."## etc: word letters + #* + ", closes on " + same #s.
    func rawStringEnd(_ start: Int) -> Int? {
        var j = start
        if t[j] == u("b") { j += 1 }
        if j >= n || t[j] != u("r") { return nil }
        j += 1
        var hashes = 0
        while j + hashes < n && t[j + hashes] == u("#") { hashes += 1 }
        j += hashes
        if j >= n || t[j] != u("\"") { return nil }
        var p = j + 1
        while p < n {
            if t[p] == u("\"") {
                var ok = true
                for m in 0 ..< hashes where p + 1 + m >= n || t[p + 1 + m] != u("#") { ok = false; break }
                if ok { return p + 1 + hashes }
            }
            p += 1
        }
        return n // unterminated raw string runs to end
    }

    func run() -> [Highlight.Span] {
        while i < n {
            let c = t[i]
            switch true {
            case slashComments && c == u("/") && at(1) == u("/"):
                let e = indexOf(t, u("\n"), from: i)
                add(.comment, i, e); i = e
            case blockComments && c == u("/") && at(1) == u("*"):
                let e = blockCommentEnd(i + 2)
                add(.comment, i, e); i = e
            case hashComments && c == u("#"):
                let e = indexOf(t, u("\n"), from: i)
                add(.comment, i, e); i = e
            case dashComments && c == u("-") && at(1) == u("-"):
                let e = indexOf(t, u("\n"), from: i)
                add(.comment, i, e); i = e
            case tripleDouble && c == u("\"") && at(1) == u("\"") && at(2) == u("\""):
                let e = tripleEnd(u("\""), i + 3)
                add(.string, i, e); i = e
            case tripleSingle && c == u("'") && at(1) == u("'") && at(2) == u("'"):
                let e = tripleEnd(u("'"), i + 3)
                add(.string, i, e); i = e
            case c == u("\"") || c == u("'") || (backtickStrings && c == u("`")):
                let e = (c == u("\"") && i > 0 && t[i - 1] == u("@")) ? verbatimEnd(i + 1) : stringEnd(c, i + 1)
                add(.string, i, e); i = e
            case rustRaw && (c == u("r") || c == u("b")):
                if let e = rawStringEnd(i) { add(.string, i, e); i = e } else { i += 1 }
            case isDigit(c) || (c == u(".") && isDigit(at(1))):
                var j = i + 1
                while j < n && (isLetterOrDigit(t[j]) || t[j] == u(".") || t[j] == u("_")) { j += 1 }
                add(.number, i, j); i = j
            case isLetter(c) || c == u("_") || c == u("$"):
                var j = i + 1
                while j < n && (isLetterOrDigit(t[j]) || t[j] == u("_") || t[j] == u("$") || t[j] == u("-")) { j += 1 }
                let word = substring(t, i, j)
                let lower = word.lowercased()
                switch true {
                case words.contains(word) || words.contains(lower):
                    add(.keyword, i, j)
                case isUpperCase(t[i]):
                    add(.type, i, j)
                default:
                    // function call: identifier immediately followed by (
                    var k = j
                    while k < n && (t[k] == u(" ") || t[k] == u("\t")) { k += 1 }
                    if k < n && t[k] == u("(") { add(.function, i, j) }
                }
                i = j
            case !isWhitespaceUnit(c):
                add(.punctuation, i, i + 1); i += 1
            default:
                i += 1
            }
        }
        return out
    }
}

/// JSON: keys → Attribute, string values → String, numbers + literals → Number.
private final class JsonScanner {
    let t: [UInt16]
    var n: Int { t.count }

    init(_ t: [UInt16]) { self.t = t }

    func run() -> [Highlight.Span] {
        var out: [Highlight.Span] = []
        var i = 0
        while i < n {
            let c = t[i]
            if c == u("\"") {
                var j = i + 1
                while j < n {
                    if t[j] == u("\\") { j += 2; continue }
                    if t[j] == u("\"") { j += 1; break }
                    j += 1
                }
                var k = j
                while k < n && isWhitespaceUnit(t[k]) { k += 1 }
                out.append(Highlight.Span(kind: k < n && t[k] == u(":") ? .attribute : .string, start: i, end: min(j, n)))
                i = j
            } else if c == u("t") || c == u("f") || c == u("n") {
                var matched = false
                for lit in [us("true"), us("false"), us("null")] where !matched {
                    if starts(t, i, lit) {
                        out.append(Highlight.Span(kind: .number, start: i, end: i + lit.count))
                        i += lit.count
                        matched = true
                    }
                }
                if !matched { i += 1 }
            } else if isDigit(c) || c == u("-") {
                var j = i + 1
                while j < n && (isDigit(t[j]) || t[j] == u(".") || t[j] == u("e") || t[j] == u("E") || t[j] == u("+") || t[j] == u("-")) { j += 1 }
                out.append(Highlight.Span(kind: .number, start: i, end: j))
                i = j
            } else if !isWhitespaceUnit(c) {
                out.append(Highlight.Span(kind: .punctuation, start: i, end: i + 1))
                i += 1
            } else {
                i += 1
            }
        }
        return out
    }
}

/// YAML/TOML: `key:` names → Attribute, strings, numbers, # comments, true/false.
/// TOML additionally has """ / ''' multi-line strings (unterminated runs to EOF).
private final class YamlScanner {
    let t: [UInt16]
    let toml: Bool
    var n: Int { t.count }

    init(_ t: [UInt16], toml: Bool = false) {
        self.t = t
        self.toml = toml
    }

    func run() -> [Highlight.Span] {
        var out: [Highlight.Span] = []
        var lineStart = 0
        var resume = 0

        func tripleEnd(_ q: UInt16, _ start: Int) -> Int {
            var j = start
            while j < n {
                if t[j] == q {
                    var k = j
                    while k < n && t[k] == q { k += 1 }
                    if k - j >= 3 { return k }
                    j = k
                } else { j += 1 }
            }
            return n
        }

        while lineStart < n {
            lineStart = max(lineStart, resume)
            let e = indexOf(t, u("\n"), from: lineStart)
            var i = lineStart
            var expectKey = true
            while i < e {
                let c = t[i]
                switch true {
                case c == u("#") && (i == lineStart || isWhitespaceUnit(t[i - 1])):
                    out.append(Highlight.Span(kind: .comment, start: i, end: e)); i = e
                case toml && (starts(t, i, us("\"\"\"")) || starts(t, i, us("'''"))):
                    let sEnd = tripleEnd(c, i + 3)
                    out.append(Highlight.Span(kind: .string, start: i, end: sEnd))
                    resume = max(resume, sEnd)
                    i = min(sEnd, e); expectKey = false
                case c == u("\"") || c == u("'"):
                    var j = i + 1
                    while j < e && t[j] != c { j += 1 }
                    let end = min(j + 1, e)
                    var k = end
                    while k < e && isWhitespaceUnit(t[k]) { k += 1 }
                    out.append(Highlight.Span(kind: expectKey && k < e && t[k] == u(":") ? .attribute : .string, start: i, end: end))
                    i = end; expectKey = false
                case isLetterOrDigit(c) || c == u("_") || c == u("-") || c == u("."):
                    var j = i + 1
                    while j < e && (isLetterOrDigit(t[j]) || t[j] == u("_") || t[j] == u(".") || t[j] == u("-")) { j += 1 }
                    var k = j
                    while k < e && isWhitespaceUnit(t[k]) { k += 1 }
                    let word = substring(t, i, j)
                    switch true {
                    case expectKey && k < e && t[k] == u(":"):
                        out.append(Highlight.Span(kind: .attribute, start: i, end: j)); expectKey = false
                    case Highlight.yamlWords.contains(word.lowercased()):
                        out.append(Highlight.Span(kind: .keyword, start: i, end: j))
                    case Double(word) != nil:
                        out.append(Highlight.Span(kind: .number, start: i, end: j))
                    default:
                        break
                    }
                    i = j
                case c == u("="):
                    expectKey = false
                    out.append(Highlight.Span(kind: .punctuation, start: i, end: i + 1)); i += 1
                default:
                    i += 1
                }
            }
            lineStart = e + 1
        }
        return out
    }
}

/// CSS: `prop:` → Attribute, at-rules → Keyword, strings/comments/numbers, braces.
private final class CssScanner {
    let t: [UInt16]
    var n: Int { t.count }

    init(_ t: [UInt16]) { self.t = t }

    func run() -> [Highlight.Span] {
        var out: [Highlight.Span] = []
        var i = 0
        var inBlock = false
        while i < n {
            let c = t[i]
            switch true {
            case c == u("/") && i + 1 < n && t[i + 1] == u("*"):
                var j = indexOf(t, us("*/"), from: i + 2) ?? n
                j += 2
                if j > n { j = n }
                out.append(Highlight.Span(kind: .comment, start: i, end: j)); i = j
            case c == u("\"") || c == u("'"):
                var j = i + 1
                while j < n && t[j] != c && t[j] != u("\n") { j += 1 }
                out.append(Highlight.Span(kind: .string, start: i, end: min(j + 1, n))); i = j + 1
            case c == u("@"):
                var j = i + 1
                while j < n && (isLetterOrDigit(t[j]) || t[j] == u("-")) { j += 1 }
                out.append(Highlight.Span(kind: .keyword, start: i, end: j)); i = j
            case c == u("{"):
                inBlock = true
                out.append(Highlight.Span(kind: .punctuation, start: i, end: i + 1)); i += 1
            case c == u("}"):
                inBlock = false
                out.append(Highlight.Span(kind: .punctuation, start: i, end: i + 1)); i += 1
            case isLetter(c) || c == u("-") || c == u("#") || c == u("."):
                var j = i + 1
                while j < n && (isLetterOrDigit(t[j]) || t[j] == u("-") || t[j] == u("_") || t[j] == u(".") || t[j] == u("#") || t[j] == u("%")) { j += 1 }
                var k = j
                while k < n && isWhitespaceUnit(t[k]) { k += 1 }
                let word = substring(t, i, j)
                switch true {
                case inBlock && k < n && t[k] == u(":"):
                    out.append(Highlight.Span(kind: .attribute, start: i, end: j))
                case word.hasSuffix("px") || word.hasSuffix("em") || word.hasSuffix("rem") ||
                        word.hasSuffix("%") || Double(word) != nil:
                    out.append(Highlight.Span(kind: .number, start: i, end: j))
                case inBlock:
                    out.append(Highlight.Span(kind: .string, start: i, end: j))
                default:
                    out.append(Highlight.Span(kind: .type, start: i, end: j))
                }
                i = j
            case isDigit(c):
                var j = i + 1
                while j < n && (isLetterOrDigit(t[j]) || t[j] == u(".") || t[j] == u("%")) { j += 1 }
                out.append(Highlight.Span(kind: .number, start: i, end: j)); i = j
            case !isWhitespaceUnit(c):
                out.append(Highlight.Span(kind: .punctuation, start: i, end: i + 1)); i += 1
            default:
                i += 1
            }
        }
        return out
    }
}

/// HTML/XML/SVG: tags → Type, attr names → Attribute, attr values → String,
/// comments → Comment; <script>/<style> bodies highlight as JS/CSS.
private final class HtmlScanner {
    let t: [UInt16]
    var n: Int { t.count }

    init(_ t: [UInt16]) { self.t = t }

    func run() -> [Highlight.Span] {
        var out: [Highlight.Span] = []
        var i = 0
        func add(_ kind: Highlight.Kind, _ s: Int, _ e: Int) {
            if e > s { out.append(Highlight.Span(kind: kind, start: s, end: e)) }
        }
        while i < n {
            if t[i] != u("<") { i += 1; continue }
            switch true {
            case starts(t, i, us("<!--")):
                let e = (indexOf(t, us("-->"), from: i + 4) ?? n) + 3
                add(.comment, i, min(e, n)); i = min(e, n)
            case starts(t, i, us("<!")) || starts(t, i, us("<?")):
                var e = indexOf(t, u(">"), from: i + 2)
                if e < n { e += 1 }
                add(.keyword, i, e); i = e
            default:
                var j = i + 1
                let isClose = j < n && t[j] == u("/")
                if isClose { j += 1 }
                let nameStart = j
                while j < n && (isLetterOrDigit(t[j]) || t[j] == u("-") || t[j] == u("_") || t[j] == u(":")) { j += 1 }
                if j == nameStart { i += 1; continue }
                let name = substring(t, nameStart, j).lowercased()
                add(.type, i, j)
                // attributes until '>'
                var gt = j
                var closing = false
                while gt < n && !closing {
                    switch t[gt] {
                    case u(">"):
                        closing = true
                    case u("<"):
                        closing = true; gt -= 1 // stray '<' ends the tag scan
                    case u("/"):
                        gt += 1 // '/' inside tag (self-closing)
                    case u("\""), u("'"):
                        let q = t[gt]
                        var k = gt + 1
                        while k < n && t[k] != q { k += 1 }
                        add(.string, gt, min(k + 1, n)); gt = k + 1
                    case u("="):
                        add(.punctuation, gt, gt + 1); gt += 1
                    default:
                        if isLetterOrDigit(t[gt]) || t[gt] == u("-") || t[gt] == u("_") || t[gt] == u(":") {
                            var k = gt + 1
                            while k < n && (isLetterOrDigit(t[k]) || t[k] == u("-") || t[k] == u("_") || t[k] == u(":")) { k += 1 }
                            add(.attribute, gt, k); gt = k
                        } else {
                            gt += 1
                        }
                    }
                }
                if gt >= 0 && gt < n && t[gt] == u(">") {
                    add(.punctuation, gt, gt + 1)
                    i = gt + 1
                } else {
                    i = gt < 0 ? 0 : min(gt, n)
                }
                if !isClose && (name == "script" || name == "style") {
                    let bodyEnd = indexOf(t, us("</" + name), from: i, ignoreCase: true) ?? n
                    if bodyEnd > i {
                        let inner = Highlight.spans(String(decoding: t[i ..< bodyEnd], as: UTF16.self),
                                                    language: name == "script" ? "js" : "css")
                        for s in inner {
                            out.append(Highlight.Span(kind: s.kind, start: s.start + i, end: s.end + i))
                        }
                    }
                    i = bodyEnd
                }
            }
        }
        return out
    }
}

/// Markdown: headings → Type, fenced code → String, inline code → String, emphasis → Attribute.
private final class MarkdownScanner {
    let t: [UInt16]
    var n: Int { t.count }

    init(_ t: [UInt16]) { self.t = t }

    func run() -> [Highlight.Span] {
        var out: [Highlight.Span] = []
        var i = 0
        while i < n {
            let lineStart = i == 0 || t[i - 1] == u("\n")
            switch true {
            case lineStart && starts(t, i, us("```")):
                var e = indexOf(t, us("```"), from: i + 3) ?? n
                if e < n { e = indexOf(t, u("\n"), from: e + 3) }
                out.append(Highlight.Span(kind: .string, start: i, end: e)); i = e
            case lineStart && t[i] == u("#"):
                let e = indexOf(t, u("\n"), from: i)
                out.append(Highlight.Span(kind: .type, start: i, end: e)); i = e
            case t[i] == u("`"):
                var e = indexOf(t, u("`"), from: i + 1)
                if e < n { e += 1 }
                out.append(Highlight.Span(kind: .string, start: i, end: e)); i = e
            case starts(t, i, us("**")):
                var e = indexOf(t, us("**"), from: i + 2) ?? n
                if e < n { e += 2 }
                out.append(Highlight.Span(kind: .attribute, start: i, end: e)); i = e
            default:
                i += 1
            }
        }
        return out
    }
}
