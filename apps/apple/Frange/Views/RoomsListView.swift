import FrangeKit
import SwiftUI

/// The rooms destination in the Apple navigation idiom: a sidebar section beside Bots.
/// The section owns its small polling loop because room state changes independently of chats.
struct RoomsListSection: View {
    @Environment(\.scenePhase) private var scenePhase
    @State private var model: RoomsListModel
    @State private var creating = false
    let activeRoomId: String?
    let onOpen: (RoomSummary) -> Void

    init(client: RoomsClient, activeRoomId: String?, onOpen: @escaping (RoomSummary) -> Void) {
        _model = State(initialValue: RoomsListModel(client: client))
        self.activeRoomId = activeRoomId
        self.onOpen = onOpen
    }

    var body: some View {
        Group {
            if model.loaded && model.available {
                Section {
                    if model.loading && model.rooms.isEmpty {
                        LoadingLabel(text: "Loading rooms…")
                    } else if model.rooms.isEmpty {
                        Text("No rooms yet")
                            .font(.footnote)
                            .foregroundStyle(Theme.textFaint)
                    } else {
                        ForEach(model.rooms, id: \.stableId) { room in
                            RoomListRow(room: room, selected: room.stableId == activeRoomId) {
                                onOpen(room)
                            }
                        }
                    }
                    if let error = model.error {
                        Text(error)
                            .font(.footnote)
                            .foregroundStyle(Theme.error)
                    }
                } header: {
                    HStack {
                        Text("Rooms")
                        Spacer()
                        Button("+ New room") { creating = true }
                            .font(.system(.footnote, design: .monospaced))
                            .foregroundStyle(model.seatableProfiles.count >= 2 ? Theme.accent : Theme.textFaint)
                            .disabled(model.seatableProfiles.count < 2)
                            .accessibilityLabel("New room")
                    }
                }
            }
        }
        .task { await model.load() }
        .task(id: scenePhase) {
            guard scenePhase == .active else { return }
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(15))
                if Task.isCancelled || scenePhase != .active { break }
                await model.load()
            }
        }
        .sheet(isPresented: $creating) {
            CreateRoomSheet(client: model.client, seatableProfiles: model.seatableProfiles) { room in
                creating = false
                Task { await model.load() }
                onOpen(room)
            }
        }
    }
}

private struct RoomListRow: View {
    let room: RoomSummary
    let selected: Bool
    let action: () -> Void

    private var stateColor: Color {
        switch room.state ?? "" {
        case "running": return Theme.accent
        case "blocked": return Theme.error
        case "disbanded": return Theme.borderStrong
        default: return Theme.textFaint
        }
    }

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Circle()
                    .fill(stateColor)
                    .frame(width: 7, height: 7)
                    .accessibilityLabel("Room \(room.state ?? "unknown")")
                VStack(alignment: .leading, spacing: 2) {
                    Text("▦ \(room.name ?? "Untitled room")")
                        .font(.subheadline)
                        .foregroundStyle(selected ? Theme.textBright : Theme.text)
                        .lineLimit(2)
                    Text("\(room.members?.count ?? 0) members · \(Self.activityLabel(room.updatedAt))")
                        .font(.footnote)
                        .foregroundStyle(Theme.textFaint)
                        .lineLimit(1)
                }
                Spacer(minLength: 4)
                HStack(spacing: 3) {
                    ForEach(Array((room.members ?? []).prefix(6).enumerated()), id: \.offset) { _, member in
                        Circle()
                            .fill(RoomColors.member(member.colorIndex))
                            .frame(width: 5, height: 5)
                    }
                }
                .accessibilityHidden(true)
            }
            .padding(.vertical, 2)
        }
        .buttonStyle(.plain)
        .listRowBackground(selected ? Theme.raised : Color.clear)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private static func activityLabel(_ timestamp: Double?) -> String {
        guard let timestamp, timestamp > 0 else { return "no activity yet" }
        let elapsed = Date().timeIntervalSince1970 - timestamp
        if elapsed < 45 { return "just now" }
        if elapsed < 90 { return "1 min ago" }
        if elapsed < 60 * 60 { return "\(Int(elapsed / 60)) min ago" }
        if elapsed < 2 * 60 * 60 { return "1 hr ago" }
        if elapsed < 24 * 60 * 60 { return "\(Int(elapsed / 3600)) hr ago" }
        if elapsed < 7 * 24 * 60 * 60 { return "\(Int(elapsed / 86400)) d ago" }
        let formatter = DateFormatter()
        formatter.locale = .current
        formatter.dateFormat = "MMM d"
        return formatter.string(from: Date(timeIntervalSince1970: timestamp))
    }
}

private struct CreateRoomSheet: View {
    @Environment(\.dismiss) private var dismiss
    let client: RoomsClient
    let seatableProfiles: [String]
    let onCreated: (RoomSummary) -> Void

    @State private var name = ""
    @State private var selected: [String] = []
    @State private var style = "hangout"
    @State private var routing = "auto"
    @State private var leadProfile: String?
    @State private var busy = false
    @State private var error: String?
    @State private var createdButUnconfigured: RoomSummary?

    private var ready: Bool {
        !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
            (2...6).contains(selected.count) &&
            (routing != "lead" || leadProfile != nil)
    }

    private func toggle(_ profile: String) {
        if let index = selected.firstIndex(of: profile) {
            selected.remove(at: index)
        } else {
            guard selected.count < 6 else { return }
            selected.append(profile)
        }
        if routing == "lead", leadProfile.map({ selected.contains($0) }) != true {
            leadProfile = selected.first
        }
    }

    private func chooseRouting(_ mode: String) {
        routing = mode
        if mode == "lead", leadProfile == nil { leadProfile = selected.first }
    }

    var body: some View {
        NavigationStack {
            Form {
                nameSection
                membersSection
                styleSection
                routingSection
                actionSection
            }
            .scrollContentBackground(.hidden)
            .background { Theme.canvas.ignoresSafeArea() }
            .navigationTitle("New room")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { dismiss() }.disabled(busy)
                }
            }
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
        .frame(minWidth: 420, minHeight: 480)
        #endif
    }

    @ViewBuilder private var nameSection: some View {
        Section {
            TextField("Room name", text: $name)
                #if os(iOS)
                .textInputAutocapitalization(.words)
                #endif
        }
    }

    @ViewBuilder private var membersSection: some View {
        Section("Members") {
            ForEach(seatableProfiles, id: \.self) { profile in
                let checked = selected.contains(profile)
                let enabled = checked || selected.count < 6
                Button { toggle(profile) } label: {
                    HStack(spacing: 10) {
                        Image(systemName: checked ? "checkmark.circle.fill" : "circle")
                            .foregroundStyle(checked ? Theme.accent : Theme.textFaint)
                        Text(profile)
                            .foregroundStyle(enabled ? Theme.text : Theme.textFaint)
                        Spacer()
                    }
                }
                .buttonStyle(.plain)
                .disabled(!enabled || busy)
            }
            Text("\(selected.count) selected · choose 2 to 6")
                .font(.footnote)
                .foregroundStyle((2...6).contains(selected.count) ? Theme.textDim : Theme.textFaint)
        }
    }

    @ViewBuilder private var styleSection: some View {
        Section("Style") {
            ForEach(["hangout", "team"], id: \.self) { choice in
                Button {
                    style = choice
                    chooseRouting(choice == "hangout" ? "auto" : "everyone")
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: style == choice ? "largecircle.fill.circle" : "circle")
                            .foregroundStyle(style == choice ? Theme.accent : Theme.textFaint)
                        Text(choice).foregroundStyle(Theme.text)
                        Spacer()
                    }
                }
                .buttonStyle(.plain)
                .disabled(busy)
            }
        }
    }

    @ViewBuilder private var routingSection: some View {
        Section("Routing") {
            ForEach(["everyone", "lead", "auto"], id: \.self) { mode in
                Button { chooseRouting(mode) } label: {
                    HStack(spacing: 10) {
                        Image(systemName: routing == mode ? "largecircle.fill.circle" : "circle")
                            .foregroundStyle(routing == mode ? Theme.accent : Theme.textFaint)
                        Text(mode).foregroundStyle(Theme.text)
                        Spacer()
                    }
                }
                .buttonStyle(.plain)
                .disabled(busy)
            }
            if routing == "lead" {
                if selected.isEmpty {
                    Text("Choose members first.")
                        .font(.footnote)
                        .foregroundStyle(Theme.textDim)
                } else {
                    ForEach(selected, id: \.self) { profile in
                        Button { leadProfile = profile } label: {
                            HStack(spacing: 10) {
                                Image(systemName: leadProfile == profile ? "largecircle.fill.circle" : "circle")
                                    .foregroundStyle(leadProfile == profile ? Theme.accent : Theme.textFaint)
                                Text(profile).foregroundStyle(Theme.text)
                                Spacer()
                            }
                        }
                        .buttonStyle(.plain)
                        .disabled(busy)
                    }
                }
            }
        }
    }

    @ViewBuilder private var actionSection: some View {
        Section {
            if let error {
                Text(error)
                    .font(.footnote)
                    .foregroundStyle(Theme.error)
            }
            if let unconfigured = createdButUnconfigured {
                Button("Open the created room") { onCreated(unconfigured) }
                    .foregroundStyle(Theme.accent)
            } else {
                HStack(spacing: 16) {
                    if busy { Blocks().accessibilityHidden(true) }
                    Button("Create room") { Task { await createRoom() } }
                        .disabled(!ready || busy)
                        .foregroundStyle(ready && !busy ? Theme.accent : Theme.textFaint)
                    Button("Cancel") { dismiss() }
                        .disabled(busy)
                        .foregroundStyle(Theme.textDim)
                }
            }
        }
    }

    private func createRoom() async {
        guard ready, !busy else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
            let response = try await client.create(name: trimmed, members: selected.map { RoomMemberSpec(profile: $0) })
            guard let room = response.room else { throw BridgeFailure.missing("the created room") }
            let isHangout = style == "hangout"
            if routing != "everyone" || isHangout {
                do {
                    let leadMemberId: String?
                    if routing == "lead", let lead = leadProfile {
                        leadMemberId = room.members?.first {
                            $0.profile?.caseInsensitiveCompare(lead) == .orderedSame ||
                                $0.handle?.caseInsensitiveCompare(lead) == .orderedSame
                        }?.memberId ?? lead
                    } else {
                        leadMemberId = nil
                    }
                    _ = try await client.context(
                        roomId: room.stableId,
                        purpose: isHangout ? "Casual friend group chat — short human texts, lurk often, no assistant mode" : "",
                        notes: isHangout ? "Reply like a real person in a group chat. Never end messages by @mentioning someone just to pass the turn. Return (pass) when you have nothing to add." : "",
                        routing: routing,
                        leadMemberId: leadMemberId
                    )
                } catch is CancellationError {
                    return
                } catch {
                    createdButUnconfigured = room
                    self.error = "The room was created, but its routing could not be saved: \(BridgeFailure.friendly(error, host: client.host))"
                    return
                }
            }
            onCreated(room)
        } catch is CancellationError {
        } catch {
            self.self.error = BridgeFailure.friendly(error, host: client.host)
        }
    }
}
