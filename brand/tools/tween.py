from common import *
import math

INK, PAPER, GROUND, GREY, RULE, BLUE, LIME = "#0B0D12", "#FFFFFF", "#F3F5F9", "#5B6474", "#D5DAE3", "#155DFC", "#C6FF00"


def axes(n):
    """Draft number to Roboto Flex axes. Two sines with periods that never line up, so the pair does not repeat."""
    w = round(560 + 380 * math.sin(n * 1.1 + 4))
    d = round(92 + 52 * math.sin(n * 0.7 + 5))
    return w, d


def fv(n):
    w, d = axes(n)
    return f'"wght" {w}, "wdth" {d}'


def mark(n, size=120, tile=True):
    cls = "rm" + ("" if tile else " bare")
    return (f'<span class="{cls}" style="--s:{size}px" role="img" aria-label="Revision mark at draft {n}">'
            f'<i style=\'font-variation-settings:{fv(n-1)}\'>R</i><b style=\'font-variation-settings:{fv(n)}\'>R</b></span>')


def word(first, cls="", anim=False):
    o = []
    for i, ch in enumerate("Revision"):
        n = first + i
        w, d = axes(n)
        w2, d2 = axes(n + 1)
        o.append(f'<span data-d="D{n}" style="--w:{w};--d:{d};--w2:{w2};--d2:{d2}">{ch}</span>')
    return f'<span class="word {cls}">' + "".join(o) + "</span>"


CSS = '''
@font-face { font-family: "Roboto Flex"; src: url(../fonts/roboto-flex.woff2) format("woff2"); font-weight: 100 1000; font-stretch: 25% 151%; }
@font-face { font-family: "JetBrains Mono"; src: url(../fonts/jetbrains-mono.woff2) format("woff2"); font-weight: 100 800; }
:root { --ink: #0B0D12; --paper: #FFFFFF; --ground: #F3F5F9; --grey: #5B6474; --rule: #D5DAE3; --blue: #155DFC; --lime: #C6FF00;
  --sans: "Roboto Flex", system-ui, sans-serif; --mono: "JetBrains Mono", ui-monospace, Menlo, monospace; }
* { box-sizing: border-box; }
html { background: var(--ground); }
body { margin: 0; font-family: var(--sans); color: var(--ink); font-size: 18px; line-height: 1.5; -webkit-font-smoothing: antialiased; }
h1, h2, h3, p { margin: 0; }
.wrap { max-width: 1248px; margin: 0 auto; padding: 0 48px; }
.mono { font-family: var(--mono); }
.label { font-family: var(--mono); font-size: 12px; letter-spacing: .1em; text-transform: uppercase; color: var(--grey); display: flex; gap: 14px; align-items: center; height: 48px; }
.label b { color: var(--ink); background: var(--lime); font-weight: 700; padding: 3px 8px; border: 1.5px solid var(--ink); border-radius: 99px; }
.label::after { content: ""; flex: 1; border-top: 1.5px dashed var(--blue); }
s { text-decoration-thickness: .09em; text-decoration-color: var(--ink); }
.bar { display: flex; justify-content: space-between; align-items: center; height: 96px; }
.word { display: inline-flex; align-items: baseline; white-space: nowrap; line-height: 1; }
.word span { margin-right: .025em; font-variation-settings: "wght" var(--w), "wdth" var(--d); }
.bar .word { font-size: 40px; }
.bar nav { display: flex; gap: 30px; font-size: 15px; font-weight: 500; align-items: center; }
.bar nav span:last-child { background: var(--ink); color: var(--lime); padding: 9px 16px; border-radius: 99px; font-weight: 700; }

.hero { background: var(--lime); border: 2px solid var(--ink); border-radius: 28px; padding: 26px 56px 0; position: relative; overflow: hidden; }
.file { font-family: var(--mono); font-size: 14px; font-weight: 600; display: flex; gap: 10px; align-items: center; }
.file span { background: var(--paper); border: 1.5px solid var(--ink); border-radius: 8px; padding: 5px 10px; }
.file small { font-size: 12px; letter-spacing: .08em; text-transform: uppercase; font-weight: 500; }
.stagew { position: relative; margin-top: 54px; height: 250px; }
.stagew .word { position: absolute; left: 0; bottom: 34px; font-size: 218px; letter-spacing: -.02em; }
.stagew .word.cur span { position: relative; animation: wob 4s ease-in-out infinite alternate; }
.stagew .word.cur span::after { content: attr(data-d); position: absolute; left: 4px; bottom: -30px; font: 600 12px/1 var(--mono); font-variation-settings: normal; letter-spacing: .06em; }
.stagew .word.cur span:last-child::after { background: var(--ink); color: var(--lime); padding: 3px 6px; bottom: -33px; }
@keyframes wob { 0%, 45% { font-variation-settings: "wght" var(--w), "wdth" var(--d); } 100% { font-variation-settings: "wght" var(--w2), "wdth" var(--d2); } }
.stagew .ghost { color: transparent; -webkit-text-stroke: 1.5px var(--blue); transform: translate(10px, -16px); }
.stagew .ghost.g2 { -webkit-text-stroke: 1px rgba(21,93,252,.45); transform: translate(20px, -32px); }
.guide { position: absolute; left: -56px; right: -56px; border-top: 1px dashed var(--blue); }
.guide i { position: absolute; right: 290px; top: -17px; font: 500 10.5px/1 var(--mono); font-style: normal; color: var(--blue); letter-spacing: .08em; text-transform: uppercase; }
.hero h1 { font-size: 72px; white-space: nowrap; font-variation-settings: "wght" 800, "wdth" 78; letter-spacing: -.02em; line-height: 1; margin-top: 44px; }
.hero h1 s { font-variation-settings: "wght" 300, "wdth" 60; }
.hero h1 s + s { font-variation-settings: "wght" 450, "wdth" 40; }
.hero .sub { font-size: 24px; line-height: 1.38; margin-top: 20px; max-width: 30em; font-weight: 500; }
.hero .sub2 { font-size: 17px; margin-top: 10px; max-width: 37em; }
.cta { display: flex; gap: 12px; margin-top: 28px; }
.btn { font-size: 16px; font-weight: 700; padding: 13px 24px; border-radius: 99px; border: 2px solid var(--ink); display: inline-flex; gap: 8px; align-items: center; background: var(--paper); }
.btn.k { background: var(--ink); color: var(--lime); }
.btn.l { background: var(--lime); }
.sticker { position: absolute; right: 56px; top: 96px; width: 190px; height: 190px; border-radius: 50%; background: var(--ink); color: var(--lime); display: grid; place-items: center; text-align: center; transform: rotate(11deg); font-variation-settings: "wght" 900, "wdth" 60; font-size: 30px; line-height: 1; text-transform: uppercase; }
.sticker small { display: block; font: 600 11px/1.4 var(--mono); letter-spacing: .08em; margin-top: 8px; color: #fff; font-variation-settings: normal; }
.track { margin: 50px -56px 0; border-top: 2px solid var(--ink); background: var(--paper); display: grid; grid-template-columns: repeat(16, 1fr); font: 600 12px/1 var(--mono); position: relative; }
.track::before { content: ""; position: absolute; left: 0; right: 0; top: 23px; border-top: 1.5px solid var(--ink); }
.track div { padding: 15px 0 14px; text-align: center; position: relative; color: var(--grey); }
.track div::before { content: ""; display: block; width: 14px; height: 14px; background: var(--ink); transform: rotate(45deg); margin: 0 auto 12px; position: relative; }
.track .cur { color: var(--ink); } .track .cur::before { background: var(--lime); box-shadow: 0 0 0 2px var(--ink); width: 18px; height: 18px; margin-top: -2px; margin-bottom: 10px; }
.track .nxt::before { background: var(--paper); box-shadow: 0 0 0 1.5px var(--blue); } .track .nxt { color: var(--blue); }

section { padding: 96px 0 0; }
h2 { font-size: 64px; font-variation-settings: "wght" 800, "wdth" 72; letter-spacing: -.02em; line-height: 1; margin-top: 20px; max-width: 17em; }
h2 u { text-decoration: none; font-variation-settings: "wght" 250, "wdth" 140; }
h2 s { font-variation-settings: "wght" 300, "wdth" 50; color: var(--grey); text-decoration-color: var(--grey); }
.note { font-size: 18px; max-width: 40em; margin-top: 16px; color: #252a35; }
.cols { display: grid; gap: 24px; margin-top: 36px; }
.panel { background: var(--paper); border: 2px solid var(--ink); border-radius: 24px; position: relative; }
.cap { font-family: var(--mono); font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--grey); }

.rm { position: relative; display: inline-grid; place-items: center; width: var(--s); height: var(--s); border-radius: 26%; background: var(--lime); border: 2px solid var(--ink); font-size: calc(var(--s) * .74); line-height: 1; overflow: hidden; flex: none; }
.rm i, .rm b { grid-area: 1 / 1; font-style: normal; font-weight: normal; }
.rm i { color: transparent; -webkit-text-stroke: max(1px, calc(var(--s) * .012)) var(--blue); transform: translate(6%, -7%); }
.rm.bare { background: none; border: 0; overflow: visible; }
.marks { grid-template-columns: 300px 1fr; }
.tile { min-height: 310px; display: grid; place-items: center; }
.tile .cap { position: absolute; left: 20px; bottom: 16px; }
.tile.k { background: var(--ink); } .tile.k .cap { color: #aab2c2; }
.tile .word { font-size: 150px; letter-spacing: -.02em; }
.run6 { grid-template-columns: repeat(6, 1fr); margin-top: 24px; }
.run6 .panel { padding: 22px 0 16px; text-align: center; }
.run6 .rm { margin-bottom: 12px; }
.run6 b.n { font: 700 16px/1.3 var(--mono); display: block; }
.run6 .nxt { border: 2px dashed var(--blue); background: none; } .run6 .nxt .rm { opacity: .45; }

.swatches { grid-template-columns: 1.3fr 1fr 1fr 1fr 1fr 1.4fr 1.4fr; gap: 0; border: 2px solid var(--ink); border-radius: 24px; overflow: hidden; }
.sw { height: 240px; padding: 16px; display: flex; flex-direction: column; justify-content: flex-end; font-family: var(--mono); font-size: 12px; line-height: 1.5; }
.sw b { font-family: var(--sans); font-variation-settings: "wght" 800, "wdth" 80; font-size: 22px; display: block; }

.type { grid-template-columns: 1.35fr 1fr; align-items: start; }
.spec { padding: 30px 36px 28px; min-width: 0; overflow: hidden; }
.spec .rows div { font-size: 74px; line-height: 1.02; white-space: nowrap; letter-spacing: -.02em; display: flex; align-items: baseline; gap: 18px; }
.spec .rows small { font: 600 11px/1 var(--mono); letter-spacing: .06em; color: var(--blue); width: 30px; flex: none; }
.spec p.body { margin-top: 18px; max-width: 31em; font-size: 19px; }
.spec .cap { margin-top: 20px; line-height: 1.6; }
.spec pre { font-family: var(--mono); font-size: 14.5px; line-height: 1.75; margin: 0; }
.spec pre b { background: var(--lime); padding: 1px 4px; }
.spec .mbig { font: 700 60px/1 var(--mono); letter-spacing: -.03em; margin-bottom: 18px; }

.stage { grid-template-columns: 1.65fr 1fr; align-items: start; }
.surface { border: 2px solid var(--ink); border-radius: 18px; }
APPCSS
.ov { position: absolute; inset: 38px 0 0; background: rgba(21,93,252,.05); pointer-events: none; }
.sel { position: absolute; inset: -6px -9px; border: 2px solid var(--blue); border-radius: 5px; }
.was { position: absolute; inset: -6px -9px; border: 1.5px dashed var(--blue); border-radius: 5px; transform: translate(9px, -8px); opacity: .6; }
.sel::before, .sel::after { content: ""; position: absolute; width: 8px; height: 8px; background: #fff; border: 2px solid var(--blue); }
.sel::before { left: -5px; top: -5px; } .sel::after { right: -5px; bottom: -5px; }
.tag { position: absolute; left: -9px; top: -38px; font: 700 12px/1 var(--mono); background: var(--lime); color: var(--ink); border: 1.5px solid var(--ink); border-radius: 99px; padding: 5px 9px; white-space: nowrap; transform: rotate(-4deg); z-index: 3; }
.bub { position: absolute; left: -30px; top: 44px; background: var(--ink); color: #fff; border-radius: 16px; padding: 12px 15px 13px; width: 262px; font: 400 14.5px/1.35 var(--sans); text-align: left; z-index: 4; }
.bub small { display: block; font: 600 10.5px/1.4 var(--mono); letter-spacing: .05em; color: var(--lime); margin-bottom: 4px; }
.tools { position: absolute; left: 50%; bottom: 20px; transform: translateX(-50%); background: var(--paper); border: 2px solid var(--ink); border-radius: 99px; padding: 4px; display: flex; gap: 2px; font: 700 14px/1.4 var(--sans); white-space: nowrap; box-shadow: 0 6px 0 var(--ink); z-index: 5; }
.tools span { padding: 8px 14px; border-radius: 99px; }
.tools .on { background: var(--ink); color: #fff; }
.tools .send { background: var(--lime); box-shadow: inset 0 0 0 1.5px var(--ink); }

.card { overflow: hidden; }
.card header { display: flex; justify-content: space-between; align-items: center; padding: 12px 20px; border-bottom: 2px solid var(--ink); font: 600 12px/1 var(--mono); letter-spacing: .08em; text-transform: uppercase; background: var(--lime); }
.card .in { padding: 22px 20px 20px; }
.card h3 { font-size: 44px; font-variation-settings: "wght" 800, "wdth" 68; letter-spacing: -.015em; line-height: 1; }
.card h3 u { text-decoration: none; font-variation-settings: "wght" 300, "wdth" 125; }
.card p { margin-top: 12px; font-size: 16px; color: #252a35; }
.onion { margin-top: 16px; border: 1.5px dashed var(--blue); border-radius: 14px; height: 96px; position: relative; font-size: 60px; font-variation-settings: "wght" 700, "wdth" 90; line-height: 96px; text-align: center; }
.onion i { position: absolute; left: 0; right: 0; font-style: normal; color: transparent; -webkit-text-stroke: 1.5px var(--blue); transform: translate(14px, -9px); }
.onion b { position: relative; font-weight: inherit; }
.onion small { position: absolute; font: 600 10px/1 var(--mono); letter-spacing: .08em; left: 12px; top: 10px; color: var(--blue); -webkit-text-stroke: 0; }
.onion small + small { top: auto; bottom: 10px; color: var(--ink); }
.acts { display: flex; gap: 10px; margin-top: 16px; }
.acts .btn { flex: 1; justify-content: center; }
.log { margin-top: 18px; font-size: 15.5px; }
.log div { display: grid; grid-template-columns: 56px 1fr; gap: 12px; padding: 10px 0; border-top: 1.5px dashed var(--rule); }
.log b { font: 700 12.5px/1.8 var(--mono); }

.keys { grid-template-columns: repeat(5, 1fr); gap: 16px; position: relative; padding-top: 44px; }
.keys::before { content: ""; position: absolute; left: 0; right: 0; top: 14px; border-top: 2px solid var(--ink); }
.kf { padding: 14px 16px 16px; display: flex; flex-direction: column; }
.kf::before { content: ""; position: absolute; left: 50%; top: -40px; width: 18px; height: 18px; margin-left: -9px; background: var(--ink); transform: rotate(45deg); }
.kf.cur::before { background: var(--lime); box-shadow: 0 0 0 2px var(--ink); }
.kf:nth-child(odd) { transform: rotate(-.8deg); } .kf:nth-child(even) { transform: rotate(.7deg); }
.kf header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
.kf header b { font-size: 30px; line-height: 1; }
.kf svg.th { display: block; width: 100%; height: auto; border: 1.5px solid var(--ink); border-radius: 8px; }
.kf p { font-size: 18px; font-weight: 600; line-height: 1.25; margin-top: 12px; min-height: 3.8em; }
.kf .cap { display: flex; flex-direction: column; gap: 5px; line-height: 1.2; border-top: 1.5px dashed var(--rule); padding-top: 9px; margin-top: 8px; font-size: 10.5px; }
.kf .cap b { color: var(--ink); }
.kf.cur { background: var(--lime); } .kf.cur .cap { color: var(--ink); border-color: var(--ink); }

.vocab { margin-top: 36px; display: grid; grid-template-columns: repeat(4, 1fr); border: 2px solid var(--ink); border-radius: 24px; overflow: hidden; background: var(--paper); }
.vocab div { padding: 20px 22px 24px; border-right: 1.5px dashed var(--rule); border-bottom: 1.5px dashed var(--rule); }
.vocab div:nth-child(4n) { border-right: 0; } .vocab div:nth-last-child(-n+4) { border-bottom: 0; }
.vocab s { font: 500 12px/1 var(--mono); letter-spacing: .08em; text-transform: uppercase; color: var(--grey); text-decoration-color: var(--grey); text-decoration-thickness: 1.5px; }
.vocab b { display: block; font-size: 40px; line-height: 1.05; margin-top: 8px; letter-spacing: -.015em; white-space: nowrap; }
.vocab span { display: block; font-size: 15px; line-height: 1.38; margin-top: 8px; color: #252a35; }
.vocab .hi { background: var(--lime); } .vocab .hi s { color: var(--ink); text-decoration-color: var(--ink); }

.motion { grid-template-columns: repeat(4, 1fr); }
.mo { padding: 18px 20px 22px; }
.mo svg, .mo .demo { width: 100%; height: 104px; display: block; margin-bottom: 10px; }
.mo .demo { display: grid; place-items: center; font-size: 78px; line-height: 1; }
.mo .demo span { animation: tw 3.6s ease-in-out infinite alternate; font-variation-settings: "wght" 250, "wdth" 140; }
@keyframes tw { 0%, 20% { font-variation-settings: "wght" 250, "wdth" 140; } 80%, 100% { font-variation-settings: "wght" 900, "wdth" 40; } }
.mo b { font-size: 24px; font-variation-settings: "wght" 800, "wdth" 76; display: block; }
.mo span.t { font-size: 15px; line-height: 1.38; color: #252a35; display: block; margin-top: 4px; }
footer { margin-top: 96px; padding: 0 0 40px; font-family: var(--mono); font-size: 12px; color: var(--grey); display: flex; justify-content: space-between; gap: 24px; }
'''


def build():
    css = CSS.replace("APPCSS", APP_CSS)
    track = "".join(f'<div{" class=cur" if i == 15 else ""}>D{i}</div>' for i in range(1, 16)) + '<div class="nxt">D16</div>'
    run = "".join(f'<div class="panel{" nxt" if n == 16 else ""}">{mark(n, 108)}<b class="n">D{n}</b><span class="cap">wght {axes(n)[0]} · wdth {axes(n)[1]}</span></div>' for n in range(11, 17))
    rows = "".join(f'<div><small>D{n}</small><span style=\'font-variation-settings:{fv(n)}\'>Keep or revise</span></div>' for n in range(12, 16))

    t1 = '<i class="was"></i><i class="sel"></i><b class="tag">14.1</b><span class="bub"><small>14.1 · A. Lovelace · td.result</small>The sign is wrong. B7 should be −1/30.</span>'
    t2 = '<i class="sel" style="inset:-5px"></i><b class="tag" style="left:auto; right:-34px; top:-30px; transform:rotate(5deg)">14.2</b>'
    t3 = '<i class="sel" style="inset:-3px -8px"></i><b class="tag" style="left:auto; right:-50px; top:-22px; transform:rotate(6deg)">14.3</b>'

    keys = ""
    for n, what, revs, state in DRAFTS:
        cur = n == 15
        keys += f'''<div class="panel kf{" cur" if cur else ""}"><header><b style='font-variation-settings:{fv(n)}'>Draft {n}</b></header>
<svg class="th" viewBox="0 0 200 130">{thumb(n, INK, "#B4BCC9", BLUE, "#FFFFFF")}</svg>
<p>{what}</p><div class="cap"><b>{revs}</b><span>{state}</span></div></div>'''

    vocab = ""
    for i, (a, b, c) in enumerate(VOCAB):
        vocab += f'<div{" class=hi" if b == "Keep" else ""}><s>{a}</s><b style=\'font-variation-settings:{fv(8 + i)}\'>{b}</b><span>{c}</span></div>'
    vocab = vocab.replace(f"<b style='font-variation-settings:{fv(14)}'>Revise again", "<b style='font-variation-settings:\"wght\" 800, \"wdth\" 60'>Revise again").replace(f"<b style='font-variation-settings:{fv(15)}'>Current draft", "<b style='font-variation-settings:\"wght\" 700, \"wdth\" 60'>Current draft")

    body = f'''<div class="wrap">
  <div class="bar">
    {word(8)}
    <nav><span>How drafts move</span><span>For iterators</span><span>Docs</span><span>Mark a draft</span></nav>
  </div>

  <div class="hero">
    <div class="file"><small>Treatment C · Tween</small><span>revision_<s>final</s>_<s>FINAL</s>_<s>final2</s>_draft15.fyi</span></div>
    <div class="stagew">
      <i class="guide" style="bottom:83px"></i><i class="guide" style="bottom:240px"><i>cap height, for now</i></i>
      {word(6, "ghost g2")}
      {word(7, "ghost")}
      {word(8, "cur")}
    </div>
    <h1>Design is <s>done</s> <s>nearly done</s> never done.</h1>
    <p class="sub">{POSITION}</p>
    <p class="sub2">Mark a moment on any live build. An iterator reads it over MCP and ships the next draft. You look at it and say keep, or revise again.</p>
    <div class="cta"><span class="btn k">Mark a draft</span><span class="btn">Connect an iterator</span></div>
    <div class="sticker"><div>Not<br>final<small>THIS LOGO INCLUDED</small></div></div>
    <div class="track">{track}</div>
  </div>

<section>
  <p class="label"><b>01</b> The mark</p>
  <h2>Eight letters from <u>eight</u> drafts.</h2>
  <p class="note">The wordmark is set in one variable font, and each letter is drawn at the weight and width of a different draft: the R is from draft 8 and the n is from draft 15. When draft 16 lands, every letter moves up one. The blue outlines behind it are the two wordmarks before this one. The icon is the R of the current draft over the outline of the last. The weight and width come from the draft number through two sine waves whose periods do not line up, so the pair does not repeat.</p>
  <div class="cols marks">
    <div class="panel tile k">{mark(15, 196)}<span class="cap">App icon, draft 15</span></div>
    <div class="panel tile">{word(8)}<span class="cap">Wordmark at draft 15 · Roboto Flex, weight and width per letter</span></div>
  </div>
  <div class="cols run6">{run}</div>
</section>

<section>
  <p class="label"><b>02</b> Palette</p>
  <h2>Lime is now. <u>Blue</u> is before.</h2>
  <div class="cols swatches">
    <div class="sw" style="background:#0B0D12;color:#fff"><b>Ink</b>#0B0D12<br>text, outlines</div>
    <div class="sw" style="background:#FFFFFF"><b>Paper</b>#FFFFFF</div>
    <div class="sw" style="background:#F3F5F9"><b>Ground</b>#F3F5F9</div>
    <div class="sw" style="background:#D5DAE3"><b>Rule</b>#D5DAE3</div>
    <div class="sw" style="background:#5B6474;color:#fff"><b>Grey</b>#5B6474<br>captions</div>
    <div class="sw" style="background:#C6FF00"><b>Current lime</b>#C6FF00<br>the current draft, Keep</div>
    <div class="sw" style="background:#155DFC;color:#fff"><b>Earlier blue</b>#155DFC<br>earlier drafts, guides, the iterator</div>
  </div>
  <p class="note">These are Quantum's primary blue and secondary lime, unchanged, with new jobs. Lime is always a fill under ink text and marks the draft that is live. Blue is always a line: the outline of what the thing was one draft ago, and the guides the iterator works to. Nothing is red.</p>
</section>

<section>
  <p class="label"><b>03</b> Type</p>
  <h2>One font that will not <u>hold</u> still.</h2>
  <div class="cols type">
    <div class="panel spec">
      <div class="rows">{rows}</div>
      <p class="body">Ada Lovelace made three revisions on draft 14. The iterator changed two of them, and draft 15 reached her eleven minutes later.</p>
      <p class="cap">Roboto Flex · Font Bureau, for Google · SIL OFL 1.1 · variable weight 100 to 1000, width 25 to 151 · wordmark, headings, text</p>
    </div>
    <div class="panel spec">
      <div class="mbig">D15 14.1</div>
      <pre>draft      14 → <b>15</b>
revision   14.1  td.result, row "B7"
change     src/bernoulli.ts:42
wght       {axes(14)[0]} → {axes(15)[0]}
wdth       {axes(14)[1]} → {axes(15)[1]}
answer     keep | revise again</pre>
      <p class="cap">JetBrains Mono · JetBrains · SIL OFL 1.1 · addresses, axes, code</p>
    </div>
  </div>
</section>

<section>
  <p class="label"><b>04</b> The capture overlay</p>
  <h2>Select it like a layer. <s>File a bug.</s></h2>
  <p class="note">The overlay treats the live build as an open working file. A marked element gets a blue selection with two handles, a dashed outline of where it could go, and a lime tab with its address: draft, then number.</p>
  <div class="cols stage">
    <div class="surface">
      {app_mock(t1, t2, t3)}
      <div class="ov"></div>
      <div class="tools"><span class="on">Mark</span><span>Draw</span><span>Cover</span><span>Add a view</span><span class="send">Send 3 revisions</span></div>
    </div>
    <div>
      <div class="panel card">
        <header><span>Draft 15 · live</span><span>11 min after 14.1</span></header>
        <div class="in">
          <h3>Draft 15 is ready. Keep or <u>revise</u> again?</h3>
          <p>You made revision 14.1 on draft 14: “The sign is wrong. B7 should be −1/30.”</p>
          <div class="onion"><small>DRAFT 14, OUTLINED</small><small>DRAFT 15</small><i>1/30</i><b>−1/30</b></div>
          <div class="acts"><span class="btn l">Keep</span><span class="btn">Revise again</span></div>
        </div>
      </div>
      <div class="log">
        <div><b>D14</b><span>Ada Lovelace made 3 revisions.</span></div>
        <div><b>14.1</b><span>The iterator proposed a change in bernoulli.ts. Charles Babbage approved it.</span></div>
        <div><b>D15</b><span>Draft 15 went live with 14.1 and 14.2. 14.3 carries to draft 16.</span></div>
      </div>
    </div>
  </div>
</section>

<section>
  <p class="label"><b>05</b> A run of drafts</p>
  <h2>Five keyframes. The product is <u>between</u> them.</h2>
  <p class="note">Each draft is a keyframe on one track, and each heading below is set at its own draft's weight and width. What a draft changed is drawn in blue.</p>
  <div class="cols keys">{keys}</div>
</section>

<section>
  <p class="label"><b>06</b> Vocabulary</p>
  <h2>Eight words. <s>Closed.</s> <s>Final.</s> <u>Current.</u></h2>
  <div class="vocab">{vocab}</div>
</section>

<section>
  <p class="label"><b>07</b> Motion</p>
  <h2>Draft 14 <u>becomes</u> draft 15. Nothing is swapped.</h2>
  <div class="cols motion">
    <div class="panel mo"><div class="demo"><span>Rev</span></div><b>Tween</b><span class="t">When a draft lands, each changed element moves, resizes and recolours from its old state to its new one in 400 ms. Unchanged elements do not move.</span></div>
    <div class="panel mo"><svg viewBox="0 0 200 104"><rect x="50" y="20" width="96" height="56" rx="10" fill="none" stroke="#155DFC" stroke-width="1.5"/><rect x="40" y="30" width="110" height="56" rx="10" fill="#C6FF00" stroke="#0B0D12" stroke-width="2"/></svg><b>Onion skin</b><span class="t">Hold a key and the last draft appears under the current one as a blue outline, offset up and to the right.</span></div>
    <div class="panel mo"><svg viewBox="0 0 200 104"><path d="M10 52h180" stroke="#0B0D12" stroke-width="2"/><g fill="#0B0D12"><rect x="34" y="45" width="14" height="14" transform="rotate(45 41 52)"/><rect x="84" y="45" width="14" height="14" transform="rotate(45 91 52)"/></g><rect x="132" y="43" width="18" height="18" transform="rotate(45 141 52)" fill="#C6FF00" stroke="#0B0D12" stroke-width="2"/></svg><b>Key</b><span class="t">A diamond drops onto the track when a draft goes live. It is lime until the next one lands.</span></div>
    <div class="panel mo"><svg viewBox="0 0 200 104"><path d="M10 70h180" stroke="#0B0D12" stroke-width="2"/><g fill="#0B0D12"><circle cx="40" cy="70" r="4"/><circle cx="80" cy="70" r="4"/><circle cx="120" cy="70" r="4"/><circle cx="160" cy="70" r="4"/></g><path d="M100 18v62" stroke="#155DFC" stroke-width="2.5"/><path d="M90 18h20l-10 14z" fill="#155DFC"/></svg><b>Scrub</b><span class="t">Drag along the track and the product plays back through its drafts, tweened.</span></div>
  </div>
</section>

<footer><span>Revision · treatment C, Tween · brand exploration for arfct/feedback · 2026-12-19 · this page is not final either</span><span>Roboto Flex and JetBrains Mono are vendored under the SIL Open Font License 1.1</span></footer>
</div>'''
    return page("Revision, treatment C: Tween", css, body)
