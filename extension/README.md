# Revision for Chrome

A Manifest V3 extension that makes a revision of any web page: a screenshot of the tab with
pins, regions and drawing on it, the elements the pins point at, and the page's context.
Copy or save the image, or send the report to an agent on this computer, to a hosted relay,
or to both.

It builds a `feedback.report/2` envelope (`schema/report.v2.schema.json`) and posts it to
`POST /v2/reports`. The local relay is described in
[the protocol](../docs/protocols/local-agent.md).

## Use

1. `npm ci && npm run build` in this directory. The build bundles the two scripts Chrome
   injects into pages (`build/overlay.js` and `build/recorder.js`).
2. In `chrome://extensions`, turn on Developer mode, choose Load unpacked and pick this
   directory.
3. On any page, click the toolbar button, choose Send feedback on this page from the
   context menu, or press Alt+Shift+F. Copy image and Save to file work with no setup.
4. To send reports, open the extension's options and set up one or both:
   - **Agent on this computer.** Start the local relay, turn it on in options, choose Pair,
     and approve the code on the relay's side.
   - **Hosted relay.** Type its address and sign in with GitHub. There is no default.

## What it does

- **Capture.** `tabs.captureVisibleTab` under `activeTab`, so no host permission is needed.
  The visible part of the page only.
- **Overlay.** Drawn in a closed shadow root over the page, in the look of
  `client/feedback.js`. Comment places numbered pins and areas. Pen, Box and Redact are
  drawn into the pixels before upload (`markup: "burned"`). A report holds up to 5
  screenshots.
- **Element picker.** On the newest screenshot, a pin fills `annotation.target`: a selector
  that finds only that element, role, accessible name, `data-testid`, text and rectangle.
  Development React builds add the component and its source.
- **Context.** Page address, title and viewport; browser, locale, time zone and appearance;
  up to 100 request lines without query strings. `<meta name="feedback:version|sha|channel">`
  and `feedback:custom:<key>` tags fill `context.app` and `context.custom`. "What is sent"
  lists it.
- **Copy image and Save to file.** The current screenshot as a PNG, with its pins on it and
  the message and comments written below. Chrome has no clipboard on `http` pages other
  than localhost, so Copy image says so there, and Save to file works.
- **Recording (opt in, per site).** Asks Chrome for that origin's permission, then keeps the
  last 200 console entries and 100 request lines inside the page. They leave it only in a
  report you send.

### Where a report goes

Detection follows the protocol, strongest first: your last choice for the site, the folder
whose process serves the page's port, a project that lists the origin, an embed script on
the signed-in relay, and the products whose config lists the origin. A
`<meta name="revision:product">` tag only orders the list.

- One project with an agent listening is preselected alone, and "Also send to" offers the
  hosted product.
- With no agent listening, the hosted product is preselected when there is one.
- With several matches at the strongest signal, nothing is preselected.
- "Both" is two sends with one id. Each has its own result. `context.x-local` (the folder)
  is only in the local copy. When the hosted relay opened an issue, its address is added to
  the local report.
- A report that can't be delivered stays in an outbox in `chrome.storage.local`. It is tried
  again on an alarm after 30 seconds, 2 minutes, 10 minutes, then every 30 minutes. One that
  a relay refused stays in the options page until you try again or discard it.

### The local relay

- One port, 7384 unless you change it in options. The extension never looks for others.
- Before each piece of work the relay must prove that it holds this browser's token. Without
  the proof, nothing is sent. The proof names the port.
- Only the service worker talks to it, and every request is answered at once.
- A GitHub token never goes to it. Its address is refused as the hosted relay.

### With Revision for Mac

- On a page Chrome keeps extensions out of (`chrome://`, the Web Store), a click asks the
  Mac app to capture the window. When it isn't running, the button says so.
- When the Mac app waits for a page's address, a click sends it the address, the title and
  the elements under its pins, and opens no overlay.

## Permissions

| Permission | Why |
| --- | --- |
| `activeTab` | Capture and annotate the tab you click on. |
| `scripting` | Load the overlay into that tab. |
| `storage` | Settings, tokens and reports that wait. Page scripts and the overlay can't read it. |
| `contextMenus` | Send feedback on this page. |
| `alarms` | Try waiting reports again. |
| `http://127.0.0.1/*`, optional | The local relay. Asked for when you turn it on, for its port only. |
| `<all_urls>`, optional | Never asked for as a whole. One origin at a time: your hosted relay, or a site you turn recording on for. |

## Files

| Path | What |
| --- | --- |
| `src/background.js` | Service worker: clicks, capture, both relays, sending, the Mac app, recording. |
| `src/overlay/` | The overlay (`main.js`) and its style (`style.js`). |
| `src/recorder.js` | Main-world console and network recorder. |
| `src/lib/local.js` | The local relay: discovery, proof, pairing, handoffs. |
| `src/lib/detect.js` | Which project or product a page is about, and what to preselect. |
| `src/lib/outbox.js` | Sending, and reports that wait. |
| `src/lib/envelope.js` | The envelope, and its local and hosted copies. |
| `src/lib/` | Also the selector builder, page context, ring buffers, hosted products and settings. |
| `src/options.*`, `src/permit.*`, `src/notice.*` | Options, the recording permission, and the message under the button. |
| `scripts/icons.mjs` | Draws `icons/` from the Mac app's icon. Run by hand. |
| `test/stub-local.mjs`, `test/stub-relay.mjs` | Stand-ins for the local and the hosted relay. |
| `screenshots/` | Taken by the tests with `SCREENSHOTS=1 npm test`. |

## Tests

`npm test` builds, runs the unit tests, then the end-to-end tests in Playwright's Chromium
on free ports (`HEADED=1` shows the window). The end-to-end tests load a copy of the
extension whose manifest already has the permissions a person would grant, because a test
can't click Chrome's permission prompt.

`npm run test:joint` runs the extension with the real local relay, an agent over MCP and the
Mac app's relay client. It needs a Mac with Xcode and XcodeGen, and doesn't touch `~/.revision`.

To try the extension by hand with no relay, run
`node test/stub-local.mjs 7384 http://localhost:5173`. It approves every pairing and maps
that origin to a made-up project.

## What Chrome does

Read from Chromium 160, headless, by test or probe, for the questions the protocol left open:

- The service worker's `GET` to `127.0.0.1` has no `Origin`. Its `POST` and `DELETE` have
  `Origin: chrome-extension://<id>`. All have `Sec-Fetch-Site: none`.
- A host permission can name a port, and other ports are then refused.
- After a click on a `chrome://` page, `tab.url` and `tab.title` are missing without the
  `tabs` permission. `captureVisibleTab` works there. Scripts do not.
- On the Web Store the address, the title and `captureVisibleTab` work. Scripts do not.
- The PDF viewer can be captured and annotated by the extension itself.

## Not verified

- The real local relay and the real Mac app. The tests use the stub.
- Chrome's permission prompts, the keyboard shortcut and the context menu. The tests
  trigger the toolbar button, which runs the same code.
- The popup under the button is opened in the test, but its picture is of the same page in
  a tab.
- A send to a deployed hosted relay, and React component names on a real page.
