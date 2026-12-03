import Foundation
import FrangeKit
import Observation
import UniformTypeIdentifiers

struct Attachment: Identifiable, Sendable {
    static let maxBytes = 25 * 1024 * 1024
    let id = UUID()
    let name: String
    let mimeType: String
    let data: Data

    static func read(_ url: URL) async throws -> Attachment {
        try await Task.detached(priority: .userInitiated) {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize
            if let size, size > maxBytes { throw BridgeFailure.largeFile }
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() }
            var data = Data()
            while let chunk = try handle.read(upToCount: min(256 * 1024, maxBytes + 1 - data.count)), !chunk.isEmpty {
                data.append(chunk)
                if data.count > maxBytes { throw BridgeFailure.largeFile }
            }
            let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
            return try Attachment.make(name: url.lastPathComponent, mimeType: mime, data: data)
        }.value
    }

    static func make(name: String, mimeType: String, data: Data) throws -> Attachment {
        guard data.count <= maxBytes else { throw BridgeFailure.largeFile }
        guard !data.isEmpty else { throw BridgeFailure.emptyFile }
        return Attachment(name: name, mimeType: mimeType, data: data)
    }
}

@MainActor @Observable
final class ChatModel {
    private static let demoModel = "Frange Preview"
    private(set) var transcript = Transcript()
    private(set) var threadID = UUID().uuidString
    private(set) var selection: String?
    private(set) var title = "Frange"
    private(set) var modelName: String?
    private(set) var agentName: String?
    private(set) var opening = false
    private(set) var stopping = false
    private(set) var steering = false
    private(set) var completing = false
    private(set) var finishedRuns = 0
    private(set) var agentThreadsVersion = 0
    private(set) var modelProviders: [ModelProvider] = []
    private(set) var loadingModels = false
    private(set) var suggestions: [SlashCompletions.Item] = []
    private(set) var promptErrors: [String: String] = [:]
    private(set) var responding: Set<String> = []
    private(set) var attachments: [Attachment] = []
    private(set) var lastSteer: SteerNote?
    var draft = ""
    var error: String?
    var showModels = false

    var isRunning: Bool { runTask != nil || remoteRunning }
    var canChangeThread: Bool { !isRunning && !stopping && !opening && !completing && !steering }

    struct SteerNote {
        let text: String
        let itemID: String
        let id = UUID()
    }

    enum Destination {
        case session(id: String, title: String)
        case bot(profile: String, title: String)
        case agentThread(id: String, title: String, name: String?)
        case newAgent(id: String, name: String, project: String?)
    }

    private let client: BridgeClient?
    private let settings: SettingsModel
    private var exists = false
    private var storedSessionID: String?
    private var remoteRunning = false
    @ObservationIgnored private var remoteTask: Task<Void, Never>?
    @ObservationIgnored private var pendingOpen: UUID?
    @ObservationIgnored private var steerExpiry: Task<Void, Never>?
    private var runTask: Task<Void, Never>?
    #if DEBUG
    @ObservationIgnored private var didSendDemoAtLaunch = false
    #endif

    init(client: BridgeClient?, settings: SettingsModel) {
        self.client = client
        self.settings = settings
        modelName = client == nil ? Self.demoModel : nil
    }

    func newChat() {
        guard canChangeThread else { return }
        reset()
        settings.play(.newchat)
    }

    private func reset() {
        threadID = UUID().uuidString
        title = "Frange"
        selection = nil
        modelName = client == nil ? Self.demoModel : nil
        agentName = nil
        exists = false
        storedSessionID = nil
        remoteRunning = false
        transcript = Transcript()
        draft = ""
        attachments = []
        suggestions = []
        promptErrors = [:]
        responding = []
        lastSteer = nil
        error = nil
    }

    func open(_ destination: Destination) async {
        guard canChangeThread else { return }
        opening = true
        error = nil
        let ticket = UUID()
        pendingOpen = ticket
        defer { if pendingOpen == ticket { opening = false } }
        do {
            let label: String
            let key: String
            let fallbackAgent: String?
            switch destination {
            case let .session(id, title): (label, key, fallbackAgent) = (title, "session:" + id, nil)
            case let .bot(profile, title): (label, key, fallbackAgent) = (title, "bot:" + profile, nil)
            case let .agentThread(id, title, name): (label, key, fallbackAgent) = (title, "agentThread:" + id, name)
            case let .newAgent(id, name, _): (label, key, fallbackAgent) = (name, "agent:" + id, name)
            }

            if let client {
                if case let .newAgent(id, _, project) = destination {
                    let result = try await client.startAgent(id: id, project: project)
                    guard pendingOpen == ticket, !Task.isCancelled else { return }
                    guard let threadId = result.threadId, !threadId.isEmpty else { throw BridgeFailure.missing("an agent thread ID") }
                    reset()
                    threadID = threadId
                    selection = "agentThread:" + threadId
                    agentName = fallbackAgent
                    modelName = fallbackAgent
                    agentThreadsVersion += 1
                } else {
                    let result = try await fetch(destination, client: client)
                    guard pendingOpen == ticket, !Task.isCancelled else { return }
                    guard let threadId = result.threadId, !threadId.isEmpty else { throw BridgeFailure.missing("a thread ID") }
                    reset()
                    threadID = threadId
                    selection = key
                    if case .session = destination { storedSessionID = result.sessionId }
                    transcript = Transcript(items: HistoryBuilder.build(result.messages ?? []))
                    agentName = result.agent?.name ?? result.agent?.id ?? fallbackAgent
                    modelName = result.info?["model"]?.string ?? agentName
                    if result.running == true {
                        transcript.beginRun(at: .now)
                        remoteRunning = true
                        watchRemote(destination, client: client, thread: threadId)
                    }
                }
            } else {
                reset()
                selection = key
                agentName = fallbackAgent
                modelName = fallbackAgent ?? Self.demoModel
                if case .session = destination { transcript.appendUser("Can you help me with \(label.lowercased())?") }
                let message = "This is **\(label)** in Explore demo. Try sending a message to see streamed text, tools and a sample approval."
                let id = UUID().uuidString
                apply(.textStart(id: id))
                apply(.textDelta(id: id, delta: message), feedback: false)
                apply(.textEnd(id: id))
            }
            title = label
            exists = true
            if case .bot = destination { settings.play(.bot) }
        } catch {
            if pendingOpen == ticket, !Task.isCancelled { self.error = BridgeFailure.friendly(error) }
        }
    }

    private func fetch(_ destination: Destination, client: BridgeClient) async throws -> OpenThreadResponse {
        switch destination {
        case let .session(id, _), let .agentThread(id, _, _): return try await client.open(sessionId: id)
        case let .bot(profile, _): return try await client.openBot(profile: profile)
        case .newAgent: throw BridgeFailure.invalidResponse
        }
    }

    private func watchRemote(_ destination: Destination, client: BridgeClient, thread: String) {
        remoteTask?.cancel()
        remoteTask = Task { [weak self] in
            do {
                while !Task.isCancelled {
                    try await Task.sleep(for: .seconds(3))
                    guard let self, self.threadID == thread else { return }
                    let result = try await self.fetch(destination, client: client)
                    guard !Task.isCancelled else { return }
                    if let model = result.info?["model"]?.string { self.modelName = model }
                    if result.running != true {
                        if let messages = result.messages { self.transcript = Transcript(items: HistoryBuilder.build(messages)) }
                        else { self.transcript.endRun(at: .now) }
                        self.remoteRunning = false
                        self.lastSteer = nil
                        self.finishedRuns += 1
                        return
                    }
                }
            } catch {
                if let self, !Task.isCancelled { self.error = BridgeFailure.friendly(error) }
            }
        }
    }

    func add(_ attachment: Attachment) {
        attachments.append(attachment)
        error = nil
    }

    func remove(_ attachment: Attachment) { attachments.removeAll { $0.id == attachment.id } }

    func send() async {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !stopping, !steering, !opening, !completing else { return }
        if isRunning {
            if lastSteer != nil, attachments.isEmpty { await redirect(); return }
            guard attachments.isEmpty else { error = "Files can be sent once the reply has finished."; return }
            if !text.isEmpty { await steer(text) }
            return
        }
        guard !text.isEmpty || !attachments.isEmpty else { return }
        guard attachments.isEmpty || agentName == nil || client == nil else { error = "Coding agents do not accept attachments yet."; return }
        draft = ""
        suggestions = []
        if attachments.isEmpty, text.hasPrefix("/") {
            await slash(text)
        } else {
            let files = attachments
            attachments = []
            startRun(text, files: files)
        }
    }

    func sendGeneratedPrompt(_ text: String) {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard canChangeThread, !text.isEmpty else { return }
        startRun(text, files: [])
    }

    #if DEBUG
    func sendDemoAtLaunch(_ text: String, showApproval: Bool) {
        guard client == nil, !didSendDemoAtLaunch, canChangeThread, !text.isEmpty else { return }
        didSendDemoAtLaunch = true
        startRun(text, files: [], demoApproval: showApproval)
    }
    #endif

    private func startRun(_ text: String, files: [Attachment], demoApproval: Bool = false) {
        error = nil
        if title == "Frange", !text.isEmpty { title = String(text.prefix(55)) }
        transcript.appendUser(text, files: files.map(\.name))
        transcript.beginRun(at: .now)
        settings.play(.send)
        SettingsModel.haptic()
        let id = threadID
        let demo = client == nil ? prepareDemo(approval: demoApproval || text.localizedCaseInsensitiveContains("approval")) : nil

        runTask = Task {
            defer {
                transcript.endRun(at: .now)
                runTask = nil
                lastSteer = nil
                finishedRuns += 1
            }
            do {
                if let client {
                    let content = try await upload(files: files, text: text, client: client)
                    try Task.checkCancellation()
                    exists = true
                    try await client.run(threadId: id, content: content) { [weak self] in self?.apply($0) }
                } else if let demo {
                    try await runDemo(id: demo.id, approval: demo.approval)
                }
            } catch {
                guard !Task.isCancelled else { return }
                apply(.runError(BridgeFailure.friendly(error)))
            }
        }
    }

    private func upload(files: [Attachment], text: String, client: BridgeClient) async throws -> JSONValue {
        guard !files.isEmpty else { return .string(text) }
        var parts: [JSONValue] = []
        if !text.isEmpty { parts.append(.object(["type": .string("text"), "text": .string(text)])) }
        for file in files {
            try Task.checkCancellation()
            let id = try await client.upload(name: file.name, mimeType: file.mimeType, data: file.data)
            parts.append(.object([
                "type": .string(file.mimeType.hasPrefix("image/") ? "image" : "document"),
                "source": .object(["type": .string("url"), "value": .string("upload:" + id), "mimeType": .string(file.mimeType)]),
                "metadata": .object(["filename": .string(file.name)])
            ]))
        }
        return .array(parts)
    }

    private func apply(_ event: RunEvent, feedback: Bool = true) {
        let heard = transcript.heardReply
        let lastID = transcript.items.last?.id
        transcript.apply(event, at: .now)
        if feedback, transcript.heardReply, !heard { settings.play(.receive, volume: 0.15) }
        switch event {
        case .toolEnd:
            if transcript.items.last?.id != lastID, case .prompt = transcript.items.last?.content { settings.play(.attention) }
        case .runFinished: settings.play(.done, volume: 0.15)
        case .runError: settings.play(.error)
        default: break
        }
    }

    private func steer(_ text: String) async {
        let id = threadID
        steering = true
        error = nil
        draft = ""
        let item = transcript.appendUser(text)
        defer { steering = false }
        do {
            if let client {
                let response = try await client.steer(threadId: id, text: text)
                guard response.status == "queued" else {
                    throw BridgeFailure.badStatus(200, response.reason ?? "This turn cannot take a note. Stop it, then send again.")
                }
            }
            guard isRunning else { return }
            let note = SteerNote(text: text, itemID: item)
            lastSteer = note
            settings.play(.steer)
            steerExpiry?.cancel()
            steerExpiry = Task { [weak self] in
                do { try await Task.sleep(for: .seconds(4)) } catch { return }
                if self?.lastSteer?.id == note.id { self?.lastSteer = nil }
            }
        } catch {
            transcript.removeUser(id: item)
            if draft.isEmpty { draft = text }
            self.error = BridgeFailure.friendly(error)
        }
    }

    private func redirect() async {
        guard let note = lastSteer else { return }
        lastSteer = nil
        await stop()
        transcript.removeUser(id: note.itemID)
        let replacement = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        draft = ""
        startRun(replacement.isEmpty ? note.text : replacement, files: [])
    }

    func stop() async {
        guard isRunning, !stopping else { return }
        stopping = true
        defer { stopping = false }
        settings.play(.stop)
        lastSteer = nil
        steerExpiry?.cancel()
        let task = runTask
        task?.cancel()
        remoteTask?.cancel()
        if let client {
            do { try await client.interrupt(threadId: threadID) }
            catch { self.error = BridgeFailure.friendly(error) }
        }
        await task?.value
        if remoteRunning {
            remoteRunning = false
            transcript.endRun(at: .now)
            finishedRuns += 1
        }
    }

    func dispose() {
        pendingOpen = nil
        remoteTask?.cancel()
        runTask?.cancel()
        steerExpiry?.cancel()
    }

    func updateTitle(from rows: [SessionSummary]) async {
        let thread = threadID
        if storedSessionID == nil, selection == nil, exists, let client,
           let result = try? await client.threads(), threadID == thread {
            storedSessionID = result.threads?.first { $0.threadId == thread }?.sessionId
        }
        guard threadID == thread, let storedSessionID,
              let title = rows.first(where: { $0.id == storedSessionID })?.title, !title.isEmpty else { return }
        self.title = title
    }

    func respond(_ prompt: Prompt, value: String) async {
        let answer = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !answer.isEmpty, prompt.isOpen, responding.insert(prompt.promptId).inserted else { return }
        promptErrors[prompt.promptId] = nil
        defer { responding.remove(prompt.promptId) }
        SettingsModel.haptic()
        do {
            try await client?.respond(threadId: threadID, prompt: prompt, value: answer)
            let status: String
            if prompt.kind == .approval {
                let label = prompt.choices.first { $0.value == answer }?.label.lowercased() ?? answer
                status = answer == "deny" ? "denied" : "approved — \(label)"
            } else { status = "answered — \(answer)" }
            transcript.settlePrompt(prompt.promptId, answer: status)
        } catch {
            let message = BridgeFailure.friendly(error)
            if message.localizedCaseInsensitiveContains("stale") || message.localizedCaseInsensitiveContains("expired") {
                transcript.settlePrompt(prompt.promptId, answer: "This request has expired.")
            } else { promptErrors[prompt.promptId] = message }
        }
    }

    func loadCurrentModel() async {
        guard modelName == nil, !exists, let client else { return }
        let thread = threadID
        let response: ModelOptionsResponse? = try? await client.rpc("model.options", params: [:])
        guard !Task.isCancelled, threadID == thread, modelName == nil else { return }
        modelName = response?.model
    }

    func loadModels(refresh: Bool = false) async {
        guard !loadingModels, agentName == nil else { return }
        loadingModels = true
        defer { loadingModels = false }
        do {
            let response: ModelOptionsResponse?
            if let client {
                if exists {
                    response = try await client.models(threadId: threadID, refresh: refresh)
                } else {
                    response = try await client.rpc("model.options", params: refresh ? ["refresh": .bool(true)] : [:], timeoutMs: refresh ? 180_000 : nil)
                }
            } else {
                response = Demo.decode(ModelOptionsResponse.self, #"{"providers":[{"name":"Demo","slug":"demo","models":["Frange Preview","Research Preview"]}]}"#)
            }
            modelProviders = response?.providers ?? []
            if modelName == nil { modelName = response?.model }
        } catch {
            if !Task.isCancelled { self.error = BridgeFailure.friendly(error) }
        }
    }

    func selectModel(_ model: String, provider: String?) async {
        guard !isRunning, !completing else { return }
        completing = true
        defer { completing = false }
        do {
            _ = try await client?.setModel(threadId: threadID, model: model, provider: provider)
            modelName = model
            exists = true
            showModels = false
            settings.play(.model)
        } catch { self.error = BridgeFailure.friendly(error) }
    }

    func completeSlash(_ text: String) async {
        suggestions = []
        guard text.hasPrefix("/"), !text.contains("\n"), !isRunning else { return }
        do {
            try await Task.sleep(for: .milliseconds(140))
            let result: SlashCompletions?
            if let client { result = try await client.rpc("complete.slash", params: ["text": .string(text)], threadId: exists && agentName == nil ? threadID : nil) }
            else { result = Demo.decode(SlashCompletions.self, #"{"items":[{"text":"/new","display":"/new"},{"text":"/model","display":"/model"}]}"#) }
            guard !Task.isCancelled, draft == text else { return }
            suggestions = Array((result?.items ?? []).filter { item in
                guard let completion = item.text, !completion.isEmpty else { return false }
                return client != nil || completion.hasPrefix(text)
            }.prefix(6))
        } catch {}
    }

    func applySuggestion(_ item: SlashCompletions.Item) {
        guard let completion = item.text else { return }
        let prefix = draft.lastIndex(of: " ").map { String(draft[...$0]) } ?? ""
        let next = prefix + completion
        draft = next.hasSuffix(" ") ? next : next + " "
        suggestions = []
    }

    private func slash(_ text: String) async {
        let name = text.dropFirst().split(whereSeparator: \.isWhitespace).first?.lowercased()
        if name == "new" || name == "clear" { newChat(); return }
        transcript.appendUser(text)
        if name == "model", !text.contains(where: \.isWhitespace) {
            if agentName != nil { transcript.appendNote("This coding agent chooses its own model.") }
            else { showModels = true }
            return
        }
        guard agentName == nil else { transcript.appendNote("Hermes slash commands are unavailable for coding agents.", isError: true); return }
        completing = true
        defer { completing = false }
        guard let client else { transcript.appendNote("\(text) ran in demo."); return }
        do {
            let result: SlashResult? = try await client.rpc("slash.exec", params: ["command": .string(text)], threadId: threadID)
            exists = true
            if result?.type == "skill", let prompt = result?.message, !prompt.isEmpty {
                startRun(prompt, files: [])
            } else {
                let output = [result?.output, result?.message, result?.notice, result?.warning, result?.display]
                    .compactMap { $0 }.first { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
                transcript.appendNote(output ?? "\(text) ran.")
            }
        } catch { transcript.appendNote(BridgeFailure.friendly(error), isError: true) }
    }

    private func prepareDemo(approval: Bool) -> (id: String, approval: Bool) {
        let id = UUID().uuidString
        apply(.reasoningStart)
        apply(.reasoningDelta("Preparing an offline preview."))
        apply(.reasoningEnd)
        apply(.toolStart(id: id + "-tool", name: "hermes_demo"))
        apply(.toolArgs(id: id + "-tool", delta: #"{"mode":"offline"}"#))
        if approval {
            apply(.toolResult(id: id + "-tool", content: "No requests left this device."))
            apply(.toolStart(id: id + "-prompt", name: "hermes_prompt_approval"))
            apply(.toolArgs(id: id + "-prompt", delta: #"{"promptId":"\#(id)","description":"Try an approval in demo","choices":["once","deny"]}"#))
            apply(.toolEnd(id: id + "-prompt"))
        }
        return (id, approval)
    }

    private func runDemo(id: String, approval: Bool) async throws {
        if approval {
            while transcript.items.contains(where: {
                if case let .prompt(prompt) = $0.content { return prompt.promptId == id && prompt.isOpen }
                return false
            }) { try await Task.sleep(for: .milliseconds(100)) }
        } else {
            try await Task.sleep(for: .milliseconds(550))
            apply(.toolResult(id: id + "-tool", content: "No requests left this device."))
        }
        apply(.textStart(id: id))
        let reply = "This is a **simulated reply**. Try the work fold above, or type “approval” to try an approval card.\n\n### A quick example\n\n- Start with what matters most.\n- Keep the next step small.\n\n~~~swift\nprint(\"Hello, Frange\")\n~~~"
        for (index, word) in reply.components(separatedBy: " ").enumerated() {
            try Task.checkCancellation()
            apply(.textDelta(id: id, delta: (index == 0 ? "" : " ") + word))
            try await Task.sleep(for: .milliseconds(35))
        }
        apply(.textEnd(id: id))
        apply(.runFinished)
    }
}
