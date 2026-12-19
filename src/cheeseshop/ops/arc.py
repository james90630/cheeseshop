import math
from ..core.ir import Toolpath
from ..core.paths import z_levels, approach, arc_by_angle
from . import _common as c

META = {"id": "path.arc", "name": "Groove: arc / circle", "category": "Slots",
        "blurb": "The tool runs along an arc or full circle",
        "description": "Tool center follows an arc. Angles: 0 = +X, positive sweep = "
                       "counterclockwise. Sweep 360 cuts a full ring. Ramp entry slopes down "
                       "along the arc instead of plunging."}

PARAMS = {
    "cx": {"type": "length", "label": "Center X", "default": 50},
    "cy": {"type": "length", "label": "Center Y", "default": 50},
    "diameter": {"type": "length", "label": "Arc dia", "default": 40, "min": 0.01,
                 "help": "of the tool center path"},
    "start": {"type": "angle", "label": "Start angle", "default": 0},
    "sweep": {"type": "angle", "label": "Sweep", "default": 90, "min": -360, "max": 360},
    **c.depth(2),
    **c.feeds(800, 250),
    **c.entry("plunge", "ramp"),
}


def generate(p, ctx):
    tp = Toolpath()
    R, a0, sw = p["diameter"] / 2, p["start"], p["sweep"]
    if abs(sw) < 1e-9:
        return tp
    full = abs(sw) >= 360 - 1e-9
    entry = c.pick_entry(p, ctx, "plunge", "ramp")
    sx, sy = p["cx"] + R * math.cos(math.radians(a0)), p["cy"] + R * math.sin(math.radians(a0))
    approach(tp, ctx, sx, sy, p["plunge"])
    cx, cy, f = p["cx"], p["cy"], p["feed"]
    at_start = True
    for z in z_levels(ctx.top, p["depth"], p["stepdown"]):
        here, sweep = (a0, sw) if at_start else (a0 + sw, -sw)
        if entry == "ramp":
            arc_by_angle(tp, cx, cy, R, here, sweep, f, z_end=z)  # slope down over the arc
            if full:
                arc_by_angle(tp, cx, cy, R, here, sweep, f)       # flat lap at depth
            else:
                arc_by_angle(tp, cx, cy, R, here + sweep, -sweep, f)  # flat pass back
                continue  # still at this end; next ramp starts from here
        else:
            tp.feed(z=z, f=p["plunge"])
            arc_by_angle(tp, cx, cy, R, here, sweep, f)
        at_start = full or not at_start
    return tp
