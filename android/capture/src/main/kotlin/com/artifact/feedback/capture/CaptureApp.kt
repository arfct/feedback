package com.artifact.feedback.capture

import android.app.Application
import android.content.Context
import android.content.res.Configuration
import android.os.Build
import android.util.Log
import com.artifact.revisionkit.FeedbackRelay
import com.artifact.revisionkit.FeedbackTokenStore
import com.artifact.revisionkit.KeystoreTokenStore
import com.artifact.revisionkit.v2.DeviceFacts
import com.artifact.revisionkit.v2.FeedbackRelayV2
import com.artifact.revisionkit.v2.ProductOrder
import com.artifact.revisionkit.v2.ReportDestination
import com.artifact.revisionkit.v2.ReportedApp
import java.util.Locale
import java.util.TimeZone

internal const val TAG = "FeedbackCapture"

/** The relay, the GitHub sign-in and the destinations used last, shared by the app's screens. */
class CaptureApp : Application() {
    val relayUrl: String get() = BuildConfig.RELAY_URL
    lateinit var tokens: FeedbackTokenStore
        private set
    val relayV2: FeedbackRelayV2 by lazy { FeedbackRelayV2(relayUrl) }

    override fun onCreate() {
        super.onCreate()
        tokens = KeystoreTokenStore(this, relayUrl)
        Log.i(TAG, "relay=$relayUrl signedIn=${tokens.token() != null}")
    }

    /** The version 1 relay for the device flow and `whoami`; [product] only names the query. */
    fun relay(product: String = "demo") = FeedbackRelay(product, relayUrl)

    /** Product names, the one used last first. */
    var recent: List<String>
        get() = prefs().getString("recent", null)?.split("\n")?.filter { it.isNotEmpty() } ?: emptyList()
        set(value) = prefs().edit().putString("recent", value.joinToString("\n")).apply()

    private fun used(product: String) {
        recent = ProductOrder.remember(recent, product)
    }

    /** The destination last used for [app]; with no app, the last one used at all, or the last product an earlier version kept. */
    fun lastDestination(app: ReportedApp?): ReportDestination? {
        if (app != null) return ReportDestination.decode(prefs().getString("destination:${app.packageName}", null))
        return ReportDestination.decode(prefs().getString("destination", null)) ?: recent.firstOrNull()?.let { ReportDestination.Relay(it) }
    }

    fun used(app: ReportedApp?, destination: ReportDestination) {
        val edit = prefs().edit().putString("destination", destination.encoded())
        if (app != null) edit.putString("destination:${app.packageName}", destination.encoded())
        edit.apply()
        if (destination is ReportDestination.Relay) used(destination.product)
    }

    private fun prefs() = getSharedPreferences("capture", Context.MODE_PRIVATE)

    fun device(): DeviceFacts {
        val wm = getSystemService(android.view.WindowManager::class.java)
        val bounds = if (Build.VERSION.SDK_INT >= 30) wm.maximumWindowMetrics.bounds else null
        val metrics = resources.displayMetrics
        val dark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        return DeviceFacts(
            osVersion = Build.VERSION.RELEASE,
            model = Build.MODEL,
            locale = Locale.getDefault().toLanguageTag(),
            timezone = TimeZone.getDefault().id,
            screenWidth = bounds?.width() ?: metrics.widthPixels,
            screenHeight = bounds?.height() ?: metrics.heightPixels,
            density = metrics.density.toDouble(),
            dark = dark,
        )
    }
}

val Context.captureApp: CaptureApp get() = applicationContext as CaptureApp
