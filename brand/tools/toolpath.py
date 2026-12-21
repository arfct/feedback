from common import *

INK, BED, PLATE, STEEL, RULE, HOT = "#141516", "#ECEDEA", "#F8F8F6", "#70767B", "#C6C9C8", "#FF4D00"


def angle(n):
    return (n * 15) % 180


def mark(n, size=120, uid="", dark=True):
    """Hatched R. Perimeter first, then infill turned 15 degrees per draft, as a slicer does per layer."""
    a = angle(n)
    bg, fg = (INK, HOT) if dark else (PLATE, INK)
    pid = f"h{n}{uid}"
    return f'''<svg viewBox="0 0 120 120" width="{size}" height="{size}" role="img" aria-label="Revision mark at draft {n}">
<defs><pattern id="{pid}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate({a} 60 60)"><rect width="6" height="2.6" fill="{fg}"/></pattern></defs>
<rect width="120" height="120" rx="24" fill="{bg}"/>
<text x="60" y="95" text-anchor="middle" font-family="Archivo" font-weight="900" font-size="98" style="font-stretch:125%" fill="url(#{pid})" stroke="{fg}" stroke-width="2.4" stroke-linejoin="round">R</text>
</svg>'''


CSS = '''
@font-face { font-family: "Archivo"; src: url(../fonts/archivo-wdth.woff2) format("woff2"); font-weight: 100 900; font-stretch: 62% 125%; }
@font-face { font-family: "Martian Mono"; src: url(../fonts/martian-mono.woff2) format("woff2"); font-weight: 100 800; font-stretch: 75% 112.5%; }
:root { --ink: #141516; --bed: #ECEDEA; --plate: #F8F8F6; --steel: #70767B; --rule: #C6C9C8; --hot: #FF4D00;
  --sans: "Archivo", system-ui, sans-serif; --mono: "Martian Mono", ui-monospace, Menlo, monospace; }
* { box-sizing: border-box; }
html { background: var(--bed); }
body { margin: 0; font-family: var(--sans); color: var(--ink); font-size: 18px; line-height: 1.5; -webkit-font-smoothing: antialiased;
  background-image: linear-gradient(#DFE1DE 1px, transparent 1px), linear-gradient(90deg, #DFE1DE 1px, transparent 1px); background-size: 24px 24px; background-position: -1px -1px; }
h1, h2, h3, p { margin: 0; }
.wrap { max-width: 1248px; margin: 0 auto; padding: 0 48px; }
.mono, .label { font-family: var(--mono); font-stretch: 87.5%; }
.label { font-size: 11.5px; letter-spacing: .1em; text-transform: uppercase; color: var(--steel); display: flex; gap: 14px; align-items: center; height: 48px; }
.label b { color: var(--ink); font-weight: 600; background: var(--hot); padding: 3px 7px 2px; }
.label::after { content: ""; flex: 1; border-top: 1px solid var(--ink); }
.bar { display: flex; justify-content: space-between; align-items: center; height: 96px; }
.wm { display: inline-flex; align-items: center; gap: .32em; font-weight: 800; font-stretch: 125%; font-size: 30px; letter-spacing: -.02em; line-height: 1; }
.wm .rev { font-family: var(--mono); font-stretch: 87.5%; font-weight: 600; font-size: .42em; letter-spacing: .04em; border: .12em solid currentColor; padding: .32em .5em .26em; }
.bar nav { display: flex; gap: 30px; font-size: 15px; font-weight: 500; align-items: center; }
.bar nav span:last-child { background: var(--ink); color: var(--plate); padding: 9px 16px; }

.hero { background: var(--plate); border: 1px solid var(--ink); padding: 0 56px; position: relative; overflow: hidden; }
.hero .label { background: none; }
.hero .label::after { display: none; }
.build { margin-top: 44px !important; display: grid; grid-template-columns: 1fr 250px; gap: 24px; align-items: end; margin-top: 30px; }
.extrude { padding: 0 0 36px 30px; white-space: nowrap; }
.extrude .w { position: relative; display: inline-block; font-weight: 900; font-stretch: 118%; font-size: 196px; line-height: 1; letter-spacing: -.035em; color: var(--plate); -webkit-text-stroke: 2px var(--ink); text-shadow: SHADOWS; }
.extrude .top { position: absolute; left: 0; top: 0; color: var(--hot); -webkit-text-stroke: 2px var(--hot); text-shadow: none; clip-path: inset(-10px 37% -10px -10px); }
.extrude .noz { position: absolute; left: 63%; top: -34px; bottom: 12px; width: 2px; background: var(--ink); }
.extrude .noz::before { content: ""; position: absolute; left: -9px; top: 0; border: 10px solid transparent; border-top: 16px solid var(--ink); border-bottom: 0; }
.extrude .noz::after { content: "DRAFT 16 · 63% LAID"; position: absolute; left: 14px; top: -4px; font: 600 10.5px/1 var(--mono); font-stretch: 87.5%; letter-spacing: .08em; -webkit-text-stroke: 0; text-shadow: none; white-space: nowrap; background: var(--ink); color: var(--plate); padding: 5px 7px 4px; }
.stamp { display: inline-block; font: 700 10.5px/1 var(--mono); font-stretch: 87.5%; letter-spacing: .1em; text-transform: uppercase; border: 2px solid currentColor; padding: 5px 7px 4px; transform: rotate(-4deg); }
.dr .stamp { position: absolute; right: 12px; top: 64px; color: var(--ink); background: rgba(248,248,246,.9); }
.dr { position: relative; }
.dr.cur .stamp { background: var(--hot); border-color: var(--ink); transform: rotate(3deg); }
.zones { display: flex; margin: 0 -56px; border-bottom: 1px solid var(--ink); font: 500 10px/1 var(--mono); font-stretch: 87.5%; color: var(--steel); }
.zones span { flex: 1; text-align: center; padding: 6px 0 5px; border-right: 1px solid var(--ink); } .zones span:last-child { border-right: 0; }
.readout { font-family: var(--mono); font-stretch: 87.5%; font-size: 11.5px; line-height: 1.35; border: 1.5px solid var(--ink); margin-bottom: 0; display: grid; grid-template-columns: 1fr 1fr; background: var(--plate); }
.readout div { padding: 6px 8px 6px; border-bottom: 1px solid var(--ink); border-right: 1px solid var(--ink); font-weight: 600; }
.readout div { border-right: 0 !important; } .readout div.l { border-right: 1px solid var(--ink) !important; } .readout .full { grid-column: 1 / 3; } .readout div:last-child { border-bottom: 0; }
.readout div span { display: block; color: var(--steel); text-transform: uppercase; letter-spacing: .08em; font-size: 8.5px; font-weight: 500; margin-bottom: 2px; }
.readout .hot { background: var(--hot); }  .readout .hot span { color: var(--ink); }
.path { display: block; width: 100%; height: 26px; margin-top: 4px; }
.path .go { stroke-dasharray: 14 1138; animation: travel 5s linear infinite; }
@keyframes travel { from { stroke-dashoffset: 0; } to { stroke-dashoffset: -1152; } }
.lower { display: grid; grid-template-columns: 1fr 300px; gap: 24px; align-items: end; }
.hero h1 { font-size: 62px; font-weight: 700; font-stretch: 112%; letter-spacing: -.035em; line-height: 1; margin-top: 34px; }
.hero .sub { font-size: 23px; line-height: 1.4; max-width: 30em; margin-top: 18px; }
.hero .sub2 { font-size: 17px; max-width: 37em; margin-top: 10px; color: #3b3e41; }
.cta { display: flex; gap: 12px; margin-top: 28px; }
.btn { font-size: 16px; font-weight: 700; padding: 13px 22px; border: 1.5px solid var(--ink); display: inline-flex; gap: 8px; align-items: center; background: var(--plate); }
.btn.k { background: var(--ink); color: var(--plate); }
.btn.h { border-color: var(--hot); box-shadow: inset 0 0 0 1.5px var(--hot); }
.strata { margin: 48px -56px 0; border-top: 1px solid var(--ink); display: grid; grid-template-columns: repeat(16, 1fr); align-items: end; height: 136px; font-family: var(--mono); font-stretch: 87.5%; font-size: 11px; }
.strata div { border-right: 1px solid var(--plate); background: var(--ink); color: var(--plate); padding: 6px 0 7px 8px; display: flex; align-items: flex-end; }
.strata .cur { background: var(--hot); color: var(--ink); font-weight: 700; }
.strata .nxt { background: none; color: var(--steel); border: 1px dashed var(--steel); border-bottom: 0; }

section { padding: 96px 0 0; }
h2 { font-size: 54px; font-weight: 700; font-stretch: 112%; letter-spacing: -.035em; line-height: 1.04; margin-top: 22px; max-width: 18em; display: table; background: var(--bed); padding-right: 16px; }
.note { font-size: 18px; max-width: 40em; margin-top: 14px; color: #2b2e30; display: table; background: var(--bed); }
.cols { display: grid; gap: 24px; margin-top: 34px; }
.panel { background: var(--plate); border: 1px solid var(--ink); position: relative; }
.cap { font-family: var(--mono); font-stretch: 87.5%; font-size: 10.5px; letter-spacing: .08em; text-transform: uppercase; color: var(--steel); }

.marks { grid-template-columns: 300px 1fr; }
.tile { min-height: 300px; display: grid; place-items: center; }
.tile .cap { position: absolute; left: 16px; bottom: 12px; }
.tile.k { background: var(--ink); } .tile.k .cap { color: #a9aeb2; }
.tile .wm { font-size: 92px; }
.run5 { grid-template-columns: repeat(6, 1fr); margin-top: 24px; }
.run5 .panel { padding: 22px 0 16px; text-align: center; }
.run5 svg { display: block; margin: 0 auto 14px; }
.run5 b { font-family: var(--mono); font-stretch: 87.5%; font-size: 14px; font-weight: 600; display: block; }
.run5 .nxt { border-style: dashed; background: none; } .run5 .nxt svg { opacity: .35; }

.swatches { grid-template-columns: 1.4fr 1fr 1fr 1fr 1fr 1.6fr; gap: 0; border: 1px solid var(--ink); }
.sw { height: 230px; padding: 16px; display: flex; flex-direction: column; justify-content: flex-end; font-family: var(--mono); font-stretch: 87.5%; font-size: 11.5px; line-height: 1.55; }
.sw b { font-family: var(--sans); font-weight: 700; font-stretch: 112%; font-size: 19px; display: block; letter-spacing: -.01em; }

.type { grid-template-columns: 1.35fr 1fr; }
.spec { padding: 32px 36px 28px; min-width: 0; }
.spec .big { font-size: 108px; font-weight: 900; font-stretch: 125%; letter-spacing: -.04em; line-height: .95; white-space: nowrap; }
.spec .widths { margin-top: 18px; font-size: 30px; font-weight: 700; line-height: 1.25; }
.spec .widths span { display: block; white-space: nowrap; }
.spec p.body { margin-top: 18px; max-width: 31em; font-size: 19px; }
.spec .cap { margin-top: 20px; line-height: 1.6; }
.spec pre { font-family: var(--mono); font-stretch: 87.5%; font-size: 14px; line-height: 1.8; margin: 0; }
.spec pre b { background: var(--hot); font-weight: 600; padding: 1px 4px; }
.spec .mbig { font-family: var(--mono); font-size: 62px; font-weight: 700; font-stretch: 75%; letter-spacing: -.02em; line-height: 1; margin-bottom: 18px; }

.stage { grid-template-columns: 1.65fr 1fr; align-items: start; }
.surface { border: 1px solid var(--ink); }
APPCSS
.ov { position: absolute; inset: 38px 0 0; background: rgba(20,21,22,.045); pointer-events: none; }
.fid { position: absolute; width: 22px; height: 22px; border: 1.5px solid var(--hot); border-radius: 50%; }
.fid::before, .fid::after { content: ""; position: absolute; background: var(--hot); }
.fid::before { left: 50%; top: -7px; bottom: -7px; width: 1.5px; margin-left: -.75px; }
.fid::after { top: 50%; left: -7px; right: -7px; height: 1.5px; margin-top: -.75px; }
.ring { position: absolute; inset: -7px -10px; border: 2px solid var(--hot); box-shadow: 0 0 0 3px rgba(255,255,255,.9), 0 0 0 4.5px var(--hot), 0 0 0 7.5px rgba(255,255,255,.9), 0 0 0 8.5px rgba(255,77,0,.55); }
.run .ring { inset: -5px; }
.tag { position: absolute; left: -10px; top: -31px; font: 600 11px/1 var(--mono); font-stretch: 87.5%; background: var(--ink); color: #fff; padding: 5px 6px 4px; letter-spacing: .02em; white-space: nowrap; }
.tag i { font-style: normal; color: var(--hot); }
.bub { position: absolute; left: -12px; top: 42px; background: var(--ink); color: #fff; padding: 11px 14px 13px; width: 262px; font: 400 14.5px/1.35 var(--sans); text-align: left; z-index: 2; }
.bub small { display: block; font: 500 10px/1.4 var(--mono); font-stretch: 87.5%; letter-spacing: .05em; color: var(--hot); margin-bottom: 4px; text-transform: uppercase; }
.tools { position: absolute; left: 50%; bottom: 20px; transform: translateX(-50%); background: var(--plate); border: 1.5px solid var(--ink); padding: 4px; display: flex; gap: 2px; font: 700 14px/1.4 var(--sans); white-space: nowrap; box-shadow: 4px 4px 0 var(--ink); }
.tools span { padding: 8px 13px; }
.tools .on { background: var(--ink); color: #fff; }
.tools .send { background: var(--hot); color: var(--ink); }

.card header { display: flex; justify-content: space-between; align-items: center; padding: 11px 18px 10px; border-bottom: 1px solid var(--ink); font-family: var(--mono); font-stretch: 87.5%; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; background: var(--hot); font-weight: 600; }
.card .in { padding: 22px 20px 20px; }
.card h3 { font-size: 36px; font-weight: 700; font-stretch: 112%; letter-spacing: -.035em; line-height: 1.04; }
.card p { margin-top: 12px; font-size: 16px; color: #2b2e30; }
.ba { margin-top: 16px; display: grid; grid-template-columns: 1fr 1fr; font-family: var(--mono); font-stretch: 87.5%; font-size: 15px; border: 1px solid var(--ink); }
.ba div { padding: 9px 12px 10px; }
.ba small { display: block; font-size: 10px; color: var(--steel); letter-spacing: .08em; margin-bottom: 2px; }
.ba .to { border-left: 1px solid var(--ink); background: repeating-linear-gradient(135deg, rgba(255,77,0,.2) 0 2px, transparent 2px 6px); font-weight: 700; }
.acts { display: flex; gap: 10px; margin-top: 18px; }
.acts .btn { flex: 1; justify-content: center; }
.log { margin-top: 18px; font-size: 15.5px; background: var(--bed); }
.log div { display: grid; grid-template-columns: 62px 1fr; gap: 12px; padding: 10px 0; border-top: 1px solid var(--rule); }
.log b { font-family: var(--mono); font-stretch: 87.5%; font-weight: 600; font-size: 11.5px; padding-top: 4px; }

.drafts { grid-template-columns: repeat(5, 1fr); gap: 0; border: 1px solid var(--ink); background: var(--plate); }
.dr { border-right: 1px solid var(--ink); display: flex; flex-direction: column; }
.dr:last-child { border-right: 0; }
.dr header { display: flex; justify-content: space-between; align-items: center; padding: 12px 16px; border-bottom: 1px solid var(--ink); }
.dr header b { font-family: var(--mono); font-stretch: 87.5%; font-size: 15px; font-weight: 700; }
.dr svg.th { display: block; width: 100%; height: auto; border-bottom: 1px solid var(--ink); }
.dr .in { padding: 14px 16px 16px; flex: 1; }
.dr p { font-size: 17px; font-weight: 600; line-height: 1.3; min-height: 3.9em; }
.dr .cap { display: flex; justify-content: space-between; border-top: 1px solid var(--rule); padding-top: 9px; margin-top: 10px; gap: 8px; }
.dr.cur header { background: var(--hot); }
.dr .cap b { color: var(--ink); font-weight: 600; }

.vocab { margin-top: 34px; display: grid; grid-template-columns: repeat(4, 1fr); border: 1px solid var(--ink); background: var(--plate); }
.vocab div { padding: 20px 22px 22px; border-right: 1px solid var(--rule); border-bottom: 1px solid var(--rule); }
.vocab div:nth-child(4n) { border-right: 0; } .vocab div:nth-last-child(-n+4) { border-bottom: 0; }
.vocab s { font-family: var(--mono); font-stretch: 87.5%; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--steel); }
.vocab b { display: block; font-size: 33px; font-weight: 800; font-stretch: 112%; letter-spacing: -.035em; line-height: 1.1; margin-top: 6px; }
.vocab span { display: block; font-size: 15px; line-height: 1.35; margin-top: 7px; color: #2b2e30; }
.vocab .hi { background: var(--hot); } .vocab .hi s, .vocab .hi span { color: var(--ink); }

.motion { grid-template-columns: repeat(4, 1fr); }
.mo { padding: 18px 20px 22px; }
.mo svg { width: 100%; height: 104px; display: block; margin-bottom: 10px; }
.mo b { font-weight: 800; font-stretch: 112%; font-size: 20px; display: block; letter-spacing: -.02em; }
.mo span { font-size: 15px; line-height: 1.38; color: #2b2e30; display: block; margin-top: 4px; }
.sweep { animation: sweep 4s cubic-bezier(.5,0,.2,1) infinite; }
@keyframes sweep { 0%, 15% { transform: translateX(0); } 70%, 100% { transform: translateX(148px); } }
.grow { animation: grow 4s cubic-bezier(.5,0,.2,1) infinite; transform-origin: 26px 0; }
@keyframes grow { 0%, 15% { transform: scaleX(.02); } 70%, 100% { transform: scaleX(1); } }
footer { margin-top: 96px; padding: 0 0 40px; font-family: var(--mono); font-stretch: 87.5%; font-size: 11px; letter-spacing: .03em; color: var(--steel); display: flex; justify-content: space-between; gap: 24px; }
footer span { background: var(--bed); }
'''


def build():
    sh = []
    for i in range(1, 15):
        c = "#141516" if i % 2 else "#55595C"
        sh.append(f"{-i*2}px {i*2}px 0 {c}")
    css = CSS.replace("SHADOWS", ", ".join(sh)).replace("APPCSS", APP_CSS.replace("padding: 30px 36px 150px", "padding: 48px 36px 150px").replace("margin: 0 0 4px; letter-spacing: 0", "margin: 0 0 14px; letter-spacing: 0"))

    strata = "".join(
        f'<div style="height:{22 + i * 7}px"{" class=cur" if i == 15 else ""}>{"D15 · current" if i == 15 else f"{i:02d}"}</div>' for i in range(1, 16)
    ) + '<div class="nxt" style="height:134px">16</div>'
    strata = strata.replace("D15 · current", "15")

    run = "".join(f'<div class="panel{" nxt" if n == 16 else ""}">{mark(n, 104, "r")}<b>D{n}</b><span class="cap">infill {angle(n)}°</span></div>' for n in range(11, 17))

    t1 = '<i class="ring"></i><b class="tag" style="left:calc(100% + 18px); top:3px"><i>R</i> 14.1</b><span class="bub"><small>14.1 · A. Lovelace · td.result</small>The sign is wrong. B7 should be −1/30.</span>'
    t2 = '<i class="ring"></i><b class="tag"><i>R</i> 14.2</b>'
    t3 = '<i class="ring"></i><b class="tag" style="left:auto; right:-10px"><i>R</i> 14.3</b>'

    drafts = ""
    for n, what, revs, state in DRAFTS:
        drafts += f'''<div class="dr{" cur" if n == 15 else ""}"><header><b>DRAFT {n}</b>{mark(n, 34, "d", dark=(n != 15))}</header>
<svg class="th" viewBox="0 0 200 130">{thumb(n, INK, "#A9ADAF", HOT, "#FFFFFF")}</svg>
<span class="stamp">{"Current draft" if n == 15 else f"Superseded by D{n+1}"}</span>
<div class="in"><p>{what}</p><div class="cap"><b>{revs}</b><span>{state}</span></div></div></div>'''

    vocab = "".join(f'<div{" class=hi" if b == "Keep" else ""}><s>{a}</s><b>{b}</b><span>{c}</span></div>' for a, b, c in VOCAB)

    body = f'''<div class="wrap">
  <div class="bar">
    <span class="wm">Revision <span class="rev">D15</span></span>
    <nav><span>How a draft is made</span><span>For iterators</span><span>Docs</span><span>Mark a draft</span></nav>
  </div>

  <div class="hero">
    <div class="zones"><span>8</span><span>7</span><span>6</span><span>5</span><span>4</span><span>3</span><span>2</span><span>1</span></div>
    <p class="label"><b>Treatment A</b> Revision · Toolpath · revision.fyi · do not scale from this drawing</p>
    <div class="build" style="display:block">
      <div class="extrude" aria-label="Revision"><span class="w">Revision<span class="top" aria-hidden="true">Revision</span><i class="noz"></i></span></div>
    </div>
    <svg class="path" viewBox="0 0 1152 26" preserveAspectRatio="none"><path d="M0 13h1152" stroke="#C6C9C8" stroke-width="1.5"/><path class="go" d="M0 13h1152" stroke="#FF4D00" stroke-width="5"/></svg>
    <div class="lower"><div>
    <h1>Design is never done.</h1>
    <p class="sub">{POSITION}</p>
    <p class="sub2">Mark a moment on any live build. An iterator reads it over MCP and lays down the next draft. You look at it and say keep, or revise again.</p>
    <div class="cta"><span class="btn k">Mark a draft</span><span class="btn">Connect an iterator</span></div>
    </div>
      <div class="readout">
        <div class="full"><span>Title</span>REVISION</div>
        <div class="l"><span>Dwg no.</span>revision.fyi</div>
        <div><span>Sheet</span>15 OF ∞</div>
        <div class="l"><span>Drawn</span>THE ITERATOR</div>
        <div><span>Checked</span>A. LOVELACE</div>
        <div class="l"><span>Approved</span>C. BABBAGE</div>
        <div><span>Infill</span>{angle(15)}°</div>
        <div class="full"><span>Finish</span>NONE SPECIFIED. SEE NEXT DRAFT.</div>
        <div class="full hot"><span>Rev</span>D15 · CURRENT DRAFT</div>
      </div>
    </div>
    <div class="strata">{strata}</div>
  </div>

<section>
  <p class="label"><b>01</b> The mark</p>
  <h2>An R, printed again on every draft.</h2>
  <p class="note">The wordmark is drawn mid-print: the top layer is the next draft, and it is always part laid. A slicer draws the outline of a layer, fills it with parallel lines, and turns those lines on the next layer so the layers bind. The mark does the same. The perimeter of the R is fixed. The infill turns 15° per draft, so two consecutive drafts never carry the same mark. Twelve angles, then the cycle repeats. The draft number sits beside it in a box, as a revision block sits on a circuit board.</p>
  <div class="cols marks">
    <div class="panel tile k">{mark(15, 190, "big")}<span class="cap">App icon, draft 15</span></div>
    <div class="panel tile"><span class="wm">Revision <span class="rev">D15</span></span><span class="cap">Wordmark · Archivo Extra Bold, width 125 · live draft block</span></div>
  </div>
  <div class="cols run5">{run}</div>
</section>

<section>
  <p class="label"><b>02</b> Palette</p>
  <h2>One hot colour. Everything else has cooled.</h2>
  <div class="cols swatches">
    <div class="sw" style="background:#141516;color:#fff"><b>Graphite</b>#141516<br>text, cooled layers, Keep</div>
    <div class="sw" style="background:#ECEDEA"><b>Bed</b>#ECEDEA<br>ground</div>
    <div class="sw" style="background:#F8F8F6"><b>Plate</b>#F8F8F6<br>panels</div>
    <div class="sw" style="background:#C6C9C8"><b>Rule</b>#C6C9C8<br>hairlines</div>
    <div class="sw" style="background:#70767B;color:#fff"><b>Steel</b>#70767B<br>captions</div>
    <div class="sw" style="background:#FF4D00"><b>Hot</b>#FF4D00<br>what is changing now: a revision, the newest draft</div>
  </div>
  <p class="note">Orange is heat. It marks a revision that has not been answered and the layer that was laid down last. When the author says keep, the orange goes to graphite. Orange carries graphite text, never white.</p>
</section>

<section>
  <p class="label"><b>03</b> Type</p>
  <h2>One family across five widths, and a mono built on a grid.</h2>
  <div class="cols type">
    <div class="panel spec">
      <div class="big">Draft 15</div>
      <div class="widths"><span style="font-stretch:62%">Width 62. Keep or revise again?</span><span style="font-stretch:100%">Width 100. Keep or revise again?</span><span style="font-stretch:125%">Width 125. Keep or revise?</span></div>
      <p class="body">Ada Lovelace made three revisions on draft 14. The iterator changed two of them, and draft 15 reached her eleven minutes later.</p>
      <p class="cap">Archivo · Omnibus-Type · SIL OFL 1.1 · variable weight 100 to 900, width 62 to 125 · wordmark, headings, text</p>
    </div>
    <div class="panel spec">
      <div class="mbig">D15 14.1</div>
      <pre>draft      14 → <b>15</b>
revision   14.1  td.result, row "B7"
change     src/bernoulli.ts:42
infill     {angle(14)}° → {angle(15)}°
answer     keep | revise again</pre>
      <p class="cap">Martian Mono · Evil Martians · SIL OFL 1.1 · variable weight and width · draft blocks, addresses, code</p>
    </div>
  </div>
</section>

<section>
  <p class="label"><b>04</b> The capture overlay</p>
  <h2>Trace what you mean. Number it against the draft.</h2>
  <p class="note">The overlay traces each element with perimeter lines, the way a toolpath outlines a part before filling it. Four registration marks pin the corners of the screen. Every revision gets an address: draft, then number.</p>
  <div class="cols stage">
    <div class="surface">
      {app_mock(t1, t2, t3)}
      <div class="ov"><i class="fid" style="left:14px; top:14px"></i><i class="fid" style="right:14px; top:14px"></i><i class="fid" style="left:14px; bottom:14px"></i><i class="fid" style="right:14px; bottom:14px"></i></div>
      <div class="tools"><span class="on">Mark</span><span>Trace</span><span>Mask</span><span>Add a view</span><span class="send">Send 3 revisions</span></div>
    </div>
    <div>
      <div class="panel card">
        <header><span>D15 · ready</span><span>11 min after 14.1</span></header>
        <div class="in">
          <h3>Draft 15 is ready. Keep or revise again?</h3>
          <p>You made revision 14.1 on draft 14: “The sign is wrong. B7 should be −1/30.”</p>
          <div class="ba"><div><small>DRAFT 14</small>1/30</div><div class="to"><small>DRAFT 15</small>−1/30</div></div>
          <div class="acts"><span class="btn k">Keep</span><span class="btn h">Revise again</span></div>
        </div>
      </div>
      <div class="log">
        <div><b>D14</b><span>Ada Lovelace made 3 revisions.</span></div>
        <div><b>14.1</b><span>The iterator proposed a change in <span class="mono" style="font-size:12.5px">bernoulli.ts</span>. Charles Babbage approved it.</span></div>
        <div><b>D15</b><span>Draft 15 went live with 14.1 and 14.2. 14.3 carries to draft 16.</span></div>
      </div>
    </div>
  </div>
</section>

<section>
  <p class="label"><b>05</b> A run of drafts</p>
  <h2>Five layers of one screen. Four are superseded.</h2>
  <p class="note">The history of the product is a stack, kept the way a drawing keeps its revision table. Each draft shows what it changed in orange. No draft is stamped final. The stamp was not ordered.</p>
  <div class="cols drafts">{drafts}</div>
</section>

<section>
  <p class="label"><b>06</b> Vocabulary</p>
  <h2>Eight words, none of them from a tracker.</h2>
  <div class="vocab">{vocab}</div>
</section>

<section>
  <p class="label"><b>07</b> Motion</p>
  <h2>A new draft is laid down, left to right.</h2>
  <div class="cols motion">
    <div class="panel mo"><svg viewBox="0 0 200 104"><rect x="26" y="60" width="148" height="9" fill="#141516"/><rect x="26" y="71" width="148" height="9" fill="#55595C"/><rect x="26" y="82" width="148" height="9" fill="#141516"/><rect class="grow" x="26" y="49" width="148" height="9" fill="#FF4D00"/><g class="sweep"><path d="M26 20v24" stroke="#141516" stroke-width="2"/><path d="M19 20h14l-7 12z" fill="#141516"/></g></svg><b>Deposit</b><span>Draft n+1 is drawn over draft n in one pass, left to right, in 600 ms. Only the regions that changed are redrawn.</span></div>
    <div class="panel mo"><svg viewBox="0 0 200 104"><rect x="40" y="26" width="120" height="52" fill="none" stroke="#FF4D00" stroke-width="2.5"/><rect x="47" y="33" width="106" height="38" fill="none" stroke="#FF4D00" stroke-width="1.2"/><circle cx="160" cy="52" r="5" fill="#141516"/></svg><b>Trace</b><span>Marking an element runs a line once around its edge, then a second line inside the first.</span></div>
    <div class="panel mo"><svg viewBox="0 0 200 104"><rect x="20" y="36" width="46" height="32" fill="#FF4D00"/><rect x="77" y="36" width="46" height="32" fill="#9A4A2A"/><rect x="134" y="36" width="46" height="32" fill="#141516"/><path d="M68 52h7M125 52h7" stroke="#141516" stroke-width="1.5"/></svg><b>Cool</b><span>What changed arrives orange and goes to graphite when its author says keep. Unanswered changes stay hot.</span></div>
    <div class="panel mo"><svg viewBox="0 0 200 104"><g transform="translate(64 16)"><rect width="72" height="72" rx="14" fill="#141516"/><g stroke="#FF4D00" stroke-width="2.4" opacity=".4"><path d="M12 30h48M12 42h48M12 54h48M12 18h48"/></g><g stroke="#FF4D00" stroke-width="2.4" transform="rotate(15 36 36)"><path d="M12 30h48M12 42h48M12 54h48M12 18h48"/></g></g></svg><b>Turn</b><span>When a draft lands, the infill of the mark turns 15° in 240 ms. The perimeter does not move.</span></div>
  </div>
</section>

<footer><span>Revision · treatment A, Toolpath · brand exploration for arfct/feedback · 2026-12-19</span><span>Archivo and Martian Mono are vendored under the SIL Open Font License 1.1</span></footer>
</div>'''
    return page("Revision, treatment A: Toolpath", css, body)
