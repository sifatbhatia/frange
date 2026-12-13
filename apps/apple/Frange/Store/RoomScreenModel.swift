import Foundation
import FrangeKit
import Observation

struct PendingRoomAttachment: Identifiable, Equatable {
    let id = UUID().uuidString
    let name: String
    let mime: String
    let dataBase64: String
    let sizeLabel: String
}

/**
 * Screen state for one room. Rows from the immutable event log are merged by their stable
 * projection id; approval rows are a projection of current driver state and are replaced wholesale.
 */
@MainActor @Observable
final class RoomScreenModel {
    let roomID: String

    private(set) var room: RoomSummary
    private(set) var context: RoomContext?
    private(set) var driver: RoomDriverStatus?
    private(set) var rows: [RoomTranscriptRow] = []
    private(set) var presence: [RoomPresenceEntry] = []
    private(set) var typingIndicators: [RoomTypingIndicator] = []
    private(set) var pendingActions: [[String: JSONValue]] = []
    private(set) var paging: RoomPaging?
    private(set) var opening = false
    private(set) var loadingOlder = false
    private(set) var hasOlder = false
    private(set) var sending = false
    private(set) var stopping = false
    private(set) var retryingTasks: Set<String> = []
    private(set) var continuingDiscussions: Set<String> = []
    private(set) var continuedDiscussions: Set<String> = []
    private(set) var respondingApprovals: Set<String> = []
    private(set) var approvalAnswers: [String: String] = [:]
    private(set) var approvalErrors: [String: String] = [:]
    private(set) var changeEvents = false
    var draft = ""
    private(set) var pendingAttachments: [PendingRoomAttachment] = []
    private(set) var error: String?

    func addAttachment(name: String, mime: String, data: Data) {
        guard !data.isEmpty else { return }
        if data.count > 15 * 1024 * 1024 {
            error = "\(name) is over 15 MB."
            return
        }
        let label: String
        if data.count < 1024 {
            label = "\(data.count) B"
        } else if data.count < 1024 * 1024 {
            label = "\(data.count / 1024) KB"
        } else {
            label = String(format: "%.1f MB", Double(data.count) / (1024.0 * 1024.0))
        }
        let cleanMime = mime.trimmingCharacters(in: .whitespacesAndNewlines)
        pendingAttachments.append(PendingRoomAttachment(
            name: name,
            mime: cleanMime.isEmpty ? "application/octet-stream" : cleanMime,
            dataBase64: data.base64EncodedString(),
            sizeLabel: label
        ))
    }

    func removeAttachment(_ id: String) {
        pendingAttachments.removeAll { $0.id == id }
    }

    var running: Bool {
        room.state == "running" || room.state == "blocked" || !presence.isEmpty
    }

    var memberCount: Int {
        room.members?.count ?? room.memberCount
    }

    var host: String { api.host }

    private let api: RoomsClient
    private let settings: SettingsModel
    private var started = false
    private var opened = false
    private var cursorSeq: Int64 = 0
    private var oldestEventSeq: Int64?
    private var actionsFingerprint = ""
    private var logRows: [String: RoomTranscriptRow] = [:]
    private var logOrder: [String] = []
    private var approvalRows: [RoomTranscriptRow] = []
    private var jobs: [Task<Void, Never>] = []
    private var revealTask: Task<Void, Never>?
    private var cadence = RoomCadenceQueue()
    private var refreshing = false
    private var refreshQueued = false
    private var queuedForceRows = false

    init(api: RoomsClient, initialRoom: RoomSummary, settings: SettingsModel) {
        self.api = api
        self.room = initialRoom
        self.roomID = initialRoom.stableId
        self.settings = settings
    }

    func start() {
        guard !started, !roomID.isEmpty else { return }
        started = true
        jobs.append(Task { [weak self] in
            guard let self else { return }
            await self.openInitial()
        })
        jobs.append(Task { [weak self] in
            guard let self else { return }
            await self.pollLoop()
        })
        jobs.append(Task { [weak self] in
            guard let self else { return }
            await self.eventLoop()
        })
    }

    func setReducedMotion(_ reduced: Bool) {
        cadence.reducedMotion = reduced
    }

    func close() {
        revealTask?.cancel()
        revealTask = nil
        jobs.forEach { $0.cancel() }
        jobs.removeAll()
        // Allow start() to run again on the same instance (Windows RoomViewModel.Close parity).
        started = false
    }

    private func openInitial() async {
        guard !opening else { return }
        opening = true
        defer { opening = false }
        do {
            let response = try await api.open(roomId: roomID, limit: 100)
            try Task.checkCancellation()
            applyMeta(response)
            replaceRows(response.rows ?? [])
            cursorSeq = response.paging?.cursor ?? response.paging?.latestSeq ?? response.room?.latestSeq ?? 0
            oldestEventSeq = response.paging?.oldestSeq
            hasOlder = response.paging?.hasOlder == true
            actionsFingerprint = fingerprint(response.pendingActions)
            opened = true
            error = nil
        } catch is CancellationError {
        } catch {
            self.error = BridgeFailure.friendly(error, host: api.host)
        }
    }

    private func pollLoop() async {
        var idleTicks = 0
        while !Task.isCancelled {
            do { try await Task.sleep(for: .seconds(3)) } catch { return }
            if Task.isCancelled { return }
            if !opened {
                // The first open can race a bridge/gateway reconnect. Keep retrying quietly;
                // the opening flag prevents overlapping initial reads.
                if !opening { await openInitial() }
                continue
            }
            let active = running || !pendingActions.isEmpty
            idleTicks = active ? 0 : idleTicks + 1
            // Active rooms are polled every tick. Idle rooms keep a slower backstop in case the
            // invalidation stream is down (or the gateway does not emit groups.changed).
            let idleDue = idleTicks >= (changeEvents ? 5 : 3)
            if active || idleDue {
                if idleDue { idleTicks = 0 }
                await refreshNow()
            }
        }
    }

    private func eventLoop() async {
        while !Task.isCancelled {
            do {
                try await api.events { [weak self] change in
                    guard let self else { return }
                    let ids = change.roomIds
                    if ids == nil || ids?.contains(self.roomID) == true {
                        await self.refreshNow(forceRows: true)
                    }
                }
                try await Task.sleep(for: .milliseconds(1500))
            } catch is CancellationError {
                return
            } catch {
                // A bridge without a stream-capable gateway connection answers 4xx; retrying that
                // forever would only leak sockets. Transport failures get the quiet backoff below.
                if case let RoomsClientError.badStatus(status, _) = error, (400..<500).contains(status) { return }
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }

    private func fingerprint(_ actions: [[String: JSONValue]]?) -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        guard let data = try? encoder.encode(actions ?? []) else { return "" }
        return String(decoding: data, as: UTF8.self)
    }

    private func applyMeta(_ response: RoomOpenResponse) {
        if let value = response.room { room = value }
        if let value = response.context { context = value }
        if let value = response.driver { driver = value }
        if let value = response.changeEvents { changeEvents = value }
        if let value = response.paging { paging = value }
        if let value = response.presence { presence = value }
        if let value = response.pendingActions { pendingActions = value }
        typingIndicators = cadence.typingIndicators(presence: presence)
    }

    private func approval(_ row: RoomTranscriptRow) -> Bool {
        row.id?.hasPrefix("approval-") == true ||
            row.toolCalls?.contains { $0.function?.name == "hermes_prompt_approval" } == true
    }

    private func rowKey(_ row: RoomTranscriptRow, index: Int) -> String {
        row.id ?? row.eventId ?? "seq-\(row.seq ?? -1)-\(index)"
    }

    private func publishRows() {
        rows = logOrder.compactMap { key in
            cadence.isHidden(key) ? nil : logRows[key]
        } + approvalRows
        typingIndicators = cadence.typingIndicators(presence: presence)
    }

    private func scheduleRevealIfNeeded() {
        guard cadence.hasPending, revealTask == nil else { return }
        revealTask = Task { [weak self] in
            defer { self?.revealTask = nil }
            while let self, self.cadence.hasPending, !Task.isCancelled {
                let wait = self.cadence.nextDelayMs()
                if wait > 0 {
                    do { try await Task.sleep(for: .milliseconds(wait)) } catch { return }
                }
                if Task.isCancelled { return }
                self.cadence.revealNext()
                self.publishRows()
            }
        }
    }

    private func replaceRows(_ incoming: [RoomTranscriptRow]) {
        var next: [String: RoomTranscriptRow] = [:]
        var order: [String] = []
        var pairs: [(String, RoomTranscriptRow)] = []
        for (index, row) in incoming.enumerated() where !approval(row) {
            let key = rowKey(row, index: index)
            if next[key] == nil { order.append(key) }
            next[key] = row
            pairs.append((key, row))
        }
        logRows = next
        logOrder = order
        approvalRows = incoming.filter { approval($0) }
        cadence.markInitialOpen(pairs)
        publishRows()
    }

    private func mergeRows(_ incoming: [RoomTranscriptRow]) {
        var added: [(String, RoomTranscriptRow)] = []
        for (index, row) in incoming.enumerated() where !approval(row) {
            let key = rowKey(row, index: index)
            if logRows[key] == nil { logOrder.append(key) }
            logRows[key] = row
            added.append((key, row))
        }
        approvalRows = incoming.filter { approval($0) }
        cadence.ingestLive(added)
        publishRows()
        scheduleRevealIfNeeded()
    }

    private func prependRows(_ incoming: [RoomTranscriptRow]) {
        var older: [String: RoomTranscriptRow] = [:]
        var order: [String] = []
        var pairs: [(String, RoomTranscriptRow)] = []
        for (index, row) in incoming.enumerated() where !approval(row) {
            let key = rowKey(row, index: index)
            if older[key] == nil { order.append(key) }
            older[key] = row
            pairs.append((key, row))
        }
        cadence.ingestHistory(pairs)
        for key in logOrder where older[key] == nil {
            if let row = logRows[key] {
                order.append(key)
                older[key] = row
            }
        }
        logRows = older
        logOrder = order
        publishRows()
    }

    /// Status first; rows only when the log sequence or the pending-action projection moved.
    private func refreshLocked(forceRows: Bool) async throws {
        let status = try await api.open(roomId: roomID, statusOnly: true)
        applyMeta(status)
        let remoteLatest = status.paging?.latestSeq ?? status.room?.latestSeq ?? room.latestSeq ?? cursorSeq
        let statusFingerprint = fingerprint(status.pendingActions)
        var needRows = forceRows || remoteLatest > cursorSeq || statusFingerprint != actionsFingerprint
        var newestFingerprint = statusFingerprint
        var attempts = 0
        while needRows && attempts < 10 {
            attempts += 1
            let delta = try await api.open(roomId: roomID, sinceSeq: cursorSeq, limit: 100)
            applyMeta(delta)
            mergeRows(delta.rows ?? [])
            cursorSeq = max(cursorSeq, delta.paging?.cursor ?? cursorSeq)
            newestFingerprint = fingerprint(delta.pendingActions)
            needRows = delta.paging?.hasMore == true
        }
        actionsFingerprint = newestFingerprint
    }

    /// Serialize refreshes like the Android mutex. A trigger that arrives while one is in flight
    /// is folded into one follow-up refresh, with forceRows sticky.
    private func refreshNow(forceRows: Bool = false) async {
        if refreshing {
            refreshQueued = true
            queuedForceRows = queuedForceRows || forceRows
            return
        }
        refreshing = true
        var force = forceRows
        repeat {
            do {
                try await refreshLocked(forceRows: force)
                error = nil
            } catch is CancellationError {
                refreshing = false
                return
            } catch {
                self.error = BridgeFailure.friendly(error, host: api.host)
            }
            if refreshQueued {
                force = queuedForceRows
                refreshQueued = false
                queuedForceRows = false
            } else {
                break
            }
        } while !Task.isCancelled
        refreshing = false
    }

    func refresh() async {
        await refreshNow(forceRows: true)
    }

    func loadOlder() async {
        guard !loadingOlder, !opening, hasOlder else { return }
        guard let before = oldestEventSeq ?? logOrder.compactMap({ logRows[$0]?.seq }).min() else { return }
        guard before > 1 else {
            hasOlder = false
            return
        }
        loadingOlder = true
        defer { loadingOlder = false }
        do {
            let response = try await api.open(roomId: roomID, beforeSeq: before, limit: 50)
            try Task.checkCancellation()
            prependRows(response.rows ?? [])
            oldestEventSeq = response.paging?.oldestSeq
            hasOlder = response.paging?.hasOlder == true
            error = nil
        } catch is CancellationError {
        } catch {
            self.error = BridgeFailure.friendly(error, host: api.host)
        }
    }

    func send() async {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        let pending = pendingAttachments
        guard !sending, !opening, (!text.isEmpty || !pending.isEmpty), room.state != "disbanded" else { return }
        sending = true
        error = nil
        draft = ""
        pendingAttachments = []
        settings.play(.send)
        SettingsModel.haptic()
        defer { sending = false }
        do {
            let payloadAttachments: [[String: JSONValue]] = pending.map { item in
                [
                    "name": .string(item.name),
                    "mime": .string(item.mime),
                    "dataBase64": .string(item.dataBase64),
                ]
            }
            _ = try await api.send(roomId: roomID, text: text, eventId: UUID().uuidString, attachments: payloadAttachments)
            await refreshNow(forceRows: true)
        } catch let refusal as RoomNotAdmitted {
            // admitted:false is the only safe failure to hand back: nothing entered the log.
            let returned = refusal.text ?? text
            draft = draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? returned : returned + "\n" + draft
            if pendingAttachments.isEmpty && !pending.isEmpty {
                pendingAttachments = pending
            }
            self.error = refusal.message
        } catch is CancellationError {
        } catch {
            // After commit a failed preparation still means the user message is in the room.
            // Only admitted:false above may restore the text.
            self.error = BridgeFailure.friendly(error, host: api.host)
        }
    }

    func setRouting(_ routing: String, leadMemberId: String? = nil) async {
        do {
            try await api.updateContext(
                roomId: roomID,
                purpose: context?.purpose ?? "",
                notes: context?.notes ?? "",
                routing: routing,
                leadMemberId: leadMemberId
            )
            await refreshNow(forceRows: true)
        } catch let err {
            self.error = BridgeFailure.friendly(err, host: api.host)
        }
    }

    func stop() async {
        guard !stopping else { return }
        stopping = true
        settings.play(.stop)
        defer { stopping = false }
        do {
            _ = try await api.stop(roomId: roomID)
            await refreshNow(forceRows: true)
        } catch is CancellationError {
        } catch {
            self.error = BridgeFailure.friendly(error, host: api.host)
        }
    }

    func retry(_ retry: RoomRetry) async {
        guard let taskId = retry.taskId, !taskId.isEmpty, !retryingTasks.contains(taskId) else { return }
        retryingTasks.insert(taskId)
        defer { retryingTasks.remove(taskId) }
        do {
            _ = try await api.retry(roomId: roomID, taskId: taskId, memberId: retry.memberId)
            await refreshNow(forceRows: true)
        } catch is CancellationError {
        } catch {
            self.error = BridgeFailure.friendly(error, host: api.host)
        }
    }

    func continueDiscussion(_ target: RoomContinueDiscussion) async {
        guard let id = target.discussionEventId, !id.isEmpty, !continuingDiscussions.contains(id) else { return }
        continuingDiscussions.insert(id)
        defer { continuingDiscussions.remove(id) }
        do {
            _ = try await api.continueDiscussion(roomId: roomID, discussionEventId: id)
            continuedDiscussions.insert(id)
            await refreshNow(forceRows: true)
        } catch is CancellationError {
        } catch {
            self.error = BridgeFailure.friendly(error, host: api.host)
        }
    }

    func approve(_ approval: RoomApproval, choice: String) async {
        let promptID = approval.prompt.promptId
        guard !respondingApprovals.contains(promptID), approvalAnswers[promptID] == nil else { return }
        respondingApprovals.insert(promptID)
        approvalErrors[promptID] = nil
        SettingsModel.haptic()
        defer { respondingApprovals.remove(promptID) }
        do {
            _ = try await api.approve(
                roomId: roomID,
                memberId: approval.memberId,
                taskId: approval.taskId,
                requestId: approval.requestId,
                executionGeneration: approval.generation,
                choice: choice
            )
            let label = approval.prompt.choices.first { $0.value == choice }?.label.lowercased() ?? choice
            approvalAnswers[promptID] = choice == "deny" ? "denied" : "approved — \(label)"
            await refreshNow(forceRows: true)
        } catch is CancellationError {
        } catch {
            let message = BridgeFailure.friendly(error, host: api.host)
            if message.localizedCaseInsensitiveContains("stale") ||
                message.localizedCaseInsensitiveContains("expired") ||
                message.localizedCaseInsensitiveContains("no longer pending") {
                approvalAnswers[promptID] = "This request has expired."
            } else {
                approvalErrors[promptID] = message
            }
        }
    }
}
