package com.artifact.revisionkit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import androidx.compose.ui.geometry.Size as GSize

internal enum class BadgeMode { All, FocusedOnly }

/** Draws drawings in normalized coordinates over a [size] area. */
internal fun DrawScope.drawMarkup(shapes: List<FeedbackMarkup>, imageWidth: Int) {
    val scale = size.width / maxOf(1, imageWidth)
    val weight = FeedbackImageEncoder.weight(imageWidth).toFloat() * scale
    for (shape in shapes) {
        when (shape.tool) {
            FeedbackMarkup.Tool.Pen -> {
                val path = Path()
                shape.points.forEachIndexed { i, p ->
                    val x = (p.x * size.width).toFloat()
                    val y = (p.y * size.height).toFloat()
                    if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
                }
                drawPath(path, FeedbackRed, style = Stroke(weight, cap = StrokeCap.Round, join = StrokeJoin.Round))
            }
            FeedbackMarkup.Tool.Box, FeedbackMarkup.Tool.Redact -> {
                val r = shape.rect
                val topLeft = Offset((r.minX * size.width).toFloat(), (r.minY * size.height).toFloat())
                val s = GSize((r.width * size.width).toFloat(), (r.height * size.height).toFloat())
                if (shape.tool == FeedbackMarkup.Tool.Redact) {
                    drawRect(Color.Black, topLeft, s)
                } else {
                    drawRect(FeedbackRed, topLeft, s, style = Stroke(weight, join = StrokeJoin.Round))
                }
            }
        }
    }
}

/** The screenshot with its drawings and comment markers, at any size. */
@Composable
internal fun AnnotatedScreenshot(
    image: ImageBitmap,
    draft: FeedbackDraft,
    modifier: Modifier = Modifier,
    liveMarkup: FeedbackMarkup? = null,
    liveRegion: Rect? = null,
    badge: Dp = 26.dp,
    showFocus: Boolean = true,
    badges: BadgeMode = BadgeMode.All,
    /** The page to draw; the selected one by default. */
    page: Int = draft.selected,
) {
    val comments = draft.pages.getOrNull(page)?.comments ?: emptyList<FeedbackComment>()
    val markup = draft.pages.getOrNull(page)?.markup ?: emptyList<FeedbackMarkup>()
    val numberOffset = draft.numberOffset(page)
    val focused = if (showFocus && page == draft.selected) draft.focused else null
    val density = LocalDensity.current
    BoxWithConstraints(modifier) {
        val w = constraints.maxWidth.toDouble()
        val h = constraints.maxHeight.toDouble()
        Canvas(Modifier.fillMaxSize()) {
            drawImage(image, dstSize = IntSize(size.width.roundToInt(), size.height.roundToInt()), filterQuality = FilterQuality.High)
            drawMarkup(markup + listOfNotNull(liveMarkup), image.width)
            val corner = CornerRadius(4.dp.toPx())
            comments.forEachIndexed { i, c ->
                val cw = c.w ?: return@forEachIndexed
                val ch = c.h ?: return@forEachIndexed
                val topLeft = Offset((c.x * size.width).toFloat(), (c.y * size.height).toFloat())
                val s = GSize((cw * size.width).toFloat(), (ch * size.height).toFloat())
                drawRoundRect(FeedbackAccent.copy(alpha = 0.12f), topLeft, s, corner)
                // A lime line with an ink edge on both sides, so it reads on any screenshot.
                val line = (if (i == focused) 3.dp else 2.dp).toPx()
                val inset = Offset(line / 2, line / 2)
                val inner = GSize(s.width - line, s.height - line)
                drawRoundRect(FeedbackOnAccent, topLeft + inset, inner, corner, style = Stroke(line + 3.dp.toPx()))
                drawRoundRect(FeedbackAccent, topLeft + inset, inner, corner, style = Stroke(line))
            }
            liveRegion?.let { r ->
                val line = 2.dp.toPx()
                val topLeft = Offset((r.minX * size.width).toFloat(), (r.minY * size.height).toFloat())
                val s = GSize((r.width * size.width).toFloat(), (r.height * size.height).toFloat())
                // Solid ink under the dashed lime line.
                drawRoundRect(FeedbackOnAccent, topLeft, s, corner, style = Stroke(line + 3.dp.toPx()))
                drawRoundRect(FeedbackAccent, topLeft, s, corner, style = Stroke(line, pathEffect = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 4.dp.toPx()))))
            }
        }
        val px = with(density) { badge.toPx().toDouble() }
        comments.forEachIndexed { i, c ->
            if (badges == BadgeMode.All || i == focused) {
                val placed = BubbleLayout.pin(Point(c.x * w, c.y * h), Size(px, px), Rect(0.0, 0.0, w, h))
                CommentBadge(
                    number = numberOffset + i + 1,
                    size = badge,
                    focused = i == focused,
                    corner = placed.corner,
                    modifier = Modifier.offset { IntOffset(placed.frame.x.roundToInt(), placed.frame.y.roundToInt()) },
                )
            }
        }
    }
}
