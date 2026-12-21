package com.artifact.revisionkit

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.max

/** The pen, the box and the controls, the same red in light and dark mode. */
internal val FeedbackRed = Color(0xFFFF3B30)

/** [Feedback.theme]'s accent: the fill of markers and filled buttons. */
internal val FeedbackAccent: Color get() = Feedback.theme.accent

/** [Feedback.theme]'s on-accent colour: the text, glyph and edge on an accent fill. */
internal val FeedbackOnAccent: Color get() = Feedback.theme.onAccent

internal object SheetColors {
    @Composable fun background() = if (isSystemInDarkTheme()) Color.Black else Color(0xFFF2F2F7)
    @Composable fun card() = if (isSystemInDarkTheme()) Color(0xFF1C1C1E) else Color.White
}

@Composable
internal fun FeedbackMaterialTheme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    val base = if (dark) darkColorScheme() else lightColorScheme()
    // Unfilled controls (text buttons, spinners, the cursor) take the label colour:
    // the accent is only ever a fill, drawn by AccentButton and the markers.
    val label = if (dark) Color.White else Color.Black
    val scheme = base.copy(
        primary = label,
        onPrimary = if (dark) Color.Black else Color.White,
        secondary = label,
        tertiary = label,
        error = FeedbackRed,
        primaryContainer = FeedbackAccent,
        onPrimaryContainer = FeedbackOnAccent,
        surface = if (dark) Color(0xFF1C1C1E) else Color.White,
    )
    MaterialTheme(colorScheme = scheme, content = content)
}

/** A filled button in the theme's accent, with its on-accent text and edge. */
@Composable
internal fun AccentButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    content: @Composable RowScope.() -> Unit,
) = Button(
    onClick = onClick,
    modifier = modifier,
    enabled = enabled,
    colors = ButtonDefaults.buttonColors(containerColor = FeedbackAccent, contentColor = FeedbackOnAccent),
    border = if (enabled) BorderStroke(1.5.dp, FeedbackOnAccent) else null,
    content = content,
)

/** The open comment's outline: an accent line over a wider on-accent one, drawn over the content's edge. */
internal fun Modifier.noteOutline(radius: Dp): Modifier = drawWithContent {
    drawContent()
    val inset = 2.dp.toPx()
    val topLeft = Offset(inset, inset)
    val inner = Size(size.width - inset * 2, size.height - inset * 2)
    val corner = CornerRadius(radius.toPx() - inset)
    drawRoundRect(FeedbackOnAccent, topLeft, inner, corner, style = Stroke(4.dp.toPx()))
    drawRoundRect(FeedbackAccent, topLeft, inner, corner, style = Stroke(2.dp.toPx()))
}

/** A comment's number: a circle, or a pin with one square corner on its point. */
@Composable
internal fun CommentBadge(
    number: Int,
    size: Dp = 26.dp,
    modifier: Modifier = Modifier,
    focused: Boolean = false,
    corner: BubbleLayout.Corner? = null,
) {
    val r = size / 2
    val point = 2.dp
    val shape = RoundedCornerShape(
        topStart = if (corner == BubbleLayout.Corner.TopLeft) point else r,
        topEnd = if (corner == BubbleLayout.Corner.TopRight) point else r,
        bottomEnd = if (corner == BubbleLayout.Corner.BottomRight) point else r,
        bottomStart = if (corner == BubbleLayout.Corner.BottomLeft) point else r,
    )
    // Grows from its point, so the point stays put.
    val origin = when (corner) {
        BubbleLayout.Corner.BottomLeft -> TransformOrigin(0f, 1f)
        BubbleLayout.Corner.BottomRight -> TransformOrigin(1f, 1f)
        BubbleLayout.Corner.TopLeft -> TransformOrigin(0f, 0f)
        BubbleLayout.Corner.TopRight -> TransformOrigin(1f, 0f)
        null -> TransformOrigin.Center
    }
    val scale = if (focused) 1.15f else 1f
    val fontSize = with(LocalDensity.current) { (size * 0.5f).toSp() }
    Box(
        modifier
            .size(size)
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
                transformOrigin = origin
                shadowElevation = 3.dp.toPx()
                this.shape = shape
            }
            .background(FeedbackAccent, shape)
            .border(max(1.5.dp, size / 12), FeedbackOnAccent, shape),
        contentAlignment = Alignment.Center,
    ) {
        Text("$number", color = FeedbackOnAccent, fontSize = fontSize, fontWeight = FontWeight.Bold, maxLines = 1)
    }
}

/** Icons the core Material set doesn't have, from Material Symbols paths. */
internal object FeedbackIcons {
    private fun icon(name: String, vararg paths: String): ImageVector =
        ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply {
            for (d in paths) addPath(pathData = addPathNodes(d), fill = SolidColor(Color.Black))
        }.build()

    val Comment = icon("Comment", "M20,2H4c-1.1,0 -2,0.9 -2,2v18l4,-4h14c1.1,0 2,-0.9 2,-2V4c0,-1.1 -0.9,-2 -2,-2zM20,16H6l-2,2V4h16v12z")
    val Pen = icon(
        "Pen",
        "M4.59,6.89c0.7,-0.71 1.4,-1.35 1.71,-1.22 0.5,0.2 0,1.03 -0.3,1.52 -0.25,0.42 -2.86,3.89 -2.86,6.31 0,1.28 0.48,2.34 1.34,2.98 0.75,0.56 1.74,0.73 2.64,0.46 1.07,-0.31 1.95,-1.4 3.06,-2.77 1.21,-1.49 2.83,-3.44 4.08,-3.44 1.63,0 1.65,1.01 1.76,1.79 -3.78,0.64 -5.38,3.67 -5.38,5.37 0,1.7 1.44,3.09 3.21,3.09 1.63,0 4.29,-1.33 4.69,-6.1H21v-2.5h-2.47c-0.15,-1.65 -1.09,-4.2 -4.03,-4.2 -2.25,0 -4.18,1.91 -4.94,2.84 -0.58,0.73 -2.06,2.48 -2.29,2.72 -0.25,0.3 -0.68,0.84 -1.11,0.84 -0.45,0 -0.72,-0.83 -0.36,-1.92 0.35,-1.09 1.4,-2.86 1.85,-3.52 0.78,-1.14 1.3,-1.92 1.3,-3.28C8.95,3.69 7.31,3 6.44,3 5.12,3 3.97,4 3.72,4.25c-0.36,0.36 -0.66,0.66 -0.88,0.93l1.75,1.71zM13.88,18.55c-0.31,0 -0.74,-0.26 -0.74,-0.72 0,-0.6 0.73,-2.2 2.87,-2.76 -0.3,2.69 -1.43,3.48 -2.13,3.48z",
    )
    val Box = icon("Box", "M18,4H6C4.9,4 4,4.9 4,6v12c0,1.1 0.9,2 2,2h12c1.1,0 2,-0.9 2,-2V6c0,-1.1 -0.9,-2 -2,-2zM18,18H6V6h12v12z")
    val Redact = icon("Redact", "M6,4h12c1.1,0 2,0.9 2,2v12c0,1.1 -0.9,2 -2,2H6c-1.1,0 -2,-0.9 -2,-2V6c0,-1.1 0.9,-2 2,-2z")
    val Undo = icon("Undo", "M12.5,8c-2.65,0 -5.05,0.99 -6.9,2.6L2,7v9h9l-3.62,-3.62c1.39,-1.16 3.16,-1.88 5.12,-1.88 3.54,0 6.55,2.31 7.6,5.5l2.37,-0.78C21.08,11.03 17.15,8 12.5,8z")
    val OpenInNew = icon("OpenInNew", "M19,19H5V5h7V3H5c-1.11,0 -2,0.9 -2,2v14c0,1.1 0.89,2 2,2h14c1.1,0 2,-0.9 2,-2v-7h-2v7zM14,3v2h3.59l-9.83,9.83 1.41,1.41L19,6.41V10h2V3h-7z")
    val ChatBubble = icon("ChatBubble", "M20,2H4c-1.1,0 -2,0.9 -2,2v18l4,-4h14c1.1,0 2,-0.9 2,-2V4c0,-1.1 -0.9,-2 -2,-2z")
    val Camera = icon(
        "Camera",
        "M12,12m-3.2,0a3.2,3.2 0,1 1,6.4 0a3.2,3.2 0,1 1,-6.4 0",
        "M9,2L7.17,4H4c-1.1,0 -2,0.9 -2,2v12c0,1.1 0.9,2 2,2h16c1.1,0 2,-0.9 2,-2V6c0,-1.1 -0.9,-2 -2,-2h-3.17L15,2H9zM12,17c-2.76,0 -5,-2.24 -5,-5s2.24,-5 5,-5 5,2.24 5,5 -2.24,5 -5,5z",
    )
    val Feedback = icon("Feedback", "M20,2H4c-1.1,0 -1.99,0.9 -1.99,2L2,22l4,-4h14c1.1,0 2,-0.9 2,-2V4c0,-1.1 -0.9,-2 -2,-2zM13,14h-2v-2h2v2zM13,10h-2V6h2v4z")
}
