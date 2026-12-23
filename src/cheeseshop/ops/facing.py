import math
from ..core.ir import Toolpath
from ..core.paths import z_levels, approach
from . import _common as c

META = {"id": "facing.zigzag", "name": "Facing", "category": "Facing",
        "blurb": "Flatten the stock top over a rectangle",
        "description": "Surface a rectangular area, starting and ending off the stock. Zig-zag "
                       "cuts both ways (fastest). One-way cuts every row in the chosen direction "
                       "and lifts to return (better finish)."}

PARAMS = {
    "x": {"type": "length", "label": "Corner X", "default": 0},
    "y": {"type": "length", "label": "Corner Y", "default": 0},
    "width": {"type": "length", "label": "Width (X)", "default": 100, "min": 0.01},
    "length": {"type": "length", "label": "Length (Y)", "default": 60, "min": 0},
    **c.depth(0.5),
    "pattern": {"type": "choice", "label": "Pattern", "default": "zigzag",
                "options": ["zigzag", "one-way"]},
    **c.DIRECTION,
    **c.stepover(60),
    **c.feeds(1500, 400),
}


# show what applies: the cut direction only steers one-way rows (zigzag cuts both ways)
PARAMS["direction"] = {**PARAMS["direction"], "when": {"pattern": ["one-way"]}}


def generate(p, ctx):
    tp = Toolpath()
    r = ctx.tool.radius
    s = ctx.tool.diameter * p["stepover"] / 100
    over = 1 if ctx.units == "mm" else 1 / 25.4   # 1 mm past the edge
    xa, xb = p["x"] - r - over, p["x"] + p["width"] + r + over
    L = p["length"]
    n = math.ceil(L / s) + 1 if L > 0 else 1
    ys = [p["y"] + (L * k / (n - 1) if n > 1 else 0) for k in range(n)]
    one_way = p["pattern"] == "one-way"
    # rows step toward +Y, so uncut stock is on the +Y side of the tool. Climb (M3) keeps
    # the uncut side on the right of travel: cut in -X. Conventional: cut in +X.
    if one_way:
        x_from, x_to = (xb, xa) if c.climb(p, ctx) else (xa, xb)
    else:
        x_from, x_to = xa, xb
    lift = ctx.top + ctx.clearance

    for z in z_levels(ctx.top, p["depth"], p["stepdown"]):
        approach(tp, ctx, x_from, ys[0], p["plunge"])
        tp.feed(z=z, f=p["plunge"])
        left = True
        for k, y in enumerate(ys):
            if one_way:
                if k:
                    tp.rapid(z=lift)
                    tp.rapid(x_from, y)
                    tp.feed(z=z, f=p["plunge"])  # off the stock: plunges in air
                tp.feed(x=x_to, f=p["feed"])
            else:
                if k:
                    tp.feed(y=y, f=p["feed"])
                tp.feed(x=x_to if left else x_from, f=p["feed"])
                left = not left
    return tp
