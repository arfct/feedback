# Reports with up to five screenshots

A report may carry up to five screenshots, each with its own comments, and still arrives as one submission: one `POST /v1/reports`, one GitHub issue or one inbox entry. On iOS and Android, each shake adds the screen it captured to a tray, and the sheet sends the tray as one report.

Today a report holds one message, at most one image (`image` in the form, 10 MB, `MAX_IMAGE_BYTES` in `src/reports.ts`) and up to 20 comments placed on that image (`parsePoints` in `src/review.ts`). The review record in the issue names one image (`ReviewRecord.image`), and an inbox entry has one `image_key` (`migrations/0001_inbox.sql`). Nicholas chose this design, collecting on the phone and sending once, over adding screenshots to an issue that is already filed or joining the screenshots into one image (Discord #a-feedback, 2026-12-07).

This builds on the floating button branch (`floating-feedback-button`, not merged, merged into this branch) and on the inbox (D1 and R2, PR #18): `Feedback.captureScreen`, the capture on every shake without the button, and `Feedback.lastShakeScreenshot`, which this plan replaces with the tray.

## Settled

1. **Five screenshots at most per report** (Nicholas). The relay refuses a sixth with `400 too_many_images`. The clients stop at five before the relay has to.
2. **One request, one issue.** The screenshots, comments and message go in a single multipart request, so a report is never filed with only some of its screenshots. The relay stores the images one after another and files the issue once.
3. **The form keeps its field names.** `image` repeats, once per screenshot, in tray order. Each comment in `pins` gains `image`, the 0-based index of its screenshot, and a comment without it belongs to screenshot 0. A new `shots` field is a JSON array with one object per image: `route` and `capturedAt` (ISO 8601), both optional. A one-image report from a client built today parses exactly as it does now.
4. **Clients ask before sending more than one.** `GET /v1/settings` gains `maxScreenshots` (`5`). A relay deployed before this change ignores every `image` after the first (`form.get`) and the `image` index on comments, so it would file the comments on the wrong screenshot without an error. A client that reads no `maxScreenshots` sends one screenshot, the one the sheet has selected, with its comments.
5. **Comment numbering runs across the report.** Comments stay `p1` to `pN` in report order, grouped by screenshot, so `@pin p3` replies on GitHub and the review events keep their meaning.
6. **One general message per report.** The sheet has one message field. Comments placed on a screenshot cover what belongs to one screen.

## Issue body

`body()` in `src/body.ts` keeps its order, with one section per screenshot in place of the single image:

1. The general message.
2. For each screenshot: a `### Screenshot 2 of 3` heading, its route if `shots` has one, its numbered comments (`commentList`, numbered across the report), and the image or `_Screenshot 2 couldn't be stored._`.
3. Attribution and the details table, unchanged.

A one-screenshot report keeps today's body exactly, with no heading, so existing tests and issues read the same.

## Review record

`ReviewRecord` gains `images: ImageRef[]`, and each `Point` gains an optional `image` index. The record is written with `images` only. `readRecord` also accepts the old single `image` field and reads it as `images: [image]`, so every review filed before the change still opens. The marker stays `feedback-review:v1` because an old record is still valid under the new reader.

`GET /v1/review/image` gains `index` (default `0`). The `/review` page shows a strip of the screenshots above the canvas, and only the selected screenshot's comments on the canvas. A comment added in the viewer records the index of the screenshot it was placed on.

## Inbox

Migration `0002_entry_images.sql` adds `entry_images` (`entry_id`, `idx`, `key`, `type`, `sha256`, primary key `entry_id, idx`) and copies each existing `image_key` row into it as `idx` 0. The `image_*` columns on `entries` stay, unread from then on, because D1 migrations don't drop columns without rebuilding the table. R2 keys become `<product>/<yyyy-mm-dd>/<entry id>-<idx>.<png|jpg>`.

- `GET /v1/inbox/<id>/image` gains `index`, as the review endpoint does.
- Accept and Accept into an issue store every image through `store()` and build the body above.
- The retention sweep deletes every R2 object of the entry, and the `image_deleted` event lists the indexes.
- The `/inbox` entry view uses the `/review` strip.

## Receipt

The receipt keeps `screenshot` with today's values (`attachment`, `branch`, `none`, `missing`), which now describes the worst outcome over all the images, so a client built today words its sent screen correctly. A new `screenshots` array gives the value for each image in order. An inbox receipt's `screenshot` stays `stored` or `none`.

## Apps

FeedbackKit on iOS (Swift) and Android (Kotlin), the same behaviour on both.

1. **The tray.** Each shake appends its capture (image, time, `Feedback.route`) to a tray of up to five, kept in memory only and cleared on send or discard. `Feedback.screenshots` exposes it read-only, and `onShakeScreenshot` stays.
2. **The floating button.** It shows the tray count once it holds a screenshot. Its menu adds "Add this screen" (captures without the button, as a shake does) and opens the sheet on the tray as "Send feedback". The existing "Take screenshot" item becomes "Add this screen".
3. **The sheet.** A strip of thumbnails sits above the canvas: tap to select, the pin and markup tools work on the selected screenshot, and a remove control deletes one with its comments. "Add another" closes the sheet and keeps the draft, so the tester can move to the next screen and shake or tap the button. Markup is drawn into its own screenshot's image at send, as today.
4. **Sizes.** Each image is encoded to fit its share of the request budget (Open 1) and the 9.5 MB client limit that already exists (`FeedbackLimits.MAX_IMAGE_BYTES`), whichever is smaller. `FeedbackImageEncoder` and `FeedbackMarkup.encode` take the limit as a parameter.
5. **Sixth shake.** With five in the tray, a shake does not capture. The button shows the menu with the count so the tester can send or remove one.
6. **Copy.** Menu, strip and full-tray wording is written on the Fable route.

## Web widget

`client/feedback.js` keeps one screenshot in this plan: a web page has no shake and already captures on open. The relay accepts the multi-image form from any client, so the widget can add a tray later without relay work.

## Open

Nicholas said to build it on 2026-12-07 without picking among these, so each proposed default below is what the build uses.

1. **The request budget.** Proposed: 25 MB of images per report (`MAX_REQUEST_BYTES` 26 MB), so a five-screenshot report has 5 MB per image. Cloudflare allows request bodies of 100 MB on the Free and Pro plans (Workers limits page, read 2026-12-07), but a Worker has 128 MB of memory, and the relay holds the parsed form and a copy of each image's bytes at once. The alternative is 10 MB per image and 50 MB per report, which needs a measurement of the Worker's memory with five 10 MB images first.
2. **Comment limits.** Proposed: keep 20 comments and 3,000 characters per report, across all screenshots. The alternative is 20 per screenshot, which lets an issue carry 100 comments.
3. **Tray after the app closes.** Proposed: memory only, so the tray is lost when the system ends the app. The alternative writes the tray to the app's cache directory and restores it on launch, which keeps screenshots of the app on disk.
4. **The local review server.** Proposed: `npm run review:local` and promotion (`src/promotion.ts`, `shared/workspace.js`) keep one screenshot per review in this plan, and a promoted local review files as it does now.

## Phases

1. **Relay.** Form parsing, `maxScreenshots`, the body, the review record and reader, `/v1/review/image?index`, the receipt. New fixture `fixtures/report-multi.json` (three screenshots, comments on screenshots 0 and 2, `shots`). Exit test: vitest files `report-multi.json` and asserts three stored images, the body sections and comment numbering, a record with `images` and indexes, and the receipt's `screenshots`. `report.json` still produces today's body byte for byte, an old record with `image` still opens, and a sixth image answers `too_many_images`.
2. **Inbox.** Migration 0002, storage, the image endpoint, Accept, Accept into an issue, the sweep. Exit test: the Miniflare suite stores `report-multi.json` as an entry with three R2 objects, accepts it and finds one issue with three images, and sweeps it to zero objects. An entry migrated from 0001 still serves its image at index 0.
3. **Viewers.** The strip on `/review` and `/inbox`. Exit test: screenshots of both pages on a three-screenshot report from the `demo-inbox.mjs` seed, published with previewer.
4. **FeedbackKit core.** The report model with a list of screenshots, the form encoder, per-image limits, and the settings fallback, in Swift and Kotlin. Exit test: both suites encode `report-multi.json` and match the relay's field order, and with no `maxScreenshots` both send only the selected screenshot.
5. **Apps.** The tray, the button count and menu, the sheet strip. Exit test: on the Android emulator and the iPhone simulator, three shakes on three screens, one comment on each, send to a local relay. The issue body has three sections and the recordings are published. Then install on the Duo.

## Not verified

- The Worker's memory use with five large images. Open 1's 25 MB is a proposal, not a measurement.
- That an Android dialog sheet stays out of `captureScreen` when "Add this screen" runs with the sheet open. The plan avoids that case by closing the sheet first.
