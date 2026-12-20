"""Cutting / cheese board: a board of a set size and shape (rounded rectangle, oval, or a paddle
with a handle), a juice groove round the inside, handle slots at the ends, a hanging hole, then
the outline cut out with holding tabs. One step, in that order."""
import math
from ..core.ir import Toolpath
from ..core.paths import z_levels
from ..core.schema import ParamError, validate
from . import _common as c
from . import _contour as CT
from . import _pocket as PK
from . import _shapes as SH
from . import profile_cut as PC
from . import profile_shape as PS

META = {"id": "project.board", "name": "Cutting / cheese board", "category": "Projects",
        "blurb": "Board with a juice groove, handle slots and hang hole, cut out",
        "description": "A cutting, cheese or serving board in one step: a rounded rectangle, an oval, or a paddle with a "
                       "handle; a juice groove round the inside (a ball nose bit gives the classic rounded groove); "
                       "handle slots through one or both ends; a hanging hole; then the outline cut out with tabs. "
                       "Round the edges over afterwards with Edge: chamfer / round-over."}

THICKNESS = "thickness"
NOT_OVAL = {"shape": ["rounded rectangle", "paddle (handle)"]}
GROOVE = {"groove": [True]}
PARAMS = {
    "shape": {"type": "choice", "label": "Shape", "default": "rounded rectangle",
              "options": ["rounded rectangle", "oval", "paddle (handle)"]},
    "cx": {"type": "length", "label": "Centre X", "default": 200, "help": "the middle of the board (not the handle)"},
    "cy": {"type": "length", "label": "Centre Y", "default": 130},
    "width": {"type": "length", "label": "Width (X)", "default": 380, "min": 40},
    "height": {"type": "length", "label": "Depth (Y)", "default": 250, "min": 40},
    "corner_r": {"type": "length", "label": "Corner radius", "default": 30, "min": 0, "when": NOT_OVAL},
    "handle_len": {"type": "length", "label": "Handle length", "default": 120, "min": 20,
                   "when": {"shape": ["paddle (handle)"]}, "help": "how far the handle sticks out on the right"},
    "handle_w": {"type": "length", "label": "Handle width", "default": 50, "min": 15, "when": {"shape": ["paddle (handle)"]}},
    "thickness": {"type": "length", "label": "Board thickness", "default": 19, "min": 3,
                  "help": "the stock thickness (Stock step) when it is set"},
    "groove": {"type": "bool", "label": "Juice groove", "default": True},
    "groove_in": {"type": "length", "label": "Groove in from the edge", "default": 20, "min": 3, "when": GROOVE,
                  "help": "edge of the board to the middle of the groove"},
    "groove_w": {"type": "length", "label": "Groove width", "default": 10, "min": 0.5, "when": GROOVE,
                 "help": "wider than the bit: passes side by side"},
    "groove_d": {"type": "length", "label": "Groove depth", "default": 5, "min": 0.2, "when": GROOVE},
    "groove_r": {"type": "length", "label": "Groove corner radius", "default": 25, "min": 0, "when": GROOVE,
                 "help": "round the groove's corners (its middle line)"},
    "handles": {"type": "choice", "label": "Handle slots", "default": "none", "options": ["none", "one end", "both ends"],
                "help": "finger slots through the board near the ends (left end first)"},
    "slot_len": {"type": "length", "label": "Slot length", "default": 90, "min": 20, "when": {"handles": ["one end", "both ends"]}},
    "slot_w": {"type": "length", "label": "Slot width", "default": 28, "min": 8, "when": {"handles": ["one end", "both ends"]}},
    "slot_in": {"type": "length", "label": "Slot in from the end", "default": 18, "min": 3, "when": {"handles": ["one end", "both ends"]}},
    "hang_hole": {"type": "length", "label": "Hanging hole Ø", "default": 0, "min": 0,
                  "help": "0 = none; at the right end (the handle's tip on a paddle)"},
    "cut_out": {"type": "bool", "label": "Cut it out", "default": True},
    "tabs": {"type": "int", "label": "Tabs", "default": 6, "min": 0, "max": 20, "when": {"cut_out": [True]}},
    "breakthrough": {"type": "length", "label": "Breakthrough", "default": 0.5, "min": 0},
    "stepdown": {"type": "length", "label": "Max stepdown", "default": 4, "min": 0.01},
    **PK.PATTERN,
    **c.stepover(45, 90),
    **c.feeds(1000, 300),
    **c.DIRECTION,
    **c.RAMP,
}


def _arc(cx, cy, r, a0, a1, out):
    n = max(2, math.ceil(abs(a1 - a0) * r / CT.SEG))
    for k in range(n + 1):
        a = a0 + (a1 - a0) * k / n
        out.append((cx + r * math.cos(a), cy + r * math.sin(a)))


def rrect(cx, cy, w, h, rc):
    """Rounded rectangle centred on (cx, cy), anticlockwise."""
    rc = max(0.0, min(rc, w / 2, h / 2))
    pts = PC.outline({"shape": "rounded rectangle" if rc > 1e-9 else "rectangle", "size_x": w, "size_y": h, "corner_r": rc})
    return [(cx + x, cy + y) for x, y in pts]


def paddle(cx, cy, w, h, rc, hl, hw):
    """A rounded-rectangle board with a round-ended handle on its right side, anticlockwise."""
    x0, y0, x1, y1 = cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2
    rc = max(0.0, min(rc, w / 2, (h - hw) / 2))
    out = []
    _arc(x1 + hl - hw / 2, cy, hw / 2, -math.pi / 2, math.pi / 2, out)       # the handle's round end
    out = [(x1, cy - hw / 2)] + out + [(x1, cy + hw / 2)]
    if rc > 1e-9:
        _arc(x1 - rc, y1 - rc, rc, 0, math.pi / 2, out)
        _arc(x0 + rc, y1 - rc, rc, math.pi / 2, math.pi, out)
        _arc(x0 + rc, y0 + rc, rc, math.pi, 1.5 * math.pi, out)
        _arc(x1 - rc, y0 + rc, rc, 1.5 * math.pi, 2 * math.pi, out)
    else:
        out += [(x1, y1), (x0, y1), (x0, y0), (x1, y0)]
    clean = [out[0]]
    for q in out[1:]:
        if math.dist(q, clean[-1]) > 1e-9:
            clean.append(q)
    return clean


def _groove(tp, ctx, p, loops):
    """The groove: each loop (inside out) ramped down along itself, level by level."""
    levels = z_levels(ctx.top, p["groove_d"], p["stepdown"])
    climb = c.climb(p, ctx)
    z_prev = ctx.top
    for z in levels:
        for pts in loops:
            pts = pts if climb else pts[::-1]
            if tp.x is not None:
                pts = PK._nearest(pts, tp.x, tp.y)
            PK._over(tp, ctx, pts[0][0], pts[0][1], z_prev, p["plunge"])
            PK.ring(tp, ctx, pts, z_prev, z, p["feed"], p["plunge"], p.get("ramp_angle", 3))
        z_prev = z
    tp.rapid(z=ctx.safe_z)


def generate(p, ctx):
    W, H, T = p["width"], p["height"], p["thickness"]
    r = ctx.tool.radius
    cx, cy, shape = p["cx"], p["cy"], p["shape"]
    rc = p["corner_r"] if shape != "oval" else 0
    if shape == "paddle (handle)" and p["handle_w"] > H - 2 * min(rc, W / 2) + 1e-9:
        raise ParamError(f"the {p['handle_w']:g} handle is wider than the board's straight side",
                         fix={"set": {"handle_w": round(max(15, (H - 2 * rc) * 0.8), 1)}})
    deep = T + p["breakthrough"]
    tp = Toolpath()
    notes = [f"{shape} board {W:g} x {H:g} x {T:g}"]

    # the handle slots: where they are decides how far in the groove runs at the ends
    slots = []
    if p["handles"] != "none":
        if shape == "paddle (handle)":
            ctx.warn("a paddle has its handle: the handle slots are left out")
        else:
            sl, sw, si = p["slot_len"], p["slot_w"], p["slot_in"]
            if sl > H - 2 * si:
                raise ParamError(f"the {sl:g} slots don't fit across the {H:g} board", fix={"set": {"slot_len": round(H * 0.4, 1)}})
            if sw <= 2 * r:
                raise ParamError(f"the {sw:g} slots are narrower than the {2 * r:g} bit", fix={"set": {"slot_w": round(2 * r + 4, 1)}})
            ends = [-1] if p["handles"] == "one end" else [-1, 1]
            for e in ends:
                sx = cx + e * (W / 2 - si - sw / 2)
                if shape == "oval":   # in from the curved end: the slot's outer corners stay inside
                    a, b = W / 2, H / 2
                    xin = a * math.sqrt(max(0.0, 1 - (sl / 2 / b) ** 2)) - si - sw / 2
                    sx = cx + e * xin
                pts = PC.outline({"shape": "slot", "size_x": sw, "size_y": sl})
                slots.append([(sx + x, cy + y) for x, y in pts])
            notes.append(f"{len(slots)} handle slot{'s' if len(slots) > 1 else ''} {sw:g} x {sl:g}")

    # the juice groove: concentric loops round its middle line
    if p["groove"]:
        gi, gw, gr = p["groove_in"], p["groove_w"], p["groove_r"]
        if p["groove_d"] >= T:
            raise ParamError(f"the groove ({p['groove_d']:g}) must be shallower than the {T:g} board",
                             fix={"set": {"groove_d": round(T / 3, 1)}})
        half = max(0.0, (gw - 2 * r) / 2)   # how far the outer passes are off the middle line
        offs = [0.0]
        if half > 1e-9:   # side by side passes, no more than 80% of the bit apart
            m = math.ceil(2 * half / (1.6 * r))
            offs = [-half + 2 * half * k / m for k in range(m + 1)]
        gx = gi
        if slots:   # stop the groove short of the slots: its outer edge 8 inside their inner edges
            inner = min(cx - max(q[0] for q in sl) if max(q[0] for q in sl) < cx else min(q[0] for q in sl) - cx for sl in slots)
            gx = max(gi, W / 2 - inner + 8 + gw / 2)
        loops = []
        for d in offs:   # d > 0 = towards the middle
            ix, iy = gx + d, gi + d
            if shape == "oval":
                a, b = W / 2 - ix, H / 2 - iy
                if min(a, b) <= 1:
                    raise ParamError("the groove leaves no room inside: bring it nearer the edge", fix={"set": {"groove_in": 10}})
                loops.append(CT.ellipse(cx, cy, a, b))
            else:
                w2, h2 = W - 2 * ix, H - 2 * iy
                if min(w2, h2) <= 2:
                    raise ParamError("the groove leaves no room inside: bring it nearer the edge", fix={"set": {"groove_in": 10}})
                loops.append(rrect(cx, cy, w2, h2, max(0.0, gr - d) if gr > 0 else 0.0))
        loops.sort(key=lambda q: abs(_area(q)))
        _groove(tp, ctx, p, loops)
        notes.append(f"juice groove {gw:g} wide, {p['groove_d']:g} deep, {gi:g} in" + (f" ({len(loops)} passes)" if len(loops) > 1 else ""))

    q_pocket = dict(p, pattern=p.get("pattern", "offset"))
    for s in slots:
        PK.run(tp, ctx, SH.paths_query([s], "the handle slot"), q_pocket, deep)

    if p["hang_hole"] > 0:
        d = p["hang_hole"]
        if d <= 2 * r:
            raise ParamError(f"the {d:g} hanging hole is no bigger than the {2 * r:g} bit", fix={"set": {"hang_hole": round(2 * r + 4, 1)}})
        if shape == "paddle (handle)":
            hx = cx + W / 2 + p["handle_len"] - p["handle_w"] / 2
            if d > p["handle_w"] - 10:
                raise ParamError(f"the {d:g} hole doesn't fit the {p['handle_w']:g} handle", fix={"set": {"hang_hole": round(p['handle_w'] / 3, 1)}})
        else:
            hx = cx + W / 2 - max(12, d)
            if any(min(q[0] for q in s) - d / 2 - 5 < hx < max(q[0] for q in s) + d / 2 + 5 for s in slots):
                hx = cx + W / 2 - p["slot_in"] / 2
                if p["slot_in"] < d + 6:
                    raise ParamError("the hanging hole has no room beside the right slot: make Slot in from the end bigger",
                                     fix={"set": {"slot_in": round(d + 10, 1)}})
        PK.run(tp, ctx, SH.paths_query([CT.circle(hx, cy, d / 2)], "the hanging hole"), q_pocket, deep)
        notes.append(f"hanging hole Ø{d:g}")

    if p["cut_out"]:
        if shape == "oval":
            outline = CT.ellipse(cx, cy, W / 2, H / 2)
        elif shape == "paddle (handle)":
            outline = paddle(cx, cy, W, H, rc, p["handle_len"], p["handle_w"])
        else:
            outline = rrect(cx, cy, W, H, rc)
        q = validate(PS.PARAMS, {}, ctx.units)
        q.update(SH.paths_query([outline], "the board"), side="outside", depth=deep, stepdown=p["stepdown"],
                 feed=p["feed"], plunge=p["plunge"], direction=p["direction"], tabs=p["tabs"])
        tp.extend(PS.generate(q, ctx))
    ctx.note("; ".join(notes) + ". Round the edges over with Edge: chamfer / round-over")
    return tp


def _area(pts):
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pts, pts[1:] + pts[:1])) / 2
