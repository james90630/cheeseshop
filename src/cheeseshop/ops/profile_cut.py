"""Profile cut: cut around one shape (circle, oval, rectangle, rounded rectangle, slot, polygon,
star), a drawing (SVG / DXF) or lettering, on the outside, the inside or on the line.

The simple shapes are drawn here as one closed outline and handed to the shape-cutout engine
(profile.shape) as if they had come from a file, so every shape gets the same tool-side offsets,
ramped passes and holding tabs."""
import math
from ..core.schema import ParamError
from . import profile_shape as PS

META = {"id": "profile.cut", "name": "Profile cut", "category": "Profiles",
        "blurb": "Cut out or around a shape: circle, oval, rectangle, star, drawing",
        "description": "Cuts around one shape: a circle, oval, rectangle, rounded rectangle, slot, "
                       "polygon or star of the size you set, or every closed outline in an SVG / DXF "
                       "drawing, or lettering. Outside = the shape is the part; inside = the shape is "
                       "a hole. Each pass ramps down along the outline, and holding tabs on the last "
                       "passes keep the part in the sheet."}

DRAWING, LETTERING = "drawing (SVG / DXF)", "lettering"
SHAPES = ["rectangle", "rounded rectangle", "circle", "oval", "slot", "polygon", "star", DRAWING, LETTERING]
_W = {"shape": ["rectangle", "rounded rectangle", "oval", "slot"]}

PARAMS = {
    "shape": {"type": "choice", "label": "Shape", "default": "rectangle", "options": SHAPES,
              "help": "a shape of the size below, every closed outline in a drawing, or lettering"},
    "diameter": {"type": "length", "label": "Diameter", "default": 50, "min": 0.01, "when": {"shape": ["circle"]}},
    "across": {"type": "length", "label": "Across corners", "default": 60, "min": 0.01,
               "when": {"shape": ["polygon", "star"]}, "help": "the diameter of the circle through the corners (points)"},
    "size_x": {"type": "length", "label": "Width (X)", "default": 80, "min": 0.01, "when": _W},
    "size_y": {"type": "length", "label": "Height (Y)", "default": 50, "min": 0.01, "when": _W},
    "corner_r": {"type": "length", "label": "Corner radius", "default": 6, "min": 0,
               "when": {"shape": ["rounded rectangle"]}},
    "poly_sides": {"type": "int", "label": "Sides", "default": 6, "min": 3, "max": 64, "when": {"shape": ["polygon"]}},
    "points": {"type": "int", "label": "Points", "default": 5, "min": 3, "max": 64, "when": {"shape": ["star"]}},
    "inner": {"type": "percent", "label": "Inner size", "default": 45, "min": 5, "max": 95,
              "when": {"shape": ["star"]}, "help": "the inner corners, as % of Across corners"},
}

# then the shape cutout's own fields: placement, tool side, depth, ramps and tabs; its file and
# lettering fields show under this op's Shape instead of its Source
_SRC = {"file": DRAWING, "lettering": LETTERING}
for _k, _v in PS.PARAMS.items():
    if _k == "source":
        continue
    assert _k not in PARAMS, f"profile.cut: field {_k} is also a shape cutout field"
    _v = dict(_v)
    if "source" in _v.get("when", {}):
        w = dict(_v["when"])
        w["shape"] = [_SRC[s] for s in w.pop("source")]
        _v["when"] = w
    if _k in ("cx", "cy"):
        _v["label"] = "Centre " + _k[1].upper()
        _v["default"] = 50
    if _k == "side":
        _v["help"] = "outside = the shape is the part; inside = it is a hole; auto = outside, and holes in a drawing inside"
    if _k == "mirror":
        _v["when"] = {"shape": [DRAWING, LETTERING]}
    PARAMS[_k] = _v
_d = PARAMS.pop("diameter")   # keep the size fields together, after Shape
PARAMS = {"shape": PARAMS.pop("shape"), "diameter": _d, **PARAMS}


def _sag_n(r, full=2 * math.pi, tol=0.004):
    """Segments for an arc of radius r and angle `full`, the chord staying within tol of the curve."""
    if r <= tol:
        return 4
    return max(8, math.ceil(full / (2 * math.acos(1 - tol / r))))


def outline(p):
    """The shape as one closed outline (anticlockwise), centred on the origin, unrotated."""
    s = p["shape"]
    if s == "circle":
        r = p["diameter"] / 2
        n = _sag_n(r)
        return [(r * math.cos(2 * math.pi * k / n), r * math.sin(2 * math.pi * k / n)) for k in range(n)]
    if s == "oval":
        a, b = p["size_x"] / 2, p["size_y"] / 2
        n = _sag_n(max(a, b) ** 2 / max(1e-9, min(a, b)))   # the tightest radius of curvature sets the count
        n = min(max(n, 96), 4000)
        return [(a * math.cos(2 * math.pi * k / n), b * math.sin(2 * math.pi * k / n)) for k in range(n)]
    if s in ("rectangle", "rounded rectangle", "slot"):
        w, h = p["size_x"], p["size_y"]
        rc = 0.0 if s == "rectangle" else min(w, h) / 2 if s == "slot" else min(p["corner_r"], w / 2, h / 2)
        if s == "rounded rectangle" and p["corner_r"] > min(w, h) / 2 + 1e-9:
            raise ParamError(f"corner radius {p['corner_r']:g} is more than half the {min(w, h):g} side",
                             fix={"set": {"corner_r": min(w, h) / 2}})
        x0, y0, x1, y1 = -w / 2, -h / 2, w / 2, h / 2
        if rc < 1e-9:
            return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
        pts, n = [], _sag_n(rc, math.pi / 2)
        for cx, cy, a0 in ((x1 - rc, y0 + rc, -90), (x1 - rc, y1 - rc, 0), (x0 + rc, y1 - rc, 90), (x0 + rc, y0 + rc, 180)):
            for k in range(n + 1):
                a = math.radians(a0 + 90 * k / n)
                pts.append((cx + rc * math.cos(a), cy + rc * math.sin(a)))
        out = [pts[0]]   # a slot's straight sides can have no length: drop repeated points
        for q in pts[1:]:
            if math.dist(q, out[-1]) > 1e-9:
                out.append(q)
        if math.dist(out[0], out[-1]) < 1e-9:
            out.pop()
        return out
    if s == "polygon":
        n, r = p["poly_sides"], p["across"] / 2
        a0 = -math.pi / 2 + math.pi / n   # a flat side at the bottom
        return [(r * math.cos(a0 + 2 * math.pi * k / n), r * math.sin(a0 + 2 * math.pi * k / n)) for k in range(n)]
    if s == "star":
        n, r = p["points"], p["across"] / 2
        ri = r * p["inner"] / 100
        return [((r if k % 2 == 0 else ri) * math.cos(math.pi / 2 + math.pi * k / n),
                 (r if k % 2 == 0 else ri) * math.sin(math.pi / 2 + math.pi * k / n)) for k in range(2 * n)]
    raise ParamError(f"unknown shape '{s}'")


def generate(p, ctx):
    s = p["shape"]
    if s in (DRAWING, LETTERING):
        return PS.generate({**p, "source": "file" if s == DRAWING else "lettering"}, ctx)
    # the shape, rotated about its centre and moved onto it; the cutout engine then centres the
    # outline's box on (cx, cy), so it gets that box's centre and the outline stays where it is
    t = math.radians(p["rotate"])
    ct, st = math.cos(t), math.sin(t)
    pts = [(p["cx"] + x * ct - y * st, p["cy"] + x * st + y * ct) for x, y in outline(p)]
    xs, ys = [q[0] for q in pts], [q[1] for q in pts]
    size = {"circle": f"{p['diameter']:g}", "polygon": f"{p['poly_sides']}-sided {p['across']:g}",
            "star": f"{p['points']}-point {p['across']:g}"}.get(s, f"{p['size_x']:g} x {p['size_y']:g}")
    shapes = {"paths": [{"pts": [[round(x, 6), round(y, 6)] for x, y in pts], "closed": True}], "groove": False}
    q = {**p, "source": "file", "file": {"name": f"the {size} {s}", "text": s, "shapes": shapes},
         "cx": (min(xs) + max(xs)) / 2, "cy": (min(ys) + max(ys)) / 2,
         "fitWidth": 0, "fitHeight": 0, "rotate": 0, "mirror": False}
    return PS.generate(q, ctx)
