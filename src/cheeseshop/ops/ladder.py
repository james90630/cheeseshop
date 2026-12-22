"""Companionway ladder: two stringers with housed dadoes for level treads, and the treads, all from
one sheet. Each stringer is laid flat with its length along X; its ends are cut level (parallel
to the cabin sole), and the dadoes run level too, so at the ladder's angle they cross the
stringer on a slant. The two stringers are mirror images (dadoes on their inside faces, both cut
from the top). Treads: the clear width plus both dado depths, with grip grooves."""
import math
from ..core.ir import Toolpath
from ..core.schema import ParamError
from . import _boat as B
from . import _common as c
from . import _pocket as PK

META = {"id": "marine.ladder", "name": "Companionway ladder", "category": "Boat Shop",
        "blurb": "Stringers with housed dadoes, treads with grip grooves",
        "description": "A companionway ladder from one sheet: two stringers (mirror images) with stopped, housed dadoes "
                       "for level treads at the ladder's angle, ends cut level to sit on the sole and meet the top, "
                       "and the treads (the clear width between the stringers plus both dado depths) with grip "
                       "grooves. Rise is cabin sole to the top of the stringers; the treads split it into equal steps."}

THICKNESS = "thickness"
PARAMS = {
    "x": {"type": "length", "label": "Corner X", "default": 30, "help": "front-left corner of the layout"},
    "y": {"type": "length", "label": "Corner Y", "default": 30},
    "rise": {"type": "length", "label": "Rise", "default": 1500, "min": 200,
             "help": "cabin sole to the top of the stringers, straight up"},
    "angle": {"type": "angle", "label": "Ladder angle", "default": 70, "min": 45, "max": 85,
              "help": "from the sole; 65 to 75 is usual on a sailboat"},
    "steps": {"type": "int", "label": "Treads", "default": 5, "min": 1, "max": 15,
              "help": "equal rises: the top of the stringers is one more step up"},
    "width": {"type": "length", "label": "Clear width", "default": 400, "min": 150,
              "help": "between the stringers"},
    "stringer_w": {"type": "length", "label": "Stringer width", "default": 150, "min": 50},
    "thickness": {"type": "length", "label": "Stock thickness", "default": 28, "min": 10,
                  "help": "stringers and treads; the Stock step's thickness when it is set"},
    "tread_d": {"type": "length", "label": "Tread depth", "default": 125, "min": 40},
    "dado_d": {"type": "length", "label": "Dado depth", "default": 8, "min": 2,
               "help": "into the stringer; under half its thickness"},
    "fit": {"type": "length", "label": "Dado fit", "default": 0.3, "min": 0, "max": 2,
            "help": "added to the tread thickness for the dado width"},
    "treads": {"type": "bool", "label": "Cut the treads too", "default": True},
    "grooves": {"type": "int", "label": "Grip grooves per tread", "default": 3, "min": 0, "max": 8,
                "when": {"treads": [True]}},
    "groove_w": {"type": "length", "label": "Groove width", "default": 6.35, "min": 1, "when": {"treads": [True]}},
    "groove_d": {"type": "length", "label": "Groove depth", "default": 2, "min": 0.3, "when": {"treads": [True]}},
    "part_gap": {"type": "length", "label": "Gap between parts", "default": 20, "min": 3},
    "tabs": {"type": "int", "label": "Tabs per part", "default": 4, "min": 0, "max": 20},
    "breakthrough": {"type": "length", "label": "Breakthrough", "default": 0.5, "min": 0},
    "stepdown": {"type": "length", "label": "Max stepdown", "default": 4, "min": 0.01},
    **PK.PATTERN,
    **c.stepover(45, 90),
    **c.feeds(1000, 300),
    **c.DIRECTION,
    **c.RAMP,
}
WALL = 10   # wood left past a stopped dado's ends


def geometry(p):
    """Stringer outline and dadoes in the stringer's own frame: u along it from the sole up, v across
    it (0 = its middle). Returns (outline, dadoes, u_min, length, dado length, through)."""
    a = math.radians(p["angle"])
    sa, ca = math.sin(a), math.cos(a)
    R, n, sw, T = p["rise"], p["steps"], p["stringer_w"], p["thickness"]
    h2 = sw / 2
    ub = lambda v: -v * ca / sa            # the level cut at the sole (height 0)
    ut = lambda v: (R - v * ca) / sa       # the level cut at the top (height R)
    outline = [(ub(-h2), -h2), (ut(-h2), -h2), (ut(h2), h2), (ub(h2), h2)]
    u_min = min(u for u, _ in outline)
    span = sw / sa                          # across the stringer along a level line
    ld = p["tread_d"]
    through = ld > span - 2 * WALL
    if through:
        ld = span + 4                       # run out of both edges
    wd = T + p["fit"]
    d1, d2 = (ca, -sa), (sa, ca)            # level, and straight up, in (u, v)
    dadoes = []
    for i in range(1, n + 1):
        h = i * R / (n + 1)                 # the tread's top
        uc = (h - wd / 2) / sa
        dadoes.append([(uc + s1 * d1[0] * ld / 2 + s2 * d2[0] * wd / 2, s1 * d1[1] * ld / 2 + s2 * d2[1] * wd / 2)
                       for s1, s2 in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
    length = max(u for u, _ in outline) - u_min
    return outline, dadoes, u_min, length, ld, through


def generate(p, ctx):
    T, sw = p["thickness"], p["stringer_w"]
    x0, y0, gap = p["x"], p["y"], p["part_gap"]
    if p["dado_d"] >= T / 2:
        raise ParamError(f"the {p['dado_d']:g} dadoes are half the {T:g} stringer or more",
                         fix={"set": {"dado_d": round(T / 3, 1)}})
    if gap < ctx.tool.diameter + 1:
        raise ParamError(f"the {gap:g} gap is narrower than the {ctx.tool.diameter:g} bit",
                         fix={"set": {"part_gap": round(ctx.tool.diameter + 6, 1)}})
    B.check_gap(ctx, T + p["fit"], "the dado width", "fit", 0.3)
    outline, dadoes, u_min, L, ld, through = geometry(p)
    if through:
        ctx.warn(f"the {p['tread_d']:g} treads are as deep as the stringer is wide on the slant: the dadoes run out "
                 "of both edges (housed, not stopped)")

    def place(pts, k):   # stringer k on the sheet; the second is the mirror image (dadoes on its inside face)
        yb = y0 + k * (sw + gap) + sw / 2
        sv = -1 if k else 1
        return [(x0 + u - u_min, yb + sv * v) for u, v in pts]

    tp = Toolpath()
    deep = T + p["breakthrough"]
    B.pocket(tp, ctx, p, [place(d, k) for k in (0, 1) for d in dadoes], p["dado_d"], "the dadoes")
    parts = [place(outline, 0), place(outline, 1)]
    tl = p["width"] + 2 * p["dado_d"] - 1.0   # 0.5 short of each dado's bottom
    td = p["tread_d"]
    treads = []
    if p["treads"]:
        ty = y0 + 2 * (sw + gap)
        per_row = max(1, int((L + gap) // (tl + gap)))
        for i in range(p["steps"]):
            col, row = i % per_row, i // per_row
            tx = x0 + col * (tl + gap)
            yy = ty + row * (td + gap)
            treads.append(B.rect(tx, yy, tx + tl, yy + td))
        ng = p["grooves"]
        if ng:
            gw = max(p["groove_w"], ctx.tool.diameter + 0.01)
            if p["groove_d"] >= T / 2:
                raise ParamError("the grip grooves are too deep", fix={"set": {"groove_d": 2}})
            grooves = []
            for t in treads:
                tx0, ty0 = t[0]
                for g in range(ng):
                    gy = ty0 + td * (g + 1) / (ng + 1)
                    grooves.append(B.rect(tx0 + 15, gy - gw / 2, tx0 + tl - 15, gy + gw / 2))
            B.pocket(tp, ctx, p, grooves, p["groove_d"], "the grip grooves")
        parts += treads
    B.cut_out(tp, ctx, p, parts, deep, "the ladder parts", p["tabs"])
    xs = [q[0] for pts in parts for q in pts]
    ys = [q[1] for pts in parts for q in pts]
    step_h = p["rise"] / (p["steps"] + 1)
    notes = [f"ladder {B.mm(p['rise'])} rise at {p['angle']:g}°, {p['steps']} treads {B.mm(step_h)} apart, "
             f"stringers {L:.0f} long x {B.mm(sw)}",
             f"dadoes {B.mm(T + p['fit'])} wide x {ld:.0f} long x {B.mm(p['dado_d'])} deep"
             + (" (through)" if through else " (stopped)"),
             f"treads {tl:.0f} x {B.mm(td)}" if treads else "treads not cut",
             f"sheet used {max(xs) - min(xs):.0f} x {max(ys) - min(ys):.0f}",
             B.lumber_note(sum(B.area(q) for q in parts) * T, ctx.units)]
    ctx.note("; ".join(notes))
    return tp
