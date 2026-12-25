# /// script
# requires-python = ">=3.11"
# dependencies = ["shapely>=2"]
# ///
"""Writes the demo apps' and the Mac capture app's icons: `uv run scripts/gen-demo-icons.py`.

The mark is Revision's R at draft 15: a fixed outline over infill lines at 45 degrees
(docs/research/2026-12-19-brand.md, "Mark"). The demos use it, with the colours swapped:

- RevisionDemo and android/demo: lime R on ink.
- MinimalDemo and android/minimal-demo: ink R on lime.
- FeedbackCapture, the Mac app named Revision: lime R on ink, and a solid R for its menu bar item.

Icon Composer and Android vector drawables take no SVG patterns, so the infill is cut to
the letter here and written as plain filled paths.
"""
import json
import re
from pathlib import Path

from shapely import affinity
from shapely.geometry import LineString, MultiPolygon, Polygon, box
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parent.parent
LIME, INK = "#C6FF00", "#0B0D12"
# Archivo 900, width 125, 98 px, on the brand's 120 px tile.
R = ("M21.045 95V27.576H79.453Q86.999 27.576 92.046 30.712Q97.093 33.848 99.641 38.944Q102.189 44.04 102.189 49.92"
     "Q102.189 56.682 99.2 61.925Q96.211 67.168 90.429 70.304L103.757 95H76.415L66.223 73.93H45.251V95Z"
     "M45.251 57.172H70.927Q73.671 57.172 75.533 55.457Q77.395 53.742 77.395 50.704Q77.395 48.646 76.513 47.225"
     "Q75.631 45.804 74.21 45.069Q72.789 44.334 70.927 44.334H45.251Z")
STROKE, PITCH, LINE, ANGLE = 2.4, 6, 2.6, 45


def rings(d):
    """The path's closed rings, with its quadratic curves flattened."""
    out, ring, at = [], [], (0.0, 0.0)
    for command, args in re.findall(r"([MHVLQZ])([^MHVLQZ]*)", d):
        n = [float(v) for v in args.split()]
        if command == "Z":
            out.append(ring)
            ring = []
            continue
        if command == "Q":
            (x0, y0), (x1, y1, x2, y2) = at, n
            for i in range(1, 13):
                t = i / 12
                ring.append(((1 - t) ** 2 * x0 + 2 * t * (1 - t) * x1 + t * t * x2, (1 - t) ** 2 * y0 + 2 * t * (1 - t) * y1 + t * t * y2))
            at = (x2, y2)
            continue
        at = {"M": lambda: (n[0], n[1]), "L": lambda: (n[0], n[1]), "H": lambda: (n[0], at[1]), "V": lambda: (at[0], n[0])}[command]()
        ring.append(at)
    return out


def mark():
    """The R centred on 0,0, in the brand tile's units."""
    outer, counter = rings(R)
    letter = Polygon(outer, [counter])
    edge = unary_union([LineString(r + r[:1]).buffer(STROKE / 2, join_style="round") for r in (outer, counter)])
    lines = unary_union([box(-120, y, 240, y + LINE) for y in range(-120, 240, PITCH)])
    shape = unary_union([edge, letter.intersection(affinity.rotate(lines, ANGLE, origin=(60, 60)))])
    x0, y0, x1, y1 = shape.bounds
    return affinity.translate(shape, -(x0 + x1) / 2, -(y0 + y1) / 2)


def path(shape, scale, centre):
    shape = affinity.translate(affinity.scale(shape, scale, scale, origin=(0, 0)), centre, centre).simplify(scale * 0.01)
    parts = shape.geoms if isinstance(shape, MultiPolygon) else [shape]
    draw = lambda ring: "M" + "L".join(f"{x:.2f},{y:.2f}" for x, y in list(ring.coords)[:-1]) + "Z"
    return "".join(draw(ring) for part in parts for ring in (part.exterior, *part.interiors))


def write(file, text):
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(text)
    print(file.relative_to(ROOT))


def srgb(colour):
    return "srgb:" + ",".join(f"{int(colour[i:i + 2], 16) / 255:.5f}" for i in (1, 3, 5)) + ",1.00000"


def apple(app, fg, bg):
    icon = ROOT / "apple" / app / "AppIcon.icon"
    d = path(mark(), 1024 / 120, 512)
    write(icon / "Assets" / "R.svg", f'<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><path fill="{fg}" fill-rule="evenodd" d="{d}"/></svg>\n')
    write(icon / "icon.json", json.dumps({
        # Without these, dark mode swaps the ground for black and tinted mode dims an ink R to nothing.
        "fill-specializations": [{"value": {"solid": srgb(bg)}}, {"appearance": "dark", "value": {"solid": srgb(bg)}}],
        "groups": [{
            "layers": [{"fill-specializations": [{"appearance": "tinted", "value": {"solid": srgb("#FFFFFF")}}], "glass": False, "image-name": "R.svg", "name": "R"}],
            "shadow": {"kind": "none", "opacity": 0.5},
            "translucency": {"enabled": False, "value": 0.5},
        }],
        "supported-platforms": {"squares": "shared"},
    }, indent=2) + "\n")


def menu_bar(app):
    """The letter filled in: at 18 pt the infill lines are under 1 pt apart."""
    outer, counter = rings(R)
    letter = Polygon(outer, [counter])
    x0, y0, x1, y1 = letter.bounds
    letter = affinity.translate(letter, -(x0 + x1) / 2, -(y0 + y1) / 2)
    image = ROOT / "apple" / app / "Assets.xcassets/MenuBarIcon.imageset"
    write(image / "R.svg", f'<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 18 18"><path fill-rule="evenodd" d="{path(letter, 16 / (x1 - x0), 9)}"/></svg>\n')
    info = {"author": "xcode", "version": 1}
    write(image / "Contents.json", json.dumps({
        "images": [{"filename": "R.svg", "idiom": "universal"}],
        "info": info,
        "properties": {"preserves-vector-representation": True, "template-rendering-intent": "template"},
    }, indent=2) + "\n")
    write(image.parent / "Contents.json", json.dumps({"info": info}, indent=2) + "\n")


def android(module, fg, bg):
    res = ROOT / "android" / module / "src/main/res"
    head = '<?xml version="1.0" encoding="utf-8"?>\n'
    # 108 dp canvas; launchers show the middle 72 dp and may crop to a 66 dp circle.
    d = path(mark(), 0.58, 54)
    write(res / "drawable/ic_launcher_foreground.xml", f'''{head}<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">
    <path android:fillColor="{fg}" android:fillType="evenOdd"
        android:pathData="{d}" />
</vector>
''')
    write(res / "values/colors.xml", f'{head}<resources>\n    <color name="launcher_background">{bg}</color>\n</resources>\n')
    write(res / "mipmap-anydpi-v26/ic_launcher.xml", f'''{head}<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/launcher_background" />
    <foreground android:drawable="@drawable/ic_launcher_foreground" />
    <monochrome android:drawable="@drawable/ic_launcher_foreground" />
</adaptive-icon>
''')


for app, module, fg, bg in (("RevisionDemo", "demo", LIME, INK), ("MinimalDemo", "minimal-demo", INK, LIME)):
    apple(app, fg, bg)
    android(module, fg, bg)
apple("FeedbackCapture", LIME, INK)
menu_bar("FeedbackCapture")
