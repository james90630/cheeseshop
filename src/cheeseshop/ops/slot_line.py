from ..core.ir import Toolpath
from ..core.paths import z_levels, approach, ramp_entry
from . import _common as c

META = {"id": "slot.line", "name": "Straight slot", "category": "Slots",
        "blurb": "A bit-wide slot from one point to another",
        "description": "The bit's center runs from start to end, back and forth for each depth pass, so the "
                       "slot is as wide as the bit. Ramp entry slopes in along the slot."}

PARAMS = {
    "x0": {"type": "length", "label": "Start X", "default": 0},
    "y0": {"type": "length", "label": "Start Y", "default": 0},
    "x1": {"type": "length", "label": "End X", "default": 50},
    "y1": {"type": "length", "label": "End Y", "default": 0},
    **c.depth(3),
    **c.feeds(800, 250),
    **c.entry("plunge", "ramp"),
    **c.RAMP,
}


def generate(p, ctx):
    tp = Toolpath()
    cur, other = (p["x0"], p["y0"]), (p["x1"], p["y1"])
    entry = c.pick_entry(p, ctx, "plunge", "ramp")
    approach(tp, ctx, cur[0], cur[1], p["plunge"])
    z_prev = ctx.top
    for z in z_levels(ctx.top, p["depth"], p["stepdown"]):
        if entry == "ramp":
            ramp_entry(tp, cur, other, z_prev, z, p["ramp_angle"], p["feed"], p["plunge"], ctx)
        else:
            tp.feed(z=z, f=p["plunge"])
        tp.feed(*other, f=p["feed"])
        cur, other = other, cur
        z_prev = z
    return tp
