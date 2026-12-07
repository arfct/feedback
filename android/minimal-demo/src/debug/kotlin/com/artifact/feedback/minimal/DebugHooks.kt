@file:OptIn(FeedbackDebugApi::class)

package com.artifact.feedback.minimal

import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.artifact.feedbackkit.Feedback
import com.artifact.feedbackkit.FeedbackDebugApi
import com.artifact.feedbackkit.FeedbackDebugScript
import com.artifact.feedbackkit.FeedbackReceipt
import org.json.JSONObject

/**
 * Launch-time hooks, debug builds only (`adb shell am start ... --es <name> <value>`).
 *
 * - feedback_relay: the relay's base URL instead of http://127.0.0.1:8787.
 * - feedback_open=1: opens the sheet once the screen is up.
 * - feedback_sent=inbox: opens the sheet on the sent step with the receipt in
 *   fixtures/inbox-receipt.json. Nothing is sent.
 */
object DebugHooks {
    private const val TAG = "FeedbackMinimal"

    fun run(context: Context, intent: Intent) {
        intent.getStringExtra("feedback_relay")?.let { relay ->
            Feedback.configure(context.applicationContext, product = "demo", relay = relay)
            Log.i(TAG, "relay=$relay")
        }
        val sent = intent.getStringExtra("feedback_sent")
        val open = intent.getStringExtra("feedback_open") in setOf("1", "true", "yes")
        if (sent != "inbox" && !open) return
        if (sent == "inbox") {
            val text = context.assets.open("inbox-receipt.json").bufferedReader().use { it.readText() }
            val receipt = FeedbackReceipt.decode(JSONObject(text).getJSONObject("body").toString())
            Log.i(TAG, "sent hook receipt=$receipt")
            Feedback.nextDebugScript = FeedbackDebugScript(receipt = receipt)
        }
        // Let the screen settle so the capture shows it.
        Handler(Looper.getMainLooper()).postDelayed({ Feedback.present() }, 1500)
    }
}
