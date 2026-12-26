"""Shared by the Boat Shop ops (grate, drop boards, ladder): pocket a set of outlines, cut parts out
with tabs, drill flip pins, and count the lumber in board feet."""
import math
from ..core.schema import ParamError, validate
from . import _pocket as PK
from . import _shapes as SH
from . import pocket_circle
from . import profile_shape as PS

BF_MM3 = 144 * 25.4 ** 3   # one board foot (144 cubic inches) in mm³
WASTE = 1.3                # lumber bought per lumber used, for the board-feet note

PINS = {
    "pins": {"type": "bool", "label": "Flip pins", "default": True,
             "help": "Two dowel holes outside the part, into the spoilboard, so you can flip the board left to right "
                     "onto dowels and line it up for side 2."},
    "pin_d": {"type": "length", "label": "Flip pin Ø", "default": 8, "min": 3, "when": {"pins": [True]}},
    "pin_off": {"type": "length", "label": "Pins out from the part", "default": 15, "min": 5, "when": {"pins": [True]},
                "help": "from the part's side to the pin's edge"},
    "pin_spoil": {"type": "length", "label": "Pins into spoilboard", "default": 6, "min": 0, "when": {"pins": [True]}},
}


def pocket(tp, ctx, p, polys, depth, name):
    """Clear every closed outline in polys down to depth, with the step's pocket settings."""
    if polys:
        PK.run(tp, ctx, SH.paths_query(polys, name), dict(p, pattern=p.get("pattern", "offset")), depth)


def cut_out(tp, ctx, p, polys, depth, name, tabs):
    """Cut the closed outlines in polys out on the outside, with holding tabs."""
    q = validate(PS.PARAMS, {}, ctx.units)
    q.update(SH.paths_query(polys, name), side="outside", depth=depth, stepdown=p["stepdown"],
             feed=p["feed"], plunge=p["plunge"], direction=p["direction"], tabs=tabs)
    tp.extend(PS.generate(q, ctx))


def pin_fields(when):
    """PINS with each pin field shown only while `when` (another field's values) holds too."""
    out = {}
    for k, v in PINS.items():
        out[k] = dict(v, when=dict(when, **v.get("when", {})))
    return out


def pins(tp, ctx, p, x_left, x_right, y, T):
    """Flip pins on a line across X at y: one left of x_left, one right of x_right, the pair
    symmetric about the part's centre so a left-to-right flip swaps them."""
    d = p["pin_d"]
    if d < ctx.tool.diameter + 0.05:
        raise ParamError(f"the Ø{d:g} flip pins are smaller than the {ctx.tool.diameter:g} bit",
                         fix={"set": {"pin_d": round(ctx.tool.diameter + 1, 2)}})
    so = p["stepover"]
    ctx.spoil = max(ctx.spoil, p["pin_spoil"])
    for x in (x_left - p["pin_off"] - d / 2, x_right + p["pin_off"] + d / 2):
        q = dict(cx=x, cy=y, diameter=d, depth=T + p["pin_spoil"], stepdown=p["stepdown"], stepover=so,
                 feed=p["feed"], plunge=p["plunge"], direction=p["direction"])
        tp.extend(pocket_circle.generate(validate(pocket_circle.PARAMS, q), ctx))


def rect(x0, y0, x1, y1):
    """A sharp-cornered rectangle, anticlockwise."""
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def area(pts):
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pts, pts[1:] + pts[:1]))) / 2


def board_feet(volume, units="mm"):
    """(board feet used, board feet to buy with waste) for a volume in the job's units cubed"""
    used = volume / (144.0 if units == "in" else BF_MM3)
    return used, used * WASTE


def lumber_note(volume, units="mm"):
    used, buy = board_feet(volume, units)
    return f"lumber {used:.1f} bf in the parts, about {buy:.1f} bf to buy (30% waste)"


def check_gap(ctx, gap, what, fix_key, fix_val):
    if gap < ctx.tool.diameter + 0.1:
        raise ParamError(f"{what} ({gap:.2f}) is narrower than the {ctx.tool.diameter:g} bit",
                         fix={"set": {fix_key: fix_val}})


def mm(v):
    return f"{v:.3f}".rstrip("0").rstrip(".")


def deg(a):
    return math.radians(a)
