from ..core.schema import ParamError
from . import _engine as E

META = {"id": "vcarve.design", "name": "V-carve", "category": "Engraving",
        "blurb": "V-carve a drawing or ornament",
        "description": "V-carves closed shapes along their medial axis (deep in wide parts, rising "
                       "to a point in corners) and engraves open lines. Shapes come from an SVG or "
                       "DXF file or from the built-in Victorian ornaments (frames: use Scroll frame). Optional flat-bottom "
                       "clearing where the bit bottoms out. From V-Carve Studio."}

PATTERNS = E.meta("vcarve", "patterns", [])

PARAMS = {
    "source": {"type": "choice", "label": "Shapes", "default": "file", "options": ["file", *PATTERNS],
               "help": "file = the SVG/DXF below, or a built-in ornament"},
    "file": {"type": "file", "label": "SVG / DXF file", "default": "", "accept": ".svg,.dxf"},
    "cx": {"type": "length", "label": "Centre X", "default": 100},
    "cy": {"type": "length", "label": "Centre Y", "default": 100},
    "fitWidth": {"type": "length", "label": "Fit width", "default": 0, "min": 0, "help": "0 = file / pattern size"},
    "rotate": {"type": "angle", "label": "Rotate", "default": 0},
    "mirror": {"type": "bool", "label": "Mirror", "default": False},
    "size": {"type": "length", "label": "Ornament size", "default": 100, "min": 10, "help": "built-in ornaments"},
    "weight": {"type": "number", "label": "Stroke weight", "default": 1, "min": 0.4, "max": 2.5},
    "curl": {"type": "number", "label": "Curl", "default": 1, "min": 0.5, "max": 1.6},
    "count": {"type": "int", "label": "Lobes / petals / repeats", "default": 0, "min": 0, "max": 20,
              "help": "acanthus, rosette, border; 0 = default"},
    "mode": {"type": "choice", "label": "Cut", "default": "auto", "options": ["auto", "vcarve", "engrave"],
             "help": "auto: stroke-only art is engraved on the line, filled shapes V-carved"},
    "angle": {"type": "angle", "label": "V-bit angle", "default": 0, "min": 0, "max": 175, "help": "0 = the tool's angle"},
    "tipDia": {"type": "length", "label": "Tip flat Ø", "default": 0, "min": 0},
    "maxDepth": {"type": "length", "label": "Max depth", "default": 5, "min": 0.05},
    "passDepth": {"type": "length", "label": "Depth per pass", "default": 0, "min": 0, "help": "0 = one pass"},
    "grooveDepth": {"type": "length", "label": "Line engrave depth", "default": 1, "min": 0.01},
    "flatClear": {"type": "bool", "label": "Clear flat areas", "default": False},
    "clearStepover": {"type": "percent", "label": "Clearing stepover", "default": 10, "min": 1, "max": 90},
    "res": {"type": "length", "label": "Path resolution", "default": 0.1, "min": 0.01},
    "feed": {"type": "feed", "label": "Feed", "default": 1500, "min": 1},
    "plunge": {"type": "feed", "label": "Plunge feed", "default": 500, "min": 1},
}


ORN = [x for x in PATTERNS]
WHEN = {"file": {"source": ["file"]}, "size": {"source": ORN}, "weight": {"source": ORN}, "curl": {"source": ORN},
        "count": {"source": ["acanthus", "rosette"]}, "clearStepover": {"flatClear": [True]}}
# show what applies: engraving runs the bit along the lines at the line engrave depth, so the V-carve
# settings (tip flat, max depth, clearing, resolution) are not used then
VCARVING = {"mode": ["auto", "vcarve"]}
WHEN.update({k: VCARVING for k in ("tipDia", "maxDepth", "flatClear", "res")})
WHEN["clearStepover"] = {**VCARVING, "flatClear": [True]}
for _k, _w in WHEN.items():
    PARAMS[_k]["when"] = _w


def vbit_angle(p, ctx, what="this"):
    a = p["angle"] or ctx.tool.angle
    if not a:
        raise ParamError(f"{what} is cut with a V-bit, and T{ctx.tool.number} is a {BIT_NAME.get(ctx.tool.kind, 'flat end mill')}",
                         fix={"bit": "v60"})
    return a


BIT_NAME = {"flat": "flat end mill", "ball": "ball nose", "drill": "drill"}


def generate(p, ctx):
    angle = vbit_angle(p, ctx, "a V-carve")
    if p["source"] == "file" and not p["file"]:
        raise ParamError("load an SVG or DXF drawing to carve, or pick a built-in ornament under Shapes", fix={"load": "file"})
    q = dict(p, safeZ=ctx.safe_z, toolDia=ctx.tool.diameter, angle=angle)
    r = E.call("vcarve", q, [("too big to cut", {"set": {"fitWidth": 200}})])
    return E.finish(r, ctx, E.pick(r))
