package com.artifact.feedbackkit

import android.graphics.Bitmap
import android.util.Log
import android.view.Window
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The sheet's state across its steps: edit, confirm, sent. */
@OptIn(FeedbackDebugApi::class)
internal class FeedbackSheetModel(
    val screenshot: Bitmap,
    val relay: FeedbackRelay,
    val tokens: FeedbackTokenStore,
    val route: String?,
    /** The display's corner radius in pixels, at full size. */
    val cornerRadius: Float = 0f,
    val script: FeedbackDebugScript? = null,
    val meta: () -> FeedbackMeta = { FeedbackMeta(mapOf("platform" to "Android")) },
    val openUrl: (String) -> Unit = {},
) {
    sealed interface Step {
        data object Edit : Step
        data object Confirm : Step
        data class Sent(val receipt: FeedbackReceipt) : Step
    }

    sealed interface SignIn {
        data object Idle : SignIn
        data object Starting : SignIn
        data class Code(val code: FeedbackDeviceCode) : SignIn
        data class Failed(val message: String) : SignIn
    }

    var draft by mutableStateOf(FeedbackDraft())
    var step by mutableStateOf<Step>(Step.Edit)
    var mode by mutableStateOf(FeedbackReviewMode.Pins)
    var sending by mutableStateOf(false)
    var error by mutableStateOf<String?>(null)
    var login by mutableStateOf(if (tokens.token() == null) null else tokens.login())
    var signIn by mutableStateOf<SignIn>(SignIn.Idle)
    var onClose: () -> Unit = {}
    var window: Window? = null

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var signInJob: Job? = null

    /** Copies the draft, changes the copy and publishes it, so Compose sees the change. */
    fun <T> edit(block: FeedbackDraft.() -> T): T {
        val copy = draft.copy()
        val result = copy.block()
        draft = copy
        return result
    }

    /** The corner radius in pixels for the screenshot drawn [drawnWidth] pixels wide. */
    fun corner(drawnWidth: Float): Float =
        DisplayCorner.scaled(cornerRadius.toDouble(), drawnWidth.toDouble(), screenshot.width.toDouble()).toFloat()

    val signedIn: Boolean get() = login != null

    /** Runs once the sheet is on screen. */
    suspend fun start() {
        script?.let { run(it) }
        if (script?.mode != null) return
        try {
            val settings = relay.settings()
            mode = settings.reviewMode
            if (mode == FeedbackReviewMode.Markup && draft.comments.isEmpty() && draft.markup.isEmpty()) {
                edit { tool = FeedbackDraft.Tool.Draw(FeedbackMarkup.Tool.Pen) }
            }
        } catch (e: FeedbackError) {
            Log.i(TAG, "settings unavailable: ${e.description}")
        }
        val token = tokens.token()
        if (token != null && login == null) {
            try {
                val me = relay.whoami(token)
                tokens.save(token, me.login)
                login = me.login
            } catch (_: FeedbackError) {
            }
        }
    }

    private suspend fun run(script: FeedbackDebugScript) {
        script.mode?.let { m ->
            mode = m
            edit { tool = if (m == FeedbackReviewMode.Markup) FeedbackDraft.Tool.Draw(FeedbackMarkup.Tool.Pen) else FeedbackDraft.Tool.Comment }
        }
        script.draft?.let { preset ->
            val tool = draft.tool
            draft = preset.copy().also { if (it.tool == FeedbackDraft.Tool.Comment) it.tool = tool }
        }
        script.message?.let { m -> edit { message = m } }
        if (script.sampleSignIn) {
            signIn = SignIn.Code(FeedbackDeviceCode("sample", "WDJB-MJHT", "https://github.com/login/device", 5, 900))
        }
        script.receipt?.let { r ->
            Log.i(TAG, "debug script sent number=${r.number} as=${r.filer}")
            step = Step.Sent(r)
            return
        }
        Log.i(TAG, "debug script comments=${draft.comments.size} markup=${draft.markup.size} mode=${mode.raw} signIn=${script.sampleSignIn} autoSend=${script.autoSend}")
        if (script.step == FeedbackDebugScript.Step.Confirm || script.autoSend) {
            if (script.autoSend) delay(1500)
            goToConfirm()
        }
        if (script.autoSend) {
            delay(1500)
            sendNow()
        }
    }

    // Steps

    fun goToConfirm() {
        if (!edit { prepareToSend() }) return
        error = null
        step = Step.Confirm
    }

    fun backToEdit() {
        step = Step.Edit
    }

    fun close() {
        signInJob?.cancel()
        scope.cancel()
        onClose()
    }

    // Sending

    val canSend: Boolean get() = draft.hasContent && !sending

    fun send() {
        scope.launch { sendNow() }
    }

    suspend fun sendNow() {
        if (sending) return
        sending = true
        error = null
        try {
            val markup = draft.markup.toList()
            val encoded = withContext(Dispatchers.Default) { FeedbackImageEncoder.encode(AndroidBitmapCodec(screenshot, markup)) }
            if (encoded == null) {
                error = FeedbackError.ImageTooLarge.description
                Log.e(TAG, "send failed: the screenshot could not be encoded")
                return
            }
            val report = draft.report(encoded, pinMode = mode == FeedbackReviewMode.Pins, meta = meta())
            val receipt = relay.send(report, tokens.token())
            Log.i(TAG, "sent number=${receipt.number} as=${receipt.filer} issue=${receipt.issue} image=${encoded.mimeType} bytes=${encoded.data.size} comments=${report.comments.size} markup=${markup.size} review=${report.review}")
            step = Step.Sent(receipt)
        } catch (e: CancellationException) {
            throw e
        } catch (e: FeedbackError) {
            if (e == FeedbackError.InvalidToken) {
                tokens.clear()
                login = null
                Log.e(TAG, "send refused: the GitHub sign-in expired; signed out")
            } else {
                Log.e(TAG, "send failed: $e")
            }
            error = e.description
        } finally {
            sending = false
        }
    }

    // Sign-in

    fun startSignIn() {
        signInJob?.cancel()
        signIn = SignIn.Starting
        signInJob = scope.launch {
            try {
                val code = relay.startDeviceFlow()
                signIn = SignIn.Code(code)
                Log.i(TAG, "device code issued; waiting for GitHub")
                val token = FeedbackDeviceSignIn(relay).waitForToken(code)
                val me = try { relay.whoami(token) } catch (_: FeedbackError) { null }
                tokens.save(token, me?.login)
                login = me?.login ?: "GitHub user"
                signIn = SignIn.Idle
                Log.i(TAG, "signed in")
            } catch (e: CancellationException) {
                signIn = SignIn.Idle
                throw e
            } catch (e: FeedbackError) {
                signIn = SignIn.Failed(e.description)
                Log.e(TAG, "sign-in failed: ${e.description}")
            }
        }
    }

    fun cancelSignIn() {
        signInJob?.cancel()
        signInJob = null
        signIn = SignIn.Idle
    }

    fun signOut() {
        tokens.clear()
        login = null
        Log.i(TAG, "signed out")
    }
}
