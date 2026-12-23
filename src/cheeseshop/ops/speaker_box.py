"""Speaker enclosure: box volume and port tuned to the driver, then all six panels cut from a
sheet (driver cutout, flush-mount rebate, screw pilots, port holes, terminal cup, outlines)."""
import math
from ..core.ir import Toolpath
from ..core.schema import ParamError
from . import _common as c
from ._contour import circle, ellipse, rrect, cut_loop, ring_pocket, peck

META = {"id": "box.speaker", "name": "Speaker enclosure", "category": "Projects",
        "blurb": "Designs and cuts a sealed or ported speaker box",
        "description": "Designs a sealed or ported box for a driver size and type (typical "
                       "Thiele-Small values, or enter your driver's), works out the port tube "
                       "length, sizes the panels and cuts them all: driver cutout with optional "
                       "flush-mount rebate, screw pilots, port and terminal holes, outlines on tabs."}

# nominal size: shape, cutout (Ø or w x h), frame (Ø or w x h), screw circle Ø / ellipse inset,
# screw count, cone area Sd (cm2), driver displacement (litres), mounting depth (mm, frame to magnet)
DRIVERS = {
    '2" round':        ("round", 46, 56, 52, 4, 13, 0.02, 30),
    '3" round':        ("round", 72, 85, 78, 4, 28, 0.05, 40),
    '3" square frame': ("square", 72, 80, 96, 4, 28, 0.05, 40),
    '4" round':        ("round", 93, 108, 100, 4, 50, 0.10, 50),
    '5.25" round':     ("round", 118, 140, 128, 4, 88, 0.20, 60),
    '6.5" round':      ("round", 144, 168, 156, 4, 132, 0.40, 70),
    '8" round':        ("round", 183, 210, 195, 8, 220, 0.80, 90),
    '10" round':       ("round", 232, 262, 246, 8, 330, 1.40, 120),
    '12" round':       ("round", 282, 312, 296, 8, 480, 2.20, 135),
    '15" round':       ("round", 352, 390, 370, 8, 855, 3.50, 165),
    '18" round':       ("round", 425, 465, 445, 8, 1210, 5.00, 190),
    '4x6" oval':       ("oval", (96, 142), (104, 154), 6, 4, 70, 0.15, 50),
    '5x7" oval':       ("oval", (112, 163), (128, 182), 7, 4, 100, 0.25, 60),
    '6x8" oval':       ("oval", (125, 178), (150, 200), 8, 4, 125, 0.35, 65),
    '6x9" oval':       ("oval", (146, 222), (160, 235), 7, 4, 165, 0.50, 80),
    '4x10" oval':      ("oval", (95, 232), (105, 255), 6, 4, 110, 0.30, 55),
}
# typical Thiele-Small values per size and type: fs (Hz), Qts, Vas (litres), Xmax (mm)
TS = {
    "full-range": {'2" round': (150, .80, .3, 1.5), '3" round': (110, .70, 1.0, 2), '3" square frame': (110, .70, 1.0, 2),
                   '4" round': (90, .55, 3, 2.5), '5.25" round': (70, .45, 8, 3), '6.5" round': (60, .45, 18, 3.5),
                   '8" round': (50, .40, 40, 4), '4x6" oval': (90, .70, 3, 2.5), '5x7" oval': (75, .60, 6, 3),
                   '6x8" oval': (70, .60, 9, 3.5), '6x9" oval': (60, .55, 22, 4.5), '4x10" oval': (80, .60, 6, 3)},
    "woofer": {'4" round': (70, .40, 4, 3), '5.25" round': (55, .38, 12, 4), '6.5" round': (45, .38, 25, 5),
               '8" round': (38, .35, 50, 6), '10" round': (30, .35, 90, 7), '12" round': (28, .35, 140, 8),
               '15" round': (25, .35, 250, 8), '6x9" oval': (45, .45, 30, 5)},
    "subwoofer": {'8" round': (35, .45, 20, 10), '10" round': (28, .45, 40, 12), '12" round': (25, .45, 60, 13),
                  '15" round': (22, .45, 110, 14), '18" round': (20, .40, 200, 15)},
}
TUBES = [38, 51, 64, 76, 102, 127, 152]   # common port tube inside diameters, mm
V_MAX = 17.0                               # m/s: port air speed at Xmax kept under this (no chuffing)
RATIOS = {"golden 0.62 : 1 : 1.62": (0.618, 1.618), "1 : 1.26 : 1.59": (0.79, 1.26), "cube": (1.0, 1.0)}
SIZES = list(DRIVERS)
TYPES = ["full-range", "woofer", "subwoofer", "my driver (enter T/S)"]
CUSTOM = {"type": ["my driver (enter T/S)"]}
PORTED = {"box": ["ported", "auto"]}
TUBE = {"box": ["ported", "auto"], "portType": ["round tube"]}
STUFF = {"none": (0.0, 0.0), "light": (0.10, 0.05), "full": (0.20, 0.05)}   # acts this much bigger: sealed, ported
THICKNESS = "t"

PARAMS = {
    "size": {"type": "choice", "label": "Driver size", "default": '6.5" round', "options": SIZES},
    "type": {"type": "choice", "label": "Driver type", "default": "woofer", "options": TYPES,
             "help": "picks typical Thiele-Small values; for an accurate box enter your driver's"},
    "fs": {"type": "number", "label": "fs (Hz)", "default": 45, "min": 5, "when": CUSTOM},
    "qts": {"type": "number", "label": "Qts", "default": 0.38, "min": 0.1, "max": 2, "when": CUSTOM},
    "vas": {"type": "number", "label": "Vas (litres)", "default": 25, "min": 0.05, "when": CUSTOM},
    "xmax": {"type": "length", "label": "Xmax", "default": 5, "min": 0.1, "when": CUSTOM},
    "sd": {"type": "number", "label": "Sd (cm²)", "default": 0, "min": 0, "help": "0 = typical for the size", "when": CUSTOM},
    "mountDepth": {"type": "length", "label": "Mounting depth", "default": 0, "min": 0, "when": CUSTOM,
                   "help": "frame face to the back of the magnet; 0 = typical for the size"},
    "box": {"type": "choice", "label": "Box", "default": "auto", "options": ["auto", "sealed", "ported"],
            "help": "auto: ported for Qts under 0.45, sealed above"},
    "qtc": {"type": "number", "label": "Sealed Qtc", "default": 0.707, "min": 0.5, "max": 1.5, "when": {"box": ["sealed", "auto"]},
            "help": "0.707 = flattest; higher = smaller box, more bass hump"},
    "volume": {"type": "number", "label": "Net volume (litres)", "default": 0, "min": 0, "help": "0 = from the driver"},
    "tuning": {"type": "number", "label": "Port tuning (Hz)", "default": 0, "min": 0, "help": "0 = from the driver", "when": PORTED},
    "portType": {"type": "choice", "label": "Port", "default": "round tube", "options": ["round tube", "slot"], "when": PORTED,
                 "help": "slot = full-width slot along the bottom of the front, formed by a shelf panel (cut with the rest)"},
    "ports": {"type": "int", "label": "Ports", "default": 1, "min": 1, "max": 4, "when": TUBE},
    "portD": {"type": "length", "label": "Port inside Ø", "default": 0, "min": 0,
              "help": "0 = smallest standard tube fast enough for Xmax", "when": TUBE},
    "portWall": {"type": "length", "label": "Port tube wall", "default": 3, "min": 0, "help": "hole = inside Ø + 2 x wall", "when": TUBE},
    "portOn": {"type": "choice", "label": "Port on", "default": "front", "options": ["front", "back"], "when": TUBE},
    "portFit": {"type": "choice", "label": "Long tube", "default": "deepen box", "options": ["deepen box", "elbow"], "when": TUBE,
                "help": "a tube longer than the box is deep: make the box deeper, or bend it with a 90° elbow"},
    "ratio": {"type": "choice", "label": "Proportions", "default": "golden 0.62 : 1 : 1.62", "options": list(RATIOS),
              "help": "depth : width : height inside"},
    "bracing": {"type": "number", "label": "Bracing (litres)", "default": 0, "min": 0, "help": "wood the braces take up inside"},
    "stuffing": {"type": "choice", "label": "Stuffing", "default": "none", "options": ["none", "light", "full"],
                 "help": "acts as a bigger box: sealed light +10%, full +20%; ported: lining only (+5%)"},
    "t": {"type": "length", "label": "Sheet thickness", "default": 18, "min": 3, "stock": True},
    "rebate": {"type": "length", "label": "Flush-mount rebate", "default": 0, "min": 0,
               "help": "depth of a recess for the driver's frame; 0 = surface mount"},
    "terminal": {"type": "length", "label": "Terminal cup hole", "default": 60, "min": 0, "help": "Ø on the back panel; 0 = none"},
    "panels": {"type": "choice", "label": "Cut", "default": "all six",
               "options": ["all six", "front + back", "top, bottom, sides", "front only"],
               "help": "a big box on a small sheet: front + back in one job, the rest in another"},
    "sheetW": {"type": "length", "label": "Sheet width (X)", "default": 1220, "min": 50},
    "sheetH": {"type": "length", "label": "Sheet depth (Y)", "default": 1220, "min": 50},
    "margin": {"type": "length", "label": "Sheet margin", "default": 10, "min": 0},
    "gap": {"type": "length", "label": "Part spacing", "default": 12, "min": 2},
    "cutThrough": {"type": "length", "label": "Cut-through", "default": 0.3, "min": 0, "max": 2},
    "stepdown": {"type": "length", "label": "Depth per pass", "default": 3, "min": 0.1},
    "stepover": {"type": "percent", "label": "Rebate stepover", "default": 45, "min": 5, "max": 90},
    "pilots": {"type": "choice", "label": "Screw holes", "default": "mark", "options": ["mark", "drill", "none"],
               "help": "mark = 1 mm spot to drill by hand; drill = plunge the bit (only with a bit as small as the screw)"},
    "tabs": {"type": "int", "label": "Tabs per panel", "default": 4, "min": 0, "max": 20},
    "holeTabs": {"type": "int", "label": "Tabs in big cutouts", "default": 2, "min": 0, "max": 8,
                 "help": "keeps the waste disc from flying loose"},
    "tabW": {"type": "length", "label": "Tab width", "default": 8, "min": 1},
    "tabH": {"type": "length", "label": "Tab height", "default": 2, "min": 0.3},
    **c.DIRECTION,
    "feed": {"type": "feed", "label": "Feed", "default": 1800, "min": 1},
    "plunge": {"type": "feed", "label": "Plunge feed", "default": 500, "min": 1},
}


def driver(p):
    """(shape, cutout, frame, screws, count, Sd m2, Vd litres, mounting depth mm, fs, Qts, Vas, Xmax m)."""
    shape, cut, frame, pcd, n, sd, vd, md = DRIVERS[p["size"]]
    if p["type"].startswith("my driver"):
        fs, qts, vas, xmax = p["fs"], p["qts"], p["vas"], p["xmax"]
        if p["sd"] > 0:
            sd = p["sd"]
        if p["mountDepth"] > 0:
            md = p["mountDepth"]
    else:
        table = TS[p["type"]]
        if p["size"] not in table:
            raise ParamError(f"no typical {p['type']} values for a {p['size']} driver - pick another type or enter your driver's")
        fs, qts, vas, xmax = table[p["size"]]
    return shape, cut, frame, pcd, n, sd * 1e-4, vd, md, fs, qts, vas, xmax / 1000


def design(p, ctx):
    """Acoustic design: box type, net volume, tuning, port, -3 dB point; notes for the user."""
    shape, cut, frame, pcd, n, sd, vd, md, fs, qts, vas, xmax = driver(p)
    box = p["box"] if p["box"] != "auto" else ("ported" if qts < 0.45 else "sealed")
    slot = box == "ported" and p["portType"] == "slot"
    d = {"box": box, "fs": fs, "qts": qts, "vas": vas, "xmax": xmax, "sd": sd, "vd": vd, "md": md, "ports": 0, "pd": 0,
         "pl": 0, "slot": slot, "sp": 0.0}
    if box == "sealed":
        qtc = p["qtc"]
        if qtc <= qts * 1.05:
            ctx.warn(f"Qts {qts:g} is close to the Qtc {qtc:g} asked for: a sealed box would have to be huge; "
                     f"using Qtc {qts * 1.2:.2f} (or choose ported / an open baffle)")
            qtc = qts * 1.2
        vb = vas / ((qtc / qts) ** 2 - 1)
        fc = fs * qtc / qts
        a = 1 / (2 * qtc * qtc) - 1
        f3 = fc * math.sqrt(a + math.sqrt(a * a + 1))
        if p["volume"] > 0:
            vb = p["volume"]
            qtc = qts * math.sqrt(vas / vb + 1)
            fc = fs * qtc / qts
            a = 1 / (2 * qtc * qtc) - 1
            f3 = fc * math.sqrt(a + math.sqrt(a * a + 1))
        d.update(vb=vb, f3=f3, qtc=qtc, fc=fc)
    else:
        if qts > 0.55:
            ctx.warn(f"Qts {qts:g} is high for a ported box - it will sound boomy; sealed suits this driver better")
        vb = p["volume"] if p["volume"] > 0 else 15 * qts ** 2.87 * vas
        fb = p["tuning"] if p["tuning"] > 0 else 0.42 * fs * qts ** -0.9
        f3 = 0.26 * qts ** -1.4 * fs
        omega = 2 * math.pi * fb
        if slot:
            # Lv = 30000 Sp / (Fb^2 Vb) - 0.826 sqrt(Sp)  (cm, cm2, litres): the round-port formula in
            # area form with its end correction - close for a slot about 4:1 or squarer
            sp = max(sd * xmax * omega / V_MAX * 1e4, 4.0)                        # cm2, fast enough
            pl = 10 * (30000 * sp / (fb * fb * vb) - 0.826 * math.sqrt(sp))
            if pl < 10:
                ctx.warn(f"slot works out only {pl:.0f} mm long - the tuning is high for this box")
                pl = max(pl, 10)
            d.update(vb=vb, fb=fb, f3=f3, sp=sp, pl=pl, speed=sd * xmax * omega / (sp * 1e-4))
            return finish_design(p, ctx, d, shape, cut, frame, pcd, n)
        n_p = p["ports"]
        dmin = 1000 * math.sqrt(4 * sd * xmax * omega / V_MAX / (math.pi * n_p))    # mm
        pd = p["portD"] if p["portD"] > 0 else next((t for t in TUBES if t >= dmin), TUBES[-1])
        if pd < dmin - 0.5:
            ctx.warn(f"port Ø{pd:g} mm is small: air reaches {sd * xmax * omega / (n_p * math.pi * (pd / 2000) ** 2):.0f} m/s at Xmax "
                     f"(chuffing above ~{V_MAX:g}); use Ø{math.ceil(dmin)} mm or more ports")
        dcm = pd / 10
        pl = 10 * (23562.5 * dcm * dcm * n_p / (fb * fb * vb) - 0.732 * dcm)        # mm, one end flanged
        if pl < 10:
            ctx.warn(f"port works out only {pl:.0f} mm long: the tuning is high for this box - use a narrower port or a bigger box")
            pl = max(pl, 10)
        d.update(vb=vb, fb=fb, f3=f3, ports=n_p, pd=pd, pl=pl,
                 speed=sd * xmax * omega / (n_p * math.pi * (pd / 2000) ** 2))
    return finish_design(p, ctx, d, shape, cut, frame, pcd, n)


def finish_design(p, ctx, d, shape, cut, frame, pcd, n):
    """Build volume: the net volume made smaller by stuffing (which acts as extra volume), plus
    driver, port tube and bracing. A slot port's shelf and air are added in generate(), once the
    box width is known."""
    if p["stuffing"] == "full" and d["box"] == "ported":
        ctx.warn("a ported box should only be lined, not filled - stuffing counted as lining")
    k = STUFF[p["stuffing"]][0 if d["box"] == "sealed" else 1]
    d["vbuild"] = d["vb"] / (1 + k)
    d["vport"] = d["ports"] * math.pi * ((d["pd"] / 2 + p["portWall"]) ** 2) * d["pl"] / 1e6
    d["gross"] = d["vbuild"] + d["vd"] + d["vport"] + p["bracing"]
    d.update(shape=shape, cut=cut, frame=frame, pcd=pcd, n=n, stuff=k)
    return d


def dimensions(p, d, slot_h=0.0):
    """Inside width, height, depth (mm) holding the gross volume, big enough for the driver
    (and a front port), deep enough for the port tube."""
    t = p["t"]
    rd, rh = RATIOS[p["ratio"]]
    fw, fh = (d["frame"], d["frame"]) if d["shape"] != "oval" else d["frame"]
    hole = d["pd"] + 2 * p["portWall"] if d["ports"] else 0
    front_port = d["ports"] and p["portOn"] == "front"
    w_min = fw + 30 - 2 * t
    h_min = fh + 30 - 2 * t + (hole + 15 if front_port else 0) + (slot_h + 15 if d["slot"] else 0)
    d_min = d["md"] + 15                                            # the magnet clears the back panel
    if d["ports"] and p["portFit"] == "deepen box":
        d_min = max(d_min, d["pl"] + max(d["pd"], 25))
    if d["slot"]:
        d_min = max(d_min, d["pl"] + max(slot_h, 25))
    V = d["gross"] * 1e6
    w = (V / (rd * rh)) ** (1 / 3)
    h, dp = w * rh, w * rd
    for _ in range(6):   # nudge to the minimums, keeping the volume
        if w < w_min:
            w = w_min
            h = math.sqrt(V / w * rh / rd)
            dp = V / (w * h)
        if h < h_min:
            h = h_min
            dp = V / (w * h)
        if dp < d_min:
            dp = d_min
            k = math.sqrt(V / dp / (w * h))
            w, h = max(w_min, w * k), max(h_min, h * k)
        if w >= w_min - 1e-6 and h >= h_min - 1e-6 and dp >= d_min - 1e-6:
            break
    return w, h, dp


# show what applies, by the panels this step cuts: the driver cutout (rebate, screw holes) is in the
# front, the terminal cup in the back, big-cutout tabs in either; the rebate stepover only with a rebate
_FRONT = ["all six", "front + back", "front only"]
for _k in ("rebate", "pilots", "holeTabs"):
    PARAMS[_k] = {**PARAMS[_k], "when": {"panels": _FRONT}}
PARAMS["terminal"] = {**PARAMS["terminal"], "when": {"panels": ["all six", "front + back"]}}
PARAMS["stepover"] = {**PARAMS["stepover"], "when": {"panels": _FRONT, "rebate": [">0"]}}
PARAMS["gap"] = {**PARAMS["gap"], "when": {"panels": ["all six", "front + back", "top, bottom, sides"]}}


def generate(p, ctx):
    d = design(p, ctx)
    t, r = p["t"], ctx.tool.radius
    slot_h = 0.0
    w, h, dp = dimensions(p, d)
    if d["slot"]:   # the slot spans the inside width: its height and shelf depend on the box, so settle them
        base = d["gross"]
        for _ in range(4):
            slot_h = max(d["sp"] * 100 / w, 2 * r + 1)
            d["vport"] = (slot_h + t) * w * d["pl"] / 1e6        # slot air + shelf wood
            d["gross"] = base + d["vport"]
            w, h, dp = dimensions(p, d, slot_h)
    W, H, D = w + 2 * t, h + 2 * t, dp + 2 * t
    vol = w * h * dp / 1e6
    # ---- notes: the design, for the user ----
    if d["box"] == "sealed":
        ctx.note(f"Sealed box, {d['vb']:.1f} L net (Qtc {d['qtc']:.2f}): fc {d['fc']:.0f} Hz, -3 dB at {d['f3']:.0f} Hz")
    else:
        ctx.note(f"Ported box, {d['vb']:.1f} L net, tuned to {d['fb']:.1f} Hz, -3 dB at about {d['f3']:.0f} Hz")
        if d["slot"]:
            ctx.note(f"Slot port: {w:.0f} x {slot_h:.1f} mm along the bottom of the front, {d['pl']:.0f} mm deep "
                     f"(a {w:.0f} x {d['pl']:.0f} shelf, {t:g} mm, glued {slot_h:.1f} mm above the bottom); "
                     f"air {d['speed']:.0f} m/s at Xmax")
        else:
            ctx.note(f"Port: {d['ports']} x tube {d['pd']:g} mm inside Ø, cut each {d['pl']:.0f} mm long "
                     f"(hole Ø{d['pd'] + 2 * p['portWall']:g}); air {d['speed']:.0f} m/s at Xmax")
            straight = dp - 1.5 * d["pd"]
            if p["portFit"] == "elbow" and d["pl"] > straight:
                rise = d["pl"] - straight
                ctx.note(f"Tube with a 90° elbow: {straight:.0f} mm straight in from the "
                         f"{p['portOn']}, then {rise:.0f} mm up (measured along the centre line)")
                if rise > h - d["pd"] * 2:
                    ctx.warn(f"even with an elbow the {d['pl']:.0f} mm tube doesn't fit inside - use 'deepen box' or a narrower port")
    ctx.note(f"Driver {p['size']} ({'typical ' + p['type'] if not p['type'].startswith('my') else 'your'} values: "
             f"fs {d['fs']:g} Hz, Qts {d['qts']:g}, Vas {d['vas']:g} L, Xmax {d['xmax'] * 1000:g} mm)")
    ctx.note(f"Box outside {W:.0f} x {H:.0f} x {D:.0f} mm (W x H x D), inside {w:.0f} x {h:.0f} x {dp:.0f} = {vol:.1f} L gross "
             f"(net {d['vbuild']:.1f} + driver {d['vd']:g} + port {d['vport']:.1f}"
             + (f" + bracing {p['bracing']:g}" if p["bracing"] else "") + ")"
             + (f"; stuffing makes the {d['vbuild']:.1f} L act like {d['vb']:.1f} L" if d["stuff"] else ""))
    ctx.note(f"Magnet: needs {d['md']:g} mm behind the front, the box gives {dp:.0f} mm")
    # ---- panels (butt joints: front/back cover all, top/bottom span the width, sides fit inside) ----
    panels = [("front", W, H), ("back", W, H), ("top", W, dp), ("bottom", W, dp), ("left", dp, h), ("right", dp, h)]
    if d["slot"]:
        panels.append(("port shelf", w, d["pl"]))
    panels = {"front only": panels[:1], "front + back": panels[:2], "top, bottom, sides": panels[2:]}.get(p["panels"], panels)
    ctx.note("Panels: " + ", ".join(f"{n} {a:.0f}x{b:.0f}" for n, a, b in panels) + f" from {t:g} mm sheet; "
             "front/back overlap everything, top/bottom span the width, sides fit between")
    placed = travel_order(nest(p, panels, 2 * r))
    climb = c.climb(p, ctx)
    depth = t + p["cutThrough"]
    tp = Toolpath()
    for name, px, py, a, b, rot in placed:
        tp.comment(f"{name} panel {a:.0f} x {b:.0f} at X{px:.1f} Y{py:.1f}" + (", turned 90" if rot else ""))
        # features are drawn in the panel's own coordinates (u across, v up, origin bottom-left)
        # and mapped onto the sheet, turned a quarter turn if the nesting turned the panel
        M = (lambda q, px=px, py=py, b=b: (px + b - q[1], py + q[0])) if rot else (lambda q, px=px, py=py: (px + q[0], py + q[1]))
        mp = lambda pts, M=M: [M(q) for q in pts]
        cut = lambda pts, dep, tabs, floor=0.0, mp=mp: cut_loop(tp, ctx, mp(pts), dep, p["stepdown"], p["feed"], p["plunge"], 4,
                                                                tabs, p["tabW"], p["tabH"], floor)
        cx = a / 2
        if name == "front":
            port_front = d["ports"] and p["portOn"] == "front"
            hole = d["pd"] + 2 * p["portWall"]
            fh = d["frame"] if d["shape"] != "oval" else d["frame"][1]
            cy = b - t - 10 - fh / 2 if port_front or d["slot"] else b / 2
            if d["slot"]:   # the slot mouth: the inside width, from the bottom panel up slot_h
                cut(rrect(t + r, t + r, a - t - r, t + slot_h - r, 0, climb), depth, 0)
            features_driver(tp, ctx, p, d, cx, cy, climb, cut, depth, mp)
            if port_front:   # midway between the inside bottom and the driver frame
                ports_at(tp, ctx, p, d, cx, (t + cy - fh / 2) / 2, a, climb, cut, depth, hole)
        if name == "back":
            back_port = d["ports"] and p["portOn"] == "back"
            if back_port:
                ports_at(tp, ctx, p, d, cx, b * 0.32, a, climb, cut, depth, d["pd"] + 2 * p["portWall"])
            if p["terminal"] > 0:
                cut(circle(cx, b * (0.7 if back_port else 0.3), p["terminal"] / 2 - r, climb), depth, 0)
        # outline last, on tabs (outside the part: clockwise = climb)
        sx, sy = (b, a) if rot else (a, b)
        cut_loop(tp, ctx, rrect(px - r, py - r, px + sx + r, py + sy + r, r, not climb), depth, p["stepdown"], p["feed"],
                 p["plunge"], 4, p["tabs"], p["tabW"], p["tabH"])
    return tp


def travel_order(placed):
    """Cut the panels nearest-first from the sheet origin, so the tool doesn't zig-zag the sheet."""
    out, at, left = [], (0.0, 0.0), list(placed)
    while left:
        nxt = min(left, key=lambda q: (q[1] - at[0]) ** 2 + (q[2] - at[1]) ** 2)
        out.append(nxt)
        left.remove(nxt)
        at = (nxt[1], nxt[2])
    return out


def nest(p, panels, kerf):
    """MaxRects packing (best short-side fit, panels may turn a quarter turn), biggest first.
    Each panel takes its size + the outline kerf + spacing. -> [(name, x, y, w, h, turned)],
    w x h being the panel's own size, (x, y) its bottom-left corner on the sheet."""
    m, gap = p["margin"], p["gap"]
    pad = 2 * kerf + gap
    free = [(m, m, p["sheetW"] - 2 * m + gap, p["sheetH"] - 2 * m + gap)]   # x, y, w, h
    out = []
    for name, a, b in sorted(panels, key=lambda q: -q[1] * q[2]):
        best = None
        for fx, fy, fw, fh in free:
            for sw, sh, rot in ((a + pad, b + pad, False), (b + pad, a + pad, True)):
                if sw <= fw + 1e-9 and sh <= fh + 1e-9:
                    score = (min(fw - sw, fh - sh), max(fw - sw, fh - sh))
                    if best is None or score < best[0]:
                        best = (score, fx, fy, sw, sh, rot)
        if best is None:
            raise ParamError(f"the panels don't all fit on the {p['sheetW']:g} x {p['sheetH']:g} sheet (no room for the {name} "
                             f"panel, {a:.0f} x {b:.0f}) - use a bigger sheet or cut fewer panels per job ('Cut')",
                             fix={"goto": "stock"})
        _, x, y, sw, sh, rot = best
        out.append((name, x + kerf, y + kerf, a, b, rot))
        # split every free rectangle the new panel overlaps, then drop the ones inside others
        nf = []
        for fx, fy, fw, fh in free:
            if x >= fx + fw or x + sw <= fx or y >= fy + fh or y + sh <= fy:
                nf.append((fx, fy, fw, fh))
                continue
            if x > fx:
                nf.append((fx, fy, x - fx, fh))
            if x + sw < fx + fw:
                nf.append((x + sw, fy, fx + fw - x - sw, fh))
            if y > fy:
                nf.append((fx, fy, fw, y - fy))
            if y + sh < fy + fh:
                nf.append((fx, y + sh, fw, fy + fh - y - sh))
        free = [r for r in nf if not any(o != r and o[0] <= r[0] and o[1] <= r[1] and o[0] + o[2] >= r[0] + r[2]
                                         and o[1] + o[3] >= r[1] + r[3] for o in nf)]
    return out


def features_driver(tp, ctx, p, d, cx, cy, climb, cut, depth, mp):
    r, shape = ctx.tool.radius, d["shape"]
    step = 2 * r * p["stepover"] / 100
    if shape == "oval":
        (ca, cb), (fa, fb) = d["cut"], d["frame"]
        if p["rebate"] > 0:
            ring_pocket(tp, ctx, lambda o: mp(ellipse(cx, cy, ca / 2, cb / 2, o, climb)), r, (fa - ca) / 2 - r,
                        p["rebate"], p["stepdown"], step, p["feed"], p["plunge"])
        cut(ellipse(cx, cy, ca / 2, cb / 2, -r, climb), depth, p["holeTabs"], p["rebate"])
        ins = d["pcd"]
        screws = [(cx + (fa / 2 - ins) * math.cos(math.radians(a)), cy + (fb / 2 - ins) * math.sin(math.radians(a))) for a in (45, 135, 225, 315)]
    else:
        ca, fa = d["cut"], d["frame"]
        if p["rebate"] > 0:
            if shape == "square":
                path = lambda o: mp(rrect(cx - ca / 2 - o, cy - ca / 2 - o, cx + ca / 2 + o, cy + ca / 2 + o, max(0.0, o), climb))
                ring_pocket(tp, ctx, path, r, (fa - ca) / 2 - r, p["rebate"], p["stepdown"], step, p["feed"], p["plunge"])
            else:
                ring_pocket(tp, ctx, lambda o: mp(circle(cx, cy, ca / 2 + o, climb)), r, (fa - ca) / 2 - r,
                            p["rebate"], p["stepdown"], step, p["feed"], p["plunge"])
        cut(circle(cx, cy, ca / 2 - r, climb), depth, p["holeTabs"], p["rebate"])
        if shape == "square":
            q = d["pcd"] / 2 / math.sqrt(2)
            screws = [(cx + sx * q, cy + sy * q) for sx, sy in ((1, 1), (-1, 1), (-1, -1), (1, -1))]
        else:
            screws = [(cx + d["pcd"] / 2 * math.cos(math.radians(45 + 360 * k / d["n"])),
                       cy + d["pcd"] / 2 * math.sin(math.radians(45 + 360 * k / d["n"]))) for k in range(d["n"])]
    if p["pilots"] == "mark":
        peck(tp, ctx, mp(screws), 1.0, 0, p["plunge"])
    elif p["pilots"] == "drill":
        peck(tp, ctx, mp(screws), min(12, p["t"] * 0.7), 4, p["plunge"])   # blind: the screws bite the rest


def ports_at(tp, ctx, p, d, cx, cy, panel_w, climb, cut, depth, hole):
    n, r = d["ports"], ctx.tool.radius
    pitch = hole + 15
    if n * pitch > panel_w - 2 * p["t"]:
        ctx.warn(f"{n} ports of Ø{hole:g} don't fit side by side on the panel - use fewer, larger ports")
    for i in range(n):
        x = cx + (i - (n - 1) / 2) * pitch
        cut(circle(x, cy, hole / 2 - r, climb), depth, p["holeTabs"] if hole > 60 else 0)
