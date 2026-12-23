from dataclasses import replace
from ..core.ir import Toolpath
from ..core.schema import ParamError
from . import pocket_circle
from . import _common as c

META = {"id": "pocket.counterbore", "name": "Counterbore", "category": "Holes",
        "blurb": "Screw-head recess plus through hole",
        "description": "Counterbore plus through hole at each point, with one end mill. "
                       "Defaults fit an M6 socket head cap screw. Both diameters must be "
                       "larger than the tool."}

PARAMS = {
    "points": {"type": "points", "label": "Hole centers", "default": "20,20; 60,20",
               "help": "x,y pairs separated by ;"},
    "cb_dia": {"type": "length", "label": "Counterbore dia", "default": 11, "min": 0.01},
    "cb_depth": {"type": "length", "label": "Counterbore depth", "default": 6.5, "min": 0.001},
    "hole_dia": {"type": "length", "label": "Hole dia", "default": 6.6, "min": 0.01},
    "hole_depth": {"type": "length", "label": "Total depth", "default": 15, "min": 0.001,
                   "help": "from stock top"},
    "stepdown": {"type": "length", "label": "Max stepdown", "default": 1.5, "min": 0.01},
    "pattern": pocket_circle.PARAMS["pattern"],
    **c.stepover(40, 90),
    **c.feeds(600, 200),
    **c.DIRECTION,
    **c.entry("plunge", "helix"),
    **c.RAMP,
    **c.FINISH,
}


def generate(p, ctx):
    if p["hole_dia"] >= p["cb_dia"]:
        raise ParamError("the hole must be smaller than the counterbore round it", fix={"set": {"hole_dia": round(p["cb_dia"] * 0.6, 3)}})
    if p["hole_depth"] <= p["cb_depth"]:
        raise ParamError("the hole must go deeper than the counterbore", fix={"set": {"hole_depth": round(p["cb_depth"] * 2, 3)}})
    common = {k: p[k] for k in ("stepdown", "pattern", "stepover", "feed", "plunge",
                                "direction", "entry", "ramp_angle", "finish")}
    tp = Toolpath()
    floor = replace(ctx, top=ctx.top - p["cb_depth"])
    for x, y in p["points"]:
        tp.extend(pocket_circle.generate({**common, "cx": x, "cy": y, "diameter": p["cb_dia"],
                                          "depth": p["cb_depth"]}, ctx))
        tp.extend(pocket_circle.generate({**common, "cx": x, "cy": y, "diameter": p["hole_dia"],
                                          "depth": p["hole_depth"] - p["cb_depth"]}, floor))
        tp.rapid(z=ctx.safe_z)
    return tp
