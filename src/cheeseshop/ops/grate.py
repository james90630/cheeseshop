"""Grate: a cockpit or shower grate, strips with square openings between, in a solid frame.

One side: the openings pocketed right through a glued-up slab, flat on top. Two sides (the
classic half-lap look): side 1 cuts channels along Y half way down and drills the flip pins; flip
the slab left to right onto the pins; side 2 cuts channels across X half way up, so they meet the
first ones in square holes, then cuts the grate out. The strips are spread evenly, so the layout
is the same both ways round and the flip needs no other setting."""
from ..core.ir import Toolpath
from ..core.schema import ParamError
from . import _boat as B
from . import _common as c
from . import _contour as CT
from . import _pocket as PK

META = {"id": "marine.grate", "name": "Grate (cockpit / shower)", "category": "Boat Shop",
        "blurb": "Teak cockpit or shower grate: strips, square openings, solid frame",
        "description": "A cockpit or shower grate: strips with square openings in a solid frame, cut from one or two sides "
                       "of a glued-up slab. One side: the openings go right through. Two sides: side 1 cuts the grooves "
                       "along Y and the flip pins; flip it left to right onto the pins; side 2 cuts the grooves across X "
                       "(they meet in square holes, the classic look), then the cut-out. The strips are spread evenly, so "
                       "the gap comes out a little different from the one you type."}

THICKNESS = "thickness"
ONE = "one side: openings through"
SIDE1 = "side 1: channels along Y, pins"
SIDE2 = "side 2 (flipped): channels across X, cut out"
CUTS = {"method": [ONE, SIDE2]}
PARAMS = {
    "method": {"type": "choice", "label": "Method", "default": ONE, "options": [ONE, SIDE1, SIDE2],
               "help": "two sides: run side 1, flip the slab left to right onto the pins, run side 2"},
    "x": {"type": "length", "label": "Corner X", "default": 30, "help": "front-left corner of the grate"},
    "y": {"type": "length", "label": "Corner Y", "default": 30},
    "width": {"type": "length", "label": "Width (X)", "default": 600, "min": 60},
    "length": {"type": "length", "label": "Length (Y)", "default": 900, "min": 60},
    "thickness": {"type": "length", "label": "Slab thickness", "default": 28, "min": 6,
                  "help": "5/4 teak is about 28; the Stock tab thickness, when it is set"},
    "corner_r": {"type": "length", "label": "Corner radius", "default": 20, "min": 0},
    "frame": {"type": "length", "label": "Frame width", "default": 50, "min": 5, "help": "solid border all round"},
    "strip": {"type": "length", "label": "Strip width", "default": 25, "min": 3},
    "gap": {"type": "length", "label": "Opening (about)", "default": 25, "min": 3,
            "help": "the openings are made even, so they come out near this"},
    "overlap": {"type": "length", "label": "Channel overlap", "default": 0.5, "min": 0, "when": {"method": [SIDE1, SIDE2]},
                "help": "each side's channels go this much past half the thickness so the holes open cleanly"},
    **B.pin_fields({"method": [SIDE1]}),
    "tabs": {"type": "int", "label": "Tabs", "default": 8, "min": 0, "max": 30, "when": CUTS},
    "breakthrough": {"type": "length", "label": "Breakthrough", "default": 0.5, "min": 0},
    "stepdown": {"type": "length", "label": "Depth per pass", "default": 4, "min": 0.01},
    **PK.PATTERN,
    **c.stepover(45, 90),
    **c.feeds(1000, 300),
    **c.DIRECTION,
    **c.RAMP,
}


def spread(inner, strip, gap):
    """Strips across `inner` with an opening at each end: (strip count, even opening)."""
    n = int((inner - gap) // (strip + gap))
    if n < 1:
        return 0, inner
    return n, (inner - n * strip) / (n + 1)


# show what applies: the corner radius and breakthrough belong to the cut-out (not side 1's channels)
for _k in ("corner_r", "breakthrough"):
    PARAMS[_k] = {**PARAMS[_k], "when": CUTS}


def generate(p, ctx):
    W, L, T = p["width"], p["length"], p["thickness"]
    fw, s = p["frame"], p["strip"]
    x0, y0 = p["x"], p["y"]
    x1, y1 = x0 + W, y0 + L
    iw, il = W - 2 * fw, L - 2 * fw
    if min(iw, il) < s + 2 * p["gap"]:
        raise ParamError(f"the {fw:g} frame leaves no room for strips", fix={"set": {"frame": round(min(W, L) / 8, 1)}})
    nx, gx = spread(iw, s, p["gap"])   # strips along Y, spread across X
    ny, gy = spread(il, s, p["gap"])   # strips across X, spread along Y
    if nx < 1 or ny < 1:
        raise ParamError("no strip fits: make the grate bigger or the strips narrower", fix={"set": {"gap": s}})
    B.check_gap(ctx, gx, "the openings across X", "gap", round(ctx.tool.diameter + 2, 1))
    B.check_gap(ctx, gy, "the openings along Y", "gap", round(ctx.tool.diameter + 2, 1))
    open_x = [(x0 + fw + k * (s + gx), x0 + fw + k * (s + gx) + gx) for k in range(nx + 1)]
    open_y = [(y0 + fw + k * (s + gy), y0 + fw + k * (s + gy) + gy) for k in range(ny + 1)]
    deep = T + p["breakthrough"]
    half = T / 2 + p["overlap"]
    m = p["method"]
    tp = Toolpath()
    notes = [f"grate {B.mm(W)} x {B.mm(L)} x {B.mm(T)}: {nx} strips along Y, {ny} across X, openings "
             f"{gx:.1f} x {gy:.1f}, frame {B.mm(fw)}"]

    if m == ONE:
        holes = [B.rect(a, b, c_, d) for a, c_ in open_x for b, d in open_y]
        B.pocket(tp, ctx, p, holes, deep, "the openings")
        notes.append(f"{len(holes)} openings through")
    elif m == SIDE1:
        if p["pins"]:
            B.pins(tp, ctx, p, x0, x1, (y0 + y1) / 2, T)
            notes.append(f"flip pins Ø{B.mm(p['pin_d'])} at Y {B.mm((y0 + y1) / 2)}")
        B.pocket(tp, ctx, p, [B.rect(a, y0 + fw, c_, y1 - fw) for a, c_ in open_x], half, "the channels along Y")
        notes.append(f"{nx + 1} channels along Y, {half:.2f} deep. Next: flip left to right onto the pins, run side 2")
    else:
        if half * 2 <= T:
            ctx.warn("with no overlap the channels only just meet: set Channel overlap above 0")
        B.pocket(tp, ctx, p, [B.rect(x0 + fw, b, x1 - fw, d) for b, d in open_y], half, "the channels across X")
        notes.append(f"{ny + 1} channels across X, {half:.2f} deep")

    if m in (ONE, SIDE2):
        B.cut_out(tp, ctx, p, [CT.rrect(x0, y0, x1, y1, p["corner_r"])], deep, "the grate", p["tabs"])
        notes.append("cut out")
    notes.append(B.lumber_note(W * L * T, ctx.units))
    ctx.note("; ".join(notes))
    return tp
