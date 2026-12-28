import Foundation

/// Shared smart-link parser for Apple platforms (mirrors Windows/Lynx/Web fixtures).
public enum SmartLinkSegment: Equatable, Sendable {
    case text(String)
    case url(text: String, url: URL)
    case file(text: String, path: String, line: Int?, endLine: Int?, column: Int?)
}

public enum SmartLinks {
    private static let knownExts: Set<String> = [
        "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "cs", "xaml", "csproj", "sln",
        "swift", "rs", "go", "java", "kt", "c", "cpp", "cc", "h", "hpp",
        "json", "yaml", "yml", "toml", "xml", "html", "htm", "css", "scss",
        "md", "txt", "csv", "log", "sh", "bash", "ps1", "bat", "cmd", "sql",
        "png", "jpg", "jpeg", "webp", "gif", "bmp", "heic", "heif", "avif", "svg",
        "mp4", "mov", "mkv", "webm", "avi", "m4v", "pdf", "docx", "xlsx", "pptx",
    ]

    private static let tokenPattern =
        #"(https://[^\s<>()\[\]"'`]+)"# +
        #"|(file://[^\s<>()\[\]"'`]+)"# +
        #"|"([^"\r\n<>|?*]+?\.[A-Za-z0-9]{1,8}(?:#[Ll]\d+(?:-[Ll]?\d+)?|:\d+(?::\d+)?)?)"((?:#[Ll]\d+(?:-[Ll]?\d+)?|:\d+(?::\d+)?))?"# +
        #"|([A-Za-z]:[\\/][^\s<>()\[\]"'`,;]+?\.[A-Za-z0-9]{1,8}(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?)?)"# +
        #"|((?:/[A-Za-z0-9._-]+)+\.[A-Za-z0-9]{1,8}(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?)?)"# +
        #"|((?:[A-Za-z0-9._-]+/)+[A-Za-z0-9._-]+\.[A-Za-z0-9]{1,8}(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?)?)"# +
        #"|([A-Za-z0-9._-]+\.[A-Za-z0-9]{1,8}(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?))"#

    private static func stripTrailing(_ raw: String) -> (String, String) {
        var core = raw
        var trail = ""
        let punct: Set<Character> = [".", ",", ";", ":", "!", "?", ")"]
        while let last = core.last, punct.contains(last) {
            if last == ")" {
                let opens = core.filter { $0 == "(" }.count
                let closes = core.filter { $0 == ")" }.count
                if opens >= closes { break }
            }
            trail = String(last) + trail
            core.removeLast()
        }
        return (core, trail)
    }

    private static func parseLineSpec(_ raw: String) -> (String, Int?, Int?, Int?) {
        if let hashRegex = try? NSRegularExpression(pattern: #"^(.*?)#L(\d+)(?:-L?(\d+))?$"#, options: [.caseInsensitive]) {
            let ns = raw as NSString
            if let m = hashRegex.firstMatch(in: raw, range: NSRange(location: 0, length: ns.length)) {
                let p = ns.substring(with: m.range(at: 1))
                let l1 = Int(ns.substring(with: m.range(at: 2)))
                let l2 = m.range(at: 3).location != NSNotFound ? Int(ns.substring(with: m.range(at: 3))) : nil
                return (p, l1, l2, nil)
            }
        }
        if let colonRegex = try? NSRegularExpression(pattern: #"^(.*?):(\d+)(?::(\d+))?$"#) {
            let ns = raw as NSString
            if let m = colonRegex.firstMatch(in: raw, range: NSRange(location: 0, length: ns.length)) {
                let p = ns.substring(with: m.range(at: 1))
                let l1 = Int(ns.substring(with: m.range(at: 2)))
                let col = m.range(at: 3).location != NSNotFound ? Int(ns.substring(with: m.range(at: 3))) : nil
                return (p, l1, nil, col)
            }
        }
        return (raw, nil, nil, nil)
    }

    private static func hasKnownExt(_ path: String) -> Bool {
        let base = path.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? ""
        guard let dot = base.lastIndex(of: "."), dot > base.startIndex else { return false }
        let ext = String(base[base.index(after: dot)...]).lowercased()
        return knownExts.contains(ext)
    }

    public static func parse(_ input: String) -> [SmartLinkSegment] {
        guard !input.isEmpty, let regex = try? NSRegularExpression(pattern: tokenPattern) else {
            return input.isEmpty ? [] : [.text(input)]
        }
        let ns = input as NSString
        var out: [SmartLinkSegment] = []
        var last = 0

        func pushText(_ s: String) {
            guard !s.isEmpty else { return }
            if case .text(let prev) = out.last {
                out[out.count - 1] = .text(prev + s)
            } else {
                out.append(.text(s))
            }
        }

        for m in regex.matches(in: input, range: NSRange(location: 0, length: ns.length)) {
            let full = ns.substring(with: m.range)
            if m.range.location > 0, !full.hasPrefix("\"") {
                let prevCh = ns.substring(with: NSRange(location: m.range.location - 1, length: 1))
                if prevCh.rangeOfCharacter(from: CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "_@/-"))) != nil {
                    continue
                }
            }
            if m.range.location > last {
                pushText(ns.substring(with: NSRange(location: last, length: m.range.location - last)))
            }
            if m.range(at: 1).location != NSNotFound {
                let (core, trail) = stripTrailing(ns.substring(with: m.range(at: 1)))
                if let url = URL(string: core) { out.append(.url(text: core, url: url)) }
                else { pushText(core) }
                pushText(trail)
            } else if m.range(at: 2).location != NSNotFound {
                let (core, trail) = stripTrailing(ns.substring(with: m.range(at: 2)))
                let (p, l1, l2, col) = parseLineSpec(core)
                out.append(.file(text: core, path: p, line: l1, endLine: l2, column: col))
                pushText(trail)
            } else {
                let quoted = m.range(at: 3).location != NSNotFound
                let groupIdx = [3, 5, 6, 7, 8].first { m.range(at: $0).location != NSNotFound } ?? 0
                let inner = ns.substring(with: m.range(at: groupIdx))
                let (core, trail) = quoted ? (inner, "") : stripTrailing(inner)
                let outside = quoted && m.range(at: 4).location != NSNotFound ? ns.substring(with: m.range(at: 4)) : nil
                let parsed = parseLineSpec(core)
                let (p, l1, l2, col) = outside.map { parseLineSpec(parsed.0 + $0) } ?? parsed
                if !p.hasPrefix("\\\\"), !p.hasPrefix("//"), hasKnownExt(p) {
                    if quoted && outside == nil { pushText("\"") }
                    out.append(.file(text: outside == nil ? core : full, path: p, line: l1, endLine: l2, column: col))
                    if quoted && outside == nil { pushText("\"") }
                    pushText(trail)
                } else {
                    pushText(full)
                }
            }
            last = m.range.location + m.range.length
        }
        if last < ns.length {
            pushText(ns.substring(from: last))
        }
        return out
    }
}
