import math
from ..core.ir import Toolpath
from ..core.paths import relocate, z_levels, approach, ramp_entry, rect_corners, helix_down
from ..core.schema import ParamError
from . import _common as c
from ._pocket import DOGBONE

META = {"id": "pocket.rect", "name": "Rectangular pocket", "category": "Pockets",
        "blurb": "Clear a rectangular recess to a depth",
        "description": "Clears a rectangle. Offset: closed loops from the center out. Spiral: "
                       "one continuous path out, no stops. Zig-zag: back-and-forth rows, then a "
                       "wall pass. Corners keep the tool radius."}

PARAMS = {
    "x": {"type": "length", "label": "Corner X", "default": 0},
    "y": {"type": "length", "label": "Corner Y", "default": 0},
    "width": {"type": "length", "label": "Width (X)", "default": 60, "min": 0.01},
    "length": {"type": "length", "label": "Length (Y)", "default": 40, "min": 0.01},
    **c.depth(5),
    "pattern": {"type": "choice", "label": "Pattern", "default": "offset",
                "options": ["offset", "spiral", "zigzag"]},
    **c.stepover(45, 70),
    **c.feeds(1000, 300),
    **c.DIRECTION,
    **c.entry("plunge", "ramp", "helix"),
    **c.RAMP,
    **c.FINISH,
    **DOGBONE,
}


def bones(pts, wall, pocket, style, r):
    """The wall pass with a dogbone (or T-bone) at each corner: out to touch the corner and back."""
    if style == "round":
        return pts
    (wx0, wy0, wx1, wy1), (px0, py0, px1, py1) = wall, pocket
    across = (px1 - px0) >= (py1 - py0)   # T-bone: along the longer side
    out = []
    for x, y in pts:
        out.append((x, y))
        for (vx, vy), (cx, cy) in (((wx0, wy0), (px0, py0)), ((wx1, wy0), (px1, py0)), ((wx1, wy1), (px1, py1)), ((wx0, wy1), (px0, py1))):
            if abs(x - vx) < 1e-9 and abs(y - vy) < 1e-9 and (x, y) not in out[:-1]:
                if style == "dogbone":
                    k = r / math.sqrt(2)
                    to = (cx + math.copysign(k, vx - cx), cy + math.copysign(k, vy - cy))
                elif across:
                    to = (cx, vy)
                else:
                    to = (vx, cy)
                out += [to, (x, y)]
    return out


def generate(p, ctx):
    tp = Toolpath()
    r = ctx.tool.radius
    s = ctx.tool.diameter * p["stepover"] / 100
    fa = p["finish"]
    # tool-center wall rectangle, then the roughing rectangle inset by the finish allowance
    wx0, wy0 = p["x"] + r, p["y"] + r
    wx1, wy1 = p["x"] + p["width"] - r, p["y"] + p["length"] - r
    if wx0 > wx1 + 1e-9 or wy0 > wy1 + 1e-9:
        raise ParamError(f"pocket is smaller than the {ctx.tool.diameter:g} tool",
                         fix={"bit_under": min(p["width"], p["length"])})
    box = (p["x"], p["y"], p["x"] + p["width"], p["y"] + p["length"])
    cx0, cy0, cx1, cy1 = wx0 + fa, wy0 + fa, wx1 - fa, wy1 - fa
    if cx0 > cx1 + 1e-9 or cy0 > cy1 + 1e-9:
        raise ParamError("finish allowance is too big for this pocket", fix={"set": {"finish": 0}})

    loops, k = [], 0
    while True:
        x0, y0, x1, y1 = cx0 + k * s, cy0 + k * s, cx1 - k * s, cy1 - k * s
        if x0 > x1 + 1e-9 or y0 > y1 + 1e-9:
            break
        loops.append((x0, y0, max(x0, x1), max(y0, y1)))
        k += 1
    loops.reverse()  # innermost first

    ix0, iy0, ix1, iy1 = loops[0]
    if ix1 - ix0 >= iy1 - iy0:
        my = (iy0 + iy1) / 2
        a, b = (ix0, my), (ix1, my)
    else:
        mx = (ix0 + ix1) / 2
        a, b = (mx, iy0), (mx, iy1)
    ccw = c.climb(p, ctx)  # climb inside a pocket = CCW with an M3 spindle
    entry = c.pick_entry(p, ctx, "ramp", "ramp")
    hc = ((cx0 + cx1) / 2, (cy0 + cy1) / 2)
    rh = min(r * 0.5, (cx1 - cx0) / 2, (cy1 - cy0) / 2)
    if entry == "helix" and rh < 0.1 * r:
        ctx.warn("no room for a helix; ramping instead")
        entry = "ramp"
    start = (hc[0] + rh, hc[1]) if entry == "helix" else a

    approach(tp, ctx, start[0], start[1], p["plunge"])
    z_prev = ctx.top
    for z in z_levels(ctx.top, p["depth"], p["stepdown"]):
        if z_prev < ctx.top:   # back to the entry point over the cleared floor, not through it
            relocate(tp, ctx, start[0], start[1], z_prev, p["plunge"])
        # 1. get down to z
        if entry == "helix":
            tp.feed(start[0], start[1], f=p["feed"])
            helix_down(tp, hc[0], hc[1], rh, z_prev, z, p["ramp_angle"], not ccw, p["feed"])
        elif entry == "ramp":
            tp.feed(a[0], a[1], f=p["feed"])
            ramp_entry(tp, a, b, z_prev, z, p["ramp_angle"], p["feed"], p["plunge"], ctx)
            tp.feed(b[0], b[1], f=p["feed"])
        else:
            tp.feed(a[0], a[1], f=p["feed"])
            tp.feed(z=z, f=p["plunge"])
            tp.feed(b[0], b[1], f=p["feed"])
        # 2. clear the area
        if p["pattern"] == "zigzag":
            n = max(1, math.ceil((cy1 - cy0) / s - 1e-9))
            fwd = True
            for i in range(n + 1):
                y = cy0 + (cy1 - cy0) * i / n
                tp.feed(cx0 if fwd else cx1, y, f=p["feed"])
                tp.feed(cx1 if fwd else cx0, y, f=p["feed"])
                fwd = not fwd
            wpts = rect_corners(*loops[-1], ccw)  # wall pass in the chosen direction
            if fa <= 0:
                wpts = bones(wpts, (wx0, wy0, wx1, wy1), box, p["dogbone"], r)
            for x, y in wpts:
                tp.feed(x, y, f=p["feed"])
        else:
            last = len(loops) - 1
            for i, lp in enumerate(loops):
                pts = rect_corners(*lp, ccw)
                if p["pattern"] == "spiral" and i < last:
                    pts = pts[:-1]  # don't close the loop: run straight on to the next one out
                if i == last and fa <= 0:
                    pts = bones(pts, (wx0, wy0, wx1, wy1), box, p["dogbone"], r)
                for x, y in pts:
                    tp.feed(x, y, f=p["feed"])
        z_prev = z

    if fa > 0:  # finishing: one light pass on the wall at each depth, top down
        tp.rapid(z=ctx.top + ctx.clearance)
        tp.rapid(wx0, wy0)
        for z in z_levels(ctx.top, p["depth"], p["stepdown"]):
            tp.feed(z=z, f=p["plunge"])
            for x, y in bones(rect_corners(wx0, wy0, wx1, wy1, ccw), (wx0, wy0, wx1, wy1), box, p["dogbone"], r):
                tp.feed(x, y, f=p["feed"])
    return tp
