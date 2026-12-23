"""Lettering: text in any of about 2,000 open-licensed fonts (script, calligraphy, blackletter,
serif, sans, display, handwriting, many writing systems), single-line engraving fonts, or your
own TTF / OTF, straight or following a circle, ellipse, rounded rectangle, polygon, wave or a
line from your own SVG / DXF.

Outline fonts are V-carved (deep in the wide strokes, rising to a point in the hairlines and
serifs, which is what makes script and calligraphy faces look cut by hand); single-line fonts
are engraved on the line. The text is shaped and laid out in JavaScript (adapters/lettering.js)
and carved by V-Carve Studio's engine, like the V-carve op."""
from ..core.schema import ParamError
from . import _engine as E
from . import _lettering as L
from .vcarve_design import vbit_angle

META = {"id": "text.lettering", "name": "Lettering", "category": "Engraving",
        "blurb": "Engrave or carve text in any font",
        "description": "Text in a big library of fonts: script and calligraphy faces, blackletter, serif, "
                       "sans, display and handwriting, many writing systems, single-line engraving fonts, "
                       "or your own TTF / OTF. Kerning, ligatures and the font's swashes and alternates. "
                       "Straight, or round a circle, ellipse, rectangle or polygon, along a wave or your "
                       "own line. Outline fonts are V-carved, single-line fonts engraved."}

PARAMS = {
    **L.fields(),
    "cx": {"type": "length", "label": "Centre X", "default": 100},
    "cy": {"type": "length", "label": "Centre Y", "default": 100},
    "rotate": {"type": "angle", "label": "Rotate", "default": 0},
    "mirror": {"type": "bool", "label": "Mirror", "default": False, "help": "for carving the back of glass or a stamp"},
    "mode": {"type": "choice", "label": "Cut", "default": "auto", "options": ["auto", "vcarve", "engrave"],
             "help": "auto: outline fonts V-carved, single-line fonts engraved on the line; "
                     "engrave on an outline font traces the letters' outlines"},
    "angle": {"type": "angle", "label": "V-bit angle", "default": 0, "min": 0, "max": 175, "help": "0 = the tool's angle"},
    "tipDia": {"type": "length", "label": "Tip flat Ø", "default": 0, "min": 0},
    "maxDepth": {"type": "length", "label": "Max depth", "default": 4, "min": 0.05,
                 "help": "wide strokes stop here (flat floor); narrow ones are shallower"},
    "passDepth": {"type": "length", "label": "Depth per pass", "default": 0, "min": 0, "help": "0 = one pass"},
    "grooveDepth": {"type": "length", "label": "Line engrave depth", "default": 0.5, "min": 0.01,
                    "help": "single-line fonts and engraved outlines"},
    "flatClear": {"type": "bool", "label": "Clear flat areas", "default": False},
    "clearStepover": {"type": "percent", "label": "Clearing stepover", "default": 10, "min": 1, "max": 90,
                      "when": {"flatClear": [True]}},
    "res": {"type": "length", "label": "Path resolution", "default": 0.05, "min": 0.01,
            "help": "finer keeps hairlines and swash tips crisp; coarser runs faster"},
    "feed": {"type": "feed", "label": "Feed", "default": 1200, "min": 1},
    "plunge": {"type": "feed", "label": "Plunge feed", "default": 400, "min": 1},
}

# show what applies: engraving runs the bit along lines at the line engrave depth, so the V-carve
# settings (tip flat, max depth, clearing) are not used then
VCARVING = {"mode": ["auto", "vcarve"]}
for _k in ("tipDia", "maxDepth", "flatClear"):
    PARAMS[_k] = {**PARAMS[_k], "when": VCARVING}
PARAMS["clearStepover"] = {**PARAMS["clearStepover"], "when": {**VCARVING, "flatClear": [True]}}


VKEYS = ("mode", "tipDia", "maxDepth", "passDepth", "grooveDepth", "flatClear", "clearStepover", "feed", "plunge")


def generate(p, ctx):
    single = p["font"].get("src") == "single"
    engraving = p["mode"] == "engrave" or (p["mode"] == "auto" and single)
    if single and p["mode"] == "vcarve":
        raise ParamError("a single-line font has no outlines to V-carve: set Cut to auto or engrave, "
                         "or pick an outline font", fix={"set": {"mode": "auto"}})
    a = p["angle"] or ctx.tool.angle
    if not a:
        if not engraving:
            vbit_angle(p, ctx, "carved lettering")   # says so, with the button that puts a V-bit in
        a = 90   # engraving on the line: the angle only sizes the width warning
    if engraving and ctx.tool.kind in ("flat", "drill") and ctx.tool.diameter > p["height"] / 8:
        ctx.warn(f"T{ctx.tool.number} cuts a line {ctx.tool.diameter:g} wide, too fat for letters {p['height']:g} high: "
                 "a V-bit engraves them fine", {"bit": "v60"})
    q = L.engine_params(p, res=p["res"])
    q.update({k: p[k] for k in VKEYS})
    q.update(file="", fitWidth=0, angle=a, res=p["res"], safeZ=ctx.safe_z,
             toolDia=ctx.tool.diameter if ctx.tool.kind == "vbit" else 0)
    r = E.call("vcarve", q, [("font not loaded", {"set": {"font": {"src": "single", "id": "hershey_script_1"}}})])
    return E.finish(r, ctx, E.pick(r))
