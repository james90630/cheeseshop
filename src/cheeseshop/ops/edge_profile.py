"""Edge: chamfer or round-over along a shape's edge (a part's outline or a hole's).

A V-bit chamfers in one path on the line, its tip at the depth that gives the width asked for.
Any other bit (and every round-over) steps down the edge in passes, each a little further out and
deeper, so the bit's corner (flat) or its ball (ball nose) follows the chamfer line or the quarter
circle. The passes are offsets of the shape, from the 'offsets' engine."""
import json
import math
from ..core.ir import Toolpath
from ..core.paths import z_levels
from ..core.schema import ParamError
from . import _common as c
from . import _engine as E
from . import _shapes as SH
from . import _pocket as PK

META = {"id": "edge.profile", "name": "Edge: chamfer / round-over", "category": "Profiles",
        "blurb": "Chamfer or round over the edge of a part or a hole",
        "description": "Chamfers or rounds over the edge of a shape: a rectangle, circle, oval and the rest, a drawing "
                       "or lettering. A V-bit chamfers in one path on the line. A ball nose or flat end mill steps down "
                       "the edge in passes that follow the chamfer or the quarter circle (more steps = smoother). "
                       "Outside = the edge of a part; inside = the edge of a hole."}

PARAMS = {
    **SH.SHAPE_FIELDS,
    "edge": {"type": "choice", "label": "Edge", "default": "chamfer", "options": ["chamfer", "round-over"]},
    "size": {"type": "length", "label": "Size", "default": 3, "min": 0.05,
             "help": "chamfer: its width on the top face; round-over: its radius"},
    "side": {"type": "choice", "label": "Edge of", "default": "outside", "options": ["outside", "inside"],
             "help": "outside = the shape is the part (its outline); inside = the shape is a hole"},
    "steps": {"type": "int", "label": "Steps", "default": 10, "min": 2, "max": 60,
              "help": "passes down the edge with a ball nose or flat end mill (a V-bit chamfers in one path)"},
    "stepdown": {"type": "length", "label": "Max stepdown", "default": 3, "min": 0.01,
                 "help": "V-bit chamfer: passes no deeper than this"},
    **c.feeds(1000, 300),
    **c.DIRECTION,
    **c.RAMP,
}


def passes(p, tool):
    """[(offset toward the waste, tip depth below the top)] for the bit."""
    w, r = p["size"], tool.radius
    if p["edge"] == "chamfer" and tool.kind == "vbit":
        half = math.radians(tool.angle / 2)
        if w > tool.radius + 1e-9:
            raise ParamError(f"a {w:g} chamfer is wider than the {tool.diameter:g} V-bit can cut (at most {tool.radius:g})",
                             fix={"set": {"size": round(tool.radius, 3)}})
        return [(0.0, w / math.tan(half))]
    if tool.kind == "vbit":
        raise ParamError("a round-over needs a ball nose or flat end mill", fix={"bit": "ball-1/4"})
    n, out = p["steps"], []
    rb = r if tool.kind == "ball" else 0.0
    for k in range(1, n + 1):
        t = k / n
        if p["edge"] == "chamfer":       # a 45 degree line from w in on the top down to w down the side
            xs, zs, nx, nz = -w + w * t, -w * t, math.sqrt(0.5), math.sqrt(0.5)
        else:                            # the quarter circle about (-R, -R)
            a = math.pi / 2 * t
            xs, zs, nx, nz = -w + w * math.sin(a), -w + w * math.cos(a), math.sin(a), math.cos(a)
        if rb > 0:
            off, z = xs + rb * nx, zs + rb * nz - rb
        else:
            off, z = xs + r, zs
        if z < -1e-6:
            out.append((off, -z))
    return out


def generate(p, ctx):
    tool = ctx.tool
    if tool.kind == "vbit" and not 0 < tool.angle < 180:
        raise ParamError("the V-bit needs its angle (Tools)")
    ps = passes(p, tool)
    sign = 1.0 if p["side"] == "outside" else -1.0
    climb = c.climb(p, ctx)
    q = dict(SH.query(p), offsets=[sign * o for o, _ in ps], climb=(p["side"] == "inside") == climb)
    r = E.call("offsets", q)
    for w in r.get("warnings", []):
        ctx.warn(w)
    if r.get("notes"):
        ctx.note(r["notes"] + f"; {p['edge']} {p['size']:g}, {len(ps)} pass{'es' if len(ps) > 1 else ''}")
    sets = json.loads(E.pick(r, "offsets.json")["text"])["sets"]
    tp = Toolpath()
    if tool.kind == "vbit" and p["edge"] == "chamfer":   # one path, in passes no deeper than the stepdown
        rings = [[tuple(v) for v in q] for q in sets[0]]
        for pts in rings:
            if tp.x is not None:
                pts = PK._nearest(pts, tp.x, tp.y)
            z_prev = ctx.top
            PK._over(tp, ctx, pts[0][0], pts[0][1], ctx.top, p["plunge"])
            for z in z_levels(ctx.top, ps[0][1], p["stepdown"]):
                PK.ring(tp, ctx, pts, z_prev, z, p["feed"], p["plunge"], p["ramp_angle"])
                z_prev = z
            tp.rapid(z=ctx.top + ctx.clearance)
    else:
        z_prev = ctx.top
        for (off, d), rings in zip(ps, sets):
            z = ctx.top - d
            for q in rings:
                pts = [tuple(v) for v in q]
                if tp.x is not None:
                    pts = PK._nearest(pts, tp.x, tp.y)
                PK._over(tp, ctx, pts[0][0], pts[0][1], max(z, z_prev), p["plunge"], quick=False)
                PK.ring(tp, ctx, pts, max(z, z_prev), z, p["feed"], p["plunge"], p["ramp_angle"])
            z_prev = z
    if not tp.moves:
        raise ParamError("nothing to cut: the edge is too small for this bit")
    tp.rapid(z=ctx.safe_z)
    return tp
