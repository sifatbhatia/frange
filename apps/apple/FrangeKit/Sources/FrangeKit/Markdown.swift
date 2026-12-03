import Foundation

public enum MarkdownBlock: Equatable, Sendable {
    case paragraph(String)
    case heading(level: Int, text: String)
    /// `closed` is false while the message ends inside an open fence (streaming).
    case code(language: String, text: String, closed: Bool = true)
    case quote(String)
    case unorderedList([String])
    case orderedList(start: Int, items: [String])
    case table(header: [String], rows: [[String]])
    /// A paragraph that is exactly one `![n](frange-media:…)` / `[n](…)` tag.
    case media(name: String, ref: MediaRef, embed: Bool)
    case rule
}

public enum Markdown {
    private static let fence = Pattern(#"^\s*(```+|~~~+)\s*([\w+#.-]*)\s*$"#)
    private static let heading = Pattern(#"^(#{1,6})\s+(.*?)\s*#*\s*$"#)
    private static let rule = Pattern(#"^\s*([-*_])(\s*\1){2,}\s*$"#)
    private static let tableSeparator = Pattern(#"^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$"#)
    private static let quote = Pattern(#"^\s*>\s?(.*)$"#)
    private static let unordered = Pattern(#"^\s*[-*+]\s+(.*)$"#)
    private static let ordered = Pattern(#"^\s*(\d+)[.)]\s+(.*)$"#)
    private static let continuation = Pattern(#"^\s{2,}\S"#)

    public static func parse(_ source: String) -> [MarkdownBlock] {
        let lines = source.replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n").components(separatedBy: "\n")
        var blocks: [MarkdownBlock] = []
        var i = 0

        func hasTable(at index: Int) -> Bool {
            index + 1 < lines.count && lines[index].contains("|") && tableSeparator.match(lines[index + 1]) != nil
        }

        func startsBlock(at index: Int) -> Bool {
            let line = lines[index]
            return hasTable(at: index) || [fence, heading, rule, quote, unordered, ordered].contains { $0.match(line) != nil }
        }

        while i < lines.count {
            let line = lines[i]
            if trimmed(line).isEmpty { i += 1; continue }

            if let match = fence.match(line) {
                let marker = match[1]
                let language = match[2]
                i += 1
                let start = i
                while i < lines.count {
                    let candidate = trimmed(lines[i])
                    if candidate.count >= marker.count, candidate.allSatisfy({ $0 == marker.first }) { break }
                    i += 1
                }
                blocks.append(.code(language: language, text: lines[start..<i].joined(separator: "\n"), closed: i < lines.count))
                if i < lines.count { i += 1 }
            } else if let match = heading.match(line) {
                blocks.append(.heading(level: match[1].count, text: match[2]))
                i += 1
            } else if rule.match(line) != nil {
                blocks.append(.rule)
                i += 1
            } else if hasTable(at: i) {
                i += 2
                var rows: [[String]] = []
                while i < lines.count && lines[i].contains("|") {
                    rows.append(splitRow(lines[i]))
                    i += 1
                }
                blocks.append(.table(header: splitRow(line), rows: rows))
            } else if quote.match(line) != nil {
                var text: [String] = []
                while i < lines.count, let match = quote.match(lines[i]) {
                    text.append(match[1])
                    i += 1
                }
                blocks.append(.quote(text.joined(separator: "\n")))
            } else if unordered.match(line) != nil || ordered.match(line) != nil {
                let number = ordered.match(line).map { Int($0[1]) ?? 1 }
                let pattern = number == nil ? unordered : ordered
                var items: [String] = []
                while i < lines.count, !trimmed(lines[i]).isEmpty, rule.match(lines[i]) == nil {
                    if let match = pattern.match(lines[i]) {
                        items.append(match[number == nil ? 1 : 2])
                    } else if !items.isEmpty, !startsBlock(at: i), continuation.match(lines[i]) != nil {
                        items[items.count - 1] += "\n" + trimmed(lines[i])
                    } else {
                        break
                    }
                    i += 1
                }
                blocks.append(number.map { .orderedList(start: $0, items: items) } ?? .unorderedList(items))
            } else {
                let start = i
                i += 1
                while i < lines.count, !trimmed(lines[i]).isEmpty, !startsBlock(at: i) { i += 1 }
                let text = lines[start..<i].joined(separator: "\n")
                if let media = MediaRef.tag(text) {
                    blocks.append(.media(name: media.name, ref: media.ref, embed: media.embed))
                } else {
                    blocks.append(.paragraph(text))
                }
            }
        }

        return blocks
    }

    private static func trimmed(_ line: String) -> String { line.trimmingCharacters(in: .whitespaces) }

    private static func splitRow(_ line: String) -> [String] {
        var line = trimmed(line)
        if line.hasPrefix("|") { line.removeFirst() }
        if line.hasSuffix("|") { line.removeLast() }
        return line.components(separatedBy: "|").map(trimmed)
    }

    private struct Pattern {
        let regex: NSRegularExpression

        init(_ pattern: String) { regex = try! NSRegularExpression(pattern: pattern) }

        func match(_ text: String) -> [String]? {
            guard let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
            return (0..<match.numberOfRanges).map { index in
                Range(match.range(at: index), in: text).map { String(text[$0]) } ?? ""
            }
        }
    }
}
