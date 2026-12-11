import Foundation

public enum HistoryBuilder {
    private static let companionNote = #"\n*\[Companion app\][^\n]*"#
    private static let contextMarker = #"\n*---\s*Attached Context\s*---"#
    private static let contextFile = try! NSRegularExpression(pattern: #"@file:(.+?)(?:\s+[(—]|$)"#, options: .anchorsMatchLines)
    private static let imageMarker = try! NSRegularExpression(pattern: #"^\[User attached image: ([^\]]+)\]"#)

    public static func splitAttachmentRefs(_ text: String) -> (body: String, files: [String]) {
        var files: [String] = []
        var seen: Set<String> = []
        func add(_ file: String) {
            if seen.insert(file).inserted { files.append(file) }
        }

        var head = text[...]
        if let marker = text.range(of: contextMarker, options: .regularExpression) {
            head = text[..<marker.lowerBound]
            let context = String(text[marker.lowerBound...])
            for name in captures(contextFile, in: context) { add(fileName(name)) }
        }

        var lines: [Substring] = []
        for line in head.split(separator: "\n", omittingEmptySubsequences: false) {
            if line.hasPrefix("@file:") {
                add(fileName(String(line.dropFirst(6))))
            } else if let image = captures(imageMarker, in: String(line)).first {
                add(image)
            } else {
                lines.append(line)
            }
        }
        return (lines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines), files)
    }

    private static func fileName(_ path: String) -> String {
        path.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: #"\s+\(\d+ tokens?\)$"#, with: "", options: .regularExpression)
            .split(omittingEmptySubsequences: false, whereSeparator: { $0 == "/" || $0 == "\\" })
            .last.map(String.init) ?? ""
    }

    private static func captures(_ pattern: NSRegularExpression, in text: String) -> [String] {
        pattern.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap {
            Range($0.range(at: 1), in: text).map { String(text[$0]) }
        }
    }

    public static func build(_ messages: [HistoryMessage], limit: Int = 200) -> [ChatItem] {
        var items: [ChatItem] = []
        var tools: [String: (item: Int, entry: Int)] = [:]
        var prompts: [String: Int] = [:]
        var workIndex: Int?
        var lastAt: Date?

        func closeWork(at end: Date?) {
            guard let index = workIndex, case var .work(work) = items[index].content else { return }
            work.finish(at: end ?? lastAt)
            items[index].content = .work(work)
            workIndex = nil
        }

        func appendWork(_ entry: Work.Entry, at date: Date?) -> (item: Int, entry: Int) {
            let index = workIndex ?? items.count
            if workIndex == nil {
                items.append(ChatItem(content: .work(Work(startedAt: date))))
                workIndex = index
            }
            guard case var .work(work) = items[index].content else { preconditionFailure("Expected a work item") }
            let position = work.entries.count
            work.entries.append(entry)
            items[index].content = .work(work)
            return (index, position)
        }

        for message in messages {
            let at = message.ts.map(Date.init(timeIntervalSince1970:))
            if let at { lastAt = at }
            let text = message.content?.string ?? ""
            let id = message.id ?? UUID().uuidString

            switch message.role {
            case "user":
                closeWork(at: at)
                let (body, files) = splitAttachmentRefs(text.replacingOccurrences(of: companionNote, with: "", options: .regularExpression))
                let reactions = (message.reactions ?? []).compactMap { $0.emoji?.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
                if !body.isEmpty || !files.isEmpty { items.append(ChatItem(id: id, content: .user(text: body, files: files), reactions: reactions)) }
            case "assistant":
                for call in message.toolCalls ?? [] {
                    let name = call.function?.name ?? "tool"
                    guard name != "hermes_clarify" else { continue }
                    let callId = call.id ?? UUID().uuidString
                    if name == "hermes_prompt_approval", callId.hasPrefix("canonical-"), let prompt = Prompt(kind: .approval, json: call.function?.arguments ?? "") {
                        closeWork(at: at)
                        prompts[callId] = items.count
                        items.append(ChatItem(id: callId, content: .prompt(prompt)))
                        continue
                    }
                    tools[callId] = appendWork(.tool(id: callId, name: name, args: call.function?.arguments ?? "", done: true), at: at)
                }
                if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    closeWork(at: at)
                    items.append(ChatItem(id: id, content: .assistant(text: text, streaming: false)))
                }
            case "reasoning":
                if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    _ = appendWork(.init(kind: .reasoning, text: text, done: true), at: at)
                }
            case "tool":
                if let callId = message.toolCallId, let index = prompts[callId], !text.isEmpty,
                   case var .prompt(prompt) = items[index].content {
                    prompt.answer = text
                    items[index].content = .prompt(prompt)
                    continue
                }
                if let callId = message.toolCallId, let position = tools[callId], !text.isEmpty || message.contentPending == true,
                   case var .work(work) = items[position.item].content {
                    if text.isEmpty { work.entries[position.entry].pending = true } else { work.entries[position.entry].result = text }
                    items[position.item].content = .work(work)
                }
            case "activity":
                closeWork(at: at)
                if let browser = message.browserLiveContent { items.append(ChatItem(id: id, content: .browserLive(browser))) }
                else if let card = message.activityContent { items.append(ChatItem(id: id, content: .activity(card))) }
            case "system":
                // A machinery notice the bridge re-classified out of the user stream.
                closeWork(at: at)
                let rawSummary = message.summary ?? ""
                let summary = rawSummary.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Background notice" : rawSummary
                items.append(ChatItem(id: id, content: .system(summary: summary, detail: message.detail ?? "")))
            default:
                break
            }
        }

        closeWork(at: lastAt)
        return Array(items.suffix(max(0, limit)))
    }
}
