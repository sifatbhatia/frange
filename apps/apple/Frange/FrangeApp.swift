import SwiftUI

@main @MainActor
struct FrangeApp: App {
    @State private var pairing = PairingModel()
    @State private var settings = SettingsModel()

    var body: some Scene {
        WindowGroup {
            ZStack {
                Theme.canvas.ignoresSafeArea()
                if let connection = pairing.connection, let client = pairing.client {
                    WorkspaceView(client: client, settings: settings, disconnect: pairing.disconnect)
                        .id(connection)
                } else {
                    PairingView(model: pairing)
                }
            }
            .preferredColorScheme(.dark)
            .tint(Theme.accent)
            .onOpenURL { pairing.applyLink($0.absoluteString) }
            .onChange(of: pairing.connection) { previous, current in
                if current != nil { settings.play(.connected) }
                else if previous != nil, pairing.error != nil { settings.play(.lost) }
            }
        }
    }

}
