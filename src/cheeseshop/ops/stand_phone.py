import math
from ..core.schema import ParamError
from . import _engine as E
from . import _common as c

META = {"id": "stand.phone", "name": "Phone stand", "category": "Projects",
        "blurb": "Phone stand with speaker horn and cable slot",
        "description": "Phone stand from the phone stand generator: a slot that holds the phone's "
                       "bottom end (USB-C and speaker), optional speaker horn and USB-C cable "
                       "channel (both make it two pieces cut side by side, then glued), portrait "
                       "or landscape, holding tabs. Pick a phone or enter a custom size."}

PHONES = E.meta("phonestand", "phones", ["Custom size"])
THICKNESS = "tTop"

PARAMS = {
    "x": {"type": "length", "label": "Origin X", "default": 0, "help": "front-left corner of the base"},
    "y": {"type": "length", "label": "Origin Y", "default": 0},
    "style": {"type": "choice", "label": "Style", "default": "speaker horn", "options": ["speaker horn", "no horn"],
              "help": "landscape: the horn's port sits in a speaker chamber at the end of the slot"},
    "orient": {"type": "choice", "label": "Orientation", "default": "portrait", "options": ["portrait", "landscape"]},
    "phone": {"type": "choice", "label": "Phone", "default": "iPhone 16" if "iPhone 16" in PHONES else PHONES[0],
              "options": PHONES, "help": "spec-sheet sizes; check against your phone"},
    "phoneH": {"type": "length", "label": "Custom height", "default": 147.6, "min": 20, "help": "bare phone; Custom size only"},
    "phoneW": {"type": "length", "label": "Custom width", "default": 71.6, "min": 20},
    "phoneT": {"type": "length", "label": "Custom thickness", "default": 7.8, "min": 2},
    "landEnd": {"type": "choice", "label": "Speaker chamber", "default": "right", "options": ["right", "left"],
                "help": "landscape horn: the slot end the phone's speaker end goes to; set it in speaker side down"},
    "chamber": {"type": "length", "label": "Chamber length", "default": 12, "min": 4,
                "help": "past the phone's end; narrower than the phone, so the phone stops at it"},
    "caseAdd": {"type": "length", "label": "Case adds", "default": 2, "min": 0, "help": "to each size, 0 = no case"},
    "slotAuto": {"type": "bool", "label": "Size slot from lean", "default": True,
                 "help": "on: lean + screen hidden set the slot (clearance, depth, front step follow); off: set them yourself"},
    "leanDeg": {"type": "angle", "label": "Lean back", "default": 18, "min": 3, "max": 45, "help": "from upright; 15-22 reads well"},
    "hide": {"type": "length", "label": "Screen hidden", "default": 3, "min": 0, "help": "how much of the phone the front lip covers"},
    "fit": {"type": "length", "label": "Fit clearance", "default": 2, "min": 0.1,
            "help": "gap round the phone; it gives way if the lean and screen hidden need it"},
    "clearance": {"type": "length", "label": "Slot clearance", "default": 2, "min": 0.01, "help": "more = leans further back"},
    "endClear": {"type": "length", "label": "End clearance", "default": 4, "min": 0},
    "speakerSide": {"type": "choice", "label": "Speaker side", "default": "auto",
                    "options": ["auto", "right", "left", "front"], "help": "of the USB-C port, facing the screen; auto = the phone's"},
    "cable": {"type": "choice", "label": "USB-C cable", "default": "none", "options": ["none", "straight", "90°"],
              "help": "portrait: pocket + channel out the back (two pieces)"},
    "plugLen": {"type": "length", "label": "Plug length", "default": 0, "min": 0, "help": "past the case; 0 = typical for the cable"},
    "baseW": {"type": "length", "label": "Base width (X)", "default": 0, "min": 0, "help": "0 = fit the slot"},
    "baseD": {"type": "length", "label": "Base depth (Y)", "default": 100, "min": 10},
    "cornerR": {"type": "length", "label": "Corner radius", "default": 8, "min": 0},
    "tTop": {"type": "length", "label": "Stock thickness", "default": 19, "min": 1, "help": "top piece is full stock", "stock": True},
    "tBot": {"type": "length", "label": "Bottom piece", "default": 12, "min": 1, "help": "two-piece stands; faced down from the stock"},
    "partGap": {"type": "length", "label": "Gap between pieces", "default": 15, "min": 0},
    "slotDepth": {"type": "length", "label": "Slot depth", "default": 8, "min": 0.5, "help": "at the back wall"},
    "frontDrop": {"type": "length", "label": "Front step", "default": 0, "min": 0,
                  "help": "lowers the base in front of the slot so the lip hides less"},
    "slotFront": {"type": "length", "label": "Slot from front", "default": 25, "min": 0},
    "portW": {"type": "length", "label": "Speaker port width", "default": 6, "min": 0.5},
    "hornMouth": {"type": "length", "label": "Horn mouth", "default": 0, "min": 0, "help": "0 = as wide as fits"},
    "hornDepth": {"type": "length", "label": "Horn depth", "default": 8, "min": 0.5},
    "dowelsOn": {"type": "bool", "label": "Alignment dowels", "default": True},
    "dowelDia": {"type": "length", "label": "Dowel Ø", "default": 6.35, "min": 0.5},
    "dowelInset": {"type": "length", "label": "Dowel inset", "default": 12, "min": 0},
    "dowelDepth": {"type": "length", "label": "Dowel depth (bottom)", "default": 8, "min": 0.5},
    "tabsOn": {"type": "bool", "label": "Holding tabs", "default": True},
    "tabW": {"type": "length", "label": "Tab width", "default": 6, "min": 0.5},
    "tabH": {"type": "length", "label": "Tab height", "default": 2, "min": 0.1},
    "passDepth": {"type": "length", "label": "Depth per pass", "default": 1, "min": 0.05},
    "stepover": {"type": "percent", "label": "Stepover", "default": 40, "min": 5, "max": 90},
    "cutThrough": {"type": "length", "label": "Cut-through", "default": 0.3, "min": 0, "max": 2},
    **c.DIRECTION,
    "feed": {"type": "feed", "label": "Feed", "default": 800, "min": 1},
    "plunge": {"type": "feed", "label": "Plunge feed", "default": 250, "min": 1},
}


CUSTOM = {"phone": ["Custom size"]}
AUTO, MANUAL = {"slotAuto": [True]}, {"slotAuto": [False]}
HORN = {"style": ["speaker horn"]}
LAND_HORN = {"style": ["speaker horn"], "orient": ["landscape"]}
WHEN = {"leanDeg": AUTO, "hide": AUTO, "fit": AUTO, "clearance": MANUAL, "slotDepth": MANUAL, "frontDrop": MANUAL,
        "landEnd": LAND_HORN, "chamber": LAND_HORN, "phoneH": CUSTOM, "phoneW": CUSTOM, "phoneT": CUSTOM, "speakerSide": HORN, "portW": HORN, "hornMouth": HORN,
        "hornDepth": HORN, "plugLen": {"cable": ["straight", "90°"]}, "dowelDia": {"dowelsOn": [True]},
        "dowelInset": {"dowelsOn": [True]}, "dowelDepth": {"dowelsOn": [True]}, "tabW": {"tabsOn": [True]}, "tabH": {"tabsOn": [True]}}
for _k, _w in WHEN.items():
    PARAMS[_k]["when"] = _w


def generate(p, ctx):
    q = {k: v for k, v in p.items() if k not in ("x", "y", "style", "cable", "plugLen", "direction", "place", "place_x", "place_y")}
    q.update(mode="horn" if p["style"] == "speaker horn" else "plain",
             cable={"none": "none", "straight": "std", "90°": "r90"}[p["cable"]],
             plugW=0, plugT=0, plugLen=p["plugLen"], cableDia=0,
             toolDia=ctx.tool.diameter, spindle=ctx.tool.rpm, safeZ=ctx.safe_z, offX=0, offY=0)
    thin, small = {"goto": "stock"}, {"bit": "flat-1/8"}
    if (q["mode"] == "horn" or (p["cable"] != "none" and p["orient"] == "portrait")) and p["tBot"] > p["tTop"]:
        least = max(p["hornDepth"] if q["mode"] == "horn" else 0, p["dowelDepth"] if p["dowelsOn"] else 0) + 2
        if p["tTop"] < least:
            raise ParamError(f"the {p['tTop']:g} mm stock is too thin for a two-piece stand: it needs {least:g} mm or more", fix=thin)
        raise ParamError(f"the bottom piece ({p['tBot']:g} mm) can't be thicker than the {p['tTop']:g} mm stock", fix={"set": {"tBot": p["tTop"]}})
    r = E.call("phonestand", q, [("Slot depth must leave", thin), ("less than the piece thickness", thin),
                                 ("Gap between the pieces", {"set": {"partGap": math.ceil(2 * ctx.tool.diameter + 2)}}),
                                 ("narrower than the", small), ("smaller than the bit", small)])
    tp = E.finish(r, ctx, E.pick(r), p["x"], p["y"])
    # the generator cuts climb (outlines clockwise, pockets anticlockwise)
    return tp if c.climb(p, ctx) else E.reverse_loops(tp, p["plunge"], ctx.top)
