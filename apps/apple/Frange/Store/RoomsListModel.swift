import Foundation
import FrangeKit
import Observation

/// Sidebar room catalogue. Small and separate from SidebarModel because room state changes
/// independently of chats and because unavailable rooms hide the whole section.
@MainActor @Observable
final class RoomsListModel {
    private(set) var loaded = false
    private(set) var loading = false
    private(set) var available = true
    private(set) var rooms: [RoomSummary] = []
    private(set) var seatableProfiles: [String] = []
    var error: String?

    let client: RoomsClient

    init(client: RoomsClient) {
        self.client = client
    }

    func load() async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        do {
            let response = try await client.list(limit: 100)
            try Task.checkCancellation()
            available = response.available != false && response.driver != false
            rooms = (response.rooms ?? []).filter { !$0.stableId.isEmpty && $0.disbandedAt == nil }
            seatableProfiles = response.seatableProfiles ?? []
            error = nil
            loaded = true
        } catch is CancellationError {
        } catch {
            if !Task.isCancelled {
                self.error = BridgeFailure.friendly(error, host: client.host)
                loaded = true
            }
        }
    }
}
