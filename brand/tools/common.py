"""Shared pieces for the Revision moodboards. Run build-revision.py."""
import math

DRAFTS = [
    (11, "The Bernoulli table appears.", "2 revisions", "Both kept"),
    (12, "The column heading reads Operation cards.", "1 revision", "Kept"),
    (13, "Results align right, in tabular figures.", "1 revision", "Kept"),
    (14, "Run the cards moves under the table.", "3 revisions", "2 changed, 1 carried"),
    (15, "B7 reads \u22121/30. The button is filled.", "Current draft", "Waiting for Ada"),
]

VOCAB = [
    ("Report", "Revision", "A note on a draft. Numbered by draft: 14.1 is the first on draft 14."),
    ("Build", "Draft", "Every build, numbered from 1. There is no final one."),
    ("Fix", "Change", "What the iterator ships in answer to a revision."),
    ("Coding agent", "Iterator", "Reads revisions over MCP and makes the next draft."),
    ("Reporter", "Author", "The person who made the revision, and the only one who can answer it."),
    ("Verified", "Keep", "The author's yes. The change stays in every later draft."),
    ("Reopened", "Revise again", "The author's no. The revision carries to the next draft."),
    ("Closed, final", "Current draft", "The top status. The next draft replaces it."),
]

POSITION = "Mark any draft. The next one answers."
POSITION_ALT = [
    "Mark any draft. The next one answers.",
    "Every build is a draft. Every note shapes the next one.",
    "Point at a live build. An agent ships the next draft. You say what stays.",
]


def thumb(n, ink, mute, accent, bg, w=200, h=130):
    """Schematic of the sample screen at draft n, with what changed in the accent colour."""
    o = [f'<svg viewBox="0 0 200 130" width="{w}" height="{h}" role="img" aria-label="Sample screen at draft {n}">',
         f'<rect width="200" height="130" fill="{bg}"/>']
    r = lambda x, y, ww, hh, c, rx=1.5, extra="": o.append(f'<rect x="{x}" y="{y}" width="{ww}" height="{hh}" rx="{rx}" fill="{c}" {extra}/>')
    r(16, 14, 92, 8, ink)
    r(16, 27, 60, 4, mute)
    cols = [16, 56, 118, 162]
    for i, x in enumerate(cols):
        wd = [18, 44 if n >= 12 else 16, 22, 20][i]
        c = accent if (n == 12 and i == 1) else mute
        if i == 2 and n >= 13:
            r(150 - wd, 41, wd, 4, c)
        else:
            r(x, 41, wd, 4, c)
    o.append(f'<path d="M16 49.5h168" stroke="{mute}" stroke-width=".7"/>')
    res = [14, 24, 16, 16 if n < 15 else 24]
    for j in range(4):
        y = 55 + j * 13
        r(16, y, 12, 5, ink)
        r(56, y, 10, 5, ink)
        c = ink
        if n == 13 or (n == 15 and j == 3) or n == 11:
            c = accent if n != 11 else ink
        if n >= 13:
            r(150 - res[j], y, res[j], 5, c)
        else:
            r(118, y, res[j], 5, c)
        r(162, y, 22, 5, mute)
    if n == 11:
        o.append(f'<rect x="11" y="36" width="178" height="72" rx="3" fill="none" stroke="{accent}" stroke-width="1.6" stroke-dasharray="4 3"/>')
    if n == 14:
        r(16, 111, 52, 12, "none", 3, f'stroke="{accent}" stroke-width="1.6"')
        r(26, 115, 32, 4, mute)
    if n == 15:
        r(16, 111, 52, 12, accent, 3)
        r(26, 115, 32, 4, bg)
    o.append('</svg>')
    return "".join(o)


def app_mock(t1, t2, t3, draft=14):
    """Invented sample app. t1..t3 are overlay fragments placed inside the three marked elements."""
    return f'''<div class="chrome"><i></i><i></i><i></i><span>engine.example/notes/g</span></div>
<div class="app">
  <h4><span class="tgt">Note G · Numbers of Bernoulli{t3}</span></h4>
  <div class="who">Analytical Engine · operation cards loaded · draft {draft}</div>
  <table>
    <tr><th>Index</th><th>Operation cards</th><th class="r">Result</th><th>Status</th></tr>
    <tr><td>B1</td><td>3</td><td class="r">1/6</td><td>Printed</td></tr>
    <tr><td>B3</td><td>9</td><td class="r">−1/30</td><td>Printed</td></tr>
    <tr><td>B5</td><td>17</td><td class="r">1/42</td><td>Printed</td></tr>
    <tr><td>B7</td><td>25</td><td class="r"><span class="tgt">1/30{t1}</span></td><td>Printed</td></tr>
  </table>
  <span class="run tgt">Run the cards{t2}</span>
</div>'''


APP_CSS = '''
.surface { position: relative; overflow: hidden; background: #fff; font-family: -apple-system, system-ui, sans-serif; font-size: 14px; line-height: 1.5; color: #222; }
.chrome { height: 38px; background: #ebe9e4; display: flex; align-items: center; gap: 7px; padding: 0 14px; border-bottom: 1px solid #d5d2ca; }
.chrome i { width: 11px; height: 11px; border-radius: 50%; background: #c9c5ba; }
.chrome span { margin-left: 16px; background: #fff; border-radius: 6px; padding: 4px 14px; font-size: 12px; color: #666; flex: 1; max-width: 420px; }
.app { padding: 30px 36px 150px; }
.app h4 { font: 600 22px/1.2 -apple-system, system-ui, sans-serif; margin: 0 0 4px; letter-spacing: 0; text-transform: none; }
.app .who { color: #777; font-size: 13px; }
.app table { width: 100%; border-collapse: collapse; margin-top: 20px; font-variant-numeric: tabular-nums; }
.app th, .app td { text-align: left; padding: 11px 12px; border-bottom: 1px solid #eee; }
.app th { font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: #888; }
.app .r { text-align: right; padding-right: 150px; }
.app .run { margin-top: 24px; display: inline-block; padding: 10px 18px; border-radius: 8px; background: #d9d9d9; color: #888; font-weight: 600; }
.tgt { position: relative; display: inline-block; }
'''


def page(title, css, body):
    return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<style>
{css}
</style>
</head>
<body>
{body}
</body>
</html>
'''
