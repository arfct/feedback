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

/**
 * The sheet's state across its steps: edit, confirm, sent. It works on the
 * tray's screenshots, one draft page each, with [FeedbackDraft.selected] on the canvas.
 */
@OptIn(FeedbackDebugApi::class)
internal class FeedbackSheetModel(
    val tray: FeedbackTray,
    /** The screenshot to show first; null keeps the kept draft's selection. */
    select: Int? = null,
    val relay: FeedbackRelay,
    val tokens: FeedbackTokenStore,
    val route: String?,
    /** The display's corner radius in pixels, at full size. */
    val cornerRadius: Float = 0f,
    val script: FeedbackDebugScript? = null,
    val meta: () -> FeedbackMeta = { FeedbackMeta(mapOf("platform" to "Android")) },
    val openUrl: (String) -> Unit = {},
    /** Set by [FeedbackAnnotator]: sends every screenshot through the app instead of `POST /v1/reports`. */
    val sender: (suspend (FeedbackAnnotatorReport) -> FeedbackReceipt)? = null,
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

    var draft by mutableStateOf(
        (tray.draft?.copy() ?: FeedbackDraft()).also { d ->
            d.syncPages(tray.count)
            if (select != null) d.selectPage(select)
        },
    )
    /** `maxScreenshots` from the relay's settings; null sends only the selected screenshot. */
    var maxScreenshots by mutableStateOf<Int?>(if (sender != null) FeedbackLimits.MAX_SCREENSHOTS else null)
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

    /**
     * The tray's screenshots, one per draft page. Once the tray is emptied
     * (closed, discarded, sent), the last ones stay: the sheet still draws
     * them while it goes away and on the sent step.
     */
    val shots: List<FeedbackShakeScreenshot>
        get() {
            val items = tray.items
            if (items.isEmpty()) return lastShots
            if (items != lastShots) lastShots = items.toList()
            return items
        }
    private var lastShots: List<FeedbackShakeScreenshot> = tray.items.toList()

    /** The selected screenshot. */
    val screenshot: Bitmap get() = shots[draft.selected.coerceIn(0, shots.size - 1)].bitmap

    /** The corner radius in pixels for the screenshot drawn [drawnWidth] pixels wide. */
    fun corner(drawnWidth: Float): Float =
        DisplayCorner.scaled(cornerRadius.toDouble(), drawnWidth.toDouble(), screenshot.width.toDouble()).toFloat()

    val signedIn: Boolean get() = login != null

    /** Runs once the sheet is on screen. */
    suspend fun start() {
        script?.let { run(it) }
        if (sender == null) loadSettings(applyMode = script?.mode == null) else settingsLoaded = true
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

    private var settingsLoaded = false

    /** Reads the relay's settings: `maxScreenshots`, and the review mode when [applyMode]. */
    private suspend fun loadSettings(applyMode: Boolean) {
        try {
            val settings = relay.settings()
            settingsLoaded = true
            maxScreenshots = settings.maxScreenshots
            Log.i(TAG, "settings maxScreenshots=${settings.maxScreenshots ?: "-"}")
            if (applyMode) {
                mode = settings.reviewMode
                if (mode == FeedbackReviewMode.Markup && draft.commentCount == 0 && !draft.hasMarkup) {
                    edit { tool = FeedbackDraft.Tool.Draw(FeedbackMarkup.Tool.Pen) }
                }
            }
        } catch (e: FeedbackError) {
            Log.i(TAG, "settings unavailable: ${e.description}")
        }
    }

    private suspend fun run(script: FeedbackDebugScript) {
        script.mode?.let { m ->
            mode = m
            edit { tool = if (m == FeedbackReviewMode.Markup) FeedbackDraft.Tool.Draw(FeedbackMarkup.Tool.Pen) else FeedbackDraft.Tool.Comment }
        }
        script.draft?.let { preset ->
            val tool = draft.tool
            draft = preset.copy().also {
                if (it.tool == FeedbackDraft.Tool.Comment) it.tool = tool
                it.syncPages(tray.count)
            }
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
        Log.i(TAG, "debug script comments=${draft.commentCount} markup=${draft.markup.size} mode=${mode.raw} signIn=${script.sampleSignIn} autoSend=${script.autoSend}")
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

    /** Closes the sheet and discards the report: the tray and draft are emptied. */
    fun close() {
        tray.clear()
        signInJob?.cancel()
        scope.cancel()
        onClose()
    }

    /** "Add another": closes the sheet and keeps the draft with the tray, for the next screen. */
    fun addAnother() {
        edit { collapse() }
        tray.draft = draft.copy()
        Log.i(TAG, "sheet closed to add another; tray=${tray.count} comments=${draft.commentCount}")
        signInJob?.cancel()
        scope.cancel()
        onClose()
    }

    /** Adding another closes the sheet to shake again; an app-supplied sheet has no shake to return to. */
    val canAddAnother: Boolean get() = sender == null && !tray.isFull

    /** Shows another screenshot on the canvas. */
    fun select(page: Int) {
        edit { selectPage(page) }
    }

    /** Removes a screenshot with its comments and drawings. The last one stays. */
    fun remove(page: Int) {
        if (shots.size <= 1 || page !in shots.indices) return
        edit { removePage(page) }
        tray.items.removeAt(page)
        Log.i(TAG, "removed screenshot ${page + 1}; tray=${tray.count}")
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
            // Sent before the settings arrived: read them now, or only the selected screenshot goes.
            if (!settingsLoaded) loadSettings(applyMode = false)
            val current = draft
            val pages = current.pagesToSend(maxScreenshots).filter { it in shots.indices }
            val limit = FeedbackLimits.imageBytes(pages.size)
            val bitmaps = pages.map { shots[it] }
            val images = withContext(Dispatchers.Default) {
                pages.mapIndexed { i, page -> FeedbackImageEncoder.encode(AndroidBitmapCodec(bitmaps[i].bitmap, current.pages[page].markup.toList()), limit) }
            }
            if (images.any { it == null }) {
                error = FeedbackError.ImageTooLarge.description
                Log.e(TAG, "send failed: a screenshot could not be encoded under $limit bytes")
                return
            }
            val report = current.report(
                images.filterNotNull(), bitmaps.map { FeedbackShot(it.route, it.capturedAt) },
                pinMode = mode == FeedbackReviewMode.Pins, meta = meta(), maxScreenshots = maxScreenshots,
            )
            val receipt = sender?.invoke(FeedbackAnnotatorReport(report, pages.map { current.pages[it].markup.isNotEmpty() }))
                ?: relay.send(report, tokens.token())
            Log.i(TAG, "sent number=${receipt.number} as=${receipt.filer} issue=${receipt.issue} images=${report.images.size} bytes=${report.images.sumOf { it.data.size }} comments=${report.comments.size} review=${report.review} maxScreenshots=${maxScreenshots ?: "-"}")
            tray.clear()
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
