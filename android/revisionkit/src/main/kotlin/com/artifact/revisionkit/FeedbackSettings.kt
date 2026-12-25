package com.artifact.revisionkit

import android.app.Activity
import android.net.Uri
import android.util.Log
import android.view.ViewGroup
import androidx.activity.ComponentDialog
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.CenterAlignedTopAppBar
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewCompositionStrategy
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat

/** What Feedback settings shows and changes. */
internal class FeedbackSettingsModel(
    /** What the app enables; the tester can turn these off and on again. */
    val offered: Set<FeedbackTrigger>,
    disabled: Set<FeedbackTrigger>,
    val screenshotAvailable: Boolean,
    val shakeAvailable: Boolean,
    buttonShown: Boolean,
    login: String?,
    val product: String,
    val relayHost: String,
    val onTriggers: (Set<FeedbackTrigger>) -> Unit,
    val onButton: (Boolean) -> Unit,
    val onSignOut: () -> Unit,
    val onClose: () -> Unit,
) {
    var disabled by mutableStateOf(disabled)
        private set
    var buttonShown by mutableStateOf(buttonShown)
        private set
    var login by mutableStateOf(login)
        private set

    fun isOn(trigger: FeedbackTrigger) = trigger !in disabled

    fun set(trigger: FeedbackTrigger, on: Boolean) {
        disabled = if (on) disabled - trigger else disabled + trigger
        onTriggers(disabled)
    }

    fun setButton(shown: Boolean) {
        buttonShown = shown
        onButton(shown)
    }

    fun signOut() {
        login = null
        onSignOut()
    }
}

/** Shows Feedback settings in its own window above the activity, like the sheet. */
internal object FeedbackSettingsPresenter {
    private var dialog: ComponentDialog? = null

    val isPresenting: Boolean get() = dialog != null

    fun present(activity: Activity, config: Feedback.Configuration) {
        if (dialog != null) return
        val model = FeedbackSettingsModel(
            offered = Feedback.triggers,
            disabled = FeedbackPreferences.disabledTriggers(config.app),
            screenshotAvailable = Feedback.screenshotTriggerAvailable,
            shakeAvailable = Feedback.shakeTriggerAvailable,
            buttonShown = Feedback.isButtonShown,
            login = if (config.tokens.token() == null) null else config.tokens.login(),
            product = config.relay.product.removePrefix("app:"),
            relayHost = runCatching { Uri.parse(config.relay.baseUrl).host }.getOrNull() ?: config.relay.baseUrl,
            onTriggers = { disabled ->
                FeedbackPreferences.setDisabledTriggers(config.app, disabled)
                Log.i(TAG, "settings: triggers off=${disabled.joinToString { it.name }.ifEmpty { "none" }}")
                Feedback.tracker.refresh()
            },
            onButton = { shown -> if (shown) Feedback.showButton() else Feedback.hideButton() },
            onSignOut = {
                config.tokens.clear()
                Log.i(TAG, "settings: signed out")
            },
            onClose = { dismiss() },
        )
        val sheet = ComponentDialog(activity, R.style.RevisionKit_Sheet)
        val window = sheet.window!!
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        sheet.setContentView(
            ComposeView(activity).apply {
                setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnDetachedFromWindow)
                setContent { FeedbackSettingsScreen(model) }
            },
        )
        sheet.setOnDismissListener { dialog = null }
        dialog = sheet
        sheet.show()
        Log.i(TAG, "settings opened")
    }

    fun dismiss() {
        val sheet = dialog ?: return
        dialog = null
        runCatching { sheet.dismiss() }
        Log.i(TAG, "settings closed")
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun FeedbackSettingsScreen(model: FeedbackSettingsModel) {
    FeedbackMaterialTheme {
        Column(Modifier.fillMaxSize().background(SheetColors.background())) {
            CenterAlignedTopAppBar(
                windowInsets = WindowInsets.systemBars.union(WindowInsets.displayCutout).only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal),
                title = { Text("Feedback settings", fontWeight = FontWeight.SemiBold) },
                navigationIcon = {
                    IconButton(onClick = model.onClose) { Icon(Icons.Filled.Close, contentDescription = "Close") }
                },
                colors = TopAppBarDefaults.centerAlignedTopAppBarColors(containerColor = SheetColors.background()),
            )
            LazyColumn(
                Modifier.windowInsetsPadding(WindowInsets.navigationBars.union(WindowInsets.displayCutout).only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal)),
                contentPadding = PaddingValues(bottom = 24.dp),
            ) {
                val ways = listOfNotNull(
                    FeedbackTrigger.Shake.takeIf { it in model.offered },
                    FeedbackTrigger.Screenshot.takeIf { it in model.offered },
                )
                if (ways.isNotEmpty()) item {
                    SettingsSection("Ways in", footer = "Send Feedback in the app's own settings works either way.") {
                        ways.forEachIndexed { i, trigger ->
                            if (i > 0) HorizontalDivider(Modifier.padding(start = 16.dp))
                            when (trigger) {
                                FeedbackTrigger.Shake -> SwitchRow(
                                    "Shake for the feedback button",
                                    detail = if (model.shakeAvailable) null else "This device has no accelerometer.",
                                    checked = model.isOn(trigger) && model.shakeAvailable,
                                    enabled = model.shakeAvailable,
                                ) { model.set(trigger, it) }
                                FeedbackTrigger.Screenshot -> SwitchRow(
                                    "Screenshots open feedback",
                                    detail = if (model.screenshotAvailable) null else "Needs Android 14 or later.",
                                    checked = model.isOn(trigger) && model.screenshotAvailable,
                                    enabled = model.screenshotAvailable,
                                ) { model.set(trigger, it) }
                            }
                        }
                    }
                }
                item {
                    SettingsSection(footer = if (FeedbackTrigger.Shake in model.offered) "Shake the phone to bring it back." else null) {
                        SwitchRow("Show the feedback button", checked = model.buttonShown) { model.setButton(it) }
                    }
                }
                item {
                    SettingsSection("GitHub", footer = if (model.login == null) "You sign in when you send, to get replies through GitHub." else null) {
                        val login = model.login
                        Row(
                            Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 6.dp, bottom = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(if (login == null) "Not signed in" else "@$login", fontSize = 17.sp, color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.weight(1f).padding(vertical = 8.dp))
                            if (login != null) TextButton(onClick = { model.signOut() }) { Text("Sign out") }
                        }
                    }
                }
                item {
                    SettingsSection("About") {
                        ValueRow("Product", model.product)
                        HorizontalDivider(Modifier.padding(start = 16.dp))
                        ValueRow("Relay", model.relayHost)
                    }
                }
            }
        }
    }
}

@Composable
private fun SettingsSection(title: String? = null, footer: String? = null, content: @Composable () -> Unit) {
    Column(Modifier.padding(horizontal = 16.dp).padding(top = 20.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (title != null) {
            Text(title.uppercase(), fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 16.dp))
        }
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(SheetColors.card())) { content() }
        if (footer != null) {
            Text(footer, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 16.dp))
        }
    }
}

@Composable
private fun SwitchRow(label: String, detail: String? = null, checked: Boolean, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(label, fontSize = 17.sp, color = if (enabled) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant)
            if (detail != null) Text(detail, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Spacer(Modifier.padding(start = 12.dp))
        Switch(
            checked = checked,
            onCheckedChange = onChange,
            enabled = enabled,
            colors = SwitchDefaults.colors(checkedTrackColor = FeedbackAccent, checkedThumbColor = FeedbackOnAccent, checkedBorderColor = FeedbackOnAccent),
        )
    }
}

@Composable
private fun ValueRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp)) {
        Text(label, fontSize = 17.sp, color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.weight(1f))
        Text(value, fontSize = 17.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
