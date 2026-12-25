from ..core.ir import Toolpath
from ..core.paths import engrave_segments
from ..core.stock import _reach

META = {"id": "engrave.ruler", "name": "Ruler scale", "category": "Engraving",
        "blurb": "Tick marks along a straight line",
        "description": "Ruler marks along a line, with longer ticks every 5th and 10th mark. The ticks stand up "
                       "from the line (toward +Y, or +X when the ruler runs along Y)."}

PARAMS = {
    "x": {"type": "length", "label": "Start X", "default": 10},
    "y": {"type": "length", "label": "Start Y", "default": 10},
    "length": {"type": "length", "label": "Length", "default": 100, "min": 0.01},
    "spacing": {"type": "length", "label": "Mark spacing", "default": 1, "min": 0.01,
                "help": "1 mm, or 0.0625 for 1/16 in"},
    "axis": {"type": "choice", "label": "Runs along", "default": "X", "options": ["X", "Y"]},
    "mid_every": {"type": "int", "label": "Mid tick every", "default": 5, "min": 0,
                  "help": "0 = none (use 8 for 1/16 in marks)"},
    "major_every": {"type": "int", "label": "Long tick every", "default": 10, "min": 1},
    "minor_len": {"type": "length", "label": "Short tick", "default": 2.5, "min": 0.01},
    "mid_len": {"type": "length", "label": "Mid tick", "default": 4, "min": 0.01},
    "major_len": {"type": "length", "label": "Long tick", "default": 6, "min": 0.01},
    "baseline": {"type": "bool", "label": "Cut baseline", "default": False},
    "depth": {"type": "length", "label": "Depth", "default": 0.3, "min": 0.001},
    "stepdown": {"type": "length", "label": "Depth per pass", "default": 0.3, "min": 0.01},
    "feed": {"type": "feed", "label": "Feed", "default": 600, "min": 1},
    "plunge": {"type": "feed", "label": "Plunge feed", "default": 150, "min": 1},
}


def segments(p):
    n = int(p["length"] / p["spacing"] + 1e-6)  # marks 0..n inclusive
    segs = []
    for k in range(n + 1):
        if k % p["major_every"] == 0:
            L = p["major_len"]
        elif p["mid_every"] and k % p["mid_every"] == 0:
            L = p["mid_len"]
        else:
            L = p["minor_len"]
        t = k * p["spacing"]
        a, b = (t, 0.0), (t, L)
        segs.append((a, b) if k % 2 == 0 else (b, a))
    if p["baseline"]:
        end = segs[-1][1] if segs[-1][1][1] == 0 else segs[-1][0]
        segs.append((end, (0.0, 0.0)))
    if p["axis"] == "Y":  # swap so marks run up Y and ticks point toward +X
        segs = [((a[1], a[0]), (b[1], b[0])) for a, b in segs]
    return [((p["x"] + a[0], p["y"] + a[1]), (p["x"] + b[0], p["y"] + b[1])) for a, b in segs]


def check_marks(ctx, spacing, p):
    """Warns when the bit cuts the marks so wide that no wood is left between them."""
    t = ctx.tool
    wide = 2 * _reach(t.kind, t.radius, t.angle, p["depth"])
    if wide < 0.9 * spacing:
        return
    said = f"the marks run into each other: T{t.number} cuts them {wide:.3g} {ctx.units} wide and they are {spacing:.3g} apart"
    if t.kind == "vbit":
        ctx.warn(said, {"set": {"depth": round(p["depth"] * 0.4 * spacing / wide, 4 if ctx.units == "in" else 2)}})
    else:
        ctx.warn(said, {"bit": "v60"})


def generate(p, ctx):
    tp = Toolpath()
    check_marks(ctx, p["spacing"], p)
    engrave_segments(tp, ctx, segments(p), p["depth"], p["stepdown"], p["feed"], p["plunge"])
    return tp
