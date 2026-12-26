import math
from ..core.ir import Toolpath
from ..core.paths import engrave_segments, approach, arc_by_angle

META = {"id": "test.grid", "name": "Test pattern", "category": "Testing",
        "blurb": "Shallow grid or rings to check scale",
        "description": "Shallow calibration pattern: a square grid, concentric rings, or a "
                       "spider web (rings + spokes). Measure it to check scale and squareness."}

PARAMS = {
    "x": {"type": "length", "label": "Corner X", "default": 0},
    "y": {"type": "length", "label": "Corner Y", "default": 0},
    "width": {"type": "length", "label": "Width (X)", "default": 100, "min": 0.01},
    "length": {"type": "length", "label": "Length (Y)", "default": 100, "min": 0.01},
    "pattern": {"type": "choice", "label": "Pattern", "default": "grid",
                "options": ["grid", "rings", "spider"]},
    "spacing": {"type": "length", "label": "Spacing", "default": 10, "min": 0.01},
    "spokes": {"type": "int", "label": "Spokes", "default": 8, "min": 1, "max": 360,
               "help": "spider only"},
    "depth": {"type": "length", "label": "Depth", "default": 0.2, "min": 0.001},
    "stepdown": {"type": "length", "label": "Depth per pass", "default": 0.2, "min": 0.01},
    "feed": {"type": "feed", "label": "Feed", "default": 1000, "min": 1},
    "plunge": {"type": "feed", "label": "Plunge feed", "default": 200, "min": 1},
}


def _ticks(lo, span, s):
    n = int(span / s + 1e-6)
    return [lo + s * k for k in range(n + 1)]


# show what applies: spokes are the spider web's
PARAMS["spokes"] = {**PARAMS["spokes"], "when": {"pattern": ["spider"]}}


def generate(p, ctx):
    tp = Toolpath()
    x0, y0, W, H, s = p["x"], p["y"], p["width"], p["length"], p["spacing"]
    cut = (p["depth"], p["stepdown"], p["feed"], p["plunge"])
    if p["pattern"] == "grid":
        xs, ys = _ticks(x0, W, s), _ticks(y0, H, s)
        segs = [((x0, y), (x0 + W, y)) if i % 2 == 0 else ((x0 + W, y), (x0, y)) for i, y in enumerate(ys)]
        segs += [((x, y0 + H), (x, y0)) if i % 2 == 0 else ((x, y0), (x, y0 + H)) for i, x in enumerate(reversed(xs))]
        engrave_segments(tp, ctx, segs, *cut)
        return tp
    cx, cy = x0 + W / 2, y0 + H / 2
    Rmax = min(W, H) / 2
    from ..core.paths import z_levels
    levels = z_levels(ctx.top, p["depth"], p["stepdown"])
    for r in _ticks(s, Rmax - s, s) if Rmax >= s else []:
        approach(tp, ctx, cx + r, cy, p["plunge"])
        for z in levels:
            tp.feed(z=z, f=p["plunge"])
            arc_by_angle(tp, cx, cy, r, 0, 360, p["feed"])
        tp.rapid(z=ctx.top + ctx.clearance)
    if p["pattern"] == "spider":
        n = p["spokes"]
        segs = []
        for k in range(n):
            a = 2 * math.pi * k / n
            tip = (cx + Rmax * math.cos(a), cy + Rmax * math.sin(a))
            segs.append(((cx, cy), tip) if k % 2 == 0 else (tip, (cx, cy)))
        engrave_segments(tp, ctx, segs, *cut)
    tp.rapid(z=ctx.safe_z)
    return tp
