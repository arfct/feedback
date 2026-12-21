package com.artifact.revisionkit

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.os.Bundle
import android.provider.Settings
import android.util.Log
import android.view.Choreographer
import android.view.View
import android.view.ViewGroup
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.ViewCompositionStrategy
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.findViewTreeLifecycleOwner
import androidx.lifecycle.setViewTreeLifecycleOwner
import androidx.savedstate.SavedStateRegistry
import androidx.savedstate.SavedStateRegistryController
import androidx.savedstate.SavedStateRegistryOwner
import androidx.savedstate.setViewTreeSavedStateRegistryOwner
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

/**
 * The floating feedback button: a round red button a shake puts over the app.
 * It first rests at the bottom of the left edge. It drags anywhere and settles
 * against the left edge, or the right once it's past two thirds of the way
 * across (or flung that way), keeping the height it was dropped at, or the
 * bottom when dropped in the bottom quarter; thrown off any edge of the screen
 * ([FloatingButtonLayout.flingExit]), it flies off and hides, as "Hide button"
 * does, until the next shake or [Feedback.showButton]. A tap turns it into a
 * menu (add this screen, send feedback, feedback settings, hide the button).
 * Once the tray has screenshots, a badge on the button counts them.
 *
 * It's a view added to the resumed activity's decor view, so it needs no
 * overlay permission, and it follows the tester from activity to activity.
 * Every capture hides it (with its menu and badge) and waits for a frame
 * drawn without it ([hideForCapture]), so it is never in the screenshot,
 * wherever it is: resting, dragged, flying off or mid-entrance.
 *
 * Each time it appears from hidden it flies in fast from a side of the
 * screen, ricochets, falls into the bottom-left corner, and opens its menu ([FloatingButtonEntrance]),
 * unless the system's animations are off.
 */
internal class FloatingButtonController {
    var shown by mutableStateOf(false)
        private set
    var menuOpen by mutableStateOf(false)
    internal var placement by mutableStateOf(FloatingButtonLayout.Placement.DEFAULT)

    private var view: ComposeView? = null
    private var host: Activity? = null
    private var hiddenForCapture = false
    /** Captures waiting for the frames without the button; null when no hide is under way. */
    private var hideWaiters: MutableList<() -> Unit>? = null
    /** [captureWithout] calls not yet finished; the button comes back after the last one. */
    private var capturesInFlight = 0

    /** A throw, in dp/s, for the composition to play as if the tester had flung the button (debug hook). */
    var pendingFling by mutableStateOf<Offset?>(null)

    /** Bumped when the button appears from hidden; the composition plays the entrance once per bump. */
    var entrances by mutableIntStateOf(0)
        private set
    var entrancePending = false
        private set

    /**
     * Marks the entrance played. Only a finished or interrupted entrance calls
     * this: one cut off by a rotation (a shake can rotate the phone) plays
     * again in the new composition.
     */
    fun finishEntrance() {
        entrancePending = false
    }

    fun show() {
        if (!shown) {
            Log.i(TAG, "feedback button shown")
            entrancePending = true
            entrances++
        }
        shown = true
        Feedback.currentActivity?.let(::attach)
    }

    fun hide() {
        if (shown) Log.i(TAG, "feedback button hidden")
        shown = false
        menuOpen = false
        detach()
    }

    fun openMenu() {
        if (!shown) show()
        menuOpen = true
        Log.i(TAG, "feedback button menu opened")
    }

    fun loadPlacement(context: Context) {
        placement = FeedbackPreferences.placement(context)
    }

    fun place(context: Context?, placement: FloatingButtonLayout.Placement) {
        this.placement = placement
        context?.let { FeedbackPreferences.setPlacement(it, placement) }
    }

    fun attach(activity: Activity) {
        if (!shown) return
        if (host === activity && view?.parent != null) return
        detach()
        val decor = activity.window?.decorView as? ViewGroup ?: return
        val compose = ComposeView(activity).apply {
            setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnDetachedFromWindow)
            // Activities that aren't ComponentActivity have no lifecycle owner for Compose.
            if (decor.findViewTreeLifecycleOwner() == null) OverlayOwner().install(this)
            setContent { FloatingFeedbackButton(this@FloatingButtonController) }
            elevation = 1000f
            visibility = if (hiddenForCapture) View.INVISIBLE else View.VISIBLE
        }
        decor.addView(compose, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        view = compose
        host = activity
    }

    fun detach(activity: Activity? = null) {
        if (activity != null && activity !== host) return
        view?.let { (it.parent as? ViewGroup)?.removeView(it) }
        view = null
        host = null
    }

    /**
     * Hides the button, its menu and badge, and runs [then] once a frame
     * without them has been drawn, so the capture leaves them out. A capture
     * that asks while an earlier hide is still waiting for its frames waits
     * with it, rather than reading a surface that may still show the button.
     */
    fun hideForCapture(then: () -> Unit) {
        hiddenForCapture = true
        menuOpen = false
        hideWaiters?.let { it += then; return }
        val current = view
        // Not on screen, or hidden at least two frames ago.
        if (current == null || current.visibility != View.VISIBLE || current.parent == null) return then()
        current.visibility = View.INVISIBLE
        val waiters = mutableListOf(then)
        hideWaiters = waiters
        // One frame to draw without it, one for it to reach the surface.
        Choreographer.getInstance().postFrameCallback {
            Choreographer.getInstance().postFrameCallback {
                hideWaiters = null
                waiters.forEach { it() }
            }
        }
    }

    /** Brings the button back after the sheet closes, unless a capture is still reading the screen. */
    fun restore() {
        if (capturesInFlight > 0) return
        hiddenForCapture = false
        view?.visibility = View.VISIBLE
    }

    /**
     * Captures [activity]'s window without the button or its menu, then puts
     * them back as they were. The sheet's capture keeps the button hidden
     * instead, until the sheet closes ([hideForCapture], [restore]).
     */
    fun captureWithout(activity: Activity, done: (Bitmap?) -> Unit) {
        val wasOpen = menuOpen
        capturesInFlight++
        hideForCapture {
            WindowCapture.capture(activity.window) { bitmap ->
                capturesInFlight--
                if (capturesInFlight == 0 && !Feedback.presenter.isPresenting) {
                    restore()
                    if (wasOpen && shown) menuOpen = true
                }
                done(bitmap)
            }
        }
    }
}

/** A lifecycle for the button's view in an activity that doesn't provide one. */
private class OverlayOwner : SavedStateRegistryOwner {
    private val registry = LifecycleRegistry(this)
    private val controller = SavedStateRegistryController.create(this)
    override val lifecycle: Lifecycle get() = registry
    override val savedStateRegistry: SavedStateRegistry get() = controller.savedStateRegistry

    fun install(view: View) {
        controller.performRestore(Bundle())
        registry.currentState = Lifecycle.State.RESUMED
        view.setViewTreeLifecycleOwner(this)
        view.setViewTreeSavedStateRegistryOwner(this)
        view.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(v: View) {}
            override fun onViewDetachedFromWindow(v: View) {
                registry.currentState = Lifecycle.State.DESTROYED
            }
        })
    }
}

private val ButtonSize = 56.dp
private val MenuWidth = 232.dp
private val MenuRowHeight = 52.dp
private val MenuPadding = 8.dp
private val EdgeMargin = 12.dp

private class MenuItem(val label: String, val icon: ImageVector, val enabled: Boolean = true, val action: () -> Unit)

/** "Send feedback", with the tray's count once it has any. */
internal fun sendFeedbackLabel(count: Int) = if (count == 0) "Send feedback" else "Send feedback ($count)"

/** "Add this screen", or why it can't once the tray is full. */
internal fun addScreenLabel(count: Int) = if (count >= FeedbackLimits.MAX_SCREENSHOTS) "Limit reached: ${FeedbackLimits.MAX_SCREENSHOTS} screenshots" else "Add this screen"

@Composable
internal fun FloatingFeedbackButton(controller: FloatingButtonController) {
    val count = Feedback.tray.items.size
    val items = listOf(
        MenuItem(addScreenLabel(count), FeedbackIcons.Camera, enabled = count < FeedbackLimits.MAX_SCREENSHOTS) {
            controller.menuOpen = false
            Feedback.addScreen("feedback button")
        },
        MenuItem(sendFeedbackLabel(count), FeedbackIcons.ChatBubble) { controller.menuOpen = false; Feedback.presenter.presentTray("feedback button") },
        MenuItem("Feedback settings", Icons.Filled.Settings) { controller.menuOpen = false; Feedback.presentSettings() },
        MenuItem("Hide button", Icons.Filled.Close) { controller.hide() },
    )
    val progress by animateFloatAsState(
        targetValue = if (controller.menuOpen) 1f else 0f,
        animationSpec = spring(dampingRatio = 0.82f, stiffness = 520f),
        label = "menu",
    )
    FeedbackMaterialTheme {
        Box(Modifier.fillMaxSize()) {
            if (progress > 0.001f) {
                // Outside the menu: a light scrim that closes it.
                Box(
                    Modifier
                        .fillMaxSize()
                        .background(Color.Black.copy(alpha = 0.18f * progress))
                        .pointerInput(Unit) { detectTapGestures { controller.menuOpen = false } },
                )
            }
            ButtonAndMenu(controller, items, progress, count)
        }
    }
}

@Composable
private fun ButtonAndMenu(controller: FloatingButtonController, items: List<MenuItem>, progress: Float, count: Int) {
    val density = LocalDensity.current
    val context = androidx.compose.ui.platform.LocalContext.current
    // The whole window, in the same space as the area: the area's offset in it, and its size.
    var screen by remember { mutableStateOf<Rect?>(null) }
    BoxWithConstraints(
        Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing).padding(EdgeMargin).onGloballyPositioned { coordinates ->
            val inRoot = coordinates.positionInRoot()
            val root = coordinates.findRootCoordinates().size
            screen = Rect(-inRoot.x.toDouble(), -inRoot.y.toDouble(), root.width.toDouble(), root.height.toDouble())
        },
    ) {
        val button = with(density) { ButtonSize.toPx() }.toDouble()
        val area = Rect(0.0, 0.0, constraints.maxWidth.toDouble(), constraints.maxHeight.toDouble())
        val rest = FloatingButtonLayout.origin(area, button, controller.placement)
        // An entrance starts off screen, so the first frame doesn't flash the button at its edge.
        val start = if (controller.entrancePending) Point(area.minX - button * 2, area.minY) else rest
        val position = remember { Animatable(Offset(start.x.toFloat(), start.y.toFloat()), Offset.VectorConverter) }
        var dragging by remember { mutableStateOf(false) }
        var bouncing by remember { mutableStateOf(false) }
        var flinging by remember { mutableStateOf(false) }
        // The insets arrive after the first frame; the entrance follows the area as it is now.
        val currentArea = androidx.compose.runtime.rememberUpdatedState(area)
        val currentScreen = androidx.compose.runtime.rememberUpdatedState(screen ?: area)
        val scope = rememberCoroutineScope()

        /**
         * Throws the button off the screen when [velocity] (px/s) from where it
         * is now is a throw past an edge, then hides it as "Hide button" does.
         * False when it isn't, and the button should settle.
         */
        fun fling(velocity: Offset): Boolean {
            val from = Point(position.value.x.toDouble(), position.value.y.toDouble())
            val v = Point(velocity.x.toDouble(), velocity.y.toDouble())
            val bounds = currentScreen.value
            val center = Point(from.x + button / 2, from.y + button / 2)
            val edge = FloatingButtonLayout.flingExit(center, v, bounds, FloatingButtonLayout.FLING_EXIT_SPEED_DP * density.density) ?: return false
            val target = FloatingButtonLayout.flingTarget(from, v, bounds, button, edge)
            val speed = kotlin.math.max(1.0, kotlin.math.hypot(v.x, v.y))
            val millis = (kotlin.math.hypot(target.x - from.x, target.y - from.y) / speed * 1000).toInt().coerceIn(120, 350)
            Log.i(TAG, "feedback button flung off the ${edge.name.lowercase()} edge at ${(speed / density.density).roundToInt()} dp/s")
            flinging = true
            controller.finishEntrance()
            scope.launch {
                try {
                    position.animateTo(Offset(target.x.toFloat(), target.y.toFloat()), tween(millis, easing = LinearOutSlowInEasing))
                } finally {
                    controller.hide()
                }
            }
            return true
        }

        LaunchedEffect(controller.pendingFling) {
            val velocity = controller.pendingFling ?: return@LaunchedEffect
            controller.pendingFling = null
            if (!fling(velocity * density.density)) Log.i(TAG, "feedback button throw ${velocity.x.roundToInt()},${velocity.y.roundToInt()} dp/s stays on screen")
        }
        LaunchedEffect(rest) {
            if (!dragging && !bouncing && !flinging) position.animateTo(Offset(rest.x.toFloat(), rest.y.toFloat()), spring(dampingRatio = 0.75f, stiffness = 400f))
        }
        LaunchedEffect(controller.entrances) {
            if (!controller.entrancePending) return@LaunchedEffect
            val scale = Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f)
            if (scale == 0f) {
                controller.finishEntrance()
                return@LaunchedEffect
            }
            val entrance = FloatingButtonEntrance(currentArea.value, button)
            bouncing = true
            Log.i(TAG, "feedback button entrance")
            try {
                position.snapTo(Offset(entrance.position.x.toFloat(), entrance.position.y.toFloat()))
                var last = withFrameNanos { it }
                while (!entrance.done && !dragging && !flinging && !controller.menuOpen) {
                    val now = withFrameNanos { it }
                    entrance.step((now - last) / 1e9 / scale, currentArea.value)
                    last = now
                    position.snapTo(Offset(entrance.position.x.toFloat(), entrance.position.y.toFloat()))
                }
            } finally {
                bouncing = false
            }
            controller.finishEntrance()
            if (dragging || flinging) return@LaunchedEffect
            Log.i(TAG, "feedback button entrance done after ${"%.2f".format(entrance.elapsed)}s, ${entrance.bounces} bounces")
            val placement = entrance.placement()
            controller.place(context, placement)
            val target = FloatingButtonLayout.origin(currentArea.value, button, placement)
            position.animateTo(Offset(target.x.toFloat(), target.y.toFloat()), spring(dampingRatio = 0.7f, stiffness = 380f))
            // The entrance ends with the menu open, so the tester sees what the button does.
            if (!dragging && !flinging && controller.shown && !controller.menuOpen) controller.openMenu()
        }

        val origin = Point(position.value.x.toDouble(), position.value.y.toDouble())
        val menuSize = with(density) {
            Size(MenuWidth.toPx().toDouble(), (MenuRowHeight * items.size + MenuPadding * 2).toPx().toDouble())
        }
        val menu = FloatingButtonLayout.menu(area, button, origin, menuSize)
        val p = progress.toDouble()
        fun mix(a: Double, b: Double) = a + (b - a) * p
        val x = mix(origin.x, menu.x)
        val y = mix(origin.y, menu.y)
        val w = mix(button, menu.width)
        val h = mix(button, menu.height)
        val corner = with(density) { (ButtonSize / 2).toPx() + ((20.dp - ButtonSize / 2).toPx()) * progress }
        val shape = RoundedCornerShape(with(density) { corner.toDp() })
        val anchorRight = origin.x + button / 2 >= area.midX
        val anchorBottom = origin.y + button / 2 > area.midY
        val anchor = when {
            anchorRight && anchorBottom -> Alignment.BottomEnd
            anchorRight -> Alignment.TopEnd
            anchorBottom -> Alignment.BottomStart
            else -> Alignment.TopStart
        }
        val velocity = remember { VelocityTracker() }

        Box(
            Modifier
                .offset { IntOffset(x.roundToInt(), y.roundToInt()) }
                .size(with(density) { w.toFloat().toDp() }, with(density) { h.toFloat().toDp() })
                .graphicsLayer {
                    shadowElevation = 6.dp.toPx()
                    this.shape = shape
                    clip = true
                }
                .background(lerp(FeedbackAccent, SheetColors.card(), (progress * 1.6f).coerceAtMost(1f)))
                .border(1.5.dp, FeedbackOnAccent.copy(alpha = (1f - progress * 2f).coerceIn(0f, 1f)), shape)
                .then(
                    if (controller.menuOpen || flinging) Modifier
                    else Modifier
                        .semantics { contentDescription = if (count == 0) "Feedback" else "Feedback, $count screenshot${if (count == 1) "" else "s"}" }
                        .clickable(role = Role.Button) { controller.openMenu() }
                        .pointerInput(Unit) {
                            // Where the finger is, in the area's space, and where it took the button.
                            var pointer = Offset.Zero
                            var grab = Offset.Zero
                            detectDragGestures(
                                onDragStart = { start ->
                                    dragging = true
                                    grab = start
                                    pointer = position.value + start
                                    velocity.resetTracking()
                                },
                                onDragEnd = {
                                    dragging = false
                                    val v = velocity.calculateVelocity()
                                    if (!fling(Offset(v.x, v.y))) {
                                        // The area as it is now: the insets can arrive after the gesture began.
                                        val now = currentArea.value
                                        val placement = FloatingButtonLayout.drop(now, button, Point(position.value.x.toDouble(), position.value.y.toDouble()), v.x.toDouble())
                                        controller.place(context, placement)
                                        val target = FloatingButtonLayout.origin(now, button, placement)
                                        scope.launch { position.animateTo(Offset(target.x.toFloat(), target.y.toFloat()), spring(dampingRatio = 0.7f, stiffness = 380f)) }
                                    }
                                },
                                onDragCancel = { dragging = false },
                            ) { change, amount ->
                                change.consume()
                                pointer += amount
                                velocity.addPosition(change.uptimeMillis, pointer)
                                // Follows the finger, kept inside the area.
                                val next = FloatingButtonLayout.clamp(currentArea.value, button, Point((pointer.x - grab.x).toDouble(), (pointer.y - grab.y).toDouble()))
                                scope.launch { position.snapTo(Offset(next.x.toFloat(), next.y.toFloat())) }
                            }
                        },
                ),
        ) {
            if (progress < 0.5f) {
                Icon(
                    FeedbackIcons.ChatBubble,
                    contentDescription = null,
                    tint = FeedbackOnAccent,
                    modifier = Modifier.align(anchor).size(ButtonSize).wrapContentSize().size(26.dp).graphicsLayer { alpha = 1f - progress * 2f },
                )
            } else {
                Box(
                    Modifier
                        .align(anchor)
                        .requiredSize(MenuWidth, MenuRowHeight * items.size + MenuPadding * 2)
                        .graphicsLayer { alpha = (progress - 0.5f) * 2f },
                ) {
                    Column(Modifier.padding(vertical = MenuPadding)) {
                        for (item in items) MenuRow(item)
                    }
                }
            }
        }
        // The tray's count, on the button's top corner toward the screen's middle.
        if (count > 0 && progress < 0.5f) {
            val badge = with(density) { 22.dp.toPx() }
            val bx = if (anchorRight) origin.x - badge * 0.25 else origin.x + button - badge * 0.75
            val by = origin.y - badge * 0.25
            Box(
                Modifier
                    .offset { IntOffset(bx.roundToInt(), by.roundToInt()) }
                    .size(22.dp)
                    .graphicsLayer { alpha = 1f - progress * 2f }
                    .background(FeedbackOnAccent, androidx.compose.foundation.shape.CircleShape)
                    .padding(1.5.dp)
                    .background(FeedbackAccent, androidx.compose.foundation.shape.CircleShape),
                contentAlignment = Alignment.Center,
            ) { Text("$count", color = FeedbackOnAccent, fontSize = 12.sp, fontWeight = androidx.compose.ui.text.font.FontWeight.Bold) }
        }
    }
}

@Composable
private fun MenuRow(item: MenuItem) {
    Row(
        Modifier
            .fillMaxWidth()
            .height(MenuRowHeight)
            .clip(RoundedCornerShape(12.dp))
            .clickable(role = Role.Button, enabled = item.enabled, onClick = item.action)
            .padding(horizontal = 16.dp)
            .graphicsLayer { alpha = if (item.enabled) 1f else 0.45f },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(item.icon, contentDescription = null, tint = androidx.compose.material3.MaterialTheme.colorScheme.onSurface, modifier = Modifier.size(22.dp))
        Spacer(Modifier.width(14.dp))
        Text(item.label, fontSize = 16.sp, color = androidx.compose.material3.MaterialTheme.colorScheme.onSurface)
    }
}
