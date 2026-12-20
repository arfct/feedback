# Site

The site for Revision, the name the product in this repo is presented under. Static files:
no build step, no dependencies, no third-party scripts, no analytics. Edit the HTML directly.
The one generated block is the wordmark in `index.html`: `python3 scripts/site-hero.py`
rewrites it between the `hero:start` and `hero:end` comments.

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
| `/r/<id>` | `r/index.html`, the author's page for one revision |
| any other page | `404.html` |

`site.css` is the one stylesheet and `site.js` the one script. `fonts/` holds Archivo and
Martian Mono, both under the SIL Open Font License, with the licence texts beside them.
`favicon.svg` and `icon-180.png` are the hatched R. `img/` holds screenshots of the web
sheet taken from `npm run demo` by `test/capture-product.mjs`.

## Brand

The full spec is `docs/brand.md`. The rules the pages follow:

- Name: Revision. Tagline: "Design is never done." Positioning line: "Mark up draft 15. Get draft 16."
- Words in prose and UI text: draft, revision, change, iterator, author, keep, revise again.
  Identifiers are not renamed. `docs.html#words` lists where a word and an identifier differ.
- Palette: ink `#0B0D12`, bed `#F3F5F9`, paper `#FFFFFF`, rule `#D5DAE3`, grey `#5B6474`,
  lime `#C6FF00`. There is no second accent.
- Lime is a fill with ink text on it, or a shape with an ink edge. It is never text and
  never a bare line on paper or bed: lime on white is 1.2:1.
- Type: Archivo (variable weight and width) for everything set in words, Martian Mono for
  code, labels and numbers. Self-hosted, `font-display: swap`. The wordmark font is preloaded.
- One scheme, light. The lime rule is written for light grounds, and the spec has no dark
  palette. A dark scheme would need its own rule and its own contrast measurements.
- Wordmark: "Revision" in Archivo at weight 900, width 122. Pass is a dip to weight 600 that
  crosses the word one letter at a time, every 6 seconds. In the nav it is CSS. In the hero
  `site.js` drives it, a tick on the line under the word shows where it is, and it follows
  the pointer. With reduced motion the word rests and only answers the pointer.
- Nothing from Quantum is loaded. The 4 px spacing steps are the only thing kept.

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
npm run shots                         # every page at 390 and 1440 px
npm run record                        # the home hero, idle and with a pointer: mp4 and gif
```

Screenshots go to `test/artifacts/`, which git ignores. `npm test` in the repo root runs
`test/site.test.ts`, which checks the routing.
