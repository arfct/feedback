# Android

The native Android version of the feedback sheet. It talks to the same relay as the web widget and the iOS sheet (`POST /v1/reports`), so a report from an Android phone becomes the same GitHub issue.

- `core/`: pure Kotlin/JVM. Multipart encoding, the draft rules, bubble and pin placement, the edit layout, meta and titles, image encoding, the relay client and the device-flow polling. No Android dependencies, so its tests run on the JVM.
- `revision/`: the Android library (namespace `com.artifact.revision`). The screenshot trigger, the window capture, the Compose sheet and the token store. minSdk 26, compileSdk and targetSdk 36.
- `demo/`: a small sample app that uses Revision, like `apple/RevisionDemo`.
- `capture/`: the system capture app, for feedback on any screen: a share target and a Quick Settings tile. See [capture/README.md](capture/README.md).
- `minimal-demo/`: one screen with a Send feedback button, for the inbox (see [Run the minimal demo](#run-the-minimal-demo)).

It's one Gradle build (AGP 9 with its built-in Kotlin) with a wrapper; it needs JDK 21 and the Android SDK.

## Add Revision to an app

1. Include the library. Until it's published, use this repo's Gradle build from a checkout, as a composite build:

   ```kotlin
   // settings.gradle.kts
   includeBuild("../revision/android")
   ```

   ```kotlin
   // app/build.gradle.kts
   dependencies {
       implementation("com.artifact.revision:revision")
   }
   ```

   Or copy `core/` and `revision/` into the app's build as modules and depend on `project(":revision")`. Revision uses Compose and Material 3; the app doesn't have to.

2. Register the app's product in the relay's `vars.PRODUCTS`, the same as for a website (see the root README). A native app sends no `Origin` header, and the relay accepts that.

3. Name the relay in the manifest, inside `<application>`. There is no default: without one, feedback stays off and the log says so.

   ```xml
   <meta-data android:name="revision.relay" android:value="https://review.example.com" />
   ```

   `revision.product` names the product. An app needs it only when the relay can't tell the product from the package name, listed in the product's `surfaces.packages`.

4. Configure it at launch, and add a way in:

   ```kotlin
   import com.artifact.revision.Revision
   import com.artifact.revision.FeedbackButton

   class MyApp : Application() {
       override fun onCreate() {
           super.onCreate()
           Revision.configure(this)                  // the relay is in the manifest
           Revision.route = { Router.currentPath }   // optional: shows up in the issue's meta
       }
   }

   // In Settings, in Compose:
   FeedbackButton()   // a "Send Feedback" row
   ```

The library's manifest adds `INTERNET` and `DETECT_SCREEN_CAPTURE`. Both are normal permissions granted at install, so there's no prompt. The capture copies the app's own window with `PixelCopy`; it never reads the system screenshot, and needs no photo or screen-recording access.

## The API

| | |
|---|---|
| `Revision.configure(context, product, relay, tokenStore)` | Call once, from `Application.onCreate`. Only `context` is required: `relay` and `product` override `revision.relay` and `revision.product` in the manifest. With no relay, feedback stays off. Without `product`, the relay finds the one that lists this app's package name in `surfaces.packages`. It registers activity lifecycle callbacks to follow the resumed activity. The GitHub token is kept encrypted with an Android Keystore key, one per relay host, unless you pass your own `RevisionTokenStore`. |
| `Revision.theme` | The accent that fills comment markers, the Send and Done buttons, the selected tool and the floating button, and the colour of the text and edge on it. Revision lime `#c6ff00` and ink `#0b0d12` by default. `Revision.theme = RevisionTheme(accent = Color(0xFF4F46E5), onAccent = Color.White)` changes both. The pen and the box stay red. |
| `Revision.triggers` | The ways in the app offers. `setOf(RevisionTrigger.Screenshot, RevisionTrigger.Shake)` by default: a screenshot in the app opens the sheet (Android 14, API 34, and up), and a shake puts the floating feedback button over the app. Set `emptySet()` to open the sheet only from your own UI. Testers can turn either off for themselves in Feedback settings; `Revision.activeTriggers` is what's left. |
| `Revision.showButton()`, `hideButton()`, `isButtonShown` | The floating feedback button, as a shake shows it. |
| `Revision.presentSettings()` | Opens Feedback settings: the tester's ways in, the floating button, the GitHub sign-in, and the product and relay. |
| `Revision.screenshotTriggerAvailable` | Whether this device can report screenshots (API 34+). Below that, offer `FeedbackButton` or `present()`. |
| `Revision.present()` / `dismiss()` / `isPresented` | Open the sheet from your own button or gesture. It captures the resumed activity's window first. |
| `Revision.screenCornerRadius` | The screen's corner radius in dp, used to round the screenshot on the sheet. `null` (the default) reads it from the display (`Display.getRoundedCorner`, API 31+); older devices get square corners. |
| `Revision.route` | A function returning the current screen's route, sent as `meta.route`. |
| `FeedbackButton(modifier, content)` | A "Send Feedback" row for a settings screen. |
| `RevisionRelay` (in `core`) | The relay client on its own: `send(report, token)`, `settings()`, `startDeviceFlow()`, `pollDeviceFlow(deviceCode)`, `whoami(token)`. Errors are `RevisionError` (`InvalidToken`, `RateLimited`, `Rejected`, `Network`, …). |

## What the sheet does

The sheet is the iOS sheet in Material 3 terms. See [apple/README.md](../apple/README.md) for the full behaviour; the differences are below.

0. **Shake.** With `Shake` on, the accelerometer is read while an activity is resumed (no permission). A shake is at least half the samples over 13 m/s² across a quarter to half a second; walking and setting the phone down don't count (`ShakeDetector`, tested in `core`). It shows a round red chat button over the app, added to the resumed activity's decor view, so it needs no overlay permission and follows the tester between activities. It first appears at the bottom of the left edge. It drags anywhere, settles against the left edge unless it's dropped past two thirds of the way across (or flung at an edge), drops to the bottom when let go in the bottom quarter, and keeps its edge and height across launches. Each shake also adds the screen, without the button, to `Revision.screenshots` (up to five, memory only, emptied when the report is sent or discarded), and the button shows how many. Tapping it grows it into a menu: Add this screen (a capture, as a shake), Send feedback (the sheet below on the collected screenshots, with the count), Feedback settings, and Hide button. With five collected, a shake opens the menu instead of capturing. The button stays until it's hidden.
   On the sheet, a strip of thumbnails sits above the canvas: tap one to edit it, its × removes it with its comments, and Add another closes the sheet keeping the draft. Comments are numbered across the report and each pin carries its screenshot's index. The report sends every screenshot when the relay's settings name `maxScreenshots`, each image encoded under min(25 MB / count, 9.5 MB); without it only the selected screenshot and its comments go.
1. **Capture.** On a screenshot (`Activity.registerScreenCaptureCallback`), or on `present()`, the resumed activity's window is copied with `PixelCopy` before anything of the sheet is drawn. The sheet opens in a full-screen dialog window above the activity. Below API 34 there is no screenshot trigger: the only signal there is a MediaStore observer, which needs a photo-access prompt.
2. **Edit.** The screenshot fills the space the system bars and the sheet's bars leave free, keeping its aspect, over a blurred, dimmed copy of the app, with the display's corner radius scaled to the size it's drawn at. The uploaded image is never rounded. The top app bar holds Close and Send (a paper plane); the bottom bar holds Comment, pen, box, redact and Undo. The bars hide while the keyboard is up, and the keyboard never resizes the sheet: when it would cover the open comment, the canvas moves up.
   - With Comment selected, a tap places a numbered pin and a drag a numbered region. A closed comment shows only its number, as a pin with one square corner on its spot, kept inside the screenshot near the edges. Tapping it opens it, with a ⋮ menu holding Delete comment, and a check that closes it. Back closes an open comment, then asks before discarding.
   - The draw tools are burned into the uploaded image. Redact is solid black. Undo removes the last drawing.
   - One colour, system red (`#ff3b30`), for ink, pins, Send, the selected tool and links.
   - Up to 20 comments and 3000 characters, like the web sheet.
3. **Confirm.** The summary, the numbered comments, the message, the sender row and Send, with the same sign-in as iOS: the relay's page in the browser when the product lists the package, returning through `RevisionSignInActivity` in the library's manifest. Otherwise it is GitHub's device flow: "Copy code and open GitHub" copies the code and opens github.com/login/device.
4. **Sent.** "Sent." and the issue link. When the relay keeps the report in its inbox (`"as": "inbox"`, no `issue`), the sheet shows "Report N." for an anonymous sender, or "Report N. If it becomes an issue, you are mentioned there." for a signed-in one instead of a link. That text is in one place: `RevisionCopy.inboxSent` in `core/.../RelayModels.kt`.

The relay's `GET /v1/settings` decides the mode (pins or markup), as on iOS. It also reads `destination` (`github` or `inbox`, `github` when absent) into `RevisionSettings.destination`. The image is a PNG, or a JPEG when the PNG would pass about 9.5 MB. `meta` carries version, build (the versionCode), `platform: "Android"`, osVersion (`Build.VERSION.RELEASE`), the device (`Build.MANUFACTURER` and `Build.MODEL`, e.g. `Google Pixel 9`), locale, uptime and `route`.

## Tests

```bash
cd android
export JAVA_HOME=/path/to/jdk-21 ANDROID_HOME=~/Library/Android/sdk
./gradlew :core:test
```

`core` runs the same golden vectors in `../fixtures/` as the Worker's `test/fixtures.test.ts` and the iOS `FixtureTests`, read in place (Gradle passes the directory as the `revision.fixtures` system property), so all three keep the same rules for meta, pins, titles and reports. `inbox-receipt.json` is the relay's answer for a product whose destination is `inbox`; `InboxReceiptFixtureTests` decodes its `body` and checks its `expect` block. The rest covers multipart encoding, the draft rules, bubble and pin placement, the edit layout, the display corner, image encoding, the device-flow polling and the relay's error mapping.

## Run the demo

```bash
cd android
./gradlew :demo:assembleDebug
$ANDROID_HOME/emulator/emulator -avd <avd> -no-window -no-audio -no-boot-anim -no-snapshot-save &
adb wait-for-device
adb install -r demo/build/outputs/apk/debug/demo-debug.apk
adb shell am start -n com.artifact.revision/.demo.MainActivity
```

The demo files under the product `feedback`. On an emulator, `adb shell input keyevent KEYCODE_SYSRQ` (or `adb shell input keycombination KEYCODE_POWER KEYCODE_VOLUME_DOWN`) takes a real screenshot and opens the sheet. `adb exec-out screencap` doesn't: it isn't a screenshot the system reports to apps.

To try it without GitHub, point it at the local review server, which stores reports on disk:

```bash
npm run review:local &                 # from the repo root; port 5184, reports in .feedback/reviews
adb reverse tcp:5184 tcp:5184          # the server only answers to a loopback Host
adb shell am start -S -n com.artifact.revision/.demo.MainActivity \
  --es revision_relay http://127.0.0.1:5184 \
  --es revision_open 1 --es revision_sample all --es revision_autosend 1
ls .feedback/reviews/1                 # review.json and image
```

### Debug launch hooks

Debug builds read these intent extras at launch (`--es <name> <value>`), the same names as the iOS demo's environment variables. Debug builds allow plain http to the loopback and the emulator's host (`10.0.2.2`). Outcomes are logged under the tags `Revision` and `RevisionDemo`:

```bash
adb logcat -s Revision RevisionDemo
```

| Name | Effect |
|---|---|
| `revision_relay` | The relay's base URL, e.g. `http://127.0.0.1:5184`. |
| `revision_tab` | `today`, `trips` or `settings`. |
| `revision_open=1` | Opens the sheet once the first screen is up. |
| `revision_simulate_screenshot=1` | Opens it through the screenshot trigger's path instead. |
| `revision_shake=1` | Runs the shake trigger, which shows the floating button. On an emulator, `adb emu sensor set acceleration 18:3:9.8` alternated with `-18:3:9.8` every 50 ms for a second is a real shake. |
| `revision_button=menu` | Shows the floating button with its menu open. |
| `revision_screens=today,trips,settings` | Shows each tab in turn and adds it to `Revision.screenshots`, as a shake does. |
| `revision_after=menu` or `sheet` | After `revision_screens`: opens the button's menu, or the sheet on the screenshots. Without it the button shows with its count. |
| `revision_settings=1` | Opens Feedback settings. |
| `revision_sample` | Preloads comments and drawings. `pins` is a point plus a region, with the region's bubble open and the keyboard up; `pins-collapsed` is the same with both closed; `markup` is a box, a pen stroke and a redaction; `all` is both; `edges` puts a pin in each anchoring case. |
| `revision_mode` | `pins` or `markup`, instead of asking the relay. |
| `revision_step=confirm` | Opens on the confirmation step. |
| `revision_message` | The whole-screen message. Quote the whole `am start` command so spaces survive `adb shell`. |
| `revision_sample_signin=1` | Shows the device-code sign-in state with a made-up code. No request is made. |
| `revision_autosend=1` | Goes to the confirmation step and sends. |
| `revision_accent=4f46e5,ffffff` | Sets `Revision.theme`: the accent, then the on-accent colour, as hex. |
| `revision_corner` | The screen's corner radius in dp, overriding the display's. |

`adb shell cmd uimode night yes` shows the sheet in dark mode.

## Run the minimal demo

`minimal-demo/` (application id `com.artifact.revision.minimal`) is one Activity with a title and a Send feedback button that calls `Revision.present()`. It files under the product `demo` to `http://127.0.0.1:8787`, the port of a local `wrangler dev` of the relay, where `demo` has `destination: "inbox"`. Debug builds allow plain http to `127.0.0.1` and `localhost` only.

```bash
npm run dev &                          # from the repo root: wrangler dev on port 8787
cd android
./gradlew :minimal-demo:assembleDebug
adb install -r minimal-demo/build/outputs/apk/debug/minimal-demo-debug.apk
adb reverse tcp:8787 tcp:8787          # the emulator's 127.0.0.1:8787 is the Mac's
adb shell am start -n com.artifact.revision.minimal/.MainActivity
```

Debug builds read these intent extras at launch (`--es <name> <value>`); outcomes are logged under `RevisionMinimal` and `Revision`:

| Name | Effect |
|---|---|
| `revision_relay` | The relay's base URL instead of `http://127.0.0.1:8787`. |
| `revision_open=1` | Opens the sheet once the screen is up. |
| `revision_sent=inbox` | Opens the sheet on the sent step with the receipt in `fixtures/inbox-receipt.json`. Nothing is sent and no relay is needed. |

The debug build packages the repo's `fixtures/` as assets, so the hook reads the same receipt as the core tests. For a screenshot of the inbox sent state:

```bash
adb shell am start -S -n com.artifact.revision.minimal/.MainActivity --es revision_sent inbox
sleep 5; adb exec-out screencap -p > inbox-sent.png
```
