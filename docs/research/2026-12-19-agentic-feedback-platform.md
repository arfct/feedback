# Agentic feedback platform: where arfct/feedback stands and what to build

Written 2026-12-19 on branch `platform-analysis`, cut from `main` at 6245a69. Author: Artifact Agent (Claude). The plan that follows from this is `docs/plans/2026-12-19-platform.md`.

The question asked: what are the next steps to make this a very good cross-platform iteration platform, with system-level capture on Android, macOS and in a browser extension, a submission API other systems can extend, a marketing and setup site, and an experience built for coding agents.

Everything under "Current state" was read from the code at 6245a69. Everything under "Prior art" was read from the web on 2026-12-19, and each row says how it was checked.

## Summary

1. The relay has one write endpoint, `POST /v1/reports`, with a fixed multipart form and nine allowlisted meta keys. Nothing else about the moment of the report reaches the issue.
2. A report filed to GitHub is not kept by the relay. Only inbox products have a stored record (D1 and R2), and that record has no status after acceptance.
3. Four clients send the same form: the web widget, FeedbackKit on iOS and macOS, and the Android kit. All four capture only the app or page they are built into.
4. There is no client that reports on a surface it does not live in: no browser extension, no menu bar app, no Android system capture.
5. Destinations are a two-way switch in code (`github` or `inbox`) plus a count-only Discord or Slack webhook. Linear, a generic webhook and an agent queue need a new code path each.
6. A request with no `Origin` header is accepted for any configured product. The per-address rate limit (10 reports per 10 minutes) is the only control on native and scripted senders.
7. No agent interface exists. An agent with a GitHub token can call `/v1/inbox`, and that covers inbox products only.
8. The reporter hears back only through a GitHub mention, and only when signed in. An anonymous reporter hears nothing.
9. Every comparable product checked now exposes reports to coding agents through MCP. None of the ones checked covers web, iOS, Android and macOS with one open report format and system-level capture on all of them.
10. The work splits into six branches that can mostly build in parallel against one schema file: the API, the extension, the macOS app, the Android app, the agent loop and the site.

## Current state

### Relay (`src/`, Cloudflare Worker)

Routes, from `src/index.ts`:

| Route | Does | File |
|---|---|---|
| `POST /v1/reports` | Validates and files a report as a GitHub issue, or stores it in the inbox | `src/reports.ts` |
| `GET /v1/settings?product=` | `reviewMode`, `webReview`, `assignee`, `destination`, `maxScreenshots` | `src/products.ts` |
| `POST /v1/auth/device`, `/v1/auth/device/poll`, `GET /v1/auth/start`, `GET /auth/callback`, `GET /v1/whoami` | GitHub device flow for apps, web flow for pages | `src/auth.ts` |
| `/v1/inbox`, `/v1/inbox/<id>`, `/v1/inbox/<id>/image`, `GET /inbox` | Triage API and page: accept, accept into an issue, decline, duplicate, reopen | `src/inbox.ts`, `client/inbox.html` |
| `/v1/studio`, `/v1/studio/*`, `GET /v1/studio.js` | Persistent page-review workspace, one Durable Object per repo, product and origin, keyed by `workspaceIteration` | `src/studio.ts`, `client/studio/` |
| `GET /review`, `/v1/review`, `/v1/review/image`, `POST /v1/review/events` | Web viewer for a pin review held in an issue | `src/review.ts`, `client/review.html` |
| `GET /v1/feedback.js` | The web widget, served by the relay | `client/feedback.js` |
| `GET /v1/health` | `{ ok, version }` | `src/index.ts` |

What a report can carry today (`src/reports.ts`, `src/body.ts`, `src/review.ts`):

- `product`, `message` (up to 5000 characters), up to 5 `image` parts (10 MB each, 25 MB together), `shots` (a route per screenshot, 300 characters), `pins` (up to 20 points or regions with 3000 characters of text in total), `review=1`, `assign=1`.
- `meta`: exactly `version`, `build`, `platform`, `osVersion`, `device`, `userAgent`, `locale`, `route`, `uptime` (`META_KEYS` in `src/body.ts`). Each value is flattened to one line of 300 characters. Any other key is dropped.

Access control:

- A browser request must carry an `Origin` that the product lists (`productAllowsOrigin`). A request with no `Origin` passes for any product (`src/reports.ts` line 42: "Native apps send no Origin").
- Rate limit: 10 reports per 10 minutes per address (`REPORT_LIMIT` in `src/ratelimit.ts`), held in a Durable Object's memory.
- A sender may attach a GitHub token (`Authorization: token …`). The relay then files as that person when the token can, and offers Send and assign when the sender can push.

Storage:

- `destination: "github"`: the issue is the only record. Screenshots go to GitHub's attachment store or the `feedback-assets` branch (`src/assets.ts`).
- `destination: "inbox"`: D1 tables `entries`, `counters`, `events`, `entry_images` (`migrations/`), R2 bucket `feedback-captures`, a daily sweep (`sweep` in `src/inbox.ts`).
- Products are static configuration: `vars.PRODUCTS` in `wrangler.jsonc`, with `ORG_DEFAULTS` per owner and an `EXTRA_ORIGINS` secret. Adding a product is a config change and a deploy.

Notification: one optional `INBOX_WEBHOOK` secret per owner, Discord or Slack, carrying product, number and title only (`webhookPayload` in `src/inbox.ts`).

### Web (`client/`)

- `client/feedback.js` (1221 lines): `<feedback-widget>` and `<artifact-feedback>`. Capture is `modern-screenshot` rendering the DOM, or `getDisplayMedia` from the "Capture screen" action, or a host-supplied `sheet.capture`. Pins, regions, pen, box and redaction. GitHub sign-in by popup.
- `#defaultMeta()` sends `platform: "web"`, `userAgent`, `locale`, `route: location.pathname`, `uptime`, plus host-supplied meta that survives only if it uses an allowlisted key.
- `client/studio/`: `<feedback-studio>`, a persistent review workspace for one iteration of a page, with archive of earlier iterations as read-only (`src/studio.ts` returns 409 "Archived feedback is read-only").
- `scripts/review-local.mjs`: a local relay that stores reports on disk and promotes them to issues later.
- Not present: an element selector or DOM path on a pin, console or network capture, the page's full URL or viewport, a build SHA.

### iOS and macOS (`apple/`)

- `apple/FeedbackKit`: Swift 6 package, iOS 26 and macOS 26, no dependencies. Public API in `apple/README.md`: `Feedback.configure(product:relay:tokenStore:)`, `Feedback.triggers`, `Feedback.present()`, `Feedback.present(capturing:)` (macOS), `Feedback.route`, `FeedbackButton`, `FeedbackRelay`.
- iOS capture draws the app's own key window (`drawHierarchy`). Triggers: screenshot, shake, and a floating button with a tray of up to five screenshots.
- macOS capture draws the app's own window with `cacheDisplay(in:to:)`. There is no trigger on macOS, and the README lists what that call cannot draw: Liquid Glass and other vibrancy, Metal and video layers.
- Meta: version, build, platform, osVersion, model identifier, locale, uptime, route.
- Not present: view hierarchy or accessibility identifiers under a pin, logs, capture of any other app.
- CI does not run `swift test` (stated in `apple/README.md`).

### Android (`android/`)

- `android/core` (pure Kotlin, 104 tests locally) and `android/feedbackkit` (minSdk 26, compileSdk and targetSdk 36). Capture is `PixelCopy` of the resumed activity's window. Triggers: screenshot callback on API 34 and up, shake, floating button added to the decor view.
- No overlay permission, no MediaProjection, no share target: the kit sees only its host app.
- Not present: Send and assign (issue #13), Compose semantics or view tree under a pin, logs.
- CI does not build or test `android/` (issue #9).

### Shared rules

`fixtures/` holds golden vectors (`meta.json`, `pins.json`, `title.json`, `report.json`, `report-multi.json`, `inbox-receipt.json`) that the Worker, Swift and Kotlin test suites all read. This is the mechanism that keeps three implementations of one wire format the same, and the plan keeps it for version 2.

### Open issues that bear on the platform

- #3: spoken feedback, hands-free capture, recent taps. The envelope in the plan has `audio` attachments and a `context.actions` block for it.
- #9: no Android CI. #13: Android lacks Send and assign. #11: Android screenshot banner timing.
- #10, #19: the inbox and Send and assign are merged but not deployed or verified live. #12: `arfct/feedback-private` is an older fork with the same Worker name and route, behind `main`.
- #24: device checks for the floating button.

## Gaps

Ordered by how much each one blocks the stated goal.

1. **Reports are thin for an agent.** A pin is a pair of fractions on an image. An agent must look at the picture to guess which component it means. The fix is a `target` on each annotation (selector, view path, role, accessible name, identifier, source location) and context blocks for console, network, recent actions and build.
2. **No stored record for most reports.** With `destination: "github"` the relay cannot list, search, dedupe, claim or report status on anything it filed.
3. **No extension point for destinations.** `handleReport` branches to `storeEntry` or `file`. A third destination means editing that function.
4. **No identity for clients without an origin.** The relay cannot tell FeedbackKit in a shipped app from a script, and cannot revoke one client.
5. **Capture stops at the host app.** A designer reviewing a website that has no widget, a Mac app without FeedbackKit, or any Android app has no way in.
6. **No iteration model outside the studio.** `workspaceIteration` exists for one page-review workspace. A report does not say which build or preview it was made against, so "what changed between build A and build B" cannot be answered.
7. **The loop does not close.** No status after filing, no reply path to the reporter, no "fixed in build N, please check".
8. **No self-serve setup.** Adding a product needs a config edit and an admin deploy. There is no page that explains the product or hands out a snippet.
9. **CI covers the Worker only.** Swift and Kotlin run on developers' machines.

## Prior art

Checked 2026-12-19. "Page" means the cited page was fetched and the claim read in its text. "Snippet" means the claim was read in a search result's excerpt of the cited page and the page was not fetched. "Not verified" means no source was read today.

| Product | Capture and context | Agent interface | Closing the loop | Checked |
|---|---|---|---|---|
| Marker.io | Website widget. Screenshot, browser environment, source URL, console logs, network requests, session replay. Integrations named: Trello, Asana, ClickUp, GitHub, GitLab, Linear, Notion | "Marker.io MCP": an agent pulls screenshot, console logs and network traces. Stated as included on every plan | Two-way sync with the tracker and "notify reporters when issues have been resolved" | Page: https://marker.io/lp-software-development-teams. Snippet: https://marker.io/pricing |
| BugHerd | Clients click an element on a live or staging site to pin a comment, without a login. Screenshot or video, browser, OS, URL, screen resolution | Site copy says a comment "becomes a task your team or AI agent can resolve". The mechanism was not read | Not verified | Page: https://bugherd.com/use-case/website-feedback-tool (capture). Snippet for the agent sentence |
| Jam | Recording or screenshot with console logs, network requests, user actions, device and browser | Hosted MCP server. A third-party listing counts 15 tools, among them `getDetails`, `getNetworkRequests`, `getConsoleLogs` | Not verified | Page: https://jam.dev/resolve. Page (third party): https://www.runlayer.com/integrations/mcp/jam |
| Usersnap | In-app widget with annotated screenshots and screen recordings. Console log recording, API access and mobile SDK depend on the plan | Not verified | Not verified | Snippet: https://usersnap.com/llms.txt, https://help.usersnap.com/docs/copy-of-usersnap-for-dev-teams |
| Luciq (formerly Instabug) | One mobile SDK. Crashes, ANRs, hangs, network errors, rage taps, in-app bug reports and surveys, each tied to a session | "Context over MCP, CLI and API". Groups duplicate reports, attaches root cause and repro steps, and "Autopilot opens the pull request" | Integrates with Jira, GitHub, Slack, Asana, Zendesk. Reporter notification not verified | Page: https://www.luciq.ai/faq |
| Shake | Mobile and web SDK, invoked by shaking. "Over 50 points" of data, activity history (logs, network requests, steps), a 30-second screen recording, a 60-second "black box" device profile | None found on the features page | Live chat with the app user inside the app | Page: https://www.shakebugs.com/features/ |
| Sentry User Feedback | Embeddable widget. Screenshots from JavaScript SDK 8.0.0. Feedback is linked to errors, replays and tags such as URL | The docs page is titled "User and Agent Feedback" and covers feedback from "AI agents that use your MCP server". Seer Autofix finds a root cause and opens a pull request. A Sentry MCP server exists | Not verified | Snippet: https://docs.sentry.io/product/user-feedback/, https://docs.sentry.io/platforms/javascript/guides/react/user-feedback/, https://docs.sentry.io/product/ai-in-sentry/seer/autofix/ |
| Linear Asks | Intake from Slack, email and web forms. Each ask becomes an issue | Agents are workspace members: delegate by assigning an issue, or @mention. MCP endpoint `https://mcp.linear.app/mcp` | Replies in the Slack thread where the ask started | Page: https://linear.app/docs/agents-in-linear. Snippet: https://linear.app/docs/linear-asks, https://linear.app/docs/linear-asks-slack. MCP URL from a third-party post (snippet): https://www.sinatra.dev/blog/codex-linear-integration |
| Vercel Toolbar comments | Comments on any part of the UI of a preview deployment, on all plans. Commenters need a Vercel account. A browser extension keeps the toolbar active | Vercel MCP toolbar tools: `list_toolbar_threads`, `get_toolbar_thread`, `reply_to_toolbar_thread`, `change_toolbar_thread_resolve_status`, `add_toolbar_reaction` | Threads can be linked to Slack threads. Resolve state on the thread | Page: https://vercel.com/docs/comments, https://vercel.com/docs/agent-resources/vercel-mcp/tools/toolbar |
| Figma comments | Comments pinned on a design | A Figma MCP server exists. Whether its documented tools include comments was not read | Not verified | Snippet: https://developers.figma.com/docs/figma-mcp-server/tools-and-prompts/ |
| Agentation | A toolbar on the developer's own page. Click an element, add a note, get structured output that names the element | `agentation-mcp`, 9 tools, including `agentation_get_pending`, `agentation_acknowledge`, `agentation_resolve`, `agentation_dismiss`, `agentation_reply` and `agentation_watch_annotations`, which blocks until new annotations arrive. Webhooks retry with a stable delivery id | The agent replies in the annotation's thread | Page: https://www.agentation.com/mcp. Snippet: https://www.agentation.com/ |
| stagewise | A toolbar that selects DOM elements and attaches them to an agent's context | Sends to the agent in the editor | Not verified | Snippet: https://docs.stagewise.io/reference/dom-context-selector |
| BetterBugs | Reports with environment and logs | MCP server that loads a report from its link | Not verified | Snippet: https://docs.betterbugs.io/debug-a-report/mcp |
| Userback | Widget and browser extension. Screenshot annotation, session replay, console logs | Not verified | Not verified | Snippet: https://userback.io/features/, https://docs.userback.io/docs/welcome |

What the table says:

- **Context is the baseline.** Console, network, environment and a replay or recording are attached without the reporter doing anything (Marker.io, Jam, Shake, Luciq). This repo attaches nine meta values.
- **MCP is now common.** Marker.io, Jam, Luciq, Vercel, Sentry, Linear, Agentation and BetterBugs each expose reports to agents. The useful shape is a queue with states an agent moves (Agentation: pending, acknowledged, resolved, dismissed, plus a reply and a blocking watch) and thread tools on the original comment (Vercel).
- **Element identity matters more than pixels for agents.** Agentation and stagewise exist because a selector and component name let an agent find code that a screenshot does not.
- **Mobile and web are separate products elsewhere.** Luciq and Shake are mobile first. Marker.io, BugHerd, Jam and Vercel are web. This repo already has one wire format and one set of fixtures across web, iOS, macOS and Android, which is the base for a single report schema across all of them.
- **System-level capture on mobile is not something the products checked offer.** They ship SDKs. That fits the platform limits described below: iOS has no supported way for one app to capture another, and Android allows it only through a consent dialog per session.
- **The open slot:** one open report format, readable by agents, across web, iOS, Android and macOS, self-hostable on one Worker, with GitHub as the default tracker and no seat pricing. None of the products checked is open source except Agentation and stagewise, and those two are web and local only (license terms not verified).

## Platform constraints researched

### Android

- **MediaProjection.** "Your app must request user consent before each media projection session. A session is a single call to `createVirtualDisplay()`. A `MediaProjection` token must be used only once." An app targeting Android 14 or higher must declare a foreground service of type `mediaProjection`, or the system throws. Android 14 added app screen sharing: the user may share one app window, without status bar, navigation bar or notifications. Source (page): https://developer.android.com/media/grow/media-projection
- **AccessibilityService.** Google Play: "Only services that are designed to help people with disabilities access their device or otherwise overcome challenges stemming from their disabilities are eligible to declare that they are accessibility tools." Other apps that use the API must complete the Permission Declaration Form, be approved, and show a prominent disclosure with consent. Source (page): https://support.google.com/googleplay/android-developer/answer/10964491
- **Overlay (`SYSTEM_ALERT_WINDOW`).** A special app access the user grants in Settings. No Play policy text specific to overlays was found today: not verified.
- **Foreground service declaration on Play.** A Play Console declaration with a demonstration video per foreground service type is expected (the primer's `.artifact/play/` layout reserves `*.mp4` for it). The current Play requirement text was not read today: not verified.
- **Which app is in front.** Reading the foreground package needs usage access (`PACKAGE_USAGE_STATS`, a special app access) or an accessibility service. Not verified today, from API knowledge.
- **Share target.** An activity that accepts `ACTION_SEND` and `ACTION_SEND_MULTIPLE` for `image/*` needs no permission. The system screenshot's Share action reaches it.

Consequence: the Android system client leads with the share target (no permission, no policy form) and offers a Quick Settings tile that starts a one-shot MediaProjection capture. It does not use an accessibility service.

### macOS

- **ScreenCaptureKit.** `SCScreenshotManager.captureImage(contentFilter:configuration:)` captures a single frame for a filter (a window, an app or a display). Source (page): https://developer.apple.com/documentation/screencapturekit/scscreenshotmanager
- **Permission.** Capture needs the Screen Recording permission. Since macOS 15, apps that capture without the system picker are re-prompted, monthly as shipped (weekly in early betas). `SCContentSharingPicker` is the system's window picker and is the route Apple steers apps to. Source (page, a digest of press and developer posts): https://mjtsai.com/blog/2024/08/08/sequoia-screen-recording-prompts-and-the-persistent-content-capture-entitlement/. Behaviour on macOS 26 and 27: not verified.
- **Global hotkey.** Carbon `RegisterEventHotKey` registers a system-wide key without the Accessibility or Input Monitoring permission. Not verified today, from API knowledge.
- **Frontmost app.** `NSWorkspace.shared.frontmostApplication` gives bundle id, name and bundle URL (for the version) with no permission. Reading a browser's current URL needs Apple Events permission per browser or the Accessibility permission. Not verified today, from API knowledge.

### Browser extension

- **`activeTab`.** Grants temporary access to the current tab when the user invokes the extension by its action, a context menu item or a keyboard shortcut, until the tab navigates or closes. Source (page): https://developer.chrome.com/docs/extensions/develop/concepts/activeTab
- **`tabs.captureVisibleTab`** captures the visible area of the active tab and is allowed under `activeTab`. Source (page index and snippet): https://developer.chrome.com/docs/extensions/reference/api/tabs. A constant `MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND` limits it. Its value was not read.
- **`chrome.debugger`** gives the DevTools protocol (full console and network history from attach time) and needs the `debugger` permission. Chrome shows a banner while an extension is attached: not verified today. Source for the API (page): https://developer.chrome.com/docs/extensions/reference/api/debugger
- **Firefox** supports `captureVisibleTab` under `activeTab` from version 126. Source (snippet): https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/activeTab_permission
- **Safari** needs a containing app built with Xcode. Not verified today.

Consequence: the extension asks for `activeTab`, `scripting` and `storage` at install. Console and network history need a script in the page before the report starts, so that is an opt-in per origin through optional host permissions. The `debugger` permission is not used.

## What "agentic feedback" should mean here

Six properties, each with a test.

1. **A report names things, not only pixels.** Every annotation may carry a `target`: CSS selector, view or accessibility path, role, accessible name, test identifier, visible text, component name, and source file and line when the build exposes them. Test: given only the JSON of a report, an agent finds the element's source file in the product repo without opening the image.
2. **A report carries the moment.** Route and URL, viewport, device, locale, appearance, build version, commit SHA, iteration, the last console entries, the last request lines, the last user actions, and the view tree as an attachment. Test: the fixture `fixtures/v2/report-extension.json` validates, and each block is rendered in the agent format.
3. **One format, two renderings.** `GET /v2/reports/<id>` returns the stored JSON envelope. `GET /v2/reports/<id>.md` returns the same content as Markdown with front matter, ordered for a model: what the reporter said, each annotation with its target, the errors, then the environment. Images are links an agent can fetch with the same credential.
4. **A queue with states.** `new`, `triaged`, `claimed`, `fix_proposed`, `fixed`, `verified`, `declined`, `duplicate`. An agent lists what is new, claims one report (a lease with an expiry, so a crashed agent does not hold it), and moves it forward. People and agents use the same transitions.
5. **MCP on the relay.** Tools: `list_reports`, `get_report`, `get_attachment`, `find_similar`, `claim_report`, `reply`, `link` (a pull request, a commit, a preview URL), `set_status`, `watch_reports`. Authorization is a person's or a machine account's GitHub identity with push access to the product's repo, the same check the inbox uses.
6. **The loop closes to the reporter.** Every receipt carries a status link. The thread on a report holds the agent's replies ("fixed in build 143, preview at this URL"). The client that sent the report shows the change the next time it opens, and offers "Works now" or "Still broken", which moves the report to `verified` or back to `triaged`.

Agent work that sits on top of those six, in the order it should arrive:

- **Triage:** on arrival, an agent reads the report, sets `kind`, proposes a title and labels, and marks likely duplicates with `find_similar` (same product, same route, same target selector or path, similar text). A person confirms.
- **Dedupe:** a duplicate keeps its own thread and reporter, and points at the report that holds the work, as inbox duplicates do today.
- **Auto-repro:** for web reports, an agent opens `context.page.url` at `context.page.viewport` in a headless browser on the build named by `context.app.sha`, finds `target.selector`, and attaches its own screenshot and console to the thread. Mobile repro waits for a simulator runner and is out of scope for the first plan.
- **Pick up and reply:** a coding agent claims a report, opens a pull request, links it and a preview, and replies in the thread. The reporter's status page shows the preview link.
- **Verify:** when the iteration that contains the fix is registered, reports fixed in it ask their reporters to check.

What is deliberately not in this definition: session replay video, crash reporting, performance monitoring, surveys. Those are observability products. This one is about a person pointing at something and an agent being able to act on it.

## Next steps, in order

1. Land the schema and the version 2 endpoint with a stored record for every report (`submission-api-v2`). Everything else reads or writes that record.
2. In parallel, build the three system clients against the schema file: `browser-extension`, `macos-system-capture`, `android-system-capture`.
3. Build the agent loop on the stored record: `agent-mcp`.
4. Build the site and setup flow: `site`.
5. Then iterations: register builds, compare two iterations, ask reporters to verify (`iterations`, after the API merges).
6. Then move the four in-app clients to version 2 with targets and context (web widget, FeedbackKit, Android kit), and finish #3 on top of `audio` attachments and `context.actions`.
7. Housekeeping that should not wait: #9 (Android CI) and a Swift CI job, #10 and #19 (deploy and verify the inbox), #12 (decide the fate of `arfct/feedback-private`).

## Not verified

- Every table cell marked "Not verified" or "Snippet".
- Pricing of any product in the table.
- The Play policy text on overlays and on foreground service declarations.
- The macOS 26 and 27 behaviour of the Screen Recording re-prompt.
- That Carbon hotkeys and `NSWorkspace` frontmost-app reads need no permission on macOS 26.
- Whether `com.artifact.feedback` has been uploaded to App Store Connect or Google Play by the demo apps that use it today (`apple/FeedbackDemo/project.yml`, `android/demo/build.gradle.kts`).
