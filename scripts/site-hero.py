#!/usr/bin/env python3
"""Writes the wordmark rows of the home page hero into site/index.html, between the hero:start and hero:end comments.

The word is 16 rows of the same eight letters: 14 extrusion layers, the face and the lime top.
Each letter is a box the width of its heaviest form (<s>, hidden) with the moving copy (<u>) centred in it,
so the pass changes weight without moving a letter. Run from the repo root: python3 scripts/site-hero.py
"""
import pathlib, re

WORD, LAYERS = "Revision", 14
letters = "".join(f'<i style="--j:{j}"><s>{c}</s><u>{c}</u></i>' for j, c in enumerate(WORD))
rows = [f'<span class="ly{" g" if k % 2 == 0 else ""}" style="--k:{k}">{letters}</span>' for k in range(LAYERS, 0, -1)]
rows += [f'<span class="face">{letters}</span>', f'<span class="top">{letters}</span>', '<b class="noz"></b>']
block = "<!-- hero:start -->\n" + "\n".join(rows) + "\n<!-- hero:end -->"

path = pathlib.Path(__file__).resolve().parent.parent / "site" / "index.html"
html = path.read_text()
new, n = re.subn(r"<!-- hero:start -->.*?<!-- hero:end -->", lambda m: block, html, flags=re.S)
if n != 1: raise SystemExit("site/index.html needs exactly one hero:start ... hero:end block")
path.write_text(new)
print(f"wrote {len(rows) - 1} rows of {len(WORD)} letters to {path}")
