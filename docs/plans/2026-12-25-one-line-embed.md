# One-line embed, routing by audience and shared sign-in

Any site adds Revision with one script tag. The relay decides where each report goes, by who sent it, and one sign-in covers an organization's products. Asked for by Nicholas in Discord #a-revision on 2026-12-25. This builds on [the platform plan](2026-12-19-platform.md).

## Decisions

1. **The page names nothing.** `embed.js` takes the relay from its own URL, and the relay takes the product from the page's origin. When several products list one origin, the relay answers 404 and the page sets `data-product`. Guessing would file reports in the wrong place.
2. **The first load is small.** `embed.js` draws a button and nothing else. The sheet and its screenshot library load on the first click.
3. **Routing lives in the relay's config, not the page.** A page can't add a destination or supply an address, so a copied script tag can't redirect reports.
4. **A developer is someone who can push to the product's repo.** The relay checks with GitHub. The page can't claim it. Everyone else, signed in or not, is a user.
5. **D1 is the database.** Every report is stored before it is sent, so there is no database adapter. `webhook` covers a database elsewhere.
6. **An agent gets a prompt and a chat.** The `agent` adapter signs its requests the way Hermes' webhook routes check them. The sender's words are inside `<feedback>` tags, marked as data, and can't close the tag. An agent that acts on reports from users is still reading text from strangers: give it `audience: "developer"` unless its tools are limited.
7. **The GitHub token stays at the relay.** It has `repo` scope, so sharing it between products would let any one product's page act on every repo. Each page gets a grant for one product instead. The browser's cookie for the relay is host-only, `HttpOnly` and `SameSite=Lax`, and there is one per organization.
8. **Sign-in is shared by a redirect, not by a hidden frame.** Browsers block third-party cookies, so a second product still needs one click on "Sign in with GitHub". It doesn't show GitHub's page.
9. **A product may have no repo.** It then names its `org` and its destinations, and has no developers.

10. **Native apps name nothing either.** An app sends `app:` and its bundle ID or package name, and the relay finds the product whose `surfaces` list it. Nothing proves the ID, as nothing proved the product name before.
11. **Apps sign in through the system browser.** That shares the relay's cookie with the owner's websites and other apps. A person confirms on the relay's page, because any app can claim a URL scheme, and PKCE keeps a code from any app but the one that asked. Apps with a shared Keychain group keep the device code: a grant is for one product and that store serves several.
12. **The libraries are called Revision.** The package, module and entry point are `Revision`, and types start with `Revision`. "Feedback" stays where a person sees it or starts from it: the "Send feedback" labels, Feedback settings, `FeedbackButton` and the floating feedback button. Relay names don't change, because clients and deployments depend on them: the `feedback` product, the `feedback.report/2` schema, `X-Feedback-Key` and the `FEEDBACK_*` settings. Old library names have no aliases, so an app changes its import and calls when it updates.
13. **Nothing defaults to Artifact.** Apps name their relay in Info.plist or the manifest, and feedback stays off without one. Sending an app's reports to a relay its developer didn't choose is worse than not sending them. `npm run deploy` and `npm run health` refuse to run without a config, and this repo's workflow names Artifact's.

## Compatibility

- `<feedback-widget>`, `/v1/reports` and the older `destination` setting work as before. Native apps and personal tokens still send GitHub tokens directly.
- Tokens that browsers already hold keep working. They are replaced by a grant at the next sign-in.
- `/v1/reports` now sends to every destination a product lists. Before, it used only GitHub or the inbox. A product that lists several starts getting all of them on deploy.

## Open

1. On Android, if the system destroys the app's activity while the browser is open, the sheet closes and the draft is lost. Seen with "Don't keep activities" on.
2. Chromium's automatic screenshot fails on a page whose `style-src` refuses inline styles. The cause is in `modern-screenshot`.
