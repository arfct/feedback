package com.artifact.feedback.capture

import android.app.Application
import android.content.Context
import android.content.res.Configuration
import android.os.Build
import android.util.Log
import com.artifact.feedbackkit.FeedbackRelay
import com.artifact.feedbackkit.FeedbackTokenStore
import com.artifact.feedbackkit.KeystoreTokenStore
import com.artifact.feedbackkit.v2.DeviceFacts
import com.artifact.feedbackkit.v2.FeedbackRelayV2
import com.artifact.feedbackkit.v2.ProductOrder
import java.util.Locale
import java.util.TimeZone

internal const val TAG = "FeedbackCapture"

/** The relay, the GitHub sign-in and the products used last, shared by the app's screens. */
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

    fun used(product: String) {
        recent = ProductOrder.remember(recent, product)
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
