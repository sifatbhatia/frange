import FrangeKit
import SwiftUI

struct WorkspaceView: View {
    @Environment(\.scenePhase) private var scenePhase
    @State private var sidebar: SidebarModel
    @State private var chat: ChatModel
    @State private var compactColumn: NavigationSplitViewColumn = .detail
    @State private var showSettings = false
    @State private var showAutomation = false
    @State private var activeRoom: RoomSummary?
    @State private var activeBot: BotSummary?
    let settings: SettingsModel
    let client: BridgeClient
    let roomsClient: RoomsClient
    let disconnect: () -> Void

    init(client: BridgeClient, settings: SettingsModel, disconnect: @escaping () -> Void) {
        self.settings = settings
        self.client = client
        self.roomsClient = RoomsClient(pairing: client.pairing, unauthorized: client.unauthorized)
        self.disconnect = disconnect
        _sidebar = State(initialValue: SidebarModel(client: client))
        _chat = State(initialValue: ChatModel(client: client, settings: settings))
    }

    var body: some View {
        NavigationSplitView(preferredCompactColumn: $compactColumn) {
            SidebarView(
                model: sidebar,
                chat: chat,
                roomsClient: roomsClient,
                activeRoomId: activeRoom?.stableId,
                activeBotProfile: activeBot?.name,
                open: open,
                newChat: newChat,
                openRoom: openRoom,
                openBotDetail: openBotDetail
            )
                .navigationTitle("Interfrange")
                .navigationSplitViewColumnWidth(min: 220, ideal: 260, max: 330)
                #if os(iOS)
                .toolbar(.hidden, for: .bottomBar)
                #endif
        } detail: {
            Group {
                if let bot = activeBot, let profile = bot.name {
                    let title = bot.title ?? profile
                    BotDetailView(
                        client: client,
                        profile: profile,
                        title: title,
                        canonicalId: bot.canonicalId,
                        livePresence: sidebar.botPresence[profile],
                        onOpenDm: { open(.bot(profile: profile, title: title)) }
                    )
                    .id("bot-detail:" + profile)
                } else if let room = activeRoom {
                    RoomViewScreen(client: roomsClient, initialRoom: room, settings: settings)
                        .id(room.stableId)
                } else {
                    ChatView(model: chat, settings: settings)
                }
            }
                .navigationTitle(activeBot.map { $0.title ?? $0.name ?? "Bot" } ?? activeRoom?.name ?? chat.title)
                #if os(iOS)
                .navigationBarTitleDisplayMode(.inline)
                #endif
                .toolbar {
                    ToolbarItemGroup(placement: .primaryAction) {
                        Button { showAutomation = true } label: {
                            Label("Automation", systemImage: "clock.arrow.2.circlepath").labelStyle(.iconOnly).font(.title3)
                        }
                        Button { showSettings = true } label: {
                            Label("Settings", systemImage: "gearshape").labelStyle(.iconOnly).font(.title3)
                        }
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
        .onChange(of: scenePhase) { _, phase in chat.setForeground(phase == .active) }
        // A chat opened outside the sidebar callbacks (for example by a notification) must
        // bring that chat back into view even while a room is showing.
        .onChange(of: chat.threadID) { _, _ in
            activeRoom = nil
            activeBot = nil
        }
        .onChange(of: chat.selection) { _, _ in
            activeRoom = nil
            activeBot = nil
        }
        // Push-first sync via `/api/frange/events` with a quiet 60s backstop while active.
        .task(id: scenePhase) {
            guard scenePhase == .active else { return }
            if sidebar.bots.isEmpty {
                await sidebar.refreshCatalogue()
            }
            async let pushLoop: Void = {
                var backoff: UInt64 = 2
                while !Task.isCancelled && scenePhase == .active {
                    do {
                        try await client.streamFrangeEvents { kind in
                            switch kind {
                            case "sessions":
                                Task { await sidebar.searchSessions(debounce: false) }
                            case "bots", "presence":
                                Task { await sidebar.refreshCatalogue() }
                            default:
                                break
                            }
                        }
                        backoff = 2
                    } catch {
                        // Older bridge or transient disconnect: back off quietly.
                    }
                    try? await Task.sleep(for: .seconds(backoff))
                    backoff = min(backoff * 2, 30)
                }
            }()
            async let backstopLoop: Void = {
                while !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(60))
                    if Task.isCancelled || scenePhase != .active { break }
                    async let cat: Void = sidebar.refreshCatalogue()
                    async let ses: Void = sidebar.searchSessions(debounce: false)
                    _ = await (cat, ses)
                }
            }()
            _ = await (pushLoop, backstopLoop)
        }
        .sheet(isPresented: $showSettings) {
            SettingsView(client: client, settings: settings) {
                showSettings = false
                disconnect()
            }
        }
        .sheet(isPresented: $showAutomation) {
            AutomationView(client: client)
        }
    }

    private func open(_ destination: ChatModel.Destination) {
        activeRoom = nil
        activeBot = nil
        Task {
            await chat.open(destination)
            if chat.error == nil { compactColumn = .detail }
        }
    }

    private func newChat() {
        activeRoom = nil
        activeBot = nil
        chat.newChat()
        compactColumn = .detail
    }

    private func openRoom(_ room: RoomSummary) {
        activeBot = nil
        activeRoom = room
        compactColumn = .detail
    }

    private func openBotDetail(_ bot: BotSummary) {
        activeRoom = nil
        activeBot = bot
        compactColumn = .detail
    }
}

private struct SidebarView: View {
    @Bindable var model: SidebarModel
    let chat: ChatModel
    let roomsClient: RoomsClient
    let activeRoomId: String?
    let activeBotProfile: String?
    let open: (ChatModel.Destination) -> Void
    let newChat: () -> Void
    let openRoom: (RoomSummary) -> Void
    let openBotDetail: (BotSummary) -> Void
    @State private var deleteTarget: String?
    @State private var selecting = false
    @State private var selected: Set<String> = []
    @State private var confirmBulkDelete = false
    @State private var deleting = false
    #if os(iOS)
    @FocusState private var searchFocused: Bool
    #endif

    private struct Bucket {
        let title: String
        var rows: [SessionSummary]
    }

    var body: some View {
        List {
            #if os(macOS)
            Button(action: newChat) { Label("New conversation", systemImage: "plus").imageScale(.large) }
                .disabled(!chat.canChangeThread || selecting)
            #endif

            HStack {
                if selecting {
                    Button("Cancel") { selecting = false; selected.removeAll() }
                        .disabled(deleting)
                    Spacer()
                    Button("Delete (\(selected.count))", role: .destructive) { confirmBulkDelete = true }
                        .disabled(selected.isEmpty || deleting || !chat.canChangeThread)
                } else {
                    Button("Select conversations") { selecting = true }
                        .disabled(!chat.canChangeThread)
                }
            }

            if !selecting && !model.bots.isEmpty {
                Section("Bots") {
                    ForEach(model.bots.filter { $0.name != nil }, id: \.name) { bot in
                        if let name = bot.name {
                            let title = bot.title ?? name
                            let presence = model.botPresence[name] ?? .unknown
                            row(
                                title,
                                key: "bot:" + name,
                                subtitle: bot.preview,
                                selectionActive: activeRoomId == nil && (activeBotProfile == nil || activeBotProfile == name),
                                forceSelected: activeBotProfile == name,
                                presence: presence
                            ) { openBotDetail(bot) }
                        }
                    }
                }
            }

            if !selecting {
                RoomsListSection(client: roomsClient, activeRoomId: activeRoomId, onOpen: openRoom)
            }

            if !selecting && !model.agents.isEmpty {
                Section("Coding agents") {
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
                                row(name, key: "agent:" + id, subtitle: agent.note, available: agent.available == true, selectionActive: activeRoomId == nil) {
                                    open(.newAgent(id: id, name: name, project: nil))
                                }
                            }
                        }
                    }
                }
            }

            if !model.agentThreads.isEmpty {
                Section("Recent agent threads") {
                    ForEach(model.agentThreads.filter { $0.threadId != nil }, id: \.threadId) { thread in
                        if let id = thread.threadId {
                            let title = thread.title ?? "Agent conversation"
                            let name = model.agents.first { $0.id == thread.agent }?.name ?? thread.agent
                            row(title, key: "agentThread:" + id, subtitle: name, running: thread.running == true, selectionActive: activeRoomId == nil, onDelete: { deleteTarget = "agentThread:" + id }) { open(.agentThread(id: id, title: title, name: name)) }
                        }
                    }
                }
            }

            ForEach(groupedSessions, id: \.title) { group in
                Section(group.title) {
                    ForEach(group.rows, id: \.id) { session in
                        if let id = session.id {
                            let title = [session.title, session.preview].compactMap { $0?.trimmingCharacters(in: .whitespaces) }.first { !$0.isEmpty } ?? "Untitled conversation"
                            row(title, key: "session:" + id, subtitle: session.preview, running: session.running == true, selectionActive: activeRoomId == nil, onDelete: { deleteTarget = "session:" + id }) { open(.session(id: id, title: title)) }
                        }
                    }
                }
            }

            if model.loading {
                ProgressView("Loading conversations…")
            } else if model.cursor != nil {
                Button("Load more conversations") { Task { await model.loadMore() } }
            } else if model.sessions.isEmpty {
                Text("No conversations").font(.footnote).foregroundStyle(.secondary)
            }
            if let error = model.error { Text(error).font(.footnote).foregroundStyle(Theme.error) }
        }
        .listStyle(.sidebar)
        .refreshable {
            await model.refreshCatalogue()
            await model.searchSessions(debounce: false)
        }
        .confirmationDialog(
            "Delete this conversation?",
            isPresented: Binding(get: { deleteTarget != nil }, set: { if !$0 { deleteTarget = nil } }),
            titleVisibility: .visible
        ) {
            Button("Delete", role: .destructive) {
                if let target = deleteTarget { delete(target) }
            }
            Button("Cancel", role: .cancel) { deleteTarget = nil }
        } message: {
            Text("It is removed from Hermes for good.")
        }
        .confirmationDialog("Delete \(selected.count) conversations?", isPresented: $confirmBulkDelete, titleVisibility: .visible) {
            Button("Delete \(selected.count) conversations", role: .destructive) { deleteSelected() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("These conversations are removed from Hermes for good.")
        }
        #if os(iOS)
        .scrollDismissesKeyboard(.interactively)
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Done") { searchFocused = false }
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            HStack(spacing: 10) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(Theme.textDim)
                        .accessibilityHidden(true)
                    TextField("Search conversations", text: $model.search)
                        .focused($searchFocused)
                        .submitLabel(.search)
                        .onSubmit { searchFocused = false }
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .accessibilityLabel("Search conversations")
                    if !model.search.isEmpty {
                        Button { model.search = "" } label: {
                            Image(systemName: "xmark.circle.fill")
                                .foregroundStyle(Theme.textDim)
                                .frame(minWidth: 44, minHeight: 44)
                        }
                        .accessibilityLabel("Clear search")
                    }
                }
                .padding(.leading, 12)
                .padding(.trailing, model.search.isEmpty ? 12 : 0)
                .frame(minHeight: 44)
                .contentShape(Capsule())
                .onTapGesture { searchFocused = true }
                .sidebarGlass()

                Button {
                    searchFocused = false
                    newChat()
                } label: {
                    Image(systemName: "square.and.pencil")
                        .font(.title3)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .foregroundStyle(chat.canChangeThread && !selecting ? Theme.accent : Theme.textFaint)
                .sidebarGlass(interactive: true)
                .disabled(!chat.canChangeThread || selecting)
                .accessibilityLabel("New conversation")
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
        }
        #else
        .searchable(text: $model.search, prompt: "Search conversations")
        #endif
        .scrollContentBackground(.hidden)
        .frangeHideBottomScrollEdge()
        .background { Theme.sidebar.ignoresSafeArea() }
    }

    private func row(_ title: String, key: String, subtitle: String?, available: Bool = true, running: Bool = false, selectionActive: Bool = true, forceSelected: Bool = false, presence: BotPresenceState? = nil, onDelete: (() -> Void)? = nil, action: @escaping () -> Void) -> some View {
        let current = forceSelected || (selectionActive && chat.selection == key)
        let runningDot = running || (current && chat.isRunning)
        return Button {
            #if os(iOS)
            searchFocused = false
            #endif
            if selecting, onDelete != nil {
                if selected.contains(key) { selected.remove(key) } else { selected.insert(key) }
            } else if !selecting { action() }
        } label: {
            Label {
                HStack(spacing: 8) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(title).lineLimit(2)
                        if let subtitle, !subtitle.isEmpty {
                            Text(subtitle).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                        }
                    }
                    Spacer(minLength: 0)
                    if let presence, presence != .none {
                        Circle()
                            .fill(botPresenceColor(presence))
                            .frame(width: 7, height: 7)
                            .accessibilityLabel(BotDetailParser.presenceLabel(presence))
                    } else if runningDot {
                        Circle()
                            .fill(Theme.accent)
                            .frame(width: 6, height: 6)
                            .accessibilityLabel("Running")
                    }
                }
            } icon: {
                Image(systemName: selecting ? (selected.contains(key) ? "checkmark.circle.fill" : "circle") : (key.hasPrefix("agent") ? "terminal" : key.hasPrefix("bot:") ? "person.crop.circle" : "bubble"))
                    .imageScale(.large)
            }
        }
        .listRowBackground(current && !selecting ? Theme.raised : Color.clear)
        .disabled(!chat.canChangeThread || !available || deleting || (selecting && onDelete == nil))
        .accessibilityAddTraits((selecting ? selected.contains(key) : current) ? .isSelected : [])
        .contextMenu {
            if !selecting, let onDelete {
                Button("Delete conversation", role: .destructive, action: onDelete)
                    .disabled(current && chat.isRunning)
            }
        }
        #if os(iOS)
        .swipeActions(edge: .trailing) {
            if !selecting, let onDelete {
                Button("Delete", role: .destructive, action: onDelete)
                    .disabled(current && chat.isRunning)
            }
        }
        #endif
    }

    private func delete(_ key: String) {
        deleteTarget = nil
        let id = String(key.drop(while: { $0 != ":" }).dropFirst())
        let wasOpen = chat.selection == key
        Task {
            if await model.deleteSession(id), wasOpen { newChat() }
        }
    }

    private func deleteSelected() {
        let targets = selected
        guard !targets.isEmpty, chat.canChangeThread else { return }
        deleting = true
        Task {
            var failed: Set<String> = []
            for key in targets {
                let id = String(key.drop(while: { $0 != ":" }).dropFirst())
                if await model.deleteSession(id) {
                    selected.remove(key)
                    if chat.selection == key { newChat() }
                } else { failed.insert(key) }
            }
            deleting = false
            if failed.isEmpty { selecting = false }
            else { model.error = "Couldn’t delete \(failed.count) conversation(s). Try again." }
        }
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

#if os(iOS)
private extension View {
    @ViewBuilder
    func sidebarGlass(interactive: Bool = false) -> some View {
        if #available(iOS 26, *) {
            if interactive {
                glassEffect(.regular.interactive(), in: Capsule())
            } else {
                glassEffect(.regular, in: Capsule())
            }
        } else {
            background(.ultraThinMaterial, in: Capsule())
        }
    }
}
#endif
