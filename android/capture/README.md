# Feedback capture (Android)

An app for sending feedback on any screen, not only apps that include Revision. It depends on `:revision` for the annotation UI and the device-flow sign-in, and on `:core` for the v2 report envelope and the relay client. The application id `com.artifact.feedback.capture` is a local placeholder until the identifier decision (plan, Open 3). minSdk 29, targetSdk 36.

## Two ways in

- **Share.** Take a screenshot and tap Share in the screenshot preview, or select images in a gallery or Files, and choose **Send feedback**. `ShareActivity` takes `ACTION_SEND` and `ACTION_SEND_MULTIPLE` with `image/*`. A report holds at most 5 screenshots, so of more than 5 shared images the first 5 are kept and the screen says so. Sharing needs no permission.
- **Quick Settings tile.** Add the Feedback tile (the home screen has an "Add the tile" button on Android 13 and later). Tapping it collapses the shade and opens the system's screen capture consent dialog, which Android shows for every session. After consent, `CaptureService` runs as a foreground service of type `mediaProjection`, mirrors the display into a `VirtualDisplay` backed by an `ImageReader`, takes the first frame 600 ms after the dialog has gone, stops the projection and itself, and opens the frame in the sheet. On Android 14 and later the person may choose a single app in the dialog; the frame then has no status or navigation bar. If no activity of the app is in front when the frame arrives, it is offered as a notification instead.

Then the person marks up the screenshots in the kit's annotator (pen, comments). Nothing before that needs a sign-in. The send step has two choices:

- **App.** None, or one of the launcher's apps. It starts at None unless the share names the app it came from; file managers and galleries don't count, since they pass on pictures of other apps. None sends `context.surface.kind: system` and names no app. A chosen app sends `surface.kind: app` with its name and package, and its version and build where they can be read.
- **Destination.** The products the person can read from `GET /v2/products`, the last one used first, then **Share…** and **Save to Photos**. A product with several destinations is listed as "all destinations" and once for each, which sets `routing.destination`.

The two are independent. An app suggests the destination last used for it, or the one product set up for its package (`GET /v2/products/resolve`), but never replaces a destination the person picked. With no app, the last destination used is suggested.

Sending to a product needs a sign-in (on the send step or the home screen) and something written. The report goes to `POST /v2/reports` as multipart: a `report` part with the v2 envelope and one part per screenshot. A screenshot from the tile has `capturedAt`; a shared image does not, since its time is not known. A retry with the same content sends the same report again, id included; another app or destination makes a new report.

Share and Save to Photos need no sign-in and send nothing to the relay. They use every screenshot at full size with its drawings, without the written comments. Share opens the system share sheet on copies in the app's cache, readable only by the app the person picks. Android doesn't report whether they shared, so the last step says only that the sheet was opened. Save adds the images to `Pictures/Feedback` through MediaStore, which needs no permission from API 29, the app's minimum.

Sign-in is the kit's GitHub device flow: the app shows the code, opens the verification page, and polls.

## Permissions

| Permission | Why |
|---|---|
| `INTERNET` | Sending reports to the relay |
| `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PROJECTION` | The one-shot capture service. Both are normal permissions, granted at install |
| `POST_NOTIFICATIONS` | The service's notification, and the "captured" notification when the app isn't in front. Android 13 and later ask; without it the capture still works |

No overlay (`SYSTEM_ALERT_WINDOW`), accessibility service, usage access, storage permission or `QUERY_ALL_PACKAGES`. A `<queries>` entry for launcher activities makes the app list readable.

## Draft Play declaration: mediaProjection foreground service

Play Console asks apps that declare a foreground service type to describe its use. The requirement text was not read on 2026-12-19; this is a draft for a person to check against the form and submit. Nothing has been submitted.

> **Foreground service type:** mediaProjection
>
> **Feature:** One-shot screen capture for feedback reports.
>
> **Description:** When the user taps the app's Quick Settings tile (or the "Capture the screen now" button in the app), the app shows the Android screen capture consent dialog. Only after the user accepts, it starts a foreground service of type mediaProjection, which captures a single still frame of the screen, stops the media projection and stops itself, usually in under one second. The frame opens in the app, where the user can mark it up and send it as a feedback report, share it, save it, or discard it. The app does not record video or audio, does not capture in the background, and keeps no projection running after the frame is taken. A new consent is required for every capture.
>
> **User impact if deferred or interrupted:** The capture must happen while the screen the user wants to report on is visible, right after consent. If the service could not start immediately, the frame would show a different screen, or the capture would fail, and the user would have to start over.
>
> **Video:** A screen recording of: opening Quick Settings, tapping the Feedback tile, the consent dialog, "Share screen", the captured frame opening in the app.

## Run it

```sh
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home ANDROID_HOME=~/Library/Android/sdk
cd android && ./gradlew :core:test :capture:assembleDebug :capture:lintDebug
```

The debug build sends to `http://10.0.2.2:8821`, the host as seen from the emulator. Start the stub relay there, from the repo root:

```sh
uv run android/capture/stub/stub_relay.py --port 8821 --out "$TMPDIR/capture-stub"
```

It answers the device flow (approving on the second poll), `/v1/whoami`, `GET /v2/products` (demo with three destinations, menagerie with one, atlas with none listed), `GET /v2/products/resolve` and `POST /v2/reports`, validates the `report` part against `schema/report.v2.schema.json`, refuses a `routing.destination` the product doesn't have, checks that every listed attachment has its part, and writes each request to `--out`. The release build sends to `http://127.0.0.1:8787` unless Gradle gets `-Prevision.relay=https://review.example.com`.

## Verification, 2026-12-19

Run on a phone emulator (Google APIs, arm64) at **API 37**, not 36. The only API 36 emulator on the build machine was a tablet already in use for another branch, so the exit test's "API 36" is not verified. The app targets 36 and runs on 37 in 36 compatibility.

`./gradlew :core:test :capture:assembleDebug :capture:lintDebug`: BUILD SUCCESSFUL. 152 core tests, 0 failures, including a test in `EnvelopeTests.kt` that encodes fixed inputs to JSON equal (after parsing) to `fixtures/v2/report-android-system.json`. Lint: 0 errors, 7 warnings (a newer compileSdk and targetSdk are available; `allowBackup`; four KTX style suggestions).

| Step | Result | Screenshots |
|---|---|---|
| Home, signed out | Shown | `screenshots/01-home.png` |
| Device-flow sign-in | Code shown, approved by the stub, "Signed in as @ada-lovelace" | `02-device-code.png`, `03-signed-in.png` |
| Share from Files | Share sheet lists Send feedback | `04-share-sheet.png` |
| Annotate | Pen stroke and a comment | `06-annotate.png`, `07-annotated.png` |
| Tile | Added with `cmd statusbar add-tile`, shown in Quick Settings | `10-tile.png` |
| Tile capture | Consent dialog; after "Share screen" one 1080x2424 frame (log: projection started, frame captured, about 0.7 s), opened in the sheet; sent: stub 201, report valid, `surface.kind: system`, `capturedAt` set | `11-consent.png` to `14-tile-sent.png` |
| System screenshot UI | Power-and-volume screenshot, Share in the preview, Send feedback: the annotator opens with it | `15-system-screenshot-ui.png` to `17-screenshot-ui-annotate.png` |
| Two system screenshots | Two screenshots from `Pictures/Screenshots` shared together from Files (the screenshot preview shares one at a time): the annotator opens with both | `18-two-screenshots-annotate.png` |

Not verified: API 36; a real phone; the Play declaration against the actual form; the relay's real `/v2/reports` (only the stub); a capture where the person picks a single app in the dialog; the notification fallback when another app is in front.

## Verification, 2026-12-24: app and destination

Run on the same kind of emulator (API 37) with the stub relay. `./gradlew :core:test :revision:testDebugUnitTest :capture:assembleDebug`: BUILD SUCCESSFUL, 162 core tests, 0 failures; `:revision` has no unit tests.

| Step | Result | Screenshots |
|---|---|---|
| Signed out | The annotator opens; the send step has both rows and a sign-in | `19-confirm-signed-out.png` |
| App picker | None and the launcher's apps | `20-app-picker.png` |
| Save to Photos, signed out | Changing the app kept the picked destination; one image in MediaStore with the drawing; no request reached the stub. Two screenshots from Files gave two images | `22-confirm-save.png`, `23-saved.png` |
| Share, signed out | System share sheet with the drawing in its preview; no request reached the stub | `24-share-destination.png`, `25-share-finished.png` |
| Sign in on the send step | The products load there | `21-destination-picker.png` |
| One destination, app Clock | Stub 201, report valid, `routing.destination: slack`, `surface.kind: app` with name, package, version and build | `08-confirm.png`, `26-sent-one-destination.png` |
| All destinations, no app | Stub 201, report valid, no `routing`, `surface` is only `kind: system` | `09-sent.png` |
| Retry after a lost answer | The same id and `createdAt`; the stub answered 200 | |
| Share 6 images from Files | The send step says the first 5 are kept | `05-six-images.png` |

Not verified: API 29 to 36; a real phone; another app reading the shared images.
