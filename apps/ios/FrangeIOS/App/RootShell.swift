import SwiftUI

/// The app's chrome. Native, because Liquid Glass is a material the system renders — the glass here
/// is real glass, and everything inside the panes is Lynx.
///
/// Design intent, in the order it decides things:
/// 1. Quiet. This app shows a private conversation with an agent on the user's own machine. Nothing
///    in the chrome competes with the words.
/// 2. One accent, used only for "is your PC reachable" and the primary action.
/// 3. Glass belongs to controls that float over content (tab bar, status capsule, composer). It is
///    never a background for reading — text sits on a calm solid, glass sits above it.
struct RootShell: View {
    /// Where the Lynx pane is pointed. Kept here so the tab bar stays native while the routes are
    /// strings the bundle understands.
    private enum Pane: String, CaseIterable, Identifiable {
        case chats, bots, activity
        var id: String { rawValue }
        var title: String {
            switch self {
            case .chats: "Chats"
            case .bots: "Bots"
            case .activity: "Activity"
            }
        }
        var symbol: String {
            switch self {
            case .chats: "bubble.left.and.bubble.right"
            case .bots: "person.2"
            case .activity: "waveform.path.ecg"
            }
        }
    }

    @State private var pane: Pane = .chats

    var body: some View {
        // One LynxView per pane, kept alive: switching tabs must not drop a streaming reply.
        // Reachability is shown by the Lynx header, which knows the real health result; a native
        // capsule here could only guess.
        TabView(selection: $pane) {
            ForEach(Pane.allCases) { pane in
                LynxHost(route: pane.rawValue)
                    .background(FrangePalette.canvas)
                    .tag(pane)
                    .tabItem { Label(pane.title, systemImage: pane.symbol) }
            }
        }
        .background(FrangePalette.canvas.ignoresSafeArea())
        .tint(FrangePalette.accent)
    }
}

enum FrangePalette {
    /// Warm near-black, matching the transcript's own canvas so glass never sits on a different
    /// colour than the text beside it.
    static let canvas = Color(red: 0.071, green: 0.067, blue: 0.063)
    static let ink = Color(red: 0.937, green: 0.922, blue: 0.875)
    static let inkDim = Color(red: 0.604, green: 0.592, blue: 0.553)
    static let accent = Color(red: 0.553, green: 0.722, blue: 0.910)
    static let offline = Color(red: 0.878, green: 0.482, blue: 0.416)
}

#Preview {
    RootShell()
}