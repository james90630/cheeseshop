"""Texture fill: a decorative texture cut into the surface inside any shape (the Profile cut
shapes, a drawing, lettering), with a ball nose or V-bit.

  dimples      a hex grid of round dimples, each a short plunge (hammered: sizes and places varied)
  waves        parallel grooves whose depth rises and falls like a wave, each row shifted
  basket weave squares of short grooves, the direction changing square to square
  strokes      short tapered strokes at random angles (a hand-tooled look)

Grooves and strokes start and end tapered (the bit rises out), and everything is clipped to the
shape, the bit's centre kept a margin inside it. A seed makes the random patterns repeatable."""
import json
import math
import random
from ..core.ir import Toolpath
from ..core.schema import ParamError
from . import _common as c
from . import _engine as E
from . import _shapes as SH

META = {"id": "surface.texture", "name": "Texture fill", "category": "Surfacing",
        "blurb": "Dimples, waves, basket weave or tooled strokes inside any shape",
        "description": "Fills a shape (a rectangle, circle, any closed drawing, lettering) with a texture cut by a ball "
                       "nose or V-bit: hammered dimples, waves, basket weave or hand-tooled strokes. Good for box lids, "
                       "sign backgrounds, panels and handles. Islands in a drawing are left plain."}

PATTERNS = ["dimples", "hammered", "waves", "basket weave", "strokes"]
PARAMS = {
    **SH.SHAPE_FIELDS,
    "pattern": {"type": "choice", "label": "Texture", "default": "hammered", "options": PATTERNS},
    "spacing": {"type": "length", "label": "Spacing", "default": 8, "min": 0.5,
                "help": "between dimples, wave rows, grooves in a square, or strokes"},
    "depth": {"type": "length", "label": "Depth", "default": 1.5, "min": 0.05, "help": "the deepest point"},
    "wave": {"type": "length", "label": "Wave length", "default": 30, "min": 2, "when": {"pattern": ["waves"]}},
    "cell": {"type": "length", "label": "Square size", "default": 24, "min": 2, "when": {"pattern": ["basket weave"]}},
    "stroke": {"type": "length", "label": "Stroke length", "default": 18, "min": 1, "when": {"pattern": ["strokes"]}},
    "angle": {"type": "angle", "label": "Angle", "default": 0, "min": -180, "max": 180,
              "help": "turns the rows / squares", "when": {"pattern": ["waves", "basket weave", "dimples", "hammered"]}},
    "vary": {"type": "percent", "label": "Variation", "default": 35, "min": 0, "max": 100,
             "when": {"pattern": ["hammered", "strokes"]}, "help": "how much sizes and places wander"},
    "seed": {"type": "int", "label": "Seed", "default": 1, "min": 0, "max": 99999,
             "when": {"pattern": ["hammered", "strokes"]}, "help": "another number = another random layout"},
    "margin": {"type": "length", "label": "Margin", "default": 1, "min": 0, "help": "the bit's center stays this far inside the shape"},
    **c.feeds(1500, 400),
}
PARAMS["shape"] = dict(PARAMS["shape"], help="the area to texture: a shape of the size below, a drawing, or lettering")


def _region(p, ctx):
    q = dict(SH.query(p), offsets=[-p["margin"]] if p["margin"] > 0 else [0], climb=True)
    r = E.call("offsets", q)
    for w in r.get("warnings", []):
        ctx.warn(w)
    rings = [[tuple(v) for v in ring] for ring in json.loads(E.pick(r, "offsets.json")["text"])["sets"][0]]
    if not rings:
        raise ParamError("the margin leaves nothing of the shape to texture", fix={"set": {"margin": 0}})
    return rings, r.get("notes", "")


class Inside:
    """Even-odd point in the region's rings, with a bucket grid of edges for speed."""

    def __init__(self, rings):
        self.edges = [(a, b) for ring in rings for a, b in zip(ring, ring[1:] + ring[:1]) if a[1] != b[1]]
        ys = [v[1] for ring in rings for v in ring]
        xs = [v[0] for ring in rings for v in ring]
        self.box = (min(xs), min(ys), max(xs), max(ys))
        self.h = max(1e-6, (self.box[3] - self.box[1]) / 200)
        self.rows = {}
        for e in self.edges:
            y0, y1 = sorted((e[0][1], e[1][1]))
            for k in range(int((y0 - self.box[1]) / self.h), int((y1 - self.box[1]) / self.h) + 1):
                self.rows.setdefault(k, []).append(e)

    def __call__(self, x, y):
        if not (self.box[0] <= x <= self.box[2] and self.box[1] <= y <= self.box[3]):
            return False
        inside = False
        for (ax, ay), (bx, by) in self.rows.get(int((y - self.box[1]) / self.h), []):
            if (ay > y) != (by > y) and x < ax + (bx - ax) * (y - ay) / (by - ay):
                inside = not inside
        return inside


def _clip(line, inside, step):
    """The parts of a polyline [(x, y, z)] inside the region, resampled every `step`."""
    out, cur = [], []
    for i, ((ax, ay, az), (bx, by, bz)) in enumerate(zip(line, line[1:])):
        n = max(1, math.ceil(math.hypot(bx - ax, by - ay) / step))
        for k in range(0 if i == 0 else 1, n + 1):
            t = k / n
            q = (ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t)
            if inside(q[0], q[1]):
                cur.append(q)
            elif cur:
                out.append(cur)
                cur = []
    if cur:
        out.append(cur)
    return [s for s in out if len(s) >= 2]


def _taper(pts, top, depth, ends):
    """Depths along a stroke: down over `ends` from each end, flat between."""
    L = [0.0]
    for a, b in zip(pts, pts[1:]):
        L.append(L[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    tot = L[-1]
    e = min(ends, tot / 2)
    return [(x, y, top - depth * (min(1.0, min(s, tot - s) / e) if e > 1e-9 else 1.0)) for (x, y), s in zip(pts, L)]


def generate(p, ctx):
    rings, note = _region(p, ctx)
    inside = Inside(rings)
    x0, y0, x1, y1 = inside.box
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    big = math.hypot(x1 - x0, y1 - y0) / 2 + p["spacing"]
    th = math.radians(p.get("angle", 0))
    ct, st = math.cos(th), math.sin(th)
    rot = lambda u, v: (cx + u * ct - v * st, cy + u * st + v * ct)
    rnd = random.Random(p["seed"])
    top, D, s, pat = ctx.top, p["depth"], p["spacing"], p["pattern"]
    vary = p.get("vary", 0) / 100
    tp = Toolpath()
    tp.rapid(z=ctx.safe_z)
    lift = top + ctx.clearance
    count = 0

    def stroke(seg):
        nonlocal count
        if tp.x is None or math.hypot(tp.x - seg[0][0], tp.y - seg[0][1]) > 1e-6 or tp.z is None or tp.z < lift - 1e-9:
            tp.rapid(z=lift)
            tp.rapid(seg[0][0], seg[0][1])
        tp.feed(z=seg[0][2], f=p["plunge"])
        for x, y, z in seg[1:]:
            tp.feed(x, y, z, f=p["feed"])
        tp.rapid(z=lift)
        count += 1

    step = max(0.2, min(1.0, s / 8))
    if pat in ("dimples", "hammered"):
        rows = int(big / (s * 0.866)) + 1
        pts = []
        for j in range(-rows, rows + 1):
            for i in range(-int(big / s) - 1, int(big / s) + 2):
                u, v = (i + (0.5 if j % 2 else 0)) * s, j * s * 0.866
                d = D
                if pat == "hammered":
                    u += rnd.uniform(-1, 1) * vary * s * 0.4
                    v += rnd.uniform(-1, 1) * vary * s * 0.4
                    d = D * (1 - vary * rnd.random() * 0.6)
                x, y = rot(u, v)
                if inside(x, y):
                    pts.append((x, y, d))
        # serpentine order, row by row
        pts.sort(key=lambda q: (round((q[1] - y0) / (s * 0.8)), q[0] if round((q[1] - y0) / (s * 0.8)) % 2 == 0 else -q[0]))
        for x, y, d in pts:
            tp.rapid(z=lift)
            tp.rapid(x, y)
            tp.feed(z=top - d, f=p["plunge"])
            count += 1
        tp.rapid(z=lift)
        what = f"{count} {'hammered ' if pat == 'hammered' else ''}dimples {s:g} apart, up to {D:g} deep"
    elif pat == "waves":
        lam, flip = p["wave"], False
        for j, v in enumerate([k * s for k in range(-int(big / s) - 1, int(big / s) + 2)]):
            ph = (j % 2) * math.pi / 2
            line = []
            u = -big
            while u <= big:
                z = top - D * (0.55 + 0.45 * math.sin(2 * math.pi * u / lam + ph))
                line.append((*rot(u, v), z))
                u += step
            if flip:
                line.reverse()
            flip = not flip
            for seg in _clip(line, inside, step):
                xy = [(x, y) for x, y, _ in seg]
                tz = _taper(xy, top, D, min(s, 4))
                stroke([(x, y, max(z, tz[k][2])) for k, (x, y, z) in enumerate(seg)])
        what = f"{count} wave grooves {s:g} apart, wave length {lam:g}, up to {D:g} deep"
    elif pat == "basket weave":
        cs = p["cell"]
        n = max(1, int(cs / s))
        g = cs / n
        m = int(big / cs) + 1
        for j in range(-m, m + 1):
            for i in (range(-m, m + 1) if j % 2 == 0 else range(m, -m - 1, -1)):
                along_u = (i + j) % 2 == 0
                for k in range(n):
                    off = -cs / 2 + g * (k + 0.5)
                    a, b = (-cs / 2 + g * 0.3, off), (cs / 2 - g * 0.3, off)
                    if not along_u:
                        a, b = (a[1], a[0]), (b[1], b[0])
                    (au, av), (bu, bv) = a, b
                    line = [(*rot(i * cs + au, j * cs + av), 0.0), (*rot(i * cs + bu, j * cs + bv), 0.0)]
                    for seg in _clip(line, inside, step):
                        stroke(_taper([(x, y) for x, y, _ in seg], top, D, min(g, cs / 4)))
        what = f"basket weave: {cs:g} squares of {n} grooves, {count} grooves, {D:g} deep"
    else:   # strokes
        area = sum(abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(r, r[1:] + r[:1])) / 2) for r in rings)
        want = max(1, int(area / (s * p["stroke"] * 0.6)))
        tries, L0 = 0, p["stroke"]
        pts = []
        while len(pts) < want and tries < want * 20:
            tries += 1
            x, y = rnd.uniform(x0, x1), rnd.uniform(y0, y1)
            if inside(x, y):
                pts.append((x, y))
        pts.sort(key=lambda q: (round((q[1] - y0) / L0), q[0] if round((q[1] - y0) / L0) % 2 == 0 else -q[0]))
        for x, y in pts:
            a = rnd.uniform(0, math.pi)
            L = L0 * (1 - vary * rnd.random() * 0.6)
            d = D * (1 - vary * rnd.random() * 0.5)
            line = [(x - math.cos(a) * L / 2, y - math.sin(a) * L / 2, 0.0), (x + math.cos(a) * L / 2, y + math.sin(a) * L / 2, 0.0)]
            for seg in _clip(line, inside, step):
                stroke(_taper([(q[0], q[1]) for q in seg], top, d, L / 3))
        what = f"{count} tooled strokes about {L0:g} long, up to {D:g} deep"
    if not count:
        raise ParamError("the texture doesn't land inside the shape: smaller spacing, or a bigger shape", fix={"set": {"spacing": round(s / 2, 2)}})
    if ctx.tool.kind not in ("ball", "vbit"):
        ctx.warn("textures look best cut with a ball nose or V-bit; a flat bit leaves flat-bottomed marks")
    tp.rapid(z=ctx.safe_z)
    ctx.note((note + "; " if note else "") + what)
    return tp
