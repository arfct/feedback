package com.artifact.feedbackkit

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlin.math.abs

/** Small JSON helpers that keep JavaScript's rules where the relay relies on them. */
internal object JsonText {
    /** Parses JSON text, or null when it isn't JSON. */
    fun parse(text: String): JsonElement? = try {
        Json.parseToJsonElement(text)
    } catch (_: Exception) {
        null
    }

    /** A JSON number, not a Boolean, string or null. */
    fun number(value: JsonElement?): Double? {
        val p = value as? JsonPrimitive ?: return null
        if (p is JsonNull || p.isString || p.booleanOrNull != null) return null
        return p.doubleOrNull
    }

    /** A JSON string's value. */
    fun string(value: JsonElement?): String? {
        val p = value as? JsonPrimitive ?: return null
        return if (p.isString) p.content else null
    }

    /** `String(number)` in JavaScript for the values a form field carries. */
    fun javaScriptString(value: Double): String {
        if (Math.rint(value) == value && abs(value) < 1e15) return value.toLong().toString()
        return value.toString()
    }

    fun quote(value: String): String = JsonPrimitive(value).toString()

    /** An object with its keys sorted, as Swift's `.sortedKeys` writes it. */
    fun sortedObject(values: Map<String, Any>): String =
        values.keys.sorted().joinToString(",", "{", "}") { key ->
            val v = values.getValue(key)
            quote(key) + ":" + when (v) {
                is Double -> javaScriptString(v)
                is Number -> v.toString()
                else -> quote(v.toString())
            }
        }

    fun obj(value: JsonElement?): JsonObject? = value as? JsonObject
    fun array(value: JsonElement?): JsonArray? = value as? JsonArray
}

/** JavaScript's `String.prototype.trim`: whitespace and line terminators. */
internal fun jsTrim(text: String): String = text.trim { it.isWhitespace() || it == '\uFEFF' }

/** The first [count] UTF-16 code units, as JavaScript's `slice(0, count)`. */
internal fun prefixUTF16(text: String, count: Int): String = if (text.length <= count) text else text.substring(0, count)
