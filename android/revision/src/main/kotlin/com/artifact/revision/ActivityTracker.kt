package com.artifact.revision

import android.app.Activity
import android.app.Application
import android.os.Build
import android.os.Bundle
import android.util.Log
import androidx.annotation.RequiresApi
import java.lang.ref.WeakReference

/**
 * Follows the resumed activity, so the library can capture it and, on API 34+,
 * listen for screenshots of it: registered when it resumes, unregistered when
 * it pauses, as the platform asks.
 */
internal class ActivityTracker : Application.ActivityLifecycleCallbacks {
    private var installed = false
    private var resumed: WeakReference<Activity>? = null
    private var registered: WeakReference<Activity>? = null
    var shake: ShakeSensor? = null
        private set

    val current: Activity? get() = resumed?.get()

    fun install(app: Application) {
        if (installed) return
        installed = true
        shake = ShakeSensor(app)
        app.registerActivityLifecycleCallbacks(this)
    }

    /** Registers or unregisters for the current activity after the triggers change. */
    fun refresh() {
        val activity = current
        val active = Revision.activeTriggers
        if (activity != null && Build.VERSION.SDK_INT >= 34 && RevisionTrigger.Screenshot in active) register(activity) else unregister()
        if (activity != null && RevisionTrigger.Shake in active) shake?.start() else shake?.stop()
    }

    private fun register(activity: Activity) {
        if (registered?.get() === activity) return
        unregister()
        if (Build.VERSION.SDK_INT >= 34) {
            ScreenCapture.register(activity)
            registered = WeakReference(activity)
            Log.i(TAG, "listening for screenshots of ${activity.javaClass.simpleName}")
        }
    }

    private fun unregister() {
        val activity = registered?.get()
        registered = null
        if (activity != null && Build.VERSION.SDK_INT >= 34) ScreenCapture.unregister(activity)
    }

    override fun onActivityResumed(activity: Activity) {
        resumed = WeakReference(activity)
        refresh()
        Revision.button.attach(activity)
    }

    override fun onActivityPaused(activity: Activity) {
        if (registered?.get() === activity) unregister()
        if (current === activity) {
            resumed = null
            shake?.stop()
        }
        Revision.button.detach(activity)
    }

    override fun onActivityDestroyed(activity: Activity) {
        Revision.presenter.hostDestroyed(activity)
    }

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
    override fun onActivityStarted(activity: Activity) {}
    override fun onActivityStopped(activity: Activity) {}
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
}

/** The API 34 calls, kept apart so older devices never load them. */
@RequiresApi(34)
private object ScreenCapture {
    private val callback = Activity.ScreenCaptureCallback {
        Log.i(TAG, "screen capture callback fired")
        Revision.trigger(RevisionTrigger.Screenshot, "screenshot")
    }

    fun register(activity: Activity) = activity.registerScreenCaptureCallback(activity.mainExecutor, callback)

    fun unregister(activity: Activity) = activity.unregisterScreenCaptureCallback(callback)
}
