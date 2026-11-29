package com.artifact.feedbackkit

import java.text.NumberFormat
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

/**
 * The sheet's editing state, kept apart from the views so it can be tested:
 * numbered comments placed by tapping (a point) or dragging (a region), the
 * focused comment's bubble, the drawings, and the whole-screen message.
 *
 * Mutable, with [copy] for value semantics: the sheet copies, mutates and
 * publishes the copy, so Compose sees every change.
 */
class FeedbackDraft {
    sealed interface Tool {
        data object Comment : Tool
        data class Draw(val tool: FeedbackMarkup.Tool) : Tool
    }

    var comments: MutableList<FeedbackComment> = mutableListOf()
    var markup: MutableList<FeedbackMarkup> = mutableListOf()
    var tool: Tool = Tool.Comment
    /** The comment whose bubble is expanded into an editor. */
    var focused: Int? = null
        private set
    /** The focused comment was placed just now. */
    var fresh = false
        private set
    /** The optional message about the whole screen, written on the confirmation step. */
    var message = ""
    /** The last thing the sheet should tell the tester, or null. */
    var status: String? = null

    fun copy(): FeedbackDraft = FeedbackDraft().also {
        it.comments = comments.toMutableList()
        it.markup = markup.toMutableList()
        it.tool = tool
        it.focused = focused
        it.fresh = fresh
        it.message = message
        it.status = status
    }

    /** The focused comment's text, for the bubble's editor. */
    var focusedText: String
        get() = focused?.let { comments[it].text } ?: ""
        set(value) {
            focused?.let { comments[it] = comments[it].copy(text = value) }
        }

    // Placing and focusing

    /**
     * A tap on the screenshot: collapses an open bubble, or revises the region
     * under the tap, or places a new numbered point.
     */
    fun tap(x: Double, y: Double) {
        if (focused != null) {
            collapse()
            return
        }
        region(x, y)?.let {
            focus(it)
            return
        }
        add(FeedbackComment(x = clamp(x), y = clamp(y), text = ""))
    }

    /** A drag across the screenshot: a numbered region. */
    fun drag(from: Point, to: Point) {
        if (focused != null && !collapse()) return
        val x = clamp(min(from.x, to.x))
        val y = clamp(min(from.y, to.y))
        val w = clamp(clamp(max(from.x, to.x)) - x)
        val h = clamp(clamp(max(from.y, to.y)) - y)
        if (w <= 0 || h <= 0) return tap(from.x, from.y)
        add(FeedbackComment(x = x, y = y, w = w, h = h, text = ""))
    }

    internal fun add(comment: FeedbackComment) {
        if (comments.size >= FeedbackLimits.MAX_COMMENTS) {
            status = "Use up to ${FeedbackLimits.MAX_COMMENTS} comments."
            return
        }
        comments.add(comment)
        focused = comments.size - 1
        fresh = true
        status = null
    }

    /** Expands a bubble. Saving the open one may drop it when empty and shift the numbers. */
    fun focus(index: Int) {
        if (index !in comments.indices || index == focused) return
        val target = comments[index]
        if (!collapse()) return
        focused = comments.indexOf(target).takeIf { it >= 0 }
        fresh = false
        status = null
    }

    /** Saves the focused comment, or drops it when empty. False when it can't be saved. */
    fun collapse(): Boolean {
        val index = focused ?: return true
        val text = jsTrim(comments[index].text)
        if (text.isEmpty()) {
            comments.removeAt(index)
            focused = null
            fresh = false
            return true
        }
        val others = comments.withIndex().sumOf { (i, c) -> if (i == index) 0 else c.text.length }
        if (others + text.length > FeedbackLimits.MAX_COMMENT_CHARACTERS) {
            val limit = NumberFormat.getIntegerInstance().format(FeedbackLimits.MAX_COMMENT_CHARACTERS)
            status = "Comments can total $limit characters. Shorten this comment before saving it."
            return false
        }
        comments[index] = comments[index].copy(text = text)
        focused = null
        fresh = false
        return true
    }

    /** Deletes the focused comment; the rest renumber. */
    fun deleteFocused() {
        val index = focused ?: return
        comments.removeAt(index)
        focused = null
        fresh = false
        status = "Comment ${index + 1} removed."
    }

    /** The smallest region containing a point. */
    fun region(x: Double, y: Double): Int? =
        comments.withIndex()
            .filter { it.value.contains(x, y) }
            .minByOrNull { it.value.w!! * it.value.h!! }
            ?.index

    // Drawing

    fun select(tool: Tool) {
        if (tool != Tool.Comment && !collapse()) return
        this.tool = tool
    }

    fun addMarkup(shape: FeedbackMarkup) {
        if (!shape.isVisible) return
        markup.add(shape)
    }

    val canUndo: Boolean get() = markup.isNotEmpty()

    fun undo() {
        markup.removeLastOrNull()
    }

    // Sending

    /** Ready for the confirmation step: the open bubble saved. */
    fun prepareToSend(): Boolean = collapse()

    /** What goes to the relay. Pin mode, or any comment, sends `review=1` with the comments. */
    fun report(image: FeedbackImage?, pinMode: Boolean, meta: FeedbackMeta): FeedbackReport =
        FeedbackReport(message = message, comments = comments.toList(), review = pinMode || comments.isNotEmpty(), image = image, meta = meta)

    val hasContent: Boolean
        get() = jsTrim(message).isNotEmpty() || comments.any { jsTrim(it.text).isNotEmpty() }

    /** Into 0...1, rounded to 1/10000 so the JSON carries no float noise. */
    internal fun clamp(v: Double): Double = (min(1.0, max(0.0, v)) * 10_000).roundToLong() / 10_000.0
}
