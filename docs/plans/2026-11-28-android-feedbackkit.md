# Android feedback sheet

The Android counterpart of FeedbackKit (`apple/`): the same sheet, the same relay calls (`POST /v1/reports`, `GET /v1/settings`, the device flow), and the same golden vectors in `fixtures/`, so a report from an Android phone becomes the same GitHub issue as one from an iPhone or the web widget. Tracked in #6.

## Settled

1. **Two ways in, on both native platforms.** A screenshot opens the sheet, and the app opens it from its own controls (`Feedback.present()`, a `FeedbackButton` row). Nothing else opens it by itself.
2. **No shake, on any platform.** (Superseded for Android by [the floating feedback button](2026-12-07-floating-feedback-button.md).) FeedbackKit on iOS drops `FeedbackTriggers.shake`, `deviceDidShakeNotification`, the `UIWindow.motionEnded` override and `.feedbackOnShake()` in the same change. The web widget never had one.
3. **Screenshot detection is Android 14 (API 34) and up.** `Activity.registerScreenCaptureCallback` reports a screenshot of a visible activity. It needs `DETECT_SCREEN_CAPTURE`, a normal permission granted at install, so there is no prompt. The callback carries no image: the sheet captures the app's own window with `PixelCopy`, as iOS draws its key window with `drawHierarchy`. It never reads the system screenshot.
4. **No screenshot trigger below API 34.** The only signal there is a MediaStore observer, which needs a photo-access prompt. Those devices get the app's own controls only.
5. **Not built:** a notification action, an in-app floating button, a Quick Settings tile, a launcher shortcut, an accessibility service. The first two were offered and not chosen; the other three can't capture what the tester was looking at, or need a heavy permission.

## Layout

Following the org's iOS-to-Android ports (`android/` with a pure-JVM core and Compose modules):

- `android/core`: pure Kotlin/JVM. Multipart encoding, the draft rules (limits, tap versus drag, focus, undo), bubble and pin placement, edit layout, meta and title building, the relay client and its error mapping, the device-flow polling. JUnit 5 tests, including the `fixtures/` vectors read in place, as `FixtureTests.swift` and `test/fixtures.test.ts` do.
- `android/feedbackkit`: the Android library. `Feedback.configure(context, product, relay)`, `Feedback.triggers` (`Screenshot` by default, or none), `Feedback.present()` / `dismiss()` / `isPresented`, `Feedback.route`, `FeedbackButton`. The Compose sheet: edit (comment, pen, box, redact, undo; Close and Send), confirm (summary, message, GitHub sign-in through the device flow, Send) and sent. The GitHub token is encrypted with an AES key in the Android Keystore, one per relay host (`EncryptedSharedPreferences` is deprecated).
- `android/demo`: a sample app like `apple/FeedbackDemo`, registered as product `feedback`, with a debug-only intent hook for scripted states and screenshots.

`meta.platform` is `"Android"`; `meta` carries version, build (versionCode), osVersion, the device model (`Build.MANUFACTURER` and `Build.MODEL`), locale, uptime and route, matching the iOS keys.

## Look

The sheet follows the iOS sheet's structure and red (`#ff3b30`) throughout, in Material 3 terms: a top app bar with Close and Send, a bottom bar with the tools, the screenshot fitted to the space between them with the display's corner radius (`RoundedCorner` from `Display`, API 31 and up).

## Exit test

- `./gradlew :core:test` passes, including every vector in `fixtures/`.
- On the `magritte-phone` emulator (API 37), a screenshot taken with `adb shell input keyevent KEYCODE_SYSRQ` or `adb shell input keycombination KEYCODE_POWER KEYCODE_VOLUME_DOWN` fires the screen capture callback and opens the sheet over the demo; `FeedbackButton` opens it from Settings. `adb exec-out screencap` doesn't fire it.
- A report sent from the emulator to a local relay (`npm run review:local`) arrives with the pins, image and `platform: "Android"` meta. The local server answers only to a loopback `Host`, so the emulator reaches it through `adb reverse tcp:5184 tcp:5184` and `127.0.0.1`, not `10.0.2.2`. It has no `GET /v1/settings`, so the sheet falls back to pins mode there.
- Screenshots of edit, confirm and sent beside the iOS demo's same states.
