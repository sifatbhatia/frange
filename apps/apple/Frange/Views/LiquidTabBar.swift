import SwiftUI

/// The four root destinations in the experimental liquid interface.
/// Icons stay unlabeled visually (as in the reference); VoiceOver receives explicit names.
enum LiquidTab: String, CaseIterable, Identifiable {
    case bots
    case chats
    case automations
    case settings

    var id: String { rawValue }

    var title: String {
        switch self {
        case .bots: return "Bots"
        case .chats: return "Chats"
        case .automations: return "Automations"
        case .settings: return "Settings"
        }
    }

    var systemImage: String {
        switch self {
        case .bots: return "person.crop.rectangle.stack"
        case .chats: return "bubble.left.and.bubble.right"
        case .automations: return "clock.arrow.2.circlepath"
        case .settings: return "gearshape"
        }
    }
}

/// A compact press response: feedback begins on touch-down, remains opacity-only
/// when Reduce Motion is enabled, and never waits for touch-up.
struct LiquidPressableButtonStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.72 : 1)
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.94 : 1)
            .animation(.easeOut(duration: reduceMotion ? 0.08 : 0.14), value: configuration.isPressed)
    }
}

/// Floating liquid-glass root navigation. The material is deliberately light:
/// content remains dominant, while one bright top edge and a soft shadow separate
/// the control layer from the dark canvas. It is chrome, not a tab bar imitation.
struct LiquidTabBar: View {
    @Binding var selection: LiquidTab
    let search: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Namespace private var selectionNamespace

    private var selectionAnimation: Animation? {
        reduceMotion ? nil : .spring(response: 0.35, dampingFraction: 0.8)
    }

    var body: some View {
        HStack(spacing: 10) {
            tabPill
            searchButton
        }
        .frame(maxWidth: .infinity, alignment: .center)
        .animation(selectionAnimation, value: selection)
        .accessibilityElement(children: .contain)
    }

    private var tabPill: some View {
        HStack(spacing: 2) {
            ForEach(LiquidTab.allCases) { tab in
                Button {
                    selection = tab
                } label: {
                    Image(systemName: tab.systemImage)
                        .font(.system(size: 18, weight: .medium))
                        .foregroundStyle(selection == tab ? Theme.accent : Theme.textFaint)
                        .frame(width: 48, height: 44)
                        .contentShape(Rectangle())
                        .background { selectionHalo(for: tab) }
                }
                .buttonStyle(LiquidPressableButtonStyle())
                .accessibilityLabel(tab.title)
                .accessibilityAddTraits(selection == tab ? .isSelected : [])
            }
        }
        .padding(5)
        .background {
            if reduceTransparency {
                Capsule().fill(Theme.raised.opacity(0.98))
            } else {
                Capsule().fill(.ultraThinMaterial)
            }
        }
        .overlay {
            Capsule()
                .fill(
                    LinearGradient(
                        colors: [Color.white.opacity(reduceTransparency ? 0.02 : 0.075), Color.clear],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                )
        }
        .overlay {
            Capsule().strokeBorder(specularEdge, lineWidth: 0.5)
        }
        .shadow(color: Theme.cardShadow, radius: 18, y: 9)
    }

    private var searchButton: some View {
        Button(action: search) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 18, weight: .medium))
                .foregroundStyle(Theme.textDim)
                .frame(width: 48, height: 48)
                .contentShape(Circle())
        }
        .buttonStyle(LiquidPressableButtonStyle())
        .accessibilityLabel("Search")
        .background {
            if reduceTransparency {
                Circle().fill(Theme.raised.opacity(0.98))
            } else {
                Circle().fill(.ultraThinMaterial)
            }
        }
        .overlay {
            Circle()
                .fill(
                    LinearGradient(
                        colors: [Color.white.opacity(reduceTransparency ? 0.02 : 0.075), Color.clear],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                )
        }
        .overlay {
            Circle().strokeBorder(specularEdge, lineWidth: 0.5)
        }
        .shadow(color: Theme.cardShadow, radius: 16, y: 8)
    }

    private var specularEdge: LinearGradient {
        LinearGradient(
            colors: [Theme.glassEdge, Theme.glassEdgeDim],
            startPoint: .top,
            endPoint: .bottom
        )
    }

    @ViewBuilder
    private func selectionHalo(for tab: LiquidTab) -> some View {
        if selection == tab {
            Capsule()
                .fill(Theme.glassSelection)
                .overlay {
                    Capsule().strokeBorder(Theme.accent.opacity(0.20), lineWidth: 0.5)
                }
                .frame(width: 40, height: 34)
                .matchedGeometryEffect(id: "liquid-tab-selection", in: selectionNamespace)
        }
    }
}
