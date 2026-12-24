package com.artifact.revisionkit

import android.graphics.Bitmap
import android.view.Window
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember

/**
 * What the annotator sends: [report] carries the message, the encoded
 * screenshots in order and the comments, each naming its screenshot's index.
 * [markedUp] says, per screenshot, whether pen, box or redaction was burned in.
 */
class FeedbackAnnotatorReport(val report: FeedbackReport, val markedUp: List<Boolean>)

/**
 * The kit's sheet (edit, confirm, sent) on bitmaps the app supplies, for an
 * app that captures screens itself. Up to five; more are dropped. The app
 * sends: [send] returns the receipt the sent step shows, or throws a
 * [FeedbackError] the confirm step shows. [relay] and [tokens] serve the
 * sheet's device-flow sign-in.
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
) {
    val model = remember(bitmaps) {
        val tray = FeedbackTray()
        bitmaps.forEach { tray.add(FeedbackShakeScreenshot(it, capturedAt, null)) }
        FeedbackSheetModel(tray = tray, select = 0, relay = relay, tokens = tokens, route = null, openUrl = openUrl, sender = send).also {
            it.window = window
            it.onClose = onClose
        }
    }
    FeedbackSheet(model)
}
