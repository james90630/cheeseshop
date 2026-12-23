"""Rudder angle sensor housing for an AS5600 module: a potted base, a bearing cap with the magnet
chamber, the input arm and a magnet-centring jig, all cut from the top of one sheet."""
import math
from ..core.ir import Toolpath
from ..core.schema import validate, ParamError
from . import _common as c
from ._contour import circle, rrect, cut_loop, peck
from . import pocket_circle, pocket_rect

META = {"id": "marine.rudder_sensor", "name": "Rudder sensor housing", "category": "Boat Shop",
        "blurb": "Housing for an AS5600 rudder angle sensor",
        "description": "Housing for an AS5600 magnetic angle module, from one sheet of HDPE or acetal: "
                       "a base with the board pocket (potted in epoxy), cable channel, mounting flange "
                       "and screw pilots; a bearing cap (fit it upside down) with the magnet chamber and "
                       "the shaft bore; the input arm for a ball-joint link rod; and a jig that centres "
                       "the magnet on the bolt head. The shaft is a 316 stainless hex bolt with the "
                       "magnet glued to its head. Every part is cut from the top; tabs hold them."}

THICKNESS = "stockT"
SCREWS = ((19.05, '3/4"'), (25.4, '1"'), (31.75, '1-1/4"'), (38.1, '1-1/2"'), (44.45, '1-3/4"'), (50.8, '2"'))

PARAMS = {
    "x": {"type": "length", "label": "Sheet corner X", "default": 0, "help": "front-left corner of the base"},
    "y": {"type": "length", "label": "Sheet corner Y", "default": 0},
    "stockT": {"type": "length", "label": "Sheet thickness", "default": 12.7, "min": 8, "stock": True,
               "help": "HDPE (StarBoard) or acetal; 1/2\" = 12.7"},
    "boardW": {"type": "length", "label": "Board width", "default": 23, "min": 5, "help": "AS5600 module, measure yours"},
    "boardL": {"type": "length", "label": "Board length", "default": 23, "min": 5},
    "fit": {"type": "length", "label": "Board fit", "default": 0.15, "min": 0, "max": 1, "help": "gap each side"},
    "chipDX": {"type": "length", "label": "Chip offset X", "default": 0,
               "help": "chip centre from board centre (most modules: 0)"},
    "chipDY": {"type": "length", "label": "Chip offset Y", "default": 0},
    "pcbT": {"type": "length", "label": "Board thickness", "default": 1.6, "min": 0.4},
    "chipH": {"type": "length", "label": "Chip height", "default": 1.5, "min": 0.5, "help": "SOIC-8 is 1.75 max"},
    "cover": {"type": "length", "label": "Epoxy over chip", "default": 0.6, "min": 0.2},
    "gap": {"type": "length", "label": "Magnet to chip", "default": 1.5, "min": 0.5, "max": 3,
            "help": "AS5600 air gap 0.5-3"},
    "boltD": {"type": "length", "label": "Bolt size", "default": 6, "min": 3, "help": "316 (A4) hex bolt, M6"},
    "headH": {"type": "length", "label": "Bolt head height", "default": 4, "min": 1, "help": "measure; M6 DIN 933 = 4"},
    "headAC": {"type": "length", "label": "Head across corners", "default": 11.05, "min": 4,
               "help": "measure the corners; M6 = 10.9-11.05"},
    "magD": {"type": "length", "label": "Magnet Ø", "default": 6, "min": 2, "help": "diametric NdFeB"},
    "magT": {"type": "length", "label": "Magnet thickness", "default": 2.5, "min": 0.5},
    "cableD": {"type": "length", "label": "Cable Ø", "default": 4.5, "min": 2},
    "capSize": {"type": "length", "label": "Cap size", "default": 44, "min": 30},
    "flange": {"type": "length", "label": "Flange width", "default": 14, "min": 8, "help": "base beyond the cap, each side"},
    "mountD": {"type": "length", "label": "Mounting hole Ø", "default": 5.5, "min": 3, "help": "#10 / M5"},
    "screwClear": {"type": "length", "label": "Cap screw hole Ø", "default": 4.5, "min": 3,
                   "help": "#8 pan head; the base gets a pilot the size of the bit"},
    "armLen": {"type": "length", "label": "Arm length", "default": 50, "min": 15, "help": "shaft to outer link hole"},
    "armW": {"type": "length", "label": "Arm width", "default": 18, "min": 10},
    "linkD": {"type": "length", "label": "Link hole Ø", "default": 5.2, "min": 3, "help": "M5 ball-joint stud"},
    "linkHoles": {"type": "int", "label": "Link holes", "default": 3, "min": 1, "max": 6,
                  "help": "outer one at arm length, then inward"},
    "linkPitch": {"type": "length", "label": "Link hole pitch", "default": 10, "min": 6},
    "jigOn": {"type": "bool", "label": "Magnet jig", "default": True},
    "partGap": {"type": "length", "label": "Gap between parts", "default": 12, "min": 6},
    "tabsOn": {"type": "bool", "label": "Holding tabs", "default": True},
    "tabW": {"type": "length", "label": "Tab width", "default": 5, "min": 1},
    "tabH": {"type": "length", "label": "Tab height", "default": 1.5, "min": 0.3},
    "cutThrough": {"type": "length", "label": "Cut-through", "default": 0.3, "min": 0, "max": 2},
    "stepdown": {"type": "length", "label": "Depth per pass", "default": 1.5, "min": 0.05},
    **c.stepover(40, 70),
    **c.DIRECTION,
    "feed": {"type": "feed", "label": "Feed", "default": 1000, "min": 1},
    "plunge": {"type": "feed", "label": "Plunge feed", "default": 300, "min": 1},
}
for _k in ("tabW", "tabH"):
    PARAMS[_k]["when"] = {"tabsOn": [True]}


def _sub(mod, ctx, tp, **q):
    """Run another op's generate with its own defaults plus q."""
    tp.extend(mod.generate(validate(mod.PARAMS, q), ctx))


def generate(p, ctx):
    tp = Toolpath()
    r = ctx.tool.radius
    T = p["stockT"]
    thru = T + p["cutThrough"]
    f, pl, so, sd = p["feed"], p["plunge"], p["stepover"], p["stepdown"]
    common = dict(feed=f, plunge=pl, stepdown=sd, direction=p["direction"])
    climb = c.climb(p, ctx)

    # ---- sizes ----
    pw, plen = p["boardW"] + 2 * p["fit"], p["boardL"] + 2 * p["fit"]
    pdepth = p["pcbT"] + p["chipH"] + p["cover"]
    Sc = p["capSize"]
    Sb = Sc + 2 * p["flange"]
    off = max(abs(p["chipDX"]), abs(p["chipDY"]))
    s_off = max(pw, plen) / 2 + off + p["screwClear"] / 2 + 2.0    # cap screws on the diagonal
    if s_off + p["screwClear"] / 2 + 2 > Sc / 2:
        least = math.ceil(2 * (s_off + p["screwClear"] / 2 + 2))
        raise ParamError(f"cap is too small for the board: make it at least {least}", fix={"set": {"capSize": least}})
    m_off = Sb / 2 - max(p["mountD"] / 2 + 3, p["flange"] / 2)
    chamberD = max(p["headAC"], p["magD"]) + 2
    chamber = p["gap"] - p["cover"] + p["headH"] + p["magT"]      # from the cap's mating face
    if chamber > T - 3:
        raise ParamError(f"the {T:g} mm sheet is too thin: the magnet chamber is {chamber:.1f} deep and needs 3 mm of cap over it, "
                         f"so {chamber + 3:.1f} mm or more", fix={"goto": "stock"})
    chD = p["cableD"] + 0.5
    if chD < ctx.tool.diameter:
        chD = ctx.tool.diameter
    chDepth = min(T - 2, p["cableD"] + p["cover"])
    bore = p["boltD"] + 0.2
    for name, d in (("bolt bore", bore), ("link hole", p["linkD"]), ("magnet hole", p["magD"] + 0.1),
                    ("cap screw hole", p["screwClear"]), ("mounting hole", p["mountD"])):
        if d < ctx.tool.diameter + 0.05:
            raise ParamError(f"{name} Ø{d:g} is smaller than the {ctx.tool.diameter:g} bit: use a smaller bit", fix={"bit": "flat-1/8"})
    if ctx.tool.diameter > 3.6:
        ctx.warn(f"cap screw pilots are bit-sized ({ctx.tool.diameter:g}): too big for #8 screws, drill 3.2 by hand", {"bit": "flat-1/8"})
    if r < 0.3:
        raise ParamError("bit too small")

    # ---- layout: base | cap | arm, jig above the cap ----
    x0, y0, g = p["x"], p["y"], p["partGap"] + 2 * r
    bcx, bcy = x0 + Sb / 2, y0 + Sb / 2
    ccx, ccy = x0 + Sb + g + Sc / 2, y0 + Sc / 2
    aw = p["armW"]
    ax = x0 + Sb + g + Sc + g + aw / 2
    ay = y0 + aw / 2
    jd = chamberD + 9
    jcx, jcy = ccx, y0 + Sc + g + jd / 2
    # the shaft runs through the base centre: shift the board so its chip sits there
    bx0, by0 = bcx - p["chipDX"] - pw / 2, bcy - p["chipDY"] - plen / 2

    # ---- base: board pocket centred so the chip sits on the shaft axis ----
    tp.comment("base: board pocket")
    _sub(pocket_rect, ctx, tp, x=bx0, y=by0, width=pw, length=plen,
         depth=pdepth, pattern="offset", stepover=so, entry="auto", **common)
    # corner relief so a square-cornered board drops in
    k = (r - 0.2) / math.sqrt(2)
    corners = [(bx0 + k, by0 + k), (bx0 + pw - k, by0 + k), (bx0 + pw - k, by0 + plen - k), (bx0 + k, by0 + plen - k)]
    peck(tp, ctx, corners, pdepth, sd, pl)
    tp.comment("base: cable channel")
    _sub(pocket_rect, ctx, tp, x=bcx - chD / 2, y=y0 - r - 1, width=chD, length=(by0 + 1) - (y0 - r - 1),
         depth=chDepth, pattern="zigzag", stepover=so, entry="auto", **common)
    tp.comment("base: cap screw pilots")
    pts = [(bcx + sx * s_off, bcy + sy * s_off) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    peck(tp, ctx, pts, thru, 3.0, pl)
    tp.comment("base: mounting holes")
    for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
        _sub(pocket_circle, ctx, tp, cx=bcx + sx * m_off, cy=bcy + sy * m_off, diameter=p["mountD"], depth=thru,
             stepover=so, **common)

    # ---- cap (machined face = mating face; fit it upside down) ----
    tp.comment("cap: magnet chamber")
    _sub(pocket_circle, ctx, tp, cx=ccx, cy=ccy, diameter=chamberD, depth=chamber, stepover=so, **common)
    tp.comment("cap: shaft bore")
    _sub(pocket_circle, ctx, tp, cx=ccx, cy=ccy, diameter=bore, depth=thru, stepover=so, **common)
    tp.comment("cap: screw holes")
    for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
        _sub(pocket_circle, ctx, tp, cx=ccx + sx * s_off, cy=ccy + sy * s_off, diameter=p["screwClear"], depth=thru,
             stepover=so, **common)

    # ---- arm ----
    tp.comment("arm: hub and link holes")
    _sub(pocket_circle, ctx, tp, cx=ax, cy=ay, diameter=bore + 0.1, depth=thru, stepover=so, **common)
    for i in range(p["linkHoles"]):
        d = p["armLen"] - i * p["linkPitch"]
        if d < aw / 2 + p["linkD"] / 2 + bore / 2:
            ctx.warn(f"link hole {i + 1} would run into the hub; left out")
            continue
        _sub(pocket_circle, ctx, tp, cx=ax + d, cy=ay, diameter=p["linkD"], depth=thru, stepover=so, **common)

    # ---- jig ----
    if p["jigOn"]:
        tp.comment("jig: head socket and magnet hole")
        _sub(pocket_circle, ctx, tp, cx=jcx, cy=jcy, diameter=p["headAC"] + 0.15, depth=min(3, T - 3),
             stepover=so, **common)
        _sub(pocket_circle, ctx, tp, cx=jcx, cy=jcy, diameter=p["magD"] + 0.1, depth=thru, stepover=so, **common)

    # ---- outlines last, with tabs ----
    ccw = not climb
    outlines = [("base", rrect(bcx - Sb / 2 - r, bcy - Sb / 2 - r, bcx + Sb / 2 + r, bcy + Sb / 2 + r, 6 + r, ccw), 4),
                ("cap", rrect(ccx - Sc / 2 - r, ccy - Sc / 2 - r, ccx + Sc / 2 + r, ccy + Sc / 2 + r, 5 + r, ccw), 3),
                ("arm", rrect(ax - aw / 2 - r, ay - aw / 2 - r, ax + p["armLen"] + aw / 2 + r, ay + aw / 2 + r,
                              aw / 2 + r, ccw), 2)]
    if p["jigOn"]:
        outlines.append(("jig", circle(jcx, jcy, jd / 2 + r, ccw), 2))
    for name, pts, n in outlines:
        tp.comment(f"{name}: outline")
        cut_loop(tp, ctx, pts, thru, sd, f, pl, tabs=n if p["tabsOn"] else 0, tab_w=p["tabW"], tab_h=p["tabH"])

    ctx.note(f"sheet used: {Sb + g + Sc + g + p['armLen'] + aw + 2 * r:.0f} x "
             f"{max(Sb, Sc + (g + jd if p['jigOn'] else 0), aw) + 2 * r:.0f} mm")
    ctx.note(f"board pocket {pocket_depth_txt(pdepth)}; magnet chamber {chamber:.2f} deep, Ø{chamberD:.1f}; "
             f"magnet to chip {p['gap']:g} mm with the bolt head drawn up to the chamber roof")
    # cap screws go through the cap (T) and grip half a sheet of the base
    screw = next((s for s in SCREWS if s[0] >= 1.5 * T), SCREWS[-1])[1]
    ctx.note(f"hardware: M{p['boltD']:g} 316 hex bolt ~{T + 25:.0f} long, 2 nuts + nylon washer, 4 #8 x {screw} "
             f"316 pan-head self-tappers, 4 #10 mounting screws, M5 rod with 2 ball joints")
    return tp


def pocket_depth_txt(d):
    return f"{d:.2f} deep (board + chip + epoxy cover)"
