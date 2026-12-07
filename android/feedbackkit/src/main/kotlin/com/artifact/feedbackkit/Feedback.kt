package com.artifact.feedbackkit

import android.app.Activity
import android.app.Application
import android.content.Context
import android.os.Build
import android.util.Log

/** What opens the sheet besides the app's own [Feedback.present] calls. */
enum class FeedbackTrigger {
    /**
     * The tester takes a screenshot (power + volume down). Android 14 (API 34)
     * and up, through `Activity.registerScreenCaptureCallback`; the sheet then
     * captures the app's own window with `PixelCopy`. It never reads the system
     * screenshot and needs no photo access. On by default; does nothing below API 34.
     */
    Screenshot,
}

internal const val TAG = "FeedbackKit"

/**
 * The feedback sheet's entry point.
 *
 * ```kotlin
 * Feedback.configure(this, product = "menagerie")   // screenshots open the sheet from now on
 * Feedback.present()                                // from your own button
 * ```
 *
 * Call everything on the main thread.
 */
object Feedback {
    internal class Configuration(val app: Application, val relay: FeedbackRelay, val tokens: FeedbackTokenStore)

    internal var configuration: Configuration? = null
    internal val presenter = FeedbackPresenter()
    internal val tracker = ActivityTracker()

    /** What opens the sheet. Defaults to `Screenshot`; set it empty to open the sheet only from your own UI. */
    var triggers: Set<FeedbackTrigger> = setOf(FeedbackTrigger.Screenshot)
        set(value) {
            field = value
            Log.i(TAG, "triggers screenshot=${FeedbackTrigger.Screenshot in value}")
            tracker.refresh()
        }

    /** The app's current screen, sent as the report's `route`, such as `/settings`. */
    var route: (() -> String?)? = null

    /** The screen's corner radius in dp, for rounding the screenshot on the sheet. null reads it from the display (API 31+). */
    var screenCornerRadius: Float? = null

    /** Whether the sheet is open (or capturing to open). */
    val isPresented: Boolean get() = presenter.isPresenting

    /** Whether a screenshot can open the sheet on this device: Android 14 (API 34) and up. */
    val screenshotTriggerAvailable: Boolean get() = Build.VERSION.SDK_INT >= 34

    /**
     * Sets the product id the relay files under (a key of its `PRODUCTS`) and
     * starts following the app's activities for the screenshot trigger. Call
     * once at launch, from `Application.onCreate`; calling it again replaces
     * the product and relay.
     */
    @JvmStatic
    @JvmOverloads
    fun configure(
        context: Context,
        product: String,
        relay: String = FeedbackRelay.DEFAULT_URL,
        tokenStore: FeedbackTokenStore? = null,
    ) {
        val app = context.applicationContext as Application
        configuration = Configuration(app, FeedbackRelay(product, relay), tokenStore ?: KeystoreTokenStore(app, relay))
        tracker.install(app)
        Log.i(TAG, "configured product=$product relay=$relay screenshotTrigger=$screenshotTriggerAvailable")
    }

    /** Captures the current activity's window and opens the sheet over it. */
    @JvmStatic
    fun present() = presenter.present("present")

    /** Closes the sheet without sending. */
    @JvmStatic
    fun dismiss() = presenter.dismiss()

    internal fun trigger(kind: FeedbackTrigger, reason: String) {
        if (kind !in triggers) return
        if (presenter.isPresenting) {
            Log.i(TAG, "$reason ignored: the sheet is already open")
            return
        }
        presenter.present(reason)
    }

    internal val currentActivity: Activity? get() = tracker.current

    // Debug hooks

    /** Used by the next presentation, whatever opens it. Debug builds only. */
    @FeedbackDebugApi
    var nextDebugScript: FeedbackDebugScript?
        get() = presenter.nextScript
        set(value) { presenter.nextScript = value }

    /** Runs the screenshot trigger as if the system had reported one, for scripts. */
    @FeedbackDebugApi
    fun simulateScreenshot() {
        Log.i(TAG, "simulating a screenshot")
        trigger(FeedbackTrigger.Screenshot, "simulated screenshot")
    }
}

/** Marks the hooks for scripted screenshots and end-to-end runs. Apps use them in debug builds only. */
@RequiresOptIn(message = "Debug-only hooks for scripted screenshots and end-to-end runs.")
@Retention(AnnotationRetention.BINARY)
annotation class FeedbackDebugApi

/** Scripted states for screenshots and end-to-end runs. */
@FeedbackDebugApi
data class FeedbackDebugScript(
    /** Comments and drawings to start with; a focused comment opens its bubble with the keyboard up. */
    val draft: FeedbackDraft? = null,
    val message: String? = null,
    val step: Step = Step.Edit,
    /** Overrides the relay's review mode. */
    val mode: FeedbackReviewMode? = null,
    /** Shows the device-code sign-in state with a made-up code (no request is made). */
    val sampleSignIn: Boolean = false,
    /** Goes to the confirmation step and sends. */
    val autoSend: Boolean = false,
    /** Opens on the sent step with this receipt. Nothing is sent. */
    val receipt: FeedbackReceipt? = null,
) {
    enum class Step { Edit, Confirm }
}
