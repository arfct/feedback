# Revision

A web widget and a relay for page feedback: capture the page, mark it up or click a point and comment, and get a GitHub issue or a review kept on your own disk.

## Two common setups

- **Artifact's hosted relay.** The Cloudflare Worker at `https://feedback.artifact.com` files every report as a GitHub issue in the product's repo as soon as it arrives. Its products open on review mode: tap to comment on a point, drag to comment on a region, and one submission files one issue. Any relay deployed from this repo works the same way; `ORG_DEFAULTS.<owner>.reviewMode: "markup"` opts that owner's repos into the classic drawing sheet instead.
- **Local.** `npm run review:local` keeps pin reviews on disk under `.feedback/reviews`. Nothing reaches GitHub until you promote a thread with **Create GitHub issue**, which appears when the server was started with `--github OWNER/REPO`.

A report lives in one of those two places. The widget's `mode` attribute changes only which tool the sheet opens on, never where a report goes.

## Run locally

From a revision checkout with Node 22 or newer:

```sh
npm ci
npm run review:local
```

Open <http://127.0.0.1:5184> to resume your latest visual review. Click a spot to leave a pin or click a numbered pin to open its thread. **All reviews** opens the library at `/reviews`, where **Pin this page** starts the widget and **Review an image** opens a PNG or JPEG for annotation. Embed the widget in the app you want to review to pin that app's current view. The server keeps the screenshot and discussion under `.feedback/reviews`. Restart with the same directory to resume. Use `--data-dir` for a different location.

To create GitHub issues from selected threads, or open an existing GitHub review on your computer, sign in with the GitHub CLI and start the server with a repository:

```sh
npm run review:local -- --github YOUR-OWNER/YOUR-REPO --product demo
```

Captures still save to disk; **Create GitHub issue** promotes one thread, its replies, its resolution state and the screenshot. Promoting the general discussion copies the report and its general replies. In the original local review, the promoted conversation shows a link to its GitHub issue. Its screenshot marker stays in place, and the other threads remain open for discussion locally. The server uses the active `gh` login only for the configured repository. If port 5184 is taken, pass `--port 5185 --origin http://127.0.0.1:5184`. The loopback server is for the person using that machine.

## Compare pins and classic markup

Run `npm run review:local` and open [All reviews](http://127.0.0.1:5184/reviews). Both buttons capture the same page, and neither needs GitHub or Cloudflare credentials.

| Try | What to look for |
| --- | --- |
| **Try classic markup** | Draw a box or redact part of the screenshot, enter a message, and save. The drawing is baked into the saved image. |
| **Pin this page** | Click a spot and write a comment, or drag across an area to comment on it; click a numbered comment to revise or remove it. Add anything about the whole screen in the message field, and choose **Save review**. Click the numbered pin in the saved review to reply or resolve it. Refresh, select **Show resolved points**, and reopen it. |
| **Restart the server** | Stop and restart it with the same data directory. The review opens the same pixels, positions, replies and resolution states. |

## The capture sheet

With a screenshot, the sheet opens on the comment tool:

- **Tap or click** a spot to place a numbered dot and write its comment. **Drag** across an area to comment on that region instead. Enter saves; Shift+Enter starts a new line; Escape discards a comment you just placed.
- **Tap a dot, badge or region** to revise its comment or **Remove** it. The rest renumber. An empty comment is dropped when its editor closes.
- The editor starts with a whole-screen message. Placing a point or region moves the draft text to that location. **Save** keeps the pin in the report. You can then add another pin or a separate whole-screen message before **Save review** sends the report.
- **Draw** holds Pen, Box and Redact. Drawings and redactions are burned into the uploaded screenshot; comments are sent as data (up to 20, 3,000 characters in total) and appear in the issue and the viewer.
- Keyboard: focus the screenshot, move the cursor with the arrow keys (Shift for bigger steps) and press Enter to comment there. The list of comments has an **Edit** button for each.

On narrow screens the sheet fills the viewport with the screenshot above the panel, and the screenshot shrinks while a comment is open so the editor stays above the on-screen keyboard.

### Try it on a sample page

`npm run demo` serves a sample app page at <http://127.0.0.1:5185/?open> with the sheet open on it, backed by a local review server on port 5184 that keeps reports in a temporary directory. Add `&markup` to open on the drawing tools. Saving opens the review in the local viewer. Nothing in the demo is part of the Worker.

## Persistent page review

Use `<feedback-studio>` when reviewers should save comments as they go, leave review to use the app, and choose later which comments become GitHub issues. The existing `<feedback-widget>` sends a complete report with the delivery behavior described above.

**Try both on the same page** with Node 22.13+ and `npm ci && npm run demo`. Open [the persistent workspace](http://127.0.0.1:5185/?workspace&open) and [the report sheet](http://127.0.0.1:5185/?open). The demo uses a temporary directory for this run.

1. Type a whole-screen comment. Click a point, drag a region or draw to attach the draft to the page. Click **Save** once.
2. Exit feedback, use the app, then open feedback again. Reopen the saved comment, or expand **All outstanding feedback** to find comments from other pages. Desktop/phone and light/dark switches are available when the host implements them.
3. Choose **Turn feedback into issues**. Select comments, choose one issue or a separate issue for each, and save a draft. GitHub publication requires a configured repo. Converted comments leave the outstanding list. Each issue links to the original page and its saved capture.

### Add it to your app

For a local relay, run the following from this repo. Substitute the exact origin of your dev server. Omit `--github` for a review that saves to disk without GitHub publication.

```sh
npm run review:local -- --origin http://127.0.0.1:5173 --product web --iteration release-1 --github OWNER/REPO
```

Load the module in the app you want to review and use your own feedback button. The workspace captures the actual host page. It does not add a launcher to the app.

```html
<button id="review-page">Feedback</button>
<feedback-studio local product="web" relay="http://127.0.0.1:5184"></feedback-studio>
<script type="module">
  import "http://127.0.0.1:5184/v1/studio.js";
  const studio = document.querySelector("feedback-studio");
  document.querySelector("#review-page").onclick = () => studio.open();
</script>
```

The relay scopes notes, captures, and drafts by product and application origin. Keep the same data directory and iteration ID across restarts. Change the operator-configured iteration ID when the UI changes enough to start a fresh round. Links with `?feedback-note=…` replay previous iterations. An app that can switch its own device layout or theme can expose `studio.getView()` and `studio.setView(view)` before opening review. Return `{ route, device, theme }` with an app-relative route, `desktop` or `phone`, and `light` or `dark`. For routes selected by query parameters, also return an `entry` such as `/projects?tab=active` containing the app state needed to reopen the page. Resolve `setView` after the app has rendered. Canvas apps may supply `studio.capture()` returning a PNG or JPEG Blob. The [demo](scripts/demo.mjs) shows a host adapter.

### Host a workspace on Cloudflare

1. Add `"workspaceIteration": "release-1"` to the relevant `vars.PRODUCTS` entry alongside its repo and allowed origins. Generate and deploy the config using the [Worker setup guide](deploy/README.md). The release includes the SQLite Durable Object binding and migration.
2. On the app, load `https://YOUR-RELAY/v1/studio.js`, set the element's `relay` to that HTTPS origin, and omit `local`. Reviewers sign in through the relay’s GitHub OAuth app. The Worker checks the viewer’s write access to the configured repository on each workspace request, including screenshot reads. Publication uses the signed-in reviewer's credentials.
3. For immediate filing on save, set `"autoCreateIssues": true` in the product or its lowercase owner entry under `ORG_DEFAULTS`. A product value overrides the owner value. With automatic filing enabled, the button reads **Save and create GitHub issue**. If publication fails, the saved comment and draft can be recovered with **Retry filing**. With manual filing, reviewers explicitly group and publish their saved comments. The original report sheet keeps its existing delivery settings.

Workspace issues link back to the captured page. Continue the conversation on the linked GitHub issue after publication. The hosted workspace retains original captures and previous iterations in the operator's Cloudflare account. Local workspaces retain them in the local data directory. Issue links reopen those captures through the configured app and relay, so both must be available for playback.

## Local agent

The local relay takes reports from Revision's clients on this computer and gives them to a coding agent. It listens on `127.0.0.1:7384`, keeps its files in `~/.revision` and sends nothing anywhere else. A report waits until an agent asks for it; it never starts one. The [protocol](docs/protocols/local-agent.md) describes every request. macOS only, with Node 22 or later.

```bash
npm ci
npm run relay:local                       # start, and leave it running
npm run relay:local -- add ~/Code/my-app  # register a project
```

If the port is taken, the relay says by what and stops. Choose another with `npm run relay:local -- start --port 7390`. `npm run relay:local -- --help` lists the other commands: `remove`, `approve` for a browser extension's code, `tokens`, `revoke` and `pending`.

Connect Claude Code, from the project's folder. The path is this checkout's:

```bash
claude mcp add --transport stdio revision -- node /path/to/revision/local/relay.mjs mcp
```

Codex and Hermes take the same command in their own config; see [the protocol](docs/protocols/local-agent.md). The MCP server registers the folder it starts in, so `add` is needed only to send a report before an agent has connected. Then ask the agent to wait for the next Revision report.

`REVISION_HOME` moves the relay's folder. `node scripts/local-smoke.mjs` runs the protocol's example against a scratch relay, after `npm run build`.

Checked by hand on December 25, 2026, with Claude Code 2.1.358, a temporary `--mcp-config` file and a scratch relay that held `fixtures/local/report-extension.json`. It was asked to handle the waiting report. It listed, claimed and read the report, looked at the screenshot, corrected the cause in a small sample file, replied, set `fix_proposed` and released the report. Codex and Hermes were not tried.

## Hosted relay settings

One relay can serve several product repositories. Its operator sets `vars.PRODUCTS` in the deployment's Wrangler config. Each product app adds [one line](#use-it-on-another-site):

```html
<script async src="https://feedback.example.com/v1/embed.js"></script>
```

An operator can keep a non-secret deployment manifest in the consuming project or in a separate infrastructure repo. It names the Worker and domain and maps product IDs to GitHub repos and allowed browser origins:

```json
{
  "worker": "product-feedback",
  "hostname": "review.example.com",
  "vars": {
    "GITHUB_OAUTH_CLIENT_ID": "<your-oauth-client-id>",
    "PRODUCTS": {
      "web": { "repo": "example-owner/web-app", "origins": ["https://app.example.com"] }
    }
  }
}
```

`npm run config:generate -- <manifest.json> <output.json>` adds this release's entry point, Durable Object binding and migrations. Set `FEEDBACK_CONFIG` to the generated file for `npm run dev`, `npm run deploy` and `npm run health`. The [deployment guide](deploy/README.md) covers credentials, domain checks, CI and verification.

### Review mode

`reviewMode` is `"pins"` or `"markup"`. It is resolved per product, then from `vars.ORG_DEFAULTS.<owner>` (the lowercase owner of the product's `owner/repo`), then the built-in default `"pins"`. `GET /v1/settings?product=web` returns the resolved value. A widget's `mode="pins"` or `mode="markup"` overrides only the tool it opens on.

### Web review

`webReview` is `true` or `false` and resolves the same way, with the built-in default `true`. With it off, a pin review is still one issue with its numbered comments, their positions and the screenshot, but the issue carries no viewer record and gets no link comment, the report's response has no `review` link, and `/review` and `/v1/review` answer `404 web_review_off` for that product. Comments and triage then happen on GitHub. Artifact's relay sets `ORG_DEFAULTS.arfct.webReview: false`.

`assignee` is a GitHub login and resolves the same way, with no built-in default. When it is set, a sender who is signed in and can push to the product's repo can long-press Send (right-click on a desktop, or the context-menu key) to open a menu with **Send** and **Send and assign to @login**. The second sends `assign=1`, and the relay files the issue with the sender's token and that assignee. It never assigns with the relay's own token, so an anonymous sender or one without push access gets `403` and nothing is filed. The receipt carries `assignee` and `assigned`; `assigned` is `false` when GitHub filed the issue but dropped an assignee it can't assign in that repo. Artifact's relay sets `ORG_DEFAULTS.arfct.assignee: "artifact-agent"`, so Send and assign hands the issue to the issue agent.

## Inbox

`destination` is `"github"` or `"inbox"` and resolves like [review mode](#review-mode): product, then `vars.ORG_DEFAULTS.<owner>`, then the built-in default `"github"`. `GET /v1/settings?product=…` returns it. With `"inbox"`, a report that passes every check is kept by the relay instead of filed: one row in the D1 database `DB` and, one object in the R2 bucket `CAPTURES` for each of its screenshots (up to five), with each screenshot's SHA-256 in the `entry_images` table. The relay makes no GitHub call for it. Each product numbers its entries 1, 2, 3 and so on.

Two kinds of report still go straight to GitHub on an inbox product: one from a signed-in sender who can push to the product's repo, filed with that sender's token, and Send and assign (`assign=1`), which keeps its rules above.

An inbox report answers `201` with the body in [`fixtures/inbox-receipt.json`](fixtures/inbox-receipt.json): `{ entry, number, title, as: "inbox", screenshot }`, where `screenshot` is `"stored"` or `"none"` for the report as a whole. It has no `issue`. The web widget then shows "Report N." for an anonymous sender, or "Report N. If it becomes an issue, you are mentioned there." for a signed-in one and fires `feedback-sent` without `issue`.

### Triage

`/inbox?product=…` lists a product's entries and opens one with its screenshot, numbered pins, comments and details. It signs in with GitHub through `/v1/auth/start`, like `/review`. Every inbox call needs `Authorization: token <GitHub token>` from someone who can push to the product's repo: no token is `401 no_token`, a token GitHub refuses is `401`, and a token without push is `403 no_push`.

| Endpoint | Purpose |
| --- | --- |
| `GET /v1/inbox?product=…&status=…` | Entries and per-status counts. `status` is `new` (default), `accepted`, `declined`, `duplicate` or `all`. |
| `GET /v1/inbox/<id>` | One entry. |
| `GET /v1/inbox/<id>/image?index=0` | One of its screenshots by 0-based `index` (default `0`), while it is kept. A malformed index is `400 bad_index`. |
| `POST /v1/inbox/<id>` | JSON `{ action, issue?, of?, note?, assign? }`. |

The actions:

- `accept` files one issue with the triager's token, with the same title, body, mention defusing and screenshot storage as a direct report. The body carries `<!-- feedback-inbox:v1 <id> -->`. A retry looks for that marker on the repo's issues first and files nothing if it finds one.
- `accept_into` with `issue` adds the report as one comment on that existing issue, with the same marker check on its comments.
- `decline` with an optional `note`, `duplicate` with `of` (another entry's ID or number in the same product), and `reopen`, which returns a declined or duplicate entry to `new`.

Each change is recorded in the `events` table with the triager's login.

### Retention and notifications

A daily Cron Trigger (`17 4 * * *` UTC) deletes every screenshot of a declined or duplicate entry 30 days after the decision and of an accepted entry 30 days after acceptance; the row stays. An entry still `new` after 180 days is declined with the note `expired`.

The optional Worker secret `INBOX_WEBHOOK` is JSON mapping a lowercase GitHub owner to an incoming webhook URL, for example `{"example-owner":"https://discord.com/api/webhooks/…"}`. A `discord.com` or `discordapp.com` URL gets Discord's `{ content }` shape, any other URL Slack's `{ text }`. The post names the product, the report number and the title, never the message or the screenshot. A failed post doesn't fail the report.

### Try it locally

```bash
npm ci
npm run demo:inbox
```

This applies `migrations/` to a local D1 with `--local`, writes a dev Wrangler config under `.wrangler/demo-inbox/` that adds product `demo` (repo `arfct/revision`, destination `inbox`, origins `http://127.0.0.1:*` and `http://localhost:*`), and starts three local servers:

- the Worker on `http://127.0.0.1:8787`, with Miniflare D1 and R2;
- [`demos/web/`](demos/web/index.html) on `http://127.0.0.1:5173/`, one page with a **Send feedback** button;
- a stand-in for GitHub's API on `http://127.0.0.1:8786`. It accepts only the token `demo-maintainer`, as a user with push access, and keeps issues in memory.

The dev config sets `DEV_GITHUB_STUB` so the Worker calls the stand-in instead of GitHub. The Worker honors it only when it names a loopback `http:` origin and the request itself arrived on loopback, and `npm run config:generate` refuses a manifest that sets it. Open `http://127.0.0.1:8787/inbox?product=demo#feedback_token=demo-maintainer` to triage. Nothing in it reaches GitHub or a Cloudflare account. The checked-in `wrangler.jsonc` and its `PRODUCTS` are unchanged. More demos are listed in [`demos/README.md`](demos/README.md).

## Pin reviews on GitHub

A capture sent from the standard sheet to a hosted relay becomes one issue: the general message, then every comment numbered with its position (`1. **p1** (25%, 70%): …` for a point, `2. **p2** (region 10%, 20%, 30% × 40%): …` for an area), the screenshot, and a review record that keeps each comment's normalized `x`, `y` and, for a region, `w` and `h`. Without a general message, the first comment titles the issue. A report with several screenshots gets one `### Screenshot 2 of 3` section per screenshot, with its route, its comments and its image; comments are numbered across the report. `/review?product=…&issue=…` opens it in the viewer, and the issue gets a comment linking there and to the local equivalent, unless the product has [web review](#web-review) off. Every read and write in the viewer uses the viewer's own GitHub sign-in; the relay's filing token never grants access to a review or its image. To reply to a point from GitHub, start a comment with `@pin p1` on its own line, using the point's ID. Ordinary comments appear as general discussion.

## Who an issue is from

- **A sender signed in with GitHub who can push to the repo:** the relay files the issue with the sender's own token, so the sender is its author.
- **A signed-in sender who can't push:** the relay's machine account files it, and the body reads `From @login`. The mention is how the sender hears about replies.
- **Nobody signed in:** the machine account files it, and the body reads "From an anonymous sender". These senders get no replies, and the sheet tells them so.

When the machine account files an issue, @mentions in the message are broken with a zero-width space, so a report can't notify people on a sender's behalf.

After a report is filed, the sheet links its issue by title, whoever sent it, and a close box dismisses it. On a private repo, a sender who can't read the repo gets GitHub's 404 page from that link.

## Screenshots

Each screenshot from the standard capture sheet goes first to GitHub's attachment store, the one pasting into an issue uses; on a private repo only people who can read the repo can see it. That endpoint is undocumented. If it fails, the image is committed to a `feedback-assets` branch, which needs Contents write. If both fail, the issue is still filed and says "The screenshot couldn't be stored." Promotions from the local server use the same order; one whose screenshot can't be stored stops with an error and can be retried.

A pin review's record names the attachment URL and the SHA-256 of the uploaded bytes, or the commit and path on `feedback-assets`. The viewer fetches an attachment with the viewer's token, follows GitHub's redirect to its signed asset host without the token, and refuses bytes that don't match the hash.

## API

| Endpoint | Purpose |
| --- | --- |
| `GET /v1/settings?product=…` | Without `product`, finds the one product that lists the request's `Origin`, or answers 404. `product=app:<app ID>` finds the one that lists the app, here and in every other call. With `app=<app ID>`, returns `appSignIn`: whether that app can sign in through the browser. Returns the `product` ID, `signIn` when it is `false`, and the resolved `reviewMode`, `webReview`, `destination`, `maxScreenshots` (`5`) and, when set, `assignee`. A client sends more than one screenshot only to a relay that returns `maxScreenshots`. |
| `POST /v1/reports` | Files an issue. Multipart `product`, `message` (up to 5000 characters), optional `image` (PNG/JPEG, up to 10 MB each) repeated once per screenshot, up to five and 25 MB together (a sixth is `400 too_many_images`, more bytes `413 too_large`), JSON `meta`, and optional JSON `shots` with one `{route, capturedAt}` per image. `review=1` with JSON `pins` files a pin review and requires an image: up to 20 comments, each `{x,y,text}` for a point or `{x,y,w,h,text}` for a region, normalized to 0–1 and inside the image, with an optional `image`, the 0-based index of its screenshot (default `0`), and 3,000 characters in total across the report. The message may be empty only when there is at least one comment. An optional `Authorization: token <t>` identifies the sender. |
| `GET /review` | Review viewer. `product` and `issue` for a GitHub review; `local` on the disk server. |
| `GET /v1/review`, `GET /v1/review/image?index=0` | The discussion and original screenshots of a GitHub review, one per `index`. |
| `POST /v1/review/events` | Adds a comment or point, replies, or changes a point's status. |
| `POST /v1/auth/device`, `POST /v1/auth/device/poll` | Starts native sign-in and polls the device grant. |
| `GET /v1/auth/start`, `GET /auth/callback`, `GET /v1/whoami` | Web OAuth and sender identification. An app passes `return=revision.<app ID>://signin` and a PKCE `challenge`. |
| `POST /v1/auth/confirm`, `POST /v1/auth/exchange` | The person's agreement to an app's sign-in, and the app's exchange of `{ code, verifier }` for its grant. |
| `POST /v1/auth/signout` | Ends the [shared sign-in](#one-sign-in-for-an-organizations-products) the presented grant belongs to. |
| `GET /inbox`, `/v1/inbox` | The [inbox](#inbox) page and triage API. |
| `GET /v1/embed.js`, `GET /v1/feedback.js`, `GET /v1/screenshot.js`, `GET /v1/health` | The one-line script, the web component, the screenshot library it loads to capture, and deployment health. |
| `POST /v2/reports` | Accepts a [version 2 report](#version-2-reports): the envelope in `schema/report.v2.schema.json`, as JSON or as multipart with a `report` part and one part per attachment, named by the attachment's `id`. |
| `GET /v2/reports?product=&status=&iteration=&since=&cursor=&limit=` | Lists a product's reports, newest first. Push access on the product's repo. |
| `GET /v2/reports/<id>`, `GET /v2/reports/<id>/attachments/<attachment>` | One report with its envelope, deliveries, thread and attachments, or one attachment's bytes. Push access, or the reporter's status token in `X-Feedback-Status-Token`. |
| `POST /v2/reports/<id>/events` | `{ type: "reply", text }`, `{ type: "link", kind, url }`, `{ type: "status", status, duplicateOf?, fixedIn?, note? }`, `{ type: "claim", minutes? }` or `{ type: "release", force? }` with push access; `{ type: "verdict", verdict: "works" or "still_broken" }` with the status token. |
| `GET /v2/products`, `GET /v2/products/resolve?origin=` or `bundleId=` or `package=` | The configured products whose repo the GitHub token can read, all or those whose surfaces match. |
| `POST /v2/keys`, `GET /v2/keys?product=`, `DELETE /v2/keys/<id>` | Creates (`{ product, kind: "pub" or "sec", appIds? }`), lists and revokes product keys. Push access. The key is shown once, in the creation response. |
| `GET /v2/schema/report.json` | The envelope's JSON Schema. |

A filed report answers `201 { issue, number, title, as, screenshot }`, where `title` is the issue's title. `as` is `"sender"` or `"relay"`; clients that matched the earlier `"artifact-feedback"` role should accept `"relay"`. `screenshot` is `"attachment"`, `"branch"`, `"missing"` or `"none"`: the worst outcome over the report's screenshots, and `screenshots` gives each one's in order. A pin review adds `review` and `reviewLinked`. If GitHub refuses the issue, the relay answers `502 github_failed`. The disk server answers with `as: "local"`.

The `meta` keys kept are `version`, `build`, `platform`, `osVersion`, `device`, `userAgent`, `locale`, `route` and `uptime` (in seconds). Every other key is dropped. The kept values go into a Details table in the issue, as code spans.

The `Origin` header is checked when a request has one, which browsers always send. Native apps send none. Each address can send 10 reports per 10 minutes, counted by a Durable Object, because Workers Rate Limiting only offers 10- and 60-second periods.

Logs record the product, the outcome, the issue number, how the image was stored, and who filed the issue. They never record tokens, messages or images.

### Version 2 reports

`POST /v2/reports` validates the envelope against the schema and the checks the schema can't express (attachment ids are unique, each annotation names an attachment, at most 5 screenshots and 3,000 characters of annotation text, a `surface` for extension and system clients). It truncates rather than refuses: the last 200 console entries of 2,000 characters, the last 100 network lines with query strings removed unless the product sets `keepQuery`, the last 50 actions, and no typed text on an `input` action. A refusal is `400 { error: "invalid_envelope", path, message }`, where `path` is the JSON pointer of the first failing value. Attachments are held to 10 MB for images, audio and files, 1 MB for logs, HAR and hierarchies, and 25 MB together. A video answers `415`.

The sender is, in order: a GitHub token in `Authorization` (the login is stored as the reporter; the token must read the product's repo), a product key in `X-Feedback-Key` (60 reports per 10 minutes per key, `403 key_revoked` once revoked, limited to `appIds` when set), or an allowed `Origin`. Extension and system clients must send a GitHub token; without one they get `401 no_credential`. A sender who can push is not held to the per-address limit.

The envelope's `id` is the idempotency key. Sending the same report again answers `200` with the first receipt and `replayed: true`; the same id with different content answers `409 id_conflict`. A new report answers `201 { id, number, status, statusUrl, deliveries, replayed }`. `statusUrl` carries the reporter's status token in its fragment; the relay stores only its SHA-256.

Every report is stored in D1 (`migrations/0003_reports.sql`) with its attachments in R2, then sent to the product's `destinations` in order. The first is the primary and runs before the response; the rest run after it. A failed delivery is retried by the 5-minute Cron Trigger after 5, 10, 20, 40 and 80 minutes, 6 attempts in all, and then left `failed`. Attachment bytes are deleted 30 days after the primary delivery succeeded; the envelope stays.

| Adapter | Configuration | What it does |
| --- | --- | --- |
| `github` | none | Files the issue with the relay's token, as version 1 does, with a hidden marker so a retry finds the first issue. Mirrors replies as comments and closes the issue on `fixed`. |
| `inbox` | none | Writes the [inbox](#inbox) entry with the report's id and number. Inbox decisions set the report's status. |
| `webhook` | `url` (https), `secret` (the name of a Worker secret) | POSTs `{ event, report }` with `X-Feedback-Event`, `X-Feedback-Delivery` and `X-Feedback-Signature: sha256=<HMAC-SHA256 of the body>`. Events are `report.created`, `report.status` and `report.reply`. |
| `slack`, `discord` | `secret` (the name of a Worker secret holding the incoming webhook URL) | Posts the title (as in the GitHub issue title), the reporter's login, a link to the first screenshot and a link to the report. Discord mentions are disabled. |
| `discord` with `content: "full"` | The same, and optionally `thread` (a thread ID in the webhook's channel) | Posts the message, the comments and the screenshots themselves, for a channel whose members can't open the relay. |
| `agent` | `url` (https), `secret` (the name of a Worker secret), optional `target` | POSTs `{ event_type, target, prompt, report }` to an agent's webhook, signed with `X-Webhook-Timestamp` and `X-Webhook-Signature-V2: <HMAC-SHA256 of "timestamp.body">`. `prompt` marks the sender's words as data. |

There is no database adapter: D1 already holds every report. To copy reports to a database of your own, point `webhook` at it.

#### Developers and users

A destination with `audience: "developer"` takes only reports from people signed in with GitHub who can push to the product's repo. `audience: "user"` takes only everyone else's. Without `audience` it takes both. Position still sets the primary: the first destination that takes the report runs before the response.

```json
"destinations": [
  { "adapter": "github", "audience": "developer" },
  { "adapter": "agent", "audience": "developer", "url": "https://agent.example.com/webhooks/feedback", "secret": "AGENT_KEY", "target": "123456789012345678" },
  { "adapter": "discord", "audience": "user", "secret": "FEEDBACK_DISCORD", "content": "full" }
]
```

`ORG_DEFAULTS.<owner>.destinations` sets the list for every product of an owner that has none. Set `signIn: false` on a product whose users have no GitHub login: the sheet then leaves the sign-in row out, and developers sign in through `Revision.signIn()`. A relay with no `GITHUB_OAUTH_CLIENT_ID` answers `signIn: false` for every product.

#### Send to an agent's chat

In Hermes, add a webhook route with the same secret, `prompt: "{prompt}"`, `deliver: "discord"` and `deliver_extra: { "chat_id": "{target}" }`. `target` is then the ID of the channel or thread the agent answers in.

A product without `destinations` uses its `destination`: `"github"` or `"inbox"`.

`POST /v1/reports` keeps its fields, checks and responses. Each accepted version 1 report is also stored as a version 2 envelope (client `feedback-v1`, screenshots `shot-1` and on, pins as annotations, `meta` as context) with one delivery for each destination, so `/v2/reports` lists it. `fixtures/v2/from-v1.json` is the envelope for `fixtures/report-multi.json`.

## Use it on another site

One line adds a Feedback button and the sheet to any page:

```html
<script async src="https://review.example.com/v1/embed.js"></script>
```

The relay knows the product from the page's origin, so the origin has to be in its `PRODUCTS` first. The script is 2 KB; the sheet (33 KB) and its screenshot library (24 KB) load on the first click. Optional attributes:

| Attribute | Effect |
| --- | --- |
| `data-product="web"` | Names the product, when several list the same origin. |
| `data-trigger="#feedback"` | Opens from the page's own elements that match the selector, and draws no button. |
| `data-trigger="none"` | Draws no button. The shortcut and `window.Revision.open()` still open the sheet. |
| `data-position="left"` | Puts the button in the left corner. |
| `data-version`, `data-build` | Sent with each report. |
| `data-local` | Uses the local review server. |

`Revision.open()` opens the sheet, `Revision.signIn()` opens GitHub sign-in, and `Revision.meta` is an object, or a function returning one, added to each report's `meta`.

A page with a Content-Security-Policy needs the relay in `script-src` and `connect-src`, and `blob:` and `data:` in `img-src`. In Chromium the automatic screenshot also needs `'unsafe-inline'` in `style-src`. Without it the sheet opens with no screenshot and still sends.

### One sign-in for an organization's products

A browser that has signed in to one product is signed in to every product of the same owner on that relay, without GitHub's page: "Sign in with GitHub" returns at once. The owner is the repo's owner, or the product's `org`. The relay keeps the GitHub token encrypted in D1 for 90 days and gives each page a grant that works only on this relay and only for that product. Signing out of one signs out of all. Rotating `GITHUB_OAUTH_CLIENT_SECRET` signs everyone out.

iOS and Mac apps share a sign-in when each passes the same Keychain access group: `KeychainTokenStore(relay: relayURL, accessGroup: "TEAMID.com.example.feedback")`. The apps need one Apple team and that group in their Keychain Sharing entitlement. Other iOS and Android apps sign in on the relay's page in the system browser, so they use the same sign-in as the owner's websites. The page names the app and asks the person to continue, because any app can claim a URL scheme. The app gets a grant for its one product, never the GitHub token. This needs the app's ID in the product's `surfaces`; without it, or with a relay that predates it, the app uses GitHub's device code. Apps that set an access group or their own token store, unsandboxed Mac apps, and Android packages with capitals or `_` in the name also use the code.

### Native apps

The app names its relay in its own config, and one line at launch turns feedback on. There is no default relay. On Apple platforms, in Info.plist:

```xml
<key>RevisionRelay</key>
<string>https://review.example.com</string>
```

```swift
Revision.configure()
```

On Android, in the manifest's `<application>`:

```xml
<meta-data android:name="revision.relay" android:value="https://review.example.com" />
```

```kotlin
Revision.configure(this)
```

The relay lists the app under its product:

```json
"web": { "repo": "example-owner/web-app", "surfaces": { "bundleIds": ["com.example.app"], "packages": ["com.example.app"] } }
```

When several products list one app, the relay answers 404 and the app names its product: `RevisionProduct` in Info.plist or `revision.product` in the manifest.

### Place the element yourself

The web sheet's source is `client/feedback.js`, with types in `client/feedback.d.ts`. The relay serves it at `GET /v1/feedback.js`, pointed at the relay it was loaded from. The sheet imports `modern-screenshot` from `/v1/screenshot.js` when it first captures, so a page that sets `capture` never downloads it:

```html
<script type="module" src="https://review.example.com/v1/feedback.js"></script>
<feedback-widget product="your-product"></feedback-widget>
<button onclick="document.querySelector('feedback-widget').open()">Review this page</button>
```

`<artifact-feedback>` remains a compatibility alias for `<feedback-widget>`. A copied and bundled widget must set `relay` explicitly. Signed-in browser keys are scoped per relay, so existing users sign in again after upgrading. The older `review` attribute requests pins when `mode` is absent. For the disk server, use `<feedback-widget local relay="http://127.0.0.1:5184">` and start the server with `--origin` for the embedding app.

### Theme

Comment markers, the selected tool and the sheet's main button take one accent, with a second colour for the text and edge on it. The defaults are Revision lime `#c6ff00` and ink `#0b0d12`. Set two custom properties on the widget or any ancestor to change them:

```css
feedback-widget { --revision-accent: #4f46e5; --revision-on-accent: #fff; }
```

The accent is only ever a fill with an on-accent edge, so a light accent still reads on a white page. Pick an on-accent colour with a contrast of at least 4.5 to 1 against the accent. The pen and the box stay red: they are saved into the filed screenshot. The Apple and Android kits have the same pair as `Revision.theme`.

The site's origin and repo have to be in the relay's `PRODUCTS` first. An app with a bundler can copy `client/feedback.js`, `client/page-theme.js`, and `client/feedback.d.ts` together and install `modern-screenshot`.

## Adding a product

Register the GitHub repository and its browser origins in the relay's `vars.PRODUCTS`. A product can have no repo if it names an `org` and lists `destinations` other than `github` and `inbox`; all its senders are then users. A trailing `:*` matches any port on a development origin. Give the relay's filing token access to the repo. Sharing an existing relay also shares its Cloudflare account and GitHub OAuth app; web sign-in requests GitHub's `repo` scope.

### Private origins

`vars.PRODUCTS` is part of the deployed config, so when the config lives in a public repo, every origin in it is public. Any product can keep some of its origins out of the config, such as a staging, VPN or tailnet hostname, by listing them in the optional Worker secret `EXTRA_ORIGINS`. Its value is a JSON object that maps product IDs to extra origins:

```json
{
  "web": ["https://staging.internal.example"],
  "board": ["https://board.tailnet.example"]
}
```

1. Register the product in `vars.PRODUCTS` with its repo and any origins that can be public. The secret only adds origins to products that are already registered.
2. Add the product's private origins to the JSON value in your secret store. One secret holds the private origins of every product, and Cloudflare can't read a secret back, so the secret store keeps the full value.
3. Set the secret on the Worker with the whole value: `npx wrangler secret put EXTRA_ORIGINS --name <worker>`, then paste the JSON at the prompt. Wrangler deploys a new version with the secret. For a first deployment, include it in the secrets file instead (see the [deployment guide](deploy/README.md)).
4. Check that a preflight from the new origin is allowed and one from an unlisted origin is refused:

```sh
for origin in https://board.tailnet.example https://unlisted.example; do
  curl -s -o /dev/null -w "$origin %{http_code}\n" -X OPTIONS "https://<relay-host>/v1/health" \
    -H "Origin: $origin" -H 'Access-Control-Request-Method: POST'
done
```

The first returns 204 and the second 403. Extra origins match like origins in `PRODUCTS`, including a trailing `:*`. Origins listed for an unregistered product are ignored, and a value that isn't a JSON object adds no origins. Without the secret, the relay uses `PRODUCTS` alone.

## iOS apps

`apple/Revision` is the native iOS version of the sheet, as a Swift package. It captures the app's window, lets testers comment and draw on it, and files the report through the same relay. `apple/RevisionDemo` is a sample app. See [apple/README.md](apple/README.md) for how to add it to an app, its API, the demo's debug hooks and its tests.

## Android apps

`android/` is the native Android version: the same sheet in Compose and Material 3, the same relay calls and the same fixture rules. A screenshot opens it on Android 14 and up, and apps open it from their own controls with `Revision.present()` or a `FeedbackButton` row. `android/demo` is a sample app. See [android/README.md](android/README.md) for how to add it to an app, its API, the demo's debug hooks and its tests.

## Layout

- `src/`: the Cloudflare Worker relay.
- `client/`: the web widget, bundled into `src/generated/` by `npm run build`.
- `test/`: Vitest, run in the Workers runtime.
- `local/`: the local relay for coding agents, in plain Node.
- `scripts/`: tooling, including `review-local.mjs`, the local review server.
- `migrations/`: the D1 schema for the inbox.
- `demos/`: minimal demos; see `demos/README.md`.
- `fixtures/`: golden JSON vectors for the relay's rules (meta, pins, titles, reports). The Worker's tests (`test/fixtures.test.ts`) and Revision's tests on iOS and Android assert them, so the web relay and native clients stay in step.
- `apple/Revision/`: the iOS Swift package. `swift test` runs its tests.
- `Package.swift`: exposes Revision at the repo root so apps can depend on this repo by git URL.
- `apple/RevisionDemo/`: the iOS sample app. XcodeGen generates its project from `project.yml`; the `.xcodeproj` isn't committed.
- `android/`: the Android Gradle build: `core` (pure Kotlin, with the fixture tests), `revision` (the library) and `demo` (the sample app).

## Develop

```bash
npm ci
npm test
npm run typecheck
npm run lint
(cd apple/Revision && swift test)   # on a Mac with Xcode 27
(cd android && ./gradlew :core:test)   # with JDK 21 and the Android SDK
```

The tests run in the Workers runtime through `@cloudflare/vitest-pool-workers`, with all outbound network stubbed (`test/setup.ts` and `test/fetch-router.ts`). `npm run build` bundles `client/` into `src/generated/`, which git ignores; `dev`, `test`, `typecheck` and `deploy` run it first.

To run the relay against GitHub, copy `.dev.vars.example` to `.dev.vars`, which git ignores, fill in the secrets from your secret store, and run `npm run dev`.

## Deploy

Use the [deployment guide](deploy/README.md) for an independent relay. The checked-in deployment uses an admin-dispatched CI workflow on `main`: the deploy job checks the actor against `DEPLOY_ADMINS`, waits for the code checks and verifies the Worker's health. Pull requests run tests only.
