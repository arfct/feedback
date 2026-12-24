package com.artifact.revisionkit

import android.util.Log
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.artifact.revisionkit.v2.ProductAccess
import com.artifact.revisionkit.v2.ReportChoices
import com.artifact.revisionkit.v2.ReportDestination
import com.artifact.revisionkit.v2.ReportedApp
import com.artifact.revisionkit.v2.choices
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * The App and Destination rows of the send step. An app that captures other
 * apps passes one to [FeedbackAnnotator] for each report. Without it the sheet
 * has neither row.
 */
class FeedbackReportOptions(
    /** The app the share named, or null for None. */
    val detected: ReportedApp?,
    /** What the local destinations do with the images. */
    val local: LocalDelivery,
    /** The apps to pick from, in the order shown. */
    private val listApps: suspend () -> List<ReportedApp>,
    /** The products a token can read, in the order shown. */
    private val listProducts: suspend (token: String) -> List<ProductAccess>,
    /** The names of the products set up for a package. A single one is suggested for an app with no remembered destination. */
    private val resolveProducts: suspend (packageName: String, token: String) -> List<String> = { _, _ -> emptyList() },
    /** The destination last used for an app, or for no app. */
    private val remembered: (ReportedApp?) -> ReportDestination? = { null },
    /** Called after a report was sent, saved, or handed to the share sheet. */
    internal val onDelivered: (ReportedApp?, ReportDestination) -> Unit = { _, _ -> },
    /** A line above the rows, such as that some images were left out. */
    val note: String? = null,
) {
    var choices by mutableStateOf(ReportChoices(detected, remembered(detected)))
        private set
    var apps by mutableStateOf<List<ReportedApp>?>(null)
        private set
    /** Null until they are listed, and when signed out. */
    var products by mutableStateOf<List<ProductAccess>?>(null)
        private set
    var loading by mutableStateOf(false)
        private set
    /** Why the products could not be listed. */
    var problem by mutableStateOf<String?>(null)
        private set

    private var token: String? = null
    private var listing: Job? = null
    private var resolving: Job? = null

    /** The relay's choices. One remembered from before is listed even while the relay's list is not here. */
    internal val relayChoices: List<ReportDestination.Relay>
        get() {
            val listed = products.orEmpty().flatMap { it.choices }
            val current = choices.destination as? ReportDestination.Relay ?: return listed
            return if (current in listed) listed else listOf(current) + listed
        }

    /** A product with several destinations says that choosing it alone means all of them. */
    internal fun title(choice: ReportDestination): String =
        if (choice is ReportDestination.Relay && choice.adapter == null && products.orEmpty().any { it.name == choice.product && it.destinations.size > 1 }) {
            "${choice.product}: all destinations"
        } else choice.title

    internal suspend fun loadApps() {
        if (apps != null) return
        val listed = listApps()
        apps = (listOfNotNull(detected) + listed).distinctBy { it.packageName }
    }

    /** Lists the products [token] can read; signed out, there are none. [onRefused] runs when the relay refuses the token. */
    internal fun refresh(token: String?, scope: CoroutineScope, onRefused: () -> Unit) {
        this.token = token
        listing?.cancel()
        resolving?.cancel()
        problem = null
        loading = token != null
        if (token == null) {
            products = null
            return
        }
        listing = scope.launch {
            try {
                val list = listProducts(token)
                products = list
                choices = choices.listed(list)
                suggest(scope)
            } catch (e: CancellationException) {
                throw e
            } catch (e: FeedbackError) {
                Log.e(TAG, "products failed: $e")
                if (e == FeedbackError.InvalidToken || (e is FeedbackError.Rejected && e.status == 401)) onRefused()
                else problem = "The products could not be listed. ${e.description}"
            }
            loading = false
        }
    }

    internal fun choose(app: ReportedApp?, scope: CoroutineScope) {
        if (app?.packageName == choices.app?.packageName) return
        choices = choices.choosing(app, remembered(app)).let { c -> products?.let(c::listed) ?: c }
        suggest(scope)
    }

    internal fun choose(destination: ReportDestination) {
        resolving?.cancel()
        choices = choices.choosing(destination)
    }

    /** Asks the relay which product is set up for the app, when nothing else says where the report goes. */
    private fun suggest(scope: CoroutineScope) {
        resolving?.cancel()
        val token = token ?: return
        val packageName = choices.app?.packageName ?: return
        if (choices.destination != null) return
        resolving = scope.launch {
            try {
                choices = choices.resolved(packageName, resolveProducts(packageName, token))
            } catch (e: FeedbackError) {
                Log.i(TAG, "no suggestion for $packageName: $e")
            }
        }
    }
}

/** What a local destination does with the finished images, drawings included. Both throw when they can't. */
class LocalDelivery(
    /** Opens the system share sheet. */
    val share: suspend (List<FeedbackImage>) -> Unit,
    /** Saves every image and returns the folder's name, such as `Pictures/Feedback`. */
    val saveToPhotos: suspend (List<FeedbackImage>) -> String,
)

/** The finished step after a local destination. */
internal data class LocalResult(val title: String, val detail: String, /** Nothing says the images were shared, so the report stays open. */ val canReturn: Boolean = false) {
    companion object {
        fun shared(count: Int) = LocalResult(
            "Share sheet opened.",
            "${if (count == 1) "The image was" else "$count images were"} handed to the share sheet. Android doesn't say whether you shared ${if (count == 1) "it" else "them"}.",
            canReturn = true,
        )

        fun saved(count: Int, folder: String) =
            LocalResult("Saved.", "${if (count == 1) "The image is" else "$count images are"} in $folder.")
    }
}

/** The two rows, each opening its picker. */
@Composable
internal fun FeedbackOptionsRows(model: FeedbackSheetModel, options: FeedbackReportOptions) {
    var picking by remember { mutableStateOf<Picking?>(null) }
    val choices = options.choices
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        options.note?.let { Text(it, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        Column(Modifier.fillMaxWidth().background(SheetColors.card(), RoundedCornerShape(12.dp))) {
            OptionRow("App", choices.app?.title ?: "None", enabled = !model.sending) { picking = Picking.App }
            HorizontalDivider(Modifier.padding(start = 14.dp))
            OptionRow("Destination", choices.destination?.let(options::title) ?: "Choose…", enabled = !model.sending, loading = options.loading) { picking = Picking.Destination }
        }
        options.problem?.let {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(it, fontSize = 13.sp, color = FeedbackRed, modifier = Modifier.weight(1f))
                TextButton(onClick = { model.refreshProducts() }) { Text("Try again") }
            }
        }
    }
    when (picking) {
        Picking.App -> AppPicker(model, options) { picking = null }
        Picking.Destination -> DestinationPicker(model, options) { picking = null }
        null -> Unit
    }
}

private enum class Picking { App, Destination }

@Composable
private fun OptionRow(label: String, value: String, enabled: Boolean, loading: Boolean = false, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(enabled = enabled, role = Role.DropdownList, onClickLabel = "Change", onClick = onClick)
            .heightIn(min = 50.dp)
            .padding(start = 14.dp, end = 10.dp, top = 10.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, fontSize = 16.sp)
        Spacer(Modifier.width(16.dp))
        Text(
            value, fontSize = 16.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.End,
            maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
        )
        Spacer(Modifier.width(6.dp))
        if (loading) CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.padding(3.dp).size(18.dp))
        else Icon(Icons.Filled.KeyboardArrowDown, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(24.dp))
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AppPicker(model: FeedbackSheetModel, options: FeedbackReportOptions, onDismiss: () -> Unit) {
    LaunchedEffect(Unit) { options.loadApps() }
    fun pick(app: ReportedApp?) {
        model.chooseApp(app)
        onDismiss()
    }
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = SheetColors.background()) {
        PickerTitle("Which app is this?")
        LazyColumn {
            item { PickerRow("None", "The report names no app", selected = options.choices.app == null) { pick(null) } }
            val apps = options.apps
            if (apps == null) item { CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.padding(20.dp).size(20.dp)) }
            items(apps.orEmpty(), key = { it.packageName }) { app ->
                HorizontalDivider(Modifier.padding(start = 20.dp))
                PickerRow(app.title, null, selected = options.choices.app?.packageName == app.packageName) { pick(app) }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DestinationPicker(model: FeedbackSheetModel, options: FeedbackReportOptions, onDismiss: () -> Unit) {
    val current = options.choices.destination
    fun pick(destination: ReportDestination) {
        options.choose(destination)
        onDismiss()
    }
    // At full height, so a long product list doesn't hide the choices on this phone.
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet, containerColor = SheetColors.background()) {
        PickerTitle("Where should it go?")
        LazyColumn {
            item { PickerSection("Products") }
            val relay = options.relayChoices
            items(relay) { choice ->
                PickerRow(options.title(choice), null, selected = choice == current, indent = choice.adapter != null) { pick(choice) }
                if (choice != relay.last()) HorizontalDivider(Modifier.padding(start = 20.dp))
            }
            val hint = when {
                !model.signedIn -> "Sign in on the send step to choose a product."
                options.loading -> "Loading products…"
                options.problem != null -> "The products could not be listed."
                options.products?.isEmpty() == true -> "Your GitHub login can't read any product's repository."
                else -> null
            }
            hint?.let { item { Text(it, fontSize = 14.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 20.dp, vertical = 10.dp)) } }
            item { PickerSection("On this phone") }
            items(ReportDestination.local) { choice ->
                PickerRow(choice.title, null, selected = choice == current) { pick(choice) }
                if (choice != ReportDestination.local.last()) HorizontalDivider(Modifier.padding(start = 20.dp))
            }
            item { Spacer(Modifier.size(12.dp)) }
        }
    }
}

@Composable
private fun PickerTitle(text: String) {
    Text(text, fontSize = 20.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 20.dp).padding(bottom = 10.dp).semantics { heading() })
}

@Composable
private fun PickerSection(text: String) {
    Text(
        text, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = 20.dp).padding(top = 14.dp, bottom = 4.dp).semantics { heading() },
    )
}

@Composable
private fun PickerRow(title: String, detail: String?, selected: Boolean, indent: Boolean = false, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.RadioButton, onClick = onClick)
            .semantics { this.selected = selected }
            .heightIn(min = 52.dp)
            .padding(start = if (indent) 36.dp else 20.dp, end = 20.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, fontSize = 17.sp)
            detail?.let { Text(it, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
        if (selected) Icon(Icons.Filled.Check, contentDescription = null, tint = MaterialTheme.colorScheme.onSurface)
    }
}
