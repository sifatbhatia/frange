import ActivityKit
import SwiftUI
import WidgetKit

private enum WidgetTheme {
    static let canvas = Color(red: 0x12 / 255, green: 0x11 / 255, blue: 0x10 / 255)
    static let text = Color(red: 0xD6 / 255, green: 0xD3 / 255, blue: 0xC8 / 255)
    static let bright = Color(red: 0xEF / 255, green: 0xEB / 255, blue: 0xDF / 255)
    static let dim = Color(red: 0x9A / 255, green: 0x97 / 255, blue: 0x8D / 255)
    static let faint = Color(red: 0x6E / 255, green: 0x6C / 255, blue: 0x65 / 255)
    static let accent = Color(red: 0x8D / 255, green: 0xB8 / 255, blue: 0xE8 / 255)
    static let error = Color(red: 0xE0 / 255, green: 0x7B / 255, blue: 0x6A / 255)
}

private struct Emblem: View {
    var scale: CGFloat = 1

    var body: some View {
        VStack(alignment: .leading, spacing: 2 * scale) {
            Capsule().fill(WidgetTheme.accent).frame(width: 18 * scale, height: 3 * scale)
            Capsule().fill(Color(red: 0x76 / 255, green: 0xA0 / 255, blue: 0xCC / 255)).frame(width: 14 * scale, height: 3 * scale)
            Capsule().fill(Color(red: 0x5F / 255, green: 0x87 / 255, blue: 0xB0 / 255)).frame(width: 10 * scale, height: 3 * scale)
        }
        .accessibilityHidden(true)
    }
}

private extension RunActivityAttributes.ContentState {
    var phaseText: String {
        switch phase {
        case .thinking: return "Thinking"
        case .replying: return "Replying"
        case .tool: return "Running \(detail ?? "a tool")"
        case .approval: return "Needs your approval"
        case .question: return "Has a question"
        case .done: return "Done"
        case .failed: return detail.map { "Error — \($0)" } ?? "Error"
        case .stopped: return "Stopped"
        }
    }

    var phaseColor: Color {
        switch phase {
        case .thinking, .tool: return WidgetTheme.dim
        case .replying, .approval, .question, .done: return WidgetTheme.accent
        case .failed: return WidgetTheme.error
        case .stopped: return WidgetTheme.faint
        }
    }

    var needsAttention: Bool { phase == .approval || phase == .question }
}

private struct Clock: View {
    let startedAt: Date
    let endedAt: Date?
    var style: Font.TextStyle = .caption

    var body: some View {
        Group {
            if let endedAt {
                Text(Duration.seconds(max(0, endedAt.timeIntervalSince(startedAt))).formatted(.time(pattern: .minuteSecond)))
            } else {
                Text(timerInterval: startedAt...startedAt.addingTimeInterval(8 * 60 * 60), countsDown: false, showsHours: false)
            }
        }
        .font(.system(style, design: .monospaced))
        .foregroundStyle(WidgetTheme.dim)
        .lineLimit(1)
        .accessibilityLabel("Elapsed time")
    }
}

@main
struct FrangeWidgets: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: RunActivityAttributes.self) { context in
            banner(context)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 6) {
                        Emblem()
                        Text(context.attributes.agent ?? "Frange")
                            .font(.system(.caption2, design: .monospaced))
                            .foregroundStyle(WidgetTheme.faint)
                    }
                    .padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Clock(startedAt: context.attributes.startedAt, endedAt: context.state.endedAt)
                        .fixedSize(horizontal: true, vertical: false)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(context.state.title)
                            .font(.system(size: 15, weight: .medium))
                            .foregroundStyle(WidgetTheme.bright)
                            .lineLimit(1)
                        phaseLine(context.state)
                        if context.state.needsAttention {
                            Text("Open Frange to answer")
                                .font(.caption2)
                                .foregroundStyle(WidgetTheme.faint)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            } compactLeading: {
                Emblem(scale: 0.8)
                    .dynamicTypeSize(...DynamicTypeSize.large)
            } compactTrailing: {
                compactTrailing(context)
                    .dynamicTypeSize(...DynamicTypeSize.large)
            } minimal: {
                Group {
                    if context.state.needsAttention {
                        Image(systemName: "hand.raised.fill").foregroundStyle(WidgetTheme.accent)
                    } else {
                        Emblem()
                    }
                }
                .dynamicTypeSize(...DynamicTypeSize.large)
            }
        }
    }

    @ViewBuilder
    private func compactTrailing(_ context: ActivityViewContext<RunActivityAttributes>) -> some View {
        switch context.state.phase {
        case .approval, .question:
            Image(systemName: "hand.raised.fill").foregroundStyle(WidgetTheme.accent)
        case .done:
            Image(systemName: "checkmark").foregroundStyle(WidgetTheme.accent)
        case .failed:
            Image(systemName: "exclamationmark").foregroundStyle(WidgetTheme.error)
        case .stopped:
            EmptyView()
        default:
            Clock(startedAt: context.attributes.startedAt, endedAt: context.state.endedAt, style: .caption2)
                .frame(maxWidth: 40)
        }
    }

    private func phaseLine(_ state: RunActivityAttributes.ContentState) -> some View {
        HStack(spacing: 6) {
            Text("›")
                .font(.system(.footnote, design: .monospaced))
                .foregroundStyle(WidgetTheme.accent)
            Text(state.phaseText)
                .font(.system(.footnote, design: .monospaced))
                .foregroundStyle(state.phaseColor)
                .lineLimit(1)
        }
    }

    private func banner(_ context: ActivityViewContext<RunActivityAttributes>) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Emblem()
                Text(context.attributes.agent.map { "Frange · \($0)" } ?? "Frange")
                    .font(.system(.caption2, design: .monospaced))
                    .foregroundStyle(WidgetTheme.faint)
                Spacer()
                Clock(startedAt: context.attributes.startedAt, endedAt: context.state.endedAt)
            }
            Text(context.state.title)
                .font(.system(size: 16, weight: .medium))
                .foregroundStyle(WidgetTheme.bright)
                .lineLimit(2)
            phaseLine(context.state)
            if context.state.needsAttention {
                Text("Open Frange to answer")
                    .font(.caption2)
                    .foregroundStyle(WidgetTheme.faint)
            }
        }
        .padding(16)
        .activityBackgroundTint(WidgetTheme.canvas)
        .activitySystemActionForegroundColor(WidgetTheme.text)
    }
}
