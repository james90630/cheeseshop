import math
from ..core.ir import Toolpath
from ..core.paths import engrave_segments
from ..core.schema import ParamError
from .ruler import check_marks

META = {"id": "engrave.bezel", "name": "Dial / bezel ticks", "category": "Engraving",
        "blurb": "Tick marks around a circle",
        "description": "Radial graduation marks around a center, with long ticks every Nth "
                       "mark. Tool center runs on the lines; use a V-bit or small end mill."}

PARAMS = {
    "cx": {"type": "length", "label": "Center X", "default": 50},
    "cy": {"type": "length", "label": "Center Y", "default": 50},
    "radius": {"type": "length", "label": "Inner radius", "default": 30, "min": 0},
    "start": {"type": "angle", "label": "Start angle", "default": 90},
    "sweep": {"type": "angle", "label": "Sweep", "default": -360, "min": -360, "max": 360,
              "help": "negative = clockwise, like a clock face"},
    "divisions": {"type": "int", "label": "Divisions", "default": 60, "min": 1, "max": 3600},
    "major_every": {"type": "int", "label": "Long tick every", "default": 5, "min": 1},
    "minor_len": {"type": "length", "label": "Short tick", "default": 3, "min": 0.01},
    "major_len": {"type": "length", "label": "Long tick", "default": 6, "min": 0.01},
    "outward": {"type": "bool", "label": "Ticks point outward", "default": True},
    "depth": {"type": "length", "label": "Depth", "default": 0.3, "min": 0.001},
    "stepdown": {"type": "length", "label": "Max stepdown", "default": 0.3, "min": 0.01},
    "feed": {"type": "feed", "label": "Feed", "default": 600, "min": 1},
    "plunge": {"type": "feed", "label": "Plunge feed", "default": 150, "min": 1},
}


def segments(p):
    n, sw = p["divisions"], p["sweep"]
    full = abs(sw) >= 360 - 1e-9
    marks = n if full else n + 1  # an open scale has a mark at both ends
    R, sgn = p["radius"], 1 if p["outward"] else -1
    segs = []
    for k in range(marks):
        L = p["major_len"] if k % p["major_every"] == 0 else p["minor_len"]
        if sgn < 0 and L > R:
            raise ParamError("inward ticks are longer than the radius", fix={"set": {"outward": True}})
        a = math.radians(p["start"] + sw * k / n)
        u, v = math.cos(a), math.sin(a)
        r0, r1 = R, R + sgn * L
        inner = (p["cx"] + r0 * u, p["cy"] + r0 * v)
        outer = (p["cx"] + r1 * u, p["cy"] + r1 * v)
        segs.append((inner, outer) if k % 2 == 0 else (outer, inner))  # zig-zag order
    return segs


def generate(p, ctx):
    tp = Toolpath()
    inner = p["radius"] - (0 if p["outward"] else p["minor_len"])   # where neighbouring marks come closest
    if inner > 0 and p["divisions"] > 1:   # (lines from the middle meet there anyway)
        check_marks(ctx, inner * math.radians(abs(p["sweep"])) / p["divisions"], p)
    engrave_segments(tp, ctx, segments(p), p["depth"], p["stepdown"], p["feed"], p["plunge"])
    return tp
