"""Chosen treatment: Toolpath, in Tween's colours, with a wordmark that changes weight and width per draft.

Board: brand/revision-toolpath-2/index.html. The animation (Supersede) is one function of time, render(t),
in the inline script at the end of the page. ?t=<seconds> renders one exact frame, ?still leaves the static
markup untouched, ?shot=hero hides the nav bar so the hero fills a 1440x810 frame.
"""
from common import *
import math

# This board's positioning line. The round-two boards keep the line they were shown with, from common.py.
POSITION = "Mark up draft 15. Get draft 16."

INK, PAPER, GROUND, GREY, RULE, BLUE, LIME = "#0B0D12", "#FFFFFF", "#F3F5F9", "#5B6474", "#D5DAE3", "#155DFC", "#C6FF00"
STOPS = {"light": [LIME, INK, GREY, RULE], "ink": [LIME, GREY, "#343A46", "#1D212A"], "slab": [LIME, PAPER, PAPER, PAPER]}
POOL = range(12, 18)  # drafts an animated stack can show while the loop runs from draft 15 to 17


def axes(n):
    """Draft number to Roboto Flex weight and width: a slow drift. Each axis is a long wave plus a longer, smaller one.
    The four periods (37, 88, 57 and 146 drafts) do not line up, so the pair does not repeat."""
    return (round(620 + 230 * math.sin(0.17 * n + 0.7) + 50 * math.sin(0.071 * n + 1)),
            round(100 + 26 * math.sin(0.11 * n + 1.49) + 8 * math.sin(0.043 * n + 2)))


def fv(n):
    w, d = axes(n)
    return f'"wght" {w}, "wdth" {d}'


def _rgb(h):
    return [int(h[i:i + 2], 16) for i in (1, 3, 5)]


def mix(a, b, t):
    a, b = _rgb(a), _rgb(b)
    return "rgb(" + ",".join(str(round(a[i] + (b[i] - a[i]) * t)) for i in range(3)) + ")"


def fill_at(pal, depth):
    s = STOPS[pal]
    depth = max(0.0, min(len(s) - 1.0, depth))
    i = min(len(s) - 2, int(depth))
    if i == 0:
        return s[0] if depth < .5 else s[1]
    return mix(s[i], s[i + 1], depth - i)


def lstyle(d, cur, keep, pal="light", p=0.0, l=0.0):
    """Static style of the layer for draft d. Mirrors paint() in the inline script."""
    if d <= cur:
        depth = cur - d + l
        return f"--dp:{depth:g};color:{fill_at(pal, depth)};opacity:{max(0.0, min(1.0, keep + 1 - depth)):g}"
    if d == cur + 1 and p > 0:
        clip = "" if p >= 1 else f";clip-path:inset(-40% {(1 - p) * 100:g}% -40% -40%)"
        return f"--dp:{l - 1:g};color:{BLUE if l < .5 else STOPS[pal][0]};opacity:1{clip}"
    return "--dp:0;opacity:0"


def stack(cur, keep=3, text="Revision", cls="", anim=None, pal="light", p=0.0, noz=False, flow=True):
    """The current draft's letters on top of the drafts before it, each at its own weight and width."""
    ds = POOL if anim else range(cur - keep, cur + (2 if p > 0 else 1))
    o = []
    for d in ds:
        w, wd = axes(d)
        c = " cur" if (d == cur and flow and not anim) else ""
        o.append(f'<span class="ly{c}" data-d="{d}" data-w="{w}" data-wd="{wd}" style=\'font-variation-settings:{fv(d)};{lstyle(d, cur, keep, pal, p)}\'>{text}</span>')
    if noz:
        o.append(f'<span class="sz" aria-hidden="true" style=\'font-variation-settings:{fv(cur + 1)}\'>{text}<i class="noz" style="left:{p * 100:g}%;opacity:{1 if p > 0 else 0}"><b>DRAFT {cur + 1} · {round(p * 100)}% LAID</b></i></span>')
    attrs = f' data-tl="{anim}" data-keep="{keep}" data-pal="{pal}"' if anim else ""
    return f'<span class="stk {cls}{" flow" if flow and not anim else ""}"{attrs} role="img" aria-label="{text}, draft {cur}">{"".join(o)}</span>'


def rmark(n, size=120, keep=None, anim=None, pal="light", p=0.0):
    """The R mark: the same pile, one letter wide. Fewer layers at small sizes."""
    if keep is None:
        keep = 3 if size >= 96 else 2 if size >= 28 else 1
    k = " k" if pal == "ink" else ""
    return f'<span class="rm{k}" style="--s:{size}px;--k:{keep / 2:g}">{stack(n, keep, "R", "c", anim, pal, p, flow=False)}</span>'


CSS = '''
@font-face { font-family: "Roboto Flex"; src: url(../fonts/roboto-flex.woff2) format("woff2"); font-weight: 100 1000; font-stretch: 25% 151%; }
@font-face { font-family: "Martian Mono"; src: url(../fonts/martian-mono.woff2) format("woff2"); font-weight: 100 800; font-stretch: 75% 112.5%; }
:root { --ink: #0B0D12; --bed: #F3F5F9; --plate: #FFFFFF; --steel: #5B6474; --rule: #D5DAE3; --lime: #C6FF00; --blue: #155DFC;
  --sans: "Roboto Flex", system-ui, sans-serif; --mono: "Martian Mono", ui-monospace, Menlo, monospace; }
* { box-sizing: border-box; }
html { background: var(--bed); }
body { margin: 0; font-family: var(--sans); color: var(--ink); font-size: 18px; line-height: 1.5; -webkit-font-smoothing: antialiased;
  background-image: linear-gradient(rgba(213,218,227,.55) 1px, transparent 1px), linear-gradient(90deg, rgba(213,218,227,.55) 1px, transparent 1px); background-size: 24px 24px; background-position: -1px -1px; }
h1, h2, h3, p { margin: 0; }
.wrap { max-width: 1248px; margin: 0 auto; padding: 0 48px; }
.mono, .label { font-family: var(--mono); font-stretch: 87.5%; }
.label { font-size: 11.5px; letter-spacing: .1em; text-transform: uppercase; color: var(--steel); display: flex; gap: 14px; align-items: center; height: 48px; }
.label b { color: var(--ink); font-weight: 600; background: var(--lime); padding: 3px 7px 2px; box-shadow: 0 0 0 1px var(--ink); }
.label::after { content: ""; flex: 1; border-top: 1px solid var(--ink); }
.bar { display: flex; justify-content: space-between; align-items: center; height: 96px; }
.shot-hero .bar { display: none; } .shot-hero .wrap { padding-top: 24px; }
.bar nav { display: flex; gap: 30px; font-size: 15px; font-weight: 500; align-items: center; }
.bar nav span:last-child { background: var(--ink); color: var(--plate); padding: 9px 16px; }

/* The pile. Every layer is one draft's letters at that draft's weight and width. --dp is its depth: 0 is current, -1 is being laid. */
.stk { position: relative; display: inline-block; isolation: isolate; --step: .046em; --ax: 0%; --ay: 0%; }
.ly { position: absolute; left: 0; top: 0; white-space: nowrap; line-height: 1; --dp: 0; font-style: normal; font-weight: normal;
  transform: translate(calc(var(--ax) - var(--dp) * var(--step)), calc(var(--ay) + var(--dp) * var(--step)));
  -webkit-text-stroke: var(--sw, .024em) var(--ink); paint-order: stroke fill; }
.stk.flow .ly.cur { position: relative; }
.sz { z-index: 99; position: absolute; left: var(--step); top: calc(-1 * var(--step)); white-space: nowrap; line-height: 1; color: transparent; pointer-events: none; }
.noz { position: absolute; top: -50px; bottom: -4px; width: 2px; margin-left: -1px; background: var(--ink); }
.noz::before { content: ""; position: absolute; left: -9px; top: 0; border: 10px solid transparent; border-top: 16px solid var(--ink); border-bottom: 0; }
.noz::after { content: ""; position: absolute; left: -4px; bottom: -4px; width: 10px; height: 10px; border-radius: 50%; background: var(--blue); box-shadow: 0 0 0 2px var(--ink); }
.noz b { position: absolute; left: 14px; top: -4px; font: 600 10.5px/1 var(--mono); font-stretch: 87.5%; letter-spacing: .08em; white-space: nowrap; background: var(--blue); color: #fff; padding: 5px 7px 4px; }

.wm { display: inline-flex; align-items: center; gap: .3em; font-size: 30px; line-height: 1; }
.wm .stk { --step: max(1.5px, .046em); --sw: max(1px, .03em); }
.wm .rev, .ctr { font-family: var(--mono); font-stretch: 87.5%; font-weight: 600; font-size: .42em; letter-spacing: .04em; border: .12em solid currentColor; padding: .32em .5em .26em; background: var(--plate); }
.bar .wm .stk { width: 138px; height: 1em; }

.hero { background: var(--plate); border: 1px solid var(--ink); padding: 0 56px; position: relative; overflow: hidden; }
.hero .label::after { display: none; }
.zones { display: flex; margin: 0 -56px; border-bottom: 1px solid var(--ink); font: 500 10px/1 var(--mono); font-stretch: 87.5%; color: var(--steel); }
.zones span { flex: 1; text-align: center; padding: 6px 0 5px; border-right: 1px solid var(--ink); } .zones span:last-child { border-right: 0; }
.extrude { position: relative; padding: 62px 0 38px 34px; }
.stk.big { display: block; height: 1em; font-size: 176px; letter-spacing: -.02em; --step: 9px; --sw: 4px; }
.ctr { position: absolute; right: 0; bottom: 38px; font-size: 40px; display: flex; border-width: 4px; }
.od { display: inline-block; height: 1em; line-height: 1; overflow: hidden; }
.od > span { display: block; } .od i { display: block; font-style: normal; height: 1em; }
.readout { font-family: var(--mono); font-stretch: 87.5%; font-size: 11.5px; line-height: 1.35; border: 1.5px solid var(--ink); display: grid; grid-template-columns: 1fr 1fr; background: var(--plate); }
.readout div { padding: 6px 8px 6px; border-bottom: 1px solid var(--ink); font-weight: 600; white-space: nowrap; }
.readout div.l { border-right: 1px solid var(--ink); } .readout .full { grid-column: 1 / 3; } .readout div:last-child { border-bottom: 0; }
.readout div span { display: block; color: var(--steel); text-transform: uppercase; letter-spacing: .08em; font-size: 8.5px; font-weight: 500; margin-bottom: 2px; }
.readout .now { background: var(--lime); } .readout .now span { color: var(--ink); }
.readout .now.lay { background: var(--blue); color: #fff; } .readout .now.lay span { color: #fff; }
.path { display: block; width: 100%; height: 22px; }
.lower { display: grid; grid-template-columns: 1fr 300px; gap: 24px; align-items: end; }
.hero h1 { font-size: 60px; font-weight: 800; font-stretch: 112%; letter-spacing: -.025em; line-height: 1; margin-top: 18px; }
.hero .sub { font-size: 22px; line-height: 1.4; max-width: 30em; margin-top: 14px; font-weight: 500; }
.hero .sub2 { font-size: 16px; max-width: 39em; margin-top: 6px; color: #2a2f3a; }
.cta { display: flex; gap: 12px; margin-top: 20px; }
.btn { font-size: 16px; font-weight: 700; padding: 12px 22px; border: 1.5px solid var(--ink); display: inline-flex; gap: 8px; align-items: center; background: var(--plate); }
.btn.k { background: var(--ink); color: var(--plate); }
.btn.l { background: var(--lime); }
.btn.b { border-color: var(--blue); box-shadow: inset 0 0 0 1.5px var(--blue); }
.strata { margin: 30px -56px 0; border-top: 1px solid var(--ink); display: grid; grid-template-columns: repeat(17, 1fr); align-items: end; height: 112px; font-family: var(--mono); font-stretch: 87.5%; font-size: 11px; }
.strata div { border-right: 1px solid var(--plate); background: var(--ink); color: var(--plate); padding: 6px 0 7px 8px; display: flex; align-items: flex-end; font-weight: 600; }
.strata .nxt { box-shadow: inset 0 0 0 1px var(--steel); }

section { padding: 96px 0 0; }
h2 { font-size: 54px; font-weight: 800; font-stretch: 106%; letter-spacing: -.025em; line-height: 1.04; margin-top: 22px; max-width: 18em; display: table; background: var(--bed); padding-right: 16px; }
.note { font-size: 18px; max-width: 40em; margin-top: 14px; color: #2a2f3a; display: table; background: var(--bed); }
.cols { display: grid; gap: 24px; margin-top: 34px; }
.panel { background: var(--plate); border: 1px solid var(--ink); position: relative; }
.cap { font-family: var(--mono); font-stretch: 87.5%; font-size: 10.5px; letter-spacing: .08em; text-transform: uppercase; color: var(--steel); }

.rm { position: relative; display: inline-block; width: var(--s); height: var(--s); border-radius: 22%; background: var(--plate); border: max(1.5px, calc(var(--s) * .014)) solid var(--ink); overflow: hidden; flex: none; vertical-align: middle; }
.rm.k { background: var(--ink); }
.rm .stk { position: absolute; inset: 0; display: block; font-size: calc(var(--s) * .7); --step: max(1.5px, .07em); --sw: max(1px, .04em); --ax: -50%; --ay: -50%; --nx: calc(var(--step) * var(--k)); }
.rm .ly { left: calc(50% + var(--nx)); top: calc(50% - var(--nx)); }
.marks { grid-template-columns: 300px 1fr; }
.tile { min-height: 300px; display: grid; place-items: center; }
.tile .cap { position: absolute; left: 16px; right: 16px; bottom: 12px; }
.tile .wm { font-size: 104px; margin: 0 0 20px 20px; gap: .5em; }  /* the older, wider drafts stick out to the right; the box clears them */
.run6 { grid-template-columns: repeat(6, 1fr); margin-top: 24px; }
.run6 .panel { padding: 22px 0 16px; text-align: center; }
.run6 .rm { display: block; margin: 0 auto 14px; }
.run6 b { font-family: var(--mono); font-stretch: 87.5%; font-size: 14px; font-weight: 600; display: block; }
.run6 .nxt { border: 1.5px dashed var(--blue); background: none; }

.swatches { grid-template-columns: 1.3fr 1fr 1fr 1fr 1fr 1.5fr 1.5fr; gap: 0; border: 1px solid var(--ink); }
.sw { height: 230px; padding: 16px; display: flex; flex-direction: column; justify-content: flex-end; font-family: var(--mono); font-stretch: 87.5%; font-size: 11.5px; line-height: 1.55; }
.sw b { font-family: var(--sans); font-weight: 800; font-stretch: 106%; font-size: 19px; display: block; letter-spacing: -.01em; }

.type { grid-template-columns: 1.35fr 1fr; align-items: start; }
.spec { padding: 32px 36px 28px; min-width: 0; overflow: hidden; }
.spec .rows div { font-size: 54px; line-height: 1.14; white-space: nowrap; letter-spacing: -.02em; display: flex; align-items: baseline; gap: 16px; }
.spec .rows small { font: 600 10.5px/1 var(--mono); font-stretch: 87.5%; letter-spacing: .06em; color: var(--steel); width: 30px; flex: none; }
.spec p.body { margin-top: 18px; max-width: 31em; font-size: 19px; }
.spec .cap { margin-top: 20px; line-height: 1.6; }
.spec pre { font-family: var(--mono); font-stretch: 87.5%; font-size: 14px; line-height: 1.8; margin: 0; }
.spec pre b { background: var(--lime); font-weight: 600; padding: 1px 4px; }
.spec .mbig { font-family: var(--mono); font-size: 62px; font-weight: 700; font-stretch: 75%; letter-spacing: -.02em; line-height: 1; margin-bottom: 18px; }

.stage { grid-template-columns: 1.65fr 1fr; align-items: start; }
.surface { border: 1px solid var(--ink); }
APPCSS
.ov { position: absolute; inset: 38px 0 0; background: rgba(21,93,252,.04); pointer-events: none; }
.fid { position: absolute; width: 22px; height: 22px; border: 1.5px solid var(--blue); border-radius: 50%; }
.fid::before, .fid::after { content: ""; position: absolute; background: var(--blue); }
.fid::before { left: 50%; top: -7px; bottom: -7px; width: 1.5px; margin-left: -.75px; }
.fid::after { top: 50%; left: -7px; right: -7px; height: 1.5px; margin-top: -.75px; }
.ring { position: absolute; inset: -7px -10px; border: 2px solid var(--blue); box-shadow: 0 0 0 3px rgba(255,255,255,.9), 0 0 0 4.5px var(--blue), 0 0 0 7.5px rgba(255,255,255,.9), 0 0 0 8.5px rgba(21,93,252,.5); }
.run .ring { inset: -5px; }
.tag { position: absolute; left: -10px; top: -33px; font: 600 11px/1 var(--mono); font-stretch: 87.5%; background: var(--lime); color: var(--ink); border: 1.5px solid var(--ink); padding: 5px 6px 4px; letter-spacing: .02em; white-space: nowrap; }
.bub { position: absolute; left: -12px; top: 42px; background: var(--ink); color: #fff; padding: 11px 14px 13px; width: 262px; font: 400 14.5px/1.35 var(--sans); text-align: left; z-index: 2; }
.bub small { display: block; font: 500 10px/1.4 var(--mono); font-stretch: 87.5%; letter-spacing: .05em; color: var(--lime); margin-bottom: 4px; text-transform: uppercase; }
.tools { position: absolute; left: 50%; bottom: 20px; transform: translateX(-50%); background: var(--plate); border: 1.5px solid var(--ink); padding: 4px; display: flex; gap: 2px; font: 700 14px/1.4 var(--sans); white-space: nowrap; box-shadow: 4px 4px 0 var(--ink); }
.tools span { padding: 8px 13px; }
.tools .on { background: var(--ink); color: #fff; }
.tools .send { background: var(--lime); color: var(--ink); box-shadow: inset 0 0 0 1.5px var(--ink); }

.card header { display: flex; justify-content: space-between; align-items: center; padding: 11px 18px 10px; border-bottom: 1px solid var(--ink); font-family: var(--mono); font-stretch: 87.5%; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; background: var(--lime); font-weight: 600; }
.card header.lay { background: var(--blue); color: #fff; }
.card .in { padding: 22px 20px 20px; }
.card h3 { font-size: 36px; font-weight: 800; font-stretch: 100%; letter-spacing: -.025em; line-height: 1.04; min-height: 2.08em; }
.card p { margin-top: 12px; font-size: 16px; color: #2a2f3a; }
.ba { margin-top: 16px; display: grid; grid-template-columns: 1fr 1fr; font-family: var(--mono); font-stretch: 87.5%; font-size: 15px; border: 1px solid var(--ink); }
.ba div { padding: 9px 12px 10px; }
.ba small { display: block; font-size: 10px; color: var(--steel); letter-spacing: .08em; margin-bottom: 2px; }
.ba .to { border-left: 1px solid var(--ink); background: var(--lime); font-weight: 700; } .ba .to small { color: var(--ink); }
.acts { display: flex; gap: 10px; margin-top: 18px; }
.acts .btn { flex: 1; justify-content: center; }
.log { margin-top: 18px; font-size: 15.5px; background: var(--bed); }
.log div { display: grid; grid-template-columns: 62px 1fr; gap: 12px; padding: 10px 0; border-top: 1px solid var(--rule); }
.log b { font-family: var(--mono); font-stretch: 87.5%; font-weight: 600; font-size: 11.5px; padding-top: 4px; }
.slabs { display: block; height: 62px; margin: 30px 0 30px 12px; --step: 10px; font-family: var(--mono); font-stretch: 87.5%; font-size: 15px; font-weight: 700; }
.slabs .ly { right: 0; height: 62px; padding: 9px 12px 0; border: 1.5px solid var(--ink); -webkit-text-stroke: 0; line-height: 1.5; font-variation-settings: normal; }
.slabs small { display: block; font-size: 10px; font-weight: 500; letter-spacing: .08em; line-height: 1.3; margin-bottom: 1px; }

.stamp { display: inline-block; font: 700 10.5px/1 var(--mono); font-stretch: 87.5%; letter-spacing: .1em; text-transform: uppercase; border: 2px solid currentColor; padding: 5px 7px 4px; transform: rotate(-4deg); }
.dr { position: relative; border-right: 1px solid var(--ink); display: flex; flex-direction: column; }
.dr .stamp { position: absolute; right: 12px; top: 70px; color: var(--ink); background: rgba(255,255,255,.92); }
.dr.cur .stamp { background: var(--lime); border-color: var(--ink); transform: rotate(3deg); }
.drafts { grid-template-columns: repeat(5, 1fr); gap: 0; border: 1px solid var(--ink); background: var(--plate); }
.dr:last-child { border-right: 0; }
.dr header { display: flex; justify-content: space-between; align-items: center; padding: 10px 12px 10px 16px; border-bottom: 1px solid var(--ink); }
.dr header b { font-family: var(--mono); font-stretch: 87.5%; font-size: 15px; font-weight: 700; }
.dr svg.th { display: block; width: 100%; height: auto; border-bottom: 1px solid var(--ink); }
.dr .in { padding: 14px 16px 16px; flex: 1; }
.dr p { font-size: 17px; font-weight: 600; line-height: 1.3; min-height: 3.9em; }
.dr .cap { display: flex; justify-content: space-between; border-top: 1px solid var(--rule); padding-top: 9px; margin-top: 10px; gap: 8px; }
.dr.cur header { background: var(--lime); }
.dr .cap b { color: var(--ink); font-weight: 600; }

.vocab { margin-top: 34px; display: grid; grid-template-columns: repeat(4, 1fr); border: 1px solid var(--ink); background: var(--plate); }
.vocab div { padding: 20px 22px 22px; border-right: 1px solid var(--rule); border-bottom: 1px solid var(--rule); }
.vocab div:nth-child(4n) { border-right: 0; } .vocab div:nth-last-child(-n+4) { border-bottom: 0; }
.vocab s { font-family: var(--mono); font-stretch: 87.5%; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--steel); }
.vocab b { display: block; font-size: 33px; font-weight: 800; font-stretch: 106%; letter-spacing: -.025em; line-height: 1.1; margin-top: 6px; }
.vocab span { display: block; font-size: 15px; line-height: 1.35; margin-top: 7px; color: #2a2f3a; }
.vocab .hi { background: var(--lime); } .vocab .hi s, .vocab .hi span { color: var(--ink); }

.sup { grid-template-columns: 1fr 420px; align-items: start; }
.supspec { padding: 28px 32px 30px; }
.supspec .name { font-size: 96px; font-weight: 900; font-stretch: 110%; letter-spacing: -.03em; line-height: 1; }
.supspec dl { margin: 22px 0 0; display: grid; grid-template-columns: 110px 1fr; gap: 12px 16px; font-size: 16.5px; line-height: 1.42; }
.supspec dt { font: 600 10.5px/1.9 var(--mono); font-stretch: 87.5%; letter-spacing: .08em; text-transform: uppercase; color: var(--steel); }
.supspec dd { margin: 0; }
.supspec svg { display: block; width: 100%; height: auto; margin-top: 26px; }
#markdemo { display: flex; align-items: flex-end; gap: 40px; padding: 34px 40px 30px; }
#markdemo figure { margin: 0; display: flex; flex-direction: column; gap: 12px; align-items: flex-start; }
#markdemo figcaption { font-family: var(--mono); font-stretch: 87.5%; font-size: 10.5px; letter-spacing: .08em; text-transform: uppercase; color: var(--steel); white-space: nowrap; }
.loader { display: flex; align-items: center; gap: 14px; border: 1.5px solid var(--ink); padding: 12px 18px 12px 12px; position: relative; min-width: 330px; background: var(--plate); }
.loader span.t { font: 600 12px/1 var(--mono); font-stretch: 87.5%; letter-spacing: .06em; white-space: nowrap; }
.loader .bar2 { position: absolute; left: 0; bottom: 0; height: 4px; background: var(--blue); }
.motion { grid-template-columns: repeat(3, 1fr); }
.mo { padding: 18px 20px 22px; }
.mo svg { width: 100%; height: 104px; display: block; margin-bottom: 10px; }
.mo b { font-weight: 800; font-stretch: 106%; font-size: 20px; display: block; letter-spacing: -.02em; }
.mo span { font-size: 15px; line-height: 1.38; color: #2a2f3a; display: block; margin-top: 4px; }
footer { margin-top: 96px; padding: 0 0 40px; font-family: var(--mono); font-stretch: 87.5%; font-size: 11px; letter-spacing: .03em; color: var(--steel); display: flex; justify-content: space-between; gap: 24px; }
footer span { background: var(--bed); }
'''

# Supersede. One function of time. Every animated element on the page is painted from render(t), so a frame is exact.
JS = r'''
(() => {
const q = new URLSearchParams(location.search);
if (q.get("shot") === "hero") document.documentElement.classList.add("shot-hero");
const B = 15;
// head: hold before the first draft. per: seconds per draft. n: drafts per loop. home: the return. k: time scale of lay and drop.
const TL = { hero: { head: .4, per: 3, n: 2, home: .8, k: 1 }, card: { head: .4, per: 6, n: 1, home: .8, k: 1 }, fast: { head: 0, per: 1.6, n: 2, home: .4, k: .5 } };
const PAL = { light: ["#C6FF00", "#0B0D12", "#5B6474", "#D5DAE3"], ink: ["#C6FF00", "#5B6474", "#343A46", "#1D212A"], slab: ["#C6FF00", "#FFFFFF", "#FFFFFF", "#FFFFFF"] };
const BLUE = "#155DFC", INK = "#0B0D12", GREY = "#5B6474";
const cl = (x) => Math.max(0, Math.min(1, x)), ez = (x) => x * x * (3 - 2 * x), out = (x) => 1 - Math.pow(1 - x, 3);
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => { a = rgb(a); b = rgb(b); return "rgb(" + a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(",") + ")"; };
// Lime and blue never blend with a neighbour: they switch at the midpoint of the drop. The neutrals below them fade.
const snap = (a, b, t) => (t < .5 ? a : b);
const fillAt = (s, d) => { d = Math.max(0, Math.min(s.length - 1, d)); const i = Math.min(s.length - 2, Math.floor(d)); return i === 0 ? snap(s[0], s[1], d) : mix(s[i], s[i + 1], d - i); };

// Time to state. cur: the current draft. p: how much of draft cur+1 is laid, 0 to 1. l: how far the pile has dropped, 0 to 1.
// m: how far the new layer has settled from draft cur's weight and width to its own, 0 to 1.
function state(t, T) {
  const fw = T.head + T.per * T.n, L = fw + T.home;
  let u = ((t % L) + L) % L;
  if (u > fw) u = fw * (1 - ez((u - fw) / T.home));           // home: the same frames, backwards
  const a = u - T.head;
  if (a <= 0) return { cur: B, p: 0, l: 0, m: 0 };
  const i = Math.min(T.n - 1, Math.floor(a / T.per)), x = a - i * T.per, k = T.k;
  return { cur: B + i, p: cl((x - .2 * k) / (1.5 * k)), l: out(cl((x - 1.75 * k) / (.45 * k))), m: ez(cl((x - 1.75 * k) / (.9 * k))) };
}

// The nozzle cools what it passes. The twin is the current draft again, in the colour below lime, shown only behind the nozzle,
// so blue is never laid on lime and the two words stay apart in any still.
function cool(o, s) {
  const tw = o.tw, cur = o.layers.find((L) => L.d === s.cur), nx = o.layers.find((L) => L.d === s.cur + 1);
  if (!(s.p > 0 && s.l < .5) || !cur || !nx) { tw.style.opacity = 0; return; }
  tw.style.fontVariationSettings = cur.el.style.fontVariationSettings;
  tw.style.setProperty("--dp", s.l); tw.style.zIndex = 2 * s.cur + 1; tw.style.color = o.pal[1]; tw.style.opacity = 1;
  const b = s.p * nx.el.offsetWidth + nx.el.getBoundingClientRect().left - cur.el.getBoundingClientRect().left;
  tw.style.clipPath = "inset(-40% " + Math.max(0, cur.el.offsetWidth - b) + "px -40% -40%)";
}

// The layer being laid starts as a copy of the current draft and settles to its own setting, so draft n becomes n + 1.
const lerpAx = (c, m) => { const a = ax[c], b = ax[c + 1]; return [+a[0] + (b[0] - a[0]) * m, +a[1] + (b[1] - a[1]) * m]; };
const fvs = (c, m) => { const v = lerpAx(c, m); return '"wght" ' + v[0] + ', "wdth" ' + v[1]; };

function paint(el, d, s, o) {
  let depth = 0, vis = 0, fill = null, clip = "none";
  if (d <= s.cur) { depth = s.cur - d + s.l; vis = cl(o.keep + 1 - depth); fill = fillAt(o.pal, depth); }
  else if (d === s.cur + 1 && s.p > 0) { depth = s.l - 1; vis = 1; fill = snap(BLUE, o.pal[0], s.l); if (s.p < 1) clip = "inset(-40% " + (1 - s.p) * 100 + "% -40% -40%)"; }
  el.style.setProperty("--dp", depth);
  if (!o.slab && ax[d]) el.style.fontVariationSettings = d === s.cur + 1 ? fvs(s.cur, s.m) : ax[d][2];
  el.style.zIndex = 2 * d;
  el.style.opacity = vis;
  el.style.clipPath = clip;
  if (!fill) return;
  if (o.slab) { el.style.background = fill; el.style.color = d > s.cur ? snap("#FFFFFF", INK, s.l) : snap(INK, GREY, cl(depth)); }
  else el.style.color = fill;
}

const stacks = [...document.querySelectorAll(".stk[data-tl]")].map((el) => ({
  tl: el.dataset.tl, keep: +el.dataset.keep, pal: PAL[el.dataset.pal], slab: el.dataset.pal === "slab",
  layers: [...el.querySelectorAll(".ly")].map((e) => ({ el: e, d: +e.dataset.d })), sz: el.querySelector(".sz"), noz: el.querySelector(".noz"),
}));
for (const o of stacks) if (!o.slab) { o.tw = o.layers[0].el.cloneNode(true); o.tw.removeAttribute("data-d"); o.tw.style.opacity = 0; o.layers[0].el.parentNode.append(o.tw); }
const ax = {};
document.querySelectorAll(".stk.big .ly").forEach((e) => { ax[e.dataset.d] = [e.dataset.w, e.dataset.wd, e.style.fontVariationSettings]; });
const texts = [...document.querySelectorAll("[data-txt]")], ods = [...document.querySelectorAll(".od")];
const cols = [...document.querySelectorAll(".strata [data-d]")], go = document.querySelector(".path .go");
const hz = document.querySelector(".stk.big .sz");
const fades = [...document.querySelectorAll("[data-on]")], bars = [...document.querySelectorAll("[data-bar]")];

const TXT = {
  nav: (s, v) => "D" + v.shown,
  sheet: (s, v) => v.shown + " OF \u221E",
  axes: (s, v) => { const a = lerpAx(s.cur, s.m); return "WGHT " + Math.round(a[0]) + " \u00B7 WDTH " + Math.round(a[1]); },
  rev: (s, v) => v.laying ? "D" + (s.cur + 1) + " \u00B7 " + v.pct + "% LAID" : "D" + v.shown + " \u00B7 CURRENT DRAFT",
  loader: (s, v) => v.laying ? "LAYING DRAFT " + (s.cur + 1) + " \u00B7 " + String(v.pct).padStart(2, "0") + "%" : "DRAFT " + v.shown + " IS CURRENT",
  cardhead: (s, v) => v.landed ? "D16 \u00B7 ready" : "D16 \u00B7 " + v.pct + "% laid",
  cardh3: (s, v) => v.landed ? "Draft 16 is ready. Keep or revise again?" : "Draft 16 is being laid.",
};

function render(t) {
  const S = {}, V = {};
  for (const k in TL) { const s = S[k] = state(t, TL[k]); V[k] = { shown: s.l >= .5 ? s.cur + 1 : s.cur, laying: s.p > 0 && s.l < .5, landed: s.l >= .5, pct: Math.round(s.p * 100) }; }
  for (const o of stacks) {
    const s = S[o.tl];
    for (const L of o.layers) paint(L.el, L.d, s, o);
    if (o.tw) cool(o, s);
    if (o.sz) {
      o.sz.style.fontVariationSettings = fvs(s.cur, s.m);
      o.noz.style.left = s.p * 100 + "%";
      o.noz.style.opacity = cl(s.p * 40) * (s.l > 0 ? 0 : 1);
      o.noz.firstElementChild.textContent = "DRAFT " + (s.cur + 1) + " \u00B7 " + V[o.tl].pct + "% LAID";
    }
  }
  for (const e of texts) { const k = e.dataset.tl || "hero", v = TXT[e.dataset.txt](S[k], V[k]); if (e.textContent !== v) e.textContent = v; if (e.dataset.lay) e.closest(e.dataset.lay).classList.toggle("lay", V[k].laying); }
  for (const e of ods) { const s = S.hero, a = e.firstElementChild; a.children[0].textContent = s.cur; a.children[1].textContent = s.cur + 1; a.style.transform = "translateY(" + -ez(cl((s.l - .3) / .4)) + "em)"; }
  for (const e of fades) { e.style.opacity = .25 + .75 * S[e.dataset.on].l; }
  for (const e of bars) { const s = S[e.dataset.bar]; e.style.width = (s.l > 0 ? 100 : s.p * 100) + "%"; e.style.background = snap(BLUE, "#C6FF00", s.l); }
  const s = S.hero;
  for (const e of cols) {
    const d = +e.dataset.d;
    if (d <= s.cur) { const dp = cl(s.cur - d + s.l); e.style.background = snap("#C6FF00", INK, dp); e.style.color = snap(INK, "#FFFFFF", dp); e.style.boxShadow = "none"; }
    else if (d === s.cur + 1) { const c = snap(BLUE, "#C6FF00", s.l); e.style.background = "linear-gradient(to top, " + c + " " + s.p * 100 + "%, transparent 0)"; e.style.color = s.p > .2 ? snap("#FFFFFF", INK, s.l) : GREY; e.style.boxShadow = s.l > 0 ? "none" : "inset 0 0 0 1px " + GREY; }
    else { e.style.background = "none"; e.style.color = GREY; e.style.boxShadow = "inset 0 0 0 1px " + GREY; }
  }
  if (go && hz) { go.style.strokeDashoffset = -(27 + s.p * hz.offsetWidth); go.style.opacity = s.l > 0 ? 0 : 1; }   // the head, seen on its rail
}
window.__rev = render;
window.__revLoop = TL.hero.head + TL.hero.per * TL.hero.n + TL.hero.home;

const STILL = 1.545;                                            // draft 16, 63% laid
const start = () => {
  if (q.has("t")) return render(+q.get("t"));                   // one exact frame
  if (q.has("still") || matchMedia("(prefers-reduced-motion: reduce)").matches) return render(STILL);  // reduced motion holds one frame
  const t0 = performance.now();
  (function frame() { render((performance.now() - t0) / 1000); requestAnimationFrame(frame); })();
};
document.fonts.ready.then(start);
return;
})();
'''


def build():
    css = CSS.replace("APPCSS", APP_CSS.replace("padding: 30px 36px 150px", "padding: 48px 36px 150px").replace("margin: 0 0 4px; letter-spacing: 0", "margin: 0 0 14px; letter-spacing: 0"))
    P = 0  # the markup is the pile at draft 15; the script paints the part-laid still

    def col(i):
        h = 16 + i * 5.5
        if i <= 14:
            return f'<div data-d="{i}" style="height:{h:g}px">{i:02d}</div>'
        if i == 15:
            return f'<div data-d="15" style="height:{h:g}px;background:{LIME};color:{INK}">15</div>'
        bg = f"background:none;color:{GREY}"
        return f'<div class="nxt" data-d="{i}" style="height:{h:g}px;{bg}">{i}</div>'
    strata = "".join(col(i) for i in range(1, 18))

    run = "".join(f'<div class="panel{" nxt" if n == 16 else ""}">{rmark(n, 104)}<b>D{n}</b><span class="cap">wght {axes(n)[0]} · wdth {axes(n)[1]}</span></div>' for n in range(11, 17))
    rows = "".join(f'<div><small>D{n}</small><span style=\'font-variation-settings:{fv(n)}\'>Keep or revise</span></div>' for n in range(12, 16))

    t1 = '<i class="ring"></i><b class="tag" style="left:calc(100% + 18px); top:1px">14.1</b><span class="bub"><small>14.1 · A. Lovelace · td.result</small>The sign is wrong. B7 should be −1/30.</span>'
    t2 = '<i class="ring"></i><b class="tag">14.2</b>'
    t3 = '<i class="ring"></i><b class="tag" style="left:auto; right:-10px">14.3</b>'

    drafts = ""
    for n, what, revs, state in DRAFTS:
        drafts += f'''<div class="dr{" cur" if n == 15 else ""}"><header><b>DRAFT {n}</b>{rmark(n, 40)}</header>
<svg class="th" viewBox="0 0 200 130">{thumb(n, INK, "#B4BCC9", BLUE, "#FFFFFF")}</svg>
<span class="stamp">{"Current draft" if n == 15 else f"Superseded by D{n+1}"}</span>
<div class="in"><p>{what}</p><div class="cap"><b>{revs}</b><span>{state}</span></div></div></div>'''

    vocab = "".join(f'<div{" class=hi" if b == "Keep" else ""}><s>{a}</s><b>{b}</b><span>{c}</span></div>' for a, b, c in VOCAB)
    w15, d15 = axes(15)

    slabs = (f'<span class="stk slabs" data-tl="card" data-keep="1" data-pal="slab">'
             f'<span class="ly" data-d="15" style="--dp:1;background:{PAPER};color:{GREY}"><small>DRAFT 15</small>Numbers of Bernoulli</span>'
             f'<span class="ly" data-d="16" style="--dp:0;background:{LIME};color:{INK}"><small>DRAFT 16</small>Bernoulli numbers</span></span>')

    body = f'''<div class="wrap">
  <div class="bar">
    <span class="wm">{stack(15, 2, anim="hero")}<span class="rev" data-txt="nav">D15</span></span>
    <nav><span>How a draft is made</span><span>For iterators</span><span>Docs</span><span>Mark a draft</span></nav>
  </div>

  <div class="hero">
    <div class="zones"><span>8</span><span>7</span><span>6</span><span>5</span><span>4</span><span>3</span><span>2</span><span>1</span></div>
    <p class="label"><b>Chosen</b> Revision · Toolpath, in Tween's colours · revision.fyi · do not scale from this drawing</p>
    <div class="extrude">
      {stack(15, 3, cls="big", anim="hero", p=P, noz=True)}
      <span class="ctr" aria-label="Draft 15">D<span class="od"><span><i>15</i><i>16</i></span></span></span>
    </div>
    <svg class="path" viewBox="0 0 1152 22" preserveAspectRatio="none"><path d="M0 11h1152" stroke="{RULE}" stroke-width="1.5"/><path class="go" d="M0 11h1152" stroke="{BLUE}" stroke-width="5" stroke-dasharray="14 1138" stroke-dashoffset="-27" style="opacity:0"/></svg>
    <div class="lower"><div>
    <h1>Design is never done.</h1>
    <p class="sub">{POSITION}</p>
    <p class="sub2">Revision puts a marking tool on any live build: web, iOS, macOS or Android. A coding agent, the iterator, reads each revision over MCP and lays down the next draft. Whoever made the revision looks at it and says keep, or revise again.</p>
    <div class="cta"><span class="btn k">Mark a draft</span><span class="btn">Connect an iterator</span></div>
    </div>
      <div class="readout">
        <div class="full"><span>Title</span>REVISION</div>
        <div class="l"><span>Dwg no.</span>revision.fyi</div>
        <div><span>Sheet</span><b data-txt="sheet">15 OF ∞</b></div>
        <div class="l"><span>Drawn</span>THE ITERATOR</div>
        <div><span>Marked</span>A. LOVELACE</div>
        <div class="l"><span>Approved</span>C. BABBAGE</div>
        <div><span>Set in</span><b data-txt="axes">WGHT {w15} · WDTH {d15}</b></div>
        <div class="full"><span>Finish</span>NONE SPECIFIED. SEE NEXT DRAFT.</div>
        <div class="full now"><span>Rev</span><b data-txt="rev" data-lay=".now">D15 · CURRENT DRAFT</b></div>
      </div>
    </div>
    <div class="strata">{strata}</div>
  </div>

<section>
  <p class="label"><b>01</b> The mark</p>
  <h2>The logo sits on a pile of its own old drafts.</h2>
  <p class="note">The wordmark is Roboto Flex, and its weight and width drift with the draft number: a little each draft, a long way over many. Draft 16 is a touch lighter and narrower than draft 15, and you would need both in front of you to tell. The drafts before it stay underneath as solid layers, each one step down and to the left, each still at the weight and width it had when it was current. Three earlier drafts show. The top layer is lime. Below it the layers cool: ink, grey, rule. The fifth is gone. The R mark is the same pile, one letter wide. The draft number sits beside the wordmark in a box, as a revision block sits on a circuit board.</p>
  <div class="cols marks">
    <div class="panel tile">{rmark(15, 196)}<span class="cap">App icon, draft 15</span></div>
    <div class="panel tile"><span class="wm">{stack(15, 3)}<span class="rev">D15</span></span><span class="cap">Wordmark at draft 15 · Roboto Flex, wght {w15}, wdth {d15} · drafts 14, 13 and 12 beneath, at their own settings</span></div>
  </div>
  <div class="cols run6">{run}</div>
</section>

<section>
  <p class="label"><b>02</b> Palette</p>
  <h2>Blue is being laid. Lime has landed. Ink has cooled.</h2>
  <div class="cols swatches">
    <div class="sw" style="background:#0B0D12;color:#fff"><b>Ink</b>#0B0D12<br>text, outlines, the draft before</div>
    <div class="sw" style="background:#FFFFFF"><b>Paper</b>#FFFFFF<br>sheets, panels</div>
    <div class="sw" style="background:#F3F5F9"><b>Ground</b>#F3F5F9<br>the bed</div>
    <div class="sw" style="background:#D5DAE3"><b>Rule</b>#D5DAE3<br>hairlines, the oldest layer</div>
    <div class="sw" style="background:#5B6474;color:#fff"><b>Grey</b>#5B6474<br>captions, two drafts back</div>
    <div class="sw" style="background:#155DFC;color:#fff"><b>Blue</b>#155DFC<br>the iterator at work: the layer being laid, traces, what a draft changed, Revise again</div>
    <div class="sw" style="background:#C6FF00"><b>Lime</b>#C6FF00<br>the current draft, and the author's side: revision tags, Keep</div>
  </div>
  <p class="note">Toolpath had one orange doing two jobs. Here they are split. Blue is the iterator's: the nozzle's line, the part-laid layer, the traces round a marked element. Lime is the author's: the draft on top, the revision tags, Keep and Send. Lime is only ever a fill with ink on it or round it, because lime text on white paper cannot be read. There is no red, so nothing on the sheet reads as an error.</p>
</section>

<section>
  <p class="label"><b>03</b> Type</p>
  <h2>Roboto Flex, nudged on every draft. Martian Mono for the numbers.</h2>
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
wght       {axes(14)[0]} → {w15}
wdth       {axes(14)[1]} → {d15}
answer     keep | revise again</pre>
      <p class="cap">Martian Mono · Evil Martians · SIL OFL 1.1 · variable weight and width · draft blocks, addresses, code</p>
    </div>
  </div>
</section>

<section>
  <p class="label"><b>04</b> The capture overlay</p>
  <h2>Trace what you mean. It gets an address.</h2>
  <p class="note">The overlay traces each element with blue perimeter lines, the way a toolpath outlines a part before filling it. Four registration marks pin the corners of the screen. Every revision gets a lime tag with its address: 14.1 is the first revision on draft 14.</p>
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
          <p>You made revision 14.1 on draft 14: "The sign is wrong. B7 should be −1/30."</p>
          <div class="ba"><div><small>DRAFT 14</small>1/30</div><div class="to"><small>DRAFT 15</small>−1/30</div></div>
          <div class="acts"><span class="btn l">Keep</span><span class="btn b">Revise again</span></div>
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
  <p class="note">Old drafts are kept, the way a drawing keeps its revision table. Each one shows what it changed in blue and carries its own mark. There is no FINAL stamp. Nobody ordered one.</p>
  <div class="cols drafts">{drafts}</div>
</section>

<section>
  <p class="label"><b>06</b> Vocabulary</p>
  <h2>Eight words from the tracker, struck out and replaced.</h2>
  <div class="vocab">{vocab}</div>
</section>

<section>
  <p class="label"><b>07</b> Motion</p>
  <h2>Draft 16 is laid on top. Draft 15 is superseded.</h2>
  <p class="note">There is one animation, used in four places: the wordmark, the mark down to 16 pixels, the loading indicator, and the prompt that tells an author their draft is ready. With reduced motion on, it holds one frame: draft 16, part laid.</p>
  <div class="cols sup">
    <div class="panel supspec">
      <div class="name">Supersede</div>
      <dl>
        <dt>Duration</dt><dd>3.0 s per draft: 1.5 s to lay, 0.45 s to drop, 0.9 s to settle, starting with the drop. The hero loop is two drafts and a 0.8 s return: 7.2 s.</dd>
        <dt>Easing</dt><dd>The nozzle moves at one speed, as a print head does. The drop eases out, cubic. The settle eases in and out. The return plays the same frames backwards.</dd>
        <dt>What moves</dt><dd>A nozzle crosses once, left to right, and lays a blue copy of the current draft one step above the pile. Then the pile drops one step and the new layer settles from the old weight and width to its own, so draft 15 is seen to become draft 16. It turns lime, each older layer takes the colour below it, the fourth fades, and the counter ticks.</dd>
      </dl>
      <svg viewBox="0 0 600 100" role="img" aria-label="Timing of one draft: lay from 0.2 to 1.7 seconds, drop from 1.75 to 2.2, settle from 1.75 to 2.65, hold to 3.0">
        <path d="M0 78.5h600" stroke="{INK}"/><g font-family="Martian Mono" font-size="9" fill="{GREY}" letter-spacing=".06em"><text x="0" y="97">0 S</text><text x="196" y="97">1.0</text><text x="396" y="97">2.0</text><text x="578" y="97">3.0</text></g>
        <g stroke="{INK}"><path d="M0.5 72v12M200 74v8M400 74v8M599.5 72v12"/></g>
        <rect x="40" y="22" width="300" height="22" fill="{BLUE}"/><rect x="350" y="22" width="90" height="22" fill="{LIME}" stroke="{INK}"/><rect x="350" y="48" width="180" height="22" fill="{INK}"/><rect x="530.5" y="22.5" width="69" height="47" fill="none" stroke="{INK}" stroke-dasharray="3 3"/>
        <g font-family="Martian Mono" font-size="9.5" font-weight="600" letter-spacing=".08em"><text x="48" y="37" fill="#fff">LAY</text><text x="358" y="37" fill="{INK}">DROP</text><text x="358" y="63" fill="#fff">SETTLE</text><text x="539" y="50" fill="{INK}">HOLD</text></g>
        <text x="0" y="12" font-family="Martian Mono" font-size="9" fill="{GREY}" letter-spacing=".06em">ONE DRAFT</text>
      </svg>
    </div>
    <div class="panel card">
      <header><span data-txt="cardhead" data-tl="card" data-lay="header">D16 · ready</span><span>after 14.3</span></header>
      <div class="in">
        <h3 data-txt="cardh3" data-tl="card">Draft 16 is ready. Keep or revise again?</h3>
        <p>You made revision 14.3 on draft 14: "Call them Bernoulli numbers."</p>
        {slabs}
        <div class="acts" data-on="card"><span class="btn l">Keep</span><span class="btn b">Revise again</span></div>
      </div>
    </div>
  </div>
  <div class="cols" style="margin-top:24px">
    <div class="panel" id="markdemo">
      <figure>{rmark(15, 168, anim="hero", p=P)}<figcaption>App icon · 3 earlier drafts</figcaption></figure>
      <figure>{rmark(15, 64, 2, anim="hero", p=P)}<figcaption>64 px · 2</figcaption></figure>
      <figure>{rmark(15, 32, anim="hero", p=P)}<figcaption>32 px · 2</figcaption></figure>
      <figure>{rmark(15, 16, anim="hero", p=P)}<figcaption>16 px · 1</figcaption></figure>
      <figure>{rmark(15, 64, 2, anim="hero", pal="ink", p=P)}<figcaption>On ink</figcaption></figure>
      <figure><div class="loader">{rmark(15, 40, 2, anim="fast", p=P)}<span class="t" data-txt="loader" data-tl="fast">DRAFT 15 IS CURRENT</span><i class="bar2" data-bar="fast" style="width:0"></i></div><figcaption>Loading indicator · 1.6 s per draft</figcaption></figure>
    </div>
  </div>
  <div class="cols motion" style="margin-top:24px">
    <div class="panel mo"><svg viewBox="0 0 200 104"><rect x="40" y="26" width="120" height="52" fill="none" stroke="{BLUE}" stroke-width="2.5"/><rect x="47" y="33" width="106" height="38" fill="none" stroke="{BLUE}" stroke-width="1.2"/><circle cx="160" cy="52" r="5" fill="{INK}"/></svg><b>Trace</b><span>Marking an element runs a blue line once around its edge, then a second line inside the first.</span></div>
    <div class="panel mo"><svg viewBox="0 0 200 104"><rect x="20" y="36" width="46" height="32" fill="{BLUE}"/><rect x="77" y="36" width="46" height="32" fill="{LIME}" stroke="{INK}" stroke-width="1.5"/><rect x="134" y="36" width="46" height="32" fill="{INK}"/><path d="M68 52h7M125 52h7" stroke="{INK}" stroke-width="1.5"/></svg><b>Cool</b><span>A layer is blue while it is laid, lime while it is current, and ink once the next draft lands on it.</span></div>
    <div class="panel mo"><svg viewBox="0 0 200 104"><path d="M24 70h152" stroke="{INK}" stroke-width="2"/><g fill="{INK}"><rect x="52" y="60" width="4" height="20"/><rect x="98" y="60" width="4" height="20"/><rect x="144" y="60" width="4" height="20"/></g><path d="M146 40H60" stroke="{BLUE}" stroke-width="2" stroke-dasharray="5 4"/><path d="M62 33l-11 7l11 7z" fill="{BLUE}"/><g font-family="Martian Mono" font-size="9" fill="{GREY}"><text x="44" y="94">D15</text><text x="90" y="94">D16</text><text x="136" y="94">D17</text></g></svg><b>Home</b><span>The head goes back to draft 15 in 0.8 s so the loop can repeat. Only this demo does it. In the product a draft is never unlaid.</span></div>
  </div>
</section>

<footer><span>Revision · Toolpath, in Tween's colours · brand exploration for arfct/feedback · 2026-12-19</span><span>Roboto Flex and Martian Mono are vendored under the SIL Open Font License 1.1</span></footer>
</div>
<script>{JS}</script>'''
    return page("Revision: Toolpath, in Tween's colours", css, body)
