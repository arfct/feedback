#!/usr/bin/env python3
"""Regenerates brand/revision-*/index.html. Usage: python3 brand/tools/build-revision.py [slug ...]"""
import importlib, pathlib, sys

here = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(here))
for slug in sys.argv[1:] or ["toolpath", "loom", "tween"]:
    html = importlib.import_module(slug).build()
    out = here.parent / f"revision-{slug}" / "index.html"
    out.parent.mkdir(exist_ok=True)
    out.write_text(html)
    print(out, len(html))
