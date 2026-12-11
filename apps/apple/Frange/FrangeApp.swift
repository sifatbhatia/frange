import SwiftUI

@main @MainActor
struct InterfrangeApp: App {
    @State private var pairing = PairingModel()
    @State private var settings = SettingsModel()

    var body: some Scene {
        WindowGroup {
            ZStack {
                Theme.canvas.ignoresSafeArea()
                if let connection = pairing.connection, let client = pairing.client {
                    WorkspaceView(client: client, settings: settings, changeAddress: pairing.changeAddress, disconnect: pairing.disconnect)
                        .id(connection)
                } else {
                    PairingView(model: pairing)
                }
            }
            #if os(iOS)
            .overlay {
                GeometryReader { viewport in
                    Theme.canvas
                        .frame(width: viewport.size.width, height: viewport.safeAreaInsets.bottom)
                        .offset(y: viewport.size.height)
                }
                .ignoresSafeArea(.keyboard, edges: .bottom)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            }
            #endif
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
