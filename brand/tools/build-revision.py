#!/usr/bin/env python3
"""Regenerates brand/revision-*/index.html. Usage: python3 brand/tools/build-revision.py [slug ...]"""
import importlib, pathlib, sys

here = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(here))
OUT = {"toolpath2": "toolpath-2", "toolpath_lime": "toolpath-lime"}  # module name to board slug, where they differ
for slug in sys.argv[1:] or ["toolpath_lime", "toolpath2", "toolpath", "loom", "tween"]:
    html = importlib.import_module(slug).build()
    out = here.parent / f"revision-{OUT.get(slug, slug)}" / "index.html"
    out.parent.mkdir(exist_ok=True)
    out.write_text(html)
    print(out, len(html))
