"""Tray and sign blank: a rounded board, cut out with holding tabs, with either a grid of rounded
compartments (tray) or a recessed field inside a raised border (sign: add Lettering in it)."""
from ..core.ir import Toolpath
from ..core.schema import ParamError, validate
from . import _common as c
from . import _pocket as PK
from . import _shapes as SH
from . import profile_cut as PC
from . import profile_shape as PS

META = {"id": "project.tray", "name": "Tray / sign blank", "category": "Projects",
        "blurb": "A tray with compartments, or a sign with a recessed field",
        "description": "A rounded board cut out of the sheet with holding tabs. Tray: rows x columns of rounded "
                       "compartments between walls. Sign blank: the field inside a raised border recessed, ready for a "
                       "Lettering step in it. Pockets first, then the outline."}

THICKNESS = "thickness"
TRAY = {"kind": ["tray"]}
PARAMS = {
    "kind": {"type": "choice", "label": "Make", "default": "tray", "options": ["tray", "sign blank"]},
    "cx": {"type": "length", "label": "Centre X", "default": 120},
    "cy": {"type": "length", "label": "Centre Y", "default": 80},
    "width": {"type": "length", "label": "Width (X)", "default": 200, "min": 5},
    "height": {"type": "length", "label": "Height (Y)", "default": 120, "min": 5},
    "corner_r": {"type": "length", "label": "Corner radius", "default": 12, "min": 0},
    "thickness": {"type": "length", "label": "Board thickness", "default": 19, "min": 1,
                  "help": "the stock thickness (Stock step) when it is set"},
    "rows": {"type": "int", "label": "Rows", "default": 2, "min": 1, "max": 20, "when": TRAY},
    "cols": {"type": "int", "label": "Columns", "default": 3, "min": 1, "max": 20, "when": TRAY},
    "wall": {"type": "length", "label": "Walls between", "default": 8, "min": 1, "when": TRAY},
    "rim": {"type": "length", "label": "Border", "default": 12, "min": 1, "help": "the raised edge all round"},
    "inner_r": {"type": "length", "label": "Pocket corner radius", "default": 8, "min": 0,
                "help": "rounded inside corners (at least the bit's radius)"},
    "depth": {"type": "length", "label": "Pocket depth", "default": 12, "min": 0.1, "when": TRAY},
    "field_depth": {"type": "length", "label": "Field depth", "default": 3, "min": 0.1, "when": {"kind": ["sign blank"]},
                    "help": "how far the field sits below the border"},
    "cut_out": {"type": "bool", "label": "Cut it out", "default": True},
    "tabs": {"type": "int", "label": "Tabs", "default": 4, "min": 0, "max": 20, "when": {"cut_out": [True]}},
    "breakthrough": {"type": "length", "label": "Breakthrough", "default": 0.5, "min": 0, "when": {"cut_out": [True]}},
    "stepdown": c.depth(5)["stepdown"],
    **PK.PATTERN,
    **c.stepover(45, 90),
    **c.feeds(1000, 300),
    **c.DIRECTION,
    **c.RAMP,
}


def rrect(cx, cy, w, h, rc):
    return PC.outline({"shape": "rounded rectangle" if rc > 1e-9 else "rectangle", "size_x": w, "size_y": h,
                       "corner_r": min(rc, w / 2, h / 2)}), cx, cy


def placed(cx, cy, w, h, rc):
    pts, _, _ = rrect(cx, cy, w, h, rc)
    return [(cx + x, cy + y) for x, y in pts]


def generate(p, ctx):
    if p["kind"] != "tray":
        p = dict(p, depth=p["field_depth"])
    if p["depth"] >= p["thickness"]:
        raise ParamError(f"the pockets ({p['depth']:g}) must be shallower than the {p['thickness']:g} board",
                         fix={"set": {"depth": round(p["thickness"] * 0.6, 2)}})
    W, H, rim, rc = p["width"], p["height"], p["rim"], max(p["inner_r"], ctx.tool.radius + 0.05)
    iw, ih = W - 2 * rim, H - 2 * rim
    if iw <= 2 * ctx.tool.radius or ih <= 2 * ctx.tool.radius:
        raise ParamError("the border leaves no room inside", fix={"set": {"rim": round(min(W, H) / 6, 2)}})
    pockets = []
    if p["kind"] == "tray":
        cw = (iw - (p["cols"] - 1) * p["wall"]) / p["cols"]
        ch = (ih - (p["rows"] - 1) * p["wall"]) / p["rows"]
        if cw <= 2 * ctx.tool.radius or ch <= 2 * ctx.tool.radius:
            raise ParamError("the compartments are narrower than the bit: fewer rows / columns or thinner walls")
        x0, y0 = p["cx"] - iw / 2, p["cy"] - ih / 2
        for j in range(p["rows"]):
            for i in range(p["cols"]):
                pockets.append(placed(x0 + i * (cw + p["wall"]) + cw / 2, y0 + j * (ch + p["wall"]) + ch / 2, cw, ch, rc))
        ctx.note(f"tray {W:g} x {H:g}: {p['rows']} x {p['cols']} compartments {cw:.1f} x {ch:.1f}, {p['depth']:g} deep")
    else:
        pockets.append(placed(p["cx"], p["cy"], iw, ih, max(rc, p["corner_r"] - rim)))
        ctx.note(f"sign blank {W:g} x {H:g}: field {iw:g} x {ih:g}, {p['depth']:g} deep (add a Lettering step centred on "
                 f"{p['cx']:g}, {p['cy']:g})")
    tp = Toolpath()
    PK.run(tp, ctx, SH.paths_query(pockets, "the " + p["kind"]), p, p["depth"])
    if p["cut_out"]:
        q = validate(PS.PARAMS, {}, ctx.units)
        q.update(SH.paths_query([placed(p["cx"], p["cy"], W, H, p["corner_r"])], "the outline"), side="outside",
                 depth=p["thickness"] + p["breakthrough"], stepdown=p["stepdown"], feed=p["feed"], plunge=p["plunge"],
                 direction=p["direction"], tabs=p["tabs"])
        tp.extend(PS.generate(q, ctx))
    return tp
