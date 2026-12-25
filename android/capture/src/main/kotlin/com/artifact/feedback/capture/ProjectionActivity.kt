package com.artifact.feedback.capture

import android.app.Activity
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Bundle
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import java.io.File

/**
 * Shows the MediaProjection consent dialog, which Android requires for every
 * session, and passes the grant to [CaptureService]. It has no window of its
 * own and stays, invisible, until the frame arrives, so it can open the sheet.
 */
class ProjectionActivity : ComponentActivity() {
    private val consent = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val data = result.data
        if (result.resultCode != Activity.RESULT_OK || data == null) {
            Log.i(TAG, "capture consent declined")
            finish()
            return@registerForActivityResult
        }
        Log.i(TAG, "capture consent granted")
        CaptureService.start(this, result.resultCode, data)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) {
            val manager = getSystemService(MediaProjectionManager::class.java)
            consent.launch(manager.createScreenCaptureIntent())
        }
    }

    override fun onStart() {
        super.onStart()
        CaptureBus.listener = ::open
    }

    override fun onStop() {
        if (CaptureBus.listener == this::open) CaptureBus.listener = null
        super.onStop()
    }

    private fun open(file: File?) {
        CaptureBus.listener = null
        if (file != null) startActivity(openIntent(this, file))
        finish()
    }

    companion object {
        fun openIntent(context: android.content.Context, file: File): Intent =
            Intent(context, ShareActivity::class.java)
                .putExtra(ShareActivity.EXTRA_CAPTURE, file.path)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
    }
}

/** Hands the captured frame from the service to the waiting [ProjectionActivity], when it's on screen. */
internal object CaptureBus {
    var listener: ((File?) -> Unit)? = null

    /** False when no activity is waiting; the service then posts a notification instead. */
    fun deliver(file: File?): Boolean {
        val l = listener ?: return false
        l(file)
        return true
    }
}
