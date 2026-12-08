# Floating feedback button

A third way into FeedbackKit, Android first: shaking the phone puts a round, draggable chat button over the app, and tapping it opens a menu to take a screenshot (the normal sheet), open Feedback settings, or hide the button. Asked for by Nicholas in Discord #a-feedback on 2026-12-07.

This reverses two settled points of [the Android plan](2026-11-28-android-feedbackkit.md): point 2 (no shake on any platform) and, in point 5, the in-app floating button. A shake no longer opens the sheet by itself, which was the reason shake was dropped: it shows a button the tester chooses to use.

## Settled

1. **Shake shows the button; it never opens the sheet.** `FeedbackTrigger.Shake` joins `Screenshot`, and both are on by default. The accelerometer is read only while an activity is resumed, at the game rate, with no permission.
2. **What a shake is.** At least half the samples in the last half second over 13 m/s² (gravity included), spanning at least 250 ms, then a one-second cooldown. `ShakeDetector` in `core` is pure and unit-tested against a shake, walking, rest and a single jolt.
3. **The button lives in the app's window.** A `ComposeView` added to the resumed activity's decor view, moved on each resume. No `SYSTEM_ALERT_WINDOW`, no service. It is red (`FeedbackRed`), 56 dp, with a chat bubble.
4. **Dragging.** It drags anywhere inside the safe area, then settles against the nearer side edge, or the one it's flung at (1000 px/s). Its edge and height, as a fraction of the travel, persist in the library's shared preferences, so it returns to the same place after a rotation or a relaunch.
5. **The menu grows out of the button.** It keeps the button's outer edge, and its bottom edge in the lower half of the screen (top edge in the upper half). Rows: Take screenshot, Feedback settings, Hide button. A tap outside closes it.
6. **Never in the screenshot.** Take screenshot hides the button and waits two frames before `PixelCopy`; it comes back when the sheet closes.
7. **The button stays until hidden.** Hide button, or the switch in settings, removes it; the next shake brings it back.
8. **Feedback settings** (`Feedback.presentSettings()`): per-tester switches for the ways in the app offers (shake, screenshot), the button switch, the GitHub sign-in with Sign out, and the product and relay host. The tester can only turn off what the app enabled (`Feedback.activeTriggers`).
9. **The entrance.** Each time the button appears from hidden, it flies in fast from just off the left or right edge (2.6 to 3.4 screen widths/s, a quarter to two-fifths of the way down, with a small upward kick; Nicholas, 2026-12-07), ricochets off the sides and top, falls under gravity tilted 15° toward the bottom right (Nicholas, 2026-12-07), bounces on the bottom until it stops, and rolls into the bottom-right corner; that becomes its saved place. Then its menu pops open (Nicholas, 2026-12-07), unless a drag or a tap already ended the entrance. Asked for by Nicholas on 2026-12-07. Speeds are scaled to the screen (gravity 5 screen heights/s², walls keep 82%, the floor 50%, a roll into the right wall 30%), so it lands at about 1.4 s and rests in the corner at about 2.7 to 3 s; the side walls hold it once it's fully on screen; it stops at 4 s whatever happens. `FloatingButtonEntrance` (Kotlin in `core`, Swift in `Core/`) is pure and tested; the views step it every frame. A drag or a tap ends it where the button is. It doesn't play with system animations off (Android) or Reduce Motion (iOS). A rotation mid-bounce, which a shake can cause, rebuilds the activity on Android and starts the entrance again; on iOS it carries on inside the new area.
10. **Captures without the button.** `Feedback.captureScreen` (Android: a callback with a `Bitmap`; iOS: returns a `UIImage`) captures the app's window without the button or its menu. Android hides the button's view for two frames around `PixelCopy` and puts it and an open menu back; iOS draws only the app's window, never the button's `PassthroughWindow` or the sheet's. Each shake captures the screen this way before the button shows and keeps it as `Feedback.lastShakeScreenshot` (the image, the time, and `Feedback.route`), in memory only, and calls `Feedback.onShakeScreenshot`; nothing uses it yet (Nicholas, 2026-12-07). A system screenshot still shows the button: neither platform lets an app leave its own view out of one.

## iOS

The same button, menu and settings. The shake is UIKit's (`motionEnded` on `UIWindow`), not a detector of our own. The button sits in a window of its own above the app's that never becomes key and passes touches outside it through; the capture draws the app's key window, so the button is never in the screenshot. Layout rules are shared with Android in `FloatingButtonLayout` (tested). Settings is a SwiftUI `Form` in a page sheet; preferences are in `UserDefaults` under `com.artifact.feedback.`. macOS has no shake and no button.

## Open

- The web widget: not built; it has no shake.
- Whether apps should get the button without a shake (always on in internal builds). Not built; `Feedback.showButton()` covers it.
