package com.artifact.feedbackkit

/**
 * Tells a shake from walking or setting the phone down, from accelerometer
 * samples (m/s², gravity included). A shake is at least half the samples in
 * the last half second over [threshold], spread over at least a quarter of a second. After
 * one, nothing counts for [cooldownNanos], so one shake reports once.
 *
 * Pure: the library feeds it `SensorEvent` values; tests feed it numbers.
 */
class ShakeDetector(
    /** Acceleration magnitude, gravity included, that counts as a jolt. 13 m/s² is a firm shake, not a step. */
    val threshold: Double = 13.0,
    val windowNanos: Long = 500_000_000,
    val minSpanNanos: Long = 250_000_000,
    val cooldownNanos: Long = 1_000_000_000,
) {
    private class Sample(val time: Long, val accelerating: Boolean)

    private val samples = ArrayDeque<Sample>()
    private var quietUntil = Long.MIN_VALUE

    /** Adds a sample; true when it completes a shake. */
    fun add(timeNanos: Long, x: Double, y: Double, z: Double): Boolean {
        if (timeNanos < quietUntil) return false
        samples.addLast(Sample(timeNanos, x * x + y * y + z * z > threshold * threshold))
        while (samples.isNotEmpty() && timeNanos - samples.first().time > windowNanos) samples.removeFirst()
        if (samples.size < MIN_SAMPLES) return false
        val span = samples.last().time - samples.first().time
        val accelerating = samples.count { it.accelerating }
        if (span < minSpanNanos || accelerating * 2 < samples.size) return false
        samples.clear()
        quietUntil = timeNanos + cooldownNanos
        return true
    }

    fun reset() {
        samples.clear()
        quietUntil = Long.MIN_VALUE
    }

    companion object {
        private const val MIN_SAMPLES = 4
    }
}
