import FrangeKit
import SwiftUI
import UniformTypeIdentifiers
#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

/// Full multi-party room surface. Navigation chrome stays in WorkspaceView; Stop is a header control,
/// never a composer control, matching the Android room.
struct RoomViewScreen: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var model: RoomScreenModel
    @State private var copying = false
    let settings: SettingsModel

    init(client: RoomsClient, initialRoom: RoomSummary, settings: SettingsModel) {
        self.settings = settings
        _model = State(initialValue: RoomScreenModel(api: client, initialRoom: initialRoom, settings: settings))
    }

    var body: some View {
        VStack(spacing: 0) {
            RoomHeader(model: model)
            PresenceStrip(model: model)
            RoomTranscript(model: model, copy: copy)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    VStack(spacing: 0) {
                        Hairline()
                        RoomComposer(model: model, copying: copying)
                    }
                    .background(.ultraThinMaterial, ignoresSafeAreaEdges: .bottom)
                }
        }
        .background { Theme.canvas.ignoresSafeArea() }
        .task {
            model.setReducedMotion(reduceMotion)
            model.start()
        }
        .onChange(of: reduceMotion) { _, value in model.setReducedMotion(value) }
        .onDisappear { model.close() }
    }

    private func copy(_ text: String) {
        Clipboard.copy(text)
        settings.play(.copy)
        copying = true
        Task {
            try? await Task.sleep(for: .seconds(1))
            copying = false
        }
    }
}

private struct RoomHeader: View {
    let model: RoomScreenModel

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(model.room.name ?? "Room")
                        .font(.body)
                        .foregroundStyle(Theme.textBright)
                        .lineLimit(1)
                    Text("\(model.memberCount) members")
                        .font(.system(.footnote, design: .monospaced))
                        .foregroundStyle(Theme.textFaint)
                        .lineLimit(1)
                }
                Spacer(minLength: 4)
                let routing = model.context?.routing
                let leadId = model.context?.leadMemberId
                let members = model.room.members ?? []
                let leadHandle = members.first { $0.memberId == leadId }.flatMap { $0.handle ?? $0.profile }
                Menu {
                    Button("Auto (smart pick)") {
                        Task { await model.setRouting("auto", leadMemberId: nil) }
                    }
                    Button("Everyone (all reply)") {
                        Task { await model.setRouting("everyone", leadMemberId: nil) }
                    }
                    ForEach(members.compactMap { m -> (id: String, handle: String)? in
                        guard let mid = m.memberId else { return nil }
                        return (mid, m.handle ?? m.profile ?? mid)
                    }, id: \.id) { item in
                        Button("Lead: @\(item.handle)") {
                            Task { await model.setRouting("lead", leadMemberId: item.id) }
                        }
                    }
                } label: {
                    Text(routing == "auto" ? "Auto" : (routing == "lead" && leadHandle != nil ? "Lead: @\(leadHandle!)" : "Everyone"))
                        .font(.system(.footnote, design: .monospaced))
                        .foregroundStyle(Theme.textDim)
                }
                if let target = visibleContinueTarget(model), !model.running {
                    let id = target.discussionEventId ?? ""
                    Button { Task { await model.continueDiscussion(target) } } label: {
                        Text(model.continuingDiscussions.contains(id) ? "Continuing…" : "Continue")
                    }
                    .font(.system(.footnote, design: .monospaced))
                    .buttonStyle(InterfrangeAction())
                    .disabled(model.continuingDiscussions.contains(id))
                }
                if model.running {
                    if model.stopping {
                        Blocks()
                            .frame(width: 44, height: 44)
                            .accessibilityLabel("Stopping room")
                    } else {
                        Button { Task { await model.stop() } } label: {
                            Image(systemName: "stop.fill")
                                .font(.system(size: 17))
                                .frame(width: 44, height: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(Theme.error)
                        .accessibilityLabel("Stop room")
                        .keyboardShortcut(.escape, modifiers: [])
                    }
                }
            }
            .frame(minHeight: 48)
            .padding(.horizontal, 12)
            Hairline()
        }
    }
}

@MainActor private func visibleContinueTarget(_ model: RoomScreenModel) -> RoomContinueDiscussion? {
    guard let row = model.rows.last(where: { $0.continueDiscussion?.discussionEventId?.isEmpty == false }),
          let target = row.continueDiscussion,
          let id = target.discussionEventId,
          !model.continuedDiscussions.contains(id)
    else { return nil }
    let seq = row.seq ?? Int64.max
    let superseded = model.rows.contains { candidate in
        (candidate.seq ?? 0) > seq && (candidate.role == "user" || candidate.kind == "room.continued")
    }
    return superseded ? nil : target
}

private struct PresenceStrip: View {
    let model: RoomScreenModel

    private func label(for entry: RoomPresenceEntry) -> String {
        if let label = entry.label { return label }
        return [entry.speaker?.displayName ?? entry.memberId, entry.status, entry.tool]
            .compactMap { $0 }
            .joined(separator: " · ")
    }

    var body: some View {
        if !model.running && model.presence.isEmpty {
            EmptyView()
        } else {
            VStack(spacing: 0) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 14) {
                        if model.presence.isEmpty {
                            let attention = model.room.state == "blocked" || model.driver?.blocked == true
                            let emptyLabel = attention ? "Attention needed" : model.driver?.working == true ? "Room working…" : "Room active…"
                            if attention {
                                Circle().fill(Theme.error).frame(width: 7, height: 7)
                            } else {
                                Blocks()
                            }
                            Text(emptyLabel)
                                .font(.system(.footnote, design: .monospaced))
                                .foregroundStyle(attention ? Theme.error : Theme.accent)
                                .accessibilityAddTraits(.updatesFrequently)
                        } else {
                            ForEach(Array(model.presence.enumerated()), id: \.offset) { index, entry in
                                HStack(spacing: 6) {
                                    Circle()
                                        .fill(RoomColors.member(entry.speaker?.colorIndex))
                                        .frame(width: 6, height: 6)
                                    Text(label(for: entry))
                                        .font(.system(.footnote, design: .monospaced))
                                        .foregroundStyle(index == 0 ? Theme.accent : Theme.textDim)
                                        .lineLimit(1)
                                }
                                .accessibilityElement(children: .combine)
                                .accessibilityAddTraits(.updatesFrequently)
                            }
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 6)
                }
                Hairline()
            }
        }
    }
}

private struct RoomRowEnvelope: Identifiable {
    let id: String
    let row: RoomTranscriptRow
}

private struct RoomTranscript: View {
    let model: RoomScreenModel
    let copy: (String) -> Void
    @State private var positionedAtEnd = false

    private func key(for row: RoomTranscriptRow, index: Int) -> String {
        row.id ?? row.eventId ?? "seq-\(row.seq ?? -1)-\(index)"
    }

    private var envelopes: [RoomRowEnvelope] {
        model.rows.enumerated().map { index, row in
            RoomRowEnvelope(id: key(for: row, index: index), row: row)
        }
    }

    private var lastRowKey: String? { envelopes.last?.id }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 20) {
                    if model.hasOlder || model.loadingOlder {
                        OlderHistoryRow(
                            loading: model.loadingOlder,
                            canLoad: positionedAtEnd && model.hasOlder && !model.loadingOlder,
                            load: { Task { await model.loadOlder() } }
                        )
                    }
                    if model.opening {
                        LoadingLabel(text: "Opening room…")
                    } else if model.rows.isEmpty {
                        Text("No messages yet. Mention someone with @, or write to everyone.")
                            .font(.callout)
                            .foregroundStyle(Theme.textFaint)
                    } else {
                        let cleanMode = model.context?.routing == "auto" ||
                            (model.context?.purpose?.localizedCaseInsensitiveContains("group chat") == true)
                        let visibleEnvelopes = cleanMode ? envelopes.filter { env in
                            let r = env.row
                            if r.role == "system" && r.tone != "error" && r.continueDiscussion == nil {
                                if r.kind == "room.round" || r.kind == "room.activity" || r.kind == "room.routed" || r.kind == "room.context_set" || r.tone == "round" {
                                    return false
                                }
                            }
                            return true
                        } : envelopes
                        ForEach(visibleEnvelopes) { envelope in
                            RoomTranscriptRowView(row: envelope.row, model: model, copy: copy)
                        }
                    }
                    ForEach(model.typingIndicators) { indicator in
                        HStack(spacing: 8) {
                            Circle()
                                .fill(RoomColors.member(indicator.colorIndex))
                                .frame(width: 7, height: 7)
                            Text(indicator.label)
                                .font(.system(.caption, design: .monospaced))
                                .foregroundStyle(Theme.textFaint)
                                .lineLimit(1)
                        }
                    }
                    Color.clear.frame(height: 1).id("room-end").accessibilityHidden(true)
                }
                .frame(maxWidth: 720, alignment: .leading)
                .padding(.horizontal, 20)
                .padding(.vertical, 18)
                .frame(maxWidth: .infinity, alignment: .top)
            }
            .frangeHideBottomScrollEdge()
            #if os(iOS)
            .scrollDismissesKeyboard(.immediately)
            #endif
            .defaultScrollAnchor(.bottom)
            .onAppear {
                if !model.opening && !model.rows.isEmpty && !positionedAtEnd {
                    proxy.scrollTo("room-end", anchor: .bottom)
                    positionedAtEnd = true
                }
            }
            .onChange(of: model.opening) { _, opening in
                if !opening && !model.rows.isEmpty && !positionedAtEnd {
                    proxy.scrollTo("room-end", anchor: .bottom)
                    positionedAtEnd = true
                }
            }
            .onChange(of: lastRowKey) { _, _ in
                if (model.running || !model.typingIndicators.isEmpty) && positionedAtEnd && !model.rows.isEmpty {
                    proxy.scrollTo("room-end", anchor: .bottom)
                }
            }
            .onChange(of: model.typingIndicators.count) { _, _ in
                if positionedAtEnd && !model.typingIndicators.isEmpty {
                    proxy.scrollTo("room-end", anchor: .bottom)
                }
            }
        }
    }
}

private struct OlderHistoryRow: View {
    let loading: Bool
    let canLoad: Bool
    let load: () -> Void
    @State private var appeared = false

    private func attempt() {
        if canLoad { load() }
    }

    var body: some View {
        Group {
            if loading {
                LoadingLabel(text: "Loading earlier room history…")
            } else {
                Button("Earlier history", action: load)
                    .font(.system(.footnote, design: .monospaced))
                    .buttonStyle(InterfrangeAction(tint: Theme.textFaint))
                    .disabled(!canLoad)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .onAppear {
            appeared = true
            attempt()
        }
        .onDisappear { appeared = false }
        .onChange(of: canLoad) { _, _ in
            if appeared { attempt() }
        }
    }
}

private struct RoomTranscriptRowView: View {
    let row: RoomTranscriptRow
    let model: RoomScreenModel
    let copy: (String) -> Void

    var body: some View {
        switch row.role ?? "" {
        case "user":
            RoomUserRow(row: row)
        case "assistant":
            if let approval = RoomApproval.parse(row) {
                RoomApprovalCard(approval: approval, model: model)
            } else if row.toolCalls?.contains(where: { $0.function?.name == "hermes_prompt_approval" }) == true {
                Text("This approval request could not be read.")
                    .font(.footnote)
                    .foregroundStyle(Theme.error)
            } else {
                RoomMemberRow(row: row, copy: copy)
            }
        case "system":
            if row.tone == "round" || row.kind == "room.round" {
                RoundSeparator(row: row)
            } else {
                RoomSystemRow(row: row, model: model)
            }
        default:
            RoomSystemRow(row: row, model: model)
        }
    }
}

private struct RoomAttachmentItem: View {
    let attachment: [String: JSONValue]

    private var name: String {
        attachment["filename"]?.string ?? attachment["name"]?.string ?? "attachment"
    }

    var body: some View {
        if let mediaUrl = attachment["mediaUrl"]?.string, let ref = MediaRef.parse(mediaUrl) {
            MediaBlockView(name: ref.name, ref: ref)
        } else {
            Label(name, systemImage: "paperclip")
                .font(.footnote)
                .foregroundStyle(Theme.textDim)
        }
    }
}

private struct RoomUserRow: View {
    let row: RoomTranscriptRow

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text("›")
                .font(.system(.body, design: .monospaced))
                .foregroundStyle(Theme.accent)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 6) {
                if let content = row.content, !content.isEmpty {
                    Text(content)
                        .textSelection(.enabled)
                        .accessibilityLabel("You: \(content)")
                }
                ForEach(Array((row.attachments ?? []).enumerated()), id: \.offset) { _, attachment in
                    RoomAttachmentItem(attachment: attachment)
                }
            }
        }
    }
}

private struct RoomMemberRow: View {
    let row: RoomTranscriptRow
    let copy: (String) -> Void

    private var speakerName: String {
        row.speaker?.displayName ?? row.speaker?.handle ?? row.speaker?.memberId ?? "Room member"
    }

    private var speakerColor: Color {
        RoomColors.member(row.speaker?.colorIndex)
    }

    private var toolNames: [String] {
        var seen: Set<String> = []
        return (row.toolRecords ?? []).compactMap(\.name).filter { name in
            !name.isEmpty && seen.insert(name).inserted
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Circle()
                    .fill(speakerColor)
                    .frame(width: 7, height: 7)
                Text(speakerName)
                    .font(.system(.footnote, design: .monospaced))
                    .fontWeight(.semibold)
                    .foregroundStyle(speakerColor)
                if let round = row.roundIndex {
                    Text("round \(round + 1)")
                        .font(.system(.footnote, design: .monospaced))
                        .foregroundStyle(Theme.textFaint)
                }
            }
            if let content = row.content, !content.isEmpty {
                MarkdownView(text: content, copy: copy)
                Button { copy(content) } label: { Label("Copy reply", systemImage: "document.on.document") }
                    .font(.system(.footnote, design: .monospaced))
                    .buttonStyle(InterfrangeAction(tint: Theme.textDim))
            }
            ForEach(Array((row.attachments ?? []).enumerated()), id: \.offset) { _, attachment in
                RoomAttachmentItem(attachment: attachment)
            }
            if !toolNames.isEmpty {
                let omitted = (row.toolsOmitted ?? 0) > 0 ? " · \(row.toolsOmitted ?? 0) omitted" : ""
                Text("Used \(toolNames.joined(separator: " · "))\(omitted)")
                    .font(.system(.footnote, design: .monospaced))
                    .foregroundStyle(Theme.textFaint)
            }
        }
    }
}

/// The room-system idiom mirrors ChatView's machinery row: one dim line, detail behind expansion.
private struct RoomSystemRow: View {
    let row: RoomTranscriptRow
    let model: RoomScreenModel
    @State private var expanded = false

    private var expandable: Bool { !(row.detail ?? "").isEmpty }
    private var isError: Bool { row.tone == "error" }
    private var summaryColor: Color {
        if isError { return Theme.error }
        return row.tone == "routing" ? Theme.accent : Theme.textDim
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Button { expanded.toggle() } label: {
                HStack(spacing: 8) {
                    if expandable {
                        Image(systemName: expanded ? "chevron.down" : "chevron.right")
                            .accessibilityHidden(true)
                    }
                    Text(row.summary ?? row.kind?.replacingOccurrences(of: ".", with: " ") ?? "Room notice")
                    Spacer(minLength: 0)
                }
                .font(.system(.footnote, design: .monospaced))
            }
            .buttonStyle(InterfrangeAction(tint: summaryColor))
            .disabled(!expandable)
            .accessibilityLabel("Room notice: \(row.summary ?? "")")
            .accessibilityHint(expanded ? "Collapses the room notice" : "Expands the room notice")
            if expanded && expandable {
                Text(row.detail ?? "")
                    .font(.system(.footnote, design: .monospaced))
                    .foregroundStyle(Theme.textFaint)
                    .textSelection(.enabled)
                    .padding(.leading, 12)
            }
            if row.retry != nil || row.continueDiscussion != nil {
                HStack(spacing: 14) {
                    if let retry = row.retry { RoomRetryAction(retry: retry, model: model) }
                    if let target = row.continueDiscussion { RoomContinueAction(target: target, model: model) }
                }
                .padding(.leading, 12)
            }
        }
    }
}

private struct RoomRetryAction: View {
    let retry: RoomRetry
    let model: RoomScreenModel

    var body: some View {
        let taskId = retry.taskId ?? ""
        HStack(spacing: 6) {
            if model.retryingTasks.contains(taskId) { Blocks() }
            Button { Task { await model.retry(retry) } } label: {
                Text(model.retryingTasks.contains(taskId) ? "Retrying…" : "Retry")
            }
            .font(.system(.footnote, design: .monospaced))
            .buttonStyle(InterfrangeAction())
            .disabled(taskId.isEmpty || model.retryingTasks.contains(taskId))
        }
    }
}

private struct RoomContinueAction: View {
    let target: RoomContinueDiscussion
    let model: RoomScreenModel

    var body: some View {
        let id = target.discussionEventId ?? ""
        if !model.continuedDiscussions.contains(id) {
            Button { Task { await model.continueDiscussion(target) } } label: {
                Text(model.continuingDiscussions.contains(id) ? "Continuing…" : "Continue discussion")
            }
            .font(.system(.footnote, design: .monospaced))
            .buttonStyle(InterfrangeAction())
            .disabled(id.isEmpty || model.continuingDiscussions.contains(id) || model.running)
        }
    }
}

private struct RoundSeparator: View {
    let row: RoomTranscriptRow

    var body: some View {
        HStack(spacing: 10) {
            Rectangle().fill(Theme.border).frame(height: 1).frame(maxWidth: .infinity)
            Text(row.summary ?? "Round")
                .font(.system(.footnote, design: .monospaced))
                .foregroundStyle(Theme.textFaint)
            Rectangle().fill(Theme.border).frame(height: 1).frame(maxWidth: .infinity)
        }
        .padding(.vertical, 2)
    }
}

private struct RoomApprovalCard: View {
    let approval: RoomApproval
    let model: RoomScreenModel

    var body: some View {
        let prompt = approval.prompt
        VStack(alignment: .leading, spacing: 9) {
            Hairline()
            Text("APPROVAL" + (approval.speaker?.displayName.map { " · \($0)" } ?? ""))
                .font(.system(.footnote, design: .monospaced))
                .foregroundStyle(Theme.accent)
                .accessibilityAddTraits(.isHeader)
            Text(prompt.question).foregroundStyle(Theme.textBright)
            if !prompt.detail.isEmpty {
                Text(prompt.detail)
                    .font(.system(.footnote, design: .monospaced))
                    .textSelection(.enabled)
            }
            if let answer = model.approvalAnswers[prompt.promptId] {
                Text(answer)
                    .foregroundStyle(Theme.textDim)
                    .font(.footnote)
            } else {
                let busy = model.respondingApprovals.contains(prompt.promptId)
                VStack(alignment: .leading, spacing: 9) {
                    ForEach(prompt.choices) { choice in
                        Button(choice.label) { Task { await model.approve(approval, choice: choice.value) } }
                            .buttonStyle(InterfrangeAction())
                    }
                }
                .disabled(busy)
            }
            if let error = model.approvalErrors[prompt.promptId] {
                Text(error)
                    .font(.footnote)
                    .foregroundStyle(Theme.error)
            }
            Hairline()
        }
    }
}

private struct MentionTarget: Equatable {
    let handle: String
    let detail: String
}

private struct MentionContext: Equatable {
    let start: Int
    let end: Int
    let query: String
}

private func isWhitespaceUTF16(_ code: unichar) -> Bool {
    guard let scalar = UnicodeScalar(code) else { return false }
    return Character(scalar).isWhitespace
}

private func activeMention(text: String, selection: NSRange) -> MentionContext? {
    guard selection.length == 0 else { return nil }
    let nsText = text as NSString
    let cursor = min(max(0, selection.location), nsText.length)
    let beforeCursor = nsText.substring(to: cursor)
    let at = (beforeCursor as NSString).range(of: "@", options: .backwards).location
    guard at != NSNotFound else { return nil }
    if at > 0 && !isWhitespaceUTF16((beforeCursor as NSString).character(at: at - 1)) { return nil }
    let query = (beforeCursor as NSString).substring(from: at + 1)
    let queryNS = query as NSString
    guard queryNS.length <= 48 else { return nil }
    for index in 0..<queryNS.length where isWhitespaceUTF16(queryNS.character(at: index)) {
        return nil
    }
    return MentionContext(start: at, end: cursor, query: query)
}

private func completeMention(text: String, context: MentionContext, target: MentionTarget) -> (text: String, selection: NSRange) {
    let replacement = "@\(target.handle) "
    let merged = NSMutableString(string: text)
    merged.replaceCharacters(in: NSRange(location: context.start, length: context.end - context.start), with: replacement)
    let cursor = context.start + (replacement as NSString).length
    return (merged as String, NSRange(location: cursor, length: 0))
}

private struct RoomComposer: View {
    let model: RoomScreenModel
    let copying: Bool
    @State private var text = ""
    @State private var selection = NSRange(location: 0, length: 0)
    @State private var hydrated = false
    @State private var showFilePicker = false

    private var mentionTargets: [MentionTarget] {
        let members = (model.room.members ?? []).compactMap { member -> MentionTarget? in
            guard let handle = member.handle ?? member.profile ?? member.memberId else { return nil }
            return MentionTarget(handle: handle, detail: member.displayName ?? member.profile ?? handle)
        }
        return members + [
            MentionTarget(handle: "all", detail: "everyone in the room"),
            MentionTarget(handle: "everyone", detail: "everyone in the room"),
        ]
    }

    private var mention: MentionContext? {
        activeMention(text: text, selection: selection)
    }

    private var suggestions: [MentionTarget] {
        guard let mention else { return [] }
        if mention.query.isEmpty { return Array(mentionTargets.prefix(8)) }
        return mentionTargets.filter { target in
            target.handle.localizedCaseInsensitiveContains(mention.query) ||
                target.detail.localizedCaseInsensitiveContains(mention.query)
        }.prefix(8).map { $0 }
    }

    private var sendDisabled: Bool {
        model.sending || model.opening || (text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && model.pendingAttachments.isEmpty) || model.room.state == "disbanded"
    }

    private var editorHeight: CGFloat {
        let lines = max(1, text.split(separator: "\n", omittingEmptySubsequences: false).count)
        return min(150, max(34, CGFloat(lines) * 22 + 8))
    }

    private func pasteClipboardImage() {
        #if os(iOS)
        if let image = UIPasteboard.general.image, let data = image.pngData() {
            model.addAttachment(name: "clipboard-\(Int(Date().timeIntervalSince1970)).png", mime: "image/png", data: data)
        }
        #elseif os(macOS)
        if let data = NSPasteboard.general.data(forType: .png) {
            model.addAttachment(name: "clipboard-\(Int(Date().timeIntervalSince1970)).png", mime: "image/png", data: data)
        } else if let tiff = NSPasteboard.general.data(forType: .tiff),
                  let rep = NSBitmapImageRep(data: tiff),
                  let png = rep.representation(using: .png, properties: [:]) {
            model.addAttachment(name: "clipboard-\(Int(Date().timeIntervalSince1970)).png", mime: "image/png", data: png)
        }
        #endif
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(RoomCadenceQueue.addressingLabel(
                draft: text,
                members: model.room.members ?? [],
                routing: model.context?.routing,
                leadMemberId: model.context?.leadMemberId
            ))
            .font(.system(.caption, design: .monospaced))
            .foregroundStyle(Theme.textFaint)
            .lineLimit(1)
            if let error = model.error {
                Text(error)
                    .foregroundStyle(Theme.error)
                    .font(.footnote)
                    .accessibilityAddTraits(.updatesFrequently)
            }
            if let mention, !suggestions.isEmpty {
                MentionSuggestions(targets: suggestions) { target in
                    let completed = completeMention(text: text, context: mention, target: target)
                    text = completed.text
                    selection = completed.selection
                    model.draft = completed.text
                }
            }
            if !model.pendingAttachments.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(model.pendingAttachments) { att in
                            HStack(spacing: 6) {
                                Text("\(att.name) · \(att.sizeLabel)")
                                    .font(.system(.caption, design: .monospaced))
                                    .foregroundStyle(Theme.text)
                                    .lineLimit(1)
                                Button {
                                    model.removeAttachment(att.id)
                                } label: {
                                    Text("×")
                                        .font(.system(.caption, design: .monospaced))
                                        .foregroundStyle(Theme.textFaint)
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel("Remove \(att.name)")
                            }
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .background(Theme.raised)
                            .overlay(Rectangle().stroke(Theme.border, lineWidth: 1))
                            .clipShape(RoundedRectangle(cornerRadius: 4))
                        }
                    }
                }
            }
            HStack(alignment: .top, spacing: 10) {
                Text("›")
                    .font(.system(.body, design: .monospaced))
                    .foregroundStyle(Theme.accent)
                    .accessibilityHidden(true)
                ZStack(alignment: .topLeading) {
                    if text.isEmpty {
                        Text("Message \(model.room.name ?? "room")")
                            .foregroundStyle(Theme.textFaint)
                            .padding(.top, 3)
                            .allowsHitTesting(false)
                    }
                    CursorTextEditor(text: $text, selection: $selection)
                        .frame(height: editorHeight)
                        .accessibilityLabel("Message room")
                }
            }
            HStack(spacing: 14) {
                Button {
                    showFilePicker = true
                } label: {
                    Text("+ attach")
                        .font(.system(.footnote, design: .monospaced))
                        .foregroundStyle(Theme.accent)
                }
                .buttonStyle(.plain)
                .disabled(model.sending || model.opening || model.room.state == "disbanded")
                .accessibilityLabel("Attach image or file")
                Button {
                    pasteClipboardImage()
                } label: {
                    Text("paste")
                        .font(.system(.footnote, design: .monospaced))
                        .foregroundStyle(Theme.textDim)
                }
                .buttonStyle(.plain)
                .disabled(model.sending || model.opening || model.room.state == "disbanded")
                .keyboardShortcut("v", modifiers: [.command, .shift])
                .accessibilityLabel("Paste image from clipboard")
                Text("@ to mention · images & files")
                    .font(.system(.footnote, design: .monospaced))
                    .foregroundStyle(Theme.textFaint)
                    .lineLimit(1)
                Spacer(minLength: 0)
                if copying { Text("Copied").foregroundStyle(Theme.textDim) }
                if model.sending { Blocks().accessibilityLabel("Sending") }
                Button { Task { await model.send() } } label: {
                    Image(systemName: "paperplane.fill")
                        .font(.system(size: 17))
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Send to room")
                .keyboardShortcut(.return, modifiers: [.command])
                .disabled(sendDisabled)
                .foregroundStyle(sendDisabled ? Theme.textFaint : Theme.accent)
            }
            .font(.body)
        }
        .fileImporter(
            isPresented: $showFilePicker,
            allowedContentTypes: [.image, .pdf, .item],
            allowsMultipleSelection: true
        ) { result in
            guard case .success(let urls) = result else { return }
            for url in urls {
                let accessed = url.startAccessingSecurityScopedResource()
                defer { if accessed { url.stopAccessingSecurityScopedResource() } }
                if let data = try? Data(contentsOf: url) {
                    let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
                    model.addAttachment(name: url.lastPathComponent, mime: mime, data: data)
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .frame(maxWidth: 720)
        .frame(maxWidth: .infinity)
        .onAppear {
            guard !hydrated else { return }
            text = model.draft
            selection = NSRange(location: (model.draft as NSString).length, length: 0)
            hydrated = true
        }
        .onChange(of: text) { _, value in
            if model.draft != value { model.draft = value }
        }
        .onChange(of: model.draft) { _, value in
            if value != text {
                text = value
                selection = NSRange(location: (value as NSString).length, length: 0)
            }
        }
    }
}

private struct MentionSuggestions: View {
    let targets: [MentionTarget]
    let choose: (MentionTarget) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            ForEach(Array(targets.enumerated()), id: \.offset) { _, target in
                Button { choose(target) } label: {
                    HStack(spacing: 8) {
                        Text("@\(target.handle)")
                            .font(.system(.footnote, design: .monospaced))
                            .foregroundStyle(Theme.accent)
                        Text(target.detail)
                            .font(.system(.footnote, design: .monospaced))
                            .foregroundStyle(Theme.textDim)
                            .lineLimit(1)
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .buttonStyle(InterfrangeAction())
            }
        }
        .padding(.vertical, 4)
        .background(Theme.raised, in: RoundedRectangle(cornerRadius: 4))
        .overlay(RoundedRectangle(cornerRadius: 4).stroke(Theme.border, lineWidth: 1))
    }
}
