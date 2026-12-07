package com.artifact.feedback.minimal

import android.app.Application
import com.artifact.feedbackkit.Feedback

/** The relay a local `wrangler dev` serves; on an emulator, `adb reverse tcp:8787 tcp:8787`. */
const val LOCAL_RELAY = "http://127.0.0.1:8787"

class MinimalApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        // Product "demo" has destination "inbox" in the local relay's config.
        Feedback.configure(this, product = "demo", relay = LOCAL_RELAY)
    }
}
