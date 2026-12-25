package com.artifact.revisionkit

import android.graphics.Bitmap
import android.view.Window
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import com.artifact.revisionkit.v2.ReportDestination
import com.artifact.revisionkit.v2.ReportedApp

/**
 * What the annotator sends: [report] carries the message, the encoded
 * screenshots in order and the comments, each naming its screenshot's index.
 * [markedUp] says, per screenshot, whether pen, box or redaction was burned in.
 */
class FeedbackAnnotatorReport(
    val report: FeedbackReport,
    val markedUp: List<Boolean>,
    /** The app chosen on the send step; null for None, or without [FeedbackReportOptions]. */
    val app: ReportedApp? = null,
    /** The chosen relay destination; null without [FeedbackReportOptions]. A local one never reaches the app's `send`. */
    val destination: ReportDestination.Relay? = null,
)

/**
 * The kit's sheet (edit, confirm, sent) on bitmaps the app supplies, for an
 * app that captures screens itself. Up to five; more are dropped. The app
 * sends: [send] returns the receipt the sent step shows, or throws a
 * [FeedbackError] the confirm step shows. [relay] and [tokens] serve the
 * sheet's device-flow sign-in. [options] adds the App and Destination rows to
 * the confirm step; without it the sheet has neither.
 */
@OptIn(FeedbackDebugApi::class)
@Composable
fun FeedbackAnnotator(
    bitmaps: List<Bitmap>,
    relay: FeedbackRelay,
    tokens: FeedbackTokenStore,
    send: suspend (FeedbackAnnotatorReport) -> FeedbackReceipt,
    onClose: () -> Unit,
    openUrl: (String) -> Unit = {},
    window: Window? = null,
    capturedAt: Long = System.currentTimeMillis(),
    options: FeedbackReportOptions? = null,
) {
    val model = remember(bitmaps) {
        val tray = FeedbackTray()
        bitmaps.forEach { tray.add(FeedbackShakeScreenshot(it, capturedAt, null)) }
        FeedbackSheetModel(tray = tray, select = 0, relay = relay, tokens = tokens, route = null, openUrl = openUrl, sender = send, options = options).also {
            it.window = window
            it.onClose = onClose
        }
    }
    FeedbackSheet(model)
}
