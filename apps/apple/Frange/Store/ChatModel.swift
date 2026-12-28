import AVFoundation
import Foundation
#if os(iOS)
import ActivityKit
#endif
import FrangeKit
import Observation
import UniformTypeIdentifiers

struct Attachment: Identifiable, Sendable {
    static let maxCount = 10
    /// Bridge keeps uploads for 60 min; re-upload a little before that.
    static let uploadTTL: TimeInterval = 50 * 60
    let id = UUID()
    let name: String
    let mimeType: String
    let data: Data
    /// Out-of-band `/api/uploads` progress; chips read this, Send waits on it.
    var sendOriginal = false
    var upload: Upload = .staged

    enum Upload: Sendable, Equatable {
        case staged
        case uploading
        case ready(String, Date, name: String, mime: String)
        case failed(String)
    }

    static func read(_ url: URL) async throws -> Attachment {
        try await Task.detached(priority: .userInitiated) {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            let data = try Data(contentsOf: url, options: .mappedIfSafe)
            let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
            return try Attachment.make(name: url.lastPathComponent, mimeType: mime, data: data)
        }.value
    }

    func prepare() async throws -> (name: String, mime: String, data: Data) {
        if sendOriginal { return (name, mimeType, data) }
        if mimeType.hasPrefix("image/") {
            let prepared = await Task.detached(priority: .userInitiated) {
                ImagePrep.prepare(name: name, mime: mimeType, data: data)
            }.value
            try Task.checkCancellation()
            if prepared.data.count < data.count * 4 / 5 || prepared.mime == "application/octet-stream" { return prepared }
        }
        if ["mp4", "mov"].contains((name as NSString).pathExtension.lowercased()), data.count > 2 * 1024 * 1024 {
            do {
                let parent = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
                try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: false)
                defer { try? FileManager.default.removeItem(at: parent) }
                let source = parent.appendingPathComponent("source." + (name as NSString).pathExtension)
                try data.write(to: source)
                let asset = AVURLAsset(url: source)
                let tracks = try await asset.loadTracks(withMediaType: .video)
                let audios = try await asset.loadTracks(withMediaType: .audio)
                if tracks.count == 1, audios.count <= 1, let track = tracks.first {
                    let fps = try await track.load(.nominalFrameRate)
                    let size = try await track.load(.naturalSize)
                    let duration = try await asset.load(.duration).seconds
                    let formats = try await track.load(.formatDescriptions)
                    if fps > 0, fps <= 60, max(size.width, size.height) > 1920, duration.isFinite, duration > 0,
                       Double(data.count) * 8 / duration >= 5_000_000,
                       !formats.isEmpty, formats.allSatisfy({ CMFormatDescriptionGetMediaSubType($0) == kCMVideoCodecType_H264 }),
                       let session = AVAssetExportSession(asset: asset, presetName: AVAssetExportPreset1920x1080) {
                        let output = parent.appendingPathComponent("prepared.mp4")
                        try await session.export(to: output, as: .mp4)
                        let converted = try Data(contentsOf: output)
                        let convertedDuration = try await AVURLAsset(url: output).load(.duration).seconds
                        if converted.count > 0, converted.count < data.count * 4 / 5, abs(duration - convertedDuration) <= 0.12 {
                            return ((name as NSString).deletingPathExtension + ".mp4", "video/mp4", converted)
                        }
                    }
                }
            } catch { try Task.checkCancellation() }
        }
        try Task.checkCancellation()
        return (name, mimeType, data)
    }

    static func make(name: String, mimeType: String, data: Data) throws -> Attachment {
        guard !data.isEmpty else { throw BridgeFailure.emptyFile }
        return Attachment(name: name, mimeType: mimeType, data: data)
    }
}

@MainActor @Observable
final class ChatModel {
    private(set) var transcript = Transcript()
    private(set) var threadID = UUID().uuidString
    private(set) var selection: String?
    private(set) var title = "Interfrange"
    private(set) var modelName: String?
    private(set) var fusionActive = false
    private(set) var fusionRoutingActive = false
    private(set) var fusionRouteStatus: String?
    private(set) var turnMetricsStatus: String?
    private(set) var fusionStatus: FusionStatus?
    private(set) var workingSubagentCount = 0
    private var workingSubagents: Set<String> = []
    private(set) var agentName: String?
    private(set) var isTerminal = false
    var terminalURL: URL? { isTerminal ? client.terminalURL(threadID: threadID) : nil }
    var bridgeClient: BridgeClient { client }
    private(set) var opening = false
    private(set) var openingPreview: Transcript?
    @ObservationIgnored private var admissionID: String?
    @ObservationIgnored private var acknowledged = false
    @ObservationIgnored private var unconfirmed: (text: String, files: [UUID], runID: String)?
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

    enum Destination: Equatable {
        case session(id: String, title: String)
        case bot(profile: String, title: String)
        case agentThread(id: String, title: String, name: String?)
        case newAgent(id: String, name: String, project: String?)

        /// Stable destination identity (ignores mutable display titles so a title refresh
        /// during stop/redirect never invalidates the active conversation).
        var identityKey: String {
            switch self {
            case let .session(id, _): return "session:\(id)"
            case let .bot(profile, _): return "bot:\(profile)"
            case let .agentThread(id, _, _): return "agentThread:\(id)"
            case let .newAgent(id, _, project): return "newAgent:\(id):\(project ?? "")"
            }
        }

        static func == (lhs: Destination, rhs: Destination) -> Bool {
            lhs.identityKey == rhs.identityKey
        }
    }

    private let client: BridgeClient
    var bridgeHost: String { client.host }
    private let settings: SettingsModel

    enum InterfrangeConnection: Sendable {
        case connected, offline, reconnecting
    }

    /// Reachability of the PC, for the banner: quiet while connected.
    private(set) var connection: InterfrangeConnection = .connected
    private var reachable: Bool?
    private var reconnecting = false
    @ObservationIgnored private var monitorTask: Task<Void, Never>?

    private func recomputeConnection() {
        connection = reconnecting ? .reconnecting : (reachable == false ? .offline : .connected)
    }

    func noteReachable(_ ok: Bool) {
        reachable = ok
        recomputeConnection()
    }

    private func setReconnecting(_ on: Bool) {
        reconnecting = on
        recomputeConnection()
    }

    /// A quiet /health poll every ten seconds while the app is in front; paused in the background.
    func setForeground(_ foreground: Bool) {
        if foreground {
            guard monitorTask == nil else { return }
            monitorTask = Task { [weak self] in
                while !Task.isCancelled {
                    guard let self else { return }
                    do {
                        _ = try await self.client.health()
                        self.noteReachable(true)
                    } catch {
                        if !Task.isCancelled { self.noteReachable(false) }
                    }
                    try? await Task.sleep(for: .seconds(10))
                }
            }
        } else {
            monitorTask?.cancel()
            monitorTask = nil
        }
    }
    private var exists = false
    private var storedSessionID: String?
    private var remoteRunning = false
    @ObservationIgnored private var remoteTask: Task<Void, Never>?
    @ObservationIgnored private var pendingOpen: UUID?
    @ObservationIgnored private var steerExpiry: Task<Void, Never>?
    private var runTask: Task<Void, Never>?
    @ObservationIgnored private var uploadTasks: [UUID: Task<Void, Never>] = [:]
    @ObservationIgnored private var uploadStates: [UUID: Attachment.Upload] = [:]
    #if os(iOS)
    @ObservationIgnored private var liveActivity: Activity<RunActivityAttributes>?
    @ObservationIgnored private var liveActivityUpdate: Task<Void, Never>?
    @ObservationIgnored private var liveState: RunActivityAttributes.ContentState?
    #endif

    init(client: BridgeClient, settings: SettingsModel) {
        self.client = client
        self.settings = settings
        setForeground(true)
    }

    func newChat() {
        guard canChangeThread else { return }
        reset()
        settings.play(.newchat)
    }

    private func reset() {
        unconfirmed = nil
        threadID = UUID().uuidString
        title = "Interfrange"
        selection = nil
        modelName = nil
        fusionActive = false
        fusionRoutingActive = false
        fusionRouteStatus = nil
        turnMetricsStatus = nil
        openSessionID = nil
        setWorkingSubagents([])
        agentName = nil
        isTerminal = false
        exists = false
        storedSessionID = nil
        historyCursor = nil
        olderPages = 0
        remoteRunning = false
        transcript = Transcript()
        draft = ""
        uploadTasks.values.forEach { $0.cancel() }
        uploadTasks = [:]
        uploadStates = [:]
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
        defer {
            if pendingOpen == ticket {
                openingPreview = nil
                opening = false
            }
        }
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

            if case let .newAgent(id, _, project) = destination {
                let result = try await client.startAgent(id: id, project: project)
                guard pendingOpen == ticket, !Task.isCancelled else { return }
                guard let threadId = result.threadId, !threadId.isEmpty else { throw BridgeFailure.missing("an agent thread ID") }
                reset()
                threadID = threadId
                selection = "agentThread:" + threadId
                agentName = fallbackAgent
                isTerminal = result.transport == "terminal"
                modelName = fallbackAgent
                agentThreadsVersion += 1
            } else {
                if case let .session(id, _) = destination, let messages = await client.recentHistory.preview(id) {
                    guard pendingOpen == ticket, !Task.isCancelled else { return }
                    openingPreview = Transcript(items: HistoryBuilder.build(messages))
                }
                let result = try await fetch(destination, client: client)
                guard pendingOpen == ticket, !Task.isCancelled else { return }
                guard let threadId = result.threadId, !threadId.isEmpty else { throw BridgeFailure.missing("a thread ID") }
                reset()
                threadID = threadId
                selection = key
                if case .session = destination { storedSessionID = result.sessionId }
                openSessionID = result.sessionId
                historyCursor = result.historyCursor
                transcript = Transcript(items: HistoryBuilder.build(result.messages ?? []))
                transcript.reconcilePrompts(result.prompts)
                agentName = result.agent?.name ?? result.agent?.id ?? fallbackAgent
                isTerminal = result.agent?.transport == "terminal"
                modelName = result.info?["model"]?.string ?? agentName
                fusionRoutingActive = agentName == nil && result.info?["fusion_routing"]?.bool == true
                fusionActive = agentName == nil && result.info?["fusion_active"]?.bool == true
                setWorkingSubagents(result.info?["active_subagents"]?.array?.compactMap(\.string) ?? [])
                if result.running == true {
                    transcript.beginRun(at: .now)
                    remoteRunning = true
                    #if os(iOS)
                    // Reattach an activity from this run if the app was relaunched. A
                    // run started elsewhere has no authoritative start timestamp here.
                    adoptLiveActivity(thread: threadId)
                    if liveActivity == nil { startLiveActivity(title: label) }
                    #endif
                    watchRemote(destination, client: client, thread: threadId)
                }
            }
            title = label
            exists = true
            if case .bot = destination { settings.play(.bot) }
        } catch {
            if pendingOpen == ticket, !Task.isCancelled { self.error = BridgeFailure.friendly(error, host: client.host) }
        }
    }

    /// The session the open thread's history came from: tool outputs left out of it are fetched against it.
    private var openSessionID: String?

    private var historyCursor: String?
    private var olderPages = 0
    private(set) var loadingOlder = false
    var hasOlderHistory: Bool { historyCursor != nil && openSessionID != nil }

    func loadOlder() async {
        guard let session = openSessionID, let cursor = historyCursor,
              canChangeThread, !loadingOlder else { return }
        let ticket = pendingOpen
        let version = finishedRuns
        loadingOlder = true
        defer { loadingOlder = false }
        do {
            let page = try await client.open(sessionId: session, historyCursor: cursor)
            guard !Task.isCancelled, pendingOpen == ticket, session == openSessionID,
                  version == finishedRuns, canChangeThread, historyCursor == cursor else { return }
            guard page.offlineFallback != true else { throw URLError(.networkConnectionLost) }
            let older = HistoryBuilder.build(page.messages ?? [], limit: .max)
            if page.historyReset == true {
                transcript = Transcript(items: older)
                transcript.reconcilePrompts(page.prompts)
            } else {
                let existing = Set(transcript.items.map(\.id))
                transcript = Transcript(items: older.filter { !existing.contains($0.id) } + transcript.items)
            }
            olderPages = page.historyReset == true ? 0 : olderPages + 1
            historyCursor = page.historyCursor
        } catch {
            if pendingOpen == ticket && session == openSessionID {
                self.error = BridgeFailure.friendly(error, host: client.host)
            }
        }
    }

    /// A fresh first page can shift by any number of rows. Re-read the pages
    /// the user had expanded using the new cursor chain.
    private func restoreHistory(_ latest: OpenThreadResponse) async throws {
        let session = latest.sessionId ?? storedSessionID ?? openSessionID
        var pages = [latest.messages ?? []]
        var cursor = latest.historyCursor
        var seen = Set<String>()
        if let session {
            for _ in 0..<olderPages {
                guard let token = cursor, seen.insert(token).inserted else { break }
                let page = try await client.open(sessionId: session, historyCursor: token)
                try Task.checkCancellation()
                guard page.offlineFallback != true else { throw URLError(.networkConnectionLost) }
                if page.historyReset == true { pages.removeAll() }
                pages.append(page.messages ?? [])
                cursor = page.historyCursor
                if page.historyReset == true { break }
            }
        }
        try Task.checkCancellation()
        olderPages = pages.count - 1
        openSessionID = session
        historyCursor = cursor
        transcript = Transcript(items: HistoryBuilder.build(Array(pages.reversed().joined()), limit: session == nil ? 200 : .max))
    }

    /// A tool output the history marked pending, fetched when its entry opens.
    func toolOutput(_ toolCallId: String) async -> String? {
        guard let session = openSessionID else { return nil }
        return await client.toolResult(sessionId: session, toolCallId: toolCallId)
    }

    private func fetch(_ destination: Destination, client: BridgeClient, statusOnly: Bool = false, admission: String? = nil) async throws -> OpenThreadResponse {
        switch destination {
        case let .session(id, _), let .agentThread(id, _, _): return try await client.open(sessionId: id, statusOnly: statusOnly, admissionID: admission)
        case let .bot(profile, _): return try await client.openBot(profile: profile, statusOnly: statusOnly)
        case .newAgent: throw BridgeFailure.invalidResponse
        }
    }

    /// Pick up a run started on another device without reopening or clearing the draft.
    func refreshRemoteActivity() async {
        guard canChangeThread, !loadingOlder else { return }
        let thread = threadID
        let version = finishedRuns
        guard let destination = await resolveDestination(thread: thread),
              thread == threadID, canChangeThread,
              let status = try? await fetch(destination, client: client, statusOnly: true),
              !Task.isCancelled, thread == threadID, version == finishedRuns,
              canChangeThread, !loadingOlder, status.running == true else { return }
        transcript.reconcilePrompts(status.prompts)
        transcript.beginRun(at: .now)
        remoteRunning = true
        watchRemote(destination, client: client, thread: thread)
    }

    private func watchRemote(_ destination: Destination, client: BridgeClient, thread: String, admission: String? = nil) {
        remoteTask?.cancel()
        remoteTask = Task { [weak self] in
            var failures = 0
            while !Task.isCancelled {
                let delay = failures == 0 ? Duration.seconds(3) : Reconnect.backoff[failures - 1]
                try? await Task.sleep(for: delay)
                guard !Task.isCancelled, let self, self.threadID == thread else { return }
                do {
                    // Running state only: the whole history is read once, when the reply has finished.
                    let result = try await self.fetch(destination, client: client, statusOnly: true, admission: admission)
                    guard !Task.isCancelled else { return }
                    self.transcript.reconcilePrompts(result.prompts)
                    if let model = result.info?["model"]?.string { self.modelName = model }
                    self.fusionRoutingActive = self.agentName == nil && result.info?["fusion_routing"]?.bool == true
                    self.fusionActive = self.agentName == nil && result.info?["fusion_active"]?.bool == true
                    self.setWorkingSubagents(result.info?["active_subagents"]?.array?.compactMap(\.string) ?? [])
                    if result.running != true {
                        let finished = try await self.fetch(destination, client: client)
                        guard !Task.isCancelled, self.threadID == thread else { return }
                        if finished.offlineFallback == true { throw URLError(.networkConnectionLost) }
                        if finished.running == true {
                            self.transcript.reconcilePrompts(finished.prompts)
                            failures = 0
                            continue
                        }
                        try await self.restoreHistory(finished)
                        self.remoteRunning = false
                        #if os(iOS)
                        // Polling only tells us the run stopped, not whether it succeeded.
                        self.endLiveActivity(phase: .stopped)
                        #endif
                        self.lastSteer = nil
                        self.finishedRuns += 1
                        return
                    }
                    failures = 0
                } catch {
                    guard !Task.isCancelled, self.threadID == thread else { return }
                    if failures < Reconnect.backoff.count {
                        failures += 1
                        continue
                    }
                    self.remoteRunning = false
                    self.transcript.endRun(at: .now)
                    self.setWorkingSubagents([])
                    let message = BridgeFailure.friendly(error, host: client.host)
                    self.error = message
                    #if os(iOS)
                    self.endLiveActivity(phase: .failed, detail: String(message.prefix(60)))
                    #endif
                    return
                }
            }
        }
    }

    func add(_ attachment: Attachment) {
        if attachments.count >= Attachment.maxCount {
            error = "You can attach up to \(Attachment.maxCount) files at a time."
            return
        }
        attachments.append(attachment)
        error = nil
    }

    func toggleOriginal(_ attachment: Attachment) {
        guard !completing, !isRunning, let index = attachments.firstIndex(where: { $0.id == attachment.id }) else { return }
        uploadTasks[attachment.id]?.cancel()
        uploadTasks[attachment.id] = nil
        uploadStates[attachment.id] = nil
        var replacement = Attachment(name: attachment.name, mimeType: attachment.mimeType, data: attachment.data)
        replacement.sendOriginal = !attachment.sendOriginal
        attachments[index] = replacement
    }

    func remove(_ attachment: Attachment) {
        uploadTasks[attachment.id]?.cancel()
        uploadTasks[attachment.id] = nil
        uploadStates[attachment.id] = nil
        attachments.removeAll { $0.id == attachment.id }
    }

    /// Retries a failed upload (chip tap).
    func retryUpload(_ attachment: Attachment) {
        queueUpload(attachment)
    }

    private func setUpload(_ id: UUID, _ state: Attachment.Upload, forThread originatingThread: String) {
        guard threadID == originatingThread else { return }
        guard let index = attachments.firstIndex(where: { $0.id == id }) else { return }
        uploadStates[id] = state
        attachments[index].upload = state
    }

    private func queueUpload(_ attachment: Attachment) {
        let originatingThread = threadID
        uploadTasks[attachment.id]?.cancel()
        setUpload(attachment.id, .uploading, forThread: originatingThread)
        uploadTasks[attachment.id] = Task {
            do {
                let payload = try await attachment.prepare()
                let id = try await client.upload(name: payload.name, mimeType: payload.mime, data: payload.data)
                try Task.checkCancellation()
                setUpload(attachment.id, .ready(id, .now, name: payload.name, mime: payload.mime), forThread: originatingThread)
            } catch is CancellationError {
                setUpload(attachment.id, .uploading, forThread: originatingThread)
            } catch {
                setUpload(attachment.id, .failed(BridgeFailure.friendly(error, host: client.host)), forThread: originatingThread)
            }
            uploadTasks[attachment.id] = nil
        }
    }

    /// Waits for eager uploads bound to `originatingThread`; throws if any upload fails or the conversation changed.
    private func ensureUploaded(_ files: inout [Attachment], forThread originatingThread: String) async throws {
        for index in files.indices {
            let fileId = files[index].id
            _ = await uploadTasks[fileId]?.value
            guard threadID == originatingThread else { throw CancellationError() }
            if let latest = uploadStates[fileId] {
                files[index].upload = latest
            }
            switch files[index].upload {
            case let .failed(message):
                throw BridgeFailure.failed(message)
            case let .ready(_, at, _, _) where Date().timeIntervalSince(at) < Attachment.uploadTTL:
                continue
            default:
                queueUpload(files[index])
                _ = await uploadTasks[fileId]?.value
                guard threadID == originatingThread else { throw CancellationError() }
                if case let .failed(message) = uploadStates[fileId] { throw BridgeFailure.failed(message) }
                guard let ready = uploadStates[fileId], case .ready = ready else { throw CancellationError() }
                files[index].upload = ready
            }
        }
    }

    func send() async {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !stopping, !steering, !opening, !completing else { return }
        if isRunning {
            if lastSteer != nil, attachments.isEmpty { await redirect(); return }
            guard attachments.isEmpty else { error = "Files can be sent once the reply has finished."; return }
            guard !text.isEmpty else { return }
            if agentName == nil { await steer(text); return }
            // A coding agent has no way to read a note mid-turn: stop it, then send this as the next turn.
            guard await stop(), !isRunning else { return }
        }
        guard !text.isEmpty || !attachments.isEmpty else { return }
        guard attachments.isEmpty || agentName == nil else { error = "Coding agents do not accept attachments yet."; return }
        draft = ""
        suggestions = []
        if attachments.isEmpty, text.hasPrefix("/") {
            await slash(text)
        } else {
            let originatingThread = threadID
            var files = attachments
            attachments = []
            do {
                try await ensureUploaded(&files, forThread: originatingThread)
            } catch is CancellationError {
                return
            } catch let failure {
                guard threadID == originatingThread else { return }
                attachments = files
                if draft.isEmpty { draft = text }
                self.error = BridgeFailure.friendly(failure, host: client.host)
                return
            }
            guard threadID == originatingThread else { return }
            startRun(text, files: files)
        }
    }

    func sendGeneratedPrompt(_ text: String) {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard canChangeThread, !text.isEmpty else { return }
        startRun(text, files: [])
    }

    /// Where this thread can be reopened, or nil for a chat the bridge has never seen.
    private func currentDestination() -> Destination? {
        guard let selection else { return nil }
        if selection.hasPrefix("session:") { return .session(id: String(selection.dropFirst("session:".count)), title: title) }
        if selection.hasPrefix("bot:") { return .bot(profile: String(selection.dropFirst("bot:".count)), title: title) }
        if selection.hasPrefix("agentThread:") { return .agentThread(id: String(selection.dropFirst("agentThread:".count)), title: title, name: agentName) }
        return nil
    }

    /// A chat started here has no selection until it is reopened from history, but its
    /// Hermes session exists once the run began: find it the way updateTitle does.
    private func resolveDestination(thread: String) async -> Destination? {
        if let destination = currentDestination() { return destination }
        guard exists, agentName == nil else { return nil }
        if let storedSessionID { return .session(id: storedSessionID, title: title) }
        guard let result = try? await client.threads(), threadID == thread,
              let found = result.threads?.first(where: { $0.threadId == thread })?.sessionId else { return nil }
        storedSessionID = found
        return .session(id: found, title: title)
    }

    /// The stream died but the bridge keeps the turn: retry the same open call with backoff,
    /// then either reattach (watchRemote polls it to completion like the open path) or take
    /// the finished transcript. Runs inside the run task, so Stop and thread-switching cancel
    /// it through the existing fields. No Done/Failed live activity while retrying.
    private func resumeRun(thread: String) async {
        setReconnecting(true)
        defer { setReconnecting(false) }
        for wait in Reconnect.backoff {
            try? await Task.sleep(for: wait)
            if Task.isCancelled { return }
            guard let destination = await resolveDestination(thread: thread) else { continue }
            if Task.isCancelled { return }
            if case let .session(sessionID, _) = destination, let admissionID {
                guard let status = try? await client.open(sessionId: sessionID, statusOnly: true, admissionID: admissionID),
                      !Task.isCancelled, threadID == thread else { continue }
                if status.running == true {
                    noteReachable(true)
                    transcript.reconcilePrompts(status.prompts)
                    remoteRunning = true
                    watchRemote(destination, client: client, thread: thread, admission: admissionID)
                    return
                }
            }
            guard let result = try? await fetch(destination, client: client), result.offlineFallback != true else { continue }
            if threadID != thread { return }
            noteReachable(true)
            let messages = result.messages ?? []
            // A still-running thread may have nothing stored: keep the bubbles on screen.
            if Reconnect.shouldReplaceTranscript(running: result.running == true, messageCount: messages.count) {
                do {
                    try await restoreHistory(result)
                } catch {
                    continue
                }
            }
            transcript.reconcilePrompts(result.prompts)
            if result.running == true {
                transcript.beginRun(at: .now)
                remoteRunning = true
                watchRemote(destination, client: client, thread: thread)
            }
            return
        }
        noteReachable(false)
        apply(.runError(BridgeFailure.friendly(URLError(.networkConnectionLost), host: client.host)))
    }

    private func startRun(_ text: String, files: [Attachment]) {
        error = nil
        fusionRouteStatus = nil
        turnMetricsStatus = nil
        if title == "Interfrange", !text.isEmpty { title = String(text.prefix(55)) }
        admissionID = nil
        acknowledged = false
        // A dropped acknowledgement may hide an accepted turn. The gateway deduplicates
        // a retry by thread and run ID, including when the upload URLs have expired.
        let fileIDs = files.map(\.id)
        let runID: String
        if let retry = unconfirmed, retry.text == text, retry.files == fileIDs {
            runID = retry.runID
        } else {
            runID = UUID().uuidString
            transcript.appendUser(text, files: files.map(\.name))
        }
        unconfirmed = nil
        transcript.beginRun(at: .now)
        settings.play(.send)
        SettingsModel.haptic()
        let id = threadID

        runTask = Task {
            defer {
                runTask = nil
                lastSteer = nil
                // A handed-off run is ended by watchRemote instead: no endRun here,
                // no Done live activity for a reply that is still being written.
                if !remoteRunning {
                    setWorkingSubagents([])
                    transcript.endRun(at: .now)
                    #if os(iOS)
                    // A terminal stream event already ended successful activities. If the
                    // stream vanished without one, do not present it as a success.
                    endLiveActivity(phase: .stopped)
                    #endif
                    finishedRuns += 1
                }
            }
            do {
                let content = try await upload(files: files, text: text, client: client)
                try Task.checkCancellation()
                exists = true
                try await client.run(threadId: id, runID: runID, content: content) { [weak self] in self?.apply($0) }
            } catch {
                guard !Task.isCancelled else { return }
                if acknowledged, Reconnect.isTransportFailure(error), currentDestination() != nil || (exists && agentName == nil) {
                    await resumeRun(thread: id)
                } else {
                    if !acknowledged && agentName == nil {
                        unconfirmed = (text, fileIDs, runID)
                    }
                    if !acknowledged && draft.isEmpty && attachments.isEmpty {
                        draft = text
                        attachments = files
                        let message = BridgeFailure.friendly(error, host: client.host)
                        self.error = message
                        settings.play(.error)
                        #if os(iOS)
                        endLiveActivity(phase: .failed, detail: String(message.prefix(60)))
                        #endif
                    } else {
                        apply(.runError(BridgeFailure.friendly(error, host: client.host)))
                    }
                }
            }
        }
    }

    private func upload(files: [Attachment], text: String, client: BridgeClient) async throws -> JSONValue {
        guard !files.isEmpty else { return .string(text) }
        var parts: [JSONValue] = []
        if !text.isEmpty { parts.append(.object(["type": .string("text"), "text": .string(text)])) }
        for file in files {
            try Task.checkCancellation()
            let id: String
            let name: String
            let mime: String
            switch file.upload {
            case let .ready(uploadId, at, uploadedName, uploadedMime) where Date().timeIntervalSince(at) < Attachment.uploadTTL:
                id = uploadId
                name = uploadedName
                mime = uploadedMime
            default:
                let payload = try await file.prepare()
                name = payload.name
                mime = payload.mime
                id = try await client.upload(name: name, mimeType: mime, data: payload.data)
            }
            let source: [String: JSONValue] = [
                "type": .string("url"), "value": .string("upload:" + id), "mimeType": .string(mime)
            ]
            let part: [String: JSONValue] = [
                "type": .string(mime.hasPrefix("image/") ? "image" : "document"),
                "source": .object(source), "metadata": .object(["filename": .string(name)])
            ]
            parts.append(.object(part))
        }
        return .array(parts)
    }

    private func apply(_ event: RunEvent) {
        if case let .custom(name, value) = event, name == "hermes.subagent",
           let id = value?["id"]?.string {
            if value?["phase"]?.string == "running" { workingSubagents.insert(id) }
            if value?["phase"]?.string == "finished" { workingSubagents.remove(id) }
            workingSubagentCount = workingSubagents.count
        }
        if case let .custom(name, value) = event, name == "hermes.fusion", agentName == nil {
            fusionActive = fusionRoutingActive || value?["active"]?.bool == true
        }
        if case let .custom(name, value) = event, name == "hermes.fusion.route", agentName == nil {
            fusionRoutingActive = true
            fusionActive = true
            let name = ModelNames.pretty(value?["model"]?.string)
            switch value?["reason"]?.string {
            case "unavailable": fusionRouteStatus = "\(name) · router unavailable"
            case "uncertain": fusionRouteStatus = "\(name) · unsure, using lead"
            case "private": fusionRouteStatus = "\(name) · using lead"
            case "context": fusionRouteStatus = "\(name) · context unavailable"
            default: fusionRouteStatus = "Routed to \(name)"
            }
        }
        if case let .custom(name, value) = event, name == "hermes.turn.metrics" {
            let ms = Int(value?["durationMs"]?.number ?? 0)
            let model = value?["model"]?.string
            let cachePct = value?["cacheHitPct"]?.number.map { Int($0) }
            var parts: [String] = []
            if ms > 0 { parts.append(ms < 1000 ? "\(ms)ms" : String(format: "%.1fs", Double(ms) / 1000.0)) }
            if let model, !model.isEmpty { parts.append(ModelNames.pretty(model)) }
            if let cachePct { parts.append("\(cachePct)% cache") }
            turnMetricsStatus = parts.isEmpty ? nil : parts.joined(separator: " · ")
        }
        let heard = transcript.heardReply
        let lastID = transcript.items.last?.id
        if case let .runStarted(id) = event {
            acknowledged = true
            admissionID = id
        }
        transcript.apply(event, at: .now)
        #if os(iOS)
        switch event {
        case .runStarted:
            if !stopping { startLiveActivity(title: title) }
        case let .toolStart(_, name) where !name.hasPrefix("hermes_prompt_"):
            let tool = name.hasPrefix("hermes_") ? String(name.dropFirst("hermes_".count)) : name
            updateLiveActivity(phase: .tool, detail: tool.isEmpty ? nil : tool.replacingOccurrences(of: "_", with: " "))
        case .toolEnd:
            if transcript.items.last?.id != lastID, case let .prompt(prompt) = transcript.items.last?.content {
                let approval = prompt.kind == .approval
                updateLiveActivity(
                    phase: approval ? .approval : .question,
                    alert: AlertConfiguration(
                        title: "Interfrange",
                        body: "\(liveState?.title ?? title) \(approval ? "needs your approval" : "has a question")",
                        sound: .default
                    )
                )
            }
        case .toolResult, .reasoningStart:
            updateLiveActivity(phase: .thinking)
        case .textStart:
            updateLiveActivity(phase: .replying)
        case let .custom(name, _) where name == "hermes.request.settled":
            updateLiveActivity(phase: .thinking)
        case .runFinished:
            endLiveActivity(phase: .done)
        case let .runError(message):
            endLiveActivity(phase: .failed, detail: String(message.prefix(60)))
        default:
            break
        }
        #endif
        if transcript.heardReply, !heard { settings.play(.receive, volume: 0.15) }
        switch event {
        case .toolEnd:
            if transcript.items.last?.id != lastID, case .prompt = transcript.items.last?.content { settings.play(.attention) }
        case .runFinished: settings.play(.done, volume: 0.15)
        case .runError: settings.play(.error)
        default: break
        }
    }

    private func setWorkingSubagents(_ ids: [String]) {
        workingSubagents = Set(ids)
        workingSubagentCount = workingSubagents.count
    }

    private func steer(_ text: String) async {
        let id = threadID
        steering = true
        error = nil
        draft = ""
        let item = transcript.appendUser(text)
        defer { steering = false }
        do {
            let response = try await client.steer(threadId: id, text: text)
            guard response.status == "queued" else {
                throw BridgeFailure.badStatus(200, response.reason ?? "This turn cannot take a note. Stop it, then send again.")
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
            self.error = BridgeFailure.friendly(error, host: client.host)
        }
    }

    private func redirect() async {
        guard let note = lastSteer else { return }
        let originatingThread = threadID
        let originatingDestination = currentDestination()
        let replacement = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard await stop(),
              !isRunning,
              threadID == originatingThread,
              currentDestination() == originatingDestination else { return }
        lastSteer = nil
        transcript.removeUser(id: note.itemID)
        draft = ""
        startRun(replacement.isEmpty ? note.text : replacement, files: [])
    }

    /// Confirms the active turn is idle via an authoritative online statusOnly read before allowing a replacement send.
    private func confirmIdle(
        forThread originatingThread: String,
        destination originatingDestination: Destination?,
        finishedRuns originatingFinishedRuns: Int
    ) async -> Bool {
        // Missing destination or offline status cannot prove idle.
        guard let destination = originatingDestination,
              threadID == originatingThread,
              currentDestination() == destination else { return false }
        for attempt in 0..<8 {
            if attempt > 0 { try? await Task.sleep(for: .milliseconds(250)) }
            guard threadID == originatingThread,
                  currentDestination() == destination,
                  finishedRuns == originatingFinishedRuns else { return false }
            if let status = try? await fetch(destination, client: client, statusOnly: true),
               threadID == originatingThread,
               currentDestination() == destination,
               finishedRuns == originatingFinishedRuns,
               status.offlineFallback != true,
               status.running == false {
                return true
            }
        }
        return false
    }

    @discardableResult
    func stop() async -> Bool {
        guard isRunning, !stopping else { return false }
        let originatingThread = threadID
        let originatingDestination = currentDestination()
        stopping = true
        #if os(iOS)
        endLiveActivity(phase: .stopped)
        #endif
        defer { stopping = false }
        settings.play(.stop)
        steerExpiry?.cancel()
        do { try await client.interrupt(threadId: originatingThread) }
        catch {
            self.error = BridgeFailure.friendly(error, host: client.host)
            return false
        }
        guard threadID == originatingThread, currentDestination() == originatingDestination else { return false }
        let task = runTask
        task?.cancel()
        remoteTask?.cancel()
        await task?.value
        guard threadID == originatingThread, currentDestination() == originatingDestination else { return false }
        if remoteRunning {
            setWorkingSubagents([])
            remoteRunning = false
            transcript.endRun(at: .now)
            finishedRuns += 1
        }
        let expectedFinished = finishedRuns
        let confirmed = await confirmIdle(
            forThread: originatingThread,
            destination: originatingDestination,
            finishedRuns: expectedFinished
        )
        if confirmed {
            lastSteer = nil
        }
        return confirmed
    }

    func dispose() {
        #if os(iOS)
        endLiveActivity(phase: .stopped)
        #endif
        pendingOpen = nil
        openingPreview = nil
        opening = false
        monitorTask?.cancel()
        monitorTask = nil
        remoteTask?.cancel()
        runTask?.cancel()
        steerExpiry?.cancel()
        uploadTasks.values.forEach { $0.cancel() }
        uploadTasks = [:]
    }

    func applyRenamedTitle(_ title: String, sessionID: String) {
        if selection == "session:" + sessionID || storedSessionID == sessionID { self.title = title }
    }

    func updateTitle(from rows: [SessionSummary]) async {
        let thread = threadID
        if storedSessionID == nil, selection == nil, exists,
           let result = try? await client.threads(), threadID == thread {
            storedSessionID = result.threads?.first { $0.threadId == thread }?.sessionId
        }
        guard threadID == thread, let storedSessionID,
              let title = rows.first(where: { $0.id == storedSessionID })?.title, !title.isEmpty else { return }
        self.title = title
        #if os(iOS)
        mutateLiveActivity { $0.title = title }
        #endif
    }

    func respond(_ prompt: Prompt, value: String) async {
        let answer = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !answer.isEmpty, prompt.isOpen, responding.insert(prompt.promptId).inserted else { return }
        promptErrors[prompt.promptId] = nil
        defer { responding.remove(prompt.promptId) }
        SettingsModel.haptic()
        do {
            try await client.respond(threadId: threadID, prompt: prompt, value: answer)
            let status: String
            if prompt.kind == .approval {
                let label = prompt.choices.first { $0.value == answer }?.label.lowercased() ?? answer
                status = answer == "deny" ? "denied" : "approved — \(label)"
            } else { status = "answered — \(answer)" }
            transcript.settlePrompt(prompt.promptId, generation: prompt.generation, answer: status)
            #if os(iOS)
            updateLiveActivity(phase: .thinking)
            #endif
        } catch {
            let message = BridgeFailure.friendly(error, host: client.host)
            if message.localizedCaseInsensitiveContains("stale") || message.localizedCaseInsensitiveContains("expired") {
                transcript.settlePrompt(prompt.promptId, generation: prompt.generation, answer: "This request has expired.")
                #if os(iOS)
                updateLiveActivity(phase: .thinking)
                #endif
            } else { promptErrors[prompt.promptId] = message }
        }
    }

    func loadCurrentModel() async {
        guard modelName == nil, !exists else { return }
        let thread = threadID
        let response: ModelOptionsResponse? = try? await client.rpc("model.options", params: [:])
        guard !Task.isCancelled, threadID == thread, modelName == nil else { return }
        modelName = response?.model
    }

    func loadModels(refresh: Bool = false) async {
        guard !loadingModels else { return }
        let thread = threadID
        loadingModels = true
        error = nil
        modelProviders = []
        fusionStatus = nil
        defer { loadingModels = false }
        do {
            let response: ModelOptionsResponse?
            if exists {
                response = try await client.models(threadId: threadID, refresh: refresh)
            } else {
                response = try await client.rpc("model.options", params: refresh ? ["refresh": .bool(true)] : [:], timeoutMs: refresh ? 180_000 : nil)
            }
            guard !Task.isCancelled, threadID == thread else { return }
            modelProviders = response?.providers ?? []
            if modelName == nil { modelName = response?.model }
            if agentName == nil {
                let status = try? await client.fusionStatus()
                guard !Task.isCancelled, threadID == thread else { return }
                fusionStatus = status
            }
        } catch {
            if !Task.isCancelled, threadID == thread { self.error = BridgeFailure.friendly(error, host: client.host) }
        }
    }

    func selectModel(_ model: String, provider: String?) async {
        guard !isRunning, !completing else { return }
        completing = true
        error = nil
        defer { completing = false }
        do {
            let result = try await client.setModel(threadId: threadID, model: model, provider: provider)
            modelName = result.info?["model"]?.string ?? model
            fusionRoutingActive = false
            fusionActive = false
            fusionRouteStatus = nil
            exists = true
            showModels = false
            settings.play(.model)
        } catch { self.error = BridgeFailure.friendly(error, host: client.host) }
    }

    func enableFusion(lead: FusionModel, sidekick: FusionModel) async {
        guard !isRunning, !completing else { return }
        completing = true
        error = nil
        defer { completing = false }
        do {
            try await client.enableFusion(threadId: threadID, lead: lead, sidekick: sidekick)
            modelName = lead.model
            fusionRoutingActive = true
            fusionActive = true
            fusionRouteStatus = nil
            exists = true
            showModels = false
            error = nil
            settings.play(.model)
        } catch { self.error = BridgeFailure.friendly(error, host: client.host) }
    }

    func completeSlash(_ text: String) async {
        suggestions = []
        guard text.hasPrefix("/"), !text.contains("\n"), !isRunning else { return }
        do {
            try await Task.sleep(for: .milliseconds(140))
            let result: SlashCompletions? = try await client.rpc("complete.slash", params: ["text": .string(text)], threadId: exists && agentName == nil ? threadID : nil)
            guard !Task.isCancelled, draft == text else { return }
            suggestions = Array((result?.items ?? []).filter { $0.text?.isEmpty == false }.prefix(6))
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
            showModels = true
            return
        }
        guard agentName == nil else { transcript.appendNote("Hermes slash commands are unavailable for coding agents.", isError: true); return }
        completing = true
        defer { completing = false }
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
        } catch { transcript.appendNote(BridgeFailure.friendly(error, host: client.host), isError: true) }
    }

    /// Resolve a Live Activity link without treating a client thread handle as a Hermes session id.
    func openActivity(thread: String, selection: String?) async {
        if thread == threadID { return }
        guard canChangeThread else {
            error = "Finish or stop the current reply before opening another conversation."
            return
        }
        let destination: Destination
        if let selection, selection.hasPrefix("bot:") {
            destination = .bot(profile: String(selection.dropFirst(4)), title: "Conversation")
        } else if let selection, selection.hasPrefix("agentThread:") {
            destination = .agentThread(id: String(selection.dropFirst(12)), title: "Conversation", name: nil)
        } else if let selection, selection.hasPrefix("session:") {
            destination = .session(id: String(selection.dropFirst(8)), title: "Conversation")
        } else if let resolved = await resolveDestination(thread: thread) {
            destination = resolved
        } else {
            error = "That conversation is no longer available."
            return
        }
        await open(destination)
    }

    #if os(iOS)
    private func adoptLiveActivity(thread: String) {
        guard liveActivity == nil else { return }
        guard let activity = Activity<RunActivityAttributes>.activities.first(where: {
            $0.attributes.threadID == thread && $0.activityState == .active && $0.content.state.endedAt == nil
        }) else { return }
        liveActivity = activity
        liveState = activity.content.state
    }

    private func startLiveActivity(title: String) {
        adoptLiveActivity(thread: threadID)
        guard liveActivity == nil, ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        let experimental = UserDefaults.standard.bool(forKey: "frangeExperimentalUI")
        let state = RunActivityAttributes.ContentState(phase: .thinking, detail: nil, title: experimental ? "Interfrange" : String(title.prefix(100)), endedAt: nil)
        liveState = state
        let attributes = RunActivityAttributes(startedAt: .now, agent: agentName, experimentalUI: experimental, threadID: threadID, selection: selection)
        liveActivity = try? Activity.request(
            attributes: attributes,
            content: ActivityContent(state: state, staleDate: experimental ? .now.addingTimeInterval(8 * 60 * 60) : nil),
            pushType: nil
        )
    }

    /// Applies a mutation and pushes an update only when the state actually changed (keeps streaming cheap).
    private func mutateLiveActivity(_ mutate: (inout RunActivityAttributes.ContentState) -> Void, alert: AlertConfiguration? = nil) {
        guard let activity = liveActivity, var state = liveState else { return }
        mutate(&state)
        if activity.attributes.experimentalUI == true { state.detail = nil; state.title = "Interfrange" }
        guard state != liveState || alert != nil else { return }
        liveState = state
        let previous = liveActivityUpdate
        let content = ActivityContent(state: state, staleDate: activity.attributes.experimentalUI == true ? .now.addingTimeInterval(8 * 60 * 60) : nil)
        let id = activity.id
        liveActivityUpdate = Task.detached {
            await previous?.value
            for running in Activity<RunActivityAttributes>.activities where running.id == id {
                await running.update(content, alertConfiguration: alert)
            }
        }
    }

    private func updateLiveActivity(phase: RunActivityAttributes.ContentState.Phase, detail: String? = nil, alert: AlertConfiguration? = nil) {
        mutateLiveActivity({ state in
            state.phase = phase
            state.detail = detail
            state.endedAt = nil
        }, alert: alert)
    }

    /// Pushes one final content state and dismisses: 4 min for done/failed, immediate for stopped.
    private func endLiveActivity(phase: RunActivityAttributes.ContentState.Phase, detail: String? = nil) {
        guard let activity = liveActivity else { return }
        var state = liveState ?? RunActivityAttributes.ContentState(phase: .thinking, detail: nil, title: String(title.prefix(100)), endedAt: nil)
        state.phase = phase
        state.detail = detail
        if activity.attributes.experimentalUI == true { state.detail = nil; state.title = "Interfrange" }
        state.endedAt = .now
        liveState = nil
        let previous = liveActivityUpdate
        liveActivity = nil
        liveActivityUpdate = nil
        let content = ActivityContent(state: state, staleDate: nil)
        let dismissal: ActivityUIDismissalPolicy = phase == .stopped ? .immediate : .after(.now + 4 * 60)
        let id = activity.id
        Task.detached {
            await previous?.value
            for running in Activity<RunActivityAttributes>.activities where running.id == id {
                await running.end(content, dismissalPolicy: dismissal)
            }
        }
    }
    #endif
}
