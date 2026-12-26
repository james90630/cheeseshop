from ..core.schema import ParamError
from .drill import PARAMS as DRILL, drill_at, shortest

META = {"id": "drill.grid", "name": "Drill grid", "category": "Holes",
        "blurb": "Holes in rows and columns",
        "description": "Holes in rows and columns inside an area. The bit goes back and forth so it never travels "
                       "back across the work. Drills like Drill holes, with pecking and a pause if you want them."}

ROUTES = ["rows", "columns", "shortest path"]

PARAMS = {
    "x": {"type": "length", "label": "Area corner X", "default": 0},
    "y": {"type": "length", "label": "Area corner Y", "default": 0},
    "width": {"type": "length", "label": "Area width (X)", "default": 100, "min": 0.01},
    "length": {"type": "length", "label": "Area length (Y)", "default": 100, "min": 0.01},
    "spacing_x": {"type": "length", "label": "Spacing X", "default": 20, "min": 0.01},
    "spacing_y": {"type": "length", "label": "Spacing Y", "default": 20, "min": 0.01},
    "margin": {"type": "length", "label": "Edge margin", "default": 10, "min": 0,
               "help": "no hole center closer than this to the area edge"},
    "align": {"type": "choice", "label": "Grid", "default": "centred", "options": ["centred", "from corner"],
              "help": "centered spreads the leftover evenly on both sides"},
    **{k: v for k, v in DRILL.items() if k not in ("points", "order")},
    # its own key, not Drill holes' "order": a remembered "as listed" from before can't break a job
    "route": {"type": "choice", "label": "Drill order", "default": "rows", "options": ROUTES,
              "help": "rows: back and forth along X. columns: back and forth along Y."},
}


def _axis(lo, span, margin, step, centred):
    usable = span - 2 * margin
    if usable < -1e-9:
        raise ParamError("the margins are larger than the area")
    n = int(usable / step + 1e-9)
    start = lo + margin + ((usable - n * step) / 2 if centred else 0)
    return [start + step * k for k in range(n + 1)]


def _serpentine(outer, inner):
    """(outer, inner) pairs, every other line of inner reversed."""
    out = []
    for k, a in enumerate(outer):
        out += [(a, b) for b in (reversed(inner) if k % 2 else inner)]
    return out


def generate(p, ctx):
    centred = p["align"] == "centred"
    xs = _axis(p["x"], p["width"], p["margin"], p["spacing_x"], centred)
    ys = _axis(p["y"], p["length"], p["margin"], p["spacing_y"], centred)
    if p["route"] == "columns":
        pts = _serpentine(xs, ys)
    else:
        pts = [(x, y) for y, x in _serpentine(ys, xs)]
        if p["route"] == "shortest path":
            pts = shortest(pts)
    return drill_at(p, ctx, pts)
