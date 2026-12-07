package app.frange.ui

import androidx.compose.ui.graphics.Color
import kotlin.math.abs

/** Stable per-member colors, muted enough to sit inside Interfrange's dark warm theme. */
object RoomColors {
    val palette = listOf(
        Color(0xFF8DB8E8), // blue — the app accent
        Color(0xFFB5C99A), // green
        Color(0xFFD9A86C), // ochre
        Color(0xFFC3A6D8), // violet
        Color(0xFF94BFB8), // teal
        Color(0xFFE0C98A), // yellow
        Color(0xFFD98CA6), // rose
        Color(0xFFA9B7C6), // slate
    )

    fun member(colorIndex: Int?): Color = palette[abs(colorIndex ?: 0) % palette.size]
}
