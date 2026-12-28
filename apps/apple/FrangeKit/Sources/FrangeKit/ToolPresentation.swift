import Foundation

/// Formatted, read-only presentation for tool calls across iOS and macOS (mirrors Windows/Lynx/Web).
public struct ToolPresentationLine: Equatable, Sendable {
    public let label: String?
    public let text: String
    public let detail: String?
    public let fullText: String?
    public let kind: String
    public let filePath: String?
    public let line: Int?
    public let endLine: Int?

    public init(
        label: String? = nil,
        text: String,
        detail: String? = nil,
        fullText: String? = nil,
        kind: String = "field",
        filePath: String? = nil,
        line: Int? = nil,
        endLine: Int? = nil
    ) {
        self.label = label
        self.text = text
        self.detail = detail
        self.fullText = fullText
        self.kind = kind
        self.filePath = filePath
        self.line = line
        self.endLine = endLine
    }
}

public enum ToolPresentation {
    private static let titles: [String: String] = [
        "web_search": "Web search",
        "web_extract": "Read web page",
        "todo_list": "Tasks",
        "skill_view": "Read skill",
        "vision_analyze": "Analyze image",
        "image_generate": "Generate image",
        "generate_image": "Generate image",
        "create_image": "Generate image",
        "read_file": "Read file",
        "view_file": "Read file",
        "write_file": "Write file",
        "patch": "Edit file",
        "edit_file": "Edit file",
        "terminal": "Run command",
        "run_command": "Run command",
        "search_files": "Search files",
        "grep": "Search files",
        "delegated_agent": "Delegated agent",
    ]

    private static let aspectLabels: [String: String] = [
        "landscape": "Landscape",
        "portrait": "Portrait",
        "square": "Square",
        "wide": "Wide",
        "tall": "Tall",
    ]

    public static func title(for rawName: String) -> String {
        let key = rawName.hasPrefix("hermes_") ? String(rawName.dropFirst(7)) : rawName
        if let mapped = titles[key] { return mapped }
        guard let first = key.first else { return "Tool" }
        return String(first).uppercased() + key.dropFirst().replacingOccurrences(of: "_", with: " ")
    }

    public static func decodeEscapedOnce(_ value: String) -> String {
        guard value.contains("\\") else { return value }
        var out = ""
        var i = value.startIndex
        while i < value.endIndex {
            let ch = value[i]
            let next = value.index(after: i)
            if ch == "\\", next < value.endIndex {
                let n = value[next]
                if n == "n" { out.append("\n"); i = value.index(after: next); continue }
                if n == "t" { out.append("\t"); i = value.index(after: next); continue }
                if n == "r" {
                    let afterR = value.index(after: next)
                    if afterR < value.endIndex, value[afterR] == "n" {
                        out.append("\n"); i = value.index(after: afterR); continue
                    }
                    out.append("\n"); i = afterR; continue
                }
            }
            out.append(ch)
            i = next
        }
        return out
    }

    private static func clip(_ value: String, limit: Int = 240) -> String {
        guard value.count > limit else { return value }
        return String(value.prefix(limit)).trimmingCharacters(in: .whitespacesAndNewlines) + "\u{2026}"
    }

    private static func parseObject(_ text: String) -> ([String: Any], Bool) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= 262_144, trimmed.hasPrefix("{") else { return ([:], false) }
        if let data = trimmed.data(using: .utf8),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            return (obj, false)
        }
        // Partial JSON recovery during streaming deltas
        var partial: [String: Any] = [:]
        if let regex = try? NSRegularExpression(pattern: "\"([A-Za-z0-9_.-]+)\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"") {
            let ns = trimmed as NSString
            for match in regex.matches(in: trimmed, range: NSRange(location: 0, length: ns.length)) {
                let key = ns.substring(with: match.range(at: 1))
                let rawVal = ns.substring(with: match.range(at: 2))
                partial[key] = decodeEscapedOnce(rawVal)
            }
        }
        return (partial, true)
    }

    private static func readString(_ obj: [String: Any], _ key: String) -> String {
        (obj[key] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }

    private static func redacted(_ value: Any) -> Any {
        if let object = value as? [String: Any] {
            var safe: [String: Any] = [:]
            for (key, field) in object {
                let sensitive = key.range(of: "token|secret|passw(ord|d)|api[_-]?key|authorization|cookie|private[_-]?key",
                                          options: [.regularExpression, .caseInsensitive]) != nil
                safe[key] = sensitive ? "[REDACTED]" : redacted(field)
            }
            return safe
        }
        if let array = value as? [Any] { return array.map(redacted) }
        return value
    }

    private static func display(_ value: Any) -> String {
        if let text = value as? String { return text }
        guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.prettyPrinted, .sortedKeys, .fragmentsAllowed]) else { return "" }
        return String(decoding: data, as: UTF8.self)
    }

    public static func rawDetails(_ text: String) -> String {
        guard let first = text.first(where: { !$0.isWhitespace }), first == "{" || first == "[" else { return text }
        guard let obj = try? JSONSerialization.jsonObject(with: Data(text.utf8)) else { return "Structured details are unavailable." }
        return display(redacted(obj))
    }

    private static func fields(_ values: [String: Any], prefix: String) -> [ToolPresentationLine] {
        guard let safe = redacted(values) as? [String: Any] else { return [] }
        return safe.keys.sorted().prefix(24).map { key in
            let value = display(safe[key] ?? "")
            return ToolPresentationLine(label: prefix + key.replacingOccurrences(of: "_", with: " "), text: clip(value), fullText: value)
        }
    }

    public static func lines(name: String, args: String = "", result: String = "") -> [ToolPresentationLine] {
        let key = name.hasPrefix("hermes_") ? String(name.dropFirst(7)) : name
        let (input, isPartial) = parseObject(args)
        let (output, _) = parseObject(result)
        var rows: [ToolPresentationLine] = []

        if key == "vision_analyze" {
            let path = readString(input, "image_url")
            if path.lowercased().hasPrefix("data:") {
                rows.append(.init(label: "Image", text: "Embedded image"))
            } else if !path.isEmpty {
                let local = !path.contains("://")
                let file = path.replacingOccurrences(of: "\\", with: "/") as NSString
                rows.append(.init(label: "Image", text: local ? file.lastPathComponent : path, filePath: local ? path : nil))
            }
            if let question = input["question"] as? String, !question.isEmpty {
                rows.append(.init(label: "Question", text: clip(question), fullText: question, kind: "question"))
            }
        }
        let err = readString(output, "error")
        if (output["success"] as? Bool) == false || !err.isEmpty {
            rows.append(.init(label: "Error", text: clip(err.isEmpty ? "Tool reported a failure" : err), fullText: err, kind: "error"))
            return rows
        }
        if key == "vision_analyze", let analysis = output["analysis"] as? String, !analysis.isEmpty {
            rows.append(.init(label: "Analysis", text: analysis, fullText: analysis, kind: "markdown"))
            return rows
        }

        if key == "image_generate" || key == "generate_image" || key == "create_image" {
            let aspect = readString(input, "aspect_ratio").isEmpty ? readString(input, "aspectRatio") : readString(input, "aspect_ratio")
            if !aspect.isEmpty {
                rows.append(ToolPresentationLine(label: "Aspect ratio", text: aspectLabels[aspect.lowercased()] ?? aspect, kind: "field"))
            }
            if let rawPrompt = input["prompt"] as? String {
                let decoded = decodeEscapedOnce(rawPrompt).trimmingCharacters(in: .whitespacesAndNewlines)
                if !decoded.isEmpty {
                    rows.append(ToolPresentationLine(label: "Prompt", text: clip(decoded, limit: 220), fullText: decoded, kind: "prompt"))
                }
            }
            if let refs = (input["references"] ?? input["reference_images"] ?? input["images"]) as? [Any], !refs.isEmpty {
                rows.append(ToolPresentationLine(label: "References", text: "\(refs.count) image\(refs.count == 1 ? "" : "s")", kind: "references"))
            }
            let outPath = readString(output, "image_path").isEmpty ? readString(output, "path") : readString(output, "image_path")
            if !outPath.isEmpty {
                rows.append(ToolPresentationLine(label: "Result", text: outPath, kind: "media", filePath: outPath))
            }
            if !rows.isEmpty { return rows }
        } else if key == "read_file" || key == "view_file" || key == "write_file" || key == "patch" || key == "edit_file" {
            let path = readString(input, "path").isEmpty ? readString(input, "file_path") : readString(input, "path")
            let startLine = (input["start_line"] as? Int) ?? (input["offset"] as? Int)
            let endLine = input["end_line"] as? Int
            if !path.isEmpty {
                let suffix = startLine.map { s in endLine.map { e in e != s ? ":\(s)-\(e)" : ":\(s)" } ?? ":\(s)" } ?? ""
                rows.append(ToolPresentationLine(label: "File", text: "\(path)\(suffix)", kind: "file", filePath: path, line: startLine, endLine: endLine))
            }
            let diff = readString(output, "diff").isEmpty ? readString(output, "inline_diff") : readString(output, "diff")
            if !diff.isEmpty {
                rows.append(ToolPresentationLine(label: "Diff", text: clip(diff, limit: 400), fullText: diff, kind: "diff"))
            }
            if !rows.isEmpty { return rows }
        } else if key == "terminal" || key == "run_command" || key == "bash" || key == "powershell" {
            let cmd = readString(input, "command").isEmpty ? readString(input, "cmd") : readString(input, "command")
            let cwd = readString(input, "workdir").isEmpty ? readString(input, "cwd") : readString(input, "workdir")
            if !cmd.isEmpty { rows.append(ToolPresentationLine(label: "Command", text: clip(cmd, limit: 320), fullText: cmd, kind: "code")) }
            if !cwd.isEmpty { rows.append(ToolPresentationLine(label: "Directory", text: cwd, kind: "field")) }
            if let exitCode = output["exit_code"] as? Int {
                rows.append(ToolPresentationLine(label: "Exit status", text: String(exitCode), kind: "field"))
            }
            if !rows.isEmpty { return rows }
        }

        if rows.isEmpty, !isPartial {
            if !input.isEmpty { rows = fields(input, prefix: "") }
            else if !args.isEmpty, args != "{}" { rows.append(.init(label: "Input", text: clip(args), fullText: args)) }
        }
        if !output.isEmpty { rows += fields(output, prefix: "Result · ") }
        else if !result.isEmpty { rows.append(.init(label: "Result", text: clip(result), fullText: result)) }
        return rows
    }
}
