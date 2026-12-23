"""Landscape speaker stand: a small two-layer block that holds a phone in landscape, volume
buttons on top, by its speaker end, and carries the bottom speaker's sound through a horn to the
front - sized by a plane-wave model, with the upper bass in mind.

The phone's lower long edge stands on the table, so nothing presses the buttons on its long
edges. The grip layer's socket holds the end; in front of the phone the face is stepped down so
the wall over the screen stands at most 3 mm. A port through the socket floor feeds the horn,
carved into the horn layer's face and closed by the grip layer's flat back. Both layers are
machined from one side only.
"""
from __future__ import annotations
import math
from ..core.ir import Toolpath
from ..core.paths import z_levels
from ..core.schema import ParamError
from . import _common as c
from . import _engine as E
from . import _lstand as L
from . import _lsound as S
from ._contour import cut_loop
from .speaker_box import nest, travel_order

META = {"id": "stand.landscape", "name": "Landscape speaker stand", "category": "Projects",
        "blurb": "Sideways phone stand with speaker horn",
        "description": "Landscape phone stand, volume buttons on top: a small two-layer block holds the "
                       "phone's speaker end (its long edge stands on the table, buttons free), hides at "
                       "most 3 mm of the screen, and plays the bottom speaker through a horn sized by an "
                       "acoustic model for the upper bass. With or without a case. Two steps: 'cut + rough' "
                       "with a flat end mill, then 'horn finish' with a ball nose."}

PHONES = E.meta("phonestand", "phones", ["Custom size"])
DIMS = E.meta("phonestand", "dims", {})
THICKNESS = "t"
PROFILES = ["exponential", "bass chamber", "conical"]
SIZES = ["auto (best bass for the wood)", "smallest", "custom"]

PARAMS = {
    "x": {"type": "length", "label": "Origin X", "default": 0, "help": "bottom-left corner of the layout"},
    "y": {"type": "length", "label": "Origin Y", "default": 0},
    "pass": {"type": "choice", "label": "This step", "default": "cut + rough", "options": ["cut + rough", "horn finish"],
             "help": "cut + rough: flat end mill (socket, port, outlines, horn roughed); horn finish: ball nose"},
    "phone": {"type": "choice", "label": "Phone", "default": "iPhone 16" if "iPhone 16" in PHONES else PHONES[0],
              "options": PHONES, "help": "spec-sheet sizes; check against your phone"},
    "phoneH": {"type": "length", "label": "Custom height", "default": 147.6, "min": 60, "help": "bare phone; Custom size only"},
    "phoneW": {"type": "length", "label": "Custom width", "default": 71.6, "min": 40},
    "phoneT": {"type": "length", "label": "Custom thickness", "default": 7.8, "min": 3},
    "volume": {"type": "choice", "label": "Volume buttons", "default": "auto", "options": ["auto", "left", "right"],
               "help": "on which side, phone upright facing you; they end up on top. auto: left for iPhone and OnePlus, "
                       "right for the others (and Custom size)"},
    "speakerSide": {"type": "choice", "label": "Speaker side", "default": "auto", "options": ["auto", "right", "left"],
                    "help": "the bottom speaker grille's side of the USB-C port, phone upright facing you; auto = the phone's"},
    "case": {"type": "bool", "label": "Phone in a case", "default": True},
    "caseAdd": {"type": "length", "label": "Case adds", "default": 2, "min": 0.2, "max": 6,
                "help": "to the phone's thickness and width (both sides together)"},
    "fit": {"type": "length", "label": "Socket clearance", "default": 0.4, "min": 0.1, "max": 3,
            "help": "each side of the phone's end"},
    "endClear": {"type": "length", "label": "Clearance at top", "default": 1.5, "min": 0},
    "lean": {"type": "angle", "label": "Lean back", "default": 15, "min": 5, "max": 30},
    "grip": {"type": "length", "label": "Grip", "default": 12, "min": 4, "max": 15,
             "help": "how far the phone's end goes into the socket (behind the screen); deeper also shortens the port"},
    "cover": {"type": "length", "label": "Screen cover", "default": 2.5, "min": 0.5, "max": 3,
              "help": "how far the wall in front of the screen reaches past the phone's end (at most 3 mm)"},
    "t": {"type": "length", "label": "Stock thickness", "default": 19, "min": 12, "stock": True, "help": "both layers"},
    "size": {"type": "choice", "label": "Block size", "default": SIZES[0], "options": SIZES,
             "help": "auto: tries sizes and keeps the smallest within 1 dB of the best upper bass; smallest: just "
                     "fits the phone; custom: set it below"},
    "depthD": {"type": "length", "label": "Block depth", "default": 80, "min": 20, "help": "front to back"},
    "heightH": {"type": "length", "label": "Block height", "default": 95, "min": 20},
    "route": {"type": "choice", "label": "Horn route", "default": "auto (best)",
              "options": ["auto (best)", "direct", "rise", "dive", "fold", "zig"],
              "help": "direct / rise / dive: one run to the front; fold: level runs stacked up or down; "
                      "zig: up-and-down runs across the block"},
    "profile": {"type": "choice", "label": "Horn profile", "default": "exponential", "options": PROFILES,
                "help": "exponential: the most even; bass chamber: a neck and chamber lift the upper bass more, "
                        "with a dip higher up; conical: plain taper"},
    "throat": {"type": "number", "label": "Throat area mm²", "default": 24, "min": 8, "max": 80},
    "aspect": {"type": "number", "label": "Horn aspect", "default": 1.2, "min": 0.6, "max": 3,
               "help": "the horn's width in the face / its depth into the horn layer"},
    "lip": {"type": "length", "label": "Mouth roll-over", "default": 4, "min": 0, "help": "radius the mouth flares out to the face"},
    "cornerR": {"type": "length", "label": "Corner radius", "default": 4, "min": 0, "help": "the block's four edges along the phone"},
    "tabs": {"type": "int", "label": "Holding tabs", "default": 4, "min": 0, "max": 12},
    "tabW": {"type": "length", "label": "Tab width", "default": 6, "min": 0.5},
    "tabH": {"type": "length", "label": "Tab height", "default": 2, "min": 0.1},
    "stepdown": {"type": "length", "label": "Depth per pass", "default": 2, "min": 0.05},
    "stepover": {"type": "percent", "label": "Pocket stepover", "default": 40, "min": 5, "max": 90},
    "cutThrough": {"type": "length", "label": "Cut-through", "default": 0.3, "min": 0, "max": 2},
    **c.DIRECTION,
    "feed": {"type": "feed", "label": "Feed", "default": 1200, "min": 1},
    "plunge": {"type": "feed", "label": "Plunge feed", "default": 300, "min": 1},
    "res": {"type": "length", "label": "Horn resolution", "default": 0.2, "min": 0.05, "help": "grid for the 3D horn"},
    "rStep": {"type": "percent", "label": "Rough stepover", "default": 40, "min": 5, "max": 90},
    "rDown": {"type": "length", "label": "Rough stepdown", "default": 2, "min": 0.1},
    "rAllow": {"type": "length", "label": "Rough allowance", "default": 0.3, "min": 0},
    "fStep": {"type": "percent", "label": "Finish stepover", "default": 10, "min": 2, "max": 60},
    "fDir": {"type": "choice", "label": "Finish raster", "default": "x", "options": ["x", "y", "xy"]},
    "sheetW": {"type": "length", "label": "Board width", "default": 400, "min": 50},
    "sheetH": {"type": "length", "label": "Board height", "default": 140, "min": 50},
    "margin": {"type": "length", "label": "Board margin", "default": 10, "min": 0},
    "gap": {"type": "length", "label": "Gap between pieces", "default": 10, "min": 0},
}

CUSTOM = {"phone": ["Custom size"]}
CUT, FIN = {"pass": ["cut + rough"]}, {"pass": ["horn finish"]}
WHEN = {"phoneH": CUSTOM, "phoneW": CUSTOM, "phoneT": CUSTOM, "caseAdd": {"case": [True]},
        "depthD": {"size": ["custom"]}, "heightH": {"size": ["custom"]},
        "tabW": CUT, "tabH": CUT, "tabs": CUT, "stepdown": CUT, "stepover": CUT, "cutThrough": CUT,
        "rStep": CUT, "rDown": CUT, "rAllow": CUT, "fStep": FIN, "fDir": FIN}
for _k, _w in WHEN.items():
    PARAMS[_k]["when"] = _w

_CACHE = {}


def resolve(p):
    """Form values -> the numbers the geometry works from."""
    name = p["phone"]
    if name in DIMS:
        H, W, T, side = DIMS[name]
    else:
        H, W, T, side = p["phoneH"], p["phoneW"], p["phoneT"], "right"
    if p["speakerSide"] != "auto":
        side = p["speakerSide"]
    vol = p["volume"]
    if vol == "auto":
        vol = "left" if name.startswith(("iPhone", "OnePlus")) else "right"
    size = {"smallest": "smallest", "custom": "custom"}.get(p["size"], "auto")
    return {"H": H, "W": W, "T": T, "speaker": side, "volume": vol, "case": p["case"], "caseAdd": p["caseAdd"],
            "fit": p["fit"], "endClear": p["endClear"], "lean": p["lean"], "t": p["t"], "grip": p["grip"],
            "cover": p["cover"], "size": size, "depthD": p["depthD"], "heightH": p["heightH"],
            "route": "auto" if p["route"].startswith("auto") else p["route"], "profile": p["profile"],
            "throat": p["throat"], "aspect": p["aspect"], "lip": p["lip"]}


def design(P):
    key = repr(sorted(P.items()))
    if key not in _CACHE:
        if len(_CACHE) > 6:
            _CACHE.pop(next(iter(_CACHE)))
        try:
            _CACHE[key] = L.design(P)
        except ParamError as e:
            _CACHE[key] = e
    r = _CACHE[key]
    if isinstance(r, ParamError):
        raise r
    return r


def orient(pts, ccw):
    a = sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(pts, pts[1:] + pts[:1]))
    return pts if (a > 0) == ccw else pts[::-1]


def generate(p, ctx):
    P = resolve(p)
    G = design(P)
    r = ctx.tool.radius
    rough = p["pass"] == "cut + rough"
    climb = c.climb(p, ctx)
    for w in G["warnings"]:
        ctx.warn(w)
    if rough and ctx.tool.kind not in ("flat", "drill"):
        ctx.warn("'cut + rough' is planned for a flat end mill", {"bit": "flat-1/8"})
    if rough and 2 * r > L.PORT_W + 0.05:
        raise ParamError(f"the speaker port is {L.PORT_W:g} mm wide: cut it with a {L.PORT_W:g} mm (1/8\") or smaller end mill",
                         fix={"bit": "flat-1/8"})
    if not rough:
        if ctx.tool.kind == "vbit":
            raise ParamError("finish the horn with a ball nose (a V-bit can't follow its round section)", fix={"bit": "ball-1/8"})
        if ctx.tool.kind != "ball":
            ctx.warn("a flat end mill leaves steps in the round horn - finish it with a ball nose", {"bit": "ball-1/8"})
    Dd, Hh, t, bo = G["D"], G["H"], G["t"], G["bore"]
    mirror = G["side"] == "right"    # seen from the phone, the block's front is on the other side
    placed = travel_order(nest(p, [("grip layer", Dd, Hh), ("horn layer", Dd, Hh)], 2 * r))
    tp = Toolpath()
    step = 2 * r * p["stepover"] / 100
    feed, plunge = p["feed"], p["plunge"]
    through = t + p["cutThrough"]
    where = []
    for name, px, py, a_, b_, rot in placed:
        def M(q, px=px, py=py, rot=rot):
            u = Dd - q[0] if mirror else q[0]
            v = q[1]
            X, Y = (px + Hh - v, py + u) if rot else (px + u, py + v)
            return (X + p["x"], Y + p["y"])

        where.append(f"{name} at X{px + p['x']:.0f} Y{py + p['y']:.0f}" + (" (turned)" if rot else ""))
        tp.comment(f"{name}: {'phone' if name == 'grip layer' else 'front (glue)'} face up")
        if name == "grip layer":
            if not rough:
                tp.comment("nothing to finish on the grip layer")
                continue
            m = r + 1.0
            # the step in front of the phone, then the socket: the wall over the screen is what's left
            if G["grip"] - G["cover"] > 0.05:
                _scan_pocket(tp, ctx, L.inset(L.step_poly(G, m), r), M, G["grip"] - G["cover"], p, step, climb, G)
            _scan_pocket(tp, ctx, L.inset(L.socket_poly(G, m), r), M, G["grip"], p, step, climb, G)
            # the port through the socket floor
            a, b = (M(q) for q in G["port_ends"])
            ins = L.PORT_W / 2 - r
            if ins > 0.05:
                ux, uy = b[0] - a[0], b[1] - a[1]
                n_ = math.hypot(ux, uy)
                nx, ny = -uy / n_ * ins, ux / n_ * ins
                port = [(a[0] + nx, a[1] + ny), (b[0] + nx, b[1] + ny), (b[0] - nx, b[1] - ny), (a[0] - nx, a[1] - ny)]
            else:
                port = [a, b]
            cut_loop(tp, ctx, port, through, p["stepdown"], feed, plunge, 4, floor=G["grip"])
        else:
            chain = [[round(v, 4) for v in (*M(q[:2]), bo["a"][i], bo["d"][i])] for i, q in enumerate(bo["samp"])]
            q = {"chains": [chain], "mode": "rough" if rough else "finish",
                 "tool": {"type": "flat" if rough else ctx.tool.kind, "dia": ctx.tool.diameter, "angle": ctx.tool.angle},
                 "res": p["res"], "rough": {"stepover": ctx.tool.diameter * p["rStep"] / 100, "stepdown": p["rDown"],
                                            "allowance": p["rAllow"]},
                 "finish": {"stepover": ctx.tool.diameter * p["fStep"] / 100, "dir": p["fDir"]},
                 "feed": feed, "plunge": plunge, "safeZ": ctx.safe_z, "hop": ctx.clearance}
            res = E.call("horncarve", q)
            tp.extend(E.to_toolpath(res["files"][0]["text"], ctx, 0, 0, safe_above=ctx.safe_z))
            if not rough:
                continue
        path = orient([M(q) for q in L.outline(G, p["cornerR"], r)], not climb)
        cut_loop(tp, ctx, path, through, p["stepdown"], feed, plunge, 4, p["tabs"], p["tabW"], p["tabH"])
    if rough:
        _notes(p, ctx, P, G, where)
    else:
        ctx.note(f"Horn finish: the {bo['L']:.0f} mm horn in the horn layer's front face - same layout as the cut step")
    return tp


def _scan_pocket(tp, ctx, ring, M, depth, p, step, climb, G):
    """Clear a pocket whose tool-centre outline `ring` (face coordinates) runs out past the
    block: lines up the face `step` apart, each started from its end outside the block and taken
    down in a zig-zag of ramps (one stepdown per traverse) then a flat pass; then the outline
    itself, to clean the walls."""
    top, levels = ctx.top, z_levels(ctx.top, depth, p["stepdown"])
    D, H = G["D"], G["H"]
    out = lambda q: max(-q[0], q[0] - D, -q[1], q[1] - H)     # how far outside the block
    ys = [q[0] for q in ring]
    y0, y1 = min(ys) + 0.01, max(ys) - 0.01
    nl = max(1, math.ceil((y1 - y0) / step))
    edges = list(zip(ring, ring[1:] + ring[:1]))
    tp.rapid(z=ctx.safe_z)
    for i in range(nl + 1):
        y = y0 + (y1 - y0) * i / nl
        zs = sorted(a[1] + (y - a[0]) * (b[1] - a[1]) / (b[0] - a[0]) for a, b in edges if (a[0] - y) * (b[0] - y) < 0)
        for za, zb in zip(zs[::2], zs[1::2]):
            if zb - za < 0.05:
                continue
            s, e = ((y, za), (y, zb)) if out((y, za)) >= out((y, zb)) else ((y, zb), (y, za))
            ends = [M(s), M(e)]
            tp.rapid(z=top + ctx.clearance)
            tp.rapid(*ends[0])
            tp.feed(z=top, f=p["plunge"])
            at = 0
            for z in levels:
                at = 1 - at
                tp.feed(*ends[at], z, f=p["feed"])
            tp.feed(*ends[1 - at], f=p["feed"])
            tp.rapid(z=top + ctx.clearance)
    j = max(range(len(ring)), key=lambda k: out(ring[k]))
    cut_loop(tp, ctx, orient([M(q) for q in ring[j:] + ring[:j]], climb), depth, p["stepdown"], p["feed"], p["plunge"], 4)


def _notes(p, ctx, P, G, where):
    bo, resp = G["bore"], G["bore"]["resp"]
    a_m, d_m = bo["mouth"]
    end = "left" if G["side"] == "left" else "right"
    wood = 2 * G["D"] * G["H"] * G["t"] / 1000
    ctx.note(f"Block {G['D']:g} x {G['H']:g} mm, two {G['t']:g} mm layers ({wood:.0f} cm³ of wood), at the phone's {end} end "
             f"(facing the screen) so its volume buttons are on top; the phone's lower long edge stands on the table. "
             f"It leans {P['lean']:g}° and goes {G['grip']:g} mm into the socket; the wall over the screen reaches "
             f"{G['cover']:g} mm past the phone's end, so at most {G['cover']:g} mm of the screen is hidden"
             + (f" ({'with' if P['case'] else 'without'} a case)"))
    ctx.note(f"Sound: a {L.PORT_W:g} mm port through the socket floor ({G['floor']:g} mm) under the speaker grille "
             f"({'low' if G['low'] else 'high'} in the socket), then a {bo['L']:.0f} mm {P['profile']} horn, "
             f"'{bo['key'][0]}' route, to a mouth {2 * a_m:.0f} wide x {d_m:.0f} deep on the front face. Predicted gain over the "
             "bare speaker (plane-wave model, an estimate): "
             + ", ".join(f"{lab} Hz {S.at(resp, f):+.0f}" for f, lab in ((250, "250"), (500, "500"), (1000, "1k"), (2000, "2k"), (4000, "4k")))
             + f" dB; {S.band(resp, *S.BASS):+.0f} dB in the upper bass (300-800 Hz). A phone speaker has little below "
             "about 600 Hz to work with: the horn lifts the upper bass, it can't add deep bass. Real builds measure a few dB "
             "less (seal, case, finish)")
    if len(G["table"]) > 1:
        ctx.note("Sizes tried (depth x height: upper-bass gain): "
                 + ", ".join(f"{d:g}x{h:g}: {b:+.1f}" for d, h, b in sorted(G["table"]))
                 + " dB - the smallest within 1 dB of the best is used")
    ctx.note("Layout: " + "; ".join(where))
    ctx.note("Glue the grip layer's back onto the horn layer's carved face, edges flush (clamp against a square; the "
             "collector groove under the port allows about 1 mm of slip). Keep glue out of the horn. A strip of felt on "
             "the socket floor round the port seals the phone's end and plays better. Redwood is soft: sharp bits, and "
             "seal it before finishing")
