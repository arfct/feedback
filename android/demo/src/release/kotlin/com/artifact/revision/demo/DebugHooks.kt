package com.artifact.revision.demo

import android.app.Activity
import android.content.Intent

/** Release builds have no launch hooks. */
object DebugHooks {
    fun run(activity: Activity, intent: Intent, selectTab: (DemoTab) -> Unit) = Unit
}
