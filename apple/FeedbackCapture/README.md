# Revision for macOS

A menu bar app for feedback on any macOS surface: another app's window, a region, or a whole display. It sends a version 2 report (`client.kind` `system`) to the relay, filed as the GitHub account signed in through the device flow.

The design is the plan's "macOS system capture" section and its `macos-system-capture` entry in `docs/plans/2026-12-19-platform.md`.

## What it does

- **Status item.** A menu bar icon with no Dock icon (`LSUIElement`). The menu has Capture Window, Capture Region, Capture Screen, Recent Reports (the last 10 sent, opening the issue or status page), Sign In with GitHub, Settings and Quit. The Dock icon shows only while the annotation window is open.
- **Hotkey.** Command-Shift-2 by default, registered with Carbon `RegisterEventHotKey`, so it needs no Accessibility or Input Monitoring permission. It opens a window, region and screen chooser under the pointer. Pressing it again while the chooser is open repeats the last mode; W, R and S pick a mode, Return picks the last one, Escape cancels. It can be changed in Settings.
- **Frontmost app.** Before any of the app's own UI appears, it records `NSWorkspace.shared.frontmostApplication` (or the last other app in front, if opening the menu made this app active): bundle id, name, and the version and build from that bundle's `Info.plist`. These fill `context.surface` (`kind` `app`, `bundleId`, `appName`, `windowTitle`) and `context.app` (`id`, `version`, `build`).
- **Capture, with ScreenCaptureKit.**
  - Window: every normal on-screen window, front to back, with the recorded app's front window highlighted first. Moving the pointer highlights the window under it; a click captures it, Return captures the highlighted one. `SCScreenshotManager.captureImage` with a `desktopIndependentWindow` filter takes the window's own pixels, materials and Metal layers included. If the window picked belongs to another app, that app goes into the envelope instead.
  - Region: a dimmed overlay on every display; drag a rectangle. One display filter with `sourceRect`, on the display holding the rectangle's centre.
  - Screen: the display under the pointer.
  - The app's own windows and overlays are left out of every filter.
- **Permission.** On the first capture without Screen Recording, a window explains the request, then `CGRequestScreenCaptureAccess` asks. When the permission is missing or refused, a second window offers the system picker (`SCContentSharingPicker`, which needs no standing permission) and a button that opens the Screen Recording pane of System Settings. The app never asks for Accessibility, Input Monitoring or Apple Events.
- **App and destination.** Drawing starts right after the capture, signed in or not. The send step then has two rows, supplied through the kit's `Revision.options`:
  - App: the app that was in front, None, or another running app. None sends `context.surface.kind` `system` with no app, window title or page. Another app does not take over the detected app's window title or page address. For a browser there is a field for the page address, which fills `context.page.url`; the app does not read it from the browser.
  - Destination: the products from `GET /v2/products`. A product with several destinations is listed once for all of them and once for each (`routing.destination`). Then Copy image and Save to file…, which need no sign-in and no comment and make no relay request. They take every screenshot with its drawings burned in, but not the written comments. Several screenshots are copied as several clipboard items, or saved to a folder.
  - The last destination is remembered per app, and overall for captures with no app (Settings lists and forgets them). Products saved by earlier versions are still read. With nothing remembered, `GET /v2/products/resolve?bundleId=` suggests a product when there is one match. A suggestion never replaces a destination picked by hand.
- **Annotate and send.** Revision's sheet, through `Revision.present(image:scale:)`, which takes a `CGImage`. Up to 5 captures per report go through the kit's tray: "Add another screen" in the sheet, or any capture while a report is open, adds the next capture. Send builds a `ReportEnvelope` with the kit's v2 encoder and posts it with `RevisionRelay.send(_:attachments:token:)` as `POST /v2/reports`, one multipart part per screenshot (`report`, `shot-1`, ...). A retry of the same report keeps its envelope id, so it replays rather than filing twice. Changing the app, the destination or anything else in the report makes a new id.
- **Sign in.** The relay's GitHub device flow: a code to enter at github.com/login/device, polled until GitHub answers. The token is kept in the Keychain per relay, the same store the sheet reads. Sending to a product needs a sign-in; copying and saving do not.

## Build

```sh
cd apple/FeedbackCapture
xcodegen generate
xcodebuild -project FeedbackCapture.xcodeproj -scheme FeedbackCapture -configuration Debug build
```

The app is named Revision and builds as `Revision.app`; the folder, project and scheme keep the name FeedbackCapture. Its app icon and menu bar icon are written by `uv run scripts/gen-demo-icons.py`. Edit the script, not the files.

The build is signed ad hoc for running on the Mac that built it. Distribution, notarization and the bundle identifier are open (plan, Open 3 and Open 4); `com.artifact.feedback.capture` is a local placeholder.

The relay is the `REVISION_RELAY` build setting, `http://127.0.0.1:8787` unless you pass another to `xcodebuild`. Settings can name a different one. A Debug build also reads `REVISION_RELAY` from the environment, for example `http://127.0.0.1:8787` for `npm run dev`.

## Pictures without a person: the demo hook

A Debug build run with `--demo <folder>` images its own windows (an app may always image its own windows, so this needs no Screen Recording permission), writes them to the folder, and quits:

```sh
.../Debug/Revision.app/Contents/MacOS/Revision --demo apple/FeedbackCapture/screenshots
```

It uses a scratch defaults domain, an in-memory token for a made-up `ada-lovelace`, a relay on a closed loopback port, and a stub transport, so nothing leaves the machine. The capture in the sheet is a stand-in picture of a notes app drawn by the hook, not a ScreenCaptureKit capture. The files in `screenshots/` came from this hook:

| File | Shows |
| --- | --- |
| `menu.png` | The status item's menu, signed in |
| `chooser.png` | The hotkey's window, region and screen chooser |
| `permission-explain.png` | The first-capture window before macOS asks for Screen Recording |
| `permission-refused.png` | The window when the permission is off: System Settings or the system picker |
| `sign-in.png` | Device-flow sign-in waiting for GitHub (a made-up code; no request is made) |
| `settings.png` | Settings: shortcut, account, remembered destinations, relay |
| `sheet.png` | The annotation sheet on a capture, with a pin and a box |
| `send-step.png` | The send step with the App and Destination rows |
| `app-choices.png` | The App menu: None, the detected app, other running apps |
| `destination-choices.png` | The Destination menu: products, single destinations, Copy image and Save to file… |
| `send-step-copy.png` | The send step for Copy image, signed out and with nothing written |
| `sheet-copied.png` | The finished step after Copy image (the demo's copy never reaches the clipboard) |
| `sheet-sent.png` | The sheet after Send, while the stubbed send runs |
| `stub-send-report.json` | The `report` part the stubbed `POST /v2/reports` received |
| `stub-send-parts.txt` | The parts of that request: `report` and `shot-1` |

## Checklist for a person at a Mac

These need a person: Screen Recording can only be granted by hand, and this app was built on a Mac where it could not be. None of them has been run yet.

- [ ] Launch the Debug build. The menu bar shows the speech bubble icon, the Dock does not.
- [ ] Choose Capture Window. The "Allow Screen Recording" window appears; Continue shows the macOS prompt. Allow it in System Settings, quit and reopen the app.
- [ ] Capture Window again with another app in front (for example Notes or Finder with a sidebar). Its front window is highlighted; click it. The sheet shows the window's real pixels, including the translucent sidebar material, with no shadow and none of this app's windows.
- [ ] Hover another app's window during the window capture and click it: the report's `context.surface.bundleId` is that app's (check the stubbed or real send).
- [ ] Capture Region: drag a rectangle; the sheet shows only that rectangle at full resolution.
- [ ] Capture Screen with two displays: the display under the pointer is captured.
- [ ] Press Command-Shift-2 with another app in front: the chooser appears under the pointer. Press it again: the last mode runs. Change the shortcut in Settings and check the new one works and the old one does not.
- [ ] In the sheet, choose "Add another screen", capture again, and repeat until 5 captures; the sixth is refused by the tray.
- [ ] Turn Screen Recording off for the app, capture: the "Screen Recording is off" window offers the system picker; picking a window captures it.
- [ ] Sign in with GitHub through the menu; the code copies and github.com/login/device opens.
- [ ] Send to a local relay (`REVISION_RELAY=http://127.0.0.1:8787` with `npm run dev` from submission-api-v2) and check the stored envelope has `client.kind` `system`, `context.surface` and `context.app` for the captured app, and one `shot-n` part per capture.
- [ ] With a browser in front, the send step has a page address field; the address typed there is in the sent report, and is gone after choosing another app or None.
- [ ] Signed out, capture, draw, and choose Copy image: pasting in another app shows the image with its drawings. Repeat with two captures.
- [ ] Choose Save to file…, cancel the panel (the send step is unchanged), then save. With two captures a folder is asked for.

## Not built

Reading a browser's address, Accessibility, Input Monitoring or Apple Events permissions, screen recording video, auto-update and notarization: the plan leaves these out.
