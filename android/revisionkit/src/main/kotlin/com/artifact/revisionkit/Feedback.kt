package com.artifact.revisionkit

import android.app.Activity
import android.app.Application
import android.content.Context
import android.graphics.Bitmap
import android.os.Build
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/** What opens the sheet besides the app's own [Feedback.present] calls. */
enum class FeedbackTrigger {
    /**
     * The tester takes a screenshot (power + volume down). Android 14 (API 34)
     * and up, through `Activity.registerScreenCaptureCallback`; the sheet then
     * captures the app's own window with `PixelCopy`. It never reads the system
     * screenshot and needs no photo access. On by default; does nothing below API 34.
     */
    Screenshot,

    /**
     * The tester shakes the phone. It doesn't open the sheet: it captures the
     * app's window, without the button, into [Feedback.screenshots] (up to five)
     * and puts the floating feedback button over the app, which stays until it's
     * hidden. Tapping the button opens its menu: add this screen, send feedback
     * (the sheet on the collected screenshots), Feedback settings, or hide the
     * button. With five collected, a shake opens the menu instead of capturing.
     * Uses the accelerometer, which needs no permission. On by default.
     */
    Shake,
}

/** The app's window as it was when the tester shook the phone, without the floating button. */
class FeedbackShakeScreenshot(
    val bitmap: Bitmap,
    /** When it was captured, in milliseconds since the epoch. */
    val capturedAt: Long,
    /** [Feedback.route] at the time. */
    val route: String?,
)

internal const val TAG = "RevisionKit"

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
    internal val button = FloatingButtonController()
    internal val tray = FeedbackTray()

    /**
     * The accent the sheet's markers and filled buttons take, and the colour drawn on it.
     * Defaults to Revision lime and ink. A change redraws anything on screen.
     */
    var theme: FeedbackTheme by mutableStateOf(FeedbackTheme())

    /**
     * The ways in the app offers. Defaults to `Screenshot` and `Shake`; set it
     * empty to open the sheet only from your own UI. Testers can turn either
     * off for themselves in Feedback settings ([activeTriggers]).
     */
    var triggers: Set<FeedbackTrigger> = setOf(FeedbackTrigger.Screenshot, FeedbackTrigger.Shake)
        set(value) {
            field = value
            Log.i(TAG, "triggers screenshot=${FeedbackTrigger.Screenshot in value} shake=${FeedbackTrigger.Shake in value}")
            tracker.refresh()
        }

    /** [triggers] less the ones the tester turned off in Feedback settings. */
    val activeTriggers: Set<FeedbackTrigger>
        get() = configuration?.let { triggers - FeedbackPreferences.disabledTriggers(it.app) } ?: triggers

    /** The app's current screen, sent as the report's `route`, such as `/settings`. */
    var route: (() -> String?)? = null

    /** The screen's corner radius in dp, for rounding the screenshot on the sheet. null reads it from the display (API 31+). */
    var screenCornerRadius: Float? = null

    /** Whether the sheet is open (or capturing to open). */
    val isPresented: Boolean get() = presenter.isPresenting

    /** Whether a screenshot can open the sheet on this device: Android 14 (API 34) and up. */
    val screenshotTriggerAvailable: Boolean get() = Build.VERSION.SDK_INT >= 34

    /** Whether a shake can show the feedback button: the device has an accelerometer. */
    val shakeTriggerAvailable: Boolean get() = tracker.shake?.available == true

    /** Whether the floating feedback button is over the app. */
    val isButtonShown: Boolean get() = button.shown

    /**
     * Sets the product id the relay files under (a key of its `PRODUCTS`) and
     * starts following the app's activities for the screenshot trigger. Call
     * once at launch, from `Application.onCreate`; calling it again replaces
     * the product and relay. Without a product, the relay finds the one that
     * lists this app's package name in its `surfaces.packages`.
     */
    @JvmStatic
    @JvmOverloads
    fun configure(
        context: Context,
        product: String? = null,
        relay: String = FeedbackRelay.DEFAULT_URL,
        tokenStore: FeedbackTokenStore? = null,
    ) {
        val app = context.applicationContext as Application
        configuration = Configuration(app, FeedbackRelay(product ?: "app:${app.packageName}", relay), tokenStore ?: KeystoreTokenStore(app, relay))
        button.loadPlacement(app)
        tracker.install(app)
        Log.i(TAG, "configured product=${configuration?.relay?.product} relay=$relay screenshotTrigger=$screenshotTriggerAvailable shakeTrigger=$shakeTriggerAvailable")
    }

    /**
     * Captures the current activity's window into [screenshots] and opens the sheet
     * on them, with the new capture selected. With five already collected it opens
     * on those without capturing.
     */
    @JvmStatic
    fun present() = presenter.present("present")

    /**
     * Captures the current activity's window without the floating button or
     * its menu, which are put back as they were. [done] gets null when there's
     * no resumed activity or the window can't be read. Main thread.
     */
    @JvmStatic
    fun captureScreen(done: (Bitmap?) -> Unit) {
        val activity = currentActivity ?: run {
            Log.e(TAG, "no resumed activity to capture")
            return done(null)
        }
        button.captureWithout(activity, done)
    }

    /**
     * The screenshots collected for the next report, oldest first: one per shake or
     * "Add this screen", up to [FeedbackLimits.MAX_SCREENSHOTS], without the button.
     * Kept in memory only, and cleared when the report is sent or discarded.
     */
    val screenshots: List<FeedbackShakeScreenshot> get() = tray.items.toList()

    /** Called on the main thread with each capture added to [screenshots]. */
    var onShakeScreenshot: ((FeedbackShakeScreenshot) -> Unit)? = null

    /** Closes the sheet without sending. */
    @JvmStatic
    fun dismiss() = presenter.dismiss()

    /** Puts the floating feedback button over the app, as a shake does. */
    @JvmStatic
    fun showButton() = button.show()

    /** Takes the floating feedback button away until the next shake or [showButton]. */
    @JvmStatic
    fun hideButton() = button.hide()

    /**
     * Opens Feedback settings: which ways in are on for this tester, the
     * floating button, the GitHub sign-in, and the product and relay.
     */
    @JvmStatic
    fun presentSettings() {
        val config = configuration ?: run {
            Log.e(TAG, "Feedback.presentSettings() before Feedback.configure(context, product)")
            return
        }
        val activity = currentActivity ?: run {
            Log.e(TAG, "no resumed activity to show settings over")
            return
        }
        FeedbackSettingsPresenter.present(activity, config)
    }

    internal fun trigger(kind: FeedbackTrigger, reason: String) {
        if (kind !in activeTriggers) return
        if (presenter.isPresenting) {
            Log.i(TAG, "$reason ignored: the sheet is already open")
            return
        }
        when (kind) {
            FeedbackTrigger.Screenshot -> presenter.present(reason)
            FeedbackTrigger.Shake -> captureShake(reason)
        }
    }

    /**
     * Captures the screen as the tester shook it into the tray, then shows the button,
     * so the capture never has it. With a full tray it doesn't capture: it opens the
     * button's menu, which shows the count.
     */
    private fun captureShake(reason: String) {
        if (tray.isFull) {
            Log.i(TAG, "$reason: the tray is full (${tray.count}); opening the menu")
            button.openMenu()
            return
        }
        addScreen(reason) { button.show() }
    }

    /** Captures the current screen without the button into the tray, as a shake does. */
    internal fun addScreen(reason: String, then: () -> Unit = {}) {
        if (tray.isFull) {
            Log.i(TAG, "$reason ignored: the tray is full (${tray.count})")
            return then()
        }
        val route = route?.invoke()
        captureScreen { bitmap ->
            if (bitmap != null) {
                val shot = FeedbackShakeScreenshot(bitmap, System.currentTimeMillis(), route)
                tray.add(shot)
                Log.i(TAG, "$reason captured ${bitmap.width}x${bitmap.height} route=${route ?: "-"} tray=${tray.count}")
                onShakeScreenshot?.invoke(shot)
            }
            then()
        }
    }

    /** Opens the sheet on [screenshots]; with none, captures the screen first as [present] does. */
    @JvmStatic
    fun presentScreenshots() = presenter.presentTray("present screenshots")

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

    /** Runs the shake trigger as if the accelerometer had reported one, for scripts. */
    @FeedbackDebugApi
    fun simulateShake() {
        Log.i(TAG, "simulating a shake")
        trigger(FeedbackTrigger.Shake, "simulated shake")
    }

    /** Shows the floating button with its menu open, for scripts. */
    @FeedbackDebugApi
    fun openButtonMenu() = button.openMenu()

    /**
     * Puts the floating button against [side] ("left" or "right") at [fraction]
     * of the way down, as a drag dropped there would, for scripts.
     */
    @FeedbackDebugApi
    fun placeButton(side: String, fraction: Double) {
        val edge = if (side.equals("left", ignoreCase = true)) FloatingButtonLayout.Side.Left else FloatingButtonLayout.Side.Right
        button.place(configuration?.app, FloatingButtonLayout.Placement(edge, fraction))
    }

    /**
     * Releases the floating button with this velocity (dp/s), as if the tester
     * had thrown it: off the screen and hidden if it's a throw past an edge, for scripts.
     */
    @FeedbackDebugApi
    fun flingButton(dx: Float, dy: Float) {
        button.menuOpen = false
        button.pendingFling = androidx.compose.ui.geometry.Offset(dx, dy)
    }

    /** Adds the current screen to [screenshots], as "Add this screen" does, for scripts. */
    @FeedbackDebugApi
    fun addThisScreen(done: () -> Unit = {}) = addScreen("debug add screen", done)

    /** Empties [screenshots] and any kept draft, for scripts. */
    @FeedbackDebugApi
    fun clearScreenshots() = tray.clear()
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
