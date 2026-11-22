# feedback

The relay that files in-app feedback as GitHub issues in Artifact product repos. An app sends a screenshot, the tester's markup flattened into it, a message, and a few fields about the build. The relay files it as an issue with the `feedback` label in that product's repo. It's served at `https://feedback.artifact.com`.

The plan and its decisions are in arfct/ops#84, and the account and credential setup is in arfct/ops#85. The client side, a `feedback` skill with platform templates, lives in `arfct/ops` under `plugins/artifact/skills/feedback`.

## Why a relay

Anyone can extract a GitHub token from an app binary or a web bundle, so apps never hold one. They post to this Worker. It maps each product to a repo from its own list, so a client can't choose the repo it writes to, and it holds the machine account's token as a secret.

## Who an issue is from

- **A sender signed in with GitHub who can push to the repo:** the relay files the issue with the sender's own token, so the sender is its author.
- **A signed-in sender who can't push:** `artifact-feedback` files it, and the body reads `From @login`. The mention is how the sender hears about replies.
- **Nobody signed in:** `artifact-feedback` files it, and the body reads "From an anonymous sender". These senders get no replies, and the sheet tells them so.

When `artifact-feedback` files an issue, @mentions in the message are broken with a zero-width space, so a report can't notify people on a sender's behalf.

Screenshots go to GitHub's attachment store, the same one pasting into an issue uses. On a private repo, only people who can read the repo can see them. That upload endpoint is undocumented. If it fails, the image is committed to a `feedback-assets` branch in the repo, which needs Contents write. The current machine token has Contents read only, so for its reports the fallback fails and the issue says "The screenshot couldn't be stored."

## API

All endpoints answer CORS for the origins listed in `PRODUCTS`.

| Endpoint | What it does |
| --- | --- |
| `POST /v1/reports` | Files a report. Multipart form with `product`, `message` (1 to 5000 characters), `image` (optional PNG or JPEG, up to 10 MB, checked by its bytes), and `meta` (JSON). An optional `Authorization: token <GitHub token>` identifies the sender. Returns `201 { issue, number, as }`, where `as` is `"sender"` or `"artifact-feedback"`. |
| `POST /v1/auth/device` | Starts GitHub's device flow with `repo` scope, for native apps. Passes GitHub's response through. |
| `POST /v1/auth/device/poll` | Takes `{ device_code }` and makes one poll. GitHub's `authorization_pending` and `slow_down` pass through. |
| `GET /v1/auth/start?product=&return=` | Starts web sign-in. `return` has to be on one of the product's origins. |
| `GET /auth/callback` | GitHub returns here. The relay redirects to `return` with `#feedback_token=…&feedback_login=…` in the fragment, which browsers never send to a server. It stores no token. |
| `GET /v1/whoami?product=` | With a sender token, returns `{ login, canWrite }` for the product's repo. |
| `GET /v1/health` | Returns `{ ok, version }`, where `version` is the deployed Worker version ID. |

The `meta` keys kept are `version`, `build`, `platform`, `osVersion`, `device`, `userAgent`, `locale`, `route` and `uptime` (in seconds). Every other key is dropped. The kept values go into a Details table in the issue, as code spans.

The `Origin` header is checked when a request has one, which browsers always send. Native apps send none. Each address can send 10 reports per 10 minutes, counted by a Durable Object. Workers Rate Limiting only offers 10- and 60-second periods, so it can't express that limit.

Logs record the product, the outcome, the issue number, how the image was stored, and who filed the issue. They never record tokens, messages or images.

## Adding a product

1. Add the product to `PRODUCTS` in `wrangler.jsonc` with its repo and origins. A trailing `:*` on an origin matches any port.
2. Add the repo to the `feedback-relay` token's repository list. Right now the token covers every `arfct` repo, so this step doesn't apply.
3. Make sure `artifact-feedback` can write to the repo.

## Develop

```bash
npm install
npm test
npm run typecheck
npm run lint
```

The tests run in the Workers runtime through `@cloudflare/vitest-pool-workers`, with all outbound network stubbed (`test/setup.ts` and `test/fetch-router.ts`).

To run the relay against GitHub, copy `.dev.vars.example` to `.dev.vars`, which git ignores, and pipe the secrets in from 1Password. Then run `npm run dev`.

## Deploy

`release-prod` is `admin`, so an org admin listed in the repo variable `DEPLOY_ADMINS` deploys by dispatching the CI workflow on `main`:

```bash
gh workflow run CI -R arfct/feedback --ref main
```

The workflow runs the checks, deploys with `wrangler deploy`, and checks `/v1/health`. The first deploy creates the `feedback.artifact.com` custom domain and its certificate.

The Worker needs two secrets, set once before the first deploy. Both are piped from 1Password so they're never printed:

```bash
op read "op://Agents/Feedback relay - artifact-feedback token/credential" | npx wrangler secret put FEEDBACK_GITHUB_TOKEN
op read "op://Agents/Feedback relay - GitHub OAuth App/client_secret" | npx wrangler secret put GITHUB_OAUTH_CLIENT_SECRET
```

The repo's Actions secret `CLOUDFLARE_API_TOKEN` is `op://Agents/Cloudflare - feedback-deploy/credential`.
