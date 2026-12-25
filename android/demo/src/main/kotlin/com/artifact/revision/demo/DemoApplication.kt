package com.artifact.revision.demo

import android.app.Application
import com.artifact.revision.Revision

class DemoApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        Revision.configure(this)
    }
}
