package com.artifact.feedbackkit

import androidx.compose.runtime.mutableStateListOf

/**
 * The screenshots collected for the next report: each shake (or "Add this screen")
 * appends one, up to [FeedbackLimits.MAX_SCREENSHOTS]. Memory only; cleared when
 * the report is sent or discarded. The sheet's draft rides along when the tester
 * closes the sheet with "Add another", with one page per screenshot.
 */
internal class FeedbackTray {
    val items = mutableStateListOf<FeedbackShakeScreenshot>()
    /** The sheet's draft, kept between sheets; null when there is none. */
    var draft: FeedbackDraft? = null

    val isFull: Boolean get() = items.size >= FeedbackLimits.MAX_SCREENSHOTS
    val count: Int get() = items.size

    /** Appends a capture; false when the tray is full. */
    fun add(shot: FeedbackShakeScreenshot): Boolean {
        if (isFull) return false
        items.add(shot)
        return true
    }

    /** Drops one screenshot and its page of the kept draft. */
    fun remove(index: Int) {
        if (index !in items.indices) return
        items.removeAt(index)
        draft?.let { if (it.pages.size > 1) it.removePage(index) }
        if (items.isEmpty()) draft = null
    }

    fun clear() {
        items.clear()
        draft = null
    }
}
