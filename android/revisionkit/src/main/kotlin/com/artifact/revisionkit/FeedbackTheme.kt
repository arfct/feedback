package com.artifact.revisionkit

import androidx.compose.ui.graphics.Color

/**
 * The sheet's two theme colours. [accent] fills comment markers, the Send and Done buttons,
 * the selected tool and the floating button; [onAccent] is their text, glyph and edge.
 *
 * ```kotlin
 * Feedback.theme = FeedbackTheme(accent = Color(0xFF4F46E5), onAccent = Color.White)
 * ```
 *
 * The accent is only ever a fill with an on-accent edge, so a light accent such as the default
 * lime, with a contrast near 1.2 to 1 on white, still reads on a white sheet or screenshot.
 * Pick an [onAccent] with a contrast of at least 4.5 to 1 against [accent].
 * The pen and the box stay red: they are saved into the filed screenshot.
 */
data class FeedbackTheme(
    /** Defaults to Revision lime `#c6ff00`. */
    val accent: Color = Color(0xFFC6FF00),
    /** Defaults to Revision ink `#0b0d12`. */
    val onAccent: Color = Color(0xFF0B0D12),
)
