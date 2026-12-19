# Feedback for Chrome

A Manifest V3 extension that sends a feedback report about any web page: a screenshot of
the tab with pins, regions and drawing on it, the elements the pins point at, and the
page's context. It builds a `feedback.report/2` envelope (`schema/report.v2.schema.json`)
and posts it to the relay's `POST /v2/reports` as `multipart/form-data`.

## Use

1. `npm ci && npm run build` in this directory. The build bundles the two scripts Chrome
   injects into pages (`build/overlay.js`, `build/recorder.js`) and draws `icons/`.
2. In `chrome://extensions`, turn on Developer mode, choose Load unpacked and pick this
   directory.
3. Open the extension's options and sign in with GitHub. The page shows a code to enter at
   github.com/login/device.
4. On any page, click the toolbar button, choose Send feedback on this page from the
   context menu, or press Alt+Shift+F.

## What it does

- **Capture.** `tabs.captureVisibleTab` under `activeTab`, so no host permission is needed
  to report on a page. The visible viewport only.
- **Overlay.** Drawn in a closed shadow root over the page, in the look of
  `client/feedback.js` (the light or dark sheet follows the page's theme through
  `client/page-theme.js`). Tools:
  - Comment: click to pin a numbered comment, drag to comment on an area.
  - Pen, Box, Redact: drawn into the pixels before upload (`markup: "burned"`). Redaction
    fills black, so the hidden content is not in the sent image.
  - Undo, and up to 5 screenshots: Add another hides the overlay so you can change the
    page, then captures again.
- **Element picker.** On the newest screenshot, hovering outlines the page element under
  the pointer and a pin fills `annotation.target`: a selector that finds only that
  element, role, accessible name, `data-testid`, text (500 characters at most) and
  rectangle. On development React builds, the component name and source location are
  added when React exposes them.
- **Context.** Page URL, title, viewport and scale; user agent, locale, time zone and
  appearance; up to 100 request lines from the Resource Timing API (address without the
  query string, status, duration). `<meta name="feedback:version|sha|channel">` and
  `feedback:custom:<key>` tags fill `context.app` and `context.custom`. The panel's
  "What is sent" lists all of it before sending.
- **Recording (opt in, per site).** "Record errors on this site" asks Chrome for that
  origin's host permission, then registers `build/recorder.js` in the page's main world
  at document start. It keeps the last 200 console entries (2000 characters each) and the
  last 100 fetch and XHR lines (method, address, status, duration; no headers or bodies)
  inside the page. They leave the page only in a report you send. Stop it from the panel
  or the options page.
- **Product.** `GET /v2/products/resolve?origin=` with the GitHub token. One match is used
  as is; none or several show a picker filled from `GET /v2/products`, and the choice is
  kept for that origin.
- **Sending.** The service worker builds the envelope and posts it with
  `Authorization: token <github token>`. When the relay does not answer or answers 5xx or
  429, the report stays in an outbox in `chrome.storage.local` and is retried with the
  same `id` (the relay answers a repeated id with the first receipt) on a `chrome.alarms`
  back-off (30 seconds, 2 minutes, 10 minutes, then every 30 minutes), which wakes the
  service worker after Chrome has stopped it.

## Files

| Path | What |
| --- | --- |
| `manifest.json` | MV3 manifest: `activeTab`, `scripting`, `storage`, `contextMenus`, `alarms`; the relay host; `<all_urls>` optional, asked for per origin only for recording. |
| `src/background.js` | Service worker: invoke, capture, inject, product resolve, send, outbox, recording registration. |
| `src/overlay/` | The overlay (`main.js`) and its style (`style.js`). |
| `src/recorder.js` | Main-world console and network recorder. |
| `src/lib/` | Selector builder, ring buffers, query stripping, context, envelope encoder, products, outbox, settings. |
| `src/options.*`, `src/permit.*` | Options page (device flow, recording sites, outbox, relay address) and the permission page. |
| `test/stub-relay.mjs` | Stand-in relay: device flow, products, and `/v2/reports` validated with ajv. `npm run stub` runs it on port 8811. |
| `test/unit/` | Selector on 5 fixture pages, ring bounds, query stripping, envelope against `fixtures/v2/report-extension.json`. |
| `test/e2e/` | Playwright with the unpacked extension in Chromium. |

## Tests

`npm test` builds, runs the unit tests, then the end-to-end tests. Those start the stub
relay on 8811 and the fixture pages on 8812, and launch Playwright's full Chromium in the
new headless mode (the headless shell cannot load extensions; `HEADED=1` shows the window).
They:

1. Sign in through the options page's device flow.
2. Open a form page, invoke the extension, hover and pin a comment on the Save button,
   draw a box and a redaction, send, and check that the stub received a multipart request
   whose report part validates, whose `target.selector` finds the button, whose network
   lines have no query string, and whose uploaded image is black under the redaction.
3. Make the relay fail once, check the report waits in the outbox with a retry alarm set,
   retry, and check the same `id` arrives and the alarm is cleared.
4. Open an origin with no product, choose one in the picker, and check the choice is kept.
5. Check the recorder's bounds (200 console entries, 2000 characters, request lines with
   no bodies).

Screenshots are saved to `test/artifacts/overlay-pin.png` (overlay with a pin, a box and
a redaction) and `test/artifacts/overlay-sent.png` (the sent state).

## Not verified

- **The keyboard shortcut and the context menu.** Chrome handles extension shortcuts in
  the browser window before the page sees a key, so Playwright's key presses never reach
  the command. The test triggers the toolbar action through the DevTools protocol
  (`Extensions.triggerAction`), which runs the same `invoke()` the command and the menu
  call. Press Alt+Shift+F in a real Chrome window to check the shortcut.
- **A live send.** Tests post to the stub relay. Sending to the deployed relay needs the
  submission-api-v2 branch's `/v2/reports`, `/v2/products/resolve` and the device-flow
  routes deployed.
- **The recording permission prompt.** The permission page calls
  `permissions.request`, which shows a Chrome dialog that a test cannot click. The test
  loads the recorder into a page directly and checks what it keeps.
- **React component and source on a real development build.** The fixture pages do not
  use React.
