import SwiftUI

enum Theme {
    static let canvas = color(0x121110)
    static let bg = color(0x1A1918)
    static let sidebar = color(0x161514)
    static let raised = color(0x232220)
    static let border = color(0x302E2B)
    static let borderStrong = color(0x413F3A)
    static let text = color(0xD6D3C8)
    static let textBright = color(0xEFEBDF)
    static let textDim = color(0x9A978D)
    static let textFaint = color(0x8A8780)
    static let accent = color(0x8DB8E8)
    static let accentHover = color(0xA5C8EE)
    static let accentPressed = color(0x6F9BC9)
    static let error = color(0xE07B6A)

    static let synKeyword = color(0x8DB8E8)
    static let synString = color(0xB5C99A)
    static let synNumber = color(0xD9A86C)
    static let synComment = color(0x6E6C65)
    static let synType = color(0xC3A6D8)
    static let synAttribute = color(0x94BFB8)
    static let synFunction = color(0xE0C98A)
    static let synPunctuation = color(0x9A978D)

    static func color(_ hex: UInt32) -> Color {
        Color(red: Double(hex >> 16 & 255) / 255, green: Double(hex >> 8 & 255) / 255, blue: Double(hex & 255) / 255)
    }
}

struct Hairline: View {
    @Environment(\.displayScale) private var scale
    var body: some View { Rectangle().fill(Theme.border).frame(height: 1 / max(scale, 1)) }
}

extension View {
    @ViewBuilder
    func frangeHideBottomScrollEdge() -> some View {
        #if os(iOS)
        if #available(iOS 26, *) {
            scrollEdgeEffectHidden(true, for: .bottom)
        } else {
            self
        }
        #else
        self
        #endif
    }
}

struct FrangeAction: ButtonStyle {
    var tint = Theme.accent
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(enabled ? (configuration.isPressed ? Theme.accentPressed : tint) : Theme.textFaint)
            .contentShape(Rectangle())
    }
}

struct Emblem: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Capsule().fill(Theme.accent).frame(width: 18, height: 3)
            Capsule().fill(Theme.color(0x76A0CC)).frame(width: 14, height: 3)
            Capsule().fill(Theme.color(0x5F87B0)).frame(width: 10, height: 3)
        }
        .accessibilityHidden(true)
    }
}

struct Blocks: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var epoch = Date.now

    var body: some View {
        Group {
            if reduceMotion {
                grid(at: nil)
            } else {
                TimelineView(.animation) { context in grid(at: context.date) }
            }
        }
        .accessibilityHidden(true)
    }

    private func grid(at date: Date?) -> some View {
        VStack(spacing: 2) {
            ForEach(0..<3) { row in
                HStack(spacing: 2) {
                    ForEach(0..<3) { column in
                        RoundedRectangle(cornerRadius: 1)
                            .fill(Theme.accent)
                            .frame(width: 4, height: 4)
                            .scaleEffect(scale(at: date, offset: Double(row + column) * 0.13))
                    }
                }
            }
        }
    }

    private func scale(at date: Date?, offset: Double) -> CGFloat {
        guard let date else { return 1 }
        let phase = (date.timeIntervalSince(epoch) - offset).truncatingRemainder(dividingBy: 1.4)
        guard phase >= 0 && phase < 0.76 else { return 1 }
        return 1 - 0.7 * sin(.pi * phase / 0.76)
    }
}

struct LoadingLabel: View {
    var text: String
    var body: some View {
        HStack(spacing: 8) {
            Blocks()
            Text(text).font(.system(.footnote, design: .monospaced))
        }
        .foregroundStyle(Theme.textDim)
    }
}
