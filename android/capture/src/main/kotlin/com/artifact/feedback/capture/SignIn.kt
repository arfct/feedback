package com.artifact.feedback.capture

import android.util.Log
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.artifact.revisionkit.FeedbackDeviceCode
import com.artifact.revisionkit.FeedbackDeviceSignIn
import com.artifact.revisionkit.FeedbackError
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** The kit's GitHub device flow, outside the sheet: the capture app needs a login before it can list products. */
class SignInModel(private val app: CaptureApp, private val scope: CoroutineScope, private val onSignedIn: () -> Unit) {
    sealed interface Phase {
        data object Idle : Phase
        data object Starting : Phase
        data class Code(val code: FeedbackDeviceCode) : Phase
        data class Failed(val message: String) : Phase
    }

    var phase by mutableStateOf<Phase>(Phase.Idle)
    var login by mutableStateOf(if (app.tokens.token() == null) null else app.tokens.login())
    private var job: Job? = null

    val signedIn: Boolean get() = app.tokens.token() != null

    fun start() {
        job?.cancel()
        phase = Phase.Starting
        job = scope.launch {
            val relay = app.relay()
            try {
                val code = relay.startDeviceFlow()
                phase = Phase.Code(code)
                Log.i(TAG, "device code issued; waiting for GitHub")
                val token = FeedbackDeviceSignIn(relay).waitForToken(code)
                val me = try { relay.whoami(token) } catch (_: FeedbackError) { null }
                app.tokens.save(token, me?.login)
                login = me?.login ?: "GitHub user"
                phase = Phase.Idle
                Log.i(TAG, "signed in as ${login}")
                onSignedIn()
            } catch (e: CancellationException) {
                phase = Phase.Idle
                throw e
            } catch (e: FeedbackError) {
                phase = Phase.Failed(e.description)
                Log.e(TAG, "sign-in failed: ${e.description}")
            }
        }
    }

    fun cancel() {
        job?.cancel()
        phase = Phase.Idle
    }

    fun signOut() {
        app.tokens.clear()
        login = null
        Log.i(TAG, "signed out")
    }
}

@Composable
fun SignInPanel(model: SignInModel, openUrl: (String) -> Unit) {
    val clipboard = LocalClipboardManager.current
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        when (val phase = model.phase) {
            is SignInModel.Phase.Code -> {
                Text("Enter this code on GitHub to sign in:", fontSize = 15.sp)
                Text(phase.code.userCode, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold, fontSize = 28.sp)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Button(onClick = {
                        clipboard.setText(AnnotatedString(phase.code.userCode))
                        openUrl(phase.code.verificationUri)
                    }) { Text("Copy code and open GitHub") }
                    Spacer(Modifier.weight(1f))
                    TextButton(onClick = { model.cancel() }) { Text("Cancel") }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.size(14.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Waiting for GitHub…", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            SignInModel.Phase.Starting -> Row(verticalAlignment = Alignment.CenterVertically) {
                CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Text("Asking GitHub for a code…", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            else -> {
                OutlinedButton(onClick = { model.start() }) { Text("Sign in with GitHub") }
                Text(
                    "Feedback Capture can report on anything on screen, so it sends only for a GitHub login that can read the product's repository.",
                    fontSize = 13.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                (phase as? SignInModel.Phase.Failed)?.let { Text(it.message, fontSize = 13.sp, color = MaterialTheme.colorScheme.error) }
            }
        }
    }
}
