import SwiftUI

/// Stable per-member colors, muted enough to sit inside Interfrange's dark warm theme.
/// Values mirror apps/android/app/src/main/java/app/frange/ui/RoomColors.kt exactly.
enum RoomColors {
    static let palette: [Color] = [
        Theme.color(0x8DB8E8), // blue — the app accent
        Theme.color(0xB5C99A), // green
        Theme.color(0xD9A86C), // ochre
        Theme.color(0xC3A6D8), // violet
        Theme.color(0x94BFB8), // teal
        Theme.color(0xE0C98A), // yellow
        Theme.color(0xD98CA6), // rose
        Theme.color(0xA9B7C6), // slate
    ]

    static func member(_ colorIndex: Int?) -> Color {
        palette[abs(colorIndex ?? 0) % palette.count]
    }
}
