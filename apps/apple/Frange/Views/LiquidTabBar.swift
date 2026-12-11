import SwiftUI

/// Root destinations in the optional iPhone interface.
enum LiquidTab: String, CaseIterable, Identifiable {
    case bots, chats, automations, settings

    var id: String { rawValue }

    var title: String {
        switch self {
        case .bots: "Bots"
        case .chats: "Chats"
        case .automations: "Automations"
        case .settings: "Settings"
        }
    }

    var systemImage: String {
        switch self {
        case .bots: "person.crop.rectangle.stack"
        case .chats: "bubble.left.and.bubble.right"
        case .automations: "clock.arrow.2.circlepath"
        case .settings: "gearshape"
        }
    }
}

struct LiquidPressableButtonStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.72 : 1)
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.97 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// The navigation controls remain separate from the content panel. iOS 26 supplies
/// the actual glass material and its accessibility behavior; older systems use a
/// simple material surface without pretending to reproduce the glass effect.
struct LiquidTabBar: View {
    @Binding var selection: LiquidTab
    let search: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            tabPill
            searchButton
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .contain)
    }

    private var tabPill: some View {
        HStack(spacing: 0) {
            ForEach(LiquidTab.allCases) { tab in
                Button {
                    selection = tab
                } label: {
                    Image(systemName: tab.systemImage)
                        .font(.system(size: 18, weight: .medium))
                        .foregroundStyle(selection == tab ? Theme.text : Theme.textDim)
                        .frame(maxWidth: .infinity)
                        .frame(height: 44)
                        .contentShape(Rectangle())
                        .background {
                            if selection == tab {
                                Capsule()
                                    .fill(Color.white.opacity(0.10))
                                    .padding(.horizontal, 3)
                                    .padding(.vertical, 4)
                                    .allowsHitTesting(false)
                            }
                        }
                }
                .buttonStyle(LiquidPressableButtonStyle())
                .accessibilityLabel(tab.title)
                .accessibilityAddTraits(selection == tab ? .isSelected : [])
            }
        }
        .padding(4)
        .liquidNavigationSurface(in: Capsule())
    }

    private var searchButton: some View {
        Button(action: search) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 18, weight: .medium))
                .foregroundStyle(Theme.text)
                .frame(width: 52, height: 52)
                .contentShape(Circle())
        }
        .buttonStyle(LiquidPressableButtonStyle())
        .accessibilityLabel("Search")
        .liquidNavigationSurface(in: Circle())
    }
}

private extension View {
    @ViewBuilder
    func liquidNavigationSurface<S: Shape>(in shape: S) -> some View {
        #if os(iOS)
        if #available(iOS 26.0, *) {
            self.glassEffect(.clear.interactive(), in: shape)
        } else {
            self.background(.regularMaterial, in: shape)
        }
        #else
        self.background(.regularMaterial, in: shape)
        #endif
    }
}
