import FrangeKit
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct ChatView: View {
    @Bindable var model: ChatModel
    let settings: SettingsModel
    @ScaledMetric(relativeTo: .body) private var bodySize = 18
    @State private var importFiles = false
    @State private var pickPhotos = false
    @State private var photos: [PhotosPickerItem] = []
    @State private var addingAttachment = false
    @State private var copying = false
    @State private var dropTargeted = false
    @State private var hostFile: HostFilePosition?
    @FocusState private var composerFocused: Bool

    private var sendDisabled: Bool {
        model.opening || model.stopping || model.steering || model.completing ||
        (model.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && model.attachments.isEmpty && model.lastSteer == nil)
    }

    /// Composer model button: agent threads read "<agent> · <model>"; everything else the pretty name.
    private var modelLabel: String {
        if model.fusionActive, model.agentName == nil { return "Fusion" }
        if let agent = model.agentName, let name = model.modelName, name != agent {
            return "\(agent) · \(ModelNames.pretty(name))"
        }
        return ModelNames.pretty(model.modelName ?? model.agentName)
    }

    var body: some View {
        Group {
        if let terminalURL = model.terminalURL {
            TerminalWebView(url: terminalURL).id(model.threadID)
        } else {
        transcript.safeAreaInset(edge: .bottom, spacing: 0) {
            #if os(iOS)
            composer
            #else
            VStack(spacing: 0) {
                Hairline()
                composer
            }
            .background(Theme.sidebar.ignoresSafeArea(edges: .bottom))
            #endif
        }
        .font(.system(size: bodySize))
        .foregroundStyle(Theme.text)
        .safeAreaInset(edge: .top, spacing: 0) { Hairline() }
        .background { Theme.canvas.ignoresSafeArea() }
        .overlay {
            if dropTargeted {
                ZStack {
                    Theme.canvas.opacity(0.9)
                    Text("Drop to attach")
                        .font(.system(.footnote, design: .monospaced))
                        .foregroundStyle(Theme.accent)
                }
                .overlay(Rectangle().stroke(Theme.accent, lineWidth: 0.5))
                .padding(10)
                .allowsHitTesting(false)
            }
        }
        .dropDestination(for: Dropped.self) { items, _ in
            handleDrop(items)
            return true
        } isTargeted: { dropTargeted = $0 }
        #if os(macOS)
        .pasteDestination(for: Dropped.self) { items in handleDrop(items) }
        #endif
        .environment(\.openHostFile, { file in hostFile = file })
        .environment(\.openURL, OpenURLAction { url in
            if let reference = HostFilePosition.from(url) {
                Task { @MainActor in hostFile = reference }
                return .handled
            }
            return .systemAction
        })
        .onChange(of: model.threadID) { _, _ in hostFile = nil }
        .sheet(item: $hostFile) { file in
            HostFileSheet(file: file, client: model.bridgeClient, threadID: model.threadID)
        }
        .sheet(isPresented: $model.showModels) { ModelPicker(model: model) }
        .fileImporter(isPresented: $importFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            Task { @MainActor in
                let thread = model.threadID
                addingAttachment = true
                defer { addingAttachment = false }
                do {
                    let remaining = max(0, Attachment.maxCount - model.attachments.count)
                    for url in try result.get().prefix(remaining) {
                        let attachment = try await Attachment.read(url)
                        guard model.threadID == thread else { return }
                        model.add(attachment)
                    }
                } catch { model.error = BridgeFailure.friendly(error, host: model.bridgeHost) }
            }
        }
        .task(id: photos) {
            guard !photos.isEmpty else { return }
            let picked = photos
            photos = []
            let thread = model.threadID
            addingAttachment = true
            defer { addingAttachment = false }
            let remaining = max(0, Attachment.maxCount - model.attachments.count)
            for (idx, item) in picked.prefix(remaining).enumerated() {
                do {
                    let pickedFile = try await PickedMedia.load(from: item, index: idx)
                    try Task.checkCancellation()
                    guard model.threadID == thread else { return }
                    model.add(try Attachment.make(name: pickedFile.name, mimeType: pickedFile.mimeType, data: pickedFile.data))
                } catch {
                    if !Task.isCancelled { model.error = BridgeFailure.friendly(error, host: model.bridgeHost) }
                }
            }
        }
        .task(id: model.draft) { await model.completeSlash(model.draft) }
        }
        }
    }

    private var transcript: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 20) {
                    if !model.opening && model.hasOlderHistory {
                        Button(model.loadingOlder ? "Loading…" : "Load earlier messages") {
                            Task { await model.loadOlder() }
                        }
                        .disabled(model.loadingOlder || !model.canChangeThread)
                        .frame(maxWidth: .infinity)
                    }
                    if let preview = model.openingPreview {
                        ForEach(preview.items) { item in
                            TranscriptRow(item: item, model: model, experimental: settings.experimentalUI, copy: copy)
                                .disabled(true)
                                .allowsHitTesting(false)
                        }
                    } else if model.opening {
                        if settings.experimentalUI {
                            DelayedExperimentalConversationLoading()
                        } else {
                            LoadingLabel(text: "Opening conversation…")
                        }
                    } else if model.transcript.items.isEmpty {
                        VStack(alignment: .center, spacing: 8) {
                            Text(model.selection == nil ? "Start a conversation" : "No messages yet")
                                .font(.system(.title3, design: .rounded))
                                .foregroundStyle(Theme.textBright)
                            Text(model.selection == nil ? "Send a message below to talk with Frange." : "Your messages will appear here.")
                                .font(.system(.footnote, design: .monospaced))
                                .foregroundStyle(Theme.textDim)
                        }
                        .frame(maxWidth: .infinity, minHeight: 240, alignment: .center)
                    } else {
                        ForEach(model.transcript.items) { item in
                            TranscriptRow(item: item, model: model, experimental: settings.experimentalUI, copy: copy)
                        }
                    }
                    Color.clear.frame(height: 1).id("transcript-end").accessibilityHidden(true)
                }
                .frame(maxWidth: 720, alignment: .leading)
                .padding(.horizontal, 20)
                .padding(.vertical, 18)
                .frame(maxWidth: .infinity, alignment: .top)
            }
            .frangeHideBottomScrollEdge()
            #if os(iOS)
            .scrollDismissesKeyboard(.interactively)
            #endif
            .defaultScrollAnchor(.bottom)
            .onChange(of: model.transcript.items.last) { _, _ in
                if model.isRunning { proxy.scrollTo("transcript-end", anchor: .bottom) }
            }
        }
        .id(model.threadID)
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 6) {
            if model.connection != .connected {
                Text(model.connection == .reconnecting ? "Reconnecting…" : "Can't reach your PC - retrying")
                    .foregroundStyle(Theme.textDim).font(.footnote)
                    .accessibilityElement(children: .combine)
            }
            if let error = model.error { Text(error).foregroundStyle(Theme.error).font(.footnote) }
            if let route = model.fusionRouteStatus {
                Text(route).font(.system(.footnote, design: .monospaced)).foregroundStyle(Theme.textDim)
            }
            if let metrics = model.turnMetricsStatus {
                Text(metrics).font(.system(.caption, design: .monospaced)).foregroundStyle(Theme.textFaint)
            }
            if model.workingSubagentCount > 0 {
                HStack(spacing: 8) {
                    Blocks().accessibilityHidden(true)
                    Text(model.workingSubagentCount == 1 ? "Subagent working…" : "\(model.workingSubagentCount) subagents working…")
                }
                .font(.system(.footnote, design: .monospaced))
                .foregroundStyle(Theme.accent)
                .accessibilityElement(children: .combine)
            }
            if let steer = model.lastSteer {
                Button { Task { await model.send() } } label: {
                    Label("Steered · Redirect", systemImage: "arrow.uturn.backward")
                }
                .font(.system(.footnote, design: .monospaced))
                .buttonStyle(InterfrangeAction())
                .accessibilityHint("Interrupts the current reply and resends \(steer.text) as a fresh message")
            }
            if !model.suggestions.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(model.suggestions.enumerated()), id: \.offset) { _, item in
                        Button { model.applySuggestion(item); composerFocused = true } label: {
                            HStack {
                                Text(item.display ?? item.text ?? "").font(.system(.footnote, design: .monospaced))
                                if let meta = item.meta { Text(meta).font(.footnote).foregroundStyle(Theme.textDim) }
                            }
                        }.buttonStyle(InterfrangeAction())
                    }
                }
            }
            if !model.attachments.isEmpty {
                ScrollView(.horizontal) {
                    HStack {
                        ForEach(model.attachments) { file in
                            switch file.upload {
                            case .uploading:
                                HStack(spacing: 6) {
                                    Blocks().accessibilityHidden(true)
                                    Button { model.remove(file) } label: { Label(file.name, systemImage: "xmark.circle") }
                                        .buttonStyle(InterfrangeAction())
                                        .accessibilityLabel("Remove \(file.name)")
                                }
                            case let .failed(message):
                                HStack(spacing: 6) {
                                    Button { model.retryUpload(file) } label: { Label("\(file.name) — retry", systemImage: "exclamationmark.triangle") }
                                        .buttonStyle(InterfrangeAction(tint: Theme.error))
                                        .accessibilityLabel("Upload failed: \(message). Retry \(file.name)")
                                    Button { model.remove(file) } label: { Image(systemName: "xmark.circle") }
                                        .buttonStyle(InterfrangeAction())
                                        .accessibilityLabel("Remove \(file.name)")
                                }
                            case .ready, .staged:
                                HStack(spacing: 6) {
                                    Button { model.remove(file) } label: { Label(file.name, systemImage: "xmark.circle") }
                                        .buttonStyle(InterfrangeAction())
                                        .accessibilityLabel("Remove \(file.name)")
                                    Button(file.sendOriginal ? "Original" : "Auto") { model.toggleOriginal(file) }
                                        .buttonStyle(InterfrangeAction())
                                        .accessibilityLabel("Send original: \(file.name)")
                                        .accessibilityAddTraits(file.sendOriginal ? .isSelected : [])
                                        .disabled(model.completing || model.isRunning)
                                }
                            }
                        }
                    }
                    .font(.footnote)
                }
            }
            #if os(iOS)
            HStack {
                Button { model.showModels = true } label: {
                    Label(modelLabel, systemImage: "chevron.up.chevron.down").lineLimit(1)
                }
                .disabled(model.isRunning)
                .accessibilityLabel("Choose model, \(modelLabel)")
                Spacer()
                if addingAttachment { Blocks().accessibilityLabel("Reading attachment") }
                if copying { Text("Copied") }
            }
            .font(.footnote)
            .padding(.horizontal, 12)
            phoneComposer
            #else
            HStack(alignment: .top, spacing: 10) {
                Text("›").font(.system(.body, design: .monospaced)).foregroundStyle(Theme.accent).accessibilityHidden(true)
                TextField(model.isRunning ? (model.agentName.map { "Send to stop \($0) and ask this instead…" } ?? "Add a note…") : "Message \(model.agentName ?? "Hermes")", text: $model.draft, axis: .vertical)
                    .textFieldStyle(.plain)
                    .lineLimit(1...6)
                    .focused($composerFocused)
                    .accessibilityLabel(model.isRunning ? "Note to current reply" : "Message")
            }
            HStack(spacing: 14) {
                Button { model.showModels = true } label: {
                    Label(modelLabel, systemImage: "chevron.up.chevron.down")
                        .lineLimit(1)
                }
                .font(.system(.footnote, design: .monospaced))
                .buttonStyle(.bordered)
                .disabled(model.isRunning)
                .accessibilityLabel("Choose model, \(modelLabel)")

                Spacer(minLength: 0)

                if addingAttachment { Blocks().accessibilityLabel("Reading attachment") }
                if copying { Text("Copied").foregroundStyle(Theme.textDim) }
                Button { importFiles = true } label: { Image(systemName: "paperclip").frame(minWidth: 34, minHeight: 40) }
                    .accessibilityLabel("Attach files")
                    .disabled(addingAttachment || model.isRunning)
                PhotosPicker(
                    selection: $photos,
                    maxSelectionCount: max(1, Attachment.maxCount - model.attachments.count),
                    matching: .any(of: [.images, .videos]),
                    preferredItemEncoding: .compatible
                ) {
                    Image(systemName: "photo").frame(minWidth: 34, minHeight: 40)
                }
                    .accessibilityLabel("Attach photos or videos")
                    .disabled(addingAttachment || model.isRunning || model.attachments.count >= Attachment.maxCount)
                if model.isRunning || model.stopping {
                    Button { Task { await model.stop() } } label: {
                        Image(systemName: "stop.fill").font(.system(size: 17))
                            .frame(width: 44, height: 44).contentShape(Rectangle())
                    }
                        .accessibilityLabel("Stop reply")
                        .keyboardShortcut(.escape, modifiers: [])
                        .disabled(model.stopping)
                        .foregroundStyle(model.stopping ? Theme.textFaint : Theme.error)
                }
                Button { Task { await model.send() } } label: {
                    Image(systemName: "paperplane.fill").font(.system(size: 17))
                        .frame(width: 44, height: 44).contentShape(Rectangle())
                }
                .accessibilityLabel(model.lastSteer != nil ? "Redirect reply" : model.isRunning ? "Steer reply" : "Send message")
                .keyboardShortcut(.return, modifiers: [.command])
                .disabled(sendDisabled)
                .foregroundStyle(sendDisabled ? Theme.textFaint : Theme.accent)
            }
            .font(.body)
            .buttonStyle(.borderless)
            #endif
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .frame(maxWidth: 720)
        .frame(maxWidth: .infinity)
    }

    #if os(iOS)
    private var phoneComposer: some View {
        let showSend = !model.isRunning || !model.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || model.lastSteer != nil
        let recipient = model.agentName ?? "Hermes"
        let field = HStack(spacing: 6) {
            Menu {
                Button("Photos or videos", systemImage: "photo") { pickPhotos = true }
                Button("Files", systemImage: "folder") { importFiles = true }
            } label: {
                Image(systemName: "plus").frame(width: 44, height: 44)
            }
            .accessibilityLabel("Attach")
            .disabled(addingAttachment || model.isRunning || model.attachments.count >= Attachment.maxCount)
            .photosPicker(isPresented: $pickPhotos, selection: $photos,
                          maxSelectionCount: max(1, Attachment.maxCount - model.attachments.count),
                          matching: .any(of: [.images, .videos]), preferredItemEncoding: .compatible)
            TextField(model.isRunning ? "Steer \(recipient)" : "Message \(recipient)", text: $model.draft, axis: .vertical)
                .textFieldStyle(.plain)
                .lineLimit(1...6)
                .focused($composerFocused)
                .accessibilityLabel("Message")
            if model.isRunning {
                Button { Task { await model.stop() } } label: {
                    Image(systemName: "stop.fill")
                        .frame(width: 44, height: 44)
                        .background(Theme.accent, in: Circle())
                        .foregroundStyle(Theme.canvas)
                }
                .disabled(model.stopping)
                .accessibilityLabel("Stop reply")
                .keyboardShortcut(.escape, modifiers: [])
            }
            if showSend {
                Button { Task { await model.send() } } label: {
                    Image(systemName: sendDisabled ? "paperplane" : "arrow.up")
                        .font(.body.bold())
                        .frame(width: 44, height: 44)
                        .background(Theme.accent.opacity(sendDisabled ? 0.15 : 1), in: Circle())
                        .foregroundStyle(sendDisabled ? Theme.textDim : Theme.canvas)
                }
                .disabled(sendDisabled)
                .accessibilityLabel(model.isRunning ? "Steer reply" : "Send message")
                .keyboardShortcut(.return, modifiers: [.command])
            }
        }
        .buttonStyle(.plain)
        .padding(6)
        let shape = RoundedRectangle(cornerRadius: 27, style: .continuous)
        return Group {
            if #available(iOS 26.0, *) {
                field.glassEffect(.regular, in: shape)
            } else {
                field.background(.regularMaterial, in: shape)
            }
        }
    }
    #endif

    /// Dropped/pasted content: text goes to the draft, files and images become attachments.
    private func handleDrop(_ items: [Dropped]) {
        for item in items {
            switch item {
            case let .text(text):
                model.draft += text
            case let .file(attachment):
                if model.isRunning {
                    model.error = "Files can be sent once the reply has finished."
                } else {
                    model.add(attachment)
                }
            }
        }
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

private struct HostFileSheet: View {
    let file: HostFilePosition
    let client: BridgeClient
    let threadID: String
    @Environment(\.dismiss) private var dismiss
    @State private var preview: HostFilePreview?
    @State private var error: String?
    @State private var query = ""
    @State private var match: Int?
    @State private var noMatch = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text(preview?.name ?? "File preview").font(.headline)
                Spacer()
                Button("Close") { dismiss() }.buttonStyle(InterfrangeAction(tint: Theme.accent))
            }
            Text(preview?.displayPath ?? file.path)
                .font(.caption).foregroundStyle(Theme.textDim).textSelection(.enabled)
            if let error {
                Text(error).foregroundStyle(Theme.error)
            } else if let preview {
                if let content = preview.content {
                    textPreview(content, truncated: preview.truncated == true)
                } else if let id = preview.fileRef, !id.isEmpty {
                    let ref = MediaRef(id: id, name: preview.name, mime: preview.mimeType ?? "application/octet-stream", size: preview.size ?? -1)
                    ScrollView { MediaBlockView(name: preview.name, ref: ref) }
                } else {
                    Text("This file type has no preview.")
                }
            } else {
                ProgressView("Opening file…")
            }
            Spacer(minLength: 0)
        }
        .padding()
        .background(Theme.canvas)
        .task(id: file.id) {
            do {
                preview = try await client.readFile(file, threadID: threadID)
            } catch {
                if !Task.isCancelled { self.error = BridgeFailure.friendly(error) }
            }
        }
    }

    private func textPreview(_ content: String, truncated: Bool) -> some View {
        let lines = content.replacingOccurrences(of: "\\r\\n", with: "\\n")
            .replacingOccurrences(of: "\\r", with: "\\n").components(separatedBy: "\\n")
        return ScrollViewReader { scroll in
            HStack {
                TextField("Find in file", text: $query)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit { findNext(lines, scroll: scroll) }
                Button("Next") { findNext(lines, scroll: scroll) }.disabled(query.isEmpty)
                Button(truncated ? "Copy preview" : "Copy file") { Clipboard.copy(content) }
            }
            if noMatch { Text("No matches in the preview.").font(.caption) }
            if truncated { Text("The host returned a truncated preview.").font(.caption) }
            ScrollView([.vertical, .horizontal]) {
                LazyVStack(alignment: .leading, spacing: 2) {
                    ForEach(lines.indices, id: \.self) { index in
                        let number = index + 1
                        let selected = match == index || (file.line.map { number >= $0 && number <= (file.endLine ?? $0) } ?? false)
                        HStack(alignment: .firstTextBaseline) {
                            Text(String(number)).foregroundStyle(Theme.textDim)
                            Text(lines[index]).textSelection(.enabled)
                        }
                        .font(.system(.footnote, design: .monospaced))
                        .fixedSize(horizontal: true, vertical: false)
                        .padding(.horizontal, 6)
                        .background(selected ? Theme.accent.opacity(0.24) : Color.clear)
                        .id(index)
                    }
                }
            }
            .task(id: file.id) {
                if let line = file.line, line > 0, line <= lines.count {
                    await Task.yield()
                    scroll.scrollTo(line - 1, anchor: .center)
                }
            }
        }
    }

    private func findNext(_ lines: [String], scroll: ScrollViewProxy) {
        guard !query.isEmpty, !lines.isEmpty else { return }
        let start = match.map { $0 + 1 } ?? 0
        for offset in lines.indices {
            let index = (start + offset) % lines.count
            if lines[index].localizedCaseInsensitiveContains(query) {
                noMatch = false
                match = index
                scroll.scrollTo(index, anchor: .center)
                return
            }
        }
        noMatch = true
    }
}

private struct TranscriptRow: View {
    let item: ChatItem
    let model: ChatModel
    let experimental: Bool
    let copy: (String) -> Void

    var body: some View {
        switch item.content {
        case let .user(text, files):
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text("›").font(.system(.body, design: .monospaced)).foregroundStyle(Theme.accent).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 6) {
                    if !text.isEmpty { Text(hostFileLinks(AttributedString(text))).textSelection(.enabled).accessibilityLabel("You: \(text)") }
                    if !files.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(Array(files.enumerated()), id: \.offset) { _, file in
                                    SentAttachmentCardView(filename: file)
                                }
                            }
                        }
                    }
                    if !item.reactions.isEmpty {
                        Text(item.reactions.joined(separator: " ")).accessibilityLabel("Hermes reacted \(item.reactions.joined(separator: " "))")
                    }
                }
            }
        case let .assistant(text, streaming):
            if !text.isEmpty || streaming {
                VStack(alignment: .leading, spacing: 8) {
                    MarkdownView(text: text, copy: copy, live: streaming)
                    if streaming {
                        LoadingLabel(text: "Reply arriving…")
                    } else {
                        Button { copy(text) } label: { Label("Copy reply", systemImage: "document.on.document") }
                            .font(.system(.footnote, design: .monospaced))
                            .buttonStyle(InterfrangeAction(tint: Theme.textDim))
                    }
                }
            }
        case let .work(work):
            WorkFold(work: work, copy: copy, model: model, experimental: experimental)
        case let .note(text, isError):
            Text(hostFileLinks(AttributedString(text)))
                .font(.callout)
                .foregroundStyle(isError ? Theme.error : Theme.textDim)
                .textSelection(.enabled)
        case let .prompt(prompt):
            PromptCard(prompt: prompt, model: model)
        case let .activity(content):
            ActivityCardView(content: content, sendPrompt: model.sendGeneratedPrompt, copy: copy)
        case let .browserLive(content):
            BrowserLiveCardView(content: content, client: model.bridgeClient)
        case let .system(summary, detail):
            SystemRow(summary: summary, detail: detail)
        }
    }
}

/// A machinery notice: one dim mono line; the raw payload stays behind the chevron.
private struct SystemRow: View {
    let summary: String
    let detail: String
    @State private var expanded = false

    private var expandable: Bool { !detail.isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Button { expanded.toggle() } label: {
                HStack(spacing: 8) {
                    if expandable {
                        Image(systemName: expanded ? "chevron.down" : "chevron.right").accessibilityHidden(true)
                    }
                    Text(summary)
                    Spacer(minLength: 0)
                }
                .font(.system(.footnote, design: .monospaced))
            }
            .buttonStyle(InterfrangeAction(tint: Theme.textDim))
            .disabled(!expandable)
            .accessibilityLabel("System notice: \(summary)")
            .accessibilityHint(expanded ? "Collapses the raw notice" : "Expands the raw notice")
            if expanded && expandable {
                Text(detail)
                    .font(.system(.footnote, design: .monospaced))
                    .foregroundStyle(Theme.textFaint)
                    .textSelection(.enabled)
                    .padding(.leading, 12)
            }
        }
    }
}

private struct WorkFold: View {
    let work: Work
    let copy: (String) -> Void
    let model: ChatModel
    let experimental: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var expanded = false

    @State private var kaomojiIdx = 0

    private var headerLabel: String {
        if work.live {
            if let live = work.liveStatus, !live.isEmpty { return live }
            return reduceMotion ? "Working…" : Work.kaomojiFrames[kaomojiIdx % Work.kaomojiFrames.count]
        }
        return work.label
    }

    var body: some View {
        Group {
            if work.entries.isEmpty {
                if experimental && work.live && model.isRunning && model.connection == .connected {
                    HStack(spacing: 8) {
                        ExperimentalMotionView(kind: .phase, label: "Waiting for the agent")
                        Text(headerLabel).font(.system(.footnote, design: .monospaced)).foregroundStyle(Theme.textDim)
                    }
                } else {
                    LoadingLabel(text: headerLabel)
                }
            } else {
                VStack(alignment: .leading, spacing: 7) {
                    Hairline()
                    Button { expanded.toggle() } label: {
                        HStack(spacing: 8) {
                            if work.live { Blocks() }
                            Image(systemName: expanded ? "chevron.down" : "chevron.right").accessibilityHidden(true)
                            Text(headerLabel)
                            Spacer(minLength: 0)
                        }
                        .font(.system(.footnote, design: .monospaced))
                    }
                    .buttonStyle(InterfrangeAction(tint: Theme.textDim))
                    .accessibilityHint(expanded ? "Collapses reasoning and tool details" : "Expands reasoning and tool details")
                    if expanded {
                        ForEach(work.entries) { entry in
                            VStack(alignment: .leading, spacing: 5) {
                                switch entry.kind {
                                case .reasoning:
                                    MarkdownView(text: entry.text, copy: copy, live: work.live)
                                case let .tool(name):
                                    ToolWorkEntry(entry: entry, name: name, model: model)
                                }
                            }
                            .padding(.leading, 12)
                        }
                        .font(.callout)
                        .foregroundStyle(Theme.textDim)
                    }
                }
            }
        }
        .task(id: "\(work.live)-\(work.liveStatus ?? "")") {
            guard work.live, !reduceMotion else { return }
            if let live = work.liveStatus, !live.isEmpty {
                try? await Task.sleep(for: .seconds(5))
            }
            while !Task.isCancelled && work.live {
                try? await Task.sleep(for: .milliseconds(2600))
                kaomojiIdx = (kaomojiIdx + 1) % Work.kaomojiFrames.count
            }
        }
    }
}

private struct ToolWorkEntry: View {
    let entry: Work.Entry
    let name: String
    let model: ChatModel
    @Environment(\.openHostFile) private var openHostFile
    @State private var expanded = false
    @State private var showRaw = false
    @State private var expandedPrompts: Set<Int> = []
    @State private var fetched: String?
    @State private var fetchFailed = false
    @State private var fetching = false

    private var waiting: Bool { entry.pending && (entry.result ?? "").isEmpty && fetched == nil && !fetchFailed }
    private var output: String? { (entry.result ?? "").isEmpty ? fetched : entry.result }
    private var formattedLines: [ToolPresentationLine] {
        ToolPresentation.lines(name: name, args: entry.text, result: output ?? "")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button { expanded.toggle() } label: {
                Label(ToolPresentation.title(for: name), systemImage: expanded ? "chevron.down" : "chevron.right")
            }
            .buttonStyle(InterfrangeAction(tint: Theme.textBright))
            .accessibilityHint(expanded ? "Hide tool details" : "Show tool details")
            if expanded {
                ForEach(Array(formattedLines.enumerated()), id: \.offset) { idx, row in
                    VStack(alignment: .leading, spacing: 2) {
                        if let label = row.label, !label.isEmpty {
                            Text(label)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(Theme.textFaint)
                        }
                        let isFull = expandedPrompts.contains(idx)
                        let shown = (isFull ? row.fullText : nil) ?? row.text
                        if row.kind == "markdown" {
                            MarkdownView(text: shown, copy: Clipboard.copy)
                        } else if let path = row.filePath, let openHostFile {
                            Button(shown) {
                                openHostFile(.init(path: path, line: row.line, endLine: row.endLine))
                            }
                            .buttonStyle(InterfrangeAction(tint: Theme.accent))
                        } else {
                            Text(hostFileLinks(AttributedString(shown)))
                                .font(.subheadline)
                                .foregroundStyle(Theme.text)
                                .textSelection(.enabled)
                        }
                        if ["prompt", "question", "markdown"].contains(row.kind), let prompt = row.fullText {
                            Button("Copy " + (row.label?.lowercased() ?? "text")) { Clipboard.copy(prompt) }
                                .font(.caption)
                                .buttonStyle(InterfrangeAction(tint: Theme.accent))
                        }
                        if let detail = row.detail, !detail.isEmpty {
                            Text(detail)
                                .font(.caption)
                                .foregroundStyle(Theme.textFaint)
                                .textSelection(.enabled)
                        }
                        if let full = row.fullText, full.count > row.text.count {
                            Button(isFull ? "Show less" : "Show full " + (row.label?.lowercased() ?? "text")) {
                                if isFull { expandedPrompts.remove(idx) } else { expandedPrompts.insert(idx) }
                            }
                            .font(.caption)
                            .buttonStyle(InterfrangeAction(tint: Theme.accent))
                        }
                    }
                    .padding(.bottom, 2)
                }
                if waiting || fetching {
                    Text("Loading output…").foregroundStyle(Theme.textFaint)
                }
                if fetchFailed {
                    Text("Couldn’t load this tool output.")
                        .foregroundStyle(Theme.error)
                    Button("Retry") {
                        fetchFailed = false
                        fetched = nil
                        Task { await loadOutput() }
                    }
                    .buttonStyle(InterfrangeAction(tint: Theme.accent))
                }
                Button(showRaw ? "Hide raw details" : "Show raw details") { showRaw.toggle() }
                    .font(.caption)
                    .buttonStyle(InterfrangeAction(tint: Theme.accent))
                if showRaw {
                    if !entry.text.isEmpty {
                        Text(ToolPresentation.rawDetails(entry.text)).font(.system(.footnote, design: .monospaced)).textSelection(.enabled)
                    }
                    if let result = output, !result.isEmpty {
                        Text(ToolPresentation.rawDetails(result)).font(.system(.footnote, design: .monospaced)).textSelection(.enabled)
                    }
                }
            }
        }
        .font(.system(.footnote, design: .monospaced))
        // Reopened threads leave tool output on the bridge; it loads the first time the entry opens.
        .task(id: expanded) {
            if expanded, waiting { await loadOutput() }
        }
    }

    private func loadOutput() async {
        guard !fetching else { return }
        fetching = true
        defer { fetching = false }
        if let value = await model.toolOutput(entry.id) {
            fetched = value
            fetchFailed = false
        } else {
            fetched = nil
            fetchFailed = true
        }
    }
}

private struct PromptCard: View {
    let prompt: Prompt
    let model: ChatModel
    @State private var response = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            Hairline()
            Text(prompt.kind == .approval ? "APPROVAL" : "QUESTION")
                .font(.system(.footnote, design: .monospaced)).foregroundStyle(Theme.accent)
                .accessibilityAddTraits(.isHeader)
            Text(prompt.question).foregroundStyle(Theme.textBright)
            if !prompt.detail.isEmpty {
                Text(prompt.detail).font(.system(.footnote, design: .monospaced)).textSelection(.enabled)
            }
            if let answer = prompt.answer {
                Text(answer).foregroundStyle(Theme.textDim).font(.footnote)
            } else {
                VStack(alignment: .leading, spacing: 9) {
                    ForEach(prompt.choices) { choice in
                        Button(choice.label) { Task { await model.respond(prompt, value: choice.value) } }
                            .buttonStyle(InterfrangeAction())
                    }
                    if prompt.kind == .clarify {
                        TextField("Your answer", text: $response)
                            .textFieldStyle(.roundedBorder)
                        Button("Answer") { Task { await model.respond(prompt, value: response) } }
                            .buttonStyle(InterfrangeAction()).disabled(response.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
                .disabled(model.responding.contains(prompt.promptId))
            }
            if let error = model.promptErrors[prompt.promptId] {
                Text(error).font(.footnote).foregroundStyle(Theme.error)
            }
            Hairline()
        }
    }
}

private struct ModelPicker: View {
    private struct Choice: Hashable {
        let model: String
        let provider: String?
    }

    let model: ChatModel
    @Environment(\.dismiss) private var dismiss
    @State private var search = ""
    @State private var refreshVersion = 0
    @State private var fusionStep = 0
    @State private var fusionLead: Choice?
    @State private var effortChoice: Choice?
    @State private var efforts: [String] = []

    private func display(_ value: String, in provider: ModelProvider) -> String {
        ModelNames.labels(provider.models ?? [], names: provider.names ?? [:])[value] ?? ModelNames.pretty(value)
    }

    private func choices(for provider: ModelProvider) -> [Choice] {
        (provider.models ?? []).filter {
            search.isEmpty || $0.localizedCaseInsensitiveContains(search) || display($0, in: provider).localizedCaseInsensitiveContains(search)
        }.map { Choice(model: $0, provider: provider.slug) }
    }

    private var selection: Binding<Choice?> {
        Binding {
            if fusionStep != 0 { return nil }
            return model.modelProviders.lazy.flatMap { provider in choices(for: provider).map { (choice: $0, display: display($0.model, in: provider)) } }
                .first { $0.choice.model == model.modelName || $0.display == model.modelName }?.choice
        } set: { choice in
            guard let choice else { return }
            if fusionStep == 1, choice.provider != nil {
                fusionLead = choice
                fusionStep = 2
                search = ""
            } else if fusionStep == 2, let lead = fusionLead, let leadProvider = lead.provider, let sideProvider = choice.provider {
                Task { await model.enableFusion(lead: FusionModel(model: lead.model, provider: leadProvider), sidekick: FusionModel(model: choice.model, provider: sideProvider)) }
            } else if fusionStep == 0 {
                Task { await model.selectModel(choice.model, provider: choice.provider) }
            }
        }
    }

    var body: some View {
        NavigationStack {
            List {
                if model.agentName == nil && fusionStep == 0 {
                    Section("Fusion routing") {
                        if let pair = model.fusionStatus?.defaults {
                            Text("Hermes pair: \(ModelNames.pretty(pair.lead.model)) + \(ModelNames.pretty(pair.sidekick.model))")
                                .font(.footnote).foregroundStyle(Theme.textDim)
                            Button("Use Hermes pair") { Task { await model.enableFusion(lead: pair.lead, sidekick: pair.sidekick) } }
                                .disabled(model.completing || model.fusionStatus?.available != true)
                        }
                        if model.fusionStatus == nil {
                            // Hold the pair's rows while it loads so the model list below does not jump when it arrives.
                            Text("Hermes pair: …").font(.footnote).foregroundStyle(Theme.textDim)
                            Button("Use Hermes pair") {}.disabled(true)
                            Text(model.loadingModels ? "Checking Fusion setup…" : "Couldn’t check Fusion setup. Refresh to try again.")
                                .font(.footnote).foregroundStyle(Theme.textDim)
                        } else if model.fusionStatus?.available == false {
                            Text("Add an OpenRouter key to the bridge to enable routing.")
                                .font(.footnote).foregroundStyle(Theme.textDim)
                        }
                        Button(model.fusionRoutingActive ? "Change Fusion models" : "Choose other Fusion models") { fusionStep = 1; search = "" }
                            .disabled(model.completing)
                        Text("The request and recent chat context are sent to OpenRouter for classification.")
                            .font(.footnote).foregroundStyle(Theme.textDim)
                    }
                }
                if fusionStep != 0 {
                    Button("Cancel setup") { fusionStep = 0; fusionLead = nil }
                        .disabled(model.completing)
                } else if model.fusionActive && !model.fusionRoutingActive {
                    Section("Fusion") {
                        Text("Lead: \(ModelNames.pretty(model.modelName)). The lead delegates when useful.")
                            .font(.footnote).foregroundStyle(Theme.textDim)
                    }
                }
                if model.loadingModels { LoadingLabel(text: refreshVersion > 0 ? "Refreshing providers…" : "Loading models…") }
                if let error = model.error { Text(error).foregroundStyle(Theme.error) }
                if !model.modelProviders.isEmpty {
                    ForEach(Array(model.modelProviders.enumerated()), id: \.offset) { _, provider in
                        let models = choices(for: provider)
                        if !models.isEmpty {
                            Section(provider.name ?? provider.slug ?? "Provider") {
                                ForEach(models, id: \.self) { choice in
                                    Button {
                                        let levels = provider.reasoningChoices(for: choice.model)
                                        if model.agentName == nil && fusionStep == 0 && !levels.isEmpty {
                                            efforts = levels
                                            effortChoice = choice
                                        } else {
                                            selection.wrappedValue = choice
                                        }
                                    } label: {
                                        HStack {
                                            Text(display(choice.model, in: provider))
                                            Spacer()
                                            if selection.wrappedValue == choice {
                                                Image(systemName: "checkmark")
                                                    .accessibilityLabel("Selected")
                                            }
                                        }
                                        .contentShape(Rectangle())
                                    }
                                    .disabled(model.completing || (fusionStep != 0 && choice.provider == nil))
                                }
                            }
                        }
                    }
                }
                if model.modelProviders.isEmpty && !model.loadingModels {
                    Text(model.agentName.map { "\($0) doesn't offer a model choice." } ?? "No models available").foregroundStyle(Theme.textDim)
                }
            }
            .scrollContentBackground(.hidden)
            .background { Theme.canvas.ignoresSafeArea() }
            .searchable(text: $search, prompt: "Search models")
            .navigationTitle(fusionStep == 1 ? "Choose the lead" : fusionStep == 2 ? "Choose the sidekick" : "Model")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                ToolbarItem(placement: .primaryAction) {
                    Button { refreshVersion += 1 } label: { Image(systemName: "arrow.clockwise") }
                        .accessibilityLabel("Refresh model providers")
                        .disabled(model.loadingModels)
                }
            }
            #if os(iOS)
            .toolbarBackground(Theme.sidebar, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            #endif
        }
        .background { Theme.canvas.ignoresSafeArea() }
        .confirmationDialog("Reasoning effort", isPresented: Binding(
            get: { effortChoice != nil }, set: { if !$0 { effortChoice = nil } }
        ), titleVisibility: .visible, presenting: effortChoice) { choice in
            Button("Keep current setting") { selection.wrappedValue = choice }
            ForEach(efforts, id: \.self) { effort in
                Button(effort == "none" ? "Off" : effort == "xhigh" ? "Extra High" : effort.capitalized) {
                    Task { await model.selectModel(choice.model, provider: choice.provider, effort: effort) }
                }
            }
        }
        .alert("Confirm model change", isPresented: Binding(
            get: { model.modelChallenge != nil }, set: { if !$0 { model.modelChallenge = nil } }
        ), presenting: model.modelChallenge) { change in
            Button("Cancel", role: .cancel) {}
            Button("Confirm") {
                Task {
                    guard model.threadID == change.thread else { return }
                    await model.selectModel(change.model, provider: change.provider, effort: change.effort, confirm: change.token)
                }
            }
        } message: { change in Text(change.message) }
        .onDisappear { model.modelChallenge = nil }
        .task(id: refreshVersion) { await model.loadModels(refresh: refreshVersion > 0) }
        #if os(iOS)
        .presentationBackground(Theme.canvas)
        #endif
        #if os(macOS)
        .frame(minWidth: 440, minHeight: 450)
        #endif
    }
}

/// Robust Transferable loader for PhotosPicker items: uses FileRepresentation first so iCloud,
/// HEIC, Live Photos, and videos never fail with nil Data.self on iOS.
private struct PickedMedia: Transferable, Sendable {
    let name: String
    let mimeType: String
    let data: Data

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .item) { received in
            let url = received.file
            let bytes = try Data(contentsOf: url, options: .mappedIfSafe)
            let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
            return PickedMedia(name: url.lastPathComponent, mimeType: mime, data: bytes)
        }
    }

    static func load(from item: PhotosPickerItem, index: Int) async throws -> PickedMedia {
        if let file = try? await item.loadTransferable(type: PickedMedia.self), !file.data.isEmpty {
            return file
        }
        guard let data = try await item.loadTransferable(type: Data.self), !data.isEmpty else {
            throw BridgeFailure.emptyFile
        }
        let type = item.supportedContentTypes.first { $0.conforms(to: .image) || $0.conforms(to: .movie) }
        let ext = type?.preferredFilenameExtension ?? "jpg"
        let mime = type?.preferredMIMEType ?? "image/jpeg"
        return PickedMedia(name: "Photo-\(index + 1).\(ext)", mimeType: mime, data: data)
    }
}

private struct SentAttachmentCardView: View {
    let filename: String

    private var badge: String {
        let ext = (filename as NSString).pathExtension.lowercased()
        switch ext {
        case "png", "jpg", "jpeg", "gif", "webp", "heic", "avif", "bmp", "svg": return "IMG"
        case "mp4", "mov", "webm", "mkv", "m4v": return "VID"
        case "mp3", "wav", "m4a", "ogg", "flac": return "AUD"
        case "pdf": return "PDF"
        case "zip", "tar", "gz", "7z", "rar": return "ZIP"
        case "json", "yaml", "yml", "xml", "csv", "ts", "tsx", "js", "py", "cs", "kt", "swift", "rs", "go", "md": return "CODE"
        default: return "FILE"
        }
    }

    var body: some View {
        HStack(spacing: 8) {
            Text(badge)
                .font(.system(size: 10, design: .monospaced))
                .foregroundStyle(Theme.accent)
                .padding(.horizontal, 5)
                .padding(.vertical, 2)
                .background(RoundedRectangle(cornerRadius: 4, style: .continuous).fill(Theme.sidebar))
                .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).stroke(Theme.border, lineWidth: 1))
            Text(filename)
                .font(.system(size: 12, design: .monospaced))
                .foregroundStyle(Theme.textBright)
                .lineLimit(1)
                .frame(maxWidth: 190, alignment: .leading)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.raised))
        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(Theme.border, lineWidth: 1))
        .accessibilityLabel("Attachment, \(filename)")
    }
}

/// What a drop or paste carries. Text is tried first; anything else is read into an attachment
/// while the system's temporary copy still exists (inside the importing closure).
enum Dropped: Transferable {
    case text(String)
    case file(Attachment)

    static var transferRepresentation: some TransferRepresentation {
        DataRepresentation(importedContentType: .plainText) { data in Dropped.text(String(decoding: data, as: UTF8.self)) }
        FileRepresentation(importedContentType: .item) { received in
            Dropped.file(try await Attachment.read(received.file))
        }
    }
}
