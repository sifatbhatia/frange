import Foundation
import SwiftUI

@main @MainActor
struct InterfrangeApp: App {
    @State private var pairing = PairingModel()
    @State private var settings = SettingsModel()
    @State private var pendingActivityURL: URL?
    @State private var showingLaunch = true
    @State private var launchUsesExperimentalUI = UserDefaults.standard.bool(forKey: "frangeExperimentalUI")

    var body: some Scene {
        WindowGroup {
            ZStack {
                Theme.canvas.ignoresSafeArea()
                if let connection = pairing.connection, let client = pairing.client {
                    WorkspaceView(client: client, settings: settings, pendingActivityURL: $pendingActivityURL, changeAddress: pairing.changeAddress, disconnect: pairing.disconnect)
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
            .safeAreaInset(edge: .top, spacing: 0) {
                if launchUsesExperimentalUI && settings.experimentalUI && showingLaunch {
                    ExperimentalMotionView(kind: .launch, label: "Interfrange")
                        .frame(maxWidth: .infinity)
                        .allowsHitTesting(false)
                }
            }
            .task {
                guard showingLaunch else { return }
                try? await Task.sleep(for: .milliseconds(2060))
                showingLaunch = false
            }
            .onOpenURL { url in
                if url.scheme == "hermescompanion", url.host == "activity" {
                    pendingActivityURL = url
                } else {
                    pairing.applyLink(url.absoluteString)
                }
            }
            .onChange(of: pairing.connection) { previous, current in
                if current != nil { settings.play(.connected) }
                else if previous != nil, pairing.error != nil { settings.play(.lost) }
            }
        }
    }

}
