"""Drop-board set: companionway drop boards (washboards) for a tapered opening, laid out one above
the other the way they go in, so a left-to-right flip puts every board back over itself.

Ship-lap joints shed water outward: each board's top edge is rabbeted from the front and each
board's bottom edge from the back, half the thickness each. Side 1 (front up): the top-edge
rabbets, the vents in the top board, the flip pins. Flip left to right onto the pins. Side 2 (back
up): the bottom-edge rabbets, then every board cut out. Square edges: one side, no flip."""
from ..core.ir import Toolpath
from ..core.schema import ParamError
from . import _boat as B
from . import _common as c
from . import _pocket as PK

META = {"id": "marine.dropboards", "name": "Drop-board set (companionway)", "category": "Boat Shop",
        "blurb": "Companionway washboards: tapered, ship-lap joints, vents",
        "description": "A set of companionway drop boards (washboards) sized from the opening: top and bottom width, "
                       "height and how many boards, with a clearance each side. Ship-lap joints (two sides): side 1, "
                       "front up, rabbets the top edges, cuts the vent slots in the top board and drills flip pins; "
                       "flip left to right onto the pins; side 2, back up, rabbets the bottom edges and cuts the "
                       "boards out. Square edges: one side. The boards are laid out one above the other in the order "
                       "they go in, bottom board nearest you."}

THICKNESS = "thickness"
LAP = "ship-lap"
SQUARE = "square edges"
FRONT = "side 1: front up"
BACK = "side 2 (flipped): back up, cut out"
SHIPLAP = {"joint": [LAP]}
PARAMS = {
    "joint": {"type": "choice", "label": "Joints", "default": LAP, "options": [LAP, SQUARE],
              "help": "ship-lap: half-thickness lips that shed water (two sides, flip); square edges: one side"},
    "side": {"type": "choice", "label": "Side", "default": FRONT, "options": [FRONT, BACK], "when": SHIPLAP},
    "x": {"type": "length", "label": "Corner X", "default": 30, "help": "front-left corner of the layout"},
    "y": {"type": "length", "label": "Corner Y", "default": 30},
    "top_w": {"type": "length", "label": "Opening: top width", "default": 560, "min": 50,
              "help": "between the slides, at the top of the opening"},
    "bottom_w": {"type": "length", "label": "Opening: bottom width", "default": 610, "min": 50},
    "height": {"type": "length", "label": "Opening: height", "default": 760, "min": 50,
               "help": "sill to the top of the opening (under the hatch)"},
    "boards": {"type": "int", "label": "Boards", "default": 3, "min": 1, "max": 8},
    "thickness": {"type": "length", "label": "Board thickness", "default": 22, "min": 6,
                  "help": "the slides' groove width less a little; the Stock step's thickness when it is set"},
    "clearance": {"type": "length", "label": "Side clearance", "default": 1.5, "min": 0,
                  "help": "taken off each side so the boards slide in when wet"},
    "lap": {"type": "length", "label": "Lap height", "default": 12, "min": 0.5, "when": SHIPLAP,
            "help": "how far the boards overlap at each joint"},
    "vents": {"type": "int", "label": "Vent slots (top board)", "default": 4, "min": 0, "max": 12},
    "vent_w": {"type": "length", "label": "Vent width", "default": 12, "min": 3},
    "vent_h": {"type": "length", "label": "Vent height", "default": 60, "min": 5},
    "part_gap": {"type": "length", "label": "Gap between boards", "default": 20, "min": 3,
                 "help": "on the sheet; at least two bits wide"},
    **B.pin_fields({"joint": [LAP], "side": [FRONT]}),
    "tabs": {"type": "int", "label": "Tabs per board", "default": 4, "min": 0, "max": 20},
    "breakthrough": {"type": "length", "label": "Breakthrough", "default": 0.5, "min": 0},
    "stepdown": {"type": "length", "label": "Max stepdown", "default": 4, "min": 0.01},
    **PK.PATTERN,
    **c.stepover(45, 90),
    **c.feeds(1000, 300),
    **c.DIRECTION,
    **c.RAMP,
}


def layout(p):
    """The boards on the sheet, bottom board first: [(outline, y_low, y_high, width_at(y_sheet))].
    Opening heights run 0 (sill) .. height (top); each board keeps its place in the taper."""
    H, n = p["height"], p["boards"]
    lap = p["lap"] if p["joint"] == LAP else 0.0
    cl = p["clearance"]
    wb, wt = p["bottom_w"] - 2 * cl, p["top_w"] - 2 * cl
    if min(wb, wt) <= 0:
        raise ParamError("the clearance takes the whole width", fix={"set": {"clearance": 1.5}})
    cx = p["x"] + max(wb, wt) / 2
    bh = H / n
    out, ys = [], p["y"]
    for k in range(n):
        lo = k * bh - (lap / 2 if k > 0 else 0.0)        # opening height of the board's bottom edge
        hi = (k + 1) * bh + (lap / 2 if k < n - 1 else 0.0)

        def at(yy, lo=lo, ys=ys):                         # board width at sheet y
            return wb + (wt - wb) * (lo + yy - ys) / H
        y_lo, y_hi = ys, ys + hi - lo
        w0, w1 = at(y_lo), at(y_hi)
        outline = [(cx - w0 / 2, y_lo), (cx + w0 / 2, y_lo), (cx + w1 / 2, y_hi), (cx - w1 / 2, y_hi)]
        out.append((outline, y_lo, y_hi, at))
        ys = y_hi + p["part_gap"]
    return cx, out


# show what applies: vents are cut with the front up (side 1, or square edges); the boards are cut
# out, on their tabs, with the back up (side 2, or square edges)
for _k in ("vents", "vent_w", "vent_h"):
    PARAMS[_k] = {**PARAMS[_k], "when": [{"joint": [SQUARE]}, {"side": [FRONT]}]}
PARAMS["tabs"] = {**PARAMS["tabs"], "when": [{"joint": [SQUARE]}, {"side": [BACK]}]}


def generate(p, ctx):
    T, n = p["thickness"], p["boards"]
    r = ctx.tool.radius
    lap = p["lap"] if p["joint"] == LAP else 0.0
    if p["part_gap"] < 2 * ctx.tool.diameter + 1:
        raise ParamError(f"the {p['part_gap']:g} gap is too tight for two passes of the {ctx.tool.diameter:g} bit",
                         fix={"set": {"part_gap": round(2 * ctx.tool.diameter + 4, 1)}})
    if lap and lap >= p["height"] / n / 2:
        raise ParamError(f"the {lap:g} lap is more than half a board", fix={"set": {"lap": round(p['height'] / n / 4, 1)}})
    cx, boards = layout(p)
    side = p["side"] if p["joint"] == LAP else "one"
    deep = T + p["breakthrough"]
    e = min(2 * r, p["part_gap"] / 2)   # rabbets run this far past the board's edges, into the cut-out's kerf
    wmax = max(max(abs(q[0] - cx) for q in o) for o, *_ in boards) * 2
    tp = Toolpath()
    notes = [f"{n} drop board{'s' if n > 1 else ''} for a {B.mm(p['top_w'])} / {B.mm(p['bottom_w'])} x "
             f"{B.mm(p['height'])} opening, {B.mm(T)} thick"
             + (f", {B.mm(lap)} ship-lap joints" if lap else ", square edges")]

    if side == FRONT and p["pins"]:
        y_mid = (boards[0][1] + boards[-1][2]) / 2
        B.pins(tp, ctx, p, cx - wmax / 2, cx + wmax / 2, y_mid, T)
        notes.append(f"flip pins Ø{B.mm(p['pin_d'])} at Y {B.mm(y_mid)}")

    if side == FRONT and lap:   # top edges from the front, all but the top board
        rab = [B.rect(cx - wmax / 2 - e, yh - lap, cx + wmax / 2 + e, yh + e) for _, _, yh, _ in boards[:-1]]
        B.pocket(tp, ctx, p, rab, T / 2, "the top-edge rabbets")
    if side == BACK:            # bottom edges from the back, all but the bottom board
        rab = [B.rect(cx - wmax / 2 - e, yl - e, cx + wmax / 2 + e, yl + lap) for _, yl, _, _ in boards[1:]]
        B.pocket(tp, ctx, p, rab, T / 2, "the bottom-edge rabbets")

    if p["vents"] and side != BACK:
        o, yl, yh, at = boards[-1]
        nv, vw, vh = p["vents"], p["vent_w"], p["vent_h"]
        B.check_gap(ctx, vw, "the vent width", "vent_w", round(ctx.tool.diameter + 2, 1))
        pitch = vw * 2.5
        span = (nv - 1) * pitch + vw
        y_c = (yl + lap / 2 + yh) / 2   # the middle of the board's face (its lower lip left out)
        if vh > (yh - yl) - lap - 30 or span > min(at(yl), at(yh)) - 60:
            raise ParamError("the vents don't fit the top board", fix={"set": {"vents": max(0, nv - 1)}})
        slots = [B.rect(cx - span / 2 + k * pitch, y_c - vh / 2, cx - span / 2 + k * pitch + vw, y_c + vh / 2)
                 for k in range(nv)]
        B.pocket(tp, ctx, p, slots, deep, "the vents")
        notes.append(f"{nv} vents {B.mm(vw)} x {B.mm(vh)} in the top board")

    if side == FRONT:
        notes.append("next: flip left to right onto the pins, then side 2")
    else:
        B.cut_out(tp, ctx, p, [o for o, *_ in boards], deep, "the boards", p["tabs"])
        notes.append("cut out, bottom board nearest you")
    vol = sum(B.area(o) for o, *_ in boards) * T
    notes.append(B.lumber_note(vol, ctx.units))
    ctx.note("; ".join(notes))
    return tp
