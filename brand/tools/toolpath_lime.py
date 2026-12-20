"""Toolpath in lime: Toolpath's drawings (toolpath.py) in Tween's neutrals with lime for orange, plus Pass,
a pulse of lighter weight that crosses the wordmark or follows the pointer. Takes the stylesheet and drawings from
toolpath.build() and writes a short page round them."""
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
/* the line under the word: a rule with one tick, the head. The script places the tick; without script it crosses on the same clock. */
.path { position: relative; overflow: hidden; }
.path::before { content: ""; position: absolute; left: 0; right: 0; top: 12px; border-top: 1.5px solid var(--rule); }
.path .tick { position: absolute; left: 0; top: 6px; width: 28px; height: 13px; margin-left: -14px; box-sizing: border-box; background: var(--hot); border: 2px solid var(--ink); animation: tick CYCLEs linear infinite; }
@keyframes tick { 0% { left: -13%; } TRAVEL%, 100% { left: 106%; } }
.path.live .tick, .extrude .w.live i u { animation: none; }
.extrude .w { touch-action: pan-y; }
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
@media (prefers-reduced-motion: reduce) { .tol i u, .path .tick, .sweep, .grow { animation: none; } .path .tick { left: -13%; } }
.wm.tol i { margin-right: -.02em; }
.tol .rev { font-variation-settings: normal; }
.extrude .w { text-shadow: none; font-size: 194px; }
.extrude .w i { margin-right: -.035em; letter-spacing: 0; }
.extrude .w { letter-spacing: 0; }
.extrude .ly { position: absolute; left: 0; top: 0; white-space: nowrap; transform: translate(calc(var(--k) * -2px), calc(var(--k) * 2px)); color: var(--ink); -webkit-text-stroke: 2px var(--ink); }
.extrude .ly.g { color: #4A5261; -webkit-text-stroke-color: #4A5261; }
.extrude .face { position: relative; }
.extrude .top { white-space: nowrap; }
/* the cut board */
.hero { padding-top: 8px; }
.hero .label .r { margin-left: auto; }
.lower { display: block; }
.hero .sub2 { max-width: 34em; }
.strata { margin-top: 56px; }
section { padding-top: 80px; }
.note { font-size: 17px; max-width: 38em; margin-top: 20px; display: block; background: none; }
.marks { grid-template-columns: 1fr 300px; margin-top: 16px; }
.tile .cap { text-transform: none; letter-spacing: .02em; font-size: 11.5px; }
.run5 .cap { text-transform: none; }
.swatches { margin-top: 16px; grid-template-columns: repeat(5, 1fr) 1.6fr; }
.sw { height: 170px; }
.type, .stage { margin-top: 16px; }
.spec .big { font-size: 96px; }
.spec .mbig { margin-bottom: 0; }
.spec .cap { text-transform: none; letter-spacing: .02em; font-size: 11.5px; }
.spec.m { display: flex; flex-direction: column; justify-content: space-between; }
.wrap { padding-top: 48px; padding-bottom: 96px; }
.wread { display: none; }
.shot-wave .wread { display: block; position: relative; height: 30px; font: 600 13px/1 var(--mono); font-stretch: 87.5%; margin-top: -8px; }
.shot-wave .wread span { position: absolute; top: 0; text-align: center; }
.shot-wave .build { padding-top: 18px; }
.shot-wave .wread { height: 62px; }
.shot-wave .wread em { position: absolute; left: 30px; top: 36px; font-style: normal; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--steel); }
.shot-wave .extrude b.noz, .shot-wave .path { visibility: hidden; }
.shot-wave .wread b { display: inline-block; background: var(--ink); color: var(--hot); padding: 4px 6px 3px; font-weight: 600; }
.shot-wave .extrude { padding-bottom: 36px; }
'''

SCRIPT = '''<script>
// Pass on the hero wordmark. One number, the head position u in letters (0 is R, 7 is n), sets every letter's weight
// and the tick on the line under the word. Idle: u crosses the word once per cycle. Pointer over the word: u goes to the pointer.
// Recording: ?t=seconds paints one frame, ?cursor=x puts a pointer at client x, ?shot=wave prints each letter's weight.
(() => {
  const q = new URLSearchParams(location.search);
  if (q.get("shot")) document.documentElement.classList.add("shot-" + q.get("shot"));
  const REST = _REST_, DIP = _DIP_, WDTH = _WDTH_, CYCLE = _CYCLE_, LAG = _LLAG_, KLAG = _KLAG_, HALF = _HALF_, SPRING = 9;
  const w = document.querySelector(".extrude .w"), line = document.querySelector(".path"), tick = line.querySelector(".tick");
  const rows = [...w.querySelectorAll(".ly, .face, .top")].map((r) => ({ k: +r.style.getPropertyValue("--k") || 0, u: [...r.querySelectorAll("u")], last: [] }));
  const boxes = [...w.querySelectorAll(".face i")], N = boxes.length, END = N - 1 + HALF;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let cx = [], pitch = 1;
  const measure = () => { const o = line.getBoundingClientRect().left;
    cx = boxes.map((b) => { const r = b.getBoundingClientRect(); return r.left + r.width / 2 - o; }); pitch = (cx[N - 1] - cx[0]) / (N - 1); };
  const xOf = (u) => { if (u <= 0) return cx[0] + u * pitch; if (u >= N - 1) return cx[N - 1] + (u - N + 1) * pitch;
    const i = Math.floor(u); return cx[i] + (u - i) * (cx[i + 1] - cx[i]); };
  const uOf = (x) => { if (x <= cx[0]) return (x - cx[0]) / pitch; if (x >= cx[N - 1]) return N - 1 + (x - cx[N - 1]) / pitch;
    let i = 0; while (x > cx[i + 1]) i++; return i + (x - cx[i]) / (cx[i + 1] - cx[i]); };
  const idle = (tau) => Math.min(-HALF + (((tau % CYCLE) + CYCLE) % CYCLE) / LAG, END);

  // T: clock. tau: idle clock, which runs at `rate` so the head can pick the pass back up from wherever the pointer left it.
  let T = 0, tau = 0, rate = 1, mode = "idle", u = -HALF, v = 0, a = 1, cu = 0, hist = [];
  const reset = (t) => { T = tau = t; rate = 1; mode = "idle"; v = 0; a = still.matches ? 0 : 1; hist = [];
    for (let s = 0.5; s >= 0; s -= 1 / 120) hist.push([t - s, idle(t - s), a]); u = idle(t); };
  const enter = (x) => { cu = Math.max(-0.5, Math.min(N - 0.5, uOf(x - line.getBoundingClientRect().left)));
    if (mode === "cursor") return; mode = "cursor";
    if (still.matches) { if (a < 0.02) { u = cu; v = 0; } return; }
    if (u <= -HALF || u >= END) { u = cu < (N - 1) / 2 ? -HALF : END; v = 0; } else v = rate / LAG; };
  const leave = () => { if (mode !== "cursor") return; mode = "idle"; tau = (u + HALF) * LAG; rate = Math.max(0, Math.min(1, v * LAG)); };
  const step = (dt) => { T += dt;
    if (mode === "cursor") { v += (SPRING * SPRING * (cu - u) - 2 * SPRING * v) * dt; u += v * dt; }
    else if (!still.matches) { rate = rate > 0.999 ? 1 : rate + (1 - rate) * (1 - Math.exp(-dt / 0.2)); tau += dt * rate; u = idle(tau); v = rate / LAG; }
    if (still.matches) a += ((mode === "cursor" ? 1 : 0) - a) * (1 - Math.exp(-dt / 0.12)); else a = 1;
    hist.push([T, u, a]); while (hist.length > 2 && hist[1][0] < T - 0.5) hist.shift(); };
  const at = (t) => { let i = hist.length - 1; while (i > 0 && hist[i - 1][0] >= t) i--; const B = hist[i], A = hist[i - 1] || B;
    const f = B[0] === A[0] ? 1 : Math.max(0, Math.min(1, (t - A[0]) / (B[0] - A[0]))); return [A[1] + (B[1] - A[1]) * f, A[2] + (B[2] - A[2]) * f]; };
  const paint = () => { for (const r of rows) { const [hu, ha] = at(T - r.k * KLAG);
      r.u.forEach((e, j) => { const d = Math.abs(hu - j), dip = d < HALF ? 0.5 * (1 + Math.cos(Math.PI * d / HALF)) : 0;
        const g = (REST - (REST - DIP) * ha * dip).toFixed(1); if (r.last[j] !== g) { r.last[j] = g; e.style.fontVariationSettings = `"wght" ${g}, "wdth" ${WDTH}`; } }); }
    tick.style.transform = `translateX(${xOf(u).toFixed(2)}px)`; tick.style.opacity = a; };
  const advance = (to) => { while (T < to - 1e-9) step(Math.min(1 / 120, to - T)); };

  const near = (e) => { const r = w.getBoundingClientRect(), l = line.getBoundingClientRect();
    return e.clientX > r.left - 70 && e.clientX < r.right + 70 && e.clientY > r.top - 50 && e.clientY < l.bottom + 30; };
  let pressed = false;
  const point = (e) => { if (e.pointerType === "touch" && !pressed) return; near(e) ? enter(e.clientX) : leave(); };
  addEventListener("pointermove", point);
  addEventListener("pointerdown", (e) => { if (e.pointerType === "touch") { pressed = true; point(e); } });
  for (const n of ["pointerup", "pointercancel"]) addEventListener(n, (e) => { if (e.pointerType === "touch") { pressed = false; leave(); } });
  document.documentElement.addEventListener("pointerleave", leave);
  addEventListener("resize", measure);

  const face = rows.find((r) => r.u[0].closest(".face")).u, read = document.querySelector(".wread");
  const readout = () => { if (!read || !q.get("shot")) return; const o = read.getBoundingClientRect();
    read.innerHTML = face.map((e, j) => { const r = boxes[j].getBoundingClientRect();
      return `<span style="left:${r.left - o.left}px;width:${r.width}px"><b>${(+rows[rows.length - 2].last[j]).toFixed(0)}</b></span>`; }).join("") + `<em>t = ${T.toFixed(2)} s · wght per letter</em>`; };
  let manual = false, lastT = null;
  window.__revLoop = 2 * CYCLE;
  window.__rev = (t) => { manual = true; document.getAnimations().forEach((an) => { an.pause(); an.currentTime = t * 1000; });
    if (lastT === null || t < lastT) { measure(); reset(t); if (q.has("cursor")) { reset(0); enter(+q.get("cursor")); advance(t); } } else advance(t);
    lastT = t; paint(); readout(); };
  window.__revHead = () => ({ u, x: xOf(u) + line.getBoundingClientRect().left, mode, weights: rows[rows.length - 2].last.map(Number) });
  const start = () => { w.classList.add("live"); line.classList.add("live"); measure();
    if (q.has("t")) return window.__rev(+q.get("t"));
    reset((document.timeline.currentTime || 0) / 1000); if (q.has("cursor")) enter(+q.get("cursor"));
    let then = performance.now(); const frame = (now) => { if (manual) return; advance(T + Math.min(0.1, (now - then) / 1000)); then = now; paint(); requestAnimationFrame(frame); };
    requestAnimationFrame(frame); };
  document.fonts.ready.then(start);
})();
</script>'''


def script():
    out = SCRIPT
    for k, v in [("REST", REST), ("DIP", DIP), ("WDTH", WDTH), ("CYCLE", CYCLE), ("LLAG", LETTER_LAG), ("KLAG", LAYER_LAG), ("HALF", DIP_S / LETTER_LAG / 2)]:
        out = out.replace(f"_{k}_", f"{v:g}")
    return out


def css():
    out = FIX_CSS
    for k, v in [("REST", REST), ("DIP", DIP), ("WDTH", WDTH), ("CYCLE", CYCLE), ("LLAG", LETTER_LAG), ("KLAG", LAYER_LAG),
                 ("HALF", round(DIP_S / 2 / CYCLE * 100, 3)), ("FULL", round(DIP_S / CYCLE * 100, 3)),
                 ("TRAVEL", round(((len(WORD) - 1) * LETTER_LAG + DIP_S) / CYCLE * 100, 3))]:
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
    h, n = re.subn(r'<svg class="path".*?</svg>', '<div class="path" aria-hidden="true"><i class="tick"></i></div>', h, flags=re.S)
    assert n == 1
    h = sub(h, f'<rect class="grow" x="26" y="49" width="148" height="9" fill="{LIME}"/>', f'<rect class="grow" x="26" y="49" width="148" height="9" fill="{LIME}" stroke="{INK}" stroke-width="1"/>')
    h = sub(h, f'<rect x="40" y="26" width="120" height="52" fill="none" stroke="{LIME}" stroke-width="2.5"/><rect x="47" y="33" width="106" height="38" fill="none" stroke="{LIME}" stroke-width="1.2"/>',
            f'<rect x="40" y="26" width="120" height="52" fill="none" stroke="{INK}" stroke-width="7"/><rect x="40" y="26" width="120" height="52" fill="none" stroke="{LIME}" stroke-width="4"/><rect x="50" y="36" width="100" height="32" fill="none" stroke="{INK}" stroke-width="1.2"/>')
    h = sub(h, f'<rect x="20" y="36" width="46" height="32" fill="{LIME}"/>', f'<rect x="20" y="36" width="46" height="32" fill="{LIME}" stroke="{INK}" stroke-width="1"/>')

    # The cut: take the drawings from the build and write the page round them. Everything else in toolpath.py's body is dropped.
    def grab(pattern):
        m = re.search(pattern, h, flags=re.S)
        assert m, pattern
        return m.group(0)

    head = h[:h.index("<body>")]
    word = grab(r'<div class="extrude".*?<div class="wread" aria-hidden="true"></div>')
    strata = grab(r'<div class="strata">(?:<div[^>]*>\d+</div>)+</div>')
    icon = grab(r'(?<=<div class="panel tile k">)<svg.*?</svg>')
    run = grab(r'<div class="cols run5">.*?</div></div>').replace("infill ", "")
    stage = grab(r'<div class="cols stage">.*?(?=\n</section>)')
    stage = re.sub(r'\n      <div class="log">.*?\n      </div>', "", stage, flags=re.S)
    for a, b in [
        ("<span>Trace</span><span>Mask</span><span>Add a view</span>", ""),
        ("<header><span>D15 · ready</span><span>11 min after 14.1</span></header>", "<header><span>D15 · ready</span></header>"),
        ("“The sign is wrong. B7 should be −1/30.”", '"The sign is wrong. B7 should be −1/30."'),
    ]:
        stage = sub(stage, a, b)
    assert 'class="log"' not in stage

    across = (len(WORD) - 1) * LETTER_LAG + DIP_S
    sw = "".join(f'<div class="sw{c}" style="background:{x}{";color:#fff" if dark else ""}"><b>{n}</b>{x}{"<br>" + use if use else ""}</div>' for n, x, use, dark, c in [
        ("Ink", INK, "text", 1, ""), ("Bed", BED, "page", 0, ""), ("Paper", PAPER, "panels", 0, ""), ("Rule", RULE, "hairlines", 0, ""),
        ("Grey", GREY, "captions", 1, ""), ("Lime", LIME, "", 0, " lime")])
    body = f"""<body>
<div class="wrap">
  <div class="hero">
    <p class="label">Revision · Toolpath in lime<span class="r">Sheet 15 of ∞</span></p>
    <div class="build" style="display:block">
      {word}
    </div>
    <div class="path" aria-hidden="true"><i class="tick"></i></div>
    <div class="lower">
    <h1>Design is never done.</h1>
    <p class="sub">{POSITION}</p>
    <p class="sub2">Mark anything on a live build. A coding agent, the iterator, ships the next draft. You say keep, or revise again.</p>
    </div>
    {strata}
  </div>

<section>
  <p class="label">Mark</p>
  <div class="cols marks">
    <div class="panel tile">{wm()}<span class="cap">Archivo, wght {REST}, wdth {WDTH}. The box holds the current draft number.</span></div>
    <div class="panel tile k">{icon}<span class="cap">App icon</span></div>
  </div>
  {run}
  <p class="note">The outline of the R is fixed. Its infill turns 15° with each draft and repeats after twelve.</p>
  <p class="note">A pulse from wght {REST} to {DIP} crosses the wordmark every {CYCLE} s and takes {across:g} s. On the large wordmark it follows the pointer.</p>
</section>

<section>
  <p class="label">Colour</p>
  <div class="cols swatches">{sw}</div>
  <p class="note">Lime marks an open revision and the newest draft. It turns to ink when its author says keep. Use it as a fill with ink text on it or an ink edge round it. Lime text and lime lines on paper cannot be read.</p>
</section>

<section>
  <p class="label">Type</p>
  <div class="cols type">
    <div class="panel spec">
      <div class="big">Draft 15</div>
      <p class="body">Ada Lovelace made three revisions on draft 14. The iterator changed two of them, and draft 15 reached her eleven minutes later.</p>
      <p class="cap">Archivo. Wordmark at wght {REST}, wdth {WDTH}. Headings at 700, 112. Text at 400, 100.</p>
    </div>
    <div class="panel spec m">
      <div class="mbig">D15 14.1</div>
      <p class="cap">Martian Mono. Draft numbers, revision addresses, code.</p>
    </div>
  </div>
</section>

<section>
  <p class="label">In use</p>
  {stage}
  <p class="note">A build is a draft. A note on a draft is a revision, and 14.1 is the first one on draft 14. The agent is the iterator. The newest draft is the current draft, and no draft is called final.</p>
</section>
</div>
"""
    h = head + body + script() + "\n</body>\n</html>\n"
    text = re.sub(r"<style>.*?</style>|<script>.*?</script>|<[^>]+>", " ", h, flags=re.S).lower()
    assert "orange" not in text and not re.search(r"\bhot\b", text) and "graphite" not in text and "FF4D00" not in h and "—" not in text, "stale copy"
    assert "<table" not in body.replace(stage, "") and "<dl" not in body
    return h
