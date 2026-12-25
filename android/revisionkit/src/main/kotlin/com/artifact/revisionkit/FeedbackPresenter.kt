package com.artifact.revisionkit

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.PixelCopy
import android.view.RoundedCorner
import android.view.ViewGroup
import android.view.Window
import androidx.activity.ComponentDialog
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewCompositionStrategy
import androidx.core.view.WindowCompat

/** Captures the app's own window: no screen-recording or photo permission. */
internal object WindowCapture {
    fun capture(window: Window, done: (Bitmap?) -> Unit) {
        val view = window.decorView
        if (view.width <= 0 || view.height <= 0) return done(null)
        val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        try {
            PixelCopy.request(window, bitmap, { result ->
                if (result == PixelCopy.SUCCESS) done(bitmap) else done(drawn(window))
            }, Handler(Looper.getMainLooper()))
        } catch (e: IllegalArgumentException) {
            // The window has no surface yet.
            done(drawn(window))
        }
    }

    /** The view hierarchy drawn in software, when PixelCopy can't read the surface. */
    private fun drawn(window: Window): Bitmap? = runCatching {
        val view = window.decorView
        Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888).also { view.draw(Canvas(it)) }
    }.getOrNull()

    /** The display's corner radius in pixels; 0 on square screens or below API 31. */
    fun cornerRadius(activity: Activity): Float {
        Feedback.screenCornerRadius?.let { return it * activity.resources.displayMetrics.density }
        if (Build.VERSION.SDK_INT < 31) return 0f
        val display = activity.display ?: return 0f
        return display.getRoundedCorner(RoundedCorner.POSITION_TOP_LEFT)?.radius?.toFloat() ?: 0f
    }
}

/**
 * Shows the sheet in its own window above the activity, so the app's views and
 * dialogs are left alone, as iOS uses its own `UIWindow`.
 */
internal class FeedbackPresenter {
    private var dialog: ComponentDialog? = null
    private var host: Activity? = null
    private var capturing = false
    @OptIn(FeedbackDebugApi::class)
    var nextScript: FeedbackDebugScript? = null

    val isPresenting: Boolean get() = dialog != null || capturing

    fun present(reason: String) {
        if (isPresenting) {
            Log.i(TAG, "$reason ignored: the sheet is already open")
            return
        }
        val config = Feedback.configuration ?: run {
            Log.e(TAG, "Feedback.present() before Feedback.configure(context, product)")
            return
        }
        val activity = Feedback.currentActivity ?: run {
            Log.e(TAG, "no resumed activity to capture")
            return
        }
        val tray = Feedback.tray
        capturing = true
        if (tray.isFull) {
            Log.i(TAG, "$reason: the tray is full (${tray.count}); opening on it without a capture")
            Feedback.button.hideForCapture {
                capturing = false
                if (!activity.isFinishing && !activity.isDestroyed) show(activity, config, reason, select = null) else Feedback.button.restore()
            }
            return
        }
        val route = Feedback.route?.invoke()
        // The capture happens before anything of the sheet is on screen, and
        // without the floating button.
        Feedback.button.hideForCapture {
            WindowCapture.capture(activity.window) { bitmap ->
                capturing = false
                if (bitmap == null) {
                    Log.e(TAG, "the window could not be captured")
                    Feedback.button.restore()
                } else if (!activity.isFinishing && !activity.isDestroyed) {
                    tray.add(FeedbackShakeScreenshot(bitmap, System.currentTimeMillis(), route))
                    show(activity, config, reason, select = tray.count - 1)
                } else {
                    Feedback.button.restore()
                }
            }
        }
    }

    /** Opens the sheet on the tray as it is; with an empty tray, as [present]. */
    fun presentTray(reason: String) {
        val tray = Feedback.tray
        if (tray.count == 0) return present(reason)
        if (isPresenting) {
            Log.i(TAG, "$reason ignored: the sheet is already open")
            return
        }
        val config = Feedback.configuration ?: run {
            Log.e(TAG, "Feedback.presentScreenshots() before Feedback.configure(context, product)")
            return
        }
        val activity = Feedback.currentActivity ?: run {
            Log.e(TAG, "no resumed activity to show the sheet over")
            return
        }
        capturing = true
        Feedback.button.hideForCapture {
            capturing = false
            if (!activity.isFinishing && !activity.isDestroyed) show(activity, config, reason, select = null) else Feedback.button.restore()
        }
    }

    @OptIn(FeedbackDebugApi::class)
    private fun show(activity: Activity, config: Feedback.Configuration, reason: String, select: Int?) {
        val corner = WindowCapture.cornerRadius(activity)
        val script = nextScript
        nextScript = null
        val route = Feedback.route?.invoke()
        val model = FeedbackSheetModel(
            tray = Feedback.tray,
            select = select,
            relay = config.relay,
            tokens = config.tokens,
            route = route,
            cornerRadius = corner,
            script = script,
            meta = { AndroidMeta.current(config.app, route) },
            openUrl = { url -> runCatching { activity.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url))) } },
        )
        val sheet = ComponentDialog(activity, R.style.RevisionKit_Sheet)
        sheet.setCancelable(false)
        val window = sheet.window!!
        WindowCompat.setDecorFitsSystemWindows(window, false)
        // The keyboard never resizes the sheet: the canvas lifts over it, as on iOS.
        window.setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING)
        window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        model.window = window
        model.onClose = { dismiss() }
        val view = ComposeView(activity).apply {
            setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnDetachedFromWindow)
            setContent { FeedbackSheet(model) }
        }
        sheet.setContentView(view)
        dialog = sheet
        host = activity
        sheet.show()
        Log.i(TAG, "sheet opened by $reason screenshots=${Feedback.tray.count} selected=${model.draft.selected} screenshot=${model.screenshot.width}x${model.screenshot.height} cornerRadius=$corner${if (Feedback.screenCornerRadius == null) "" else " (override)"}")
    }

    fun dismiss() {
        val sheet = dialog ?: return
        dialog = null
        host = null
        runCatching { sheet.dismiss() }
        Feedback.button.restore()
        Log.i(TAG, "sheet closed")
    }

    /** The task of the activity the sheet is over. */
    val hostTaskId: Int? get() = host?.taskId

    fun hostDestroyed(activity: Activity) {
        if (host === activity) dismiss()
    }
}
