import math
from . import drill
from ..core.schema import ParamError

META = {"id": "drill.boltcircle", "name": "Bolt circle", "category": "Holes",
        "blurb": "Evenly spaced holes on a circle",
        "description": "Evenly spaced holes on a circle. The first hole is at the start angle: 0° is to the right, "
                       "and angles go counterclockwise."}

PARAMS = {
    "cx": {"type": "length", "label": "Center X", "default": 50},
    "cy": {"type": "length", "label": "Center Y", "default": 50},
    "circle": {"type": "length", "label": "Circle Ø", "default": 60, "min": 0.01},
    "count": {"type": "int", "label": "Holes", "default": 6, "min": 1, "max": 360},
    "start": {"type": "angle", "label": "Start angle", "default": 0},
    "span": {"type": "angle", "label": "Span", "default": 360, "min": 0.01, "max": 360,
             "help": "360 = full circle; less = holes from start to start+span"},
    **{k: v for k, v in drill.PARAMS.items() if k != "points"},
}


def points(p):
    n, span = p["count"], p["span"]
    full = span >= 360 - 1e-9
    if n == 1:
        steps = [0.0]
    else:
        # full circle: n gaps (last hole is not on top of the first); arc: n-1 gaps, both ends drilled
        d = span / n if full else span / (n - 1)
        steps = [d * k for k in range(n)]
    R = p["circle"] / 2
    return [(p["cx"] + R * math.cos(math.radians(p["start"] + s)),
             p["cy"] + R * math.sin(math.radians(p["start"] + s))) for s in steps]


def generate(p, ctx):
    return drill.generate({**p, "points": points(p)}, ctx)
