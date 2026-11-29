package com.artifact.feedback

import android.app.Application
import android.util.Log
import com.artifact.feedbackkit.Feedback
import com.artifact.feedbackkit.FeedbackRelay

class DemoApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        // "feedback" is this repo's own product in the relay's PRODUCTS.
        Feedback.configure(this, product = "feedback", relay = FeedbackRelay.DEFAULT_URL)
        Log.i("FeedbackDemo", "launched relay=${FeedbackRelay.DEFAULT_URL}")
    }
}
