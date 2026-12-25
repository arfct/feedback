package com.artifact.revision.demo

import android.app.Application
import android.util.Log
import com.artifact.revision.Revision
import com.artifact.revision.RevisionRelay

class DemoApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        // "feedback" is this repo's own product in the relay's PRODUCTS.
        Revision.configure(this, product = "feedback", relay = RevisionRelay.DEFAULT_URL)
        Log.i("RevisionDemo", "launched relay=${RevisionRelay.DEFAULT_URL}")
    }
}
