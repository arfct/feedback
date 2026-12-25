package com.artifact.revisionkit

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.filled.Add
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.BottomAppBar
import androidx.compose.material3.CenterAlignedTopAppBar
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.artifact.revisionkit.v2.ReportDestination
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** The root: the edit screen, then the confirmation step, then the receipt or what a local destination did. */
@Composable
internal fun FeedbackSheet(model: FeedbackSheetModel) {
    LaunchedEffect(Unit) { model.start() }
    // Light icons over the dimmed edit screen, dark ones on the light confirm and sent steps.
    val dark = androidx.compose.foundation.isSystemInDarkTheme()
    val lightBars = model.step != FeedbackSheetModel.Step.Edit && !dark
    androidx.compose.runtime.SideEffect {
        model.window?.let { w ->
            androidx.core.view.WindowCompat.getInsetsController(w, w.decorView).apply {
                isAppearanceLightStatusBars = lightBars
                isAppearanceLightNavigationBars = lightBars
            }
        }
    }
    FeedbackMaterialTheme {
        AnimatedContent(
            targetState = model.step,
            contentKey = { it::class },
            transitionSpec = { fadeIn() togetherWith fadeOut() },
            label = "step",
        ) { step ->
            when (step) {
                FeedbackSheetModel.Step.Edit -> FeedbackEditScreen(model)
                FeedbackSheetModel.Step.Confirm -> FeedbackConfirmScreen(model)
                is FeedbackSheetModel.Step.Sent -> FeedbackSentScreen(model, step.receipt)
                is FeedbackSheetModel.Step.Finished -> FeedbackLocalScreen(model, step.result)
            }
        }
    }
}

private const val DRAG_THRESHOLD_DP = 8f
private val PIN_SIZE = 28.dp

/**
 * The edit screen: the screenshot over the blurred, dimmed app, comments as
 * numbered pins, Close and Send in the top bar and the tools in the bottom bar.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun FeedbackEditScreen(model: FeedbackSheetModel) {
    val draft = model.draft
    val image = remember(model.screenshot) { model.screenshot.asImageBitmap() }
    var confirmDiscard by remember { mutableStateOf(false) }
    var liveRegion by remember { mutableStateOf<Rect?>(null) }
    var liveMarkup by remember { mutableStateOf<FeedbackMarkup?>(null) }
    val keyboard = LocalSoftwareKeyboardController.current
    val density = LocalDensity.current
    val imeBottom = WindowInsets.ime.getBottom(density)
    val keyboardUp = imeBottom > 0

    fun collapseBubble() {
        if (model.edit { this.collapse() }) keyboard?.hide()
    }
    fun close() {
        if (draft.hasContent || draft.hasMarkup || model.shots.size > 1) confirmDiscard = true else model.close()
    }
    BackHandler {
        if (draft.focused != null) collapseBubble() else close()
    }

    BoxWithConstraints(Modifier.fillMaxSize()) {
        // The thumbnails go on whichever side of the canvas the selected screenshot,
        // fitted, leaves room on: down the left on a portrait phone, across the top
        // when the space is wider than the screenshot. Decided from the space inside
        // the bars before the strip takes any of it, so it can't flip-flop.
        val layoutDirection = LocalLayoutDirection.current
        val bars = WindowInsets.systemBars.union(WindowInsets.displayCutout)
        val column = with(density) {
            val left = bars.getLeft(this, layoutDirection).toDouble()
            val top = bars.getTop(this) + 64.dp.toPx().toDouble()
            val right = bars.getRight(this, layoutDirection).toDouble()
            val bottom = bars.getBottom(this) + 80.dp.toPx().toDouble()
            EditLayout.stripOnLeft(
                Size(model.screenshot.width.toDouble(), model.screenshot.height.toDouble()),
                Rect(left, top, max(0.0, constraints.maxWidth - left - right), max(0.0, constraints.maxHeight - top - bottom)),
                stripHeight = STRIP_HEIGHT.toPx().toDouble(),
                columnWidth = COLUMN_WIDTH.toPx().toDouble(),
            )
        }
        // The app, blurred and dimmed, behind everything.
        Image(
            image,
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = Modifier
                .fillMaxSize()
                .blur(24.dp)
                .clickable(remember { MutableInteractionSource() }, indication = null) { collapseBubble() },
        )
        Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.6f)))

            // The space the bars leave free, from the system bars only, so the keyboard never resizes it.
            BoxWithConstraints(
                Modifier
                    .fillMaxSize()
                    .windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout))
                    .padding(top = 64.dp + if (column) 0.dp else STRIP_HEIGHT, bottom = 80.dp, start = if (column) COLUMN_WIDTH else 0.dp),
            ) {
                val freeW = constraints.maxWidth.toDouble()
                val freeH = constraints.maxHeight.toDouble()
                val imageRect = EditLayout.screenshot(
                    Size(model.screenshot.width.toDouble(), model.screenshot.height.toDouble()),
                    Rect(0.0, 0.0, freeW, freeH),
                )
                val bubbles = Rect(0.0, 0.0, freeW, freeH).inset(with(density) { 10.dp.toPx().toDouble() }, 0.0)
                val pinPx = with(density) { PIN_SIZE.toPx().toDouble() }
                val sizes = remember { mutableStateMapOf<String, androidx.compose.ui.unit.IntSize>() }
                var originY by remember { mutableStateOf(0f) }
                val rootH = with(density) { LocalConfigurationHeightPx() }

                fun spot(i: Int): Point {
                    val c = draft.comments[i]
                    return Point(imageRect.minX + c.x * imageRect.width, imageRect.minY + c.y * imageRect.height)
                }
                fun pin(i: Int) = BubbleLayout.pin(spot(i), Size(pinPx, pinPx), imageRect)
                val expandedW = min(with(density) { 300.dp.toPx().toDouble() }, bubbles.width)
                fun bubbleFrame(i: Int): Rect {
                    val c = draft.comments[i]
                    if (i == draft.focused) {
                        val s = sizes["$i-open"]
                        val size = Size(expandedW, s?.height?.toDouble() ?: with(density) { 84.dp.toPx().toDouble() })
                        var anchor = spot(i)
                        c.h?.let { anchor = Point(anchor.x, anchor.y + it * imageRect.height) }
                        return BubbleLayout.frame(anchor, size, bubbles)
                    }
                    return pin(i).frame
                }
                val lift = draft.focused?.let { f ->
                    if (!keyboardUp) 0.0 else BubbleLayout.lift(bubbleFrame(f), (rootH - imeBottom - originY).toDouble())
                } ?: 0.0

                Box(
                    Modifier
                        .fillMaxSize()
                        .onGloballyPositioned { if (!keyboardUp) originY = it.positionInRoot().y }
                        .offset { IntOffset(0, -lift.roundToInt()) },
                ) {
                    // The canvas.
                    val cornerPx = model.corner(imageRect.width.toFloat())
                    val shape = RoundedCornerShape(with(density) { cornerPx.toDp() })
                    val threshold = with(density) { DRAG_THRESHOLD_DP.dp.toPx() }
                    AnnotatedScreenshot(
                        image = image,
                        draft = draft,
                        liveMarkup = liveMarkup,
                        liveRegion = liveRegion,
                        badges = BadgeMode.FocusedOnly,
                        modifier = Modifier
                            .offset { IntOffset(imageRect.minX.roundToInt(), imageRect.minY.roundToInt()) }
                            .size(with(density) { imageRect.width.toFloat().toDp() }, with(density) { imageRect.height.toFloat().toDp() })
                            .shadow(18.dp, shape)
                            .clip(shape)
                            .border(1.dp, Color.White.copy(alpha = 0.25f), shape)
                            .semantics { contentDescription = "Screenshot" }
                            .pointerInput(imageRect) {
                                val w = imageRect.width
                                val h = imageRect.height
                                fun norm(x: Float, y: Float) = Point(min(1.0, max(0.0, x / max(1.0, w))), min(1.0, max(0.0, y / max(1.0, h))))
                                awaitEachGesture {
                                    val down = awaitFirstDown()
                                    val start = down.position
                                    val a = norm(start.x, start.y)
                                    var moved = false
                                    var live: FeedbackMarkup? = null
                                    var last = start
                                    while (true) {
                                        val event = awaitPointerEvent()
                                        val change = event.changes.firstOrNull { it.id == down.id } ?: break
                                        last = change.position
                                        if (!moved && hypot(last.x - start.x, last.y - start.y) > threshold) moved = true
                                        val b = norm(last.x, last.y)
                                        when (val tool = model.draft.tool) {
                                            FeedbackDraft.Tool.Comment ->
                                                liveRegion = if (moved && model.draft.focused == null) Rect.spanning(a, b) else null
                                            is FeedbackDraft.Tool.Draw -> if (moved || live != null) {
                                                live = if (tool.tool == FeedbackMarkup.Tool.Pen) {
                                                    FeedbackMarkup(FeedbackMarkup.Tool.Pen, (live?.points ?: listOf(a)) + b)
                                                } else {
                                                    FeedbackMarkup(tool.tool, listOf(a, b))
                                                }
                                                liveMarkup = live
                                            }
                                        }
                                        change.consume()
                                        if (!change.pressed) break
                                    }
                                    val b = norm(last.x, last.y)
                                    when (model.draft.tool) {
                                        FeedbackDraft.Tool.Comment -> model.edit { if (moved) drag(a, b) else tap(a.x, a.y) }
                                        is FeedbackDraft.Tool.Draw -> {
                                            val shapeDone = live
                                            if (shapeDone != null) model.edit { addMarkup(shapeDone) } else collapseBubble()
                                        }
                                    }
                                    liveRegion = null
                                    liveMarkup = null
                                }
                            },
                    )
                    // The comments: closed ones as pins, the open one as a bubble.
                    val offset = draft.numberOffset
                    draft.comments.forEachIndexed { i, c ->
                        val frame = bubbleFrame(i)
                        Box(Modifier.offset { IntOffset(frame.minX.roundToInt(), frame.minY.roundToInt()) }) {
                            if (i == draft.focused) {
                                Box(Modifier.width(with(density) { expandedW.toFloat().toDp() }).onSizeChanged { sizes["$i-open"] = it }) {
                                    ExpandedBubble(model, i) { collapseBubble() }
                                }
                            } else {
                                CommentBadge(
                                    number = offset + i + 1,
                                    size = PIN_SIZE,
                                    corner = pin(i).corner,
                                    modifier = Modifier
                                        .clickable { model.edit { focus(i) } }
                                        .semantics { contentDescription = "Comment ${offset + i + 1}" + if (c.text.isEmpty()) "" else ": ${c.text}" },
                                )
                            }
                        }
                    }
                }
                val status = draft.status
                if (status != null && draft.focused == null) {
                    Surface(
                        shape = RoundedCornerShape(50),
                        color = MaterialTheme.colorScheme.surface.copy(alpha = 0.92f),
                        modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 12.dp),
                    ) { Text(status, fontSize = 13.sp, modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)) }
                }
            }

                if (!keyboardUp) {
                    CenterAlignedTopAppBar(
                        windowInsets = WindowInsets.systemBars.union(WindowInsets.displayCutout).only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal),
                        modifier = Modifier.align(Alignment.TopCenter),
                        title = {},
                        colors = TopAppBarDefaults.centerAlignedTopAppBarColors(containerColor = Color.Transparent),
                        navigationIcon = {
                            IconButton(
                                onClick = { close() },
                                colors = IconButtonDefaults.iconButtonColors(containerColor = Color.White.copy(alpha = 0.18f), contentColor = Color.White),
                            ) { Icon(Icons.Filled.Close, contentDescription = "Close") }
                        },
                        actions = {
                            AccentButton(
                                onClick = {
                                    collapseBubble()
                                    model.goToConfirm()
                                },
                                modifier = Modifier.padding(end = 8.dp),
                            ) {
                                Icon(Icons.AutoMirrored.Filled.Send, contentDescription = null, modifier = Modifier.size(18.dp))
                                Spacer(Modifier.width(8.dp))
                                Text("Send", fontWeight = FontWeight.SemiBold)
                            }
                        },
                    )
                }
                if (!keyboardUp && column) {
                    ScreenshotColumn(
                        model,
                        onBeforeChange = { collapseBubble() },
                        modifier = Modifier
                            .align(Alignment.TopStart)
                            .windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout))
                            .padding(top = 64.dp, bottom = 80.dp),
                    )
                } else if (!keyboardUp) {
                    ScreenshotStrip(
                        model,
                        onBeforeChange = { collapseBubble() },
                        modifier = Modifier
                            .align(Alignment.TopCenter)
                            .windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout).only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))
                            .padding(top = 64.dp),
                    )
                }
                if (!keyboardUp) {
                    BottomAppBar(
                        containerColor = Color.Transparent,
                        contentColor = Color.White,
                        windowInsets = WindowInsets.systemBars.union(WindowInsets.displayCutout).only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal),
                        modifier = Modifier.align(Alignment.BottomCenter),
                    ) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly, verticalAlignment = Alignment.CenterVertically) {
                            ToolButton(model, FeedbackDraft.Tool.Comment, FeedbackIcons.Comment, "Comment") { keyboard?.hide() }
                            ToolButton(model, FeedbackDraft.Tool.Draw(FeedbackMarkup.Tool.Pen), FeedbackIcons.Pen, "Pen") { keyboard?.hide() }
                            ToolButton(model, FeedbackDraft.Tool.Draw(FeedbackMarkup.Tool.Box), FeedbackIcons.Box, "Box") { keyboard?.hide() }
                            ToolButton(model, FeedbackDraft.Tool.Draw(FeedbackMarkup.Tool.Redact), FeedbackIcons.Redact, "Redact") { keyboard?.hide() }
                            Spacer(Modifier.width(12.dp))
                            IconButton(
                                onClick = { model.edit { undo() } },
                                enabled = draft.canUndo,
                                colors = IconButtonDefaults.iconButtonColors(contentColor = Color.White, disabledContentColor = Color.White.copy(alpha = 0.35f)),
                            ) { Icon(FeedbackIcons.Undo, contentDescription = "Undo") }
                        }
                    }
                }
    }

    if (confirmDiscard) {
        AlertDialog(
            onDismissRequest = { confirmDiscard = false },
            title = { Text("Discard this feedback?") },
            confirmButton = { TextButton(onClick = { confirmDiscard = false; model.close() }) { Text("Discard") } },
            dismissButton = { TextButton(onClick = { confirmDiscard = false }) { Text("Keep editing") } },
        )
    }
}

private val STRIP_HEIGHT = 76.dp
private val THUMB_HEIGHT = 60.dp
/** A thumbnail's width in the column down the left. */
private val COLUMN_THUMB_WIDTH = 46.dp
/** How far the remove x reaches past a thumbnail's top-right corner. */
private val REMOVE_OVERHANG = 6.dp
private val COLUMN_WIDTH = COLUMN_THUMB_WIDTH + 22.dp

/**
 * The report's screenshots above the canvas, when that's the side with room
 * to spare (a screenshot narrower than the space, as on the iPhone Duo, or a
 * landscape one): tap one to show it, the selected
 * one's x removes it with its comments, and "Add another" closes the sheet
 * keeping the draft so the tester can go to another screen.
 */
@Composable
private fun ScreenshotStrip(model: FeedbackSheetModel, onBeforeChange: () -> Unit, modifier: Modifier = Modifier) {
    val shots = model.shots
    Row(
        modifier
            .fillMaxWidth()
            .height(STRIP_HEIGHT)
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        shots.forEachIndexed { i, shot ->
            Thumbnail(model, i, shot, THUMB_HEIGHT * (shot.bitmap.width.toFloat() / max(1, shot.bitmap.height)), THUMB_HEIGHT, onBeforeChange)
        }
        if (model.canAddAnother) {
            Column(
                Modifier
                    .padding(top = 6.dp)
                    .height(THUMB_HEIGHT)
                    .clip(RoundedCornerShape(6.dp))
                    .border(1.dp, Color.White.copy(alpha = 0.5f), RoundedCornerShape(6.dp))
                    .clickable { onBeforeChange(); model.addAnother() }
                    .padding(horizontal = 10.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Icon(Icons.Filled.Add, contentDescription = null, tint = Color.White, modifier = Modifier.size(20.dp))
                Text("Add another screen", color = Color.White, fontSize = 12.sp)
            }
        }
    }
}

/**
 * The same down the left of the canvas, when that's the side with room to
 * spare (a tall screenshot in a wider space, as on a portrait phone): thumbnails
 * stacked top to bottom, scrolling when they don't fit, with a compact Add
 * another pinned below them.
 */
@Composable
private fun ScreenshotColumn(model: FeedbackSheetModel, onBeforeChange: () -> Unit, modifier: Modifier = Modifier) {
    val shots = model.shots
    Column(
        modifier.width(COLUMN_WIDTH).fillMaxHeight().padding(start = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(vertical = 6.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            shots.forEachIndexed { i, shot ->
                Thumbnail(model, i, shot, COLUMN_THUMB_WIDTH, COLUMN_THUMB_WIDTH * (shot.bitmap.height.toFloat() / max(1, shot.bitmap.width)), onBeforeChange)
            }
        }
        if (model.canAddAnother) {
            Column(
                Modifier
                    // Lines up under the thumbnails, which leave room on the right for the x.
                    .padding(end = REMOVE_OVERHANG, top = 8.dp, bottom = 8.dp)
                    .size(COLUMN_THUMB_WIDTH, COLUMN_THUMB_WIDTH + 4.dp)
                    .clip(RoundedCornerShape(6.dp))
                    .border(1.dp, Color.White.copy(alpha = 0.5f), RoundedCornerShape(6.dp))
                    .clickable { onBeforeChange(); model.addAnother() }
                    .semantics { contentDescription = "Add another screen" },
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Icon(Icons.Filled.Add, contentDescription = null, tint = Color.White, modifier = Modifier.size(20.dp))
                Text("Add", color = Color.White, fontSize = 11.sp)
            }
        }
    }
}

/** One screenshot's thumbnail, with the selected one's remove x inside the space it takes up. */
@Composable
private fun Thumbnail(model: FeedbackSheetModel, i: Int, shot: FeedbackShakeScreenshot, width: androidx.compose.ui.unit.Dp, height: androidx.compose.ui.unit.Dp, onBeforeChange: () -> Unit) {
    val shots = model.shots
    val selected = i == model.draft.selected
    val thumb = remember(shot.bitmap) { shot.bitmap.asImageBitmap() }
    val shape = RoundedCornerShape(6.dp)
    Box(Modifier.padding(top = REMOVE_OVERHANG, end = REMOVE_OVERHANG)) {
        Image(
            thumb,
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = Modifier
                .size(width, height)
                .clip(shape)
                .border(if (selected) 2.dp else 1.dp, if (selected) Color.White else Color.White.copy(alpha = 0.35f), shape)
                .graphicsAlpha(if (selected) 1f else 0.7f)
                .clickable { onBeforeChange(); model.select(i) }
                .semantics { contentDescription = "Screenshot ${i + 1} of ${shots.size}"; this.selected = selected },
        )
        if (selected && shots.size > 1) {
            Box(
                Modifier
                    .align(Alignment.TopEnd)
                    .offset(x = REMOVE_OVERHANG, y = -REMOVE_OVERHANG)
                    .size(22.dp)
                    .background(FeedbackRed, CircleShape)
                    .border(1.5.dp, Color.White, CircleShape)
                    .clickable { onBeforeChange(); model.remove(i) }
                    .semantics { contentDescription = "Remove screenshot ${i + 1}" },
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Filled.Close, contentDescription = null, tint = Color.White, modifier = Modifier.size(14.dp)) }
        }
    }
}

private fun Modifier.graphicsAlpha(alpha: Float) = this.then(Modifier.graphicsLayer { this.alpha = alpha })

@Composable
private fun LocalConfigurationHeightPx(): Float {
    val view = androidx.compose.ui.platform.LocalView.current
    return view.rootView.height.toFloat()
}

@Composable
private fun ToolButton(model: FeedbackSheetModel, tool: FeedbackDraft.Tool, icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, onSelect: () -> Unit) {
    val selected = model.draft.tool == tool
    IconButton(
        onClick = {
            model.edit { select(tool) }
            if (model.draft.focused == null) onSelect()
        },
        colors = IconButtonDefaults.iconButtonColors(
            containerColor = if (selected) FeedbackAccent else Color.Transparent,
            contentColor = if (selected) FeedbackOnAccent else Color.White,
        ),
        modifier = Modifier.then(if (selected) Modifier.border(1.5.dp, FeedbackOnAccent, CircleShape) else Modifier).semantics { contentDescription = label + if (selected) ", selected" else "" },
    ) { Icon(icon, contentDescription = null) }
}

/** The open comment: its text, a menu with Delete comment, and a check that closes it. */
@Composable
private fun ExpandedBubble(model: FeedbackSheetModel, index: Int, onDone: () -> Unit) {
    val draft = model.draft
    val focus = remember { FocusRequester() }
    var menu by remember { mutableStateOf(false) }
    LaunchedEffect(index) { runCatching { focus.requestFocus() } }
    val shape = RoundedCornerShape(16.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .shadow(12.dp, shape)
            .background(MaterialTheme.colorScheme.surface, shape)
            .noteOutline(16.dp)
            .padding(start = 4.dp, end = 8.dp, top = 4.dp, bottom = 8.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Column(Modifier.weight(1f)) {
            TextField(
                value = draft.focusedText,
                onValueChange = { v -> model.edit { focusedText = v } },
                placeholder = { Text("Comment ${draft.numberOffset + index + 1}") },
                minLines = 2,
                maxLines = 5,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { onDone() }),
                colors = TextFieldDefaults.colors(
                    focusedContainerColor = Color.Transparent,
                    unfocusedContainerColor = Color.Transparent,
                    focusedIndicatorColor = Color.Transparent,
                    unfocusedIndicatorColor = Color.Transparent,
                    cursorColor = MaterialTheme.colorScheme.primary,
                ),
                modifier = Modifier.fillMaxWidth().focusRequester(focus),
            )
            draft.status?.let { Text(it, color = FeedbackRed, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 16.dp)) }
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.padding(top = 4.dp)) {
            Box {
                IconButton(onClick = { menu = true }, modifier = Modifier.size(32.dp)) {
                    Icon(Icons.Filled.MoreVert, contentDescription = "More for comment ${draft.numberOffset + index + 1}", tint = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                    DropdownMenuItem(
                        text = { Text("Delete comment", color = FeedbackRed) },
                        leadingIcon = { Icon(Icons.Filled.Delete, contentDescription = null, tint = FeedbackRed) },
                        onClick = { menu = false; model.edit { deleteFocused() } },
                    )
                }
            }
            Box(
                Modifier.size(32.dp).background(FeedbackAccent, CircleShape).border(1.5.dp, FeedbackOnAccent, CircleShape).clickable { onDone() }.semantics { contentDescription = "Done" },
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Filled.Check, contentDescription = null, tint = FeedbackOnAccent, modifier = Modifier.size(20.dp)) }
        }
    }
}

/** The confirmation step: the summary, the numbered comments, the message, the sender and Send. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun FeedbackConfirmScreen(model: FeedbackSheetModel) {
    val draft = model.draft
    val keyboard = LocalSoftwareKeyboardController.current
    BackHandler(enabled = !model.sending) { model.backToEdit() }
    val sent = draft.pagesToSend(model.maxScreenshots).filter { it in model.shots.indices }
    Scaffold(
        containerColor = SheetColors.background(),
        // The container isn't a scheme colour, so Material can't pick the content colour for it.
        contentColor = MaterialTheme.colorScheme.onSurface,
        contentWindowInsets = WindowInsets.safeDrawing,
        topBar = {
            CenterAlignedTopAppBar(
                title = { Text("Send feedback", fontWeight = FontWeight.SemiBold, fontSize = 17.sp) },
                colors = TopAppBarDefaults.centerAlignedTopAppBarColors(containerColor = SheetColors.background()),
                navigationIcon = {
                    TextButton(onClick = { model.backToEdit() }, enabled = !model.sending) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Back")
                    }
                },
            )
        },
        bottomBar = {
            Column(
                Modifier
                    .fillMaxWidth()
                    .background(SheetColors.background().copy(alpha = 0.92f))
                    .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal))
                    .padding(horizontal = 20.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                model.error?.let { Text(it, color = FeedbackRed, fontSize = 15.sp) }
                AccentButton(
                    onClick = { keyboard?.hide(); model.send() },
                    enabled = model.canSend,
                    modifier = Modifier.fillMaxWidth().height(50.dp),
                ) {
                    if (model.sending) {
                        CircularProgressIndicator(color = FeedbackOnAccent, strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(10.dp))
                    }
                    Text(model.sendTitle, fontWeight = FontWeight.SemiBold, fontSize = 17.sp)
                }
            }
        },
    ) { padding ->
        Column(
            Modifier
                .fillMaxSize()
                .padding(padding)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            // The summary: each screenshot sent, rounded like the display at the size it's drawn.
            Row(
                Modifier.fillMaxWidth().height(230.dp).padding(top = 4.dp).horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val density = LocalDensity.current
                for (page in sent) {
                    val bitmap = model.shots[page].bitmap
                    val image = remember(bitmap) { bitmap.asImageBitmap() }
                    val aspect = bitmap.width.toFloat() / max(1, bitmap.height)
                    val h = with(density) { 226.dp.toPx() }
                    val w = h * aspect
                    val shape = RoundedCornerShape(with(density) { model.corner(w).toDp() })
                    val p = draft.pages[page]
                    AnnotatedScreenshot(
                        image = image,
                        draft = draft,
                        badge = 18.dp,
                        showFocus = false,
                        page = page,
                        modifier = Modifier
                            .size(with(density) { w.toDp() }, with(density) { h.toDp() })
                            .shadow(8.dp, shape)
                            .clip(shape)
                            .border(1.dp, Color.Gray.copy(alpha = 0.3f), shape)
                            .semantics { contentDescription = FeedbackLimits.screenshotSummary(p.comments.size, p.markup.size) },
                    )
                }
            }
            val listed = sent.flatMap { page -> draft.pages[page].comments.mapIndexed { i, c -> (draft.numberOffset(page) + i + 1) to c } }
            if (listed.isNotEmpty()) {
                Column(Modifier.fillMaxWidth().background(SheetColors.card(), RoundedCornerShape(12.dp))) {
                    listed.forEachIndexed { i, (number, comment) ->
                        Row(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.Top) {
                            CommentBadge(number = number, size = 22.dp)
                            Spacer(Modifier.width(10.dp))
                            Text(comment.text, fontSize = 16.sp, modifier = Modifier.weight(1f).padding(top = 1.dp))
                        }
                        if (i < listed.size - 1) HorizontalDivider(Modifier.padding(start = 46.dp))
                    }
                }
            }
            model.options?.let { FeedbackOptionsRows(model, it) }
            if (model.isLocal) {
                // A local destination takes the picture alone, so anything written stays behind.
                if (draft.hasContent) {
                    Text(
                        "Only the picture and its drawings are included, not the written comments.",
                        fontSize = 13.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            } else {
                TextField(
                    value = draft.message,
                    onValueChange = { v -> model.edit { message = v } },
                    placeholder = { Text(if (listed.isEmpty()) "What happened?" else "Anything about the whole screen?") },
                    minLines = 3,
                    maxLines = 8,
                    shape = RoundedCornerShape(12.dp),
                    colors = TextFieldDefaults.colors(
                        focusedContainerColor = SheetColors.card(),
                        unfocusedContainerColor = SheetColors.card(),
                        focusedIndicatorColor = Color.Transparent,
                        unfocusedIndicatorColor = Color.Transparent,
                    ),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            Sender(model)
        }
    }
}

@Composable
private fun Sender(model: FeedbackSheetModel) {
    val clipboard = LocalClipboardManager.current
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        when (val state = model.signIn) {
            is FeedbackSheetModel.SignIn.Code -> {
                val code = state.code
                Column(
                    Modifier.fillMaxWidth().background(SheetColors.card(), RoundedCornerShape(12.dp)).padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Text("Enter this code on GitHub to sign in:", fontSize = 15.sp)
                    Text(code.userCode, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold, fontSize = 28.sp)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        AccentButton(onClick = {
                            clipboard.setText(AnnotatedString(code.userCode))
                            model.openUrl(code.verificationUri)
                        }) {
                            Icon(FeedbackIcons.OpenInNew, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Copy code and open GitHub")
                        }
                        Spacer(Modifier.weight(1f))
                        TextButton(onClick = { model.cancelSignIn() }) { Text("Cancel") }
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.size(14.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Waiting for GitHub…", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            FeedbackSheetModel.SignIn.Starting -> Row(verticalAlignment = Alignment.CenterVertically) {
                CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Text("Signing in…", color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.weight(1f))
                TextButton(onClick = { model.cancelSignIn() }) { Text("Cancel") }
            }
            else -> {
                val login = model.login
                if (login != null && model.isLocal) {
                    // A local destination has no sender.
                } else if (login != null) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(buildAnnotatedString {
                            append("Sending as ")
                            withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("@$login") }
                        })
                        Spacer(Modifier.weight(1f))
                        TextButton(onClick = { model.signOut() }) { Text("Sign out") }
                    }
                } else {
                    OutlinedButton(onClick = { model.startSignIn() }) { Text("Sign in with GitHub") }
                    Text(
                        if (model.options == null) "Replies reach you through GitHub only when you're signed in."
                        else "Sending to a product needs a sign-in. Sharing and saving don't.",
                        fontSize = 13.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                (state as? FeedbackSheetModel.SignIn.Failed)?.let { Text(it.message, fontSize = 13.sp, color = FeedbackRed) }
            }
        }
    }
}

/** After sending: "Sent." and the issue link, or the inbox text when there is no issue yet. */
@Composable
internal fun FeedbackSentScreen(model: FeedbackSheetModel, receipt: FeedbackReceipt) {
    FinishedScreen(model, "Sent.") {
        val issue = receipt.issue
        if (receipt.isInbox || issue == null) {
            // No issue yet: the report waits in the relay's inbox, or went to one adapter that files none.
            val adapter = model.sentAdapter
            val inbox = if (adapter != null && adapter != "inbox") "Report ${receipt.number}, for ${ReportDestination.adapterName(adapter)}."
            else FeedbackCopy.inboxSent(receipt.number, model.signedIn)
            Text(inbox, fontSize = 17.sp, color = MaterialTheme.colorScheme.onSurface, textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = 32.dp))
        } else {
            TextButton(onClick = { model.openUrl(issue) }) {
                Text(if (receipt.isLocal) "Review #${receipt.number} (local)" else "Issue #${receipt.number}", fontWeight = FontWeight.Medium, fontSize = 17.sp)
                Spacer(Modifier.width(6.dp))
                Icon(FeedbackIcons.OpenInNew, contentDescription = null, modifier = Modifier.size(18.dp))
            }
        }
        receipt.title?.let {
            Text(it, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = 32.dp))
        }
    }
}

/** After a local destination: what happened, with no report number. */
@Composable
internal fun FeedbackLocalScreen(model: FeedbackSheetModel, result: LocalResult) {
    FinishedScreen(model, result.title) {
        Text(result.detail, fontSize = 17.sp, color = MaterialTheme.colorScheme.onSurface, textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = 32.dp))
        if (result.canReturn) TextButton(onClick = { model.returnToConfirm() }) { Text("Back to the report", fontSize = 17.sp) }
    }
}

/** The last step: a check mark, what happened, and Done. */
@Composable
private fun FinishedScreen(model: FeedbackSheetModel, title: String, detail: @Composable ColumnScope.() -> Unit) {
    BackHandler { model.close() }
    Column(
        Modifier
            .fillMaxSize()
            .background(SheetColors.background())
            .windowInsetsPadding(WindowInsets.safeDrawing),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Spacer(Modifier.weight(1f))
        Box(
            Modifier.size(64.dp).background(FeedbackAccent, CircleShape).border(2.dp, FeedbackOnAccent, CircleShape),
            contentAlignment = Alignment.Center,
        ) { Icon(Icons.Filled.Check, contentDescription = null, tint = FeedbackOnAccent, modifier = Modifier.size(32.dp)) }
        Text(title, fontSize = 28.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurface)
        detail()
        Spacer(Modifier.weight(1f))
        AccentButton(
            onClick = { model.close() },
            modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(bottom = 12.dp).height(50.dp),
        ) { Text("Done", fontWeight = FontWeight.SemiBold, fontSize = 17.sp) }
    }
}
