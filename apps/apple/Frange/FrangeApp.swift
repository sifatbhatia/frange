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
                #if DEBUG && os(iOS) && targetEnvironment(simulator)
                if ProcessInfo.processInfo.arguments.contains("--fixture-chat") {
                    SimulatorChat(settings: settings)
                } else {
                    workspace
                }
                #else
                workspace
                #endif
            }
            // Every surface extends its own background under the home indicator
            // (Theme.canvas / Theme.sidebar ignore the bottom safe area), so no
            // app-level strip is needed here — one painted over the composer's
            // extended background and read as dead padding.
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

    @ViewBuilder private var workspace: some View {
        if let connection = pairing.connection, let client = pairing.client {
            WorkspaceView(client: client, settings: settings, pendingActivityURL: $pendingActivityURL, disconnect: pairing.disconnect)
                .id(connection)
        } else {
            PairingView(model: pairing)
        }
    }
}
