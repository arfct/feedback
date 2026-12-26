package com.artifact.revision

import android.graphics.Bitmap
import android.view.Window
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import com.artifact.revision.v2.ReportDestination
import com.artifact.revision.v2.ReportedApp

/**
 * What the annotator sends: [report] carries the message, the encoded
 * screenshots in order and the comments, each naming its screenshot's index.
 * [markedUp] says, per screenshot, whether pen, box or redaction was burned in.
 */
class RevisionAnnotatorReport(
    val report: RevisionReport,
    val markedUp: List<Boolean>,
    /** The app chosen on the send step; null for None, or without [RevisionReportOptions]. */
    val app: ReportedApp? = null,
    /** The chosen relay destination; null without [RevisionReportOptions]. A local one never reaches the app's `send`. */
    val destination: ReportDestination.Relay? = null,
)

/**
 * The kit's sheet (edit, confirm, sent) on bitmaps the app supplies, for an
 * app that captures screens itself. Up to five; more are dropped. The app
 * sends: [send] returns the receipt the sent step shows, or throws a
 * [RevisionError] the confirm step shows. [relay] and [tokens] serve the
 * sheet's device-flow sign-in. [options] adds the App and Destination rows to
 * the confirm step; without it the sheet has neither.
 */
@OptIn(RevisionDebugApi::class)
@Composable
fun RevisionAnnotator(
    bitmaps: List<Bitmap>,
    relay: RevisionRelay,
    tokens: RevisionTokenStore,
    send: suspend (RevisionAnnotatorReport) -> RevisionReceipt,
    onClose: () -> Unit,
    openUrl: (String) -> Unit = {},
    window: Window? = null,
    capturedAt: Long = System.currentTimeMillis(),
    options: RevisionReportOptions? = null,
) {
    val model = remember(bitmaps) {
        val tray = RevisionTray()
        bitmaps.forEach { tray.add(RevisionShakeScreenshot(it, capturedAt, null)) }
        RevisionSheetModel(tray = tray, select = 0, relay = relay, tokens = tokens, route = null, openUrl = openUrl, sender = send, options = options).also {
            it.window = window
            it.onClose = onClose
        }
    }
    RevisionSheet(model)
}
