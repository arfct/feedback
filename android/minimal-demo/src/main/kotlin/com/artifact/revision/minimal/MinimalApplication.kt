package com.artifact.revision.minimal

import android.app.Application
import com.artifact.revisionkit.Feedback

/** The relay a local `wrangler dev` serves; on an emulator, `adb reverse tcp:8787 tcp:8787`. */
const val LOCAL_RELAY = "http://127.0.0.1:8787"

class MinimalApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        // The local relay's config lists this package under product "demo".
        Feedback.configure(this, relay = LOCAL_RELAY)
    }
}
