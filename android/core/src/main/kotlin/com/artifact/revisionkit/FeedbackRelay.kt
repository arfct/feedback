package com.artifact.revisionkit

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URLEncoder

/** One HTTP request, as the relay client builds it. */
data class FeedbackRequest(
    val method: String,
    val url: String,
    val headers: Map<String, String> = emptyMap(),
    val body: ByteArray? = null,
    val timeoutMillis: Int = 30_000,
) {
    fun header(name: String): String? = headers.entries.firstOrNull { it.key.equals(name, ignoreCase = true) }?.value
}

class FeedbackResponse(val status: Int, val body: ByteArray, val headers: Map<String, String> = emptyMap()) {
    fun header(name: String): String? = headers.entries.firstOrNull { it.key.equals(name, ignoreCase = true) }?.value
}

/** Sends a request and returns the response; HttpURLConnection in the app, a stub in tests. */
fun interface FeedbackTransport {
    suspend fun send(request: FeedbackRequest): FeedbackResponse
}

/** `java.net` on the IO dispatcher. It never sets `Origin`. */
class UrlConnectionTransport : FeedbackTransport {
    override suspend fun send(request: FeedbackRequest): FeedbackResponse = withContext(Dispatchers.IO) {
        val connection = URI(request.url).toURL().openConnection() as HttpURLConnection
        try {
            connection.requestMethod = request.method
            connection.connectTimeout = request.timeoutMillis
            connection.readTimeout = request.timeoutMillis
            connection.instanceFollowRedirects = false
            request.headers.forEach { (k, v) -> connection.setRequestProperty(k, v) }
            request.body?.let {
                connection.doOutput = true
                connection.setFixedLengthStreamingMode(it.size)
                connection.outputStream.use { out -> out.write(it) }
            }
            val status = connection.responseCode
            val stream = if (status >= 400) connection.errorStream else connection.inputStream
            val body = stream?.use { it.readBytes() } ?: ByteArray(0)
            val headers = connection.headerFields.filterKeys { it != null }.mapValues { it.value.joinToString(", ") }
            FeedbackResponse(status, body, headers)
        } finally {
            connection.disconnect()
        }
    }
}

/** The relay's HTTP API for one product. Native apps send no `Origin`, which the relay accepts. */
class FeedbackRelay(
    val product: String,
    val baseUrl: String = DEFAULT_URL,
    private val transport: FeedbackTransport = UrlConnectionTransport(),
) {
    companion object {
        const val DEFAULT_URL = "https://feedback.artifact.com"

        /** Maps the relay's `{ error, message }` answers. */
        internal fun error(response: FeedbackResponse): FeedbackError {
            val obj = JsonText.parse(response.body.toString(Charsets.UTF_8)) as? JsonObject
            val code = JsonText.string(obj?.get("error"))
            val message = JsonText.string(obj?.get("message"))
            return when {
                response.status == 401 && (code == "invalid_token" || code == "no_token") -> FeedbackError.InvalidToken
                response.status == 429 -> FeedbackError.RateLimited(response.header("Retry-After")?.trim()?.toIntOrNull())
                obj == null -> FeedbackError.BadResponse(response.status)
                else -> FeedbackError.Rejected(response.status, code, message)
            }
        }

        internal fun githubError(body: ByteArray): String? {
            val obj = JsonText.parse(body.toString(Charsets.UTF_8)) as? JsonObject
            return JsonText.string(obj?.get("error_description")) ?: JsonText.string(obj?.get("message"))
        }
    }

    /** `GET /v1/settings?product=`: pins or markup. */
    suspend fun settings(): FeedbackSettings {
        val response = perform(FeedbackRequest("GET", url("/v1/settings", mapOf("product" to product)), timeoutMillis = 5_000))
        return FeedbackSettings.from(json(response))
    }

    /** `POST /v1/reports`. A `401` throws [FeedbackError.InvalidToken]; the caller signs out. */
    suspend fun send(report: FeedbackReport, token: String? = null): FeedbackReceipt {
        val form = report.form(product)
        val headers = linkedMapOf("Content-Type" to form.contentType, "Accept" to "application/json")
        token?.let { headers["Authorization"] = "token $it" }
        val response = perform(FeedbackRequest("POST", url("/v1/reports"), headers, form.encoded(), 60_000))
        return FeedbackReceipt.from(json(response)) ?: throw FeedbackError.BadResponse(response.status)
    }

    /** `POST /v1/auth/device`: the code the tester enters at github.com/login/device. */
    suspend fun startDeviceFlow(): FeedbackDeviceCode {
        val response = perform(FeedbackRequest("POST", url("/v1/auth/device")))
        val obj = JsonText.parse(response.body.toString(Charsets.UTF_8)) as? JsonObject
        obj?.let { FeedbackDeviceCode.from(it) }?.let { return it }
        throw FeedbackError.SignInFailed(githubError(response.body) ?: "GitHub sign-in isn't available right now.")
    }

    /** `POST /v1/auth/device/poll` with `{ device_code }`, once. */
    suspend fun pollDeviceFlow(deviceCode: String): FeedbackDevicePoll {
        val body = JsonObject(mapOf("device_code" to JsonPrimitive(deviceCode))).toString().toByteArray()
        // GitHub answers pending polls with 200 or 400 depending on the endpoint; read the body either way.
        val response = exchange(FeedbackRequest("POST", url("/v1/auth/device/poll"), mapOf("Content-Type" to "application/json"), body))
        val obj = JsonText.parse(response.body.toString(Charsets.UTF_8)) as? JsonObject ?: JsonObject(emptyMap())
        JsonText.string(obj["access_token"])?.takeIf { it.isNotEmpty() }?.let { return FeedbackDevicePoll.Token(it) }
        return when (JsonText.string(obj["error"])) {
            "authorization_pending" -> FeedbackDevicePoll.Pending
            "slow_down" -> FeedbackDevicePoll.SlowDown(JsonText.number(obj["interval"])?.toInt())
            "expired_token" -> FeedbackDevicePoll.Expired
            "access_denied" -> FeedbackDevicePoll.Denied
            else -> throw error(response)
        }
    }

    /** `GET /v1/whoami?product=` with the token. */
    suspend fun whoami(token: String): FeedbackIdentity {
        val response = perform(FeedbackRequest("GET", url("/v1/whoami", mapOf("product" to product)), mapOf("Authorization" to "token $token")))
        val obj = json(response)
        val login = JsonText.string(obj["login"]) ?: throw FeedbackError.BadResponse(response.status)
        val canWrite = bool(obj["canWrite"]) ?: throw FeedbackError.BadResponse(response.status)
        return FeedbackIdentity(login, canWrite)
    }

    /** Whether the relay can sign [app] in through the browser. False from relays that predate it. */
    suspend fun offersBrowserSignIn(app: String): Boolean = try {
        bool(json(perform(FeedbackRequest("GET", url("/v1/settings", mapOf("product" to product, "app" to app)), timeoutMillis = 5_000)))["appSignIn"]) ?: false
    } catch (_: FeedbackError) {
        false
    }

    /** `POST /v1/auth/exchange`: the grant for a browser sign-in's code, and the login. */
    suspend fun exchangeCode(code: String, verifier: String): Pair<String, String?> {
        val body = JsonObject(mapOf("code" to JsonPrimitive(code), "verifier" to JsonPrimitive(verifier))).toString().toByteArray()
        val response = perform(FeedbackRequest("POST", url("/v1/auth/exchange"), mapOf("Content-Type" to "application/json"), body))
        val obj = json(response)
        val token = JsonText.string(obj["token"]) ?: throw FeedbackError.BadResponse(response.status)
        return token to JsonText.string(obj["login"])
    }

    /** Ends a browser sign-in at the relay, for every product that shares it. GitHub tokens are left alone. */
    suspend fun endSignIn(token: String) {
        if (!token.startsWith("rvs_")) return
        try {
            perform(FeedbackRequest("POST", url("/v1/auth/signout"), mapOf("Authorization" to "token $token")))
        } catch (_: FeedbackError) {
        }
    }

    // Plumbing

    internal fun url(path: String, query: Map<String, String> = emptyMap()): String {
        val uri = URI(baseUrl)
        val base = (uri.rawPath ?: "").removeSuffix("/")
        val q = if (query.isEmpty()) "" else "?" + query.toSortedMap().entries.joinToString("&") { (k, v) ->
            enc(k) + "=" + enc(v)
        }
        val port = if (uri.port >= 0) ":${uri.port}" else ""
        return "${uri.scheme}://${uri.host}$port$base$path$q"
    }

    private fun enc(v: String) = URLEncoder.encode(v, "UTF-8").replace("+", "%20")

    private suspend fun exchange(request: FeedbackRequest): FeedbackResponse = try {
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

    private suspend fun perform(request: FeedbackRequest): FeedbackResponse {
        val response = exchange(request)
        if (response.status !in 200..299) throw error(response)
        return response
    }

    private fun json(response: FeedbackResponse): JsonObject =
        JsonText.parse(response.body.toString(Charsets.UTF_8)) as? JsonObject ?: throw FeedbackError.BadResponse(response.status)
}
