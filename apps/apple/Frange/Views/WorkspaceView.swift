import FrangeKit
import SwiftUI
#if os(iOS)
import Combine
import UIKit
#endif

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
    @Binding var pendingActivityURL: URL?
    let changeAddress: @MainActor (String, String) async throws -> Void
    let disconnect: () -> Void

    init(client: BridgeClient, settings: SettingsModel, pendingActivityURL: Binding<URL?>, changeAddress: @escaping @MainActor (String, String) async throws -> Void, disconnect: @escaping () -> Void) {
        self.settings = settings
        self.client = client
        self.roomsClient = RoomsClient(pairing: client.pairing, unauthorized: client.unauthorized)
        self.disconnect = disconnect
        self.changeAddress = changeAddress
        _pendingActivityURL = pendingActivityURL
        _sidebar = State(initialValue: SidebarModel(client: client))
        _chat = State(initialValue: ChatModel(client: client, settings: settings))
    }

    var body: some View {
        rootWorkspace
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
                                Task {
                                    await sidebar.searchSessions(debounce: false)
                                    await chat.updateTitle(from: sidebar.sessions)
                                }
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
            SettingsView(client: client, settings: settings, changeAddress: changeAddress) {
                showSettings = false
                disconnect()
            }
        }
        .sheet(isPresented: $showAutomation) {
            AutomationView(client: client)
        }
    }

    @ViewBuilder
    private var rootWorkspace: some View {
        #if os(iOS)
        if settings.experimentalUI {
        LiquidWorkspaceShell(
            model: sidebar,
            chat: chat,
            client: client,
            roomsClient: roomsClient,
            settings: settings,
            activeRoom: $activeRoom,
            activeBot: $activeBot,
            pendingActivityURL: $pendingActivityURL,
            open: open,
            newChat: newChat,
            openRoom: openRoom,
            openBotDetail: openBotDetail,
            changeAddress: changeAddress,
            disconnect: disconnect
        )
        } else {
            splitWorkspace
        }
        #else
        splitWorkspace
        #endif
    }

    private var splitWorkspace: some View {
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
                openBotDetail: openBotDetail,
                showsBots: true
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

#if os(iOS)
/// NavigationPath needs hashable values. The routes are object-identified so they can
/// carry the existing rich model values without forcing value-type surgery onto FrangeKit.
private final class WorkspaceRoute: Hashable {
    enum Kind {
        case currentChat
        case room(RoomSummary)
        case botDetail(BotSummary)
    }

    let kind: Kind

    var isCurrentChat: Bool {
        if case .currentChat = kind { return true }
        return false
    }

    init(_ kind: Kind) {
        self.kind = kind
    }

    static func == (lhs: WorkspaceRoute, rhs: WorkspaceRoute) -> Bool {
        lhs === rhs
    }

    func hash(into hasher: inout Hasher) {
        hasher.combine(ObjectIdentifier(self))
    }
}

/// iPhone root for the experimental interface: one calm canvas, a large rounded
/// content surface, and the liquid tab capsule floating below it. macOS keeps the
/// idiomatic split-view workspace above.
private struct LiquidWorkspaceShell: View {
    @Bindable var model: SidebarModel
    @Bindable var chat: ChatModel
    let client: BridgeClient
    let roomsClient: RoomsClient
    let settings: SettingsModel
    @Binding var activeRoom: RoomSummary?
    @Binding var activeBot: BotSummary?
    @Binding var pendingActivityURL: URL?
    let open: (ChatModel.Destination) -> Void
    let newChat: () -> Void
    let openRoom: (RoomSummary) -> Void
    let openBotDetail: (BotSummary) -> Void
    let changeAddress: @MainActor (String, String) async throws -> Void
    let disconnect: () -> Void

    @State private var selectedTab: LiquidTab = .chats
    @State private var showSearch = false
    @State private var chatPath: [WorkspaceRoute] = [WorkspaceRoute(.currentChat)]
    @State private var selectedBot: BotSummary?
    @State private var keyboardVisible = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var cardShape: RoundedRectangle {
        RoundedRectangle(cornerRadius: Theme.contentCornerRadius, style: .continuous)
    }

    private var keyboardAnimation: Animation {
        reduceMotion ? .easeOut(duration: 0.12) : .spring(response: 0.32, dampingFraction: 1.0)
    }

    private var showingDetail: Bool {
        (selectedTab == .chats && !chatPath.isEmpty) || (selectedTab == .bots && selectedBot != nil)
    }

    var body: some View {
        ZStack(alignment: .bottom) {
            VStack(spacing: 8) {
                if !showingDetail { wordmark }
                tabSurface
            }
            .padding(.top, 2)
            .padding(.bottom, keyboardVisible || showingDetail ? 0 : 60)

            if !showingDetail {
                LiquidTabBar(selection: $selectedTab) {
                    showSearch = true
                }
                .padding(.horizontal, 16)
                .opacity(keyboardVisible ? 0 : 1)
                .offset(y: keyboardVisible ? 16 : 0)
                .accessibilityHidden(keyboardVisible)
                .allowsHitTesting(!keyboardVisible)
                .animation(keyboardAnimation, value: keyboardVisible)
                .ignoresSafeArea(.keyboard, edges: .bottom)
            }
        }
        .background { Theme.canvas.ignoresSafeArea() }
        .sheet(isPresented: $showSearch, onDismiss: {
            // The sheet is a global search surface, not a hidden filter for the
            // conversation list underneath it.
            model.search = ""
        }) {
            LiquidSearchSheet(
                model: model,
                canOpen: chat.canChangeThread,
                openChat: openChatAndPush,
                openBot: openBotDm
            )
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
            keyboardVisible = true
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
            keyboardVisible = false
        }
        .onAppear {
            if let room = activeRoom {
                chatPath = [WorkspaceRoute(.room(room))]
            } else if let bot = activeBot {
                chatPath = [WorkspaceRoute(.botDetail(bot))]
            }
        }
        .onChange(of: chatPath) { _, path in
            if path.isEmpty {
                activeRoom = nil
                activeBot = nil
            }
        }
        .onChange(of: selectedTab) { _, tab in
            if tab != .bots { selectedBot = nil }
        }
        .onChange(of: pendingActivityURL, initial: true) { _, url in
            guard let url else { return }
            openActivity(url)
        }
    }

    private func openActivity(_ url: URL) {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme == "hermescompanion", parts.host == "activity",
              let thread = parts.queryItems?.first(where: { $0.name == "thread" })?.value,
              !thread.isEmpty else { pendingActivityURL = nil; return }
        let selection = parts.queryItems?.first(where: { $0.name == "selection" })?.value
        pendingActivityURL = nil
        selectedTab = .chats
        if thread == chat.threadID {
            activeRoom = nil
            activeBot = nil
            chatPath = [WorkspaceRoute(.currentChat)]
            return
        }
        guard chat.canChangeThread else {
            chat.error = "Finish or stop the current reply before opening another conversation."
            return
        }
        let destination: ChatModel.Destination
        if let selection, selection.hasPrefix("bot:") {
            let profile = String(selection.dropFirst(4))
            destination = .bot(profile: profile, title: profile)
        } else if let selection, selection.hasPrefix("agentThread:") {
            destination = .agentThread(id: String(selection.dropFirst(12)), title: "Conversation", name: nil)
        } else if let selection, selection.hasPrefix("session:") {
            destination = .session(id: String(selection.dropFirst(8)), title: "Conversation")
        } else {
            destination = .session(id: thread, title: "Conversation")
        }
        openChatAndPush(destination)
    }

    private var wordmark: some View {
        HStack(spacing: 8) {
            Emblem()
            Text("Interfrange")
                .font(.system(.subheadline, design: .rounded).weight(.light))
                .tracking(0.45)
                .foregroundStyle(Theme.textDim)
            Spacer(minLength: 0)
        }
        .frame(height: 32)
        .padding(.horizontal, 22)
        .accessibilityElement(children: .combine)
    }

    private var tabSurface: some View {
        ZStack {
            currentTab
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .id(selectedTab)
                .transition(.opacity)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background { cardShape.fill(Theme.bg) }
        .clipShape(cardShape)
        .overlay {
            cardShape.strokeBorder(Theme.border.opacity(0.72), lineWidth: 0.5)
                .allowsHitTesting(false)
        }
        .shadow(color: Theme.cardShadow, radius: 20, y: 10)
        .padding(.horizontal, 12)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.18), value: selectedTab)
    }

    @ViewBuilder
    private var currentTab: some View {
        switch selectedTab {
        case .bots:
            BotsHomeView(model: model, client: client, openDm: openBotDm, selectedBot: $selectedBot)
        case .chats:
            chatsTab
        case .automations:
            AutomationView(client: client, showsCloseButton: false)
        case .settings:
            SettingsView(client: client, settings: settings, showsCloseButton: false, changeAddress: changeAddress, disconnect: disconnect)
        }
    }

    private var chatsTab: some View {
        NavigationStack(path: $chatPath) {
            SidebarView(
                model: model,
                chat: chat,
                roomsClient: roomsClient,
                activeRoomId: activeRoom?.stableId,
                activeBotProfile: activeBot?.name,
                open: openChatAndPush,
                newChat: newChatAndPush,
                openRoom: openRoomAndPush,
                openBotDetail: openBotDetailAndPush,
                showsBots: false
            )
            .navigationTitle("Chats")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(Theme.sidebar, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .navigationDestination(for: WorkspaceRoute.self) { route in
                chatRouteView(route)
            }
        }
    }

    @ViewBuilder
    private func chatRouteView(_ route: WorkspaceRoute) -> some View {
        switch route.kind {
        case .currentChat:
            ChatView(model: chat, settings: settings)
                .navigationTitle(chat.title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbarBackground(Theme.sidebar, for: .navigationBar)
                .toolbarBackground(.visible, for: .navigationBar)
        case let .room(room):
            RoomViewScreen(client: roomsClient, initialRoom: room, settings: settings)
                .navigationTitle(room.name ?? "Room")
                .navigationBarTitleDisplayMode(.inline)
                .toolbarBackground(Theme.sidebar, for: .navigationBar)
                .toolbarBackground(.visible, for: .navigationBar)
        case let .botDetail(bot):
            if let profile = bot.name {
                let title = bot.title ?? profile
                BotDetailView(
                    client: client,
                    profile: profile,
                    title: title,
                    canonicalId: bot.canonicalId,
                    livePresence: model.botPresence[profile],
                    onOpenDm: { openBotDm(bot) }
                )
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbarBackground(Theme.sidebar, for: .navigationBar)
                .toolbarBackground(.visible, for: .navigationBar)
            } else {
                Text("Unknown bot")
                    .foregroundStyle(Theme.textDim)
                    .navigationTitle("Bot")
            }
        }
    }

    private func openChatAndPush(_ destination: ChatModel.Destination) {
        guard chat.canChangeThread else { return }
        selectedTab = .chats
        open(destination)
        chatPath = [WorkspaceRoute(.currentChat)]
    }

    private func newChatAndPush() {
        guard chat.canChangeThread else { return }
        selectedTab = .chats
        newChat()
        chatPath = [WorkspaceRoute(.currentChat)]
    }

    private func openRoomAndPush(_ room: RoomSummary) {
        selectedTab = .chats
        openRoom(room)
        chatPath = [WorkspaceRoute(.room(room))]
    }

    private func openBotDetailAndPush(_ bot: BotSummary) {
        selectedTab = .chats
        openBotDetail(bot)
        chatPath = [WorkspaceRoute(.botDetail(bot))]
    }

    private func openBotDm(_ bot: BotSummary) {
        guard let profile = bot.name else { return }
        openChatAndPush(.bot(profile: profile, title: bot.title ?? profile))
    }
}

/// Bots is intentionally a destination in its own right, not a filtered sidebar:
/// the list is sparse and tactile, while the existing detail screen keeps every
/// persona, MCP, skill, toolset, cron and creation control unchanged.
private struct BotsHomeView: View {
    @Bindable var model: SidebarModel
    let client: BridgeClient
    let openDm: (BotSummary) -> Void

    @Binding var selectedBot: BotSummary?

    private var detailPresented: Binding<Bool> {
        Binding(
            get: { selectedBot != nil },
            set: { isPresented in
                if !isPresented { selectedBot = nil }
            }
        )
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    if model.bots.isEmpty {
                        emptyState
                    } else {
                        ForEach(model.bots.filter { $0.name != nil }, id: \.name) { bot in
                            botRow(bot)
                        }
                    }
                    if let error = model.error {
                        Text(error)
                            .font(.footnote)
                            .foregroundStyle(Theme.error)
                            .padding(.horizontal, 4)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 16)
                .frame(maxWidth: 720)
                .frame(maxWidth: .infinity)
            }
            .refreshable { await model.refreshCatalogue() }
            .background { Theme.bg.ignoresSafeArea() }
            .navigationTitle("Bots")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(Theme.sidebar, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .navigationDestination(isPresented: detailPresented) {
                if let bot = selectedBot, let profile = bot.name {
                    let title = bot.title ?? profile
                    BotDetailView(
                        client: client,
                        profile: profile,
                        title: title,
                        canonicalId: bot.canonicalId,
                        livePresence: model.botPresence[profile],
                        onOpenDm: { openDm(bot) }
                    )
                    .navigationTitle(title)
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbarBackground(Theme.sidebar, for: .navigationBar)
                    .toolbarBackground(.visible, for: .navigationBar)
                }
            }
        }
    }

    private var emptyState: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("No bots yet")
                .font(.headline.weight(.medium))
                .foregroundStyle(Theme.textBright)
            Text("Bots appear here when the bridge reports Hermes profiles.")
                .font(.footnote)
                .foregroundStyle(Theme.textDim)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20)
        .background {
            RoundedRectangle(cornerRadius: Theme.nestedCornerRadius, style: .continuous)
                .fill(Theme.raised.opacity(0.62))
        }
    }

    private func botRow(_ bot: BotSummary) -> some View {
        Button {
            selectedBot = bot
        } label: {
            HStack(spacing: 12) {
                ZStack {
                    Circle().fill(Theme.bg)
                    Image(systemName: "person.crop.circle")
                        .font(.title3)
                        .foregroundStyle(Theme.accent)
                }
                .frame(width: 42, height: 42)

                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 7) {
                        if let profile = bot.name {
                            Circle()
                                .fill(botPresenceColor(model.botPresence[profile] ?? .unknown))
                                .frame(width: 7, height: 7)
                        }
                        Text(bot.title ?? bot.name ?? "Bot")
                            .font(.body.weight(.medium))
                            .foregroundStyle(Theme.textBright)
                            .lineLimit(1)
                    }
                    Text(bot.preview ?? bot.description ?? bot.model ?? "Hermes profile")
                        .font(.footnote)
                        .foregroundStyle(Theme.textDim)
                        .lineLimit(2)
                }
                Spacer(minLength: 8)
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.textFaint)
            }
            .padding(14)
            .contentShape(RoundedRectangle(cornerRadius: Theme.nestedCornerRadius, style: .continuous))
            .background {
                RoundedRectangle(cornerRadius: Theme.nestedCornerRadius, style: .continuous)
                    .fill(Theme.raised.opacity(0.72))
            }
            .overlay {
                RoundedRectangle(cornerRadius: Theme.nestedCornerRadius, style: .continuous)
                    .strokeBorder(Theme.border.opacity(0.58), lineWidth: 0.5)
            }
        }
        .buttonStyle(LiquidPressableButtonStyle())
        .accessibilityLabel("Open \(bot.title ?? bot.name ?? "bot")")
    }
}

/// Global search over the two things the liquid shell surfaces directly: bots and
/// Hermes conversations. It reuses SidebarModel's debounced bridge query rather
/// than adding a second search index or network path.
private struct LiquidSearchSheet: View {
    @Bindable var model: SidebarModel
    let canOpen: Bool
    let openChat: (ChatModel.Destination) -> Void
    let openBot: (BotSummary) -> Void

    @Environment(\.dismiss) private var dismiss
    @FocusState private var searchFocused: Bool

    private var query: String {
        model.search.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var matchingBots: [BotSummary] {
        guard !query.isEmpty else { return model.bots.filter { $0.name != nil } }
        return model.bots.filter { bot in
            guard bot.name != nil else { return false }
            return [bot.name, bot.title, bot.description, bot.preview, bot.model]
                .compactMap { $0 }
                .contains { $0.localizedCaseInsensitiveContains(query) }
        }
    }

    private var visibleSessions: [SessionSummary] {
        model.sessions.filter { $0.id != nil }
    }

    var body: some View {
        NavigationStack {
            List {
                if !matchingBots.isEmpty {
                    Section("Bots") {
                        ForEach(matchingBots, id: \.name) { bot in
                            Button {
                                openBot(bot)
                                dismiss()
                            } label: {
                                Label {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(bot.title ?? bot.name ?? "Bot")
                                            .foregroundStyle(Theme.text)
                                        if let detail = bot.preview ?? bot.description {
                                            Text(detail)
                                                .font(.footnote)
                                                .foregroundStyle(Theme.textDim)
                                                .lineLimit(1)
                                        }
                                    }
                                } icon: {
                                    Image(systemName: "person.crop.circle")
                                        .foregroundStyle(Theme.accent)
                                }
                            }
                            .buttonStyle(LiquidPressableButtonStyle())
                            .disabled(!canOpen)
                        }
                    }
                }

                Section("Chats") {
                    if model.loading && visibleSessions.isEmpty {
                        ProgressView("Searching…")
                    } else if visibleSessions.isEmpty {
                        Text(query.isEmpty ? "No conversations" : "No matching conversations")
                            .font(.footnote)
                            .foregroundStyle(Theme.textDim)
                    } else {
                        ForEach(visibleSessions, id: \.id) { session in
                            if let id = session.id {
                                let title = [session.title, session.preview]
                                    .compactMap { $0?.trimmingCharacters(in: .whitespaces) }
                                    .first { !$0.isEmpty } ?? "Untitled conversation"
                                Button {
                                    openChat(.session(id: id, title: title))
                                    dismiss()
                                } label: {
                                    Label {
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(title)
                                                .foregroundStyle(Theme.text)
                                                .lineLimit(2)
                                            if let preview = session.preview, !preview.isEmpty {
                                                Text(preview)
                                                    .font(.footnote)
                                                    .foregroundStyle(Theme.textDim)
                                                    .lineLimit(1)
                                            }
                                        }
                                    } icon: {
                                        Image(systemName: "bubble")
                                            .foregroundStyle(Theme.accent)
                                    }
                                }
                                .buttonStyle(LiquidPressableButtonStyle())
                                .disabled(!canOpen)
                            }
                        }
                    }
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background { Theme.canvas.ignoresSafeArea() }
            .safeAreaInset(edge: .top, spacing: 0) {
                searchField
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(Theme.canvas)
            }
            .navigationTitle("Search")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(Theme.sidebar, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
            .onAppear { searchFocused = true }
        }
        .presentationDetents([.medium, .large])
        .presentationBackground(Theme.canvas)
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(Theme.textDim)
                .accessibilityHidden(true)
            TextField("Search chats and bots", text: $model.search)
                .focused($searchFocused)
                .submitLabel(.search)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .accessibilityLabel("Search chats and bots")
            if !model.search.isEmpty {
                Button {
                    model.search = ""
                    searchFocused = true
                } label: {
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
        .background {
            Capsule().fill(Theme.raised.opacity(0.86))
        }
        .overlay {
            Capsule().strokeBorder(Theme.border.opacity(0.7), lineWidth: 0.5)
        }
    }
}
#endif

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
    let showsBots: Bool
    @State private var deleteTarget: String?
    @State private var renameTarget: String?
    @State private var renameText = ""
    @State private var renameSnapshot: BridgeClient.RenameSnapshot?
    @State private var renameError: String?
    @State private var renameBusy = false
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
            #if os(iOS)
            if !showsBots {
                Button(action: newChat) { Label("New conversation", systemImage: "plus").imageScale(.large) }
                    .disabled(!chat.canChangeThread || selecting)
            }
            #else
            Button(action: newChat) { Label("New conversation", systemImage: "plus").imageScale(.large) }
                .disabled(!chat.canChangeThread || selecting)
            #endif

            if !showsBots && !model.search.isEmpty {
                HStack(spacing: 8) {
                    Label("Filtering: \(model.search)", systemImage: "line.3.horizontal.decrease.circle")
                        .font(.footnote)
                        .foregroundStyle(Theme.textDim)
                        .lineLimit(1)
                    Spacer(minLength: 8)
                    Button("Clear") { model.search = "" }
                        .font(.footnote)
                        .foregroundStyle(Theme.accent)
                }
            }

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

            if showsBots && !selecting && !model.bots.isEmpty {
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
                            row(title, key: "session:" + id, subtitle: session.preview, running: session.running == true, selectionActive: activeRoomId == nil, onRename: title == "Bot Chat" ? nil : { prepareRename(id: id, title: title) }, onDelete: { deleteTarget = "session:" + id }) { open(.session(id: id, title: title)) }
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
        .sheet(isPresented: Binding(get: { renameTarget != nil }, set: { if !$0 && !renameBusy { renameTarget = nil } })) {
            NavigationStack {
                Form {
                    TextField("Conversation name", text: $renameText)
                        .accessibilityLabel("Conversation name")
                    if let renameError {
                        Text(renameError).foregroundStyle(Theme.error)
                        Button("Refresh conversation") { refreshRename() }.disabled(renameBusy)
                    }
                }
                .navigationTitle("Rename conversation")
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { renameTarget = nil }.disabled(renameBusy) }
                    ToolbarItem(placement: .confirmationAction) { Button("Save") { saveRename() }.disabled(renameBusy || renameText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) }
                }
            }
            .interactiveDismissDisabled(renameBusy)
        }
        #if os(iOS)
        .scrollDismissesKeyboard(.interactively)
        .toolbar {
            if showsBots {
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("Done") { searchFocused = false }
                }
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if showsBots {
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
                    .sidebarGlass()
                    .disabled(!chat.canChangeThread || selecting)
                    .accessibilityLabel("New conversation")
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
            }
        }
        #else
        .searchable(text: $model.search, prompt: "Search conversations")
        #endif
        .scrollContentBackground(.hidden)
        .frangeHideBottomScrollEdge()
        .background { Theme.sidebar.ignoresSafeArea() }
    }

    private func prepareRename(id: String, title: String) {
        Task {
            do {
                let snapshot = try await chat.bridgeClient.renameSnapshot(id)
                renameText = snapshot.title.flatMap { $0.isEmpty ? nil : $0 } ?? title
                renameSnapshot = snapshot
                renameError = nil
                renameTarget = id
            } catch { model.error = BridgeFailure.friendly(error, host: chat.bridgeHost) }
        }
    }

    private func saveRename() {
        guard let snapshot = renameSnapshot, let target = renameTarget else { return }
        let value = renameText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty, value.count <= 200 else { renameError = "Enter a name of 1 to 200 characters."; return }
        renameBusy = true
        Task {
            defer { renameBusy = false }
            do {
                let saved = try await chat.bridgeClient.renameSession(snapshot, title: value)
                chat.applyRenamedTitle(saved, sessionID: target)
                renameTarget = nil
                await model.searchSessions(debounce: false)
            } catch { renameError = BridgeFailure.friendly(error, host: chat.bridgeHost) }
        }
    }

    private func refreshRename() {
        guard let target = renameTarget else { return }
        renameBusy = true
        Task {
            defer { renameBusy = false }
            do {
                renameSnapshot = try await chat.bridgeClient.renameSnapshot(target)
                renameError = "Conversation refreshed. Review your name and select Save."
            } catch { renameError = BridgeFailure.friendly(error, host: chat.bridgeHost) }
        }
    }

    private func row(_ title: String, key: String, subtitle: String?, available: Bool = true, running: Bool = false, selectionActive: Bool = true, forceSelected: Bool = false, presence: BotPresenceState? = nil, onRename: (() -> Void)? = nil, onDelete: (() -> Void)? = nil, action: @escaping () -> Void) -> some View {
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
            if !selecting, let onRename { Button("Rename conversation", action: onRename) }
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
    func sidebarGlass() -> some View {
        self
            .background(Capsule().fill(Theme.raised))
            .overlay { Capsule().stroke(Theme.border, lineWidth: 1).allowsHitTesting(false) }
    }
}
#endif
