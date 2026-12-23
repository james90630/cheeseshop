from . import _engine as E

META = {"id": "box.vmitre", "name": "V-bit mitre box", "category": "Projects",
        "blurb": "Box panels with mitred edges, cut by V-bit",
        "description": "Box panels with a 45° mitre on every edge, cut round each panel with a 90° "
                       "V-bit from the sheet's top (inside) face. A bit smaller than the groove steps "
                       "the waste out in loops. Onion skin or holding tabs. From the V-bit mitre box "
                       "generator."}

PANELS = ("top", "bottom", "front", "back", "left", "right")
SAFE = 5  # the engine's own retract height
THICKNESS = "stockT"

PARAMS = {
    "x": {"type": "length", "label": "Sheet corner X", "default": 0},
    "y": {"type": "length", "label": "Sheet corner Y", "default": 0},
    "stockW": {"type": "length", "label": "Sheet width (X)", "default": 600, "min": 1},
    "stockH": {"type": "length", "label": "Sheet depth (Y)", "default": 400, "min": 1},
    "stockT": {"type": "length", "label": "Sheet thickness", "default": 6, "min": 0.5, "stock": True},
    "cube": {"type": "bool", "label": "Cube", "default": False, "help": "width and height follow the length"},
    "boxL": {"type": "length", "label": "Box length", "default": 120, "min": 1, "help": "outside"},
    "boxW": {"type": "length", "label": "Box width", "default": 120, "min": 1},
    "boxH": {"type": "length", "label": "Box height", "default": 120, "min": 1},
    **{f"chk_{k}": {"type": "bool", "label": f"Cut {k}", "default": True} for k in PANELS},
    "margin": {"type": "length", "label": "Edge margin", "default": 5, "min": 0},
    "gap": {"type": "length", "label": "Part spacing", "default": 4, "min": 2},
    "rotateOn": {"type": "bool", "label": "Allow rotation", "default": True},
    "holdMode": {"type": "choice", "label": "Part holding", "default": "skin", "options": ["skin", "tabs", "none"],
                 "help": "skin = thin web left under the groove, trimmed with a knife"},
    "skin": {"type": "length", "label": "Skin", "default": 0.3, "min": 0.01},
    "tabWidth": {"type": "length", "label": "Tab length", "default": 5, "min": 0.1},
    "tabHeight": {"type": "length", "label": "Tab height", "default": 1, "min": 0.1},
    "cutThrough": {"type": "length", "label": "Cut-through", "default": 0.2, "min": 0, "max": 2},
    "tipFlat": {"type": "length", "label": "Bit tip flat", "default": 0, "min": 0},
    "stepDown": {"type": "length", "label": "Step-down", "default": 1, "min": 0.05},
    "springOn": {"type": "bool", "label": "Spring pass", "default": True, "help": "repeats the last depth once"},
    "feed": {"type": "feed", "label": "Feed", "default": 800, "min": 1},
    "plunge": {"type": "feed", "label": "Plunge feed", "default": 200, "min": 1},
}


WHEN = {"boxW": {"cube": [False]}, "boxH": {"cube": [False]}, "skin": {"holdMode": ["skin"]},
        "tabWidth": {"holdMode": ["tabs"]}, "tabHeight": {"holdMode": ["tabs"]}, "cutThrough": {"holdMode": ["tabs", "none"]}}
for _k, _w in WHEN.items():
    PARAMS[_k]["when"] = _w


def generate(p, ctx):
    q = {k: p[k] for k in PARAMS if k not in ("x", "y", "cube", "plunge")}
    if p["cube"]:
        q["boxW"] = q["boxH"] = p["boxL"]   # (a smaller size offered for the sheet sets all three)
    q.update(plungeFeed=p["plunge"], vbitDia=ctx.tool.diameter, spindle=ctx.tool.rpm, cubeOn=False)
    if ctx.tool.kind == "vbit" and abs(ctx.tool.angle - 90) > 0.5:
        ctx.warn(f"the mitres are 45°: they need a 90° V-bit, T{ctx.tool.number} is {ctx.tool.angle:g}°", {"bit": "v90"})
    r = E.call_box("vbox", q, ("boxL", "boxW", "boxH"), [("is too thick to trim", {"set": {"skin": 0.3}}),
                           ("Tab height must be", {"set": {"tabHeight": round(p["stockT"] / 4, 2)}}),
                           ("No edge long enough for a tab", {"set": {"holdMode": "skin"}})])
    return E.finish(r, ctx, E.pick(r), p["x"], p["y"], safe_above=SAFE)
