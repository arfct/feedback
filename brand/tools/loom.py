from common import *

GROUND, PANEL, RULE, CLOTH, MUTE, SAFF, PINK, VIO = "#16122B", "#221C40", "#3B3466", "#F3EDDF", "#ABA4C4", "#FFB81C", "#FF5C8A", "#8B7BFF"

FONT = {
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "V": ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
    "I": ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
}
R5 = ["11110", "10001", "11110", "10010", "10001"]


def mark(n, size=120, bg=GROUND, warp=CLOTH, weft=SAFF, pad=True):
    """Pixel R. Its 14 cells are the draft number in binary, read left to right, top to bottom, lowest bit first.
    A 1 is a weft thread (lies across). A 0 is a warp thread (stands up)."""
    o = [f'<svg viewBox="0 0 120 120" width="{size}" height="{size}" role="img" aria-label="Revision mark at draft {n}">']
    if pad:
        o.append(f'<rect width="120" height="120" fill="{bg}"/>')
    bit = 0
    for r, row in enumerate(R5):
        for c, ch in enumerate(row):
            if ch != "1":
                continue
            x, y = 15 + c * 18, 15 + r * 18
            if (n >> bit) & 1:
                o.append(f'<rect x="{x}" y="{y+3.5}" width="18" height="11" rx="5.5" fill="{weft}"/>')
            else:
                o.append(f'<rect x="{x+3.5}" y="{y}" width="11" height="18" rx="5.5" fill="{warp}"/>')
            bit += 1
    o.append('</svg>')
    return "".join(o)


def cloth():
    word, cell = "REVISION", 22
    cols, rows = 51, 8
    on = set()
    for i, ch in enumerate(word):
        for r, row in enumerate(FONT[ch]):
            for c, b in enumerate(row):
                if b == "1":
                    on.add((2 + i * 6 + c, 1 + r))
    stop = 34
    W, H = cols * cell, rows * cell + 92
    o = [f'<svg class="cloth" viewBox="0 0 {W} {H}" role="img" aria-label="REVISION, woven, with the last row still on the loom">']
    for c in range(cols):
        x = c * cell + 11
        ln = rows * cell + 30 + (c * 37) % 56
        o.append(f'<path d="M{x} 0V{ln}" stroke="{CLOTH}" stroke-width="3" stroke-linecap="round" opacity=".3"/>')
    for r in range(rows):
        for c in range(cols):
            if r == rows - 1 and c >= stop:
                continue
            x, y = c * cell, r * cell
            if (c, r) in on:
                o.append(f'<rect x="{x+.5}" y="{y+4}" width="21" height="14" rx="7" fill="{SAFF}"/>')
            elif (c + r) % 2 == 0:
                o.append(f'<rect x="{x+.5}" y="{y+4}" width="21" height="14" rx="7" fill="#231D45"/>')
    y = (rows - 1) * cell + 11
    x = stop * cell
    o.append(f'<path d="M{x} {y}H{W}" stroke="{PINK}" stroke-width="2.5" stroke-dasharray="1 7" stroke-linecap="round"/>')
    o.append(f'<g class="shuttle"><path d="M{x-4} {y}l22 -9h46l22 9l-22 9h-46z" fill="{VIO}"/><rect x="{x+26}" y="{y-3}" width="30" height="6" rx="3" fill="{GROUND}"/></g>')
    o.append('</svg>')
    return "".join(o)


def punches(n, bits=8):
    return "".join(f'<i class="{"p" if (n >> (bits - 1 - b)) & 1 else ""}"></i>' for b in range(bits))


CSS = '''
@font-face { font-family: "Instrument Serif"; src: url(../fonts/instrument-serif.woff2) format("woff2"); font-weight: 400; font-style: normal; }
@font-face { font-family: "Instrument Serif"; src: url(../fonts/instrument-serif-italic.woff2) format("woff2"); font-weight: 400; font-style: italic; }
@font-face { font-family: "Instrument Sans"; src: url(../fonts/instrument-sans.woff2) format("woff2"); font-weight: 400 700; }
@font-face { font-family: "Doto"; src: url(../fonts/doto.woff2) format("woff2"); font-weight: 100 900; }
:root { --ground: #16122B; --panel: #221C40; --rule: #3B3466; --cloth: #F3EDDF; --mute: #ABA4C4; --saff: #FFB81C; --pink: #FF5C8A; --vio: #8B7BFF;
  --serif: "Instrument Serif", Georgia, serif; --sans: "Instrument Sans", system-ui, sans-serif; --dot: "Doto", ui-monospace, monospace; }
* { box-sizing: border-box; }
html { background: var(--ground); }
body { margin: 0; font-family: var(--sans); color: var(--cloth); font-size: 18px; line-height: 1.5; -webkit-font-smoothing: antialiased; }
h1, h2, h3, p { margin: 0; }
em { font-style: italic; }
.wrap { max-width: 1248px; margin: 0 auto; padding: 0 48px; }
.dot { font-family: var(--dot); font-weight: 900; letter-spacing: .04em; }
.label { font-family: var(--dot); font-weight: 900; font-size: 15px; letter-spacing: .12em; text-transform: uppercase; color: var(--mute); display: flex; gap: 14px; align-items: center; height: 48px; }
.label b { color: var(--ground); background: var(--saff); padding: 1px 8px 2px; }
.label::after { content: ""; flex: 1; border-top: 2px dotted var(--rule); }
.bar { display: flex; justify-content: space-between; align-items: center; height: 96px; }
.wm { display: inline-flex; align-items: center; gap: .3em; font-family: var(--serif); font-size: 40px; line-height: 1; letter-spacing: -.01em; }
.wm svg { width: .9em; height: .9em; }
.bar nav { display: flex; gap: 30px; font-size: 15px; font-weight: 500; align-items: center; }
.bar nav span:last-child { background: var(--saff); color: var(--ground); padding: 9px 16px; border-radius: 99px; font-weight: 600; }

.hero { padding: 8px 0 0; }
.cloth { display: block; width: 100%; height: auto; margin-top: 18px; }
.shuttle { animation: throw 5s cubic-bezier(.6,0,.3,1) infinite; }
@keyframes throw { 0%, 55% { transform: translateX(0); } 75% { transform: translateX(70px); } 100% { transform: translateX(0); } }
.hgrid { display: grid; grid-template-columns: 1.5fr 1fr; gap: 56px; align-items: end; margin-top: 8px; }
.hero h1 { font-family: var(--serif); font-weight: 400; font-size: 112px; letter-spacing: -.025em; line-height: .92; }
.hero h1 em { color: var(--saff); }
.hero .sub { font-size: 24px; line-height: 1.38; margin-top: 22px; max-width: 26em; }
.hero .sub2 { font-size: 17px; margin-top: 10px; color: var(--mute); max-width: 34em; }
.cta { display: flex; gap: 12px; margin-top: 28px; }
.btn { font-size: 16px; font-weight: 600; padding: 13px 24px; border-radius: 99px; border: 1.5px solid currentColor; display: inline-flex; gap: 8px; align-items: center; }
.btn.s { background: var(--saff); color: var(--ground); border-color: var(--saff); }
.quote { border-left: 2px dotted var(--pink); padding: 2px 0 4px 22px; }
.quote p { font-family: var(--serif); font-style: italic; font-size: 27px; line-height: 1.22; }
.quote small { display: block; margin-top: 12px; font-family: var(--dot); font-weight: 900; font-size: 13px; letter-spacing: .1em; color: var(--mute); text-transform: uppercase; }
.selvedge { margin-top: 64px; border-top: 3px solid var(--pink); border-bottom: 3px solid var(--pink); padding: 7px 0 8px; font-family: var(--dot); font-weight: 900; font-size: 17px; letter-spacing: .16em; white-space: nowrap; overflow: hidden; color: var(--cloth); background: var(--panel); }
.selvedge b { color: var(--saff); }

section { padding: 96px 0 0; }
h2 { font-family: var(--serif); font-weight: 400; font-size: 68px; letter-spacing: -.02em; line-height: 1; margin-top: 20px; max-width: 16em; }
h2 em { color: var(--saff); }
.note { font-size: 18px; max-width: 40em; margin-top: 16px; color: #D9D3E8; }
.cols { display: grid; gap: 24px; margin-top: 36px; }
.cap { font-family: var(--dot); font-weight: 900; font-size: 12.5px; letter-spacing: .1em; text-transform: uppercase; color: var(--mute); }
.card0 { background: var(--panel); border-radius: 6px; position: relative; }
.punch { background: var(--cloth); color: var(--ground); position: relative; clip-path: polygon(0 0, calc(100% - 26px) 0, 100% 26px, 100% 100%, 0 100%); }

.marks { grid-template-columns: 300px 1fr; }
.tile { min-height: 300px; display: grid; place-items: center; }
.tile .cap { position: absolute; left: 18px; bottom: 14px; }
.tile.c .cap { color: #6A6480; }
.tile .wm { font-size: 124px; }
.read { display: grid; grid-template-columns: repeat(6, 1fr); gap: 24px; margin-top: 24px; }
.read .card0 { padding: 20px 0 16px; text-align: center; }
.read svg { display: block; margin: 0 auto 10px; }
.read b { font-family: var(--dot); font-weight: 900; font-size: 26px; display: block; line-height: 1.1; }
.read .nxt { background: none; border: 2px dotted var(--rule); } .read .nxt svg { opacity: .45; }

.swatches { grid-template-columns: repeat(8, 1fr); gap: 0; border-radius: 6px; overflow: hidden; border: 1px solid var(--rule); }
.sw { height: 240px; padding: 14px; display: flex; flex-direction: column; justify-content: flex-end; font-size: 13px; line-height: 1.4; color: var(--ground); }
.sw b { font-family: var(--serif); font-weight: 400; font-size: 27px; display: block; line-height: 1.1; }
.sw i { font-family: var(--dot); font-style: normal; font-weight: 900; letter-spacing: .06em; font-size: 14px; }

.type { grid-template-columns: 1.3fr 1fr; }
.spec { padding: 30px 36px 28px; min-width: 0; }
.spec .big { font-family: var(--serif); font-size: 168px; letter-spacing: -.03em; line-height: .9; white-space: nowrap; }
.spec .big em { color: var(--saff); }
.spec .two { font-family: var(--serif); font-size: 42px; line-height: 1.1; margin-top: 14px; }
.spec p.body { margin-top: 18px; max-width: 31em; font-size: 19px; color: #D9D3E8; }
.spec .cap { margin-top: 20px; line-height: 1.6; }
.spec .dbig { font-family: var(--dot); font-weight: 900; font-size: 80px; line-height: 1; color: var(--saff); white-space: nowrap; }
.spec pre { font-family: var(--dot); font-weight: 900; font-size: 18px; line-height: 1.55; margin: 14px 0 0; letter-spacing: .04em; }
.spec pre b { color: var(--pink); }
.stack { display: grid; gap: 24px; }
.sans-s { font-size: 30px; font-weight: 600; letter-spacing: -.01em; line-height: 1.2; }

.stage { grid-template-columns: 1.65fr 1fr; align-items: start; }
.surface { border-radius: 10px; }
APPCSS
.ov { position: absolute; inset: 38px 0 0; background: rgba(22,18,43,.06); pointer-events: none; }
.th-h, .th-v { position: absolute; background: var(--pink); z-index: 1; }
.th-h { left: -1200px; right: -1200px; height: 2px; }
.th-v { top: -900px; bottom: -900px; width: 2px; }
.knot { position: absolute; width: 10px; height: 10px; border-radius: 50%; background: var(--pink); z-index: 2; box-shadow: 0 0 0 2px #fff; }
.weave { position: absolute; inset: -6px -9px; background: rgba(255,92,138,.14); }
.tag { position: absolute; right: -66px; top: -34px; font: 900 15px/1 var(--dot); letter-spacing: .06em; background: var(--pink); color: var(--ground); padding: 5px 8px 6px; white-space: nowrap; z-index: 3; }
.bub { position: absolute; left: -40px; top: 44px; background: var(--cloth); color: var(--ground); padding: 12px 15px 14px; width: 268px; font: 400 14.5px/1.35 var(--sans); text-align: left; z-index: 4; outline: 1.5px dashed var(--ground); outline-offset: -6px; box-shadow: 0 8px 22px rgba(22,18,43,.28); }
.bub small { display: block; font: 900 12px/1.3 var(--dot); letter-spacing: .08em; margin-bottom: 4px; text-transform: uppercase; color: #B0264F; }
.tools { position: absolute; left: 50%; bottom: 20px; transform: translateX(-50%); background: var(--ground); color: var(--cloth); border-radius: 99px; padding: 5px; display: flex; gap: 2px; font: 600 14px/1.4 var(--sans); white-space: nowrap; box-shadow: 0 10px 24px rgba(22,18,43,.3); z-index: 5; }
.tools span { padding: 8px 14px; border-radius: 99px; }
.tools .on { background: var(--cloth); color: var(--ground); }
.tools .send { background: var(--pink); color: var(--ground); }

.lab { background: var(--cloth); color: var(--ground); padding: 10px; }
.lab .st { border: 1.5px dashed var(--ground); padding: 18px 18px 18px; }
.lab header { display: flex; justify-content: space-between; font: 900 13px/1 var(--dot); letter-spacing: .1em; text-transform: uppercase; }
.lab h3 { font-family: var(--serif); font-weight: 400; font-size: 46px; letter-spacing: -.02em; line-height: .98; margin-top: 16px; }
.lab h3 em { color: #B0264F; }
.lab p { margin-top: 12px; font-size: 16px; }
.ba { margin-top: 14px; display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font: 900 22px/1.1 var(--dot); }
.ba div { padding: 9px 12px 10px; background: #E6DECB; }
.ba small { display: block; font-size: 11.5px; letter-spacing: .1em; margin-bottom: 4px; color: #5B5670; }
.ba .to { background: var(--saff); }
.acts { display: flex; gap: 10px; margin-top: 16px; }
.acts .btn { flex: 1; justify-content: center; }
.acts .k { background: var(--ground); color: var(--cloth); border-color: var(--ground); }
.lab .care { margin-top: 14px; font: 900 11.5px/1.5 var(--dot); letter-spacing: .1em; text-transform: uppercase; color: #5B5670; }
.log { margin-top: 20px; font-size: 15.5px; color: #D9D3E8; }
.log div { display: grid; grid-template-columns: 58px 1fr; gap: 12px; padding: 10px 0; border-top: 2px dotted var(--rule); }
.log b { font: 900 16px/1.4 var(--dot); color: var(--saff); }

.chain { grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 20px; }
.jc { padding: 14px 16px 16px; display: flex; flex-direction: column; }
.jc header { display: flex; justify-content: space-between; align-items: center; }
.jc header b { font: 900 30px/1 var(--dot); }
.holes { display: flex; gap: 4px; margin: 12px 0 12px; align-items: center; }
.holes i { width: 12px; height: 12px; flex: none; border-radius: 50%; border: 1.5px solid #B9B09C; }
.holes i.p { background: var(--ground); border-color: var(--ground); }
.holes span { font: 900 10.5px/1 var(--dot); letter-spacing: .02em; color: #6A6480; margin-left: 6px; }
.jc svg.th { display: block; width: 100%; height: auto; border-radius: 3px; }
.jc p { font-family: var(--serif); font-size: 24px; line-height: 1.08; margin-top: 12px; min-height: 3.3em; }
.jc .cap { color: #5B5670; border-top: 1.5px dashed #B9B09C; padding-top: 9px; margin-top: 10px; display: flex; justify-content: space-between; gap: 6px; font-size: 11.5px; }
.jc .cap b { color: var(--ground); white-space: nowrap; } .jc .cap span { text-align: right; }
.lace { position: relative; }
.lace::before { content: ""; position: absolute; left: 0; right: 0; top: 50%; border-top: 3px dotted var(--pink); }
.jc.cur { background: var(--saff); } .jc.cur .holes i { border-color: var(--ground); } .jc.cur .holes span, .jc.cur .cap { color: var(--ground); } .jc.cur .cap { border-color: var(--ground); }

.vocab { margin-top: 36px; display: grid; grid-template-columns: repeat(4, 1fr); gap: 2px; background: var(--rule); border-radius: 6px; overflow: hidden; border: 2px solid var(--rule); }
.vocab div { padding: 20px 22px 24px; background: var(--panel); }
.vocab s { font: 900 13px/1 var(--dot); letter-spacing: .1em; text-transform: uppercase; color: var(--mute); text-decoration-color: var(--pink); text-decoration-thickness: 2px; }
.vocab b { display: block; font-family: var(--serif); font-weight: 400; font-size: 46px; letter-spacing: -.02em; line-height: 1; margin-top: 8px; }
.vocab span { display: block; font-size: 15px; line-height: 1.38; margin-top: 8px; color: #D9D3E8; }
.vocab .hi { background: var(--saff); color: var(--ground); } .vocab .hi s, .vocab .hi span { color: var(--ground); }

.motion { grid-template-columns: repeat(4, 1fr); }
.mo { padding: 18px 20px 22px; }
.mo svg { width: 100%; height: 104px; display: block; margin-bottom: 10px; }
.mo b { font-family: var(--serif); font-weight: 400; font-size: 32px; display: block; line-height: 1; }
.mo span { font-size: 15px; line-height: 1.38; color: #D9D3E8; display: block; margin-top: 8px; }
.pick { animation: pick 4s cubic-bezier(.6,0,.3,1) infinite; transform-origin: 20px 0; }
@keyframes pick { 0%, 10% { transform: scaleX(0); } 55%, 100% { transform: scaleX(1); } }
.beat { animation: beat 4s ease-in-out infinite; }
@keyframes beat { 0%, 60% { transform: translateY(-12px); } 70%, 100% { transform: translateY(0); } }
footer { margin-top: 64px; padding: 20px 0 40px; font-size: 12.5px; color: var(--mute); display: flex; justify-content: space-between; gap: 24px; }
'''


def build():
    css = CSS.replace("APPCSS", APP_CSS.replace("padding: 30px 36px 150px", "padding: 44px 36px 150px"))
    m = lambda n, s, **k: mark(n, s, **k)
    read = "".join(
        f'<div class="card0{" nxt" if n == 16 else ""}">{m(n, 112, bg="none", pad=False)}<b>{n}</b><span class="cap">{n:05b}</span></div>' for n in range(11, 17))

    t1 = ('<i class="weave"></i><i class="th-h" style="top:-6px"></i><i class="th-h" style="bottom:-6px"></i><i class="th-v" style="left:-9px"></i><i class="th-v" style="right:-9px"></i>'
          '<i class="knot" style="left:-13px; top:-10px"></i><i class="knot" style="right:-13px; top:-10px"></i><i class="knot" style="left:-13px; bottom:-10px"></i><i class="knot" style="right:-13px; bottom:-10px"></i>'
          '<b class="tag">14.1</b><span class="bub"><small>14.1 · A. Lovelace · td.result</small>The sign is wrong. B7 should be −1/30.</span>')
    t2 = '<i class="weave" style="inset:0"></i><i class="knot" style="right:-5px; top:-5px"></i><b class="tag" style="right:-62px; top:-22px">14.2</b>'
    t3 = '<i class="weave" style="inset:-3px -8px"></i><i class="knot" style="right:-13px; top:-8px"></i><b class="tag" style="right:auto; left:-8px; top:-30px">14.3</b>'

    chain = ""
    for n, what, revs, state in DRAFTS:
        cur = n == 15
        chain += f'''<div class="punch jc{" cur" if cur else ""}"><header><b>{n}</b></header>
<div class="holes">{punches(n)}<span>{n:08b}</span></div>
<svg class="th" viewBox="0 0 200 130">{thumb(n, GROUND, "#B9B09C", "#E0356B" if not cur else GROUND, "#FFFDF7")}</svg>
<p>{what}</p><div class="cap"><b>{revs}</b><span>{state}</span></div></div>'''

    vocab = "".join(f'<div{" class=hi" if b == "Keep" else ""}><s>{a}</s><b>{b}</b><span>{c}</span></div>' for a, b, c in VOCAB)
    selv = " · ".join(["REVISION", "<b>DRAFT 15</b>", "DESIGN IS NEVER DONE", "REVISION.FYI", "LOOSE ENDS CARRIED FORWARD"] * 4)

    body = f'''<div class="wrap">
  <div class="bar">
    <span class="wm">{m(15, 40, bg="none", pad=False)}<span><em>Re</em>vision</span></span>
    <nav><span>The loom</span><span>For iterators</span><span>Docs</span><span>Mark a draft</span></nav>
  </div>

  <div class="hero">
    <p class="label"><b>Treatment B</b> Revision · Loom · revision.fyi</p>
    {cloth()}
    <div class="hgrid">
      <div>
        <h1>Design is <em>never</em> done.</h1>
        <p class="sub">{POSITION}</p>
        <p class="sub2">Mark a moment on any live build. An iterator reads it over MCP and weaves the next draft. You look at it and say keep, or revise again.</p>
        <div class="cta"><span class="btn s">Mark a draft</span><span class="btn">Connect an iterator</span></div>
      </div>
      <div class="quote"><p>“The Analytical Engine weaves algebraical patterns just as the Jacquard loom weaves flowers and leaves.”</p><small>A. A. L., Note A, 1843</small></div>
    </div>
    <div class="selvedge">{selv}</div>
  </div>

<section>
  <p class="label"><b>01</b> The mark</p>
  <h2>An R that <em>counts.</em></h2>
  <p class="note">The mark is an R on a five by five grid. Its fourteen cells are the draft number in binary, read like a page, lowest bit first. A 1 is a thread lying across. A 0 is a thread standing up. Draft 15 is four across and ten up. Fourteen cells last until draft 16,383. The wordmark is cloth with the last row still on the loom, and it ships that way.</p>
  <div class="cols marks">
    <div class="card0 tile" style="background:var(--saff)">{mark(15, 210, bg="none", pad=False, warp=GROUND, weft="#FFFFFF")}<span class="cap" style="color:var(--ground)">App icon, draft 15</span></div>
    <div class="card0 tile c" style="background:var(--cloth); color:var(--ground)"><span class="wm">{mark(15, 110, pad=False, warp=GROUND, weft="#E0356B")}<span><em>Re</em>vision</span></span><span class="cap">Wordmark · Instrument Serif · the Re in italic, to be read twice</span></div>
  </div>
  <div class="read">{read}</div>
</section>

<section>
  <p class="label"><b>02</b> Palette</p>
  <h2>Dyed thread on a <em>dark loom.</em></h2>
  <div class="cols swatches">
    <div class="sw" style="background:#16122B;color:#F3EDDF"><b>Logwood</b><i>#16122B</i>ground</div>
    <div class="sw" style="background:#221C40;color:#F3EDDF"><b>Shed</b><i>#221C40</i>panels</div>
    <div class="sw" style="background:#3B3466;color:#F3EDDF"><b>Heddle</b><i>#3B3466</i>rules, ground weave</div>
    <div class="sw" style="background:#ABA4C4"><b>Undyed</b><i>#ABA4C4</i>captions</div>
    <div class="sw" style="background:#F3EDDF"><b>Cloth</b><i>#F3EDDF</i>text, cards, warp</div>
    <div class="sw" style="background:#FFB81C"><b>Saffron</b><i>#FFB81C</i>the current draft</div>
    <div class="sw" style="background:#FF5C8A"><b>Madder</b><i>#FF5C8A</i>a person's revision</div>
    <div class="sw" style="background:#8B7BFF"><b>Shuttle</b><i>#8B7BFF</i>the iterator at work</div>
  </div>
  <p class="note">Each colour is one thread. Madder is tied in by a person. The shuttle is the iterator. Saffron is whatever was woven last. When the author says keep, the madder is woven in and turns to cloth. On cloth, madder text darkens to #B0264F.</p>
</section>

<section>
  <p class="label"><b>03</b> Type</p>
  <h2>A serif for the creed, <em>dots for the count.</em></h2>
  <div class="cols type">
    <div class="card0 spec">
      <div class="big">Draft <em>15</em></div>
      <div class="two">Keep, or <em>revise again?</em></div>
      <p class="body">Ada Lovelace made three revisions on draft 14. The iterator changed two of them, and draft 15 reached her eleven minutes later.</p>
      <p class="cap">Instrument Serif · Instrument · SIL OFL 1.1 · regular and italic · wordmark, headings</p>
    </div>
    <div class="stack">
      <div class="card0 spec"><div class="dbig">D15 14.1</div><pre>DRAFT     14 → <b>15</b>
CARD      00001111
REVISION  14.1 TD.RESULT "B7"
ANSWER    KEEP / REVISE AGAIN</pre><p class="cap">Doto · Óliver Lalan · SIL OFL 1.1 · variable weight · numbers, labels, anything a card would carry</p></div>
      <div class="card0 spec"><div class="sans-s">Instrument Sans carries the reading text.</div><p class="cap">Instrument Sans · Instrument · SIL OFL 1.1 · variable weight 400 to 700</p></div>
    </div>
  </div>
</section>

<section>
  <p class="label"><b>04</b> The capture overlay</p>
  <h2>Run a thread through <em>the thing you mean.</em></h2>
  <p class="note">Marking an element runs four madder threads across the whole screen, two each way, and they cross on it. The crossing is tied with knots and tagged with its address: draft, then number.</p>
  <div class="cols stage">
    <div class="surface">
      {app_mock(t1, t2, t3)}
      <div class="ov"></div>
      <div class="tools"><span class="on">Mark</span><span>Thread</span><span>Cover</span><span>Add a view</span><span class="send">Send 3 revisions</span></div>
    </div>
    <div>
      <div class="lab"><div class="st">
        <header><span>Draft 15</span><span>11 min after 14.1</span></header>
        <h3>Draft 15 is ready. Keep or <em>revise again?</em></h3>
        <p>You made revision 14.1 on draft 14: “The sign is wrong. B7 should be −1/30.”</p>
        <div class="ba"><div><small>DRAFT 14</small>1/30</div><div class="to"><small>DRAFT 15</small>−1/30</div></div>
        <div class="acts"><span class="btn k">Keep</span><span class="btn">Revise again</span></div>
        <p class="care">Machine woven. Checked by its author. Do not iron flat.</p>
      </div></div>
      <div class="log">
        <div><b>14</b><span>Ada Lovelace made 3 revisions.</span></div>
        <div><b>14.1</b><span>The iterator proposed a change in bernoulli.ts. Charles Babbage approved it.</span></div>
        <div><b>15</b><span>Draft 15 went live with 14.1 and 14.2. 14.3 is a loose end and carries to draft 16.</span></div>
      </div>
    </div>
  </div>
</section>

<section>
  <p class="label"><b>05</b> A run of drafts</p>
  <h2>Five cards, <em>laced in order.</em></h2>
  <p class="note">A Jacquard loom reads a chain of punched cards, one per row of cloth. Each draft is a card. The holes are its number. What it changed is marked on the face. The chain has no last card.</p>
  <div class="lace"><div class="cols chain">{chain}</div></div>
</section>

<section>
  <p class="label"><b>06</b> Vocabulary</p>
  <h2>A weaver's plan is called a draft. <em>So is every build.</em></h2>
  <div class="vocab">{vocab}</div>
</section>

<section>
  <p class="label"><b>07</b> Motion</p>
  <h2>A new draft is <em>thrown across.</em></h2>
  <div class="cols motion">
    <div class="card0 mo"><svg viewBox="0 0 200 104"><g stroke="#F3EDDF" stroke-width="2.5" opacity=".45"><path d="M30 8v88M50 8v88M70 8v88M90 8v88M110 8v88M130 8v88M150 8v88M170 8v88"/></g><rect x="20" y="64" width="160" height="8" rx="4" fill="#3B3466"/><rect x="20" y="78" width="160" height="8" rx="4" fill="#3B3466"/><rect class="pick" x="20" y="46" width="160" height="8" rx="4" fill="#FFB81C"/></svg><b>Throw</b><span>Draft n+1 crosses draft n as one thread, left to right, in 500 ms. Only the regions that changed are rewoven.</span></div>
    <div class="card0 mo"><svg viewBox="0 0 200 104"><g stroke="#F3EDDF" stroke-width="2.5" opacity=".45"><path d="M30 8v88M50 8v88M70 8v88M90 8v88M110 8v88M130 8v88M150 8v88M170 8v88"/></g><rect x="20" y="66" width="160" height="8" rx="4" fill="#3B3466"/><rect x="20" y="78" width="160" height="8" rx="4" fill="#3B3466"/><rect class="beat" x="20" y="54" width="160" height="8" rx="4" fill="#FFB81C"/></svg><b>Beat</b><span>The new row is pushed down against the cloth in 120 ms. The page settles by one row height.</span></div>
    <div class="card0 mo"><svg viewBox="0 0 200 104"><rect x="40" y="22" width="120" height="60" fill="#F3EDDF"/><g fill="#16122B"><circle cx="62" cy="52" r="7"/><circle cx="86" cy="52" r="7"/><circle cx="110" cy="52" r="7"/></g><circle cx="134" cy="52" r="7" fill="#FF5C8A"/></svg><b>Punch</b><span>Sending a revision punches one hole in the next card. The hole is madder until the draft is woven.</span></div>
    <div class="card0 mo"><svg viewBox="0 0 200 104"><rect x="20" y="62" width="160" height="8" rx="4" fill="#3B3466"/><rect x="20" y="76" width="160" height="8" rx="4" fill="#3B3466"/><path d="M20 48h70c20 0 20 -30 44 -30s20 40 46 22" fill="none" stroke="#FF5C8A" stroke-width="3" stroke-linecap="round"/></svg><b>Loose end</b><span>A revision answered with revise again stays above the cloth as a loose thread until a later draft takes it in.</span></div>
  </div>
</section>

<div class="selvedge" style="margin-top:96px">{selv}</div>
<footer><span>Revision · treatment B, Loom · brand exploration for arfct/feedback · 2026-12-19</span><span>Instrument Serif, Instrument Sans and Doto are vendored under the SIL Open Font License 1.1</span></footer>
</div>'''
    return page("Revision, treatment B: Loom", css, body)
