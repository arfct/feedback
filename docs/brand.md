# Revision: brand

The spec the site in `site/` follows. Copied from `docs/research/2026-12-19-brand.md` on branch `brand-exploration` (sections "Round two: Revision" and "Chosen treatment, revised: Toolpath in lime"), so that this branch stands alone. The moodboards, the generator and the recordings named below live on that branch under `brand/`.

Revision is the name of the presentation. The code keeps its names: the repo is `arfct/feedback`, the packages are FeedbackKit and `com.artifact.feedback`, the element is `<feedback-widget>`, and the API says `reports`. `site/docs.html` has the list of where a word and an identifier differ.

### Decision

The name is Revision, on revision.fyi. Nicholas chose it after reading round one. The tagline is "Design is never done."

Round one was set aside for one reason: each of its four names ends. A proof is passed for press, a fitting ends when the garment fits, a take is printed, and an induction is a finished argument. Nicholas asked for "more inspiring, iterative" and for the product to feel like "a new form of iterative product development". My round-one recommendation, Proof, also cast the person as the one who checks someone else's work. Revision has no last step, and its other reading, re-vision, is to see the thing again.

A later instruction from Nicholas applies to all three treatments below: "I want it to be a little funky like facsimile, not the same degraded look, but creative." Facsimile commits to one joke, a fax machine, in its wordmark, layout, copy and small print. Its surface is degraded fax output. The treatments here take the commitment and none of the surface: no speckle, no streaks, no dither, no noise, no distress. Each treatment states its own answer in a "Funk" line.

### The brand idea

Software is always a draft. Revision treats every build as a numbered draft and every note on it as a revision that shapes the next one. A person marks a moment on a live build. An iterator reads the revision and ships the next draft. The person who made the revision looks at the new draft and says keep, or revise again. No draft is called final, so the brand never shows a finished object. It shows a run of drafts with the newest one still being made, and the mark itself changes with the draft number.

"Design is never done" is used as a creed. Google Design uses the same phrase in public, so it is not claimed as a trademark.

### Vocabulary

- Report: **revision**. A note on a draft. Addressed by draft, then number: 14.1 is the first revision on draft 14.
- Build: **draft**. Numbered from 1. "Draft 15". There is no final one.
- Fix: **change**. What the iterator ships in answer to a revision.
- Coding agent: **iterator**.
- Reporter: **author**. The person who made the revision, and the only one who can answer it.
- Reporter's verdict: **keep** or **revise again**.
- Revision statuses: **made** (no change yet), **changed** (a draft contains a change and is waiting for the author), **kept**, **carried** (not changed yet, or answered "revise again"; it moves to the next draft).
- Draft statuses: **current draft** (the top status) and **superseded**. Nothing is closed or final.

Two words differ from the settled list. "Reporter" becomes "author", because "reporter" comes from bug trackers and "author" names the person as a maker of the product. "Fix" becomes "change", because "fix" presumes something was broken. "Rev A / Rev 14" numbering is kept as a motif in treatment A only; the product says "Draft 14" and "D14".

### Positioning lines

Under the tagline, one of:

1. Mark up draft 15. Get draft 16.
2. Point at what should change on draft 15. See it changed in draft 16.
3. Point at a live build. An agent ships the next draft. You say what stays.

The site uses the first.

### Treatment: Toolpath in lime

Nicholas chose the original Toolpath board with lime in place of orange, then asked for a pulse in the wordmark, for the line under it to run with the pulse, for both to follow the pointer, and for the board to be cut to what is needed to use the brand.

Files:

- Board: `brand/revision-toolpath-lime/index.html`. Generator: `brand/tools/toolpath_lime.py`. Edit the generator and rebuild with `python3 brand/tools/build-revision.py toolpath_lime`.
- Still: `brand/screenshots/revision-toolpath-lime.png`.
- Idle pass: `revision-toolpath-lime-hero.mp4` and `.gif`, two cycles.
- Pointer: `revision-toolpath-lime-cursor.mp4`, `.gif` and `revision-toolpath-lime-cursor-frames.png`.

**Mark.**

- Wordmark: Archivo, `wght` 900, `wdth` 122. The boxed number beside it is the current draft, in Martian Mono.
- App icon: an R. Its outline is fixed. Its infill is parallel lines that turn 15° per draft and repeat after twelve drafts.

**Colour.**

- Ink `#0B0D12`: text.
- Bed `#F3F5F9`: page. Grid line `#E3E7EE`.
- Paper `#FFFFFF`: panels.
- Rule `#D5DAE3`: hairlines.
- Grey `#5B6474`: captions.
- Lime `#C6FF00`: an open revision and the newest draft.

Lime on white has a contrast ratio near 1.2 to 1.

- Lime is a fill with ink text on it or an ink edge round it.
- Lime is never text or a bare line on paper or bed. Lime text is allowed on ink.
- A lime line on a light ground is drawn as a wider ink line with the lime line on top.
- When the author says keep, lime turns to ink.
- There is no second accent.

**Type.**

- Archivo (Omnibus-Type, SIL OFL 1.1), variable `wght` 100 to 900 and `wdth` 62 to 125. Wordmark 900 at 122. Headings 700 at 112. Text 400 at 100.
- Martian Mono (Evil Martians, SIL OFL 1.1): draft numbers, revision addresses, code.
- Both are vendored in `brand/fonts/` with their licence text.

**Pass, the pulse in the wordmark.**

- Each letter goes from `wght` 900 to 600 and back in 1 s, 0.25 s after the letter to its left. The pulse crosses the eight letters in 2.75 s, once every 6 s. Width stays at 122.
- Each of the 14 extrusion layers follows the layer above it by 0.02 s.
- Each letter sits in a box as wide as its 900 form, so no letter moves while it thins.
- The R icon does not take part.

**The line.** The rule under the hero wordmark carries one lime tick with an ink edge. The tick is the head: it sits under the letter at the bottom of the dip. In idle it enters from beyond the left end of the rule, crosses in step with the pulse, leaves past the right end and stays out of sight for the 3.25 s rest. It re-enters from the left, so the loop has no visible return.

**Pointer.** Hero wordmark only. The nav and tile wordmarks keep the CSS pass.

- Within 70 px of the word horizontally, from 50 px above it to 30 px below the rule, the idle pass stops and the head moves to the pointer's x on a critically damped spring (natural frequency 9 per second). It then follows the pointer.
- Letter weight comes from distance to the head: 600 at the head, 750 one letter away, 900 from two letters away, on a cosine.
- When the pointer leaves, the head keeps going right from where it is, speeds up to the idle rate over about 0.2 s and rejoins the idle cycle.
- Touch: the head follows the finger while it is pressed and is released on lift. Vertical scrolling still works.
- `prefers-reduced-motion`: no idle pass, and the tick is hidden. The word holds at 900. Under the pointer the dip and the tick fade in over about 0.12 s at the pointer's position and fade out on leave. Nothing travels.
- Without script the hero falls back to the CSS pass and a CSS tick on the same 6 s clock.

**Recording hooks.** `?t=seconds` paints one exact frame. `?cursor=x` places a pointer at client x. `?shot=wave` prints each letter's weight under it. `window.__rev(t)` steps the page to time t, and `window.__revHead()` returns the head position, mode and face weights.

**Product moment.** The board shows one: three revisions marked on draft 14 of a sample app, and the prompt "Draft 15 is ready. Keep or revise again?" with the value before and after. Each marked element has an ink, lime, ink outline and a tag with its address. 14.1 is the first revision on draft 14.

**Cut from the board.** The nav bar, the title block, the zone numbers, the section headings and their paragraphs, the three-width type sample and the code sample, the font credit lines, the Trace, Mask and Add a view tools, the activity log, the run of drafts, the vocabulary grid, the four motion panels, the Pass spec panel and the footer. The vocabulary is one sentence under the product moment.

**Risks.**

- Lime is a common accent on developer tools. The extruded wordmark and the turning infill have to carry the identity.
- Every lime element needs an ink edge in every client.
- Per-letter weight animation lays out text on every frame. It is used on eight letters and should not be used on body text.
- Without variable font support the wordmark holds at 900.

**Not verified.**

- The mp4 and gif files were not played. They were checked from frames and from a per-frame log of head position and letter weights.
- Chrome only. No Safari, Firefox or phone.
- Touch was not exercised. Reduced motion was run once in headless Chrome with the media feature emulated, from the log only.
- The no-script CSS fallback was not rendered.
- The sample app in the product moment still contains a data table. It is the screen being marked, and revision 14.1 points at one of its cells.

### On the site

- One scheme, light. The lime rules are written for a light ground (ink edge, ink text on lime), the hero is paper with ink layers, and a dark scheme would need its own rules for all of them. None has been designed, so the site sets `color-scheme: light` and does not follow the system setting.
- Fonts are in `site/fonts/` with their licence text. `archivo-wdth.woff2` is preloaded because the wordmark uses it. Both faces use `font-display: swap`.
- Available is an ink chip. In development is a dashed outline. Neither is lime: lime means an open revision or the newest draft, and nothing else.
- The nav wordmark runs the CSS pass. The hero wordmark runs the pass from `site.js` (the block headed "Pass") with the pointer behaviour above. `site/index.html` holds the 16 rows of letters between the `hero:start` and `hero:end` comments; `python3 scripts/site-hero.py` rewrites them.
- Recording hooks on the home page: `?t=seconds` and `?cursor=x`, read only when present. `window.__rev(t)` and `window.__revHead()` are defined for the recorder.
- Favicon: the hatched R at draft 15's angle, `site/favicon.svg`.
- Drafts: the home page keeps its 15 earlier drafts and plays them once at load, draft 1 to draft 16 in 3 s. `site/draft.js` sets draft 1 before first paint. With reduced motion the page opens at draft 16. `?draft=n` holds one. The pointer does not pick drafts; on the hero word it moves the pass only. The styles are the "Drafts" block at the end of `site.css` and the copy is `drafts()` in `site.js`. The earlier drafts are invented for this page and are not the site's history. They break the colour rules above on purpose: draft 10 is lime without its ink edge. The name is Revision in every draft, and the pass runs only in draft 16: arriving there starts it from the left end.
