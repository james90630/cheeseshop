"""Keyhole hanger: with a keyhole bit, plunge, run along the slot at depth, come back and lift out
where it went in. The bit's diameter (Tools) is its head: the slot under the surface takes a screw
head that size, the neck leaves a narrower slot on top."""
import math
from ..core.ir import Toolpath
from ..core.schema import ParamError
from . import _common as c

META = {"id": "hang.keyhole", "name": "Keyhole hanger", "category": "Holes",
        "blurb": "Keyhole slots for hanging on a screw (keyhole bit)",
        "description": "Cuts a keyhole slot with a keyhole bit: plunges, runs along the slot at depth, comes back and "
                       "lifts out where it went in. Set the tool's diameter to the bit's head. Two slots (Count 2) "
                       "hang a sign or a shelf level."}

PARAMS = {
    "x": {"type": "length", "label": "Entry X", "default": 50, "help": "where the bit goes in (the round hole)"},
    "y": {"type": "length", "label": "Entry Y", "default": 50},
    "length": {"type": "length", "label": "Slot length", "default": 10, "min": 0.5, "help": "how far it runs from the entry"},
    "angle": {"type": "angle", "label": "Slot direction", "default": 90,
              "help": "90 = towards +Y: the piece hangs with +Y up, sliding down onto the screw"},
    "depth": {"type": "length", "label": "Depth", "default": 9, "min": 0.5, "help": "to the bottom of the bit's head"},
    "count": {"type": "int", "label": "Count", "default": 1, "min": 1, "max": 2},
    "spacing": {"type": "length", "label": "Spacing", "default": 200, "min": 1, "when": {"count": [2]},
                "help": "between the two entries, along X"},
    **c.feeds(600, 150),
}


def generate(p, ctx):
    if not ctx.tool.center_cut:
        ctx.warn("the tool is marked not centre-cutting; a keyhole bit plunges")
    tp = Toolpath()
    a = math.radians(p["angle"])
    dx, dy = math.cos(a) * p["length"], math.sin(a) * p["length"]
    zb = ctx.top - p["depth"]
    for k in range(p["count"]):
        x, y = p["x"] + k * p["spacing"], p["y"]
        tp.rapid(z=ctx.safe_z)
        tp.rapid(x, y)
        tp.rapid(z=ctx.top + ctx.clearance)
        tp.feed(z=zb, f=p["plunge"])
        tp.feed(x + dx, y + dy, f=p["feed"])
        tp.feed(x, y, f=p["feed"])
        tp.feed(z=ctx.top, f=p["plunge"])   # out through the entry hole the way it came in
        tp.rapid(z=ctx.safe_z)
    ctx.note(f"{p['count']} keyhole{'s' if p['count'] > 1 else ''}: {ctx.tool.diameter:g} head, {p['length']:g} slot, "
             f"{p['depth']:g} deep")
    if p["depth"] <= 0:
        raise ParamError("depth must be more than 0")
    return tp
