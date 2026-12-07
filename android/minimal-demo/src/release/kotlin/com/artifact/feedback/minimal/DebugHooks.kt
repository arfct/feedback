package com.artifact.feedback.minimal

import android.content.Context
import android.content.Intent

/** Release builds have no launch hooks. */
object DebugHooks {
    fun run(context: Context, intent: Intent) = Unit
}
