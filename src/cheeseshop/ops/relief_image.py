from ..core.schema import ParamError
from . import _engine as E

META = {"id": "relief.image", "name": "Image relief", "category": "Surfacing",
        "blurb": "Carve a picture as a 3D relief",
        "description": "Carves a picture in 3D: light parts high, dark parts deep (Invert swaps them). Use one step to "
                       "rough it with a flat end mill and one to finish it with a ball nose, flat or V-bit, each with "
                       "its own bit."}

PARAMS = {
    "image": {"type": "image", "label": "Picture", "default": "", "help": "PNG, JPG... kept in the job as greyscale"},
    "x": {"type": "length", "label": "Origin X", "default": 0, "help": "where the picture's origin goes"},
    "y": {"type": "length", "label": "Origin Y", "default": 0},
    "origin": {"type": "choice", "label": "Picture origin", "default": "bottom-left", "options": ["bottom-left", "centre"]},
    "width": {"type": "length", "label": "Width (X)", "default": 150, "min": 1, "help": "height follows the picture"},
    "depth": {"type": "length", "label": "Carve depth", "default": 6, "min": 0.05},
    "res": {"type": "length", "label": "Path detail", "default": 0.2, "min": 0.02, "help": "Smaller = finer and slower."},
    "invert": {"type": "bool", "label": "Invert", "default": False, "help": "on: dark = high"},
    "denoise": {"type": "percent", "label": "Denoise", "default": 60, "min": 0, "max": 100, "help": "0 = off"},
    "tone": {"type": "percent", "label": "Tone", "default": 50, "min": 0, "max": 100, "help": "Evens out light and dark so the carving uses its full depth. 0 = off."},
    "detail": {"type": "percent", "label": "Detail", "default": 25, "min": 0, "max": 100, "help": "Sharpens edges and texture. 0 = off."},
    "relief": {"type": "percent", "label": "Relief", "default": 50, "min": 0, "max": 100, "help": "Flattens big shapes and lifts fine detail, for a carved-panel look. 0 = off."},
    "toolSmooth": {"type": "percent", "label": "Tool smooth", "default": 60, "min": 0, "max": 100, "help": "Smooths away detail finer than the finishing bit can cut. 0 = off."},
    "gamma": {"type": "number", "label": "Mid-tones (gamma)", "default": 1, "min": 0.2, "max": 4, "help": "1 = as the picture is. Over 1 carves the middle tones deeper; under 1 keeps them higher."},
    "terraces": {"type": "int", "label": "Terraces", "default": 0, "min": 0, "max": 64, "help": "0 = smooth"},
    "pass": {"type": "choice", "label": "This step", "default": "finishing", "options": ["roughing", "finishing"]},
    "finType": {"type": "choice", "label": "Finishing bit", "default": "tool", "options": ["tool", "ball", "flat", "vbit"],
                "help": "tool = the type of this step's bit (Tools tab)."},
    "finAngle": {"type": "angle", "label": "V-bit angle", "default": 0, "min": 0, "max": 179, "help": "0 = the tool's angle"},
    "finishBit": {"type": "length", "label": "Finishing bit Ø", "default": 3.175, "min": 0.1,
                  "help": "Size of the bit that will finish the carving. A roughing step plans for it; a finishing step uses its own bit."},
    "fStep": {"type": "percent", "label": "Finish stepover", "default": 10, "min": 1, "max": 100},
    "fDir": {"type": "choice", "label": "Finish raster", "default": "x", "options": ["x", "y", "xy"]},
    "fFeed": {"type": "feed", "label": "Finish feed", "default": 2000, "min": 1},
    "fPlunge": {"type": "feed", "label": "Finish plunge", "default": 500, "min": 1},
    "rStep": {"type": "percent", "label": "Rough stepover", "default": 40, "min": 5, "max": 90},
    "rDown": {"type": "length", "label": "Rough depth per pass", "default": 1.5, "min": 0.05},
    "rAllow": {"type": "length", "label": "Rough allowance", "default": 0.4, "min": 0},
    "rFeed": {"type": "feed", "label": "Rough feed", "default": 1500, "min": 1},
    "rPlunge": {"type": "feed", "label": "Rough plunge", "default": 400, "min": 1},
}


FIN, ROUGH = {"pass": ["finishing"]}, {"pass": ["roughing"]}
WHEN = {"finType": FIN, "finAngle": {"pass": ["finishing"], "finType": ["vbit", "tool"]}, "finishBit": ROUGH, "fStep": FIN,
        "fDir": FIN, "fFeed": FIN, "fPlunge": FIN, "rStep": ROUGH, "rDown": ROUGH, "rAllow": ROUGH, "rFeed": ROUGH, "rPlunge": ROUGH}
for _k, _w in WHEN.items():
    PARAMS[_k]["when"] = _w


def generate(p, ctx):
    if not p["image"]:
        raise ParamError("load a picture to carve", fix={"load": "image"})
    rough = p["pass"] == "roughing"
    d = ctx.tool.diameter
    q = {k: p[k] for k in PARAMS if k not in ("x", "y", "origin", "pass", "finishBit")}
    kind = p["finType"] if p["finType"] != "tool" else {"vbit": "vbit", "ball": "ball"}.get(ctx.tool.kind, "flat")
    angle = p["finAngle"] or ctx.tool.angle or 60
    q.update(origin="centre" if p["origin"] == "centre" else "bl", file="rough" if rough else "finish",
             roughDia=d, finDia=p["finishBit"] if rough else d, safeZ=ctx.safe_z, finType=kind, finAngle=angle)
    if rough and ctx.tool.kind != "flat":
        ctx.warn("Roughing needs a flat end mill", {"bit": "flat-1/4"})
    r = E.call("imagecarve", q)
    return E.finish(r, ctx, E.pick(r), p["x"], p["y"])
