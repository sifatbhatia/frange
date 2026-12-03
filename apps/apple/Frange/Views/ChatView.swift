import FrangeKit
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct ChatView: View {
    @Bindable var model: ChatModel
    let settings: SettingsModel
    @State private var importFiles = false
    @State private var photo: PhotosPickerItem?
    @State private var addingAttachment = false
    @State private var copying = false
    @FocusState private var composerFocused: Bool

    var body: some View {
        transcript.safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(spacing: 0) {
                Hairline()
                composer
            }
            .background(Theme.canvas, ignoresSafeAreaEdges: .bottom)
        }
        .foregroundStyle(Theme.text)
        .safeAreaInset(edge: .top, spacing: 0) { Hairline() }
        .background { Theme.canvas.ignoresSafeArea() }
        .sheet(isPresented: $model.showModels) { ModelPicker(model: model) }
        .fileImporter(isPresented: $importFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            Task { @MainActor in
                let thread = model.threadID
                addingAttachment = true
                defer { addingAttachment = false }
                do {
                    for url in try result.get() {
                        let attachment = try await Attachment.read(url)
                        guard model.threadID == thread else { return }
                        model.add(attachment)
                    }
                } catch { model.error = BridgeFailure.friendly(error) }
            }
        }
        .task(id: photo) {
            guard let photo else { return }
            let thread = model.threadID
            addingAttachment = true
            defer {
                if self.photo == photo { self.photo = nil }
                addingAttachment = false
            }
            do {
                guard let data = try await photo.loadTransferable(type: Data.self) else { throw BridgeFailure.emptyFile }
                try Task.checkCancellation()
                guard model.threadID == thread else { return }
                let type = photo.supportedContentTypes.first { $0.conforms(to: .image) }
                let name = "Photo." + (type?.preferredFilenameExtension ?? "jpg")
                let mime = type?.preferredMIMEType ?? "image/jpeg"
                model.add(try Attachment.make(name: name, mimeType: mime, data: data))
            } catch {
                if !Task.isCancelled { model.error = BridgeFailure.friendly(error) }
            }
        }
        .task(id: model.draft) { await model.completeSlash(model.draft) }
    }

    private var transcript: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    if model.opening {
                        LoadingLabel(text: "Opening conversation…")
                    } else if model.transcript.items.isEmpty {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(Date.now, format: .dateTime.weekday(.wide).month(.wide).day())
                                .font(.system(.caption, design: .monospaced)).foregroundStyle(Theme.textDim)
                            Text("Frange").font(.system(.subheadline, design: .monospaced)).foregroundStyle(Theme.textBright)
                        }
                        .padding(.vertical, 24)
                    } else {
                        ForEach(Array(model.transcript.items.suffix(200))) { item in
                            TranscriptRow(item: item, model: model, copy: copy)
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
            .defaultScrollAnchor(.bottom)
            .onChange(of: model.transcript.items.last) { _, _ in
                if model.isRunning { proxy.scrollTo("transcript-end", anchor: .bottom) }
            }
        }
        .id(model.threadID)
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 9) {
            if let error = model.error { Text(error).foregroundStyle(Theme.error).font(.caption) }
            if let steer = model.lastSteer {
                Button { Task { await model.send() } } label: {
                    Label("Steered · Redirect", systemImage: "arrow.uturn.backward")
                }
                .font(.system(.caption, design: .monospaced))
                .buttonStyle(FrangeAction())
                .accessibilityHint("Interrupts the current reply and resends \(steer.text) as a fresh message")
            }
            if !model.suggestions.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(model.suggestions.enumerated()), id: \.offset) { _, item in
                        Button { model.applySuggestion(item); composerFocused = true } label: {
                            HStack {
                                Text(item.display ?? item.text ?? "").font(.system(.caption, design: .monospaced))
                                if let meta = item.meta { Text(meta).font(.caption).foregroundStyle(Theme.textDim) }
                            }
                        }.buttonStyle(FrangeAction())
                    }
                }
            }
            if !model.attachments.isEmpty {
                ScrollView(.horizontal) {
                    HStack {
                        ForEach(model.attachments) { file in
                            Button { model.remove(file) } label: { Label(file.name, systemImage: "xmark.circle") }
                                .buttonStyle(FrangeAction())
                                .accessibilityLabel("Remove \(file.name)")
                        }
                    }
                    .font(.caption)
                }
            }
            HStack(alignment: .top, spacing: 10) {
                Text("›").font(.system(.body, design: .monospaced)).foregroundStyle(Theme.accent).accessibilityHidden(true)
                TextField(model.isRunning ? "Add a note…" : "Write a message…", text: $model.draft, axis: .vertical)
                    .textFieldStyle(.plain)
                    .lineLimit(1...6)
                    .focused($composerFocused)
                    .accessibilityLabel(model.isRunning ? "Note to current reply" : "Message")
            }
            HStack(spacing: 14) {
                Button { model.showModels = true } label: {
                    Text(ModelNames.pretty(model.modelName)).lineLimit(1)
                }
                .buttonStyle(FrangeAction())
                .disabled(model.agentName != nil || model.isRunning)
                .accessibilityLabel("Choose model, \(ModelNames.pretty(model.modelName))")

                Spacer(minLength: 0)

                if addingAttachment { Blocks().accessibilityLabel("Reading attachment") }
                if copying { Text("Copied").foregroundStyle(Theme.textDim) }
                Button { importFiles = true } label: { Image(systemName: "paperclip") }
                    .accessibilityLabel("Attach files")
                    .disabled(addingAttachment || model.isRunning)
                PhotosPicker(selection: $photo, matching: .images, preferredItemEncoding: .current) { Image(systemName: "photo") }
                    .accessibilityLabel("Attach a photo")
                    .disabled(addingAttachment || model.isRunning)
                if model.isRunning || model.stopping {
                    Button { Task { await model.stop() } } label: { Image(systemName: "stop.fill") }
                        .accessibilityLabel("Stop reply")
                        .keyboardShortcut(.escape, modifiers: [])
                        .disabled(model.stopping)
                }
                Button { Task { await model.send() } } label: {
                    Image(systemName: model.isRunning ? "arrow.turn.down.right" : "arrow.up")
                        .padding(4)
                }
                .accessibilityLabel(model.lastSteer != nil ? "Redirect reply" : model.isRunning ? "Steer reply" : "Send message")
                .keyboardShortcut(.return, modifiers: [.command])
                .disabled(model.opening || model.stopping || model.steering || model.completing ||
                          (model.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && model.attachments.isEmpty && model.lastSteer == nil))
            }
            .font(.system(.caption, design: .monospaced))
            .buttonStyle(FrangeAction())
        }
        .padding(12)
        .frame(maxWidth: 720)
        .frame(maxWidth: .infinity)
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

private struct TranscriptRow: View {
    let item: ChatItem
    let model: ChatModel
    let copy: (String) -> Void

    var body: some View {
        switch item.content {
        case let .user(text, files):
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text("›").font(.system(.body, design: .monospaced)).foregroundStyle(Theme.accent).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 6) {
                    if !text.isEmpty { Text(text).textSelection(.enabled).accessibilityLabel("You: \(text)") }
                    ForEach(Array(files.enumerated()), id: \.offset) { _, file in
                        Label(file, systemImage: "paperclip").font(.caption).foregroundStyle(Theme.textDim)
                            .accessibilityLabel("Attachment, \(file)")
                    }
                }
            }
        case let .assistant(text, streaming):
            if !text.isEmpty || streaming {
                VStack(alignment: .leading, spacing: 8) {
                    MarkdownView(text: text, copy: copy)
                    if streaming {
                        LoadingLabel(text: "Reply arriving…")
                    } else {
                        Button { copy(text) } label: { Label("Copy reply", systemImage: "document.on.document") }
                            .font(.system(.caption, design: .monospaced))
                            .buttonStyle(FrangeAction(tint: Theme.textDim))
                    }
                }
            }
        case let .work(work):
            WorkFold(work: work)
        case let .note(text, isError):
            Text(text)
                .font(.subheadline)
                .foregroundStyle(isError ? Theme.error : Theme.textDim)
                .textSelection(.enabled)
        case let .prompt(prompt):
            PromptCard(prompt: prompt, model: model)
        case let .activity(content):
            ActivityCardView(content: content, sendPrompt: model.sendGeneratedPrompt)
        }
    }
}

private struct WorkFold: View {
    let work: Work
    @State private var expanded = false

    var body: some View {
        if work.entries.isEmpty {
            LoadingLabel(text: work.label)
        } else {
            VStack(alignment: .leading, spacing: 7) {
                Hairline()
                Button { expanded.toggle() } label: {
                    HStack(spacing: 8) {
                        if work.live { Blocks() }
                        Image(systemName: expanded ? "chevron.down" : "chevron.right").accessibilityHidden(true)
                        Text(work.label)
                        Spacer(minLength: 0)
                    }
                    .font(.system(.caption, design: .monospaced))
                }
                .buttonStyle(FrangeAction(tint: Theme.textDim))
                .accessibilityHint(expanded ? "Collapses reasoning and tool details" : "Expands reasoning and tool details")
                if expanded {
                    ForEach(work.entries) { entry in
                        VStack(alignment: .leading, spacing: 5) {
                            switch entry.kind {
                            case .reasoning:
                                Text(entry.text).textSelection(.enabled)
                            case let .tool(name):
                                Label(name, systemImage: "terminal").font(.system(.caption, design: .monospaced)).foregroundStyle(Theme.textBright)
                                if !entry.text.isEmpty {
                                    Text(entry.text).font(.system(.caption, design: .monospaced)).textSelection(.enabled)
                                }
                                if let result = entry.result, !result.isEmpty {
                                    Text(result).font(.system(.caption, design: .monospaced)).textSelection(.enabled)
                                }
                            }
                        }
                        .padding(.leading, 12)
                    }
                    .font(.subheadline)
                    .foregroundStyle(Theme.textDim)
                }
            }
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
                .font(.system(.caption, design: .monospaced)).foregroundStyle(Theme.accent)
                .accessibilityAddTraits(.isHeader)
            Text(prompt.question).foregroundStyle(Theme.textBright)
            if !prompt.detail.isEmpty {
                Text(prompt.detail).font(.system(.caption, design: .monospaced)).textSelection(.enabled)
            }
            if let answer = prompt.answer {
                Text(answer).foregroundStyle(Theme.textDim).font(.caption)
            } else {
                VStack(alignment: .leading, spacing: 9) {
                    ForEach(prompt.choices) { choice in
                        Button(choice.label) { Task { await model.respond(prompt, value: choice.value) } }
                            .buttonStyle(FrangeAction())
                    }
                    if prompt.kind == .clarify {
                        TextField("Your answer", text: $response)
                            .textFieldStyle(.roundedBorder)
                        Button("Answer") { Task { await model.respond(prompt, value: response) } }
                            .buttonStyle(FrangeAction()).disabled(response.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
                .disabled(model.responding.contains(prompt.promptId))
            }
            if let error = model.promptErrors[prompt.promptId] {
                Text(error).font(.caption).foregroundStyle(Theme.error)
            }
            Hairline()
        }
    }
}

private struct ModelPicker: View {
    let model: ChatModel
    @Environment(\.dismiss) private var dismiss
    @State private var search = ""
    @State private var refreshVersion = 0

    var body: some View {
        NavigationStack {
            List {
                if model.loadingModels { LoadingLabel(text: refreshVersion > 0 ? "Refreshing providers…" : "Loading models…") }
                if let error = model.error { Text(error).foregroundStyle(Theme.error) }
                ForEach(Array(model.modelProviders.enumerated()), id: \.offset) { _, provider in
                    let models = (provider.models ?? []).filter { search.isEmpty || $0.localizedCaseInsensitiveContains(search) || ModelNames.pretty($0).localizedCaseInsensitiveContains(search) }
                    if !models.isEmpty {
                        Section(provider.name ?? provider.slug ?? "Provider") {
                            ForEach(models, id: \.self) { value in
                                Button {
                                    Task { await model.selectModel(value, provider: provider.slug) }
                                } label: {
                                    HStack {
                                        Text(ModelNames.pretty(value))
                                        Spacer()
                                        if model.modelName == value { Image(systemName: "checkmark").accessibilityLabel("Selected") }
                                    }
                                }.buttonStyle(FrangeAction())
                            }
                        }
                    }
                }
                if model.modelProviders.isEmpty && !model.loadingModels { Text("No models available").foregroundStyle(Theme.textDim) }
            }
            .scrollContentBackground(.hidden)
            .background { Theme.canvas.ignoresSafeArea() }
            .searchable(text: $search, prompt: "Search models")
            .navigationTitle("Model")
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
        .task(id: refreshVersion) { await model.loadModels(refresh: refreshVersion > 0) }
        #if os(iOS)
        .presentationBackground(Theme.canvas)
        #endif
        #if os(macOS)
        .frame(minWidth: 440, minHeight: 450)
        #endif
    }
}
