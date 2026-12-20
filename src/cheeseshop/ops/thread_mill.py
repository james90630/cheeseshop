"""Helical bore and thread milling.

Bore: the bit spirals down round the hole at the ramp angle, a flat turn at the bottom, back to
the middle. Threads (with a thread mill whose diameter is set in Tools): inside a bored hole, from
the bottom up; round a boss, from the top down; in radial passes to the full thread depth. Right
hand inside = anticlockwise going up; outside = clockwise going down (climb with an M3 spindle)."""
import math
from ..core.ir import Toolpath
from ..core.paths import arc_by_angle, z_levels
from ..core.schema import ParamError
from . import _common as c

META = {"id": "thread.mill", "name": "Helical bore / thread mill", "category": "Holes",
        "blurb": "Spiral a hole bigger than the bit, or mill a thread",
        "description": "Helical bore: the bit spirals down round the hole, so a hole up to twice the bit's size needs "
                       "no pocket. Internal thread: in a hole already bored to the minor diameter, a thread mill climbs "
                       "from the bottom; external thread: round a boss, from the top down. Radial passes reach the "
                       "full thread depth."}

MODES = ["helical bore", "internal thread", "external thread"]
THREAD = {"mode": ["internal thread", "external thread"]}

PARAMS = {
    "mode": {"type": "choice", "label": "Cut", "default": "helical bore", "options": MODES},
    "cx": {"type": "length", "label": "Centre X", "default": 50},
    "cy": {"type": "length", "label": "Centre Y", "default": 50},
    "diameter": {"type": "length", "label": "Diameter", "default": 10, "min": 0.1,
                 "help": "the hole (bore); the thread's major diameter (threads)"},
    "depth": {"type": "length", "label": "Depth", "default": 6, "min": 0.01, "help": "hole depth, or thread length"},
    "pitch": {"type": "length", "label": "Pitch", "default": 1.5, "min": 0.05, "when": THREAD},
    "hand": {"type": "choice", "label": "Hand", "default": "right", "options": ["right", "left"], "when": THREAD},
    "thread_h": {"type": "length", "label": "Thread depth", "default": 0, "min": 0, "when": THREAD,
                 "help": "radial; 0 = 0.61 x the pitch (metric / UN)"},
    "passes": {"type": "int", "label": "Radial passes", "default": 2, "min": 1, "max": 10, "when": THREAD},
    **c.feeds(800, 300),
    **c.RAMP,
}


def generate(p, ctx):
    tp = Toolpath()
    r = ctx.tool.radius
    cx, cy, D = p["cx"], p["cy"], p["diameter"]
    zb = ctx.top - p["depth"]
    f = p["feed"]
    mode = p["mode"]
    if mode == "helical bore":
        rh = D / 2 - r
        if rh <= 1e-6:
            raise ParamError(f"a {D:g} hole is not bigger than the {ctx.tool.diameter:g} bit", fix={"bit_under": D})
        if D > 4 * r:
            ctx.note(f"the {D:g} hole is more than twice the bit: a core is left in the middle (it drops out of a through hole)")
        pitch = max(1e-3, 2 * math.pi * rh * math.tan(math.radians(max(p["ramp_angle"], 0.5))))
        turns = max(1.0, p["depth"] / pitch)
        tp.rapid(z=ctx.safe_z)
        tp.rapid(cx + rh, cy)
        tp.rapid(z=ctx.top + ctx.clearance)
        tp.feed(z=ctx.top, f=p["plunge"])
        arc_by_angle(tp, cx, cy, rh, 0, 360 * turns, f, z_end=zb)     # anticlockwise: climb inside a hole
        a = 360 * turns % 360
        arc_by_angle(tp, cx, cy, rh, a, 360, f)
        tp.feed(cx, cy, f=f)
        tp.rapid(z=ctx.safe_z)
        ctx.note(f"helical bore {D:g}, {p['depth']:g} deep, {turns:.1f} turns")
        return tp
    P = p["pitch"]
    h = p["thread_h"] or 0.6134 * P
    n = p["passes"]
    turns = p["depth"] / P
    right = p["hand"] == "right"
    if mode == "internal thread":
        R = D / 2 - r
        if R - h <= 1e-6:
            raise ParamError(f"the {ctx.tool.diameter:g} thread mill doesn't fit a {D:g} thread", fix={"bit_under": D - 2 * h})
        tp.rapid(z=ctx.safe_z)
        tp.rapid(cx, cy)
        tp.rapid(z=ctx.top + ctx.clearance)
        for k in range(1, n + 1):
            rk = R - h + h * k / n
            tp.feed(z=zb, f=p["plunge"])                # down the middle of the bored hole
            tp.feed(cx + rk, cy, f=f / 2)               # out to the wall
            arc_by_angle(tp, cx, cy, rk, 0, (360 if right else -360) * turns, f, z_end=ctx.top)
            a = math.radians((360 if right else -360) * turns)
            tp.feed(cx, cy, f=f / 2)                    # back to the middle
        tp.rapid(z=ctx.safe_z)
        ctx.note(f"internal {'right' if right else 'left'}-hand thread {D:g} x {P:g}: bore the hole to {D - 2 * h:.2f} first")
    else:
        R = D / 2 + r
        tp.rapid(z=ctx.safe_z)
        for k in range(1, n + 1):
            rk = R + h - h * k / n
            tp.rapid(cx + rk, cy)
            tp.rapid(z=ctx.top + ctx.clearance)
            tp.feed(z=ctx.top, f=p["plunge"])
            arc_by_angle(tp, cx, cy, rk, 0, (-360 if right else 360) * turns, f, z_end=zb)
            a = (-360 if right else 360) * turns
            ex, ey = cx + (rk + r) * math.cos(math.radians(a)), cy + (rk + r) * math.sin(math.radians(a))
            tp.feed(ex, ey, f=f / 2)                    # off the boss
            tp.rapid(z=ctx.safe_z)
        ctx.note(f"external {'right' if right else 'left'}-hand thread {D:g} x {P:g}: clear round the boss to "
                 f"{p['depth']:g} deep first")
    return tp
