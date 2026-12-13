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
    @State private var bridgeReachable = false

    var body: some View {
        ZStack(alignment: .top) {
            FrangePalette.canvas.ignoresSafeArea()

            // One LynxView per pane, kept alive: switching tabs must not drop a streaming reply.
            TabView(selection: $pane) {
                ForEach(Pane.allCases) { pane in
                    LynxHost(route: pane.rawValue)
                        .tag(pane)
                        .tabItem { Label(pane.title, systemImage: pane.symbol) }
                }
            }
            .background(FrangePalette.canvas)

            BridgeStatusCapsule(reachable: $bridgeReachable)
                .padding(.top, 8)
        }
        .tint(FrangePalette.accent)
    }
}

/// The only piece of chrome that is always visible: whether the PC behind the bridge is answering.
/// It exists because "my phone can't reach my desktop" is the failure this app will hit most often,
/// and it must be legible without opening anything.
private struct BridgeStatusCapsule: View {
    @Binding var reachable: Bool

    var body: some View {
        HStack(spacing: 8) {
            Circle()
                .fill(reachable ? FrangePalette.accent : FrangePalette.offline)
                .frame(width: 7, height: 7)
            Text(reachable ? "Bridge connected" : "Bridge not reachable")
                .font(.footnote.weight(.medium))
                .foregroundStyle(FrangePalette.inkDim)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .modifier(GlassCapsule())
        .animation(.smooth(duration: 0.25), value: reachable)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(reachable ? "Bridge connected" : "Bridge not reachable")
    }
}

/// Liquid Glass on iOS 26; a material fallback elsewhere so the shell still reads as chrome on older
/// systems instead of turning into a flat rectangle.
private struct GlassCapsule: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.glassEffect(.regular, in: .capsule)
        } else {
            content
                .background(.ultraThinMaterial, in: Capsule())
                .overlay(Capsule().strokeBorder(FrangePalette.hairline, lineWidth: 0.5))
        }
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
    static let hairline = Color.white.opacity(0.12)
}

#Preview {
    RootShell()
}