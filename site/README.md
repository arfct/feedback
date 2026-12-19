# Site

The marketing and setup site for Feedback. Static files: no build step, no dependencies,
no third-party scripts, no analytics. Edit the HTML directly.

| Path | File |
| --- | --- |
| `/` | `index.html` |
| `/setup` | `setup.html`, the four-step setup flow |
| `/docs` | `docs.html`, with the envelope table built from the schema in the browser |
| `/agents` | `agents.html` |
| `/download` | `download.html` |
| `/privacy` | `privacy.html` |
| `/support` | `support.html` |
| `/llms.txt` | `llms.txt` |
| `/r/<id>` | `r/index.html`, the reporter status page |
| any other page | `404.html` |

`quantum.css` holds the tokens copied from Artifact's design system, arfct/quantum.
`site.css` is the layout. `site.js` is the one script. `img/` holds screenshots of the
web sheet taken from `npm run demo` by `test/capture-product.mjs`.

## How it is served

`wrangler.jsonc` binds this folder as `ASSETS` with `run_worker_first`. The relay's router
in `src/index.ts` runs first on every request and asks for a file only when no route
matched, the method is GET or HEAD, and the path is not under `/v1`, `/v2`, `/mcp` or
`/auth`. A file here cannot shadow a route. `.assetsignore` keeps `test/` and the readmes
out of the upload.

## Mock mode

Add `?mock=1` to `/setup` or `/r/<id>`. Every relay call is then answered from a file in
`mock/`. Those files were written by hand from the plan. See `mock/README.md`.

Without `?mock=1`, step 1 of setup works against version 1 of the relay. Steps 2 to 4 and
the status page call `/v2/*`, which the `submission-api-v2` and `agent-mcp` branches add.

## Checks

```sh
npm run dev -- --port 8804            # repo root, one terminal
npm run site:check                    # repo root: links, required pages, no outside requests
cd site/test && npm install
npm test                              # the setup flow and the status page in Chrome, with ?mock=1
npm run shots                         # every page at 390 and 1440 px, light and dark
```

Screenshots go to `test/artifacts/`, which git ignores. `npm test` in the repo root runs
`test/site.test.ts`, which checks the routing.
