"""Toolpath in lime: the original Toolpath board (toolpath.py) in Tween's neutrals with lime for orange,
plus Pass, a pulse of lighter weight that travels across the wordmark. Builds from toolpath.build() and edits the result,
so the layout stays in one place."""
import re

import common
import toolpath as tp

INK, BED, PAPER, GREY, RULE, GRID, LIME, OLIVE = "#0B0D12", "#F3F5F9", "#FFFFFF", "#5B6474", "#D5DAE3", "#E3E7EE", "#C6FF00", "#6F8A0A"
POSITION = "Mark up draft 15. Get draft 16."

# Pass: letters rest at REST and dip to DIP for DIP_S seconds each, LETTER_LAG apart, once every CYCLE seconds.
REST, DIP, WDTH = 900, 600, 122
CYCLE, DIP_S, LETTER_LAG, LAYER_LAG, LAYERS = 6, 1, 0.25, 0.02, 14
WORD = "Revision"

SWAP = [  # the plain recolour, orange board to lime board
    ("#141516", INK), ("#ECEDEA", BED), ("#F8F8F6", PAPER), ("#70767B", GREY), ("#C6C9C8", RULE), ("#DFE1DE", GRID),
    ("#FF4D00", LIME), ("#9A4A2A", OLIVE), ("#55595C", "#4A5261"), ("#A9ADAF", "#AEB5C2"), ("#a9aeb2", "#AEB5C2"),
    ("#2b2e30", "#252A35"), ("#3b3e41", "#252A35"),
    ("rgba(20,21,22,.045)", "rgba(11,13,18,.045)"), ("rgba(248,248,246,.9)", "rgba(255,255,255,.92)"),
]

# What the plain swap breaks. Lime cannot be a thin line or text on a light ground, so it gets an ink edge or sits on ink.
FIX_CSS = '''
/* lime on light grounds: always a fill with an ink edge */
.label b { box-shadow: 0 0 0 1px var(--ink); }
.extrude .top { -webkit-text-stroke: 2px var(--ink); }
.btn.h { border-color: var(--ink); box-shadow: inset 0 -6px 0 var(--hot); }
.fid { border-color: var(--ink); } .fid::before, .fid::after { background: var(--ink); }
.fid i { position: absolute; inset: 6px; border-radius: 50%; background: var(--hot); box-shadow: 0 0 0 1px var(--ink); z-index: 1; }
.ring { border: 1.5px solid var(--ink); box-shadow: 0 0 0 4px var(--hot), 0 0 0 5.5px var(--ink); }
.ba .to { background: var(--hot); } .ba .to small { color: var(--ink); }
.path .go { animation-duration: 6s; }
.vocab .hi { box-shadow: inset 0 0 0 1px var(--ink); }
.sw.lime { box-shadow: inset 1px 0 0 var(--ink); }

/* Pass: each letter dips from wght REST to DIP and back, one letter after the next, each layer after the one above.
   A letter is a box the width of its REST form (the hidden s), with the moving copy (u) centred in it, so no letter changes position. */
.tol { --j: 0; --k: 0; font-stretch: normal; font-weight: REST; font-variation-settings: "wght" REST, "wdth" WDTH; }
.tol i { font-style: normal; display: inline-block; position: relative; }
.tol i s { visibility: hidden; text-decoration: none; }
.tol i u { position: absolute; left: 50%; top: 0; transform: translateX(-50%); text-decoration: none;
  animation: pass CYCLEs infinite; animation-delay: calc(var(--j) * LLAGs + var(--k) * KLAGs - CYCLEs); }
@keyframes pass {
  0% { font-variation-settings: "wght" REST, "wdth" WDTH; animation-timing-function: cubic-bezier(.37,0,.63,1); }
  HALF% { font-variation-settings: "wght" DIP, "wdth" WDTH; animation-timing-function: cubic-bezier(.37,0,.63,1); }
  FULL%, 100% { font-variation-settings: "wght" REST, "wdth" WDTH; } }
@media (prefers-reduced-motion: reduce) { .tol i u, .path .go, .sweep, .grow { animation: none; } }
.wm.tol i { margin-right: -.02em; }
.tol .rev { font-variation-settings: normal; }
.extrude .w { text-shadow: none; font-size: 194px; }
.extrude .w i { margin-right: -.035em; letter-spacing: 0; }
.extrude .w { letter-spacing: 0; }
.extrude .ly { position: absolute; left: 0; top: 0; white-space: nowrap; transform: translate(calc(var(--k) * -2px), calc(var(--k) * 2px)); color: var(--ink); -webkit-text-stroke: 2px var(--ink); }
.extrude .ly.g { color: #4A5261; -webkit-text-stroke-color: #4A5261; }
.extrude .face { position: relative; }
.extrude .top { white-space: nowrap; }
.wread { display: none; }
.shot-wave .wread { display: block; position: relative; height: 30px; font: 600 13px/1 var(--mono); font-stretch: 87.5%; margin-top: -8px; }
.shot-wave .wread span { position: absolute; top: 0; text-align: center; }
.shot-wave .build { padding-top: 18px; }
.shot-wave .wread { height: 62px; }
.shot-wave .wread em { position: absolute; left: 30px; top: 36px; font-style: normal; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--steel); }
.shot-wave .extrude b.noz, .shot-wave .path { visibility: hidden; }
.shot-wave .wread b { display: inline-block; background: var(--ink); color: var(--hot); padding: 4px 6px 3px; font-weight: 600; }
.shot-wave .extrude { padding-bottom: 36px; }
.tolp { margin-top: 24px; display: grid; grid-template-columns: 1fr 1.5fr; }
.tolp > div { padding: 22px 24px 24px; }
.tolp > div + div { border-left: 1px solid var(--ink); }
.tolp .wm { font-size: 58px; display: flex; margin: 4px 0 16px; }
.tolp b.n { font-weight: 800; font-stretch: 112%; font-size: 20px; display: block; letter-spacing: -.02em; }
.tolp p { font-size: 15px; line-height: 1.4; color: #252A35; margin-top: 4px; max-width: 30em; }
.tolp dl { margin: 0; display: grid; grid-template-columns: 96px 1fr; gap: 12px 18px; font-size: 15.5px; line-height: 1.4; }
.tolp dt { font: 600 11.5px/1 var(--mono); font-stretch: 87.5%; letter-spacing: .04em; padding-top: 2px; }
.tolp dt b { background: var(--hot); box-shadow: 0 0 0 1px var(--ink); padding: 3px 5px 2px; display: inline-block; }
.tolp dd { margin: 0; }
.tolp p.cap { font-size: 10.5px; margin-top: 18px; line-height: 1.6; max-width: none; color: var(--steel); }
'''

SCRIPT = '''<script>
// Recording aid only. The wave itself is CSS. ?t=seconds paints one exact frame; ?shot=wave prints each letter's weight.
(() => {
  const q = new URLSearchParams(location.search);
  if (q.get("shot")) document.documentElement.classList.add("shot-" + q.get("shot"));
  const face = [...document.querySelectorAll(".extrude .face u")], read = document.querySelector(".wread");
  const readout = () => { if (!read || !q.get("shot")) return; read.innerHTML = face.map((e) => {
    const w = +getComputedStyle(e).fontVariationSettings.match(/"wght" ([\d.]+)/)[1];
    const r = e.parentNode.getBoundingClientRect(), o = read.getBoundingClientRect();
    return `<span style="left:${r.left - o.left}px;width:${r.width}px"><b>${w.toFixed(0)}</b></span>`; }).join("") + `<em>t = ${(+read.dataset.t).toFixed(2)} s · wght per letter</em>`; };
  window.__revLoop = 12;
  window.__rev = (t) => { document.getAnimations().forEach((a) => { a.pause(); a.currentTime = t * 1000; }); if (read) read.dataset.t = t; readout(); };
  if (q.has("t")) addEventListener("load", () => window.__rev(+q.get("t")));
})();
</script>'''


def css():
    out = FIX_CSS
    for k, v in [("REST", REST), ("DIP", DIP), ("WDTH", WDTH), ("CYCLE", CYCLE), ("LLAG", LETTER_LAG), ("KLAG", LAYER_LAG),
                 ("HALF", round(DIP_S / 2 / CYCLE * 100, 3)), ("FULL", round(DIP_S / CYCLE * 100, 3))]:
        out = out.replace(k, str(v))
    return out


def letters(word=WORD):
    return "".join(f'<i style="--j:{j}"><s>{ch}</s><u>{ch}</u></i>' for j, ch in enumerate(word))


def wm(extra=""):
    return f'<span class="wm tol"{extra} aria-label="Revision"><span aria-hidden="true">{letters()}</span> <span class="rev">D15</span></span>'


def thumb(n, ink, mute, accent, bg, *a, **k):
    """Sample screen thumbnail with every lime shape given an ink edge."""
    s = common.thumb(n, ink, mute, accent, bg, *a, **k)

    def edge(m):
        el = m.group(0)
        if f'stroke="{accent}"' in el:  # a lime line: lay a wider ink line under it
            under = el.replace(f'stroke="{accent}"', f'stroke="{ink}"').replace('stroke-width="1.6"', 'stroke-width="3.6"')
            return under + el.replace('stroke-width="1.6"', 'stroke-width="1.8"')
        if f'fill="{accent}"' in el:
            return el.replace("/>", f' stroke="{ink}" stroke-width="1"/>')
        return el
    return re.sub(r"<rect [^>]*/>", edge, s)


def sub(html, old, new, count=1):
    assert html.count(old) == count, (html.count(old), old[:70])
    return html.replace(old, new)


def build():
    saved = {k: getattr(tp, k) for k in ("INK", "BED", "PLATE", "STEEL", "RULE", "HOT", "POSITION", "thumb")}
    tp.INK, tp.BED, tp.PLATE, tp.STEEL, tp.RULE, tp.HOT, tp.POSITION, tp.thumb = INK, BED, PAPER, GREY, RULE, LIME, POSITION, thumb
    try:
        h = tp.build()
    finally:
        for k, v in saved.items():
            setattr(tp, k, v)
    for a, b in SWAP:
        h = h.replace(a, b)
    assert "255,77,0" in h
    h = h.replace("rgba(255,77,0,.2)", LIME).replace("rgba(255,77,0,.55)", INK)
    h = sub(h, "\n</style>", css() + "\n</style>")
    h = sub(h, "</body>", SCRIPT + "\n</body>")
    h = sub(h, "<title>Revision, treatment A: Toolpath</title>", "<title>Revision: Toolpath in lime</title>")

    # wordmarks, per letter
    h = sub(h, '<span class="wm">Revision <span class="rev">D15</span></span>', wm(), 2)
    layers = "".join(f'<span class="ly{" g" if k % 2 == 0 else ""}" style="--k:{k}" aria-hidden="true">{letters()}</span>' for k in range(LAYERS, 0, -1))
    h = sub(h, '<span class="w">Revision<span class="top" aria-hidden="true">Revision</span><i class="noz"></i></span></div>',
            f'<span class="w tol">{layers}<span class="face" aria-hidden="true">{letters()}</span><span class="top" aria-hidden="true">{letters()}</span><b class="noz"></b></span></div><div class="wread" aria-hidden="true"></div>')
    h = h.replace(".extrude .noz", ".extrude b.noz")
    h = h.replace('<i class="fid" style="', '<i class="fid" style="', 4).replace('"></i><i class="fid"', '"><i></i></i><i class="fid"').replace('bottom:14px"></i></div>', 'bottom:14px"><i></i></i></div>')
    assert h.count("<i></i></i>") == 4

    # lime lines on light grounds in the drawings
    h = sub(h, f'<path class="go" d="M0 13h1152" stroke="{LIME}" stroke-width="5"/>',
            f'<path class="go" d="M0 13h1152" stroke="{INK}" stroke-width="9"/><path class="go" d="M1.5 13h1149" stroke="{LIME}" stroke-width="6" style="stroke-dasharray:11 1141"/>')
    h = sub(h, f'<rect class="grow" x="26" y="49" width="148" height="9" fill="{LIME}"/>', f'<rect class="grow" x="26" y="49" width="148" height="9" fill="{LIME}" stroke="{INK}" stroke-width="1"/>')
    h = sub(h, f'<rect x="40" y="26" width="120" height="52" fill="none" stroke="{LIME}" stroke-width="2.5"/><rect x="47" y="33" width="106" height="38" fill="none" stroke="{LIME}" stroke-width="1.2"/>',
            f'<rect x="40" y="26" width="120" height="52" fill="none" stroke="{INK}" stroke-width="7"/><rect x="40" y="26" width="120" height="52" fill="none" stroke="{LIME}" stroke-width="4"/><rect x="50" y="36" width="100" height="32" fill="none" stroke="{INK}" stroke-width="1.2"/>')
    h = sub(h, f'<rect x="20" y="36" width="46" height="32" fill="{LIME}"/>', f'<rect x="20" y="36" width="46" height="32" fill="{LIME}" stroke="{INK}" stroke-width="1"/>')
    h = sub(h, '<div class="sw" style="background:#C6FF00"><b>Hot</b>#C6FF00<br>what is changing now: a revision, the newest draft</div>',
            '<div class="sw lime" style="background:#C6FF00"><b>Lime</b>#C6FF00<br>live: an unanswered revision, the newest draft. A fill with ink on it or round it.</div>')

    # copy: colour names, and the copy pass carried over from toolpath-2
    for a, b in [
        ("<b>Treatment A</b> Revision · Toolpath · revision.fyi", "<b>Chosen</b> Revision · Toolpath in lime · revision.fyi"),
        ("Mark a moment on any live build. An iterator reads it over MCP and lays down the next draft. You look at it and say keep, or revise again.",
         "Revision puts a marking tool on any live build: web, iOS, macOS or Android. A coding agent, the iterator, reads each revision over MCP and lays down the next draft. Whoever made the revision looks at it and says keep, or revise again."),
        ("<div><span>Checked</span>A. LOVELACE</div>", "<div><span>Marked</span>A. LOVELACE</div>"),
        ('<div class="full"><span>Finish</span>', '<div class="full"><span>Pass</span>WGHT %d › %d › %d · EVERY %d S</div>\n        <div class="full"><span>Finish</span>' % (REST, DIP, REST, CYCLE)),
        ("The draft number sits beside it in a box, as a revision block sits on a circuit board.",
         "The draft number sits beside it in a box, as a revision block sits on a circuit board. Every six seconds a pulse crosses the word and each letter thins from Black to SemiBold and back: see Pass, under Motion."),
        ("Wordmark · Archivo Extra Bold, width 125 · live draft block", "Wordmark · Archivo Black, width 122 · live draft block"),
        ("One hot colour. Everything else has cooled.", "One live colour. The rest has set."),
        ("<b>Graphite</b>#0B0D12<br>text, cooled layers, Keep", "<b>Ink</b>#0B0D12<br>text, set layers, Keep"),
        ("<b>Plate</b>#FFFFFF<br>panels", "<b>Paper</b>#FFFFFF<br>panels"),
        ("<b>Steel</b>#5B6474<br>captions", "<b>Grey</b>#5B6474<br>captions"),
        ("Orange is heat. It marks a revision that has not been answered and the layer that was laid down last. When the author says keep, the orange goes to graphite. Orange carries graphite text, never white.",
         "Lime is wet ink. It marks a revision that has not been answered and the layer that was laid down last. When the author says keep, the lime sets to ink. Lime is only ever a fill with ink on it or round it, because a lime line on white paper cannot be seen and lime text cannot be read."),
        ("One family across five widths, and a mono built on a grid.", "Archivo, at any width. Martian Mono for the numbers."),
        ("Trace what you mean. Number it against the draft.", "Trace what you mean. It gets an address."),
        ("Every revision gets an address: draft, then number.", "Every revision gets an address: 14.1 is the first revision on draft 14."),
        ("“The sign is wrong. B7 should be −1/30.”", '"The sign is wrong. B7 should be −1/30."'),
        ("The history of the product is a stack, kept the way a drawing keeps its revision table. Each draft shows what it changed in orange. No draft is stamped final. The stamp was not ordered.",
         "Old drafts are kept, the way a drawing keeps its revision table. Each one shows what it changed in lime. There is no FINAL stamp. Nobody ordered one."),
        ("Eight words, none of them from a tracker.", "Eight words from the tracker, struck out and replaced."),
        ("<b>Cool</b><span>What changed arrives orange and goes to graphite when its author says keep. Unanswered changes stay hot.</span>",
         "<b>Set</b><span>What changed arrives lime and sets to ink when its author says keep. Unanswered changes stay lime.</span>"),
        ("Revision · treatment A, Toolpath · brand exploration for arfct/feedback", "Revision · Toolpath in lime · arfct/feedback"),
    ]:
        h = sub(h, a, b)

    band = DIP_S / LETTER_LAG
    across = (len(WORD) - 1) * LETTER_LAG + DIP_S
    tol = f'''<div class="panel tolp">
    <div>{wm()}<b class="n">Pass</b><p>The head makes a pass over the word. Under it each letter thins from Black to SemiBold, then fills back to Black. Each letter keeps its place while it thins.</p></div>
    <div><dl><dt><b>weight</b></dt><dd>Archivo wght {REST} at rest, {DIP} at the bottom of the dip. Width stays at {WDTH}.</dd>
<dt><b>pulse</b></dt><dd>Each letter takes {DIP_S} s to dip and return, on a sine curve, {LETTER_LAG} s after the letter to its left. About {band - 1:g} letters are visibly thinner at any moment, and the pulse crosses the word in {across:g} s.</dd>
<dt><b>cycle</b></dt><dd>One pass every {CYCLE} s. Between passes the word is still.</dd>
<dt><b>layers</b></dt><dd>Each printed layer dips {LAYER_LAG} s after the layer above it, so the pulse reaches the bottom of the stack {LAYER_LAG * LAYERS:.2f} s after the face.</dd></dl>
    <p class="cap">CSS only: font-variation-settings "wght" animated per letter, delay set from --j (letter) and --k (layer) · each letter sits in a box as wide as its Black form · holds at {REST} under prefers-reduced-motion · the R mark does not take part</p></div>
  </div>
</section>

<footer>'''
    h = sub(h, "</section>\n\n<footer>", tol)
    text = re.sub(r"<style>.*?</style>|<script>.*?</script>|<[^>]+>", " ", h, flags=re.S).lower()
    assert "orange" not in h.lower() and not re.search(r"\bhot\b", text) and "graphite" not in h.lower() and "FF4D00" not in h, "orange copy left"
    return h
