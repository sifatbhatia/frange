import FrangeKit
import SwiftUI

struct WorkspaceView: View {
    @State private var sidebar: SidebarModel
    @State private var chat: ChatModel
    @State private var compactColumn: NavigationSplitViewColumn = .detail
    @State private var showSettings = false
    let pairing: PairingModel
    let settings: SettingsModel
    #if DEBUG
    var onChatShown: (@MainActor (ChatModel) -> Void)?
    #endif

    init(pairing: PairingModel, settings: SettingsModel) {
        self.pairing = pairing
        self.settings = settings
        _sidebar = State(initialValue: SidebarModel(client: pairing.client))
        _chat = State(initialValue: ChatModel(client: pairing.client, settings: settings))
    }

    var body: some View {
        NavigationSplitView(preferredCompactColumn: $compactColumn) {
            SidebarView(model: sidebar, chat: chat, open: open, newChat: newChat)
                .navigationTitle("Frange")
                .navigationSplitViewColumnWidth(min: 220, ideal: 260, max: 330)
                #if os(iOS)
                .toolbar(.hidden, for: .bottomBar)
                #endif
        } detail: {
            ChatView(model: chat, settings: settings)
                #if DEBUG
                .onAppear { onChatShown?(chat) }
                #endif
                .toolbar {
                    ToolbarItem(placement: .navigation) {
                        HStack(spacing: 8) {
                            Emblem()
                            Text("Frange").foregroundStyle(Theme.textBright)
                            if chat.title != "Frange" {
                                Text(chat.title).foregroundStyle(Theme.textDim).lineLimit(1)
                            }
                        }
                        .font(.system(.subheadline, design: .monospaced))
                        .accessibilityAddTraits(.isHeader)
                    }
                    ToolbarItem(placement: .primaryAction) {
                        Button { showSettings = true } label: { Image(systemName: "gearshape") }
                            .accessibilityLabel("Settings")
                    }
                }
                #if os(iOS)
                .toolbar(.hidden, for: .bottomBar)
                .toolbarBackground(Theme.sidebar, for: .navigationBar)
                .toolbarBackground(.visible, for: .navigationBar)
                #endif
        }
        .background { Theme.canvas.ignoresSafeArea() }
        .tint(Theme.accent)
        .task { await sidebar.refreshCatalogue() }
        .task(id: chat.threadID) { await chat.loadCurrentModel() }
        .task(id: sidebar.search) { await sidebar.searchSessions() }
        .task(id: chat.agentThreadsVersion) {
            guard chat.agentThreadsVersion > 0 else { return }
            await sidebar.refreshAgentThreads()
        }
        .task(id: chat.finishedRuns) {
            guard chat.finishedRuns > 0 else { return }
            do {
                try await Task.sleep(for: .milliseconds(2500))
                await sidebar.searchSessions(debounce: false)
                await chat.updateTitle(from: sidebar.sessions)
                await sidebar.refreshAgentThreads()
                try await Task.sleep(for: .milliseconds(2500))
                await sidebar.searchSessions(debounce: false)
                await chat.updateTitle(from: sidebar.sessions)
            } catch {}
        }
        .onDisappear { chat.dispose() }
        .sheet(isPresented: $showSettings) {
            SettingsView(settings: settings, demo: pairing.connection == .demo) {
                showSettings = false
                pairing.disconnect()
            }
        }
    }

    private func open(_ destination: ChatModel.Destination) {
        Task {
            await chat.open(destination)
            if chat.error == nil { compactColumn = .detail }
        }
    }

    private func newChat() {
        chat.newChat()
        compactColumn = .detail
    }
}

private struct SidebarView: View {
    @Bindable var model: SidebarModel
    let chat: ChatModel
    let open: (ChatModel.Destination) -> Void
    let newChat: () -> Void

    private struct Bucket {
        let title: String
        var rows: [SessionSummary]
    }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 10) {
                Button(action: newChat) { Label("New conversation", systemImage: "plus") }
                    .buttonStyle(FrangeAction())
                    .disabled(!chat.canChangeThread)
                    .padding(.vertical, 8)
                TextField("Search conversations", text: $model.search)
                    .textFieldStyle(.roundedBorder)
                    .accessibilityLabel("Search conversations")
                if !model.bots.isEmpty {
                    heading("Bots")
                    ForEach(model.bots.filter { $0.name != nil }, id: \.name) { bot in
                        if let name = bot.name {
                            let title = bot.title ?? name
                            row(title, key: "bot:" + name, subtitle: bot.preview) { open(.bot(profile: name, title: title)) }
                        }
                    }
                }

                if !model.agents.isEmpty {
                    heading("Coding agents")
                    ForEach(model.agents.filter { $0.id != nil }, id: \.id) { agent in
                        if let id = agent.id {
                            let name = agent.name ?? id
                            if agent.available == true, !model.projects.isEmpty {
                                Menu {
                                    Button("Default project") { open(.newAgent(id: id, name: name, project: nil)) }
                                    ForEach(model.projects.compactMap(\.name), id: \.self) { project in
                                        Button(project) { open(.newAgent(id: id, name: name, project: project)) }
                                    }
                                } label: {
                                    Label(name, systemImage: "terminal")
                                        .font(.subheadline)
                                        .foregroundStyle(Theme.accent)
                                }
                                .disabled(!chat.canChangeThread)
                                .accessibilityLabel("Start \(name)")
                            } else {
                                row(name, key: "agent:" + id, subtitle: agent.note, available: agent.available == true) {
                                    open(.newAgent(id: id, name: name, project: nil))
                                }
                            }
                        }
                    }
                }

                if !model.agentThreads.isEmpty {
                    heading("Recent agent threads")
                    ForEach(model.agentThreads.filter { $0.threadId != nil }, id: \.threadId) { thread in
                        if let id = thread.threadId {
                            let title = thread.title ?? "Agent conversation"
                            let name = model.agents.first { $0.id == thread.agent }?.name ?? thread.agent
                            row(title, key: "agentThread:" + id, subtitle: name) { open(.agentThread(id: id, title: title, name: name)) }
                        }
                    }
                }

                ForEach(groupedSessions, id: \.title) { group in
                    heading(group.title)
                    ForEach(group.rows, id: \.id) { session in
                        if let id = session.id {
                            let title = session.title ?? "Untitled conversation"
                            row(title, key: "session:" + id, subtitle: session.preview) { open(.session(id: id, title: title)) }
                        }
                    }
                }

                if model.loading {
                    LoadingLabel(text: "Loading conversations…")
                } else if model.cursor != nil {
                    Button("Load more conversations") { Task { await model.loadMore() } }.buttonStyle(FrangeAction())
                } else if model.sessions.isEmpty {
                    Text("No conversations").font(.caption).foregroundStyle(Theme.textDim)
                }
                if let error = model.error { Text(error).font(.caption).foregroundStyle(Theme.error) }
            }
            .padding(14)
        }
        .background { Theme.sidebar.ignoresSafeArea() }
    }

    private func heading(_ title: String) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            Hairline()
            Text(title.uppercased())
                .font(.system(.caption2, design: .monospaced))
                .foregroundStyle(Theme.textDim)
                .accessibilityAddTraits(.isHeader)
        }
        .padding(.top, 5)
    }

    private func row(_ title: String, key: String, subtitle: String?, available: Bool = true, action: @escaping () -> Void) -> some View {
        let selected = chat.selection == key
        return Button(action: action) {
            HStack(spacing: 8) {
                Rectangle().fill(selected ? Theme.accent : .clear).frame(width: 1)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.subheadline).lineLimit(2)
                    if let subtitle, !subtitle.isEmpty {
                        Text(subtitle).font(.caption).foregroundStyle(Theme.textDim).lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(.vertical, 4)
        }
        .buttonStyle(FrangeAction(tint: selected ? Theme.textBright : Theme.text))
        .disabled(!chat.canChangeThread || !available)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var groupedSessions: [Bucket] {
        let calendar = Calendar.current
        let today = calendar.startOfDay(for: .now)
        let earlier = calendar.date(byAdding: .day, value: -7, to: today) ?? today
        var buckets: [Bucket] = []
        for session in model.sessions {
            let title: String
            if let timestamp = session.lastActiveAt ?? session.startedAt {
                let date = Date(timeIntervalSince1970: timestamp)
                if calendar.isDateInToday(date) { title = "Today" }
                else if calendar.isDateInYesterday(date) { title = "Yesterday" }
                else if date >= earlier { title = "Previous 7 days" }
                else { title = date.formatted(.dateTime.month(.wide).year()) }
            } else {
                title = "Conversations"
            }
            if let index = buckets.firstIndex(where: { $0.title == title }) { buckets[index].rows.append(session) }
            else { buckets.append(Bucket(title: title, rows: [session])) }
        }
        return buckets
    }
}

private struct SettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @Bindable var settings: SettingsModel
    let demo: Bool
    let disconnect: () -> Void

    var body: some View {
        NavigationStack {
            Form {
                Toggle("Play sounds", isOn: $settings.sounds)
                Button(demo ? "Leave demo" : "Disconnect bridge", role: .destructive, action: disconnect)
            }
            .scrollContentBackground(.hidden)
            .padding()
            .background { Theme.canvas.ignoresSafeArea() }
            .navigationTitle("Settings")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            #if os(iOS)
            .toolbarBackground(Theme.sidebar, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            #endif
        }
        .background { Theme.canvas.ignoresSafeArea() }
        #if os(iOS)
        .presentationBackground(Theme.canvas)
        #endif
        #if os(macOS)
        .frame(minWidth: 340, minHeight: 220)
        #endif
    }
}
