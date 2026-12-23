"""Electric guitar: a solid body for a bolt-on neck, the neck (two-piece: maple neck + glued
fretboard) and the fretboard, each cut on its own blank. One op with a Work choice, so a job is a
list of steps that differ only in Work (duplicate a step, change Work) and every size stays the same.

Fitting dimensions are the common bolt-on standard (Fender's vintage/original, used by Warmoth and
most parts makers): pocket 2-3/16" x 3" x 5/8" (56 x 76 x 16 mm), 25-1/2" scale, nut to heel end
18.35", 1-3/4" body, 4-bolt plate holes 1-1/2" x 2". Neck sizes: 42 mm nut, 0.850"/0.890" at the
1st/12th fret, 0.540" headstock, 4-11/16" tuner spread. Truss rod: StewMac Hot Rod low-profile
(1/4" x 3/8" channel). Pickup routes 3/4" deep. Control cavity: 70 x 140 mm with an 8 mm cover lip, sized
to this body. The headstock outline is an original shape, not a copy of any maker's. The body
outline is picked from a list of built-in shapes (_guitarshapes.py: an original offset double-cut and
generic single-cut, double-cut, offset, slab, angular and V outlines laid out from published overall
sizes) or comes from your own SVG or DXF drawing.

The body can be shaped in 3D (_guitarbody.py): a carved arch round the top's edge, round-overs on
both edges, an arm bevel on the top and a belly cut on the back, roughed with a flat bit and
finished with a ball nose, and a relief carved into the face from a picture or an STL."""
import math
from ..core.ir import Toolpath
from ..core.schema import validate, ParamError
from ..core.paths import engrave_segments
from . import _common as c
from ._contour import cut_loop
from . import pocket_circle
from . import _guitar as G
from . import _guitarbody as GB
from . import _guitarshapes as GS

META = {"id": "guitar.electric", "name": "Electric guitar (body, neck, fretboard)", "category": "Projects",
        "blurb": "Body, neck and fretboard for a bolt-on guitar",
        "description": "A solid electric guitar body for a bolt-on neck, the neck and its fretboard, each on its "
                       "own blank. Work picks what this step cuts: body top (neck pocket, neck screw holes, "
                       "humbucker routes), body back (control cavity, pot and switch holes, cover recess), the "
                       "back and top carves (round-overs, belly cut, arm bevel, carved arch; rough with a flat "
                       "bit, finish with a ball nose), a relief carved into the face from a picture or STL, body "
                       "outline (one of the built-in shapes: single-cut, double-cut, offset, slab, angular, V; or your own "
                       "SVG / DXF); neck front (truss rod channel, tuner holes), neck back carve (rough with a "
                       "flat bit, finish with a ball nose), neck outline; fretboard radius, fret slots, dots, "
                       "outline. Make one step, duplicate it and change Work so every size stays the same. "
                       "Sizes follow the standard bolt-on fit (25-1/2\" scale, 56 x 76 x 16 mm pocket); the "
                       "body shapes are generic and the headstock is original. Flip a blank over its long centreline for the "
                       "back: the pin holes (cut with the top) line it up."}

THICKNESS = "stockT"

WORKS = ["body top", "body back", "body back carve rough", "body back carve finish",
         "body top carve rough", "body top carve finish", "body relief", "body outline",
         "neck front", "neck back rough", "neck back finish", "neck outline",
         "board radius", "board slots", "board dots", "board outline"]
BODY = [w for w in WORKS if w.startswith("body")]
NECK = [w for w in WORKS if w.startswith("neck")]
BOARD = [w for w in WORKS if w.startswith("board")]
BODY_CARVE = ["body back carve rough", "body back carve finish", "body top carve rough", "body top carve finish",
              "body relief"]
CARVE = ["neck back rough", "neck back finish", "board radius"] + BODY_CARVE
IN = 25.4
INF = float("inf")

PARAMS = {
    "work": {"type": "choice", "label": "Work", "default": "body top", "options": WORKS,
             "help": "what this step cuts; duplicate the step and change this for the next one"},
    "x": {"type": "length", "label": "Blank corner X", "default": 0, "help": "front-left corner of this part's blank"},
    "y": {"type": "length", "label": "Blank corner Y", "default": 0},
    "stockT": {"type": "length", "label": "Blank thickness", "default": 0, "min": 0, "stock": True,
               "help": "0 = the part's own (body / neck / fretboard thickness below)"},
    "margin": {"type": "length", "label": "Blank margin", "default": 20, "min": 10, "help": "round the part, each side"},
    # ---- the fit shared by body, neck and board ----
    "scale": {"type": "length", "label": "Scale length", "default": 647.7, "min": 500, "max": 800,
              "help": "nut to saddle; 25-1/2\" = 647.7, 24-3/4\" = 628.65"},
    "frets": {"type": "int", "label": "Frets", "default": 22, "min": 18, "max": 24},
    "nutW": {"type": "length", "label": "Width at nut", "default": 42.0, "min": 36, "help": "1.650\" = 42 mm"},
    "heelW": {"type": "length", "label": "Heel width", "default": 55.56, "min": 45, "help": "2-3/16\" = 55.56"},
    "heelEnd": {"type": "length", "label": "Nut to heel end", "default": 466.1, "min": 300,
                "help": "18.35\" on a 25-1/2\" neck; sets where the pocket and the bridge go"},
    "heelLen": {"type": "length", "label": "Heel length", "default": 76.2, "min": 50, "help": "pocket length, 3\""},
    "heelR": {"type": "length", "label": "Heel corner radius", "default": 12.7, "min": 0,
              "help": "rounded heel end (0 = square heel)"},
    "pocketD": {"type": "length", "label": "Pocket depth", "default": 15.88, "min": 8, "help": "5/8\""},
    "pocketFit": {"type": "length", "label": "Pocket fit", "default": 0.1, "min": 0, "max": 1, "help": "gap each side of the heel"},
    "bodyT": {"type": "length", "label": "Body thickness", "default": 44.45, "min": 30, "help": "1-3/4\""},
    "neckT": {"type": "length", "label": "Neck blank thickness", "default": 19.05, "min": 14,
              "help": "3/4\"; the neck without its fretboard (also the heel)"},
    "boardT": {"type": "length", "label": "Fretboard thickness", "default": 6.35, "min": 3, "help": "1/4\""},
    # ---- body ----
    "bodyShape": {"type": "choice", "label": "Body shape", "default": GS.LABELS[0], "options": GS.LABELS + [GS.OWN],
                  "help": "a built-in outline or your own drawing; the neck pocket, pickups and bridge stay "
                          "where the fit puts them, placed from the neck joint"},
    "bodyFile": {"type": "file", "label": "Body outline (SVG / DXF)", "default": "", "accept": ".svg,.dxf",
                 "help": "your own body shape (its largest closed outline)"},
    "bodyNeck": {"type": "choice", "label": "Neck points (drawing)", "default": "up", "options": ["up", "down", "left", "right"],
                 "help": "which way the neck end of the body points in your drawing"},
    "bodyLen": {"type": "length", "label": "Body length", "default": 0, "min": 0,
                "help": "0 = the drawing's own size; else scaled to this length along the neck line"},
    "bodyJoint": {"type": "length", "label": "Neck joint inset", "default": 0,
                  "help": "how far inside the drawing's neck end (on the centreline) the neck leaves the body"},
    "bodyV": {"type": "length", "label": "Centreline shift", "default": 0,
              "help": "the centreline is the drawing's middle; + moves the outline toward the bass side"},
    "bodyMirror": {"type": "bool", "label": "Mirror drawing", "default": False, "help": "flip bass and treble"},
    "pickups": {"type": "choice", "label": "Pickups", "default": "HH", "options": ["HH", "H (bridge)", "none"],
                "help": "humbuckers on mounting rings"},
    "bridgePU": {"type": "length", "label": "Bridge pickup from saddles", "default": 41, "min": 20,
                 "help": "saddle line to the pickup's centre"},
    "neckPU": {"type": "length", "label": "Neck pickup from saddles", "default": 150, "min": 60},
    "routeL": {"type": "length", "label": "Pickup route length", "default": 71, "min": 40, "help": "across the strings"},
    "routeW": {"type": "length", "label": "Pickup route width", "default": 40, "min": 15},
    "earL": {"type": "length", "label": "Route with ears", "default": 87, "min": 0, "help": "for the pickup's mounting legs; 0 = none"},
    "earW": {"type": "length", "label": "Ear width", "default": 14, "min": 5},
    "routeD": {"type": "length", "label": "Pickup route depth", "default": 19.05, "min": 5, "help": "3/4\""},
    "screwD": {"type": "length", "label": "Neck screw hole Ø", "default": 4.75, "min": 3,
               "help": "3/16\" through the body; 1-1/2\" x 2\" plate pattern"},
    "marks": {"type": "bool", "label": "Bridge marks", "default": False,
              "help": "shallow ticks at the saddle line and the centreline, outside the bridge"},
    "spots": {"type": "choice", "label": "Cavity and contours", "default": "placed for the shape",
              "options": ["placed for the shape", "set by hand"],
              "help": "placed: the control cavity goes in the shape's usual spot, moved and turned as little as "
                      "needed to fit with wood round it, clear of the pickups and bridge; the arm bevel and belly "
                      "cut go where the shape has them (none on shapes without them). By hand: the fields below"},
    "cavL": {"type": "length", "label": "Control cavity length", "default": 140, "min": 60},
    "cavW": {"type": "length", "label": "Control cavity width", "default": 70, "min": 30},
    "cavU": {"type": "length", "label": "Cavity from saddle line", "default": 40,
             "help": "control cavity centre, + toward the tail"},
    "cavV": {"type": "length", "label": "Cavity off centre", "default": -95, "help": "+ = bass side, - = treble"},
    "coverL": {"type": "length", "label": "Cover length", "default": 156, "min": 0, "help": "8 mm lip round the cavity; 0 = no cover recess"},
    "coverW": {"type": "length", "label": "Cover width", "default": 86, "min": 0},
    "coverD": {"type": "length", "label": "Cover recess depth", "default": 2.5, "min": 0.5, "help": "the cover plate's thickness"},
    "topLeft": {"type": "length", "label": "Wood over the controls", "default": 6.35, "min": 3,
                "help": "what the pots go through; long-shaft (3/4\" bushing) pots"},
    "pots": {"type": "int", "label": "Pots", "default": 3, "min": 0, "max": 5},
    "potD": {"type": "length", "label": "Pot hole Ø", "default": 9.53, "min": 6, "help": "3/8\" bushing"},
    "switch": {"type": "bool", "label": "3-way toggle", "default": True},
    "switchD": {"type": "length", "label": "Toggle hole Ø", "default": 12.7, "min": 6, "help": "1/2\""},
    # ---- body carving (3D) ----
    "archH": {"type": "length", "label": "Top arch height", "default": 0, "min": 0,
              "help": "a carved top: the edge this much lower than the middle; 0 = flat top"},
    "archW": {"type": "length", "label": "Arch width", "default": 60, "min": 10,
              "help": "from the edge inward; the middle stays flat (pickups, bridge), so does the neck pocket"},
    "roundT": {"type": "length", "label": "Top edge round-over", "default": 9.5, "min": 0, "help": "radius; 3/8\"; 0 = square edge"},
    "roundB": {"type": "length", "label": "Back edge round-over", "default": 9.5, "min": 0, "help": "radius; 0 = square edge"},
    "contourSide": {"type": "choice", "label": "Contours on", "default": "bass (right-handed)",
                    "options": ["bass (right-handed)", "treble (left-handed)"],
                    "help": "the side the arm bevel and belly cut go on"},
    "bevelD": {"type": "length", "label": "Arm bevel depth", "default": 12, "min": 0, "help": "at the edge; 0 = none"},
    "bevelW": {"type": "length", "label": "Arm bevel width", "default": 65, "min": 10, "help": "from the edge inward"},
    "bevelPos": {"type": "length", "label": "Arm bevel from saddle line", "default": 40,
                 "help": "its middle along the body, + toward the tail"},
    "bevelLen": {"type": "length", "label": "Arm bevel length", "default": 180, "min": 40},
    "bellyD": {"type": "length", "label": "Belly cut depth", "default": 15, "min": 0, "help": "at the edge; 0 = none"},
    "bellyW": {"type": "length", "label": "Belly cut width", "default": 70, "min": 10, "help": "from the edge inward"},
    "bellyPos": {"type": "length", "label": "Belly cut from saddle line", "default": -120,
                 "help": "its middle along the body, - toward the neck"},
    "bellyLen": {"type": "length", "label": "Belly cut length", "default": 180, "min": 40},
    "relief": {"type": "image", "label": "Face relief (picture or STL)", "default": "", "accept": "image/*,.stl",
               "help": "carved into the top: light = the top's surface, dark = deep; an STL is read from above"},
    "reliefU": {"type": "length", "label": "Relief from saddle line", "default": 135, "help": "its centre, + toward the tail"},
    "reliefV": {"type": "length", "label": "Relief off centre", "default": 0, "help": "+ = bass side"},
    "reliefW": {"type": "length", "label": "Relief width", "default": 100, "min": 0,
                "help": "across the picture; its height follows; 0 = an STL's own size"},
    "reliefD": {"type": "length", "label": "Relief depth", "default": 4, "min": 0, "help": "black's depth; 0 = an STL's own height"},
    "reliefAng": {"type": "angle", "label": "Relief turn", "default": 0,
                  "help": "0 = upright with the neck up, seen from the front"},
    "reliefInv": {"type": "bool", "label": "Invert relief", "default": False, "help": "on: dark = high"},
    "reliefBlur": {"type": "int", "label": "Relief smoothing", "default": 1, "min": 0, "max": 8,
                   "help": "passes of a 3 x 3 blur on the picture"},
    "reliefEdge": {"type": "length", "label": "Relief clear of edge", "default": 12, "min": 0,
                   "help": "the relief is clipped this far inside the outline"},
    "topCarved": {"type": "bool", "label": "Top already carved", "default": False,
                  "help": "the outline starts in the top carve's trench"},
    "backCarved": {"type": "bool", "label": "Back already carved", "default": False,
                   "help": "the tabs are made taller by the back carve's edge so they stay in the wood"},
    # ---- neck ----
    "t1": {"type": "length", "label": "Neck depth at 1st fret", "default": 21.59, "min": 15,
           "help": "with the fretboard, without frets; 0.850\""},
    "t12": {"type": "length", "label": "Neck depth at 12th fret", "default": 22.61, "min": 15, "help": "0.890\""},
    "shape": {"type": "choice", "label": "Neck shape", "default": "C", "options": ["C", "D (full)", "V (soft)"]},
    "shoulder": {"type": "length", "label": "Neck side height", "default": 2.5, "min": 1, "max": 6,
                 "help": "straight side under the fretboard before the curve"},
    "hsT": {"type": "length", "label": "Headstock thickness", "default": 13.71, "min": 10, "help": "0.540\""},
    "hsBlend": {"type": "length", "label": "Nut transition", "default": 30, "min": 10, "help": "headstock to neck"},
    "heelBlend": {"type": "length", "label": "Heel transition", "default": 30, "min": 10},
    "tunerD": {"type": "length", "label": "Tuner hole Ø", "default": 10.0, "min": 6,
               "help": "10 mm modern sealed; 8.73 (11/32\") vintage bushings"},
    "spread": {"type": "length", "label": "Tuner spread", "default": 119.06, "min": 90, "help": "6 in line, 1st to 6th post, 4-11/16\""},
    "firstPost": {"type": "length", "label": "Nut to 1st post", "default": 50.8, "min": 35},
    "rodLen": {"type": "length", "label": "Truss rod length", "default": 457.2, "min": 250, "help": "18\" overall, with its nut"},
    "rodW": {"type": "length", "label": "Truss rod channel", "default": 6.35, "min": 4, "help": "1/4\" wide"},
    "rodD": {"type": "length", "label": "Channel depth", "default": 9.52, "min": 5, "help": "3/8\""},
    "rodBehind": {"type": "length", "label": "Adjuster behind nut", "default": 12, "min": 0,
                  "help": "headstock-end adjustment: the channel starts this far past the nut"},
    "access": {"type": "length", "label": "Adjuster access", "default": 20, "min": 0,
               "help": "7/16\" slot past the channel for the Allen key (under a truss rod cover); 0 = none"},
    "accessD": {"type": "length", "label": "Access depth", "default": 7.5, "min": 2},
    "carved": {"type": "bool", "label": "Back already carved", "default": True,
               "help": "the outline starts in the carve's trench instead of at the top"},
    # ---- fretboard ----
    "radius": {"type": "length", "label": "Fretboard radius", "default": 241.3, "min": 0, "help": "9-1/2\"; 0 = flat"},
    "slotD": {"type": "length", "label": "Fret slot depth", "default": 2.3, "min": 0.5},
    "dotD": {"type": "length", "label": "Dot Ø", "default": 6.35, "min": 2},
    "dotDepth": {"type": "length", "label": "Dot depth", "default": 3.0, "min": 0.5},
    # ---- cutting ----
    "pinD": {"type": "length", "label": "Flip pin Ø", "default": 6.35, "min": 3,
             "help": "dowel pins on the centreline outside the part, through the blank into the spoilboard"},
    "pinSpoil": {"type": "length", "label": "Pins into spoilboard", "default": 6, "min": 0},
    "tabsOn": {"type": "bool", "label": "Holding tabs", "default": True},
    "tabs": {"type": "int", "label": "Tabs", "default": 8, "min": 2, "max": 20},
    "tabW": {"type": "length", "label": "Tab width", "default": 8, "min": 1},
    "tabH": {"type": "length", "label": "Tab height", "default": 1.5, "min": 0.3},
    "cutThrough": {"type": "length", "label": "Cut-through", "default": 0.3, "min": 0, "max": 2},
    "stepdown": {"type": "length", "label": "Depth per pass", "default": 3, "min": 0.05},
    "stepover": {"type": "percent", "label": "Stepover", "default": 40, "min": 5, "max": 70,
                 "help": "% of tool diameter (roughing and pockets)"},
    "fStep": {"type": "percent", "label": "Finish stepover", "default": 10, "min": 2, "max": 50},
    "allow": {"type": "length", "label": "Rough allowance", "default": 0.5, "min": 0},
    "band": {"type": "length", "label": "Trench round the part", "default": 10, "min": 4,
             "help": "carved to the edge's height round the part so the outline cuts only what is left "
                     "(the body carves widen it to the bit + 2)"},
    "slotStep": {"type": "length", "label": "Slot depth per pass", "default": 0.5, "min": 0.05},
    **c.DIRECTION,
    "feed": {"type": "feed", "label": "Feed", "default": 1500, "min": 1},
    "plunge": {"type": "feed", "label": "Plunge feed", "default": 400, "min": 1},
}

WHEN = {
    "body": ["bodyShape", "bodyFile", "bodyNeck", "bodyLen", "bodyJoint", "bodyV", "bodyMirror", "bodyT", "pickups", "bridgePU", "neckPU", "routeL", "routeW", "earL", "earW", "routeD", "screwD", "marks",
             "cavL", "cavW", "coverL", "coverW", "coverD", "topLeft", "pots", "potD", "switch", "switchD", "pocketD", "pocketFit"],
    "neck": ["t1", "t12", "shape", "shoulder", "hsT", "hsBlend", "heelBlend", "tunerD", "spread", "firstPost",
             "rodLen", "rodW", "rodD", "rodBehind", "access", "accessD"],
    "board": ["radius", "slotD", "dotD", "dotDepth", "slotStep"],
}
for _k in WHEN["body"]:
    PARAMS[_k]["when"] = {"work": BODY}
for _k in WHEN["neck"]:
    PARAMS[_k]["when"] = {"work": NECK}
for _k in WHEN["board"]:
    PARAMS[_k]["when"] = {"work": BOARD}
for _k in ("bodyFile", "bodyNeck", "bodyLen", "bodyJoint", "bodyV", "bodyMirror"):
    PARAMS[_k]["when"] = {"work": BODY, "bodyShape": [GS.OWN]}
PARAMS["spots"]["when"] = {"work": ["body back"] + BODY_CARVE + ["body outline"]}
for _k in ("cavU", "cavV"):
    PARAMS[_k]["when"] = {"work": ["body back"], "spots": ["set by hand"]}
TOP_C = ["body top carve rough", "body top carve finish", "body relief"]
BACK_C = ["body back carve rough", "body back carve finish"]
for _k in ("archH", "archW", "roundT", "bevelD", "bevelW", "bevelPos", "bevelLen"):
    PARAMS[_k]["when"] = {"work": TOP_C + ["body outline"]}
for _k in ("roundB", "bellyD", "bellyW", "bellyPos", "bellyLen"):
    PARAMS[_k]["when"] = {"work": BACK_C + ["body outline"]}
for _k in ("bevelPos", "bellyPos"):
    PARAMS[_k]["when"]["spots"] = ["set by hand"]
PARAMS["contourSide"]["when"] = {"work": TOP_C + BACK_C + ["body outline"]}
for _k in ("relief", "reliefU", "reliefV", "reliefW", "reliefD", "reliefAng", "reliefInv", "reliefBlur", "reliefEdge"):
    PARAMS[_k]["when"] = {"work": TOP_C}
PARAMS["topCarved"]["when"] = {"work": ["body outline"]}
PARAMS["backCarved"]["when"] = {"work": ["body outline"]}
PARAMS["carved"]["when"] = {"work": ["neck outline"]}
PARAMS["neckT"]["when"] = {"work": BODY + NECK}
PARAMS["boardT"]["when"] = {"work": BODY + NECK + BOARD}
PARAMS["radius"]["when"] = {"work": BOARD}
for _k in ("fStep", "allow"):
    PARAMS[_k]["when"] = {"work": CARVE}
PARAMS["band"]["when"] = {"work": ["neck back rough", "neck back finish", "neck outline"] + TOP_C + BACK_C}
for _k in ("pinD", "pinSpoil"):
    PARAMS[_k]["when"] = {"work": ["body top", "neck front"]}
for _k in ("tabsOn", "tabs", "tabW", "tabH", "cutThrough"):
    PARAMS[_k]["when"] = {"work": ["body outline", "neck outline", "board outline"]}
for _k in ("tabs", "tabW", "tabH"):
    PARAMS[_k]["when"] = {"work": ["body outline", "neck outline", "board outline"], "tabsOn": [True]}


# ================================================================ shared geometry
class Spec:
    """Everything worked out from the fit: fret positions, widths, where the heel and pocket sit."""

    def __init__(self, p):
        self.p = p
        S, n = p["scale"], p["frets"]
        self.S = S
        self.frets = [G.fret(S, k) for k in range(n + 1)]
        self.heelEnd = p["heelEnd"]
        self.heelStart = p["heelEnd"] - p["heelLen"]          # where the neck leaves the body
        self.boardEnd = max(self.heelEnd, self.frets[-1] + 4.5)
        if self.frets[-1] + 2 > self.heelEnd + 15:
            raise ParamError(f"{n} frets end {self.frets[-1]:.0f} from the nut, too far past the heel end "
                             f"({self.heelEnd:g}): fewer frets or a longer nut-to-heel")
        if self.heelEnd > S - 60:
            raise ParamError("the heel end is too close to the bridge for this scale: check Nut to heel end")

    def half(self, u):
        """Half the neck / fretboard width at u."""
        p, hs = self.p, self.heelStart
        t = min(max(u, 0.0), hs) / hs
        return (p["nutW"] + (p["heelW"] - p["nutW"]) * t) / 2


def body_outline(sp, key="original"):
    """A built-in body outline in (u, v), laid out from its neck joint (the pocket's open end) so
    any scale keeps the neck joint where the heel leaves the body. The shapes' points are
    (distance toward the neck from the design's saddle line, v); see _guitarshapes.py."""
    pts = [(sp.heelStart + (GS.J - a), b) for a, b in GS.SHAPES[key]["pts"]]
    return G.oriented(G.catmull(pts, closed=True), True)


def shape_key(p):
    """The built-in shape's key, or None for your own drawing."""
    if p["bodyShape"] == GS.OWN:
        if not p["bodyFile"]:
            raise ParamError("Body shape is your own drawing: load its SVG or DXF, or pick a built-in shape", fix={"load": "bodyFile"})
        return None
    return GS.BY_LABEL[p["bodyShape"]]


def route_boxes(p, sp):
    """Plan boxes (u0, u1, v0, v1) the control cavity keeps clear of: the pickup routes, the bridge's
    footprint (a hardtail's screws and string holes, about 85 x 86 round the saddle line) and the
    neck pocket (last)."""
    S = sp.S
    boxes = []
    pus = {"HH": [p["bridgePU"], p["neckPU"]], "H (bridge)": [p["bridgePU"]]}.get(p["pickups"], [])
    for dist in pus:
        u = S - dist
        half_v = max(p["routeL"], p["earL"]) / 2
        boxes.append((u - p["routeW"] / 2, u + p["routeW"] / 2, -half_v, half_v))
    boxes.append((S - 15, S + 70, -43, 43))
    pw = p["heelW"] / 2 + p["pocketFit"]
    boxes.append((sp.heelStart - p["heelR"] - 8, sp.heelEnd + p["pocketFit"], -pw, pw))
    return boxes


def cavity_size(p):
    """The control cavity's plan size: the bigger of the cavity and its cover recess."""
    cover = p["coverL"] > 0 and p["coverW"] > 0
    return max(p["cavL"], p["coverL"] if cover else 0), max(p["cavW"], p["coverW"] if cover else 0)


def placed(p, ctx, sp, out, key, work):
    """The params with the control cavity, arm bevel and belly cut where the shape puts them
    (Cavity and contours = placed for the shape), or as set by hand. Adds _cavAng (degrees)."""
    q = dict(p, _cavAng=0.0)
    if p["spots"] == "set by hand":
        return q
    sh = GS.SHAPES[key or "original"]
    for part, pos, depth in (("bevel", "bevelPos", "bevelD"), ("belly", "bellyPos", "bellyD")):
        if sh.get(part) is None:
            q[depth] = 0.0
        else:
            q[pos] = sh[part]
    if work in ("body back",) + tuple(BODY_CARVE):
        pu, pv, pa = sh["cav"]
        clear = max(6.0, p["roundB"] + 1.0)   # clear of the back round-over, so the cover seats flat
        pref = (sp.heelStart + GS.J + pu, pv, pa)
        spot = None
        # the sizes are set for the bigger shapes: on a smaller body the cavity shrinks (the cover keeps
        # its lip round it) until it fits, never below 70 % or a cavity under 90 x 50
        for k in (1.0, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7):
            r = dict(q, cavL=p["cavL"] * k, cavW=p["cavW"] * k,
                     coverL=p["coverL"] and p["coverL"] - p["cavL"] * (1 - k),
                     coverW=p["coverW"] and p["coverW"] - p["cavW"] * (1 - k))
            if k < 1 and (r["cavL"] < 90 or r["cavW"] < 50):
                break
            cl, cw = cavity_size(r)
            spot = fit_cavity(p, sp, out, cl, cw, pref, clear=clear)
            if spot:
                if k < 1 and work == "body back":
                    # a size you typed gets a warning; the default sizes only a note
                    said = ctx.note if all(p[f] == PARAMS[f]["default"] for f in ("cavL", "cavW", "coverL", "coverW")) else ctx.warn
                    said(f"the control cavity is made {r['cavL']:.0f} x {r['cavW']:.0f} mm (cover "
                         f"{r['coverL']:.0f} x {r['coverW']:.0f}) to fit this body; set it by hand to choose")
                if k < 1:
                    q.update(cavL=r["cavL"], cavW=r["cavW"], coverL=r["coverL"], coverW=r["coverW"])
                break
        if spot is None:
            raise ParamError("the control cavity doesn't fit the body with wood round it, clear of the pickup "
                             "routes and the bridge: make it or its cover smaller, or set it by hand (Cavity and "
                             "contours)")
        q["cavU"], q["cavV"], q["_cavAng"] = spot[0] - sp.S, spot[1], spot[2]
    return q


def fit_cavity(p, sp, out, L, W, pref, clear=6.0, gap=3.0):
    """Where the control cavity (L along u, W across, the bigger of cavity and cover) goes: the
    nearest spot to pref (cu, cv, ang) with `clear` mm of wood to the edge and `gap` mm in plan to
    the routes cut from the top. Tries small moves first, then small turns. None when nothing fits."""
    ef = GB.edge_field(out)
    base = G.rect_pts(0.0, 0.0, L, W, 20)[::4]
    boxes = [(u0 - gap, u1 + gap, v0 - gap, v1 + gap) for u0, u1, v0, v1 in route_boxes(p, sp)]
    cu0, cv0, a0 = pref
    cands = []
    for dang in (0, 10, -10, 20, -20, 30, -30, 45, -45, 60, -60, 90):
        for i in range(-24, 25):
            for j in range(-24, 25):
                du, dv = 5.0 * i, 5.0 * j
                cands.append((math.hypot(du, dv) + 1.5 * abs(dang), du, dv, dang))
    cands.sort()
    for _, du, dv, dang in cands:
        ang = a0 + dang
        c, s_ = math.cos(math.radians(ang)), math.sin(math.radians(ang))
        cu, cv = cu0 + du, cv0 + dv
        pts = [(cu + x * c - y * s_, cv + x * s_ + y * c) for x, y in base]
        if any(ef.coarse(u, v) < clear - 1.5 for u, v in pts):
            continue
        if any(u0 <= u <= u1 and v0 <= v <= v1 for u, v in pts for u0, u1, v0, v1 in boxes):
            continue
        poly = pts
        if any(G.inside(poly, u, v) for u0, u1, v0, v1 in boxes
               for u, v in ((u0, v0), (u0, v1), (u1, v0), (u1, v1), ((u0 + u1) / 2, (v0 + v1) / 2))):
            continue
        if all(G.inside(out, u, v) for u, v in pts) and min(G.edge_dist(out, q) for q in pts) >= clear:
            return cu, cv, ang
    return None


HEAD = [(-14, 22.4), (-40, 25.5), (-100, 26.2), (-160, 25.6), (-188, 22.5), (-202, 13), (-205, 0),
        (-199, -14), (-182, -25), (-145, -33), (-100, -35), (-60, -31.5), (-28, -24.5), (-12, -22.2)]
POST_V = 12.5   # tuner post line, bass side of the centreline


def neck_outline(sp, end=None, head=True):
    """Neck (head=True) or fretboard outline in (u, v), anticlockwise. end: u of the far end."""
    p = sp.p
    end = sp.heelEnd if end is None else end
    R = min(p["heelR"], sp.half(end) - 0.5) if head else 0.0
    pts = []
    u0 = 20.0 if head else 0.0
    us = [u0] + [u for u in (sp.heelStart,) if u0 < u < end - R] + [end - R]
    for u in us:                                    # treble edge toward the heel
        pts.append((u, -sp.half(u)))
    w = sp.half(end)
    for cv, a0 in ((-(w - R), -90), (w - R, 0)):    # heel end, rounded corners
        if R > 1e-9:
            k = max(2, math.ceil(math.pi / 2 * R / G.SEG))
            pts += [(end - R + R * math.cos(math.radians(a0 + 90 * s / k)), cv + R * math.sin(math.radians(a0 + 90 * s / k)))
                    for s in range(k + 1)]
        else:
            pts.append((end, -w if a0 < 0 else w))
    for u in reversed(us):                          # bass edge back toward the nut
        pts.append((u, sp.half(u)))
    if head:
        ctrl = [(40, sp.half(40)), (20, sp.half(20)), (0, sp.half(0))] + HEAD + \
               [(0, -sp.half(0)), (20, -sp.half(20)), (40, -sp.half(40))]
        hs = G.catmull(ctrl, closed=False)
        i0 = next(i for i, q in enumerate(hs) if q[0] <= 20 + 1e-6)
        i1 = max(i for i, q in enumerate(hs) if q[0] <= 20 + 1e-6)
        pts += hs[i0 + 1:i1]
    return G.oriented(G.dedupe(pts), True)


def tuner_posts(sp):
    p = sp.p
    return [(-(p["firstPost"] + k * p["spread"] / 5), POST_V) for k in range(6)]


def blank_frame(p, outline, extra_u=(), mirror=False):
    """Frame for a blank round the outline (plus any extra u positions), the centreline in the
    blank's middle. Returns frame, blank length, width, u range."""
    m = p["margin"]
    us = [q[0] for q in outline] + list(extra_u)
    vmax = max(abs(q[1]) for q in outline)
    u_lo, u_hi = min(us) - m, max(us) + m
    L, W = u_hi - u_lo, 2 * (vmax + m)
    sy = -1 if mirror else 1
    return G.Frame(p["x"], u_lo, 1.0, p["y"] + W / 2, sy), L, W


def pins(tp, ctx, p, frame, us, T, so, climb):
    d = p["pinD"]
    ctx.spoil = max(ctx.spoil, p["pinSpoil"])
    for u in us:
        x, y = frame.xy(u, 0.0)
        q = dict(cx=x, cy=y, diameter=d, depth=T + p["pinSpoil"], stepdown=p["stepdown"], stepover=so,
                 feed=p["feed"], plunge=p["plunge"], direction=p["direction"])
        tp.extend(pocket_circle.generate(validate(pocket_circle.PARAMS, q), ctx))


def hole(tp, ctx, p, x, y, d, depth, so):
    q = dict(cx=x, cy=y, diameter=d, depth=depth, stepdown=p["stepdown"], stepover=so,
             feed=p["feed"], plunge=p["plunge"], direction=p["direction"])
    tp.extend(pocket_circle.generate(validate(pocket_circle.PARAMS, q), ctx))


def check_bit(ctx, d, what):
    if d < ctx.tool.diameter + 0.05:
        raise ParamError(f"{what} Ø{d:g} is smaller than the {ctx.tool.diameter:g} bit: use a smaller bit", fix={"bit_under": d - 0.05})


# ================================================================ body
def body(p, ctx, tp, sp, work, T):
    r = ctx.tool.radius
    climb = c.climb(p, ctx)
    so = p["stepover"]
    step = ctx.tool.diameter * so / 100
    key = shape_key(p)
    out = body_outline(sp, key) if key else GB.custom_outline(p, ctx, sp)
    p = placed(p, ctx, sp, out, key, work)
    S = sp.S
    pin_u = [max(q[0] for q in out) + p["pinD"] / 2 + 10, sp.heelStart - 25]   # tail, between the horns
    mirror = work in ["body back"] + BACK_C
    # top view: the neck toward +X means u runs toward -X; bass (+v) toward -Y
    m = p["margin"]
    u_hi = max(max(q[0] for q in out) + m, pin_u[0] + p["pinD"] / 2 + 3)
    vmax = max(abs(q[1]) for q in out)
    W = 2 * (vmax + m)
    L = u_hi - (min(q[0] for q in out) - m)
    frame = G.Frame(p["x"], u_hi, -1.0, p["y"] + W / 2, 1.0 if mirror else -1.0)
    in_pin = [G.inside(out, u, 0.0) or G.edge_dist(out, (u, 0.0)) < p["pinD"] / 2 + 2 for u in pin_u]
    if any(in_pin):
        raise ParamError("a flip pin lands on the body: make Blank margin bigger")
    ctx.note(f"body blank {L:.0f} x {W:.0f} x {T:g} mm; the centreline runs along X through the blank's middle")
    if key and key != "original":
        ctx.note(f"body shape {GS.SHAPES[key]['label']}: {GS.SHAPES[key]['about']}")
    sd, f, pl = p["stepdown"], p["feed"], p["plunge"]

    if work == "body top":
        # neck pocket: open past the body edge, rounded at the heel end
        pw = p["heelW"] + 2 * p["pocketFit"]
        over = p["heelR"] + 8
        u0, u1 = sp.heelStart - over, sp.heelEnd + p["pocketFit"]
        tp.comment("body: neck pocket")
        G.rect_pocket(tp, ctx, frame, (u0 + u1) / 2, 0.0, u1 - u0, pw, max(p["heelR"], 0.0), p["pocketD"], sd,
                      step, f, pl, climb, name="neck pocket")
        # wood between the pocket and the cutaways
        thin = min(G.edge_dist(out, (u, s * pw / 2)) for u in (sp.heelStart + 12, sp.heelStart + 30, sp.heelStart + 50)
                   for s in (-1, 1))
        if thin < 6:
            ctx.warn(f"only {thin:.1f} mm of wood beside the neck pocket at the cutaway")
        tp.comment("body: neck screw holes (through, 3/16\")")
        uc = sp.heelEnd - p["heelLen"] / 2
        low = G.lowered(ctx, p["pocketD"])
        if p["screwD"] >= ctx.tool.diameter + 0.05:
            for du in (-25.4, 25.4):
                for v in (-19.05, 19.05):
                    hole(tp, low, p, *frame.xy(uc + du, v), p["screwD"], T - p["pocketD"] + p["cutThrough"] + 0.2, so)
        else:
            from ._contour import peck
            peck(tp, low, [frame.xy(uc + du, v) for du in (-25.4, 25.4) for v in (-19.05, 19.05)], 2.0, 1.0, pl)
            ctx.warn(f"neck screw holes are {p['screwD']:g}, under the {ctx.tool.diameter:g} bit: spotted only, drill 3/16\" through")
        # pickups
        pus = {"HH": [("bridge", p["bridgePU"]), ("neck", p["neckPU"])], "H (bridge)": [("bridge", p["bridgePU"])]}.get(p["pickups"], [])
        for name, dist in pus:
            u = S - dist
            if u - p["routeW"] / 2 < sp.boardEnd + 2 or u - p["routeW"] / 2 < sp.heelEnd + 4:
                raise ParamError(f"{name} pickup route runs into the neck/fretboard end: move it toward the bridge")
            tp.comment(f"body: {name} pickup route")
            G.rect_pocket(tp, ctx, frame, u, 0.0, p["routeW"], p["routeL"], 3.0, p["routeD"], sd, step, f, pl, climb,
                          name="pickup route")
            if p["earL"] > p["routeL"]:
                G.rect_pocket(tp, ctx, frame, u, 0.0, p["earW"], p["earL"], 2.0, p["routeD"], sd, step, f, pl, climb,
                              name="pickup ears")
        if len(pus) == 2 and (S - p["bridgePU"]) - (S - p["neckPU"]) < p["routeW"] + 6:
            raise ParamError("the pickup routes overlap: move them apart")
        if p["marks"]:
            tp.comment("body: bridge marks (saddle line, centreline)")
            segs = [(frame.xy(S, s * 42), frame.xy(S, s * 52)) for s in (-1, 1)]
            segs.append((frame.xy(S + 55, 0), frame.xy(S + 70, 0)))
            engrave_segments(tp, ctx, segs, 0.3, 0.3, f, pl)
        tp.comment("body: flip pins (through, into the spoilboard)")
        pins(tp, ctx, p, frame, pin_u, T, so, climb)
        ctx.note(f"saddle line (scale {S:g}) is {S - sp.heelEnd:.1f} mm from the pocket's heel end; "
                 f"set a hardtail bridge with its saddles ~3/4 forward and the high-E saddle there")
        ctx.note(f"fretboard top sits {p['neckT'] + p['boardT'] - p['pocketD']:.1f} mm above the body "
                 f"(neck {p['neckT']:g} + board {p['boardT']:g} - pocket {p['pocketD']:g})")
        ctx.note("neck screws: 4 x #8 x 1-3/4\" with a 2\" x 2-1/2\" plate; clamp the neck in the pocket and "
                 "drill 1/8\" pilots into the heel through the body holes")

    elif work == "body back":
        # control cavity in the treble lower bout, clear of the bridge and the pickup routes
        depth = T - p["topLeft"]
        if depth <= p["coverD"] + 2:
            raise ParamError("the control cavity would be too shallow: less Wood over the controls")
        cover = p["coverL"] > 0 and p["coverW"] > 0
        cl, cw = cavity_size(p)
        cu, cv, ang = S + p["cavU"], p["cavV"], p["_cavAng"]
        if p["spots"] == "set by hand":
            shape = G.rect_pts(cu, cv, cl, cw, 20, ang)
            tight = min(G.edge_dist(out, q) for q in shape[::4])
            if not all(G.inside(out, u, v) for u, v in shape[::4]) or tight < 6:
                raise ParamError("the control cavity doesn't fit the body with 6 mm of wood round it: make it smaller "
                                 "or move it")
            hit = [b for b in route_boxes(p, sp)[:-2] if any(b[0] - 3 <= u <= b[1] + 3 and b[2] - 3 <= v <= b[3] + 3
                                                             for u, v in shape)]
            if hit:
                ctx.warn("the control cavity runs under a pickup route: they would break into each other; move it")
        else:
            ctx.note(f"control cavity centre {cu - S:.0f} mm behind the saddle line, {abs(cv):.0f} mm to the "
                     f"{'treble' if cv < 0 else 'bass'} side" + (f", turned {ang:g} deg" if abs(ang) > 1e-9 else ""))
        if cover:
            tp.comment("body back: cover recess")
            G.rect_pocket(tp, ctx, frame, cu, cv, p["coverL"], p["coverW"], 25.0, p["coverD"], sd, step, f, pl, climb,
                          ang=ang, name="cover recess")
        tp.comment("body back: control cavity")
        G.rect_pocket(tp, ctx, frame, cu, cv, p["cavL"], p["cavW"], 19.0, depth, sd, step, f, pl, climb,
                      ang=ang, name="control cavity")
        holes = [("toggle", p["switchD"])] if p["switch"] else []
        holes += [("pot", p["potD"])] * p["pots"]
        if holes:
            tp.comment("body back: pot / switch holes through the top")
            pitch = min(38.0, (p["cavL"] - 2 * max(d for _, d in holes) - 10) / max(len(holes) - 1, 1))
            low = G.lowered(ctx, depth)
            a = math.radians(ang)
            for i, (name, d) in enumerate(holes):
                check_bit(ctx, d, name + " hole")
                t = (i - (len(holes) - 1) / 2) * pitch
                hole(tp, low, p, *frame.xy(cu + t * math.cos(a), cv + t * math.sin(a)), d, p["topLeft"] + p["cutThrough"] + 0.2, so)
        ctx.note(f"control cavity {depth:.1f} deep leaves {p['topLeft']:g} mm for the pots: use long-shaft pots; "
                 "drill the wire holes (pickups to cavity, bridge ground) and the output jack by hand")

    elif work in BODY_CARVE:
        carve(p, ctx, tp, sp, out, frame, work, T)

    elif work == "body outline":
        rmin = G.tightest_concave(out)
        if r > rmin - 0.3:
            raise ParamError(f"the cutaways curve at {rmin:.0f} mm radius: the bit must be under {2 * (rmin - 0.3):.0f} mm")
        if T + p["cutThrough"] > 2.2 * ctx.tool.diameter + 10:
            ctx.warn(f"the outline is {T + p['cutThrough']:.1f} deep: the bit needs that much cutting length")
        tp.comment("body: outline")
        path = frame.path(G.offset(out, r), not climb)
        floor, tab_h = 0.0, p["tabH"]
        if p["topCarved"] or p["backCarved"]:
            shape = GB.Shape(p, sp)
            if p["topCarved"]:   # the top carve's trench is already down to the lowest edge
                floor = max(0.0, min(shape.top(u, v, 0.0) for u, v in out[::5]) - 0.3)
            if p["backCarved"]:  # the back carve took the bottom of the edge away: tabs stand on what is left
                tab_h += max(shape.back(u, v, 0.0) for u, v in out[::5])
            if p["tabsOn"] and tab_h >= T + p["cutThrough"] - floor:
                ctx.warn("the tabs would be taller than the edge left between the carves: no tabs (hold the body down)")
        cut_loop(tp, ctx, path, T + p["cutThrough"], sd, f, pl, tabs=p["tabs"] if p["tabsOn"] else 0,
                 tab_w=p["tabW"], tab_h=tab_h, floor=floor, feed_in=p["topCarved"])
        if not (p["topCarved"] or p["backCarved"]):
            ctx.note("the round-overs, arm bevel and belly cut come from the body carve Works; cut by hand otherwise")
    ctx.note("order: body top (pins drilled) -> flip over the centreline onto the pins -> body back, back carve "
             "rough + finish -> flip back -> top carve rough + finish -> relief -> body outline")


# ================================================================ body carving (3D)
def body_checks(p, ctx, sp, out, shape, ef, relief, T, work):
    """What the carving could spoil: a too-thin edge or body, the bridge, the pickup routes, the
    wood the pots go through, the control cover, the neck screws."""
    S = sp.S
    edge = min((T - shape.top(u, v, 0.0) - shape.back(u, v, 0.0), (u, v)) for u, v in out[::5])
    if edge[0] < 6:
        u, v = edge[1]
        a, b = shape.top(u, v, 0.0), shape.back(u, v, 0.0)
        raise ParamError(f"the body's edge would be only {edge[0]:.1f} mm thick ({u - S:+.0f} mm from the saddle line): "
                         f"the top comes {a:.1f} down there and the back {b:.1f} (arch, round-overs, arm bevel, belly cut); "
                         f"make them smaller or move them apart")
    worst = (INF, None)
    reach = max(p["roundT"], p["roundB"])
    u0, u1 = min(q[0] for q in out), max(q[0] for q in out)
    v0, v1 = min(q[1] for q in out), max(q[1] for q in out)
    for i in range(int((u1 - u0) / 5) + 1):
        u = u0 + 5 * i
        vs = [v0 + 5 * j for j in range(int((v1 - v0) / 5) + 1)]
        for v, d in zip(vs, ef.row(u, vs)):
            if d > reach:
                t = T - shape.top(u, v, d) - shape.back(u, v, d) - (relief.depth(u, v, d) if relief else 0.0)
                if t < worst[0]:
                    worst = (t, (u, v))
    if worst[1] and worst[0] < 12:
        ctx.warn(f"the carving leaves only {worst[0]:.1f} mm of body ({worst[1][0] - S:+.0f} mm from the saddle line, "
                 f"{worst[1][1]:+.0f} across): check the bevel, belly cut and relief depths")

    def drop(face, u, v):
        d = ef.at(u, v)
        return 0.0 if d < 0 else (shape.top if face == "top" else shape.back)(u, v, d)

    def rect(cu, cv, lu, lv, n=5, ang=0.0):
        c, s_ = math.cos(math.radians(ang)), math.sin(math.radians(ang))
        pts = [(lu * (i / (n - 1) - 0.5), lv * (j / (n - 1) - 0.5)) for i in range(n) for j in range(n)]
        return [(cu + x * c - y * s_, cv + x * s_ + y * c) for x, y in pts]
    pus = {"HH": [p["bridgePU"], p["neckPU"]], "H (bridge)": [p["bridgePU"]]}.get(p["pickups"], [])
    routes = [rect(S - dist, 0.0, p["routeW"], max(p["routeL"], p["earL"])) for dist in pus]
    bridge = rect(S + 25, 0.0, 70, 90)
    ang = p.get("_cavAng", 0.0)
    cav = rect(S + p["cavU"], p["cavV"], p["cavL"], p["cavW"], ang=ang)                   # under the pots
    cl, cw = cavity_size(p)   # the cover recess: its rounded outline (25 mm corners) and inside
    cover = G.rect_pts(S + p["cavU"], p["cavV"], cl, cw, 25, ang)[::3] + rect(S + p["cavU"], p["cavV"], cl - 20, cw - 20, ang=ang)
    pocket = rect(sp.heelEnd - p["heelLen"] / 2, 0.0, p["heelLen"], p["heelW"])
    if work in ("body top carve rough", "body top carve finish", "body relief"):
        z = max([drop("top", u, v) for q in routes for u, v in q] or [0.0])
        if z > 0.5:
            ctx.warn(f"the top carve comes {z:.1f} mm down over the pickup routes: they end up that much shallower")
        z = max(drop("top", u, v) for u, v in bridge)
        if z > 0.3:
            ctx.warn(f"the top carve comes {z:.1f} mm down where the bridge sits: it needs a flat seat (narrower arch or bevel)")
        z = max(drop("top", u, v) for u, v in cav)
        if z > p["topLeft"] - 2:
            ctx.warn(f"the top carve comes {z:.1f} mm down over the control cavity, which has {p['topLeft']:g} mm of wood "
                     f"over it: move the cavity or the bevel")
        if relief:
            bu0, bu1, bv0, bv1 = relief.box
            hits = [name for name, q in (("pickup routes", [x for r in routes for x in r]), ("bridge", bridge),
                                         ("neck pocket", pocket))
                    if any(bu0 <= u <= bu1 and bv0 <= v <= bv1 for u, v in q)]
            if hits:
                ctx.warn(f"the relief overlaps the {' and '.join(hits)}: move it (Relief from saddle line / off centre)")
    else:
        z = max(drop("back", u, v) for u, v in cover)
        if z > 0.2:
            ctx.warn(f"the back carve comes {z:.1f} mm down into the control cover's place: move the cavity or the belly cut")
        uc = sp.heelEnd - p["heelLen"] / 2   # the neck screws, and a little round each for the plate
        z = max(drop("back", uc + du + a, vv + b) for du in (-25.4, 25.4) for vv in (-19.05, 19.05)
                for a in (-5, 0, 5) for b in (-5, 0, 5))
        if z > 0.5:
            ctx.warn(f"the back carve comes {z:.1f} mm down at the neck screws, where the plate needs a flat seat: "
                     "a smaller back round-over or move the belly cut")


def carve(p, ctx, tp, sp, out, frame, work, T):
    """Rough (flat bit, levels) or finish (ball nose) the shaped top or back, or finish the face
    relief, as drop-cutter rasters across the body over a heightfield of the shapes."""
    r = ctx.tool.radius
    ball = ctx.tool.kind == "ball"
    rough = work.endswith("rough")
    top = work in TOP_C
    if ctx.tool.kind == "vbit":
        raise ParamError("carve with a flat end mill (rough) or a ball nose (finish)", fix={"bit": "flat-1/4" if rough else "ball-1/4"})
    if not rough and not ball:
        ctx.warn("finishing with a flat end mill leaves steps; a ball nose is meant for this", {"bit": "ball-1/4"})
    shape = GB.Shape(p, sp)
    relief = GB.Relief(p, sp) if top and p["relief"] else None
    if work == "body relief" and relief is None:
        raise ParamError("load a picture or an STL for the face relief", fix={"load": "relief"})
    ef = GB.edge_field(out)
    body_checks(p, ctx, sp, out, shape, ef, relief, T, work)
    drop = shape.top if top else shape.back
    band = G.offset(out, max(p["band"], ctx.tool.diameter + 2))   # room for the bit round the edge
    so = p["stepover"] if rough else p["fStep"]
    sov = ctx.tool.diameter * so / 100
    q = max(1, math.ceil(sov / 0.5 - 1e-9))
    du = sov / q
    dv = min(0.5, r / 3)
    vmax = max(abs(qq[1]) for qq in band) + r + 2
    nv = int(2 * vmax / dv) + 1
    vs = [-vmax + j * dv for j in range(nv)]

    def rowfun(u):
        ds = ef.row(u, vs)
        cb = G.crossings(band, u)
        hs = []
        for v, d in zip(vs, ds):
            if d >= 0:
                z = drop(u, v, d)
                if relief:
                    z += relief.depth(u, v, d)
                hs.append(T - z if z < T else 0.0)
            elif sum(1 for c in cb if c < v) % 2:
                hs.append(T - drop(u, v, 0.0))
            else:
                hs.append(T)
        return hs
    u_lo = min(qq[0] for qq in band) - r
    F = G.Field(rowfun, u_lo, du, -vmax, dv, nv, T)
    cut = G.cutter(r, du, dv, ball and not rough)
    M = max(m for _, _, m in cut)
    u_end = max(qq[0] for qq in band) + r
    rows = list(range(0, int((u_end - F.u0) / du) + 1, q))
    j_lo, j_hi = M, nv - 1 - M
    side = "top" if top else "back"
    if work == "body relief":
        bu0, bu1, bv0, bv1 = relief.box
        rows = [n for n in rows if bu0 - r <= F.u(n) <= bu1 + r]
        j_lo = max(M, int((bv0 - r + vmax) / dv))
        j_hi = min(nv - 1 - M, int((bv1 + r + vmax) / dv) + 1)
        if not rows or j_lo > j_hi:
            raise ParamError("the relief is off the body")
    low = min(min(F.row(n)[j_lo:j_hi + 1]) for n in rows)
    if low > T - 0.05:
        raise ParamError(f"nothing to carve on the {side}: every shape is off (round-overs, "
                         f"{'arch, arm bevel, relief' if top else 'belly cut'} all 0)")
    if rough:
        lows = low + p["allow"]
        n_lv = max(1, math.ceil((T - lows) / p["stepdown"] - 1e-9))
        levels = [T - (T - lows) * (k + 1) / n_lv for k in range(n_lv)]
        tp.comment(f"body {side}: rough carve")
        G.raster(tp, ctx, F, frame, cut, rows, j_lo, j_hi, p["feed"], p["plunge"], levels=levels, allow=p["allow"],
                 cols=True)
    else:
        tp.comment(f"body {side}: {'relief' if work == 'body relief' else 'finish carve'}")
        G.raster(tp, ctx, F, frame, cut, rows, j_lo, j_hi, p["feed"], p["plunge"], cols=True)
    what = []
    if top:
        if p["archH"] > 0:
            what.append(f"arch {p['archH']:g} over {p['archW']:g} from the edge")
        if p["bevelD"] > 0:
            what.append(f"arm bevel {p['bevelD']:g} deep")
        if p["roundT"] > 0:
            what.append(f"{p['roundT']:g} round-over")
        if relief:
            what.append(f"relief {relief.W:.0f} x {relief.H:.0f} mm, {relief.D:g} deep")
    else:
        if p["bellyD"] > 0:
            what.append(f"belly cut {p['bellyD']:g} deep")
        if p["roundB"] > 0:
            what.append(f"{p['roundB']:g} round-over")
    ctx.note(f"body {side}: {', '.join(what) or 'nothing'}; deepest {T - low:.1f} mm below the {side}")
    if work == "body relief" and r > 1.6:
        ctx.note("a relief's detail is as fine as the ball nose: a 1/8\" or smaller ball shows more of it")


# ================================================================ neck
def neck_heights(sp, T):
    """f_in(u, v): neck thickness above the fretboard glue face (the back carve's target)."""
    p = sp.p
    s, n = p["shoulder"], {"C": 2.0, "D (full)": 2.6, "V (soft)": 1.45}[p["shape"]]
    f1, f12 = sp.frets[1], sp.frets[12]
    d1, d12 = p["t1"] - p["boardT"], p["t12"] - p["boardT"]
    hs, hb, hsT = sp.heelStart, p["heelBlend"], p["hsT"]

    def depth(u):
        return max(s + 1, min(T, d1 + (u - f1) * (d12 - d1) / (f12 - f1)))

    def profile(u, v):
        w = sp.half(u)
        a = abs(v) / w
        if a >= 1:
            return s
        d = depth(u)
        return s + (d - s) * (1 - a ** n) ** (1 / n)

    def smooth(t):
        t = min(1.0, max(0.0, t))
        return t * t * (3 - 2 * t)

    def f_in(u, v):
        if u < -p["hsBlend"]:
            return hsT
        if u < 0:
            t = smooth((u + p["hsBlend"]) / p["hsBlend"])
            return hsT * (1 - t) + profile(u, v) * t
        if u < hs - hb:
            return profile(u, v)
        if u < hs:
            t = smooth((u - (hs - hb)) / hb)
            return profile(u, v) * (1 - t) + T * t
        return T
    return f_in


def neck(p, ctx, tp, sp, work, T):
    r = ctx.tool.radius
    climb = c.climb(p, ctx)
    so = p["stepover"]
    step = ctx.tool.diameter * so / 100
    sd, f, pl = p["stepdown"], p["feed"], p["plunge"]
    out = neck_outline(sp)
    u_min, u_max = min(q[0] for q in out), max(q[0] for q in out)
    pin_u = [u_min - p["pinD"] / 2 - 10, u_max + p["pinD"] / 2 + 10]
    back = work in ("neck back rough", "neck back finish", "neck outline")
    frame, L, W = blank_frame(p, out, extra_u=[pin_u[0] - p["pinD"] / 2 - 2, pin_u[1] + p["pinD"] / 2 + 2], mirror=back)
    ctx.note(f"neck blank {L:.0f} x {W:.0f} x {T:g} mm (maple, quartersawn if you can); centreline along X")
    s = p["shoulder"]
    if p["hsT"] > T or p["t12"] - p["boardT"] > T:
        raise ParamError(f"the {T:g} mm blank is thinner than the headstock or the neck: it needs "
                         f"{max(p['hsT'], p['t12'] - p['boardT']):.4g} mm or more", fix={"goto": "stock"})
    if p["tabH"] > s - 0.3 and work == "neck outline" and p["carved"]:
        raise ParamError(f"tabs {p['tabH']:g} high would be cut by the carve: under {s - 0.3:.1f} (Neck side height)")

    if work == "neck front":
        tp.comment("neck: truss rod channel (Hot Rod low-profile: 1/4\" x 3/8\")")
        ua = -p["rodBehind"]
        ub = ua + p["rodLen"] + 1.5
        if ub > sp.heelEnd - 8:
            raise ParamError(f"the truss rod channel ends {ub:.0f} from the nut, past the heel: shorter rod")
        deep = p["rodD"] + 0.8
        wide = p["rodW"] + 3.18
        G.rect_pocket(tp, ctx, frame, (ua + ub) / 2, 0.0, ub - ua, p["rodW"], 0.0, p["rodD"], min(sd, 2.0), step, f, pl, climb,
                      name="truss rod channel")
        G.rect_pocket(tp, ctx, frame, ua + 50.8, 0.0, 101.6, p["rodW"], 0.0, deep, min(sd, 2.0), step, f, pl, climb,
                      name="truss rod channel")
        G.rect_pocket(tp, ctx, frame, ua + 27, 0.0, 54, wide, 0.0, deep, min(sd, 2.0), step, f, pl, climb,
                      name="adjuster housing")
        if p["access"] > 0:
            G.rect_pocket(tp, ctx, frame, ua - p["access"] / 2 + 1, 0.0, p["access"] + 2, 11.1, 5.55, p["accessD"],
                          min(sd, 2.0), step, f, pl, climb, name="adjuster access")
        tp.comment("neck: tuner holes (6 in line)")
        check_bit(ctx, p["tunerD"], "tuner hole")
        posts = tuner_posts(sp)
        for u, v in posts:
            if not G.inside(out, u, v) or G.edge_dist(out, (u, v)) < p["tunerD"] / 2 + 6:
                raise ParamError("a tuner hole runs off the headstock: check Nut to 1st post and Tuner spread")
            hole(tp, ctx, p, *frame.xy(u, v), p["tunerD"], T + p["cutThrough"] + 0.2, so)
        tp.comment("neck: flip pins")
        pins(tp, ctx, p, frame, pin_u, T, so, climb)
        ctx.note(f"truss rod channel {ua:g} to {ub:.0f} mm from the nut; adjuster at the headstock end, reached "
                 "through the access slot (cover it with a truss rod cover)")
        ctx.note(f"tuner posts {p['spread'] / 5:.2f} mm apart, low E nearest the nut; flat headstock: fit string trees for B/E")

    elif work in ("neck back rough", "neck back finish"):
        band = G.offset(out, p["band"])
        if p["band"] < ctx.tool.diameter + 1:
            raise ParamError(f"Trench round the part must be wider than the bit + 1 ({ctx.tool.diameter + 1:g})",
                             fix={"set": {"band": round(ctx.tool.diameter + 2, 1)}})
        rough = work == "neck back rough"
        ball = ctx.tool.kind == "ball"
        if ctx.tool.kind == "vbit":
            raise ParamError("carve with a flat end mill (rough) or a ball nose (finish)", fix={"bit": "flat-1/4" if rough else "ball-1/4"})
        if not rough and not ball:
            ctx.warn("finishing with a flat end mill leaves steps; a ball nose is meant for this", {"bit": "ball-1/4"})
        f_in = neck_heights(sp, T)
        sov = ctx.tool.diameter * (so if rough else p["fStep"]) / 100
        q = max(1, math.ceil(sov / 0.5 - 1e-9))
        du = sov / q
        dv = min(0.5, r / 3)
        vmax = max(abs(qq[1]) for qq in band) + r + 2
        nv = int(2 * vmax / dv) + 1
        vs = [-vmax + j * dv for j in range(nv)]
        # the part region is grown by a sample spacing so no part edge falls between samples
        # (the outline cut trims that sliver)
        F = G.Field(G.row_maker(G.offset(out, dv + 0.1), band, f_in, lambda u, v: s, T, vs),
                    min(qq[0] for qq in band) - r, du, -vmax, dv, nv, T)
        cut = G.cutter(r, du, dv, ball and not rough)
        M = max(m for _, _, m in cut)
        u_end = max(qq[0] for qq in band) + r
        rows = list(range(0, int((u_end - F.u0) / du) + 1, q))
        if rough:
            lows = s + p["allow"]
            n_lv = max(1, math.ceil((T - lows) / sd - 1e-9))
            levels = [T - (T - lows) * (k + 1) / n_lv for k in range(n_lv)]
            tp.comment("neck back: rough carve")
            G.raster(tp, ctx, F, frame, cut, rows, M, nv - 1 - M, f, pl, levels=levels, allow=p["allow"])
        else:
            tp.comment("neck back: finish carve")
            G.raster(tp, ctx, F, frame, cut, rows, M, nv - 1 - M, f, pl)
        ctx.note(f"neck {p['t1']:g} deep at the 1st fret and {p['t12']:g} at the 12th (with a {p['boardT']:g} board), "
                 f"{p['shape']} shape; headstock {p['hsT']:g}; heel left full {T:g}")

    elif work == "neck outline":
        tp.comment("neck: outline")
        path = frame.path(G.offset(out, r), not climb)
        floor = (T - s - 0.3) if p["carved"] else 0.0
        if p["carved"] and p["band"] < 2 * r + 0.5:
            floor = 0.0
        cut_loop(tp, ctx, path, T + p["cutThrough"], sd, f, pl, tabs=p["tabs"] if p["tabsOn"] else 0,
                 tab_w=p["tabW"], tab_h=p["tabH"], floor=floor, feed_in=True)
    ctx.note("order: neck front (truss rod, tuners, pins) -> flip over the centreline onto the pins -> neck back "
             "rough -> finish (ball nose) -> neck outline")


# ================================================================ fretboard
def board(p, ctx, tp, sp, work, T):
    r = ctx.tool.radius
    climb = c.climb(p, ctx)
    so = p["stepover"]
    sd, f, pl = p["stepdown"], p["feed"], p["plunge"]
    out = neck_outline(sp, end=sp.boardEnd, head=False)
    frame, L, W = blank_frame(p, out)
    R = p["radius"]

    def sag(v):
        return 0.0 if R <= 0 else R - math.sqrt(max(R * R - v * v, 0.0))
    if R and sag(sp.half(sp.boardEnd)) > T - 2:
        raise ParamError("the radius leaves under 2 mm at the fretboard's edge: thicker board or flatter radius", fix={"goto": "stock"})
    ctx.note(f"fretboard blank {L:.0f} x {W:.0f} x {T:g} mm; nut end at X {frame.xy(0, 0)[0]:.1f}; "
             f"{p['frets']} frets, board {sp.boardEnd:.1f} long")

    if work == "board radius":
        if R <= 0:
            raise ParamError("Fretboard radius is 0 (flat): nothing to carve")
        ball = ctx.tool.kind == "ball"
        if not ball:
            ctx.warn("a ball nose gives a smooth radius; this bit leaves steps", {"bit": "ball-1/4"})
        band = G.offset(out, r + 2)
        sov = ctx.tool.diameter * p["fStep"] / 100
        q = max(1, math.ceil(sov / 0.5 - 1e-9))
        du, dv = sov / q, min(0.5, r / 3)
        vmax = max(abs(qq[1]) for qq in band) + r + 2
        nv = int(2 * vmax / dv) + 1
        vs = [-vmax + j * dv for j in range(nv)]
        fr = lambda u, v: T - sag(v)
        F = G.Field(G.row_maker(out, band, fr, fr, T, vs), -r - 2, du, -vmax, dv, nv, T)
        cut = G.cutter(r, du, dv, ball)
        M = max(m for _, _, m in cut)
        rows = list(range(0, int((sp.boardEnd + r + 4 - F.u0) / du) + 1, q))
        tp.comment(f"fretboard: {R:g} radius")
        top = sag(sp.half(sp.boardEnd))
        levels = None
        if top > sd:   # deep radius: rough it in levels first
            n_lv = math.ceil(top / sd)
            levels = [T - top * (k + 1) / n_lv for k in range(n_lv)]
            G.raster(tp, ctx, F, frame, cut, rows, M, nv - 1 - M, f, pl, levels=levels, allow=0.3)
        G.raster(tp, ctx, F, frame, cut, rows, M, nv - 1 - M, f, pl)

    elif work == "board slots":
        if ctx.tool.diameter > 0.7:
            ctx.warn(f"fret slots come out {ctx.tool.diameter:g} wide: frets want 0.58 (0.023\"); use a 0.6 mm bit "
                     "or saw them, using these as marks", {"bit_size": 0.6})
        tp.comment("fretboard: fret slots, following the radius")
        tp.rapid(z=ctx.safe_z)
        for k in range(1, p["frets"] + 1):
            u = sp.frets[k]
            w = sp.half(u) + r + 1
            vs = [-w + 2 * w * i / max(2, math.ceil(2 * w)) for i in range(max(2, math.ceil(2 * w)) + 1)]
            n_lv = max(1, math.ceil(p["slotD"] / p["slotStep"] - 1e-9))
            x, y = frame.xy(u, vs[0])
            tp.rapid(x, y)
            tp.rapid(z=ctx.top + ctx.clearance)
            fwd = True
            for lv in range(1, n_lv + 1):
                dd = p["slotD"] * lv / n_lv
                seq = vs if fwd else vs[::-1]
                tp.feed(z=ctx.top - sag(seq[0]) - dd, f=pl)
                for v in seq[1:]:
                    tp.feed(*frame.xy(u, v), ctx.top - sag(v) - dd, f=f)
                fwd = not fwd
            tp.rapid(z=ctx.safe_z)
        ctx.note(f"fret slots {p['slotD']:g} deep at {', '.join(f'{sp.frets[k]:.2f}' for k in (1, 12))} ... mm from the nut "
                 f"(1st, 12th); scale {sp.S:g}")

    elif work == "board dots":
        check_bit(ctx, p["dotD"], "dot")
        tp.comment("fretboard: position dots")
        for n in (3, 5, 7, 9, 12, 15, 17, 19, 21, 24):
            if n > p["frets"]:
                continue
            u = (sp.frets[n - 1] + sp.frets[n]) / 2
            vs = [0.0] if n % 12 else [-0.25 * 2 * sp.half(u), 0.25 * 2 * sp.half(u)]
            for v in vs:
                low = G.lowered(ctx, sag(v))
                hole(tp, low, p, *frame.xy(u, v), p["dotD"], p["dotDepth"], so)

    elif work == "board outline":
        tp.comment("fretboard: outline")
        path = frame.path(G.offset(out, r), not climb)
        cut_loop(tp, ctx, path, T + p["cutThrough"], sd, f, pl, tabs=p["tabs"] if p["tabsOn"] else 0,
                 tab_w=p["tabW"], tab_h=p["tabH"])
    ctx.note("order: board radius (ball nose) -> board slots (0.6 mm bit) -> board dots -> board outline; "
             "glue it to the neck with its nut end at the neck's nut line")


def generate(p, ctx):
    tp = Toolpath()
    sp = Spec(p)
    work = p["work"]
    own = p["bodyT"] if work in BODY else p["neckT"] if work in NECK else p["boardT"]
    T = p["stockT"] or own
    if p["stockT"] and abs(p["stockT"] - own) > 0.01:
        ctx.warn(f"blank thickness {p['stockT']:g} differs from the part's {own:g}: the part is cut to the blank", {"goto": "stock"})
    deepest = {"body top": max(p["pocketD"], p["routeD"] if p["pickups"] != "none" else 0), "neck front": max(p["rodD"], p["accessD"]),
               "board dots": p["dotDepth"], "board slots": p["slotD"]}.get(work, 0)
    if T < deepest + 0.5:   # the pockets would come out of the other side
        raise ParamError(f"the {T:g} mm blank is too thin: this part is made for {own:g} mm and is cut {deepest:g} mm deep",
                         fix={"goto": "stock"})
    if ctx.tool.radius < 0.05 and work not in ("board slots",):
        raise ParamError("bit too small")
    if work in BODY:
        body(p, ctx, tp, sp, work, T)
    elif work in NECK:
        neck(p, ctx, tp, sp, work, T)
    else:
        board(p, ctx, tp, sp, work, T)
    return tp
