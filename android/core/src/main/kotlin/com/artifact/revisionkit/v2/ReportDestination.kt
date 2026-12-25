package com.artifact.revisionkit.v2

/** Where a report goes: a relay product, or somewhere on this device. */
sealed interface ReportDestination {
    /** [adapter] is one of the product's configured destinations, such as `github`; null sends to all of them. */
    data class Relay(val product: String, val adapter: String? = null) : ReportDestination

    /** The images, drawings included, through the system share sheet. No relay request. */
    data object Share : ReportDestination

    /** The images, drawings included, in the photo library. No relay request. */
    data object SaveToPhotos : ReportDestination

    val isLocal: Boolean get() = this !is Relay

    /** Without the product's list of destinations, a product reads as its name alone. */
    val title: String
        get() = when (this) {
            is Relay -> if (adapter == null) product else "$product: ${adapterName(adapter)}"
            Share -> "Share…"
            SaveToPhotos -> "Save to Photos"
        }

    /** A line of text to keep in settings; [decode] reads it back. */
    fun encoded(): String = when (this) {
        is Relay -> if (adapter == null) "relay:$product" else "relay:$product/$adapter"
        Share -> "share"
        SaveToPhotos -> "photos"
    }

    companion object {
        val local: List<ReportDestination> = listOf(Share, SaveToPhotos)

        fun decode(text: String?): ReportDestination? = when {
            text == null -> null
            text == "share" -> Share
            text == "photos" -> SaveToPhotos
            text.startsWith("relay:") -> {
                val parts = text.removePrefix("relay:").split("/", limit = 2)
                if (parts.any { it.isEmpty() }) null else Relay(parts[0], parts.getOrNull(1))
            }
            else -> null
        }

        /** `github` as GitHub; a name this version doesn't know is capitalized. */
        fun adapterName(adapter: String): String = when (adapter) {
            "github" -> "GitHub"
            "inbox" -> "Relay inbox"
            else -> adapter.replaceFirstChar { it.uppercaseChar() }
        }
    }
}

/** The product alone and, when it has several destinations, each of them as its own choice. */
val ProductAccess.choices: List<ReportDestination.Relay>
    get() = listOf(ReportDestination.Relay(name)) +
        if (destinations.size > 1) destinations.map { ReportDestination.Relay(name, it) } else emptyList()

/** An app a report can be about. */
data class ReportedApp(val packageName: String, val name: String? = null, val version: String? = null, val build: String? = null) {
    val title: String get() = name ?: packageName
}

/**
 * The send step's two choices. They are independent: an app may suggest a
 * destination, but never replaces one the person [picked].
 */
data class ReportChoices(
    val app: ReportedApp? = null,
    val destination: ReportDestination? = null,
    /** The person chose the destination, so no suggestion replaces it. */
    val picked: Boolean = false,
) {
    /** Another app, or null for None. [remembered] is the destination last used for it. */
    fun choosing(app: ReportedApp?, remembered: ReportDestination?): ReportChoices =
        if (picked) copy(app = app) else copy(app = app, destination = remembered)

    fun choosing(destination: ReportDestination): ReportChoices = copy(destination = destination, picked = true)

    /**
     * Checks a relay destination against the products the relay lists. One it
     * no longer lists would be refused, so it is cleared. An adapter is never
     * widened to all of its product's destinations, unless it is the only one.
     */
    fun listed(products: List<ProductAccess>): ReportChoices {
        val relay = destination as? ReportDestination.Relay ?: return this
        val product = products.firstOrNull { it.name == relay.product } ?: return copy(destination = null, picked = false)
        val adapter = relay.adapter ?: return this
        return when {
            product.destinations == listOf(adapter) -> copy(destination = ReportDestination.Relay(product.name))
            adapter in product.destinations -> this
            else -> copy(destination = null, picked = false)
        }
    }

    /** The products set up for [packageName]: a single match is suggested when nothing else is. */
    fun resolved(packageName: String, matches: List<String>): ReportChoices =
        if (picked || destination != null || app?.packageName != packageName || matches.size != 1) this
        else copy(destination = ReportDestination.Relay(matches[0]))
}

/**
 * Keeps a report's id across retries. The relay compares the whole envelope,
 * `createdAt` included, when it sees an id again, so a retry of the same
 * content resends the first attempt unchanged. Other content, such as another
 * app or destination, is a new report with its own id.
 */
class ReportAttempts {
    private val sent = mutableListOf<Pair<ReportEnvelope, List<AttachmentPart>>>()

    /** The earlier attempt with [report]'s content, or [report] itself, kept for next time. */
    fun resolve(report: Pair<ReportEnvelope, List<AttachmentPart>>): Pair<ReportEnvelope, List<AttachmentPart>> {
        sent.firstOrNull { content(it.first) == content(report.first) && same(it.second, report.second) }?.let { return it }
        sent += report
        return report
    }

    /** The envelope without what may differ between two attempts at one report. */
    private fun content(e: ReportEnvelope) = e.copy(id = "", createdAt = java.time.Instant.EPOCH, context = e.context?.copy(device = null))

    private fun same(a: List<AttachmentPart>, b: List<AttachmentPart>) =
        a.size == b.size && a.indices.all { a[it].id == b[it].id && a[it].mediaType == b[it].mediaType && a[it].data.contentEquals(b[it].data) }
}
