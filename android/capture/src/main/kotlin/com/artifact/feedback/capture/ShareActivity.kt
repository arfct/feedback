package com.artifact.feedback.capture

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.lifecycleScope
import com.artifact.revisionkit.FeedbackAnnotator
import com.artifact.revisionkit.FeedbackAnnotatorReport
import com.artifact.revisionkit.FeedbackError
import com.artifact.revisionkit.FeedbackLimits
import com.artifact.revisionkit.FeedbackReceipt
import com.artifact.revisionkit.FeedbackReportOptions
import com.artifact.revisionkit.v2.CapturedShot
import com.artifact.revisionkit.v2.EnvelopeUpload
import com.artifact.revisionkit.v2.ProductOrder
import com.artifact.revisionkit.v2.ReportAttempts
import com.artifact.revisionkit.v2.SystemCaptureReport
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.time.Instant

/**
 * One report: the shared images (or the tile's capture) in the kit's sheet,
 * whose send step has the app, the destination and the sign-in. Sends
 * `POST /v2/reports`, unless the destination is on this phone.
 */
class ShareActivity : ComponentActivity() {
    sealed interface Stage {
        data object Loading : Stage
        data class Annotate(val options: FeedbackReportOptions) : Stage
        data class Failed(val message: String) : Stage
    }

    private var stage by mutableStateOf<Stage>(Stage.Loading)
    private var bitmaps by mutableStateOf<List<Bitmap>>(emptyList())
    /** Known only for the tile's capture; a shared image's time isn't. */
    private var capturedAt: Long? = null

    /** A retry of the same content resends the same report, id included (the relay's idempotency key). */
    private val attempts = ReportAttempts()

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContent { MaterialTheme { Screen() } }
        lifecycleScope.launch { load(intent) }
    }

    private suspend fun load(intent: Intent) {
        val sharing = sharingPackage()
        val capture = intent.getStringExtra(EXTRA_CAPTURE)?.let(::File)
        val uris = if (capture != null) emptyList() else sharedUris(intent)
        Log.i(TAG, "share action=${intent.action} uris=${uris.size} capture=${capture != null} referrer=${sharing ?: "-"}")
        val decoded = withContext(Dispatchers.IO) {
            if (capture != null) listOfNotNull(BitmapFactory.decodeFile(capture.path))
            else uris.take(FeedbackLimits.MAX_SCREENSHOTS).mapNotNull { decode(it) }
        }
        if (capture != null) capturedAt = capture.lastModified()
        val dropped = maxOf(0, uris.size - FeedbackLimits.MAX_SCREENSHOTS)
        bitmaps = decoded
        Log.i(TAG, "loaded images=${decoded.size} sizes=${decoded.joinToString { "${it.width}x${it.height}" }} dropped=$dropped")
        if (decoded.isEmpty()) {
            stage = Stage.Failed("No image could be read from what was shared.")
            return
        }
        val detected = sharing?.let { withContext(Dispatchers.IO) { InstalledApps.describe(this@ShareActivity, it) } }
        val kept = FeedbackLimits.MAX_SCREENSHOTS
        stage = Stage.Annotate(
            FeedbackReportOptions(
                detected = detected,
                local = localDelivery(this),
                listApps = { InstalledApps.launcher(this) },
                listProducts = { token -> ProductOrder.sort(captureApp.relayV2.products(token), captureApp.recent) },
                resolveProducts = { packageName, token -> captureApp.relayV2.resolve(packageName, token) },
                remembered = captureApp::lastDestination,
                onDelivered = captureApp::used,
                note = if (dropped > 0) "${uris.size} images shared. A report holds $kept, so the first $kept are kept." else null,
            ),
        )
    }

    /** The kit's sheet hands over the encoded screenshots and comments; this builds the version 2 envelope and sends it. */
    private suspend fun send(sheet: FeedbackAnnotatorReport): FeedbackReceipt {
        val destination = sheet.destination ?: throw FeedbackError.InvalidReport("Choose a destination.")
        val report = sheet.report
        val shots = report.images.mapIndexed { i, image ->
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(image.data, 0, image.data.size, bounds)
            CapturedShot(
                data = image.data, mediaType = image.mimeType, width = bounds.outWidth, height = bounds.outHeight,
                burned = sheet.markedUp.getOrElse(i) { false }, capturedAt = capturedAt?.let(Instant::ofEpochMilli),
            )
        }
        val (envelope, parts) = attempts.resolve(
            SystemCaptureReport.build(
                id = SystemCaptureReport.newId(), product = destination.product, createdAt = Instant.now(), clientVersion = BuildConfig.VERSION_NAME,
                message = report.message, shots = shots, comments = report.comments, device = captureApp.device(),
                app = sheet.app, destination = destination.adapter,
            ),
        )
        val receipt = try {
            captureApp.relayV2.send(EnvelopeUpload(envelope, parts), captureApp.tokens.token())
        } catch (e: FeedbackError) {
            Log.e(TAG, "send failed: $e")
            throw e
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.e(TAG, "send failed", e)
            throw FeedbackError.Network(e.toString())
        }
        Log.i(TAG, "sent id=${envelope.id} product=${destination.product} destination=${destination.adapter ?: "all"} number=${receipt.number} replayed=${receipt.replayed} attachments=${parts.size} annotations=${envelope.annotations.size} url=${receipt.primaryUrl ?: "-"}")
        val url = receipt.primaryUrl
        return FeedbackReceipt(issue = url, number = receipt.number, filer = if (url == null) "inbox" else "relay", entry = receipt.id)
    }

    @Composable
    private fun Screen() {
        when (val s = stage) {
            is Stage.Annotate -> Box(Modifier.fillMaxSize().background(Color(0xFF1C1C1E))) {
                FeedbackAnnotator(
                    bitmaps = bitmaps,
                    relay = captureApp.relay(),
                    tokens = captureApp.tokens,
                    send = ::send,
                    onClose = { finish() },
                    openUrl = ::open,
                    window = window,
                    capturedAt = capturedAt ?: System.currentTimeMillis(),
                    options = s.options,
                )
            }
            else -> Column(
                Modifier
                    .fillMaxSize()
                    .background(MaterialTheme.colorScheme.background)
                    .windowInsetsPadding(WindowInsets.safeDrawing)
                    .verticalScroll(rememberScrollState())
                    .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Text("Send feedback", fontSize = 24.sp, fontWeight = FontWeight.SemiBold)
                when (s) {
                    Stage.Loading -> CircularProgressIndicator()
                    is Stage.Failed -> {
                        Text(s.message, color = MaterialTheme.colorScheme.error)
                        Button(onClick = { finish() }) { Text("Close") }
                    }
                    is Stage.Annotate -> Unit
                }
            }
        }
    }

    private fun open(url: String) {
        runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
    }

    private fun sharedUris(intent: Intent): List<Uri> {
        val out = LinkedHashSet<Uri>()
        when (intent.action) {
            Intent.ACTION_SEND -> streamExtra(intent)?.let(out::add)
            Intent.ACTION_SEND_MULTIPLE -> streamList(intent).forEach(out::add)
        }
        intent.clipData?.let { clip -> for (i in 0 until clip.itemCount) clip.getItemAt(i).uri?.let(out::add) }
        return out.toList()
    }

    @Suppress("DEPRECATION")
    private fun streamExtra(intent: Intent): Uri? =
        if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java) else intent.getParcelableExtra(Intent.EXTRA_STREAM)

    @Suppress("DEPRECATION")
    private fun streamList(intent: Intent): List<Uri> =
        (if (Build.VERSION.SDK_INT >= 33) intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java) else intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM))
            ?.filterNotNull() ?: emptyList()

    /** A software bitmap (the sheet draws and encodes it), no side longer than 4096 pixels. */
    private fun decode(uri: Uri): Bitmap? = try {
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(contentResolver, uri)) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            val side = maxOf(info.size.width, info.size.height)
            if (side > MAX_SIDE) {
                val scale = MAX_SIDE.toDouble() / side
                decoder.setTargetSize((info.size.width * scale).toInt(), (info.size.height * scale).toInt())
            }
        }
    } catch (e: Exception) {
        Log.e(TAG, "could not read $uri: $e")
        null
    }

    /**
     * The package that shared, when the share names one the app can read.
     * The chooser, the system UI and this app don't count.
     */
    private fun sharingPackage(): String? {
        val ref = referrer ?: return null
        if (ref.scheme != "android-app") return null
        val pkg = ref.host ?: return null
        return pkg.takeUnless { it == packageName || it in NOT_A_SURFACE }
    }

    companion object {
        const val EXTRA_CAPTURE = "com.artifact.feedback.capture.CAPTURE_FILE"
        private const val MAX_SIDE = 4096

        /** Apps that pass on pictures of other apps: the system's own, file managers and galleries. */
        private val NOT_A_SURFACE = setOf(
            "android", "com.android.systemui", "com.android.intentresolver", "com.android.shell",
            "com.android.documentsui", "com.google.android.documentsui", "com.google.android.apps.nbu.files",
            "com.google.android.apps.photos", "com.android.gallery3d", "com.sec.android.gallery3d", "com.sec.android.app.myfiles",
        )
    }
}
