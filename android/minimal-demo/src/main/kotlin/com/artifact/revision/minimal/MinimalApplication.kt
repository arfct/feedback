package com.artifact.revision.minimal

import android.app.Application
import com.artifact.revision.Revision

class MinimalApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        // The relay is in the manifest, and its config lists this package under product "demo".
        Revision.configure(this)
    }
}
