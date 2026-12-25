@file:OptIn(RevisionDebugApi::class)

package com.artifact.revision.demo

import android.app.Activity
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.compose.ui.graphics.Color
import com.artifact.revision.Revision
import com.artifact.revision.RevisionDebugApi
import com.artifact.revision.RevisionDebugScript
import com.artifact.revision.RevisionDraft
import com.artifact.revision.RevisionMarkup
import com.artifact.revision.RevisionReviewMode
import com.artifact.revision.RevisionTheme
import com.artifact.revision.Point
import kotlin.math.sin

/**
 * Launch-time hooks for scripts and screenshots, read from intent extras
 * (`adb shell am start -n com.artifact.revision/.demo.MainActivity --es revision_open 1 …`).
 * Debug builds only; the same names as the iOS demo's environment variables.
 *
 * - revision_relay: the relay's base URL, e.g. http://10.0.2.2:5184 for `npm run review:local`.
 * - revision_tab: today, trips or settings.
 * - revision_open=1: opens the sheet once the app is on screen.
 * - revision_simulate_screenshot=1: runs the screenshot trigger instead (the default trigger).
 * - revision_sample: preloads comments and drawings. `pins` (a point and an area, the
 *   area's bubble open with the keyboard up), `pins-collapsed`, `markup` (a box, a pen
 *   stroke and a redaction), `all`, or `edges`.
 * - revision_mode: pins or markup, overriding the relay's settings.
 * - revision_step=confirm: opens on the confirmation step.
 * - revision_accent=<rrggbb>,<rrggbb>: the theme's accent and on-accent colours.
 * - revision_message: the whole-screen message.
 * - revision_sample_signin=1: the device-code sign-in state with a made-up code (no request).
 * - revision_autosend=1: goes to the confirmation step and sends.
 * - revision_corner: the screen's corner radius in dp, where the emulator reports none.
 * - revision_shake=1: runs the shake trigger, which shows the floating button.
 * - revision_button=menu: shows the floating button with its menu open.
 * - revision_settings=1: opens Feedback settings.
 * - revision_capture=<seconds>: calls Revision.captureScreen after that long and
 *   writes the result to the app's cache as capture.png.
 * - revision_screens=today,trips,settings: shows each tab in turn and adds it to
 *   Revision.screenshots, as a shake or "Add this screen" does.
 * - revision_after=menu|sheet: once those screens are added, opens the button's
 *   menu, or the sheet on the screenshots (Send feedback). Without it the
 *   button shows with its count.
 *
 * - revision_place=<left|right>:<fraction>: puts the floating button against that edge,
 *   that far down, as a drag dropped there would, 5 s after launch (once the entrance has settled).
 * - revision_fling=<dx>,<dy>@<seconds>: after that long, releases the button with that
 *   velocity (dp/s) as a throw would: off the screen and hidden if it's a throw past an edge.
 *
 * Every capture added to Revision.screenshots is written to the app's cache as shake.png,
 * and as shake-<n>.png, numbered from 1 in the order they were added.
 */
object DebugHooks {
    private const val TAG = "RevisionDemo"

    fun run(activity: Activity, intent: Intent, selectTab: (DemoTab) -> Unit) {
        fun extra(name: String): String? = intent.getStringExtra(name)
        fun flag(name: String) = extra(name)?.lowercase() in setOf("1", "true", "yes")

        extra("revision_relay")?.let { relay ->
            Revision.configure(activity, product = "feedback", relay = relay)
            Log.i(TAG, "relay=$relay")
        }
        extra("revision_corner")?.toFloatOrNull()?.let { Revision.screenCornerRadius = it }
        extra("revision_tab")?.let { name -> DemoTab.entries.firstOrNull { it.route == name }?.let(selectTab) }
        var captures = 0
        Revision.onShakeScreenshot = { shot ->
            captures++
            save(activity, "shake.png", shot.bitmap)
            save(activity, "shake-$captures.png", shot.bitmap)
        }
        extra("revision_place")?.let { place ->
            val parts = place.split(":")
            // After the button is shown and its entrance has settled, which place it themselves.
            Handler(Looper.getMainLooper()).postDelayed({
                Revision.placeButton(parts[0], parts.getOrNull(1)?.toDoubleOrNull() ?: 0.5)
            }, 5000)
        }
        extra("revision_fling")?.let { fling ->
            val parts = fling.split("@")
            val velocity = parts[0].split(",").mapNotNull { it.toFloatOrNull() }
            val delay = parts.getOrNull(1)?.toDoubleOrNull() ?: 4.0
            if (velocity.size == 2) {
                Handler(Looper.getMainLooper()).postDelayed({
                    Log.i(TAG, "hooks fling ${velocity[0]},${velocity[1]}")
                    Revision.flingButton(velocity[0], velocity[1])
                }, (delay * 1000).toLong())
            }
        }
        extra("revision_capture")?.toDoubleOrNull()?.let { seconds ->
            Handler(Looper.getMainLooper()).postDelayed({
                Revision.captureScreen { bitmap -> bitmap?.let { save(activity, "capture.png", it) } }
            }, (seconds * 1000).toLong())
        }
        extra("revision_screens")?.let { list ->
            val tabs = list.split(",").mapNotNull { name -> DemoTab.entries.firstOrNull { it.route == name.trim() } }
            val after = extra("revision_after")
            Log.i(TAG, "hooks screens=${tabs.joinToString { it.route }} after=${after ?: "-"}")
            val main = Handler(Looper.getMainLooper())
            fun step(i: Int) {
                if (i >= tabs.size) {
                    main.postDelayed({
                        when (after) {
                            "menu" -> Revision.openButtonMenu()
                            "sheet" -> Revision.presentScreenshots()
                            else -> Revision.showButton()
                        }
                    }, 600)
                    return
                }
                selectTab(tabs[i])
                main.postDelayed({ Revision.addThisScreen { step(i + 1) } }, 900)
            }
            main.postDelayed({ Revision.clearScreenshots(); step(0) }, 1200)
        }
        extra("revision_accent")?.split(",")?.mapNotNull { it.toLongOrNull(16) }?.takeIf { it.size == 2 }?.let { (accent, onAccent) ->
            Revision.theme = RevisionTheme(accent = Color(0xFF000000 or accent), onAccent = Color(0xFF000000 or onAccent))
        }
        val shake = flag("revision_shake")
        val buttonMenu = extra("revision_button") == "menu"
        val settings = flag("revision_settings")
        if (shake || buttonMenu || settings) {
            Log.i(TAG, "hooks shake=$shake button=${extra("revision_button") ?: "-"} settings=$settings")
            Handler(Looper.getMainLooper()).postDelayed({
                if (shake) Revision.simulateShake()
                if (buttonMenu) Revision.openButtonMenu()
                if (settings) Revision.presentSettings()
            }, 1500)
        }
        val open = flag("revision_open")
        val simulate = flag("revision_simulate_screenshot")
        if (!open && !simulate) return
        Revision.nextDebugScript = script(::extra, ::flag)
        Log.i(TAG, "hooks open=$open simulateScreenshot=$simulate sample=${extra("revision_sample") ?: "-"}")
        // Let the first screen settle so the capture shows it.
        Handler(Looper.getMainLooper()).postDelayed({
            if (simulate) Revision.simulateScreenshot() else Revision.present()
        }, 1500)
    }

    private fun save(activity: Activity, name: String, bitmap: android.graphics.Bitmap) {
        val file = java.io.File(activity.cacheDir, name)
        file.outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
        Log.i(TAG, "wrote ${file.path} ${bitmap.width}x${bitmap.height}")
    }

    private fun script(extra: (String) -> String?, flag: (String) -> Boolean): RevisionDebugScript {
        val sample = extra("revision_sample").orEmpty()
        return RevisionDebugScript(
            draft = if (sample.isEmpty()) null else draft(sample),
            message = extra("revision_message"),
            step = if (extra("revision_step") == "confirm") RevisionDebugScript.Step.Confirm else RevisionDebugScript.Step.Edit,
            mode = RevisionReviewMode.entries.firstOrNull { it.raw == extra("revision_mode") },
            sampleSignIn = flag("revision_sample_signin"),
            autoSend = flag("revision_autosend"),
        )
    }

    fun draft(sample: String): RevisionDraft {
        val draft = RevisionDraft()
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
            draft.addMarkup(RevisionMarkup(RevisionMarkup.Tool.Box, listOf(Point(0.05, 0.595), Point(0.95, 0.668))))
            draft.addMarkup(RevisionMarkup(RevisionMarkup.Tool.Pen, (0..20).map { i ->
                val t = i * 0.05
                Point(0.12 + 0.7 * t, 0.80 + 0.015 * sin(t * 12))
            }))
            draft.addMarkup(RevisionMarkup(RevisionMarkup.Tool.Redact, listOf(Point(0.27, 0.245), Point(0.84, 0.275))))
        }
        return draft
    }
}
