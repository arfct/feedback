@file:OptIn(RevisionDebugApi::class)

package com.artifact.revision.minimal

import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.artifact.revision.Revision
import com.artifact.revision.RevisionDebugApi
import com.artifact.revision.RevisionDebugScript
import com.artifact.revision.RevisionReceipt
import org.json.JSONObject

/**
 * Launch-time hooks, debug builds only (`adb shell am start ... --es <name> <value>`).
 *
 * - revision_relay: the relay's base URL instead of http://127.0.0.1:8787.
 * - revision_open=1: opens the sheet once the screen is up.
 * - revision_sent=inbox: opens the sheet on the sent step with the receipt in
 *   fixtures/inbox-receipt.json. Nothing is sent.
 */
object DebugHooks {
    private const val TAG = "RevisionMinimal"

    fun run(context: Context, intent: Intent) {
        intent.getStringExtra("revision_relay")?.let { relay ->
            Revision.configure(context.applicationContext, relay = relay)
            Log.i(TAG, "relay=$relay")
        }
        val sent = intent.getStringExtra("revision_sent")
        val open = intent.getStringExtra("revision_open") in setOf("1", "true", "yes")
        if (sent != "inbox" && !open) return
        if (sent == "inbox") {
            val text = context.assets.open("inbox-receipt.json").bufferedReader().use { it.readText() }
            val receipt = RevisionReceipt.decode(JSONObject(text).getJSONObject("body").toString())
            Log.i(TAG, "sent hook receipt=$receipt")
            Revision.nextDebugScript = RevisionDebugScript(receipt = receipt)
        }
        // Let the screen settle so the capture shows it.
        Handler(Looper.getMainLooper()).postDelayed({ Revision.present() }, 1500)
    }
}
