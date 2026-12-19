package app.frange.ui

import android.provider.Settings
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.animateFloat
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.Image
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.frange.mobile.R
import kotlin.math.sin

object Theme {
    var light by androidx.compose.runtime.mutableStateOf(false)
    val canvas get() = if (light) Color(0xFFFAF8F2) else Color(0xFF121110)
    val bg get() = if (light) Color(0xFFF3F0E9) else Color(0xFF1A1918)
    val sidebar get() = if (light) Color(0xFFF6F3EC) else Color(0xFF161514)
    val raised get() = if (light) Color.White else Color(0xFF232220)
    val border get() = if (light) Color(0xFFE4E0D6) else Color(0xFF302E2B)
    val borderStrong get() = if (light) Color(0xFFC9C5BA) else Color(0xFF413F3A)
    val text get() = if (light) Color(0xFF35332F) else Color(0xFFD6D3C8)
    val textBright get() = if (light) Color(0xFF191815) else Color(0xFFEFEBDF)
    val textDim get() = if (light) Color(0xFF615F57) else Color(0xFF9A978D)
    val textFaint get() = if (light) Color(0xFF6C685F) else Color(0xFF8A8780)
    val accent get() = if (light) Color(0xFF205C98) else Color(0xFF8DB8E8)
    val accentHover get() = if (light) Color(0xFF164D82) else Color(0xFFA5C8EE)
    val accentPressed get() = if (light) Color(0xFF103D66) else Color(0xFF6F9BC9)
    val error get() = if (light) Color(0xFFA13728) else Color(0xFFE07B6A)

    val synKeyword = Color(0xFF8DB8E8)
    val synString = Color(0xFFB5C99A)
    val synNumber = Color(0xFFD9A86C)
    val synComment = Color(0xFF6E6C65)
    val synType = Color(0xFFC3A6D8)
    val synAttribute = Color(0xFF94BFB8)
    val synFunction = Color(0xFFE0C98A)
    val synPunctuation = Color(0xFF9A978D)

    // Experimental shell: a slightly raised surface and a quiet glass capsule.
    val expCanvas = Color(0xFF1A1918)
    val expCard = Color(0xFF232220)
    val expCardBorder = Color(0x14EFEBDF)
    val expRow = Color(0xFF282724)
    val expGlassTop = Color(0xF2262522)
    val expGlassBottom = Color(0xF21F1E1C)
    val expGlassBorder = Color(0x18EFEBDF)
    val expPill = Color(0x17EFEBDF)

    val mono = FontFamily.Monospace
    val monoLabel get() = TextStyle(fontFamily = mono, fontSize = 12.sp, color = textDim)
    val body get() = TextStyle(fontSize = 17.sp, color = text)
}

@Composable
fun Hairline(modifier: Modifier = Modifier) {
    val thickness = with(LocalDensity.current) { (1f / density).dp }
    Box(modifier.fillMaxWidth().height(thickness).background(Theme.border))
}

/** Plain-text action styled like Swift's InterfrangeAction button style. */
@Composable
fun InterfrangeAction(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    tint: Color = Theme.accent,
    enabled: Boolean = true,
    label: @Composable () -> Unit,
) {
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val color = when {
        !enabled -> Theme.textFaint
        pressed -> Theme.accentPressed
        else -> tint
    }
    Box(
        modifier
            .clip(RoundedCornerShape(2.dp))
            .clickable(interactionSource = interaction, indication = null, enabled = enabled, onClick = onClick)
            .padding(horizontal = 4.dp, vertical = 2.dp)
    ) {
        androidx.compose.runtime.CompositionLocalProvider(
            androidx.compose.material3.LocalTextStyle provides TextStyle(color = color)
        ) {
            label()
        }
    }
}

/** Tinted vector action for app chrome: a 22dp icon on a 48dp target, no background. */
@Composable
fun InterfrangeIconAction(
    icon: Int,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    tint: Color = Theme.textDim,
    enabled: Boolean = true,
) {
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val color = when {
        !enabled -> Theme.textFaint
        pressed -> Theme.accentPressed
        else -> tint
    }
    Box(
        modifier
            .size(48.dp)
            .minimumInteractiveComponentSize()
            .clip(RoundedCornerShape(4.dp))
            .clickable(interactionSource = interaction, indication = null, enabled = enabled, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Icon(painterResource(icon), contentDescription = null, tint = color, modifier = Modifier.size(22.dp))
    }
}

@Composable
fun Emblem(modifier: Modifier = Modifier) {
    Image(
        painterResource(R.drawable.emblem),
        contentDescription = null,
        modifier = modifier.width(18.dp).height(17.4.dp),
    )
}

@Composable
private fun animationsDisabled(): Boolean {
    val context = LocalContext.current
    return remember {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }
}

/** The 3x3 block spinner from FrangeStyle.swift. */
@Composable
fun Blocks(modifier: Modifier = Modifier) {
    val reduceMotion = animationsDisabled()
    if (reduceMotion) {
        BlockGrid(modifier) { _, _ -> 1f }
    } else {
        val transition = rememberInfiniteTransition(label = "blocks")
        val time by transition.animateFloat(
            initialValue = 0f,
            targetValue = 14f,
            animationSpec = infiniteRepeatable(tween(14000), RepeatMode.Restart),
            label = "blocks-time",
        )
        BlockGrid(modifier) { row, column ->
            val offset = (row + column) * 0.13f
            var phase = (time - offset) % 1.4f
            if (phase < 0) phase += 1.4f
            if (phase >= 0f && phase < 0.76f) {
                1f - 0.7f * sin(Math.PI * phase / 0.76f).toFloat()
            } else 1f
        }
    }
}

@Composable
private fun BlockGrid(modifier: Modifier, scaleAt: (row: Int, column: Int) -> Float) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        for (row in 0 until 3) {
            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                for (column in 0 until 3) {
                    Box(
                        Modifier
                            .size(4.dp)
                            .scale(scaleAt(row, column))
                            .clip(RoundedCornerShape(1.dp))
                            .background(Theme.accent)
                    )
                }
            }
        }
    }
}

@Composable
fun LoadingLabel(text: String, modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Blocks()
        Text(text, style = Theme.monoLabel)
    }
}
