# Demos

Minimal apps that send a report to a product whose [destination](../README.md#inbox) is the relay's inbox. Each one has one **Send feedback** button and uses product `demo`.

| Demo | Path | Run |
| --- | --- | --- |
| Web | [`web/index.html`](web/index.html) | `npm run demo:inbox` from the repo root, then open `http://127.0.0.1:5173/`. |
| iOS and macOS | [`apple/MinimalDemo`](../apple/MinimalDemo) | See its README. |
| Android | [`android/minimal-demo`](../android/minimal-demo) | See its README. |

## Web

The page loads the widget from the relay named by `?relay=`, which defaults to `http://127.0.0.1:8787`, for example `http://127.0.0.1:5173/?relay=http://localhost:8787`. The relay must list the page's origin for product `demo`.

`npm run demo:inbox` runs everything on loopback: the Worker with local D1 and R2 (the migration applied with `--local`), this page, and a stand-in for GitHub's API that accepts only the token `demo-maintainer`. After sending a report, open `http://127.0.0.1:8787/inbox?product=demo#feedback_token=demo-maintainer` to see it and accept it. Accepting files an issue in the stand-in, not on GitHub. Stop it with Ctrl-C. Local data is kept in `.wrangler/demo-inbox/state`; delete that directory to start over.

To run the sweep once: `curl "http://127.0.0.1:8787/__scheduled?cron=17+4+*+*+*"`.
