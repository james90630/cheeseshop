"""Pocket: any shape. Clears the inside of a circle, oval, rectangle, rounded rectangle, slot,
polygon, star, every closed outline in an SVG / DXF, or lettering; shapes inside shapes are
islands left standing. Offset rings, adaptive (light, deep) rings or trochoidal loops, dogbone / T-bone corners,
a finish pass on the walls, and rest machining after a bigger bit."""
from ..core.ir import Toolpath
from . import _common as c
from . import _pocket as PK
from . import _shapes as SH
from . import _through

META = {"id": "pocket.shape", "name": "Pocket: any shape", "category": "Pockets",
        "blurb": "Clear any shape, drawing or lettering, islands left standing",
        "description": "Clears the inside of a shape: a rectangle, rounded rectangle, circle, oval, slot, polygon or star of "
                       "the size you set, every closed outline in an SVG / DXF drawing, or lettering. Shapes inside shapes "
                       "are islands and stay. Offset rings; adaptive: a narrow middle first, then thin rings at a deep "
                       "stepdown; or trochoidal: small loops that creep along at a deep stepdown, the bit never buried. Corners can get dogbones so square parts fit; Rest clears only what a bigger bit "
                       "(an earlier step) couldn't reach."}

PARAMS = {
    **SH.SHAPE_FIELDS,
    **_through.FIELDS,
    "depth": _through.depth_hidden_when_through(c.depth(5)["depth"]),
    "stepdown": c.depth(5)["stepdown"],
    **PK.DOGBONE,
    **PK.REST,
    **PK.PATTERN,
    **c.stepover(45, 90),
    **c.feeds(1000, 300),
    **c.DIRECTION,
    **c.RAMP,
    **c.FINISH,
}
PARAMS["shape"] = dict(PARAMS["shape"], help="a shape of the size below, every closed outline in a drawing, or lettering")


def generate(p, ctx):
    _through.note(p, ctx)
    tp = Toolpath()
    PK.run(tp, ctx, SH.query(p), p, p["depth"], finish=p["finish"], dogbone=p["dogbone"], rest=p["rest"])
    return tp
