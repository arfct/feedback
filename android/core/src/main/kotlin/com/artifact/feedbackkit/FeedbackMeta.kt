package com.artifact.feedbackkit

import kotlinx.serialization.json.JsonObject

/** The `meta` form field: what the relay shows in the issue's Details table. */
class FeedbackMeta(values: Map<String, String> = emptyMap()) {
    var values: Map<String, String> = sanitize(values)
        private set

    operator fun get(key: String): String? = values[key]

    operator fun set(key: String, value: String?) {
        values = sanitize(values + (key to (value ?: "")))
    }

    /** The field as sent: a JSON object of the kept keys. `uptime` goes as a number. */
    val json: String
        get() {
            val obj = linkedMapOf<String, Any>()
            for ((key, value) in values) {
                val seconds = value.toLongOrNull()
                obj[key] = if (key == "uptime" && seconds != null) seconds else value
            }
            return JsonText.sortedObject(obj)
        }

    override fun equals(other: Any?) = other is FeedbackMeta && other.values == values
    override fun hashCode() = values.hashCode()
    override fun toString() = "FeedbackMeta($values)"

    companion object {
        /** The keys the relay keeps, in its order (src/body.ts `META_KEYS`). */
        val keys = listOf("version", "build", "platform", "osVersion", "device", "userAgent", "locale", "route", "uptime")
        internal const val MAX_VALUE = 300

        /**
         * The relay's `parseMeta` over a raw field: allowlisted string and number
         * values, flattened to one trimmed line of at most 300 characters each.
         */
        fun parse(raw: String?): Map<String, String> {
            val obj = raw?.let { JsonText.parse(it) } as? JsonObject ?: return emptyMap()
            val kept = linkedMapOf<String, String>()
            for (key in keys) {
                val value = obj[key] ?: continue
                val text = JsonText.string(value) ?: JsonText.number(value)?.let { JsonText.javaScriptString(it) } ?: continue
                line(text)?.let { kept[key] = it }
            }
            return kept
        }

        internal fun sanitize(values: Map<String, String>): Map<String, String> {
            val kept = linkedMapOf<String, String>()
            for (key in keys) {
                val value = values[key] ?: continue
                line(value)?.let { kept[key] = it }
            }
            return kept
        }

        /** Runs of control characters become one space; the result is trimmed and cut. */
        internal fun line(value: String): String? {
            val out = StringBuilder()
            var inRun = false
            for (ch in value) {
                if (ch.code < 0x20 || ch.code == 0x7f) {
                    if (!inRun) out.append(' ')
                    inRun = true
                } else {
                    out.append(ch)
                    inRun = false
                }
            }
            val cut = prefixUTF16(jsTrim(out.toString()), MAX_VALUE)
            return cut.ifEmpty { null }
        }
    }
}

/** The relay's issue title (src/body.ts `title`), for the receipt when an older relay sends none. */
object FeedbackTitle {
    private const val MAX_LENGTH = 80

    fun make(message: String, platform: String?, product: String): String {
        val first = message.split("\n").map { jsTrim(it) }.firstOrNull { it.isNotEmpty() } ?: ""
        if (first.isEmpty()) return "Feedback from ${platform ?: product}"
        if (first.length <= MAX_LENGTH) return first
        return prefixUTF16(first, MAX_LENGTH - 1).trimEnd() + "\u2026"
    }
}

/** Builds the meta a report carries from values the platform reads. */
object FeedbackMetaBuilder {
    /**
     * Version and build, the platform and OS version, the device model, the
     * locale, the process's uptime in seconds and an optional route. [extra]
     * values win over the defaults.
     */
    fun build(
        platform: String,
        version: String? = null,
        build: String? = null,
        osVersion: String? = null,
        device: String? = null,
        locale: String? = null,
        uptimeSeconds: Long? = null,
        route: String? = null,
        extra: Map<String, String> = emptyMap(),
    ): FeedbackMeta {
        val values = linkedMapOf("platform" to platform)
        version?.let { values["version"] = it }
        build?.let { values["build"] = it }
        osVersion?.let { values["osVersion"] = it }
        device?.let { values["device"] = it }
        locale?.let { values["locale"] = it }
        uptimeSeconds?.let { values["uptime"] = it.toString() }
        route?.let { values["route"] = it }
        return FeedbackMeta(values + extra)
    }

    /**
     * The device as `Build.MANUFACTURER` and `Build.MODEL`, without repeating the
     * maker when the model already starts with it ("Google Pixel 9", not "Google Google Pixel 9").
     */
    fun deviceName(manufacturer: String, model: String): String {
        val maker = manufacturer.trim()
        val name = model.trim()
        if (maker.isEmpty()) return name
        if (name.lowercase().startsWith(maker.lowercase())) return name
        return "${maker.replaceFirstChar { it.uppercase() }} $name"
    }
}
