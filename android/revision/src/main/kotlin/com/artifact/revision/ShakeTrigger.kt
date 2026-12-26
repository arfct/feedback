package com.artifact.revision

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.util.Log

/** The tester's own choices from Feedback settings, kept on the device. */
internal object RevisionPreferences {
    // The library's earlier name, kept so a tester's choices survive the update.
    private const val NAME = "com.artifact.revisionkit"

    private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(NAME, Context.MODE_PRIVATE)

    /** Triggers the tester turned off. They can only narrow what the app enables. */
    fun disabledTriggers(context: Context): Set<RevisionTrigger> =
        prefs(context).getStringSet("disabledTriggers", emptySet())!!
            .mapNotNull { name -> RevisionTrigger.entries.firstOrNull { it.name == name } }
            .toSet()

    fun setDisabledTriggers(context: Context, triggers: Set<RevisionTrigger>) {
        prefs(context).edit().putStringSet("disabledTriggers", triggers.map { it.name }.toSet()).apply()
    }

    fun placement(context: Context): FloatingButtonLayout.Placement {
        val prefs = prefs(context)
        val default = FloatingButtonLayout.Placement.DEFAULT
        val side = prefs.getString("buttonSide", null)
            ?.let { name -> FloatingButtonLayout.Side.entries.firstOrNull { it.name == name } } ?: default.side
        return FloatingButtonLayout.Placement(side, prefs.getFloat("buttonFraction", default.fraction.toFloat()).toDouble())
    }

    fun setPlacement(context: Context, placement: FloatingButtonLayout.Placement) {
        prefs(context).edit()
            .putString("buttonSide", placement.side.name)
            .putFloat("buttonFraction", placement.fraction.toFloat())
            .apply()
    }
}

/**
 * Listens to the accelerometer while an activity is resumed and the shake
 * trigger is on. No permission: the accelerometer is open to every app.
 */
internal class ShakeSensor(context: Context) : SensorEventListener {
    private val manager = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
    private val sensor = manager?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
    private val detector = ShakeDetector()
    private var listening = false

    val available: Boolean get() = sensor != null

    fun start() {
        if (listening || sensor == null) return
        detector.reset()
        listening = manager!!.registerListener(this, sensor, SensorManager.SENSOR_DELAY_GAME)
        if (listening) Log.i(TAG, "listening for shakes")
    }

    fun stop() {
        if (!listening) return
        manager?.unregisterListener(this)
        listening = false
    }

    override fun onSensorChanged(event: SensorEvent) {
        val v = event.values
        if (detector.add(event.timestamp, v[0].toDouble(), v[1].toDouble(), v[2].toDouble())) {
            Log.i(TAG, "shake detected")
            Revision.trigger(RevisionTrigger.Shake, "shake")
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
}
