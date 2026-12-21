import SwiftUI

/// The app's chrome is one shared Lynx page — the same bundle Android runs — with no native
/// panes around it. What stays native is only what the bundle cannot do itself: the safe-area
/// backdrop following the bundle's own theme preference, pairing links arriving from outside
/// the app, and the camera sheet for scanning a pairing code.
struct RootShell: View {
    /// Written by the bundle's own theme toggle through the FrangeHost module, so the shell
    /// and the page never disagree about light and dark.
    @AppStorage("frange.appearance") private var appearance = "dark"

    /// The last pairing link handed to the Lynx page. Delivered as data, not by rebuilding
    /// the engine, so a running turn survives pairing.
    @State private var pairLink: String?
    /// A pair link waiting for the user to confirm replacing the existing bridge.
    @State private var pendingPairLink: String?
    @State private var scanning = false
    @State private var terminal: TerminalSession?

    private var light: Bool { appearance == "light" }
    private var canvas: Color { FrangePalette.canvas(light: light) }

    var body: some View {
        LynxHost(route: "chats", pairLink: pairLink, canvas: canvas)
            .background(canvas)
            .background(canvas.ignoresSafeArea())
            .preferredColorScheme(light ? .light : .dark)
            .onOpenURL { url in
                handle(url: url)
            }
            .alert("Replace the current bridge?", isPresented: pairConfirmation) {
                Button("Cancel", role: .cancel) { pendingPairLink = nil }
                Button("Replace", role: .destructive) {
                    if let pendingPairLink { pairLink = pendingPairLink }
                    pendingPairLink = nil
                }
            } message: {
                Text("This link pairs with a different bridge. The current pairing is removed when the new one connects.")
            }
            .onReceive(NotificationCenter.default.publisher(for: .init("FrangeTerminalRequested"))) { note in
                if let id = note.object as? String { terminal = TerminalSession(id: id) }
            }
            .fullScreenCover(item: $terminal) { session in
                NavigationStack {
                    AgentTerminal(session: session)
                        .navigationTitle("Freebuff")
                        .navigationBarTitleDisplayMode(.inline)
                        .toolbar {
                            ToolbarItem(placement: .cancellationAction) {
                                Button("Done") { terminal = nil }
                            }
                        }
                }
                .preferredColorScheme(.dark)
            }
            .onReceive(NotificationCenter.default.publisher(for: .init("FrangeScanRequested"))) { _ in
                scanning = true
            }
            .sheet(isPresented: $scanning) {
                // Any dismissal — swipe, cancel, or a found code — resolves the scan exactly
                // once; FrangeHost.finishScan ignores a second resolution.
                FrangeHost.finishScan("")
            } content: {
                NavigationStack {
                    QRScanner(found: { text in
                        scanning = false
                        FrangeHost.finishScan(text)
                    })
                    .navigationTitle("Scan pairing code")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Cancel") { scanning = false }
                        }
                    }
                }
            }
    }

    /// Only pairing links belong to this app; anything else is ignored entirely.
    private func handle(url: URL) {
        guard url.host == "pair" else { return }
        if url.scheme == "interfrange" {
            // Lynx validates the invitation and asks before claiming it. A cancelled
            // request never touches the saved bridge or its Keychain item.
            guard url.query == nil, url.fragment?.hasPrefix("remote=") == true else { return }
            pairLink = url.absoluteString
            return
        }
        guard url.scheme == "hc" || url.scheme == "hermescompanion" else { return }
        let configured = UserDefaults.standard.string(forKey: "interfrange.bridge.url")?.isEmpty == false
        if configured {
            pendingPairLink = url.absoluteString
        } else {
            pairLink = url.absoluteString
        }
    }

    /// true only while a scanned link awaits the replace confirmation.
    private var pairConfirmation: Binding<Bool> {
        Binding(
            get: { pendingPairLink != nil },
            set: { if !$0 { pendingPairLink = nil } }
        )
    }
}

enum FrangePalette {
    /// Matches the bundle's own canvas so the safe areas are the same colour as the page.
    static func canvas(light: Bool) -> Color {
        light ? Color(red: 0.980, green: 0.973, blue: 0.949) : Color(red: 0.071, green: 0.067, blue: 0.063)
    }

}

#Preview {
    RootShell()
}
