import math
from ..core.ir import Toolpath
from ..core.paths import z_levels, approach, ramp_entry, rect_corners
from ..core.schema import ParamError
from . import _common as c
from . import _through

META = {"id": "profile.rect", "name": "Rectangle profile", "category": "Profiles",
        "blurb": "Cut around a rectangle",
        "description": "Cut around a rectangle: outside (part), inside (hole) or on the line. "
                       "Optional holding tabs on the last passes, and a finishing pass."}

PARAMS = {
    "x": {"type": "length", "label": "Corner X", "default": 0},
    "y": {"type": "length", "label": "Corner Y", "default": 0},
    "width": {"type": "length", "label": "Width (X)", "default": 80, "min": 0.01},
    "length": {"type": "length", "label": "Length (Y)", "default": 50, "min": 0.01},
    "side": {"type": "choice", "label": "Tool side", "default": "outside",
             "options": ["outside", "inside", "on"]},
    **_through.FIELDS,
    "depth": _through.depth_hidden_when_through(c.depth(6)["depth"]),
    "stepdown": c.depth(6)["stepdown"],
    **c.feeds(1000, 300),
    **c.DIRECTION,
    **c.entry("plunge", "ramp"),
    "ramp_angle": {**c.RAMP["ramp_angle"], "default": 5},
    **c.FINISH,
    "tabs_per_side": {"type": "int", "label": "Tabs per side", "default": 0, "min": 0, "max": 10},
    "tab_width": {"type": "length", "label": "Tab width", "default": 8, "min": 0.1},
    "tab_height": {"type": "length", "label": "Tab height", "default": 2, "min": 0.1},
}


# show what applies: the finish allowance needs an outside or inside profile; tab sizes need tabs
PARAMS["finish"] = {**PARAMS["finish"], "when": {"side": ["outside", "inside"]}}
for _k in ("tab_width", "tab_height"):
    PARAMS[_k] = {**PARAMS[_k], "when": {"tabs_per_side": [">0"]}}


def _tab_spans(E, n, half):
    spans = []
    for i in range(n):
        t = E * (i + 1) / (n + 1)
        u, v = max(0.0, t - half), min(E, t + half)
        if spans and u <= spans[-1][1]:
            spans[-1] = (spans[-1][0], v)
        else:
            spans.append((u, v))
    return spans


def generate(p, ctx):
    _through.note(p, ctx)
    tp = Toolpath()
    r = ctx.tool.radius
    side = p["side"]
    fa = p["finish"]
    if fa > 0 and side == "on":
        ctx.warn("finish allowance needs an outside or inside profile; ignored")
        fa = 0.0
    sgn = {"outside": 1, "inside": -1, "on": 0}[side]
    climb = c.climb(p, ctx)
    ccw = (side == "inside") == climb  # outside climb = CW, inside climb = CCW
    entry = c.pick_entry(p, ctx, "ramp", "ramp")
    angle = p["ramp_angle"] if entry == "ramp" else 0

    bottom = ctx.top - p["depth"]
    tab_z = bottom + p["tab_height"]
    tabs = p["tabs_per_side"]
    if tabs and p["tab_height"] >= p["depth"]:
        ctx.warn("Tabs left out: Tab height must be less than the depth")
        tabs = 0
    half = p["tab_width"] / 2 + r
    levels = z_levels(ctx.top, p["depth"], p["stepdown"])

    def contour(off, angle, first):
        """One full profile at tool-center offset `off` from the drawn rectangle."""
        x0, y0 = p["x"] - off, p["y"] - off
        x1, y1 = p["x"] + p["width"] + off, p["y"] + p["length"] + off
        if x0 > x1 or y0 > y1:
            raise ParamError(f"opening is smaller than the {ctx.tool.diameter:g} tool"
                             + (" plus finish allowance" if fa else ""))
        pts = rect_corners(x0, y0, x1, y1, ccw)
        edges = []
        for a, b in zip(pts, pts[1:]):
            E = math.hypot(b[0] - a[0], b[1] - a[1])
            edges.append((a, b, E, _tab_spans(E, tabs, half) if tabs and E > 0 else []))

        def at(a, b, E, d):
            return (a[0] + (b[0] - a[0]) * d / E, a[1] + (b[1] - a[1]) * d / E)

        a0, b0, E0, spans0 = edges[0]
        if first:
            approach(tp, ctx, a0[0], a0[1], p["plunge"])
        else:  # finishing: drop in at the corner of the slot already cut
            tp.rapid(z=ctx.top + ctx.clearance)
            tp.rapid(a0[0], a0[1])
            tp.feed(z=ctx.top, f=p["plunge"])
        z_prev = ctx.top
        for z in levels:
            tabbed = tabs and z < tab_z - 1e-9
            ramp_to = b0
            if tabbed and spans0:
                ramp_to = at(a0, b0, E0, spans0[0][0])
            ramp_entry(tp, a0, ramp_to, z_prev, z, angle, p["feed"], p["plunge"],
                       ctx if angle else None)
            for a, b, E, spans in edges:
                if tabbed:
                    for u, v in spans:
                        pu, pv = at(a, b, E, u), at(a, b, E, v)
                        tp.feed(pu[0], pu[1], z, f=p["feed"])
                        tp.feed(z=tab_z, f=p["plunge"])
                        tp.feed(pv[0], pv[1], f=p["feed"])
                        tp.feed(z=z, f=p["plunge"])
                tp.feed(b[0], b[1], z, f=p["feed"])
            z_prev = z

    o = sgn * r
    contour(o + sgn * fa, angle, True)
    if fa > 0:
        contour(o, 0, False)
    return tp
