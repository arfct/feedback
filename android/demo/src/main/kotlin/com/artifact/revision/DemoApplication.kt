package com.artifact.revision

import android.app.Application
import android.util.Log
import com.artifact.revisionkit.Feedback
import com.artifact.revisionkit.FeedbackRelay

class DemoApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        // "feedback" is this repo's own product in the relay's PRODUCTS.
        Feedback.configure(this, product = "feedback", relay = FeedbackRelay.DEFAULT_URL)
        Log.i("RevisionDemo", "launched relay=${FeedbackRelay.DEFAULT_URL}")
    }
}
