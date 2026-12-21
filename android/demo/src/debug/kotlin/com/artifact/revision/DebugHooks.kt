@file:OptIn(FeedbackDebugApi::class)

package com.artifact.revision

import android.app.Activity
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.compose.ui.graphics.Color
import com.artifact.revisionkit.Feedback
import com.artifact.revisionkit.FeedbackDebugApi
import com.artifact.revisionkit.FeedbackDebugScript
import com.artifact.revisionkit.FeedbackDraft
import com.artifact.revisionkit.FeedbackMarkup
import com.artifact.revisionkit.FeedbackReviewMode
import com.artifact.revisionkit.FeedbackTheme
import com.artifact.revisionkit.Point
import kotlin.math.sin

/**
 * Launch-time hooks for scripts and screenshots, read from intent extras
 * (`adb shell am start -n com.artifact.revision/.MainActivity --es feedback_open 1 …`).
 * Debug builds only; the same names as the iOS demo's environment variables.
 *
 * - feedback_relay: the relay's base URL, e.g. http://10.0.2.2:5184 for `npm run review:local`.
 * - feedback_tab: today, trips or settings.
 * - feedback_open=1: opens the sheet once the app is on screen.
 * - feedback_simulate_screenshot=1: runs the screenshot trigger instead (the default trigger).
 * - feedback_sample: preloads comments and drawings. `pins` (a point and an area, the
 *   area's bubble open with the keyboard up), `pins-collapsed`, `markup` (a box, a pen
 *   stroke and a redaction), `all`, or `edges`.
 * - feedback_mode: pins or markup, overriding the relay's settings.
 * - feedback_step=confirm: opens on the confirmation step.
 * - feedback_accent=<rrggbb>,<rrggbb>: the theme's accent and on-accent colours.
 * - feedback_message: the whole-screen message.
 * - feedback_sample_signin=1: the device-code sign-in state with a made-up code (no request).
 * - feedback_autosend=1: goes to the confirmation step and sends.
 * - feedback_corner: the screen's corner radius in dp, where the emulator reports none.
 * - feedback_shake=1: runs the shake trigger, which shows the floating button.
 * - feedback_button=menu: shows the floating button with its menu open.
 * - feedback_settings=1: opens Feedback settings.
 * - feedback_capture=<seconds>: calls Feedback.captureScreen after that long and
 *   writes the result to the app's cache as capture.png.
 * - feedback_screens=today,trips,settings: shows each tab in turn and adds it to
 *   Feedback.screenshots, as a shake or "Add this screen" does.
 * - feedback_after=menu|sheet: once those screens are added, opens the button's
 *   menu, or the sheet on the screenshots (Send feedback). Without it the
 *   button shows with its count.
 *
 * - feedback_place=<left|right>:<fraction>: puts the floating button against that edge,
 *   that far down, as a drag dropped there would, 5 s after launch (once the entrance has settled).
 * - feedback_fling=<dx>,<dy>@<seconds>: after that long, releases the button with that
 *   velocity (dp/s) as a throw would: off the screen and hidden if it's a throw past an edge.
 *
 * Every capture added to Feedback.screenshots is written to the app's cache as shake.png,
 * and as shake-<n>.png, numbered from 1 in the order they were added.
 */
object DebugHooks {
    private const val TAG = "RevisionDemo"

    fun run(activity: Activity, intent: Intent, selectTab: (DemoTab) -> Unit) {
        fun extra(name: String): String? = intent.getStringExtra(name)
        fun flag(name: String) = extra(name)?.lowercase() in setOf("1", "true", "yes")

        extra("feedback_relay")?.let { relay ->
            Feedback.configure(activity, product = "feedback", relay = relay)
            Log.i(TAG, "relay=$relay")
        }
        extra("feedback_corner")?.toFloatOrNull()?.let { Feedback.screenCornerRadius = it }
        extra("feedback_tab")?.let { name -> DemoTab.entries.firstOrNull { it.route == name }?.let(selectTab) }
        var captures = 0
        Feedback.onShakeScreenshot = { shot ->
            captures++
            save(activity, "shake.png", shot.bitmap)
            save(activity, "shake-$captures.png", shot.bitmap)
        }
        extra("feedback_place")?.let { place ->
            val parts = place.split(":")
            // After the button is shown and its entrance has settled, which place it themselves.
            Handler(Looper.getMainLooper()).postDelayed({
                Feedback.placeButton(parts[0], parts.getOrNull(1)?.toDoubleOrNull() ?: 0.5)
            }, 5000)
        }
        extra("feedback_fling")?.let { fling ->
            val parts = fling.split("@")
            val velocity = parts[0].split(",").mapNotNull { it.toFloatOrNull() }
            val delay = parts.getOrNull(1)?.toDoubleOrNull() ?: 4.0
            if (velocity.size == 2) {
                Handler(Looper.getMainLooper()).postDelayed({
                    Log.i(TAG, "hooks fling ${velocity[0]},${velocity[1]}")
                    Feedback.flingButton(velocity[0], velocity[1])
                }, (delay * 1000).toLong())
            }
        }
        extra("feedback_capture")?.toDoubleOrNull()?.let { seconds ->
            Handler(Looper.getMainLooper()).postDelayed({
                Feedback.captureScreen { bitmap -> bitmap?.let { save(activity, "capture.png", it) } }
            }, (seconds * 1000).toLong())
        }
        extra("feedback_screens")?.let { list ->
            val tabs = list.split(",").mapNotNull { name -> DemoTab.entries.firstOrNull { it.route == name.trim() } }
            val after = extra("feedback_after")
            Log.i(TAG, "hooks screens=${tabs.joinToString { it.route }} after=${after ?: "-"}")
            val main = Handler(Looper.getMainLooper())
            fun step(i: Int) {
                if (i >= tabs.size) {
                    main.postDelayed({
                        when (after) {
                            "menu" -> Feedback.openButtonMenu()
                            "sheet" -> Feedback.presentScreenshots()
                            else -> Feedback.showButton()
                        }
                    }, 600)
                    return
                }
                selectTab(tabs[i])
                main.postDelayed({ Feedback.addThisScreen { step(i + 1) } }, 900)
            }
            main.postDelayed({ Feedback.clearScreenshots(); step(0) }, 1200)
        }
        extra("feedback_accent")?.split(",")?.mapNotNull { it.toLongOrNull(16) }?.takeIf { it.size == 2 }?.let { (accent, onAccent) ->
            Feedback.theme = FeedbackTheme(accent = Color(0xFF000000 or accent), onAccent = Color(0xFF000000 or onAccent))
        }
        val shake = flag("feedback_shake")
        val buttonMenu = extra("feedback_button") == "menu"
        val settings = flag("feedback_settings")
        if (shake || buttonMenu || settings) {
            Log.i(TAG, "hooks shake=$shake button=${extra("feedback_button") ?: "-"} settings=$settings")
            Handler(Looper.getMainLooper()).postDelayed({
                if (shake) Feedback.simulateShake()
                if (buttonMenu) Feedback.openButtonMenu()
                if (settings) Feedback.presentSettings()
            }, 1500)
        }
        val open = flag("feedback_open")
        val simulate = flag("feedback_simulate_screenshot")
        if (!open && !simulate) return
        Feedback.nextDebugScript = script(::extra, ::flag)
        Log.i(TAG, "hooks open=$open simulateScreenshot=$simulate sample=${extra("feedback_sample") ?: "-"}")
        // Let the first screen settle so the capture shows it.
        Handler(Looper.getMainLooper()).postDelayed({
            if (simulate) Feedback.simulateScreenshot() else Feedback.present()
        }, 1500)
    }

    private fun save(activity: Activity, name: String, bitmap: android.graphics.Bitmap) {
        val file = java.io.File(activity.cacheDir, name)
        file.outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
        Log.i(TAG, "wrote ${file.path} ${bitmap.width}x${bitmap.height}")
    }

    private fun script(extra: (String) -> String?, flag: (String) -> Boolean): FeedbackDebugScript {
        val sample = extra("feedback_sample").orEmpty()
        return FeedbackDebugScript(
            draft = if (sample.isEmpty()) null else draft(sample),
            message = extra("feedback_message"),
            step = if (extra("feedback_step") == "confirm") FeedbackDebugScript.Step.Confirm else FeedbackDebugScript.Step.Edit,
            mode = FeedbackReviewMode.entries.firstOrNull { it.raw == extra("feedback_mode") },
            sampleSignIn = flag("feedback_sample_signin"),
            autoSend = flag("feedback_autosend"),
        )
    }

    fun draft(sample: String): FeedbackDraft {
        val draft = FeedbackDraft()
        val pins = sample in setOf("pins", "pins-collapsed", "all")
        val markup = sample in setOf("markup", "all")
        if (pins) {
            draft.tap(0.78, 0.30)
            draft.focusedText = "The forecast says clearing, but the icon still shows clouds."
            draft.collapse()
            draft.drag(Point(0.06, 0.47), Point(0.94, 0.58))
            draft.focusedText = "These two rows should be swapped: lunch is before the review."
            if (sample != "pins") draft.collapse()
        }
        if (sample == "edges") {
            // One pin per anchored corner: open space, right edge, top edge, top-right.
            for ((x, y) in listOf(0.40 to 0.45, 0.99 to 0.60, 0.20 to 0.01, 0.99 to 0.01)) {
                draft.tap(x, y)
                draft.focusedText = "Edge"
                draft.collapse()
            }
        }
        if (markup) {
            draft.addMarkup(FeedbackMarkup(FeedbackMarkup.Tool.Box, listOf(Point(0.05, 0.595), Point(0.95, 0.668))))
            draft.addMarkup(FeedbackMarkup(FeedbackMarkup.Tool.Pen, (0..20).map { i ->
                val t = i * 0.05
                Point(0.12 + 0.7 * t, 0.80 + 0.015 * sin(t * 12))
            }))
            draft.addMarkup(FeedbackMarkup(FeedbackMarkup.Tool.Redact, listOf(Point(0.27, 0.245), Point(0.84, 0.275))))
        }
        return draft
    }
}
