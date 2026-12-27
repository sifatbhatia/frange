import Foundation

public struct ChatItem: Identifiable, Equatable, Sendable {
    public enum Content: Equatable, Sendable {
        case user(text: String, files: [String])
        case assistant(text: String, streaming: Bool)
        case work(Work)
        case note(text: String, isError: Bool)
        case prompt(Prompt)
        case activity(ActivityContent)
        case browserLive(BrowserLiveContent)
        /// A gateway-injected machinery notice (process completion, cron wake…): one dim line
        /// that expands to the raw payload. Never something the user typed.
        case system(summary: String, detail: String)
    }

    public let id: String
    public internal(set) var content: Content
    /// Emoji on the message (Hermes's react_to_message), one per author.
    public internal(set) var reactions: [String] = []

    init(id: String = UUID().uuidString, content: Content, reactions: [String] = []) {
        self.id = id
        self.content = content
        self.reactions = reactions
    }
}

public struct Work: Equatable, Sendable {
    public struct Entry: Identifiable, Equatable, Sendable {
        public enum Kind: Equatable, Sendable {
            case reasoning
            case tool(name: String)
        }

        public let id: String
        public let kind: Kind
        public internal(set) var text: String
        public internal(set) var result: String?
        public internal(set) var done: Bool
        /// The output exists on the bridge but was not sent with the history.
        public internal(set) var pending = false

        init(id: String = UUID().uuidString, kind: Kind, text: String = "", result: String? = nil, done: Bool = false) {
            self.id = id
            self.kind = kind
            self.text = text
            self.result = result
            self.done = done
        }

        static func tool(id: String, name: String, args: String = "", done: Bool = false) -> Entry {
            let displayName = name.hasPrefix("hermes_") ? String(name.dropFirst(7)) : name
            return Entry(id: id, kind: .tool(name: displayName == "delegated_agent" ? "Delegated agent" : displayName), text: args, done: done)
        }
    }

    public internal(set) var entries: [Entry] = []
    public let startedAt: Date?
    public private(set) var live = true
    public private(set) var duration: Int?
    public var liveStatus: String?

    public static let kaomojiFrames: [String] = [
        "(ᵔ_ᵔ) reasoning…",
        "(¬‿¬) scheming politely…",
        "(•‿•) consulting the void…",
        "(◔_◔) squinting at the pixels…",
        "(•̀ᴗ•́)و flexing both brain cells…",
        "(°_°) pretending to know what's going on…",
        "( ˙꒳˙ ) connecting questionable dots…",
        "(ง •̀_•́)ง overthinking professionally…",
        "( ˘▾˘ ) brewing a hot take…",
        "(◉_◉) staring intensely at tokens…",
        "(☞ﾟヮﾟ)☞ cooking something up…",
        "(¬_¬\") reading the fine print…",
        "(✧ω✧) having an idea (dangerous)…",
        "( •_•)>⌐■-■ locking in…",
        "(⌐■_■) locked in…",
        "(づ｡◕‿‿◕｡)づ herding electrons…",
        "(；一_一) double-checking my own math…",
        "(´･_･`) asking the rubber duck…",
        "(╯°□°)╯︵ ┻━┻ debugging reality…",
        "┬─┬ノ( º _ ºノ) putting the table back…",
    ]

    public static func kaomojiForTool(_ rawName: String) -> String {
        let name = rawName.hasPrefix("hermes_") ? String(rawName.dropFirst(7)) : rawName
        switch name {
        case "read_file", "search_files", "skill_view", "skills_list": return "(◔_◔) snooping through files…"
        case "terminal", "execute_code": return "(°_°) poking the terminal…"
        case "patch", "write_file": return "(•̀ᴗ•́)و performing code surgery…"
        case "web_search", "web_extract": return "(•‿•) scouring the internet…"
        case "browser_exec", "browser_navigate", "browser_click", "browser_snapshot": return "(◉_◉) clicking around in the dark…"
        case "media_watch", "vision_analyze", "video_analyze": return "(✧ω✧) watching closely…"
        case "image_generate": return "(ง •̀_•́)ง painting with math…"
        case "delegated_agent", "delegate_task": return "(¬‿¬) delegating the hard part…"
        default: return "(ᵔ_ᵔ) \(name.replacingOccurrences(of: "_", with: " "))…"
        }
    }

    public var label: String {
        if live {
            if let liveStatus, !liveStatus.isEmpty { return liveStatus }
            return Self.kaomojiFrames[0]
        }
        let tools = entries.filter { if case .tool = $0.kind { return true }; return false }.count
        if let duration { return "\(tools == 0 ? "Thought" : "Worked") for \(Self.formatDuration(duration))" }
        switch tools {
        case 0: return "Thought"
        case 1: return "Used 1 tool"
        default: return "Used \(tools) tools"
        }
    }

    mutating func finish(at end: Date?) {
        guard live else { return }
        live = false
        liveStatus = nil
        if let startedAt, let end,
           let seconds = Int(exactly: end.timeIntervalSince(startedAt).rounded(.toNearestOrEven)) {
            duration = max(1, seconds)
        }
    }

    public static func formatDuration(_ seconds: Int) -> String {
        guard seconds >= 60 else { return seconds == 1 ? "1 second" : "\(seconds) seconds" }
        let minutes = seconds / 60
        let rest = seconds % 60
        let head = minutes == 1 ? "1 minute" : "\(minutes) minutes"
        return rest == 0 ? head : "\(head) \(rest) s"
    }
}

public struct Prompt: Equatable, Sendable {
    public enum Kind: String, Sendable { case approval, clarify }

    public struct Choice: Identifiable, Equatable, Sendable {
        public var id: String { value }
        public let label: String
        public let value: String
    }

    public let kind: Kind
    public let promptId: String
    public let generation: Int?
    public let question: String
    public let detail: String
    public let choices: [Choice]
    public internal(set) var answer: String?
    public var isOpen: Bool { answer == nil }

    private struct Arguments: Decodable {
        struct Question: Decodable { let choices: [String]? }
        let promptId: String?
        let prompt_id: String?
        let request_id: String?
        let execution_generation: Int?
        let description: String?
        let question: String?
        let command: String?
        let path: String?
        let host: String?
        let label: String?
        let choices: [String]?
        let questions: [Question]?
    }

    init?(kind: Kind, json: String) {
        guard let args = try? JSONDecoder().decode(Arguments.self, from: Data(json.utf8)),
              let id = args.promptId ?? args.prompt_id ?? args.request_id, !id.isEmpty
        else { return nil }
        self.kind = kind
        promptId = id
        generation = args.execution_generation
        switch kind {
        case .approval:
            question = args.description.flatMap { $0.isEmpty ? nil : $0 } ?? "Frange wants to run something"
            detail = args.command ?? args.path ?? args.host ?? args.label ?? ""
            let offered = args.choices ?? ["once", "deny"]
            let known = [
                Choice(label: "Allow once", value: "once"),
                Choice(label: "Allow for this session", value: "session"),
                Choice(label: "Always allow", value: "always"),
                Choice(label: "Deny", value: "deny")
            ]
            choices = known.filter { offered.contains($0.value) }
        case .clarify:
            question = args.question ?? "Frange has a question"
            detail = ""
            choices = (args.choices ?? args.questions?.first?.choices ?? []).map { Choice(label: $0, value: $0) }
        }
    }
}

public struct Transcript: Equatable, Sendable {
    public private(set) var items: [ChatItem]
    public private(set) var isRunning = false
    public private(set) var heardReply = false

    private var currentWork: String?
    private var thoughtIndex: Int?
    private var tools: [String: String] = [:]
    private var pendingPrompts: [String: PendingPrompt] = [:]

    private struct PendingPrompt: Equatable, Sendable {
        let kind: Prompt.Kind
        var args = ""
    }

    public init(items: [ChatItem] = []) { self.items = items }

    @discardableResult
    public mutating func appendUser(_ text: String, files: [String] = []) -> String {
        let item = ChatItem(content: .user(text: text, files: files))
        items.append(item)
        return item.id
    }

    public mutating func removeUser(id: String) {
        items.removeAll {
            guard $0.id == id, case .user = $0.content else { return false }
            return true
        }
    }

    public mutating func appendNote(_ text: String, isError: Bool = false) {
        items.append(ChatItem(content: .note(text: text, isError: isError)))
    }

    public mutating func beginRun(at now: Date) {
        guard !isRunning else { return }
        isRunning = true
        heardReply = false
        _ = ensureWork(at: now)
    }

    public mutating func endRun(at now: Date) {
        closeWork(at: now)
        for index in items.indices {
            if case let .assistant(text, true) = items[index].content {
                items[index].content = .assistant(text: text, streaming: false)
            }
        }
        pendingPrompts.removeAll()
        tools.removeAll()
        isRunning = false
    }

    /// Missing means the bridge did not report prompts. An empty list clears open controls.
    public mutating func reconcilePrompts(_ snapshot: [JSONValue]?) {
        guard let snapshot else { return }
        let active = snapshot.compactMap { row -> Prompt? in
            guard let raw = row["kind"]?.string, let kind = Prompt.Kind(rawValue: raw),
                  let data = try? JSONEncoder().encode(row) else { return nil }
            return Prompt(kind: kind, json: String(decoding: data, as: UTF8.self))
        }
        var present = Set<String>()
        for index in items.indices {
            guard case var .prompt(prompt) = items[index].content else { continue }
            present.insert(prompt.promptId)
            if let current = active.first(where: { $0.promptId == prompt.promptId }) {
                if current.generation != prompt.generation || prompt.isOpen {
                    items[index].content = .prompt(current)
                }
            } else if prompt.isOpen {
                prompt.answer = "No longer pending"
                items[index].content = .prompt(prompt)
            }
        }
        for prompt in active where present.insert(prompt.promptId).inserted {
            items.append(ChatItem(content: .prompt(prompt)))
        }
    }

    public mutating func settlePrompt(_ id: String, generation: Int? = nil, answer: String) {
        guard let index = items.lastIndex(where: {
            if case let .prompt(prompt) = $0.content { return prompt.promptId == id && (generation == nil || generation == prompt.generation) }
            return false
        }), case var .prompt(prompt) = items[index].content, prompt.isOpen else { return }
        prompt.answer = answer
        items[index].content = .prompt(prompt)
    }

    public mutating func apply(_ event: RunEvent, at now: Date) {
        switch event {
        case .runStarted:
            beginRun(at: now)
        case .runFinished:
            endRun(at: now)
        case let .runError(message):
            endRun(at: now)
            appendNote(message, isError: true)
        case let .textStart(id):
            closeWork(at: now)
            if index(of: id) == nil {
                items.append(ChatItem(id: id, content: .assistant(text: "", streaming: true)))
            }
        case let .textDelta(id, delta):
            guard !delta.isEmpty else { return }
            closeWork(at: now)
            if let index = index(of: id), case let .assistant(text, streaming) = items[index].content {
                items[index].content = .assistant(text: text + delta, streaming: streaming)
                heardReply = true
            }
        case let .textEnd(id):
            if let index = index(of: id), case let .assistant(text, _) = items[index].content {
                items[index].content = .assistant(text: text, streaming: false)
            }
        case .reasoningStart:
            thoughtIndex = appendWork(.init(kind: .reasoning), at: now)
        case let .reasoningDelta(delta):
            if thoughtIndex == nil { thoughtIndex = appendWork(.init(kind: .reasoning), at: now) }
            if let id = currentWork, let thoughtIndex {
                updateWork(id) { $0.entries[thoughtIndex].text += delta }
            }
        case .reasoningEnd:
            thoughtIndex = nil
        case let .toolStart(id, name):
            if name.hasPrefix("hermes_prompt_") {
                if let kind = Prompt.Kind(rawValue: String(name.dropFirst("hermes_prompt_".count))) {
                    pendingPrompts[id] = PendingPrompt(kind: kind)
                }
                return
            }
            thoughtIndex = nil
            _ = appendWork(.tool(id: id, name: name), at: now)
            tools[id] = currentWork
            if let wid = currentWork {
                updateWork(wid) { $0.liveStatus = Work.kaomojiForTool(name) }
            }
        case let .toolArgs(id, delta):
            if pendingPrompts[id] != nil { pendingPrompts[id]?.args += delta }
            else { updateTool(id) { $0.text += delta } }
        case let .toolEnd(id):
            if let pending = pendingPrompts.removeValue(forKey: id),
               let prompt = Prompt(kind: pending.kind, json: pending.args) {
                closeWork(at: now)
                items.append(ChatItem(content: .prompt(prompt)))
            }
        case let .toolResult(id, result):
            updateTool(id) { entry in
                entry.result = result
                entry.done = true
            }
        case let .activity(id, content):
            closeWork(at: now)
            let item = ChatItem(id: id, content: .activity(content))
            if let index = index(of: id) { items[index] = item }
            else { items.append(item) }
        case let .browserLive(id, content):
            let item = ChatItem(id: id, content: .browserLive(content))
            if let index = index(of: id) { items[index] = item }
            else { items.append(item) }
        case let .custom(name, value) where name == "hermes.thinking":
            let status = (value?["text"]?.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let wid = ensureWork(at: now)
            updateWork(wid) { $0.liveStatus = status.isEmpty ? nil : status }
        case let .custom(name, value) where name == "hermes.request.settled":
            if let id = value?["promptId"]?.string { settlePrompt(id, answer: "handled on another device") }
        case let .custom(name, value) where name == "hermes.system":
            // An adopted automation turn paints its machinery notice ahead of the reply,
            // same as the history read does.
            let rawSummary = value?["summary"]?.string ?? ""
            let summary = rawSummary.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Background notice" : rawSummary
            closeWork(at: now)
            items.append(ChatItem(content: .system(summary: summary, detail: value?["detail"]?.string ?? "")))
        case let .custom(name, value) where name == "hermes.reaction":
            // History items carry their Hermes row id in the item id, so an exact match paints the
            // very message Hermes chose — even one far back. A reaction to the message that triggered
            // the live turn belongs to a row newer than anything history loaded: those fall back to
            // the latest visible message of that role. A row id inside the loaded range but not in
            // view means the target scrolled out of the window — painting a stranger is worse than
            // painting nothing.
            let emoji = (value?["reactions"]?.array ?? []).compactMap { $0["emoji"]?.string?.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
            let targetRowId = value?["rowId"]?.number.map { Int($0) }
            let role = value?["role"]?.string ?? "user"
            var index = targetRowId.flatMap { target in items.firstIndex { rowId(of: $0.id) == target } }
            if index == nil {
                let liveTarget: Bool
                if let targetRowId, let maxRowInView = items.compactMap({ rowId(of: $0.id) }).max() {
                    liveTarget = targetRowId > maxRowInView
                } else {
                    // No row id on the wire, or a chat with no history rows yet: the live-turn case.
                    liveTarget = true
                }
                if liveTarget {
                    index = items.lastIndex {
                        switch role {
                        case "assistant": if case .assistant = $0.content { return true }; return false
                        default: if case .user = $0.content { return true }; return false
                        }
                    }
                }
            }
            if let index {
                items[index].reactions = emoji
            }
        case .custom, .unknown:
            break
        }
    }

    private func index(of id: String) -> Int? { items.lastIndex { $0.id == id } }

    /// The Hermes row id behind a history item id (`h-<rowId>`, with `-r`/`-p<n>` pieces), or nil.
    private func rowId(of id: String) -> Int? {
        guard id.hasPrefix("h-") else { return nil }
        let digits = id.dropFirst(2).prefix(while: { $0.isNumber })
        return digits.isEmpty ? nil : Int(digits)
    }

    private mutating func ensureWork(at now: Date) -> String {
        if let currentWork { return currentWork }
        let item = ChatItem(content: .work(Work(startedAt: now)))
        if case .assistant("", true) = items.last?.content {
            items.insert(item, at: items.count - 1)
        } else {
            items.append(item)
        }
        currentWork = item.id
        return item.id
    }

    private mutating func closeWork(at now: Date) {
        if let id = currentWork, let index = index(of: id), case var .work(work) = items[index].content {
            if work.entries.isEmpty { items.remove(at: index) }
            else {
                work.finish(at: now)
                items[index].content = .work(work)
            }
        }
        currentWork = nil
        thoughtIndex = nil
    }

    private mutating func appendWork(_ entry: Work.Entry, at now: Date) -> Int {
        let id = ensureWork(at: now)
        var position = 0
        updateWork(id) {
            position = $0.entries.count
            $0.entries.append(entry)
        }
        return position
    }

    private mutating func updateWork(_ id: String, _ update: (inout Work) -> Void) {
        guard let index = index(of: id), case var .work(work) = items[index].content else { return }
        update(&work)
        items[index].content = .work(work)
    }

    private mutating func updateTool(_ id: String, _ update: (inout Work.Entry) -> Void) {
        guard let workID = tools[id] else { return }
        updateWork(workID) { work in
            if let index = work.entries.lastIndex(where: { $0.id == id }) { update(&work.entries[index]) }
        }
    }
}
