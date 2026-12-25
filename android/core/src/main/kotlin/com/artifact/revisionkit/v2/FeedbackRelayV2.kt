package com.artifact.revisionkit.v2

import com.artifact.revisionkit.FeedbackError
import com.artifact.revisionkit.FeedbackRelay
import com.artifact.revisionkit.FeedbackRequest
import com.artifact.revisionkit.FeedbackResponse
import com.artifact.revisionkit.FeedbackTransport
import com.artifact.revisionkit.UrlConnectionTransport
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.intOrNull
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.URI
import java.net.URLEncoder
import java.util.UUID

/** The `POST /v2/reports` body: a `report` part with the envelope, then one part per attachment. */
class EnvelopeUpload(
    val envelope: ReportEnvelope,
    val parts: List<AttachmentPart>,
    val boundary: String = "RevisionKit-${UUID.randomUUID().toString().uppercase()}",
) {
    val contentType: String get() = "multipart/form-data; boundary=$boundary"

    /** Checks the envelope's rules and that every listed attachment has its part and nothing else rides along. */
    fun check() {
        EnvelopeRules.check(envelope)
        val listed = envelope.attachments.map { it.id }.toSet()
        val sent = parts.map { it.id }.toSet()
        if (listed != sent || parts.size != sent.size) throw FeedbackError.InvalidReport("Every attachment needs exactly one part.")
        if (parts.sumOf { it.data.size } > EnvelopeRules.MAX_REQUEST_BYTES) throw FeedbackError.ImageTooLarge
    }

    fun encoded(): ByteArray {
        val out = ByteArrayOutputStream()
        fun part(name: String, filename: String?, type: String, data: ByteArray) {
            val head = StringBuilder("--$boundary\r\nContent-Disposition: form-data; name=\"$name\"")
            filename?.let { head.append("; filename=\"$it\"") }
            head.append("\r\nContent-Type: $type\r\n\r\n")
            out.write(head.toString().toByteArray(Charsets.UTF_8))
            out.write(data)
            out.write("\r\n".toByteArray())
        }
        part("report", null, "application/json", envelope.encoded().toByteArray(Charsets.UTF_8))
        for (p in parts) part(p.id, p.filename, p.mediaType, p.data)
        out.write("--$boundary--\r\n".toByteArray())
        return out.toByteArray()
    }
}

/** One delivery in a receipt: the adapter, its state and, once delivered, the external record's URL. */
data class ReportDelivery(val adapter: String, val state: String, val url: String? = null)

/** What `POST /v2/reports` answers: 201, or 200 with [replayed] for a retry of the same id. */
data class ReportReceipt(
    val id: String,
    val number: Int,
    val status: String,
    val statusUrl: String? = null,
    val deliveries: List<ReportDelivery> = emptyList(),
    val replayed: Boolean = false,
) {
    /** The first delivered record with a URL, such as the GitHub issue. */
    val primaryUrl: String? get() = deliveries.firstOrNull { it.state == "delivered" && it.url != null }?.url

    companion object {
        fun decode(text: String): ReportReceipt? = (parse(text) as? JsonObject)?.let(::from)

        internal fun from(obj: JsonObject): ReportReceipt? {
            val id = string(obj["id"]) ?: return null
            val number = (obj["number"] as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull ?: return null
            val deliveries = (obj["deliveries"] as? JsonArray).orEmpty().mapNotNull { d ->
                val o = d as? JsonObject ?: return@mapNotNull null
                ReportDelivery(string(o["adapter"]) ?: return@mapNotNull null, string(o["state"]) ?: "pending", string(o["url"]))
            }
            return ReportReceipt(
                id, number, string(obj["status"]) ?: "new", string(obj["statusUrl"]), deliveries,
                (obj["replayed"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: false,
            )
        }
    }
}

/** A product the signed-in person can read, from `GET /v2/products`. */
data class ProductAccess(
    val name: String,
    val repo: String? = null,
    val canPush: Boolean = false,
    /** The adapter names a report can go to, in order. Empty from a relay that doesn't list them. */
    val destinations: List<String> = emptyList(),
) {
    companion object {
        /**
         * Reads `{ "products": [...] }` or a bare array. Each item is a name, or an object
         * naming it as `product`, `name` or `id`, with optional `repo`, `canPush` and `destinations`.
         */
        fun decodeList(text: String): List<ProductAccess>? {
            val root = parse(text) ?: return null
            val items = (root as? JsonArray) ?: ((root as? JsonObject)?.get("products") as? JsonArray) ?: return null
            return items.mapNotNull { item ->
                when (item) {
                    is JsonPrimitive -> if (item.isString) ProductAccess(item.content) else null
                    is JsonObject -> {
                        val name = string(item["product"]) ?: string(item["name"]) ?: string(item["id"]) ?: return@mapNotNull null
                        ProductAccess(
                            name, string(item["repo"]), (item["canPush"] as? JsonPrimitive)?.booleanOrNull ?: false,
                            (item["destinations"] as? JsonArray).orEmpty().mapNotNull { string(it) }.distinct(),
                        )
                    }
                    else -> null
                }
            }.distinctBy { it.name }
        }
    }
}

/** Orders products for the picker: the ones used most recently first, then the rest by name. */
object ProductOrder {
    fun sort(products: List<ProductAccess>, recent: List<String>): List<ProductAccess> {
        val rank = recent.withIndex().associate { it.value to it.index }
        return products.sortedWith(compareBy<ProductAccess> { rank[it.name] ?: Int.MAX_VALUE }.thenBy { it.name })
    }

    /** [recent] with [used] moved to the front, at most [keep] long. */
    fun remember(recent: List<String>, used: String, keep: Int = 10): List<String> = (listOf(used) + recent.filter { it != used }).take(keep)
}

/** The relay's version 2 endpoints that a system client uses. It never sets `Origin`. */
class FeedbackRelayV2(
    val baseUrl: String = FeedbackRelay.DEFAULT_URL,
    private val transport: FeedbackTransport = UrlConnectionTransport(),
) {
    /**
     * `POST /v2/reports`. A system client must send the GitHub token (Settled 8).
     * Retrying with the same envelope id is safe: the relay answers with the first receipt.
     */
    suspend fun send(upload: EnvelopeUpload, token: String?): ReportReceipt {
        upload.check()
        val headers = linkedMapOf("Content-Type" to upload.contentType, "Accept" to "application/json")
        token?.let { headers["Authorization"] = "token $it" }
        val response = perform(FeedbackRequest("POST", url("/v2/reports"), headers, upload.encoded(), 60_000))
        return ReportReceipt.decode(response.body.toString(Charsets.UTF_8)) ?: throw FeedbackError.BadResponse(response.status)
    }

    /** `GET /v2/products`: the products the token's login can read. */
    suspend fun products(token: String): List<ProductAccess> {
        val response = perform(FeedbackRequest("GET", url("/v2/products"), mapOf("Authorization" to "token $token", "Accept" to "application/json")))
        return ProductAccess.decodeList(response.body.toString(Charsets.UTF_8)) ?: throw FeedbackError.BadResponse(response.status)
    }

    /** `GET /v2/products/resolve?package=`: product names whose configured surfaces name this package. */
    suspend fun resolve(packageName: String, token: String): List<String> {
        val response = perform(FeedbackRequest("GET", url("/v2/products/resolve", mapOf("package" to packageName)), mapOf("Authorization" to "token $token")))
        return ProductAccess.decodeList(response.body.toString(Charsets.UTF_8))?.map { it.name } ?: throw FeedbackError.BadResponse(response.status)
    }

    internal fun url(path: String, query: Map<String, String> = emptyMap()): String {
        val base = baseUrl.trimEnd('/')
        URI(base) // Throws on a malformed relay URL before anything is sent.
        val q = if (query.isEmpty()) "" else "?" + query.toSortedMap().entries.joinToString("&") { (k, v) -> enc(k) + "=" + enc(v) }
        return base + path + q
    }

    private fun enc(v: String) = URLEncoder.encode(v, "UTF-8").replace("+", "%20")

    private suspend fun perform(request: FeedbackRequest): FeedbackResponse {
        val response = try {
            transport.send(request)
        } catch (e: CancellationException) {
            throw e
        } catch (e: FeedbackError) {
            throw e
        } catch (e: IOException) {
            throw FeedbackError.Network(e.message ?: e.toString())
        } catch (e: Exception) {
            throw FeedbackError.Network(e.message ?: e.toString())
        }
        if (response.status !in 200..299) throw FeedbackRelay.error(response)
        return response
    }
}

private fun parse(text: String): JsonElement? = try { Json.parseToJsonElement(text) } catch (_: Exception) { null }

private fun string(value: JsonElement?): String? = (value as? JsonPrimitive)?.takeIf { it.isString }?.content
