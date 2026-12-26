"""Cabinet hardware: 35 mm cup-hinge bores in a door (with the screw marks of the 45 / 9.5 plate
pattern), or 32 mm system shelf-pin rows in a cabinet side.

Holes the bit's size are drilled (pecked); bigger ones are bored with a helix, and the hinge cups
cleared as a pocket. Positions are measured the way cabinet makers do: from the door's hinge edge
and its ends, and from the side panel's front and back edges."""
import math
from ..core.ir import Toolpath
from ..core.paths import helix_down
from ..core.schema import ParamError
from . import _contour as CT
from . import _pocket as PK
from . import _shapes as SH
from . import drill as DR

META = {"id": "drill.cabinet", "name": "Hinge cups / shelf pins", "category": "Holes",
        "blurb": "35 mm hinge cup bores, or 32 mm system shelf-pin rows",
        "description": "Hinge cups: 35 mm cup bores along a door's hinge edge (a set distance in, a set distance from each "
                       "end, more hinges spread between), with the two screw marks of the usual 45 / 9.5 plate pattern. "
                       "Shelf pins: rows of 5 mm holes 32 mm apart, a set distance from the front and back edges of a "
                       "cabinet side. The door or side lies with its bottom-left corner at X0 Y0 (or set the corner)."}

HINGE = {"make": ["hinge cups"]}
PINS = {"make": ["shelf pins"]}
PARAMS = {
    "make": {"type": "choice", "label": "Make", "default": "hinge cups", "options": ["hinge cups", "shelf pins"]},
    "x0": {"type": "length", "label": "Panel corner X", "default": 0, "help": "the panel's bottom-left corner"},
    "y0": {"type": "length", "label": "Panel corner Y", "default": 0},
    "panel_len": {"type": "length", "label": "Panel length (Y)", "default": 700, "min": 50,
                  "help": "the door's height or the side's height, along Y"},
    "panel_w": {"type": "length", "label": "Panel width (X)", "default": 400, "min": 30, "when": PINS},
    "hinge_side": {"type": "choice", "label": "Hinge edge", "default": "left", "options": ["left", "right"], "when": HINGE},
    "hinges": {"type": "int", "label": "Hinges", "default": 2, "min": 1, "max": 8, "when": HINGE},
    "cup_d": {"type": "length", "label": "Cup Ø", "default": 35, "min": 5, "when": HINGE},
    "cup_depth": {"type": "length", "label": "Cup depth", "default": 13, "min": 0.5, "when": HINGE},
    "cup_edge": {"type": "length", "label": "Cup edge from door edge", "default": 4, "min": 0, "when": HINGE,
                 "help": "the boring distance (3 to 6 on most hinges)"},
    "from_end": {"type": "length", "label": "Hinge from the ends", "default": 100, "min": 20, "when": HINGE,
                 "help": "door end to the cup's center; more hinges are spread evenly between"},
    "screws": {"type": "choice", "label": "Screw marks", "default": "45 / 9.5", "options": ["45 / 9.5", "48 / 6", "none"],
               "when": HINGE, "help": "the plate screws: apart along the edge / further in than the cup's center"},
    "mark_depth": {"type": "length", "label": "Mark depth", "default": 2, "min": 0.1, "when": HINGE,
                   "help": "a short spot for each screw (or bored to the hole Ø below if the bit is smaller)"},
    "screw_d": {"type": "length", "label": "Screw hole Ø", "default": 0, "min": 0, "when": HINGE,
                "help": "0 = a spot the bit's size"},
    "pin_d": {"type": "length", "label": "Pin hole Ø", "default": 5, "min": 1, "when": PINS},
    "pin_depth": {"type": "length", "label": "Pin hole depth", "default": 10, "min": 0.5, "when": PINS},
    "setback": {"type": "length", "label": "Rows in from front / back", "default": 37, "min": 5, "when": PINS,
                "help": "the 32 mm system's 37 mm"},
    "pitch": {"type": "length", "label": "Hole spacing", "default": 32, "min": 5, "when": PINS},
    "first": {"type": "length", "label": "First hole from the bottom", "default": 96, "min": 5, "when": PINS},
    "last": {"type": "length", "label": "Last hole from the top", "default": 96, "min": 5, "when": PINS},
    "peck": {"type": "length", "label": "Peck depth", "default": 4, "min": 0, "help": "for drilled holes; 0 = straight in"},
    "stepdown": {"type": "length", "label": "Max stepdown", "default": 3, "min": 0.01},
    "stepover": {"type": "percent", "label": "Stepover", "default": 45, "min": 5, "max": 90, "help": "% of the bit, in the cups"},
    "feed": {"type": "feed", "label": "Feed", "default": 1000, "min": 1},
    "plunge": {"type": "feed", "label": "Plunge feed", "default": 300, "min": 1},
    "ramp_angle": {"type": "angle", "label": "Ramp angle", "default": 3, "min": 0, "max": 30},
}


def holes(tp, ctx, p, pts, d, depth):
    """Holes of Ø d: drilled when the bit is that size, bored with a helix when it is smaller."""
    D = 2 * ctx.tool.radius
    if d < D - 0.05:
        raise ParamError(f"the {d:g} holes are smaller than the {D:g} bit: use a {d:g} bit or smaller")
    pts = DR.shortest(pts)
    if d <= D + 0.05:
        q = {"depth": depth, "peck": p["peck"], "retract": 2, "dwell": 0, "feed": p["plunge"], "travel": "safe Z"}
        tp.extend(DR.drill_at(q, ctx, pts))
        return "drilled"
    rh = (d - D) / 2
    for x, y in pts:
        tp.rapid(z=ctx.safe_z)
        tp.rapid(x + rh, y)
        tp.rapid(z=ctx.top + ctx.clearance)
        tp.feed(z=ctx.top, f=p["plunge"])
        helix_down(tp, x, y, rh, ctx.top, ctx.top - depth, p["ramp_angle"], False, p["feed"])
        tp.feed(x, y, f=p["feed"])   # off the wall before lifting
        tp.rapid(z=ctx.safe_z)
    return "bored"


def generate(p, ctx):
    tp = Toolpath()
    tp.rapid(z=ctx.safe_z)
    x0, y0, L = p["x0"], p["y0"], p["panel_len"]
    if p["make"] == "hinge cups":
        n, fe, cd = p["hinges"], p["from_end"], p["cup_d"]
        if n > 1 and 2 * fe >= L:
            raise ParamError(f"hinges {fe:g} from each end don't fit a {L:g} door", fix={"set": {"from_end": round(L / 5)}})
        ys = [y0 + L / 2] if n == 1 else [y0 + fe + (L - 2 * fe) * k / (n - 1) for k in range(n)]
        inward = 1 if p["hinge_side"] == "left" else -1
        edge = x0   # the hinge edge's X (on the right: the corner X is that edge)
        if p["hinge_side"] == "right":
            ctx.note("hinge edge on the right: Panel corner X is that edge")
        cx = edge + inward * (p["cup_edge"] + cd / 2)
        q = {"stepover": p["stepover"], "stepdown": p["stepdown"], "feed": p["feed"], "plunge": p["plunge"],
             "ramp_angle": p["ramp_angle"], "pattern": "offset", "direction": "auto"}
        for y in ys:
            PK.run(tp, ctx, SH.paths_query([CT.circle(cx, y, cd / 2)], f"the {cd:g} cup"), q, p["cup_depth"])
        msg = f"{n} hinge cup{'s' if n > 1 else ''} Ø{cd:g} x {p['cup_depth']:g} deep, centres {abs(cx - edge):g} in, at Y " + \
              ", ".join(f"{y:g}" for y in ys)
        if p["screws"] != "none":
            apart, inset = (45, 9.5) if p["screws"].startswith("45") else (48, 6)
            sx = cx + inward * inset
            pts = [(sx, y + s * apart / 2) for y in ys for s in (-1, 1)]
            sd = p["screw_d"] or 2 * ctx.tool.radius
            how = holes(tp, ctx, p, pts, sd, p["mark_depth"])
            msg += f"; screw marks {p['screws']} ({how})"
        ctx.note(msg)
    else:
        W, sb, pitch = p["panel_w"], p["setback"], p["pitch"]
        if 2 * sb >= W:
            raise ParamError(f"rows {sb:g} in from each edge don't fit a {W:g} side", fix={"set": {"setback": round(W / 4)}})
        span = L - p["first"] - p["last"]
        if span < 0:
            raise ParamError("the first and last holes overlap: less from the bottom / top", fix={"set": {"first": round(L / 3), "last": round(L / 3)}})
        k = int(span / pitch + 1e-9) + 1
        ys = [y0 + p["first"] + pitch * i for i in range(k)]
        pts = [(x, y) for x in (x0 + sb, x0 + W - sb) for y in ys]
        how = holes(tp, ctx, p, pts, p["pin_d"], p["pin_depth"])
        ctx.note(f"2 rows of {k} shelf-pin holes Ø{p['pin_d']:g} x {p['pin_depth']:g}, {pitch:g} apart, {sb:g} in ({how})")
    tp.rapid(z=ctx.safe_z)
    return tp
