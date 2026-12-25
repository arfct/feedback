# Deploy a Revision relay on your own domain

Two setups are common:

- **Artifact's hosted relay** (`wrangler.jsonc` in this repo) files every report as a GitHub issue as soon as it arrives. Its products open on review mode (pins); `ORG_DEFAULTS.<owner>.reviewMode: "markup"` is the opt-in for the classic drawing sheet.
- **Local**: `npm run review:local` keeps pin reviews on disk and promotes a thread with **Create GitHub issue** when started with `--github OWNER/REPO`. It needs no deployment; see the [README](../README.md#run-locally).

This guide deploys the hosted relay. Its standard capture sheet files reports directly to GitHub. To retain comments and screenshots on the Worker before filing, enable the optional persistent workspace for the product and load the workspace element in the app. [Workspace setup and privacy](../README.md#host-a-workspace-on-cloudflare)

Run these Bash commands from a checkout of the revision release or PR commit you intend to deploy. An application repository can keep its own deployment manifest and invoke these commands in a second checkout pinned to that commit. One relay can serve several registered repositories.

## Cloudflare setup in three steps

1. Open the Cloudflare account that owns your domain. Select the domain, confirm its status is **Active**, and copy the **Account ID** from its Overview.
2. Open **Account API Tokens → Create Token → Edit Cloudflare Workers**. Limit the resources to that account and that zone. Include **Workers Scripts · Edit** on the account and **Workers Routes · Edit**, **Zone · Read** and **DNS · Read** on the zone. The read permissions let the deployer check the hostname before publishing. [Account API Tokens](https://dash.cloudflare.com/?to=/:account/api-tokens)
3. Save the account ID as `CLOUDFLARE_ACCOUNT_ID` and the token as `CLOUDFLARE_API_TOKEN` in the deployer's secret store. With the GitHub OAuth app configured, the deployer follows steps 2–4 below to check the hostname, publish the Worker and verify health. Cloudflare creates the DNS record and TLS certificate when Wrangler attaches the custom domain. [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)

## 1. Prepare the account and inputs

Use the Node version in `.nvmrc`, npm, curl and jq. You need an active Cloudflare zone, the account ID that owns the zone, the zone name, an unused review hostname and a Worker name dedicated to this deployment. Supply `CLOUDFLARE_API_TOKEN` through your CI secret store. Give the deploy token Workers Scripts Edit on that account and Workers Routes Edit on that zone. The preflight below also reads the zone and its DNS records. Scope both reads to the zone. [Cloudflare GitHub Actions setup](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/) · [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)

Create a separate GitHub OAuth App for the relay. Set its homepage to the relay origin and its authorization callback to `https://<relay-host>/auth/callback`. Enable device flow if native clients will use it. Keep the client ID in the manifest and the client secret in your secret store. Set the Worker secret `GITHUB_OAUTH_CLIENT_SECRET`. Web sign-in requests GitHub's `repo` scope.

The relay files reports from anonymous and read-only senders with a dedicated fine-grained token, the Worker secret `FEEDBACK_GITHUB_TOKEN`, restricted to the product repositories. Each fine-grained token targets a single resource owner. For a personally owned repository, its owner can issue a separate token for this Worker. An organization can give a member bot access to the selected repositories and approve its token. Grant Issues read/write. Screenshots go to GitHub's attachment store first; Contents read/write is needed only for the `feedback-assets` branch fallback. Without either, issues are still filed with a note that the screenshot couldn't be stored. Keep a personal CLI token out of the deployment. [GitHub OAuth App setup](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app) · [GitHub fine-grained access tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)

Copy the example manifest to your deployment repository. Set a unique Worker name, the exact review hostname, OAuth client ID and one entry per product. Each key in `vars.PRODUCTS` is the product ID used by the widget. Give it a GitHub `owner/repo` and the exact app origins, including scheme and port where applicable. An optional `vars.ORG_DEFAULTS` is keyed by lowercase GitHub owner, including personal accounts. Set `reviewMode` (`"pins"` or `"markup"`) and `webReview` (`false` keeps pin reviews on GitHub only, with no web viewer) for the standard sheet, `autoCreateIssues` (a boolean) for the workspace, and `assignee` (a GitHub login) to offer Send and assign to senders who can push. Product values override owner values. The sheet defaults to pins with web review on, and the workspace defaults to manual issue creation. Enable the workspace per product with `workspaceIteration`, for example `"release-1"`. The example selects pins explicitly. [Example manifest](example.json)

### Inbox storage

The relay binds a D1 database `DB` (`revision`) and an R2 bucket `CAPTURES` (`revision-captures`) and runs a daily Cron Trigger for the [inbox](../README.md#inbox). They hold data only for products whose `destination` is `"inbox"`, but the bindings are part of every deployment. Give the deploy token **D1 · Edit** and **Workers R2 Storage · Edit** on the account. Create both once, before the first deploy that includes them:

```sh
npx wrangler d1 create revision
npx wrangler r2 bucket create revision-captures
```

Put the database ID `wrangler d1 create` prints in the manifest as `d1DatabaseId`. Without it, Wrangler provisions the database or asks for one on deploy. Apply the schema before sending inbox traffic, and again whenever a release adds a file under `migrations/`:

```sh
npx wrangler d1 migrations apply DB --remote --config "$FEEDBACK_CONFIG"
```

Version 2 reports (migration `0003_reports.sql`) use the same database and bucket for every product, whatever its destination, and a second Cron Trigger runs every 5 minutes to retry deliveries and release expired claims. A product may list ordered `destinations`, for example `[{ "adapter": "github" }, { "adapter": "webhook", "url": "https://hooks.example.com/feedback", "secret": "MENAGERIE_WEBHOOK_SECRET" }, { "adapter": "slack", "secret": "MENAGERIE_SLACK_URL" }]`. Each `secret` names a Worker secret: the webhook's signing key, or the chat adapter's incoming webhook URL. Add those secrets to the secrets file in step 4. `generate-config.mjs` refuses an unknown adapter, a webhook without an https `url` and a `secret`, and a chat URL in the public config.

Shared sign-in (migration `0004_sessions.sql`) uses the same database. Apply it before deploying: web sign-in fails without its tables. The generated config sets `PUBLIC_ORIGIN` to the manifest's hostname.

To be told about new inbox reports, add the optional Worker secret `INBOX_WEBHOOK` to the secrets file in step 4: JSON mapping a lowercase owner to a Discord or Slack incoming webhook URL. Set `destination: "inbox"` on a product, or on `ORG_DEFAULTS.<owner>`, to use the inbox.

## 2. Generate and inspect the config

Use an absolute manifest path for a separate checkout. Keep the generated config and its paths together until deployment completes. Repeat generation after updating the relay code. This picks up the release's Durable Object binding, migration history, D1 and R2 bindings, Cron Trigger and version metadata. The generated config binds only the specified custom domain and uses the manifest's product registrations.

```sh
set -euo pipefail
export FEEDBACK_MANIFEST=/path/to/deployment/feedback.json
export FEEDBACK_CONFIG="$PWD/.feedback/deployment/wrangler.json"
export CLOUDFLARE_ACCOUNT_ID=your_cloudflare_account_id
export ZONE=example.com

npm ci
npm run config:generate -- "$FEEDBACK_MANIFEST" "$FEEDBACK_CONFIG"
WORKER=$(jq -er '.name' "$FEEDBACK_CONFIG")
RELAY_HOST=$(jq -er '.routes[0].pattern' "$FEEDBACK_CONFIG")
jq '{name, routes, workers_dev, preview_urls, durable_objects, migrations, d1_databases, r2_buckets, triggers, products:(.vars.PRODUCTS|keys)}' "$FEEDBACK_CONFIG"
npm run deploy -- --dry-run
```

`npm run dev`, `npm run deploy` and `npm run health` select the explicit `--config` argument first, then `FEEDBACK_CONFIG`. With neither, `dev` uses the checked-in `wrangler.jsonc`, which is Artifact's deployment, and `deploy` and `health` stop. For example, `npm run deploy -- --config "$FEEDBACK_CONFIG" --dry-run` validates the config used for the real deploy. For local emulation, run `npm run dev -- --local --port 8787` and fetch `http://127.0.0.1:8787/v1/health`. To exercise OAuth locally, use a separate app with a local callback and put its matching local secrets in a gitignored `.dev.vars` alongside the selected Wrangler config. The disk server exercises pins and discussion without GitHub credentials. [Local review instructions](../README.md)

## 3. Check domain and Worker ownership

Run in a shell with the variables above and `CLOUDFLARE_API_TOKEN` set. The zone, DNS and Workers Domains queries must all succeed. A fresh hostname must have no exact DNS records or Worker Domain. Re-deploying allows the exact hostname already bound to this same service. A competing DNS record or Worker binding requires a different hostname or a separately coordinated domain transfer. Cloudflare provisions the DNS record and certificate when it attaches the Custom Domain. [Custom Domain routing](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) · [List Workers Domains](https://developers.cloudflare.com/api/resources/workers/subresources/domains/methods/list/)

```sh
cf_get() {
  curl --silent --show-error --fail-with-body \
    -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
    "https://api.cloudflare.com/client/v4/$1"
}
ZONE_ID=$(cf_get "zones?name=$ZONE&account.id=$CLOUDFLARE_ACCOUNT_ID" |
  jq -er 'select(.success) | [.result[] | select(.status == "active")] | select(length == 1) | .[0].id')
case "$RELAY_HOST" in
  "$ZONE"|*."$ZONE") ;;
  *) echo "Relay hostname is outside the selected zone" >&2; exit 1 ;;
esac
domains=$(cf_get "accounts/$CLOUDFLARE_ACCOUNT_ID/workers/domains?hostname=$RELAY_HOST" |
  jq -ec 'select(.success) | .result')
records=$(cf_get "zones/$ZONE_ID/dns_records?name=$RELAY_HOST" |
  jq -ec 'select(.success) | .result')
jq -en --argjson domains "$domains" --argjson records "$records" \
  --arg worker "$WORKER" --arg zone "$ZONE_ID" '
  ($domains | length == 0) and ($records | length == 0) or
  ($domains | length == 1 and .[0].service == $worker and .[0].zone_id == $zone
    and .[0].environment == "production")'
```

Check the Worker name independently. Use `DEPLOY_MODE=install` for first deployment. For an upgrade, match the name and account against the record for this deployment, set `DEPLOY_MODE=upgrade`, and save the current production version ID from the deployment list. The checks stop on an unexpected Worker or API error.

```sh
status=$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' \
  -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/workers/scripts/$WORKER/settings")
case "${DEPLOY_MODE:-install}:$status" in
  install:404) ;;
  upgrade:200) npx wrangler deployments list --config "$FEEDBACK_CONFIG" ;;
  *) echo "Unexpected Worker status ($status) for ${DEPLOY_MODE:-install}" >&2; exit 1 ;;
esac
```

## 4. Deploy and verify

For the first production deployment, have the secret store materialize a mode-0600 JSON or dotenv file outside the repository containing the two Worker secrets, plus `INBOX_WEBHOOK` if you use it. Add `EXTRA_ORIGINS` to the same file if a product has origins that shouldn't appear in the manifest; see [Private origins](../README.md#private-origins). Export its absolute path as `RELAY_SECRETS_FILE`. Disable shell tracing while accessing credentials. Upload code and secrets in one deployment. Cloudflare retains existing secrets on subsequent code-only deployments with `npm run deploy`. [Upload secrets alongside code](https://developers.cloudflare.com/workers/configuration/secrets/#upload-secrets-alongside-code)

```sh
npm run deploy -- --secrets-file "$RELAY_SECRETS_FILE"
npm run health
export RELAY="https://$RELAY_HOST"
export PRODUCT=web
curl -fsS "$RELAY/v1/health" | jq -e '.ok == true and (.version | length > 0)'
curl -fsSG --data-urlencode "product=$PRODUCT" "$RELAY/v1/settings" |
  jq -e '.reviewMode == "pins"'
redirect=$(curl -fsSG -o /dev/null -w '%{redirect_url}' \
  --data-urlencode "product=$PRODUCT" \
  --data-urlencode "return=$RELAY/review?product=$PRODUCT" "$RELAY/v1/auth/start")
node --input-type=module - "$redirect" "$RELAY" "$FEEDBACK_MANIFEST" <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const [location, relay, manifestPath] = process.argv.slice(2);
const target = new URL(location);
assert.equal(target.origin + target.pathname, 'https://github.com/login/oauth/authorize');
assert.equal(target.searchParams.get('redirect_uri'), relay + '/auth/callback');
assert.equal(target.searchParams.get('client_id'), JSON.parse(readFileSync(manifestPath)).vars.GITHUB_OAUTH_CLIENT_ID);
JS
```

Compare the health response's `version` to the **Version ID** in Wrangler's deploy output. Adjust the settings assertion for the registered product if its intended defaults differ. Exercise the actual sign-in and filing path from an allowed app origin before sending general traffic.

1. Load the widget from `https://<relay-host>/v1/feedback.js`, choose the registered product, capture a non-sensitive screen, and place two pins. Save. The receipt links the new issue and its review; check that the issue shows the screenshot. Open the review URL. GitHub should return to this relay's callback and then to that review.
2. Reply on one pin, resolve the other, and reopen the URL. Check the screenshot, unresolved pin, saved reply and resolved status, and that the replies appear on the GitHub issue. Open the same review signed out to confirm that it requires sign-in.
3. If a product uses `markup`, send one drawing from it and check the issue. Record the commit, Worker version, issue URLs and observed results.

## Run from GitHub Actions

The supplied workflow runs checks on pull requests. For production it requires a manual dispatch on `main` by a login in the repository variable `DEPLOY_ADMINS` (a JSON array). In the deploying repository or its `production` environment, set variable `CLOUDFLARE_ACCOUNT_ID` and secret `CLOUDFLARE_API_TOKEN`. Bootstrap the Worker secrets in step 4 before the first code-only workflow run. Select one configuration source.

- Set `FEEDBACK_CONFIG` to a Wrangler config path checked into the deployment checkout.
- Set `FEEDBACK_DEPLOYMENT_JSON` to the entire **public** manifest. CI generates `.feedback/deployment/wrangler.json` and uses it for both deploy and health. If you also set `FEEDBACK_CONFIG`, that path is the generated output.

With both unset, the workflow names `wrangler.jsonc`, Artifact's deployment. A fork sets one of them. To deploy from an application repository, add a workflow there that checks out the pinned relay revision into a subdirectory, restores Node from its `.nvmrc`, runs `npm ci` there, and runs steps 2–4 with the application's manifest. The application owner controls the credentials, settings and cloud account.

## Roll back

Restore the previous widget configuration or remove the pilot widget from the application to stop new submissions. For a Worker upgrade, verify that the previous version is eligible for rollback, then run the following in the deployment checkout. Use the previously recorded **version** ID. Check health and reopen an existing review afterward. GitHub activity and DNS ownership persist across a version rollback. If a Durable Object migration or binding change makes an older version ineligible, deploy a compatible forward fix. For a first install there is no previous version. [Cloudflare rollback behavior and limitations](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)

```sh
npx wrangler rollback "$PREVIOUS_VERSION_ID" --config "$FEEDBACK_CONFIG" --message "Restore previous relay version" --yes
npm run health
```
