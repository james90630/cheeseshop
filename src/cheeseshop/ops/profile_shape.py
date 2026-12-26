"""Cut any drawn shape out of the sheet: every closed outline in an SVG or DXF, cut on the
outside, the inside or on the line, down in passes with a ramp on each level and holding tabs.

The file is read and the tool-centre paths are offset in JavaScript (V-Carve Studio's importer
and the Clipper library, bundled with the V-carve engine); the passes, ramps and tabs here are
the same as the other ops that cut parts out (_contour.cut_loop)."""
import json
from ..core.ir import Toolpath
from ..core.schema import ParamError
from . import _common as c
from . import _engine as E
from . import _through
from . import _lettering as LT
from ._contour import Loop, cut_loop, finish_lap

META = {"id": "profile.shape", "name": "Shape cutout (SVG / DXF)", "category": "Profiles",
        "blurb": "Cut out SVG / DXF shapes",
        "description": "Cuts every closed shape in an SVG or DXF file, or lettering in an outline font, out "
                       "of the sheet. Auto: outer "
                       "outlines are cut on the outside and the holes in them on the inside, holes "
                       "first. Ramped entry on every pass, holding tabs on the last passes. Open "
                       "lines are skipped."}

PARAMS = {
    "file": {"type": "file", "label": "SVG / DXF file", "default": "", "accept": ".svg,.dxf"},
    "cx": {"type": "length", "label": "Center X", "default": 100},
    "cy": {"type": "length", "label": "Center Y", "default": 100},
    "fitWidth": {"type": "length", "label": "Fit width", "default": 0, "min": 0,
                 "help": "0 = the file's size; with Fit height too, fits inside both"},
    "fitHeight": {"type": "length", "label": "Fit height", "default": 0, "min": 0, "help": "0 = the file's size"},
    "rotate": {"type": "angle", "label": "Rotate", "default": 0},
    "mirror": {"type": "bool", "label": "Mirror", "default": False},
    "side": {"type": "choice", "label": "Tool side", "default": "auto",
             "options": ["auto", "outside", "inside", "on"],
             "help": "auto = outer outlines outside (parts), shapes inside them inside (holes)"},
    **_through.FIELDS,
    "depth": _through.depth_hidden_when_through(c.depth(6)["depth"]),
    "stepdown": c.depth(6)["stepdown"],
    **c.feeds(1000, 300),
    **c.DIRECTION,
    "ramp_angle": {"type": "angle", "label": "Ramp angle", "default": 4, "min": 0.5, "max": 30,
                   "help": "each pass slopes down along the outline instead of plunging"},
    "tabs": {"type": "int", "label": "Tabs per shape", "default": 4, "min": 0, "max": 40,
             "help": "0 = no tabs"},
    "tab_spacing": {"type": "length", "label": "Tab spacing", "default": 0, "min": 0,
                    "help": "0 = use Tabs per shape. Otherwise one tab about every this far around each outline."},
    "tab_width": {"type": "length", "label": "Tab width", "default": 8, "min": 0.1},
    "tab_height": {"type": "length", "label": "Tab height", "default": 2, "min": 0.1},
    "tab_holes": {"type": "bool", "label": "Tabs on holes", "default": True,
                  "help": "off = holes are cut free (small slugs can be thrown)"},
    "dogbone": {"type": "choice", "label": "Corners", "default": "round", "options": ["round", "dogbone", "T-bone"],
                "help": "round = the bit's radius stays in inside corners; dogbone / T-bone = the bit runs into each "
                        "inside corner so a square part fits (T-bone: along the longer side)"},
    "finish": {"type": "length", "label": "Finish allowance", "default": 0, "min": 0, "adv": True,
               "help": "0 = off. Roughs this far off the line, then one full-depth pass on it"},
    "lead": {"type": "bool", "label": "Lead in/out arcs", "default": True, "adv": True,
             "help": "the finish pass comes onto the line and leaves it on a curve: no mark where it starts"},
}


# the shapes can also be lettering (Lettering fields, shown when Shapes is lettering)
_FILE_ONLY = ("file", "fitWidth", "fitHeight")
_p, PARAMS = PARAMS, {"source": {"type": "choice", "label": "Shapes", "default": "file", "options": ["file", "lettering"],
                                 "help": "file = the SVG / DXF below; lettering = text in a font you pick"}}
for _k, _v in _p.items():
    if _k in _FILE_ONLY:
        _v["when"] = {"source": ["file"], **_v.get("when", {})}
    PARAMS[_k] = _v
    if _k == "file":
        PARAMS.update(LT.fields({"source": ["lettering"]}))


def _orient(pts, ccw):
    a = sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(pts, pts[1:] + pts[:1]))
    return pts if (a > 0) == ccw else pts[::-1]


def _start_near(pts, x, y):
    """The same loop, starting at the corner nearest (x, y): shorter moves between shapes."""
    if x is None:
        return pts
    k = min(range(len(pts)), key=lambda i: (pts[i][0] - x) ** 2 + (pts[i][1] - y) ** 2)
    return pts[k:] + pts[:k]


# show what applies: a finish allowance is ignored when the tool runs on the line
PARAMS["finish"] = {**PARAMS["finish"], "when": {"side": ["auto", "outside", "inside"]}}


def generate(p, ctx):
    _through.note(p, ctx)
    q = {k: p[k] for k in ("file", "cx", "cy", "fitWidth", "fitHeight", "rotate", "mirror", "side")}
    if p["source"] == "lettering":
        q.update(LT.engine_params(p), file="", fitWidth=0, fitHeight=0)
    elif not p["file"]:
        raise ParamError("load an SVG or DXF drawing to cut out, or set Shapes to lettering", fix={"load": "file"})
    q["toolDia"] = ctx.tool.diameter
    q["dogbone"] = "none" if p["dogbone"] == "round" else p["dogbone"]
    r = E.call("profilecut", q, [("too big to cut", {"set": {"fitWidth": 200}})]
               + ([("is smaller than the", {"bit": "flat-1/8"})] if ctx.tool.diameter > 3.2 else []))
    for w in r.get("warnings", []):
        ctx.warn(w)
    if r.get("notes"):
        ctx.note(r["notes"])
    shapes = json.loads(E.pick(r, "shapes.json")["text"])
    fa = p["finish"]
    rough = None
    if fa > 0:   # the roughing paths: the same shapes, the allowance further off the line
        rr = json.loads(E.pick(E.call("profilecut", dict(q, toolDia=ctx.tool.diameter + 2 * fa, dogbone="none")), "shapes.json")["text"])
        if [(s["side"], len(s["loops"])) for s in rr] == [(s["side"], len(s["loops"])) for s in shapes]:
            rough = [[[tuple(v) for v in lp] for lp in s["loops"]] for s in rr]
        else:
            ctx.warn("Finish pass left out: with the finish allowance, the bit no longer fits some shapes")
        if any(s["side"] == "on" for s in shapes):
            ctx.note("shapes cut on the line get no finish pass")

    depth, rad = p["depth"], ctx.tool.radius
    tabs_on = p["tabs"] > 0 or p["tab_spacing"] > 0
    if tabs_on and p["tab_height"] >= depth:
        ctx.warn("tab height is not less than the depth; tabs left out")
        tabs_on = False
    climb = c.climb(p, ctx)

    # inner shapes first (deepest nesting first), so a part is cut free last; within a level,
    # the next loop is the one starting nearest the tool
    todo = [(s["depth"], s["side"], [tuple(v) for v in lp],
             rough[si][li] if rough and s["side"] != "on" else None)
            for si, s in enumerate(shapes) for li, lp in enumerate(s["loops"]) if len(lp) >= 3]
    todo.sort(key=lambda t: -t[0])
    tp = Toolpath()
    x = y = None
    no_room = 0
    while todo:
        d = todo[0][0]
        level = [t for t in todo if t[0] == d]

        def dist(t):
            return 0 if x is None else min((v[0] - x) ** 2 + (v[1] - y) ** 2 for v in t[2])
        nxt = min(level, key=dist)
        todo.remove(nxt)
        _, side, pts, rpts = nxt
        # climb (M3 spindle): outside and on-the-line clockwise, inside anticlockwise
        ccw = (side == "inside") == climb
        pts = _start_near(_orient(list(pts), ccw), x, y)
        cut_pts = _start_near(_orient(list(rpts), ccw), x, y) if rpts else pts
        n = 0
        if tabs_on and (side != "inside" or p["tab_holes"]):
            L = Loop(cut_pts).L
            n = max(1, round(L / p["tab_spacing"])) if p["tab_spacing"] > 0 else p["tabs"]
            fit = int(0.5 * L // (p["tab_width"] + 2 * rad))   # tabs take at most half the outline
            if fit < n:
                no_room += 1
                n = fit
        tab_pts = cut_loop(tp, ctx, cut_pts, depth, p["stepdown"], p["feed"], p["plunge"], p["ramp_angle"],
                           n, p["tab_width"], p["tab_height"])
        if rpts:
            finish_lap(tp, ctx, pts, cut_pts, depth, p["feed"], p["plunge"], fa, p["lead"], tab_pts or (),
                       p["tab_width"], p["tab_height"] if tabs_on else 0)
        x, y = cut_pts[0]
    if no_room:
        ctx.note(f"{no_room} {'outline is' if no_room == 1 else 'outlines are'} too short for the tabs asked for; "
                 "fewer tabs there (narrower tabs fit more)")
    if not tp.moves:
        raise ParamError("Nothing to cut: the shapes are smaller than the bit, or none are loaded")
    return tp
