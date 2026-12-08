package com.artifact.feedbackkit

import java.text.NumberFormat
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

/**
 * The sheet's editing state, kept apart from the views so it can be tested:
 * one page per screenshot of the report, each with numbered comments placed
 * by tapping (a point) or dragging (a region) and its drawings; the selected
 * page, the focused comment's bubble, and the report's one message.
 *
 * [comments] and [markup] are the selected page's. Comments are numbered
 * across the report, page by page, and the limits count every page.
 *
 * Mutable, with [copy] for value semantics: the sheet copies, mutates and
 * publishes the copy, so Compose sees every change.
 */
class FeedbackDraft {
    sealed interface Tool {
        data object Comment : Tool
        data class Draw(val tool: FeedbackMarkup.Tool) : Tool
    }

    /** One screenshot's comments and drawings. */
    class Page(
        var comments: MutableList<FeedbackComment> = mutableListOf(),
        var markup: MutableList<FeedbackMarkup> = mutableListOf(),
    ) {
        fun copy() = Page(comments.toMutableList(), markup.toMutableList())
    }

    /** One per screenshot, in the tray's order; never empty. */
    var pages: MutableList<Page> = mutableListOf(Page())
        private set
    /** The page the canvas shows and the tools work on. */
    var selected = 0
        private set

    /** The selected page's comments. */
    var comments: MutableList<FeedbackComment>
        get() = pages[selected].comments
        set(value) { pages[selected].comments = value }

    /** The selected page's drawings. */
    var markup: MutableList<FeedbackMarkup>
        get() = pages[selected].markup
        set(value) { pages[selected].markup = value }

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
        it.pages = pages.mapTo(mutableListOf()) { page -> page.copy() }
        it.selected = selected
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
        if (commentCount >= FeedbackLimits.MAX_COMMENTS) {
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
        val elsewhere = pages.withIndex().sumOf { (p, page) -> if (p == selected) 0 else page.comments.sumOf { it.text.length } }
        val others = elsewhere + comments.withIndex().sumOf { (i, c) -> if (i == index) 0 else c.text.length }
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
        status = "Comment ${numberOffset + index + 1} removed."
    }

    /** The smallest region containing a point. */
    fun region(x: Double, y: Double): Int? =
        comments.withIndex()
            .filter { it.value.contains(x, y) }
            .minByOrNull { it.value.w!! * it.value.h!! }
            ?.index

    // Pages

    /** Comments on every page. */
    val commentCount: Int get() = pages.sumOf { it.comments.size }

    /** The number of the selected page's first comment, less one: comments are numbered across the report. */
    val numberOffset: Int get() = numberOffset(selected)

    /** The comments on the pages before [page]. */
    fun numberOffset(page: Int): Int = pages.take(page.coerceIn(0, pages.size)).sumOf { it.comments.size }

    /** Shows another page. False when the open bubble can't be saved. */
    fun selectPage(page: Int): Boolean {
        if (page !in pages.indices) return false
        if (page == selected) return true
        if (!collapse()) return false
        selected = page
        status = null
        return true
    }

    /** Adds pages until there is one per screenshot, as the tray grows between sheets. */
    fun syncPages(count: Int) {
        while (pages.size < count) pages.add(Page())
    }

    /** Removes a screenshot's page with its comments and drawings; the rest renumber. The last page stays. */
    fun removePage(page: Int) {
        if (pages.size <= 1 || page !in pages.indices) return
        if (page == selected) {
            focused = null
            fresh = false
        }
        pages.removeAt(page)
        if (selected > page || selected >= pages.size) selected = max(0, selected - 1)
        status = null
    }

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

    /** Drawings on any page. */
    val hasMarkup: Boolean get() = pages.any { it.markup.isNotEmpty() }

    fun undo() {
        markup.removeLastOrNull()
    }

    // Sending

    /** Ready for the confirmation step: the open bubble saved. */
    fun prepareToSend(): Boolean = collapse()

    /** What goes to the relay for the selected page alone. Pin mode, or any comment, sends `review=1` with the comments. */
    fun report(image: FeedbackImage?, pinMode: Boolean, meta: FeedbackMeta): FeedbackReport =
        FeedbackReport(message = message, comments = comments.toList(), review = pinMode || comments.isNotEmpty(), image = image, meta = meta)

    /**
     * The pages a report sends, in order. A relay that names no `maxScreenshots`
     * keeps only the first image, so it gets the selected page alone.
     */
    fun pagesToSend(maxScreenshots: Int?): List<Int> {
        if (maxScreenshots == null || maxScreenshots <= 1) return listOf(selected)
        return pages.indices.take(min(maxScreenshots, FeedbackLimits.MAX_SCREENSHOTS))
    }

    /**
     * What goes to the relay: the pages [pagesToSend] names, with [images] and [shots]
     * in that order. Each comment carries its image's index when the relay reads it.
     */
    fun report(images: List<FeedbackImage>, shots: List<FeedbackShot>, pinMode: Boolean, meta: FeedbackMeta, maxScreenshots: Int?): FeedbackReport {
        val indexed = maxScreenshots != null
        val comments = pagesToSend(maxScreenshots).withIndex().flatMap { (index, page) ->
            pages[page].comments.map { it.copy(image = if (indexed) index else null) }
        }
        return FeedbackReport(
            message = message, comments = comments, review = pinMode || comments.isNotEmpty(),
            images = images, meta = meta, shots = if (indexed) shots else emptyList(),
        )
    }

    val hasContent: Boolean
        get() = jsTrim(message).isNotEmpty() || pages.any { page -> page.comments.any { jsTrim(it.text).isNotEmpty() } }

    /** Into 0...1, rounded to 1/10000 so the JSON carries no float noise. */
    internal fun clamp(v: Double): Double = (min(1.0, max(0.0, v)) * 10_000).roundToLong() / 10_000.0
}
