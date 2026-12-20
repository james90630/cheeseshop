"""Joints cut with the board lying flat: finger (box) joints, half laps, tenons and mortises, and
bow-tie (butterfly) keys with their pockets.

The board's end is along X, from its corner (x, y) for the board width, and the board runs on
towards +Y. Each joint is a set of regions pocketed with the any-shape pocket (dogbones in the
inside corners where a square part has to fit), and the key is cut out round its outline."""
import math
from dataclasses import replace
from ..core.ir import Toolpath
from ..core.schema import ParamError, validate
from . import _common as c
from . import _pocket as PK
from . import _shapes as SH
from . import profile_shape as PS

META = {"id": "joint.cut", "name": "Joints: finger, lap, tenon, bow-tie", "category": "Joinery",
        "blurb": "Finger joints, half laps, tenons, mortises and bow-tie keys",
        "description": "Joints cut with the board flat. Finger joint: notches through the board end, as deep as the "
                       "other board is thick (board A starts with a finger, board B with a notch). Half lap: half the "
                       "thickness off the end or across the board. Tenon: the top cheek (flip the board over its length "
                       "and run it again for the other) and the sides. Mortise: the pocket a tenon fits. Bow-tie: the "
                       "pocket and the key, with rounded corners that match. Fit = the clearance for glue."}

FINGER_A, FINGER_B = "finger joint: board A", "finger joint: board B"
JOINTS = [FINGER_A, FINGER_B, "half lap", "tenon", "mortise", "bow-tie pocket", "bow-tie key"]
BOARD = {"joint": [FINGER_A, FINGER_B, "half lap", "tenon"]}
TEN = {"joint": ["tenon", "mortise"]}
BOW = {"joint": ["bow-tie pocket", "bow-tie key"]}
CENTRED = {"joint": ["mortise", "bow-tie pocket", "bow-tie key"]}
THICKNESS = "board_t"

PARAMS = {
    "joint": {"type": "choice", "label": "Joint", "default": FINGER_A, "options": JOINTS},
    "x": {"type": "length", "label": "Board corner X", "default": 20, "when": BOARD,
          "help": "the left end of the board's end edge; the board runs on towards +Y"},
    "y": {"type": "length", "label": "Board corner Y", "default": 20, "when": BOARD},
    "cx": {"type": "length", "label": "Centre X", "default": 60, "when": CENTRED},
    "cy": {"type": "length", "label": "Centre Y", "default": 60, "when": CENTRED},
    "board_w": {"type": "length", "label": "Board width", "default": 100, "min": 1, "when": BOARD},
    "board_t": {"type": "length", "label": "Board thickness", "default": 12, "min": 0.5,
                "help": "the stock thickness (Stock step) when it is set"},
    "mate_t": {"type": "length", "label": "Other board's thickness", "default": 12, "min": 0.5,
               "when": {"joint": [FINGER_A, FINGER_B]}, "help": "how deep the fingers go"},
    "finger": {"type": "length", "label": "Finger width", "default": 12, "min": 1, "when": {"joint": [FINGER_A, FINGER_B]},
               "help": "about this wide: an odd number of fingers fills the width exactly"},
    "lap_len": {"type": "length", "label": "Lap length", "default": 40, "min": 0.5, "when": {"joint": ["half lap"]},
                "help": "the other board's width"},
    "lap_at": {"type": "length", "label": "Lap from the end", "default": 0, "min": 0, "when": {"joint": ["half lap"]},
               "help": "0 = an end lap; more = a cross lap that far along the board"},
    "tenon_len": {"type": "length", "label": "Tenon length", "default": 25, "min": 0.5, "when": TEN},
    "tenon_t": {"type": "length", "label": "Tenon thickness", "default": 8, "min": 0.5, "when": TEN},
    "tenon_w": {"type": "length", "label": "Tenon width", "default": 60, "min": 0.5, "when": TEN,
                "help": "across the board; less than the board width cuts the sides away too"},
    "bow_len": {"type": "length", "label": "Bow-tie length", "default": 60, "min": 2, "when": BOW},
    "bow_end": {"type": "length", "label": "End width", "default": 30, "min": 1, "when": BOW},
    "bow_waist": {"type": "length", "label": "Waist width", "default": 12, "min": 0.5, "when": BOW},
    "bow_depth": {"type": "length", "label": "Pocket depth", "default": 6, "min": 0.1, "when": {"joint": ["bow-tie pocket"]}},
    "fit": {"type": "length", "label": "Fit", "default": 0.15, "min": 0, "help": "clearance between the parts, for glue"},
    "dogbone": {**PK.DOGBONE["dogbone"], "default": "dogbone", "when": {"joint": [FINGER_A, FINGER_B, "mortise"]}},
    "breakthrough": {"type": "length", "label": "Breakthrough", "default": 0.5, "min": 0,
                     "help": "how far past the board's bottom the through cuts go"},
    "tabs": {"type": "int", "label": "Tabs", "default": 2, "min": 0, "max": 8, "when": {"joint": ["bow-tie key"]}},
    "stepdown": c.depth(1.5)["stepdown"],
    **c.stepover(45, 90),
    **c.feeds(1000, 300),
    **c.DIRECTION,
    **c.RAMP,
}


def rect(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def fillet(poly, rad, tol=0.01):
    """The polygon with every corner rounded to `rad` (inside and outside corners alike)."""
    n, out = len(poly), []
    for i in range(n):
        a, p, b = poly[i - 1], poly[i], poly[(i + 1) % n]
        ux, uy = a[0] - p[0], a[1] - p[1]
        vx, vy = b[0] - p[0], b[1] - p[1]
        lu, lv = math.hypot(ux, uy), math.hypot(vx, vy)
        ux, uy, vx, vy = ux / lu, uy / lu, vx / lv, vy / lv
        ang = math.acos(max(-1.0, min(1.0, ux * vx + uy * vy)))
        if ang > math.pi - 1e-6 or rad <= 0:
            out.append(p)
            continue
        d = min(rad / math.tan(ang / 2), lu / 2, lv / 2)
        rr = d * math.tan(ang / 2)
        bx, by = ux + vx, uy + vy
        bl = math.hypot(bx, by)
        cx, cy = p[0] + bx / bl * rr / math.sin(ang / 2), p[1] + by / bl * rr / math.sin(ang / 2)
        s, e = (p[0] + ux * d, p[1] + uy * d), (p[0] + vx * d, p[1] + vy * d)
        a0, a1 = math.atan2(s[1] - cy, s[0] - cx), math.atan2(e[1] - cy, e[0] - cx)
        sw = (a1 - a0 + math.pi) % (2 * math.pi) - math.pi
        k = max(2, math.ceil(abs(sw) / (2 * math.acos(max(-1.0, 1 - tol / max(rr, tol))))))
        out += [(cx + rr * math.cos(a0 + sw * j / k), cy + rr * math.sin(a0 + sw * j / k)) for j in range(k + 1)]
    return out


def bowtie(p, rad, grow=0.0):
    a, e, w = p["bow_len"] / 2, p["bow_end"] / 2, p["bow_waist"] / 2
    if w >= e:
        raise ParamError("the waist must be narrower than the ends", fix={"set": {"bow_waist": round(p["bow_end"] / 3, 2)}})
    pts = [(-a, -e), (0, -w), (a, -e), (a, e), (0, w), (-a, e)]
    return [(p["cx"] + x, p["cy"] + y) for x, y in fillet(pts, rad + 0.05)]


def generate(p, ctx):
    j, r, fit = p["joint"], ctx.tool.radius, p["fit"]
    tp = Toolpath()
    T = p["board_t"]
    through = T + p["breakthrough"]
    pk = dict(p, pattern="offset")
    if j in (FINGER_A, FINGER_B):
        W, x, y = p["board_w"], p["x"], p["y"]
        n = max(3, round(W / p["finger"]))
        if n % 2 == 0:
            n += 1
        fw = W / n
        if fw < 2 * r + fit:
            raise ParamError(f"fingers {fw:.2f} wide are narrower than the {ctx.tool.diameter:g} bit",
                             fix={"set": {"finger": round(2 * ctx.tool.diameter + fit, 2)}})
        notches = []
        for i in range(n):
            if (i % 2 == 1) == (j == FINGER_A):
                x0 = x - r - 1 if i == 0 else x + i * fw - fit / 2
                x1 = x + W + r + 1 if i == n - 1 else x + (i + 1) * fw + fit / 2
                notches.append(rect(x0, y - r - 1, x1, y + p["mate_t"]))
        PK.run(tp, ctx, SH.paths_query(notches, "finger notches"), pk, through, dogbone=p["dogbone"],
               dogbone_in=(x - 1e-3, y - 1e-3, x + W + 1e-3, y + p["mate_t"] + 1))
        ctx.note(f"{n} fingers {fw:.2f} wide, {p['mate_t']:g} deep; board {'A starts with a finger' if j == FINGER_A else 'B starts with a notch'}")
    elif j == "half lap":
        W, x, y = p["board_w"], p["x"], p["y"]
        y0 = y - r - 1 if p["lap_at"] <= 0 else y + p["lap_at"]
        y1 = y + p["lap_len"] + fit if p["lap_at"] <= 0 else y + p["lap_at"] + p["lap_len"] + fit
        PK.run(tp, ctx, SH.paths_query([rect(x - r - 1, y0, x + W + r + 1, y1)], "half lap"), pk, T / 2)
        ctx.note(f"half lap {T / 2:g} deep (half the {T:g} board)")
    elif j == "tenon":
        W, x, y = p["board_w"], p["x"], p["y"]
        tt, tw, L = p["tenon_t"], p["tenon_w"], p["tenon_len"]
        if tt >= T:
            raise ParamError(f"the tenon must be thinner than the {T:g} board", fix={"set": {"tenon_t": round(T / 3, 2)}})
        if tw > W + 1e-9:
            raise ParamError(f"the tenon is wider than the {W:g} board", fix={"set": {"tenon_w": W}})
        cheek = (T - tt) / 2
        PK.run(tp, ctx, SH.paths_query([rect(x - r - 1, y - r - 1, x + W + r + 1, y + L)], "tenon cheek"), pk, cheek)
        side = (W - tw) / 2
        if side > 1e-6:
            sides = [rect(x - r - 1, y - r - 1, x + side, y + L), rect(x + W - side, y - r - 1, x + W + r + 1, y + L)]
            PK.run(tp, ctx, SH.paths_query(sides, "tenon sides"), pk, through)
        ctx.note(f"tenon {tw:g} x {tt:g}, {L:g} long: top cheek {cheek:g} deep; turn the board over its length "
                 "and run this step again for the other cheek")
    elif j == "mortise":
        tw, tt = p["tenon_w"] + fit, p["tenon_t"] + fit
        if tt < 2 * r:
            raise ParamError(f"a {tt:g} wide mortise is narrower than the {ctx.tool.diameter:g} bit", fix={"bit_under": tt})
        cx, cy = p["cx"], p["cy"]
        PK.run(tp, ctx, SH.paths_query([rect(cx - tw / 2, cy - tt / 2, cx + tw / 2, cy + tt / 2)], "mortise"), pk,
               p["tenon_len"] + 1, dogbone=p["dogbone"])
        ctx.note(f"mortise {tw:g} x {tt:g}, {p['tenon_len'] + 1:g} deep")
    elif j == "bow-tie pocket":
        q = dict(SH.paths_query([bowtie(p, r)], "bow-tie"), grow=fit / 2)
        PK.run(tp, ctx, q, pk, p["bow_depth"])
        ctx.note(f"bow-tie pocket {p['bow_len']:g} long, {p['bow_depth']:g} deep; corners rounded to the bit to match the key")
    else:   # the key: cut out round its outline, a little smaller
        ctx2 = replace(ctx, tool=replace(ctx.tool, diameter=max(1e-3, ctx.tool.diameter - fit)))
        ctx2.warnings, ctx2.notes = ctx.warnings, ctx.notes
        pts = bowtie(p, r)
        q = validate(PS.PARAMS, {}, ctx.units)
        q.update(SH.paths_query([pts], "bow-tie key"), side="outside", depth=through, stepdown=p["stepdown"],
                 feed=p["feed"], plunge=p["plunge"], direction=p["direction"], tabs=p["tabs"], ramp_angle=max(p["ramp_angle"], 2))
        tp = PS.generate(q, ctx2)
        ctx.note(f"bow-tie key {p['bow_len']:g} long, cut from {T:g} stock; sand it flush after gluing")
    if not tp.moves:
        raise ParamError("nothing to cut")
    return tp
