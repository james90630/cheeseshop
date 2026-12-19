from ..core.ir import Toolpath
from . import _through

META = {"id": "drill.points", "name": "Drill holes", "category": "Holes",
        "blurb": "Drill at a list of points",
        "description": "Straight or peck drilling at a list of points. "
                       "Cycles are expanded into G0/G1, so it runs on GRBL too."}

PARAMS = {
    "points": {"type": "points", "label": "Hole locations", "default": "10,10; 50,10; 90,10",
               "help": "x,y pairs separated by ; or new lines"},
    **_through.FIELDS,
    "depth": _through.depth_hidden_when_through(
        {"type": "length", "label": "Total depth", "default": 10, "min": 0.001,
         "help": "full hole depth below the stock top; Peck depth is each bite"}),
    "peck": {"type": "length", "label": "Peck depth", "default": 0, "min": 0,
             "help": "0 = no pecking"},
    "retract": {"type": "length", "label": "Retract height", "default": 2, "min": 0.1,
                "help": "above stock top, between pecks"},
    "dwell": {"type": "time", "label": "Dwell at bottom", "default": 0, "min": 0},
    "feed": {"type": "feed", "label": "Plunge feed", "default": 150, "min": 1},
    "travel": {"type": "choice", "label": "Travel between holes", "default": "safe Z", "options": ["safe Z", "retract height"],
               "help": "retract height is quicker - only if no clamps or screws stand above the work"},
    "order": {"type": "choice", "label": "Drill order", "default": "shortest path", "options": ["shortest path", "as listed"]},
}


def generate(p, ctx):
    pts = p["points"] if p["order"] == "as listed" else shortest(p["points"])
    return drill_at(p, ctx, pts)


def shortest(pts):
    """A short tour: nearest neighbour from the hole nearest the origin, then 2-opt (reverse any
    stretch that shortens the route) - crossings in the travel are removed."""
    pts = list(pts)
    if len(pts) < 3:
        return pts
    import math
    d = math.dist
    left = pts[:]
    cur = min(left, key=lambda q: d(q, (0, 0)))
    tour = [cur]
    left.remove(cur)
    while left:
        cur = min(left, key=lambda q: d(q, cur))
        tour.append(cur)
        left.remove(cur)
    if len(tour) <= 400:
        better = True
        while better:
            better = False
            for i in range(1, len(tour) - 1):
                for j in range(i + 1, len(tour)):
                    a, b, c = tour[i - 1], tour[i], tour[j]
                    e = tour[j + 1] if j + 1 < len(tour) else None
                    before = d(a, b) + (d(c, e) if e else 0)
                    after = d(a, c) + (d(b, e) if e else 0)
                    if after < before - 1e-9:
                        tour[i:j + 1] = reversed(tour[i:j + 1])
                        better = True
    return tour


def drill_at(p, ctx, points):
    """Drill every (x, y) in order with p's depth, peck, retract, dwell and feed."""
    _through.note(p, ctx)
    tp = Toolpath()
    top, bottom = ctx.top, ctx.top - p["depth"]
    rz = top + p["retract"]
    low = p.get("travel") == "retract height"
    tp.rapid(z=ctx.safe_z)
    for k, (x, y) in enumerate(points):
        tp.rapid(z=rz if low and k else ctx.safe_z)   # hop between holes at the retract height
        tp.rapid(x, y)
        tp.rapid(z=min(rz, top + ctx.clearance))   # feed only the last clearance stretch
        if p["peck"] <= 0:
            tp.feed(z=bottom, f=p["feed"])
        else:
            cur = top
            while cur > bottom + 1e-9:
                tgt = max(bottom, cur - p["peck"])
                if cur < top:
                    tp.rapid(z=min(rz, cur + 0.5))
                tp.feed(z=tgt, f=p["feed"])
                cur = tgt
                if cur > bottom + 1e-9:
                    tp.rapid(z=rz)
        tp.dwell(p["dwell"])
        tp.rapid(z=rz)
    tp.rapid(z=ctx.safe_z)
    return tp
