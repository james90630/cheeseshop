"""V-carve inlay: a pocket and a matching plug from one SVG or DXF drawing, cut with one V-bit.

The pocket is V-carved into the base board to the pocket depth. The plug is the mirror image,
V-carved upside down into the inlay wood with a start depth (pocket depth less the glue gap):
the background round the shapes is carved away so the plug stands up with walls that match the
pocket's. Glued in face down, it seats on its walls with the glue gap under its face and its
backing a saw-off gap above the surface. Optional flat-bit steps clear the wide floors first.

The shapes are read, placed and carved in JavaScript (V-Carve Studio's importer and engine and
the Clipper library, bundled with the V-carve engine, adapters/inlay.js). The flat-bit loops come
back as data and are ramped down here like the other ops that cut outlines (_contour.cut_loop)."""
import json
from ..core.ir import Toolpath
from ..core.schema import ParamError
from . import _engine as E
from ._contour import cut_loop
from . import _lettering as LT
from .vcarve_design import vbit_angle

PARTS = ["pocket", "plug", "pocket clearing", "plug clearing"]
V_PARTS = ["pocket", "plug"]
CLEARING = ["pocket clearing", "plug clearing"]

META = {"id": "vcarve.inlay", "name": "V-carve inlay", "category": "Engraving",
        "blurb": "Matching pocket and plug from one drawing",
        "description": "A matching pocket and plug from one drawing or text, cut with the same V-bit. Add one step for "
                       "each part: the pocket in the base board, and the mirrored plug in the inlay wood (glue it in "
                       "face down, then saw it off and plane it flush). Extra flat-bit steps can clear the wide floors first."}

PARAMS = {
    "part": {"type": "choice", "label": "Part", "default": "pocket", "options": PARTS,
             "help": "one step per part, same settings in each; clearing = a flat bit before the V-bit step"},
    "file": {"type": "file", "label": "SVG / DXF file", "default": "", "accept": ".svg,.dxf"},
    "cx": {"type": "length", "label": "Center X", "default": 100},
    "cy": {"type": "length", "label": "Center Y", "default": 100},
    "fitWidth": {"type": "length", "label": "Fit width", "default": 0, "min": 0, "help": "0 = the file's size"},
    "rotate": {"type": "angle", "label": "Rotate", "default": 0},
    "mirror": {"type": "bool", "label": "Mirror", "default": False,
               "help": "flips the design; the plug is always the mirror of the pocket"},
    "angle": {"type": "angle", "label": "V-bit angle", "default": 0, "min": 0, "max": 175,
              "help": "0 = the tool's angle; on a clearing step, the angle of the V-bit that cuts the walls"},
    "tipDia": {"type": "length", "label": "Tip flat Ø", "default": 0, "min": 0},
    "pocketDepth": {"type": "length", "label": "Pocket depth", "default": 5, "min": 0.1},
    "glueGap": {"type": "length", "label": "Glue gap", "default": 1, "min": 0,
                "help": "left under the plug's face in the wide parts of the pocket"},
    "sawGap": {"type": "length", "label": "Saw-off gap", "default": 2.5, "min": 0.1,
               "help": "how far the plug's backing stays above the surface once glued in"},
    "border": {"type": "length", "label": "Plug border", "default": 6, "min": 0.5,
               "help": "the plug's background is cleared this far round the shapes; trim the blank inside it"},
    "passDepth": {"type": "length", "label": "Depth per pass", "default": 2, "min": 0, "help": "0 = one pass"},
    "vClear": {"type": "bool", "label": "Clear flat areas", "default": True,
               "help": "the V-bit clears the wide floors too; off when a flat-bit clearing step did it"},
    "clearStepover": {"type": "percent", "label": "Clearing stepover", "default": 10, "min": 1, "max": 90,
                      "help": "% of the V-bit's width at full depth"},
    "flatStepover": {"type": "percent", "label": "Flat bit stepover", "default": 40, "min": 5, "max": 50,
                     "help": "% of the clearing bit's diameter"},
    "res": {"type": "length", "label": "Path resolution", "default": 0.1, "min": 0.01},
    "ramp_angle": {"type": "angle", "label": "Ramp angle", "default": 3, "min": 0.5, "max": 30,
                   "help": "flat bit: each pass slopes down along the loop"},
    "feed": {"type": "feed", "label": "Feed", "default": 1500, "min": 1},
    "plunge": {"type": "feed", "label": "Plunge feed", "default": 500, "min": 1},
}

# the shapes can also be lettering (Lettering fields, shown when Shapes is lettering)
_FILE_ONLY = ("file", "fitWidth")
_p, PARAMS = PARAMS, {"source": {"type": "choice", "label": "Shapes", "default": "file", "options": ["file", "lettering"],
                                 "help": "file = the SVG / DXF below; lettering = text in a font you pick"}}
for _k, _v in _p.items():
    if _k in _FILE_ONLY:
        _v["when"] = {"source": ["file"], **_v.get("when", {})}
    PARAMS[_k] = _v
    if _k == "file":
        PARAMS.update(LT.fields({"source": ["lettering"]}))


WHEN = {"border": {"part": ["plug", "plug clearing"]}, "vClear": {"part": V_PARTS},
        "clearStepover": {"part": V_PARTS, "vClear": [True]}, "flatStepover": {"part": CLEARING},
        "res": {"part": V_PARTS}, "ramp_angle": {"part": CLEARING}}
for _k, _w in WHEN.items():
    PARAMS[_k]["when"] = _w


def _angle(p, ctx):
    a = p["angle"] or (ctx.tool.angle if ctx.tool.kind == "vbit" else 0)
    if not a:
        if p["part"] in CLEARING:
            raise ParamError("set the V-bit angle here: the angle of the V-bit that cuts the walls in the other step",
                             fix={"set": {"angle": 60}})
        return vbit_angle(p, ctx, "an inlay's " + p["part"])
    return a


# show what applies: the saw-off gap is the plug's (the pocket is cut to its own depth)
PARAMS["sawGap"] = {**PARAMS["sawGap"], "when": {"part": ["plug", "plug clearing"]}}


def generate(p, ctx):
    part = p["part"]
    if part in V_PARTS and ctx.tool.kind != "vbit":
        ctx.warn(f"the {part} walls need a V-bit; T{ctx.tool.number} is not one (a flat bit belongs in a clearing step)",
                 {"bit": "v60"})
    if part in CLEARING and ctx.tool.kind == "vbit":
        ctx.warn(f"a clearing step is meant for a flat end mill; T{ctx.tool.number} is a V-bit (the {part[:-9]} step can clear on its own)",
                 {"bit": "flat-1/8"})
    keys = ("file", "cx", "cy", "fitWidth", "rotate", "mirror", "part", "tipDia", "pocketDepth", "glueGap", "sawGap",
            "border", "passDepth", "vClear", "clearStepover", "flatStepover", "res", "feed", "plunge")
    q = {k: p[k] for k in keys}
    if p["source"] == "lettering":
        q.update(LT.engine_params(p, res=p["res"]), file="", fitWidth=0)
    q.update(angle=_angle(p, ctx), safeZ=ctx.safe_z, toolDia=ctx.tool.diameter)
    if p["source"] == "file" and not p["file"]:
        raise ParamError("load an SVG or DXF drawing for the inlay, or set Shapes to lettering", fix={"load": "file"})
    r = E.call("inlay", q, [("too big to cut", {"set": {"fitWidth": 200}})])
    if part in V_PARTS:
        return E.finish(r, ctx, E.pick(r, "inlay.nc"))

    # flat bit: each loop ramped down in passes, innermost loops first, working outward
    for w in r.get("warnings", []):
        ctx.warn(w)
    if r.get("notes"):
        ctx.note(r["notes"])
    data = json.loads(E.pick(r, "clear.json")["text"])
    climb = ctx.direction == "climb"
    tp = Toolpath()
    for pts in data["loops"]:
        # loops come anticlockwise round floors and clockwise round islands: that is climb
        # milling with an M3 spindle; conventional runs them the other way
        pts = [tuple(v) for v in pts]
        pts = pts if climb else pts[::-1]
        cut_loop(tp, ctx, pts, data["depth"], p["passDepth"] or data["depth"], p["feed"], p["plunge"], p["ramp_angle"])
    if not tp.moves:
        raise ParamError("Nothing to clear: no floor here is wider than the flat bit")
    return tp
