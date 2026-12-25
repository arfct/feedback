package com.artifact.revisionkit.v2

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.time.Instant
import java.time.temporal.ChronoUnit

/**
 * A version 2 report: `schema/report.v2.schema.json`. Optional values that are
 * null are left out of the JSON, so [json] writes only what the schema allows.
 */
data class ReportEnvelope(
    /** A lowercase UUID, generated once per report. The relay treats it as the idempotency key. */
    val id: String,
    val product: String,
    val createdAt: Instant,
    val client: ReportClient,
    val message: String? = null,
    val kind: ReportKind? = null,
    val reporter: ReportReporter? = null,
    val routing: ReportRouting? = null,
    val attachments: List<ReportAttachment> = emptyList(),
    val annotations: List<ReportAnnotation> = emptyList(),
    val context: ReportContext? = null,
) {
    /** The envelope as JSON, the `report` part of `POST /v2/reports`. */
    fun json(): JsonObject = obj(
        "schema" to str(SCHEMA),
        "id" to str(id),
        "product" to str(product),
        // Whole seconds, as the fixtures write it: 2026-12-19T18:31:40Z.
        "createdAt" to str(createdAt.truncatedTo(ChronoUnit.SECONDS).toString()),
        "kind" to kind?.let { str(it.raw) },
        "message" to message?.let(::str),
        "client" to client.json(),
        "reporter" to reporter?.json(),
        "routing" to routing?.json(),
        "attachments" to attachments.takeIf { it.isNotEmpty() }?.let { list -> JsonArray(list.map { it.json() }) },
        "annotations" to annotations.takeIf { it.isNotEmpty() }?.let { list -> JsonArray(list.map { it.json() }) },
        "context" to context?.json()?.takeIf { it.isNotEmpty() },
    )

    /** The JSON text, keys in the order above. */
    fun encoded(): String = json().toString()

    companion object {
        const val SCHEMA = "feedback.report/2"
    }
}

enum class ReportKind(val raw: String) { Bug("bug"), Idea("idea"), Question("question"), Praise("praise"), Other("other") }

enum class ClientKind(val raw: String) { Widget("widget"), Sdk("sdk"), Extension("extension"), System("system"), Api("api"), Agent("agent") }

data class ReportClient(val name: String, val version: String, val kind: ClientKind) {
    fun json() = obj("name" to str(name), "version" to str(version), "kind" to str(kind.raw))
}

data class ReportReporter(val name: String? = null, val notify: Notify? = null) {
    enum class Notify(val raw: String) { None("none"), Status("status"), GitHub("github") }

    fun json() = obj("name" to name?.let(::str), "notify" to notify?.let { str(it.raw) })
}

data class ReportRouting(
    val assign: Boolean? = null,
    val labels: List<String> = emptyList(),
    /** One of the product's destinations, by adapter name. Null sends to all of them. */
    val destination: String? = null,
) {
    fun json() = obj(
        "assign" to assign?.let { JsonPrimitive(it) },
        "destination" to destination?.let(::str),
        "labels" to labels.takeIf { it.isNotEmpty() }?.let { l -> JsonArray(l.map(::str)) },
    )
}

/** Width and height in pixels; [scale] is the display density, when it's known. */
data class ReportSize(val width: Double, val height: Double, val scale: Double? = null) {
    constructor(width: Int, height: Int, scale: Double? = null) : this(width.toDouble(), height.toDouble(), scale)

    fun json() = obj("width" to num(width), "height" to num(height), "scale" to scale?.let(::num))
}

enum class AttachmentType(val raw: String) {
    Screenshot("screenshot"), Image("image"), Video("video"), Audio("audio"), Log("log"), Har("har"), Hierarchy("hierarchy"), File("file"),
}

enum class Markup(val raw: String) {
    /** Nothing drawn on the image. */
    None("none"),
    /** Pen, box and redaction are drawn into the pixels. */
    Burned("burned"),
}

/** One attachment's description. Its bytes travel as the multipart part named [id]. */
data class ReportAttachment(
    val id: String,
    val type: AttachmentType,
    val mediaType: String,
    val bytes: Int? = null,
    val sha256: String? = null,
    val size: ReportSize? = null,
    val route: String? = null,
    val capturedAt: Instant? = null,
    val label: String? = null,
    val markup: Markup? = null,
) {
    fun json() = obj(
        "id" to str(id),
        "type" to str(type.raw),
        "mediaType" to str(mediaType),
        "bytes" to bytes?.let { JsonPrimitive(it) },
        "sha256" to sha256?.let(::str),
        "size" to size?.json(),
        "route" to route?.let(::str),
        "capturedAt" to capturedAt?.let { str(it.truncatedTo(ChronoUnit.SECONDS).toString()) },
        "label" to label?.let(::str),
        "markup" to markup?.let { str(it.raw) },
    )
}

/** What an annotation points at, in terms a coding agent can search a repository for. */
data class ReportTarget(
    val selector: String? = null,
    val path: String? = null,
    val role: String? = null,
    val name: String? = null,
    val identifier: String? = null,
    val text: String? = null,
    val component: String? = null,
    val source: String? = null,
) {
    fun json() = obj(
        "selector" to selector?.let(::str), "path" to path?.let(::str), "role" to role?.let(::str),
        "name" to name?.let(::str), "identifier" to identifier?.let(::str), "text" to text?.let(::str),
        "component" to component?.let(::str), "source" to source?.let(::str),
    )
}

/** A numbered comment on one attachment. Coordinates are fractions of the image, 0 to 1, four places. */
data class ReportAnnotation(
    val attachment: String,
    val x: Double,
    val y: Double,
    val w: Double? = null,
    val h: Double? = null,
    val text: String? = null,
    val target: ReportTarget? = null,
) {
    fun json() = obj(
        "attachment" to str(attachment),
        "x" to num(x), "y" to num(y),
        "w" to w?.let(::num), "h" to h?.let(::num),
        "text" to text?.let(::str),
        "target" to target?.json()?.takeIf { it.isNotEmpty() },
    )
}

enum class SurfaceKind(val raw: String) { App("app"), Web("web"), System("system") }

data class ReportSurface(
    val kind: SurfaceKind,
    val origin: String? = null,
    val bundleId: String? = null,
    val packageName: String? = null,
    val appName: String? = null,
    val windowTitle: String? = null,
) {
    fun json() = obj(
        "kind" to str(kind.raw), "origin" to origin?.let(::str), "bundleId" to bundleId?.let(::str),
        "package" to packageName?.let(::str), "appName" to appName?.let(::str), "windowTitle" to windowTitle?.let(::str),
    )
}

enum class Channel(val raw: String) { Dev("dev"), Preview("preview"), Beta("beta"), Production("production") }

/** The build of the product reported on. */
data class ReportApp(
    val id: String? = null,
    val version: String? = null,
    val build: String? = null,
    val sha: String? = null,
    val branch: String? = null,
    val channel: Channel? = null,
    val iteration: String? = null,
    val previewUrl: String? = null,
) {
    fun json() = obj(
        "id" to id?.let(::str), "version" to version?.let(::str), "build" to build?.let(::str), "sha" to sha?.let(::str),
        "branch" to branch?.let(::str), "channel" to channel?.let { str(it.raw) }, "iteration" to iteration?.let(::str),
        "previewUrl" to previewUrl?.let(::str),
    )
}

enum class Platform(val raw: String) {
    IOS("ios"), Android("android"), MacOS("macos"), Windows("windows"), Linux("linux"), Web("web"), Other("other"),
}

enum class Appearance(val raw: String) { Light("light"), Dark("dark") }

data class ReportDevice(
    val platform: Platform? = null,
    val osVersion: String? = null,
    val model: String? = null,
    val userAgent: String? = null,
    val locale: String? = null,
    val timezone: String? = null,
    val screen: ReportSize? = null,
    val appearance: Appearance? = null,
) {
    fun json() = obj(
        "platform" to platform?.let { str(it.raw) }, "osVersion" to osVersion?.let(::str), "model" to model?.let(::str),
        "userAgent" to userAgent?.let(::str), "locale" to locale?.let(::str), "timezone" to timezone?.let(::str),
        "screen" to screen?.json(), "appearance" to appearance?.let { str(it.raw) },
    )
}

data class ReportPage(val url: String? = null, val route: String? = null, val title: String? = null, val viewport: ReportSize? = null) {
    fun json() = obj("url" to url?.let(::str), "route" to route?.let(::str), "title" to title?.let(::str), "viewport" to viewport?.json())
}

/**
 * The captured context. A system client fills [surface] (kind `system`) and
 * [device]. [custom] holds up to 20 scalar values (String, Number or Boolean).
 */
data class ReportContext(
    val app: ReportApp? = null,
    val surface: ReportSurface? = null,
    val page: ReportPage? = null,
    val device: ReportDevice? = null,
    /** Seconds since launch, `session.uptime`. */
    val uptime: Double? = null,
    val custom: Map<String, Any> = emptyMap(),
) {
    fun json() = obj(
        "app" to app?.json()?.takeIf { it.isNotEmpty() },
        "surface" to surface?.json(),
        "page" to page?.json()?.takeIf { it.isNotEmpty() },
        "device" to device?.json()?.takeIf { it.isNotEmpty() },
        "session" to uptime?.let { obj("uptime" to num(it)) },
        "custom" to custom.takeIf { it.isNotEmpty() }?.let { values ->
            JsonObject(values.mapValues { (_, v) -> when (v) {
                is Boolean -> JsonPrimitive(v)
                is Number -> num(v.toDouble())
                else -> str(v.toString())
            } })
        },
    )
}

// JSON helpers: nulls are left out, whole numbers are written without a fraction.

internal fun obj(vararg pairs: Pair<String, JsonElement?>): JsonObject {
    val map = LinkedHashMap<String, JsonElement>()
    for ((k, v) in pairs) if (v != null) map[k] = v
    return JsonObject(map)
}

internal fun str(value: String) = JsonPrimitive(value)

internal fun num(value: Double): JsonPrimitive =
    if (value == Math.rint(value) && kotlin.math.abs(value) < 1e15) JsonPrimitive(value.toLong()) else JsonPrimitive(value)
