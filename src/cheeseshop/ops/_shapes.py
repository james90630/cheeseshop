"""The shape a step works on, as Profile cut picks it: a circle, oval, rectangle, rounded rectangle,
slot, polygon or star of a set size, every closed outline in an SVG / DXF, or lettering.

SHAPE_FIELDS go into an op's PARAMS; query(p) turns a step's settings into what the JavaScript
shape engines (pocket, offsets, profilecut) take: the outline handed over as a drawing, or the
file / lettering with its placement. paths_query(paths) hands over outlines an op drew itself."""
import math
from . import profile_cut as PC
from . import _lettering as LT

# Profile cut's fields that say how to cut, not what: left out here
_CUT = {"side", "depth", "stepdown", "feed", "plunge", "direction", "ramp_angle", "tabs", "tab_spacing", "tab_width",
        "tab_height", "tab_holes", "through", "breakthrough", "finish", "lead", "dogbone"}
SHAPE_FIELDS = {k: dict(v) for k, v in PC.PARAMS.items() if k not in _CUT}
DRAWING, LETTERING = PC.DRAWING, PC.LETTERING


def size_text(p):
    s = p["shape"]
    if s in (DRAWING, LETTERING):
        return s
    size = {"circle": f"{p['diameter']:g}", "polygon": f"{p['poly_sides']}-sided {p['across']:g}",
            "star": f"{p['points']}-point {p['across']:g}"}.get(s, f"{p['size_x']:g} x {p['size_y']:g}")
    return f"the {size} {s}"


def paths_query(paths, name="the shape"):
    """Outlines (lists of (x, y), closed) handed to an engine where they are: the engine centres
    the box of the shapes on cx, cy, so it gets that box's centre."""
    xs = [x for pts in paths for x, _ in pts]
    ys = [y for pts in paths for _, y in pts]
    shapes = {"paths": [{"pts": [[round(x, 6), round(y, 6)] for x, y in pts], "closed": True} for pts in paths], "groove": False}
    return {"source": "file", "file": {"name": name, "text": name, "shapes": shapes},
            "cx": (min(xs) + max(xs)) / 2, "cy": (min(ys) + max(ys)) / 2,
            "fitWidth": 0, "fitHeight": 0, "rotate": 0, "mirror": False}


def query(p):
    s = p["shape"]
    if s == DRAWING:
        return {k: p[k] for k in ("file", "cx", "cy", "fitWidth", "fitHeight", "rotate", "mirror")} | {"source": "file"}
    if s == LETTERING:
        q = {"source": "lettering", "file": "", "cx": p["cx"], "cy": p["cy"], "fitWidth": 0, "fitHeight": 0,
             "rotate": p["rotate"], "mirror": p["mirror"]}
        q.update(LT.engine_params(p))
        return q
    t = math.radians(p["rotate"])
    ct, st = math.cos(t), math.sin(t)
    pts = [(p["cx"] + x * ct - y * st, p["cy"] + x * st + y * ct) for x, y in PC.outline(p)]
    return paths_query([pts], size_text(p))
