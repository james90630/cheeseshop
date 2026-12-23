from ..core.schema import ParamError
from . import _engine as E
from . import _common as c

META = {"id": "box.panels", "name": "Box panels", "category": "Projects",
        "blurb": "Six box panels nested on one sheet",
        "description": "The six panels of a box (outside size), nested on a sheet: rabbet or butt "
                       "joints, holding tabs, profile cut to the exact finished size. Rabbets can be "
                       "cleared with a bigger bit: add a step set to 'rabbets (bit 1)' and a step set "
                       "to 'profiles (bit 2)', each with its own tool. From the 2-bit box panel "
                       "generator."}

PANELS = ("top", "bottom", "front", "back", "left", "right")
SAFE = 5  # the engine's own retract height
THICKNESS = "stockT"   # filled from the Stock step's thickness when that is set

PARAMS = {
    "x": {"type": "length", "label": "Sheet corner X", "default": 0},
    "y": {"type": "length", "label": "Sheet corner Y", "default": 0},
    "cut": {"type": "choice", "label": "This step cuts", "default": "everything",
            "options": ["everything", "rabbets (bit 1)", "profiles (bit 2)"],
            "help": "everything = this step's bit does rabbets and profiles"},
    "stockW": {"type": "length", "label": "Sheet width (X)", "default": 700, "min": 1},
    "stockH": {"type": "length", "label": "Sheet depth (Y)", "default": 600, "min": 1},
    "stockT": {"type": "length", "label": "Sheet thickness", "default": 12, "min": 0.5, "stock": True},
    "boxL": {"type": "length", "label": "Box length", "default": 300, "min": 1, "help": "outside"},
    "boxW": {"type": "length", "label": "Box width", "default": 200, "min": 1},
    "boxH": {"type": "length", "label": "Box height", "default": 150, "min": 1},
    **{f"chk_{k}": {"type": "bool", "label": f"Cut {k}", "default": True} for k in PANELS},
    "margin": {"type": "length", "label": "Edge margin", "default": 5, "min": 0},
    "gap": {"type": "length", "label": "Part spacing", "default": 6, "min": 2},
    "rotateOn": {"type": "bool", "label": "Allow rotation", "default": True},
    "rabbetOn": {"type": "bool", "label": "Rabbet joints", "default": True, "help": "off = butt joints"},
    "rabbetWidth": {"type": "length", "label": "Rabbet width", "default": 12, "min": 0.1,
                    "help": "at least the sheet thickness"},
    "rbStepover": {"type": "percent", "label": "Rabbet stepover", "default": 55, "min": 10, "max": 90},
    "finOn": {"type": "bool", "label": "Shoulder finish pass", "default": True},
    "finAllow": {"type": "length", "label": "Finish allowance", "default": 0.3, "min": 0.05},
    "finPass": {"type": "length", "label": "Finish depth per pass", "default": 3, "min": 0.05},
    "tabsOn": {"type": "bool", "label": "Holding tabs", "default": True},
    "tabWidth": {"type": "length", "label": "Tab length", "default": 6, "min": 0.1},
    "tabHeight": {"type": "length", "label": "Tab height", "default": 1.5, "min": 0.1},
    "profileBit": {"type": "length", "label": "Profile bit Ø", "default": 3.175, "min": 0.1,
                   "help": "planned for by a rabbets step; a profiles step uses its own tool"},
    "rabbetBit": {"type": "length", "label": "Rabbet bit Ø", "default": 6.35, "min": 0.1,
                  "help": "planned for by a profiles step; a rabbets step uses its own tool"},
    "passDepth": {"type": "length", "label": "Profile depth per pass", "default": 1, "min": 0.05,
                  "help": "about 1 mm for a 1/8 in bit in plywood; the old 0.3 took hours"},
    "rbPassDepth": {"type": "length", "label": "Rabbet depth per pass", "default": 1, "min": 0.05},
    "cutThrough": {"type": "length", "label": "Cut-through", "default": 0.2, "min": 0, "max": 2},
    **c.DIRECTION,
    "feed": {"type": "feed", "label": "Profile feed", "default": 600, "min": 1},
    "plunge": {"type": "feed", "label": "Profile plunge", "default": 200, "min": 1},
    "rbFeed": {"type": "feed", "label": "Rabbet feed", "default": 800, "min": 1},
    "rbPlunge": {"type": "feed", "label": "Rabbet plunge", "default": 200, "min": 1},
}


RB = {"rabbetOn": [True]}
WHEN = {"rabbetWidth": RB, "rbStepover": RB, "finOn": RB, "finAllow": {"finOn": [True]}, "finPass": {"finOn": [True]},
        "rbPassDepth": RB, "rbFeed": RB, "rbPlunge": RB, "tabWidth": {"tabsOn": [True]}, "tabHeight": {"tabsOn": [True]},
        "profileBit": {"cut": ["rabbets (bit 1)"]}, "rabbetBit": {"cut": ["profiles (bit 2)"]}}
# show what applies, by what this step cuts: the rabbet bit's own feeds and depth per pass only in a
# rabbets step (in "everything" the one bit cuts the rabbets with the profile settings); the profile
# settings and the shoulder finish (a profile-bit pass) not in a rabbets step; the rabbet stepover and
# finish allowance not in a profiles step
RBONLY, NOTRB, NOTPR = ["rabbets (bit 1)"], ["everything", "profiles (bit 2)"], ["everything", "rabbets (bit 1)"]
WHEN.update({"rbPassDepth": {**RB, "cut": RBONLY}, "rbFeed": {**RB, "cut": RBONLY}, "rbPlunge": {**RB, "cut": RBONLY},
             "feed": {"cut": NOTRB}, "plunge": {"cut": NOTRB}, "passDepth": {"cut": NOTRB}, "cutThrough": {"cut": NOTRB},
             "finPass": {"finOn": [True], "cut": NOTRB}, "finAllow": {"finOn": [True], "cut": NOTPR},
             "rbStepover": {**RB, "cut": NOTPR}})
for _k, _w in WHEN.items():
    PARAMS[_k]["when"] = _w


def generate(p, ctx):
    d = ctx.tool.diameter
    q = {k: p[k] for k in PARAMS if k not in ("x", "y", "cut", "profileBit", "rabbetBit", "plunge", "direction", "place", "place_x", "place_y")}
    q.update(plungeFeed=p["plunge"], spindle=ctx.tool.rpm, rbSpindle=ctx.tool.rpm)
    cut = p["cut"]
    if cut != "everything" and not p["rabbetOn"]:
        raise ParamError("rabbets are off, so there is one file only: set 'This step cuts' to everything",
                         fix={"set": {"cut": "everything"}})
    if cut == "everything":
        q.update(toolDia=d, rbToolOn=False, rbToolDia=d)
        key = None
    elif cut.startswith("rabbets"):
        q.update(toolDia=p["profileBit"], rbToolOn=True, rbToolDia=d)
        key = "_1_rabbets"
    else:
        q.update(toolDia=d, rbToolOn=True, rbToolDia=p["rabbetBit"])
        key = "_2_profile"
    if p["rabbetOn"] and p["rabbetWidth"] < p["stockT"] - 1e-9:
        raise ParamError(f"the {p['rabbetWidth']:g} rabbets are narrower than the {p['stockT']:g} sheet, so the panels wouldn't sit flush",
                         fix={"set": {"rabbetWidth": round(p["stockT"], 3)}})
    r = E.call_box("boxpanels", q, ("boxL", "boxW", "boxH"), [("Tab height must be", {"set": {"tabHeight": round(p["stockT"] / 4, 2)}}),
                                ("Depth per pass must be", {"set": {"passDepth": round(q["toolDia"] / 2, 2)}}),
                                ("is too small for", {"set": {"rabbetOn": False}}),
                                ("is too large", {"bit": "flat-1/4"} if d > 6.4 else {"bit_under": d})])
    if key and len(r["files"]) == 1:  # none of the panels picked has a rabbet
        if key == "_1_rabbets":
            raise ParamError("none of the panels picked has a rabbet - this step has nothing to cut")
        key = None
    tp = E.finish(r, ctx, E.pick(r, key), p["x"], p["y"], safe_above=SAFE)
    # the generator cuts climb; conventional runs each outline lap the other way
    return tp if c.climb(p, ctx) else E.reverse_loops(tp, p["plunge"], ctx.top)
