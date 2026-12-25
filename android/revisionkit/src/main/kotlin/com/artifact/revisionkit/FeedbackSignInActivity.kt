package com.artifact.revisionkit

import android.app.Activity
import android.app.ActivityManager
import android.os.Bundle
import kotlinx.coroutines.CompletableDeferred

/** Receives `revision.<package>://signin?code=` from the browser and returns to the sheet. */
class FeedbackSignInActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val code = intent?.data?.takeIf { it.isHierarchical }?.getQueryParameter("code")
        if (code != null) waiting?.complete(code)
        returnToSheet()
        finish()
    }

    /**
     * Brings the sheet's own task forward, above the browser tab. The launch intent would
     * open a second activity over the sheet in an app opened from a link or a notification,
     * so it's only for when the sheet's activity is gone.
     */
    @Suppress("DEPRECATION") // taskId replaces id from API 29.
    private fun returnToSheet() {
        val task = Feedback.presenter.hostTaskId?.let { id ->
            getSystemService(ActivityManager::class.java).appTasks.firstOrNull { it.taskInfo?.id == id }
        }
        if (task != null) task.moveToFront() else packageManager.getLaunchIntentForPackage(packageName)?.let { startActivity(it) }
    }

    internal companion object {
        /** The sign-in under way. The code is useless without its verifier, so any other is ignored by the relay. */
        var waiting: CompletableDeferred<String>? = null
    }
}
