from ..core.schema import ParamError
from . import _engine as E
from .vcarve_design import vbit_angle

META = {"id": "frame.scroll", "name": "Scroll frame", "category": "Engraving",
        "blurb": "Carved decorative border",
        "description": "A carved border round your carving: pick a border pattern and a corner "
                       "ornament, and it sizes itself to the step above (or a rectangle). Repeats "
                       "are stretched to fit each side exactly. V-carved, or engraved on the line."}

M = E.meta("scrollframe", "motifs", ["lines only"])
USES_PREV = True   # sizes itself to the steps above: re-run when they change
CORNERS = E.meta("scrollframe", "corners", ["none"])
ORNATE = [c for c in CORNERS if c != "none"]
VC = {"cut": ["V-carve"]}

PARAMS = {
    "around": {"type": "choice", "label": "Frame around", "default": "step above",
               "options": ["step above", "all steps above", "rectangle"],
               "help": "the carving it frames: the step just above, everything above, or a rectangle you type"},
    "x": {"type": "length", "label": "Rectangle X", "default": 0, "when": {"around": ["rectangle"]}},
    "y": {"type": "length", "label": "Rectangle Y", "default": 0, "when": {"around": ["rectangle"]}},
    "width": {"type": "length", "label": "Rectangle width", "default": 150, "min": 1, "when": {"around": ["rectangle"]}},
    "height": {"type": "length", "label": "Rectangle height", "default": 100, "min": 1, "when": {"around": ["rectangle"]}},
    "margin": {"type": "length", "label": "Gap to the carving", "default": 6, "min": 0},
    "band": {"type": "length", "label": "Frame width", "default": 20, "min": 4},
    "motif": {"type": "choice", "label": "Border pattern", "default": "greek key" if "greek key" in M else M[0], "options": M},
    "corner": {"type": "choice", "label": "Corners", "default": "rosette" if "rosette" in CORNERS else CORNERS[-1],
               "options": CORNERS},
    "lines": {"type": "choice", "label": "Edge lines", "default": "both", "options": ["both", "inner", "outer", "none"]},
    "scale": {"type": "percent", "label": "Repeat size", "default": 100, "min": 40, "max": 250,
              "help": "bigger = fewer, longer repeats; always a whole number per side"},
    "cornerSize": {"type": "percent", "label": "Corner size", "default": 100, "min": 50, "max": 250,
                   "help": "% of the frame width. Over 100 spreads the corner along the sides.", "when": {"corner": ORNATE}},
    "cut": {"type": "choice", "label": "Cut", "default": "V-carve", "options": ["V-carve", "engrave"],
            "help": "V-carve: the depth follows the stroke width. engrave: one depth along the center lines."},
    "angle": {"type": "angle", "label": "V-bit angle", "default": 0, "min": 0, "max": 175, "help": "0 = the tool's angle"},
    "maxDepth": {"type": "length", "label": "Max depth", "default": 3, "min": 0.05, "when": VC},
    "grooveDepth": {"type": "length", "label": "Engrave depth", "default": 0.6, "min": 0.01, "when": {"cut": ["engrave"]}},
    "weight": {"type": "length", "label": "Stroke weight", "default": 0, "min": 0, "help": "0 = auto (about 7% of the pattern height)",
               "when": VC},
    "lineWeight": {"type": "length", "label": "Edge line weight", "default": 0, "min": 0, "help": "0 = auto",
                   "when": {"lines": ["both", "inner", "outer"]}},
    "ornWeight": {"type": "percent", "label": "Ornament weight", "default": 100, "min": 50, "max": 200,
                  "help": "heavier or lighter corner ornaments and scrolls", "when": {"corner": ORNATE}},
    "tipDia": {"type": "length", "label": "V-bit tip width", "default": 0, "min": 0, "help": "The flat on the V-bit's tip. 0 for a sharp tip."},
    "passDepth": {"type": "length", "label": "Depth per pass", "default": 0, "min": 0, "help": "0 = one pass"},
    "res": {"type": "length", "label": "Path detail", "default": 0.1, "min": 0.02, "help": "Smaller = finer and slower."},
    "feed": {"type": "feed", "label": "Feed", "default": 1500, "min": 1},
    "plunge": {"type": "feed", "label": "Plunge feed", "default": 500, "min": 1},
}


def area(p, ctx):
    if p["around"] == "rectangle":
        return p["x"], p["y"], p["x"] + p["width"], p["y"] + p["height"]
    if not ctx.prev:
        raise ParamError("there is no step above to frame: add the carving first, or frame a rectangle",
                         fix={"set": {"around": "rectangle"}})
    boxes = [a["box"] for a in (ctx.prev[-1:] if p["around"] == "step above" else ctx.prev)]
    return (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))


def generate(p, ctx):
    x0, y0, x1, y1 = area(p, ctx)
    q = {k: v for k, v in p.items() if k not in ("around", "x", "y", "width", "height")}
    q.update(x0=x0, y0=y0, x1=x1, y1=y1, cut="engrave" if p["cut"] == "engrave" else "vcarve", safeZ=ctx.safe_z,
             angle=vbit_angle(p, ctx, "a carved frame"))
    r = E.call("scrollframe", q)
    return E.finish(r, ctx, E.pick(r))
