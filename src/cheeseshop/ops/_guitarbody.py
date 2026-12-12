"""Guitar body in 3D for guitar.py: your own body outline from an SVG or DXF, the shaped top and
back (carved arch, edge round-overs, arm bevel, belly cut) and a relief carved into the face from
a picture or an STL.

Instrument coordinates as in _guitar.py: u along the neck from the nut toward the bridge, v across
it, + = bass side. Heights are above the body's back for the top and above its top for the back
(each face is cut from its own side), T = uncut."""
from __future__ import annotations
import base64
import bisect
import json
import math
from ..core.schema import ParamError
from . import _engine as E
from . import _guitar as G

INF = float("inf")


# ================================================================ your own outline
def _densify(pts, seg):
    out = []
    n = len(pts)
    for i in range(n):
        a, b = pts[i], pts[(i + 1) % n]
        k = max(1, math.ceil(math.dist(a, b) / seg))
        out += [(a[0] + (b[0] - a[0]) * s / k, a[1] + (b[1] - a[1]) * s / k) for s in range(k)]
    return out


def custom_outline(p, ctx, sp):
    """The body outline from the drawing in p["bodyFile"], in (u, v): turned so the neck end
    points toward the nut, scaled to Body length, its centreline crossing at the neck end put
    at the neck joint (where the heel leaves the body)."""
    q = {"file": p["bodyFile"], "cx": 0, "cy": 0, "fitWidth": 0, "fitHeight": 0, "rotate": 0, "mirror": False,
         "side": "on", "toolDia": 0}
    r = E.call("profilecut", q)
    for w in r.get("warnings", []):
        ctx.warn("body outline: " + w)
    shapes = json.loads(E.pick(r, "shapes.json")["text"])
    outer = [[tuple(v) for v in lp] for s in shapes if s["depth"] == 0 for lp in s["loops"] if len(lp) >= 3]
    if not outer:
        raise ParamError("no closed outline in the body drawing")
    outer.sort(key=lambda lp: -abs(G.area(lp)))
    loop = outer[0]
    if len(outer) > 1:
        ctx.note(f"body drawing: used its largest shape as the outline; {len(outer) - 1} other "
                 f"{'shape' if len(outer) == 2 else 'shapes'} outside it ignored")
    if any(s["depth"] for s in shapes):
        ctx.note("body drawing: shapes inside the outline are ignored (routes come from the fields)")
    # turn the drawing so its neck end is up (+Y), then u = -Y (toward the tail), v = -X (bass left)
    turn = {"up": lambda x, y: (x, y), "down": lambda x, y: (-x, -y),
            "right": lambda x, y: (-y, x), "left": lambda x, y: (y, -x)}[p["bodyNeck"]]
    uv = []
    for x, y in loop:
        X, Y = turn(x, y)
        uv.append((-Y, X if p["bodyMirror"] else -X))
    us = [a for a, _ in uv]
    L0 = max(us) - min(us)
    if L0 < 1:
        raise ParamError("the body drawing is too small")
    k = p["bodyLen"] / L0 if p["bodyLen"] > 0 else 1.0
    if not 250 <= L0 * k <= 700:
        raise ParamError(f"the body outline is {L0 * k:.0f} mm long: set Body length (a guitar body is about 400 to 500)")
    uv = [(a * k, b * k + p["bodyV"]) for a, b in uv]
    cross = sorted(G.crossings([(b, a) for a, b in uv], 0.0))
    if not cross:
        raise ParamError("the body outline doesn't cross its centreline: check Centreline shift")
    du = sp.heelStart + p["bodyJoint"] - cross[0]
    pts = [(a + du, b) for a, b in uv]
    return G.oriented(G.dedupe(_densify(pts, G.SEG)), True)


# ================================================================ distance from the edge
class EdgeField:
    """Distance (mm) from a point inside the outline to its edge. Exact within a few mm
    of the edge (nearest segment), from a 2 mm distance transform further in, where it only
    steers smooth shapes."""

    def __init__(self, out, g=2.0, near=6.0):
        self.out, self.g, self.near = out, g, near
        u0, u1 = min(q[0] for q in out) - 2 * g, max(q[0] for q in out) + 2 * g
        v0, v1 = min(q[1] for q in out) - 2 * g, max(q[1] for q in out) + 2 * g
        self.u0, self.v0 = u0, v0
        nu, nv = int((u1 - u0) / g) + 2, int((v1 - v0) / g) + 2
        self.nu, self.nv = nu, nv
        vs = [v0 + j * g for j in range(nv)]
        grid = []
        for i in range(nu):
            cs = G.crossings(out, u0 + i * g)
            grid.append([INF if bisect.bisect_left(cs, v) % 2 else 0.0 for v in vs])
        # squared distance transform (Felzenszwalb): columns, then rows, in grid cells
        for j in range(nv):
            col = _edt([grid[i][j] for i in range(nu)])
            for i in range(nu):
                grid[i][j] = col[i]
        self.d = [[max(0.0, math.sqrt(x) * g - g / 2) if x else 0.0 for x in _edt(row)] for row in grid]
        # segments by 8 mm bucket for the exact distance near the edge
        self.B = max(8.0, near + 2)
        self.buckets = {}
        n = len(out)
        for i in range(n):
            a, b = out[i], out[(i + 1) % n]
            for bu in range(int(math.floor((min(a[0], b[0]) - self.u0) / self.B)), int(math.floor((max(a[0], b[0]) - self.u0) / self.B)) + 1):
                for bv in range(int(math.floor((min(a[1], b[1]) - self.v0) / self.B)), int(math.floor((max(a[1], b[1]) - self.v0) / self.B)) + 1):
                    self.buckets.setdefault((bu, bv), []).append((a, b))

    def coarse(self, u, v):
        x, y = (u - self.u0) / self.g, (v - self.v0) / self.g
        i, j = int(x), int(y)
        if i < 0 or j < 0 or i >= self.nu - 1 or j >= self.nv - 1:
            return 0.0
        fx, fy = x - i, y - j
        r0, r1 = self.d[i], self.d[i + 1]
        return (r0[j] * (1 - fx) + r1[j] * fx) * (1 - fy) + (r0[j + 1] * (1 - fx) + r1[j + 1] * fx) * fy

    def exact(self, u, v):
        bu, bv = int(math.floor((u - self.u0) / self.B)), int(math.floor((v - self.v0) / self.B))
        best = INF
        for du in (-1, 0, 1):
            for dv in (-1, 0, 1):
                for a, b in self.buckets.get((bu + du, bv + dv), ()):
                    d = G.seg_dist((u, v), a, b)
                    if d < best:
                        best = d
        return best

    def at(self, u, v):
        """Distance of one point; -1 outside."""
        return self.row(u, [v])[0]

    def row(self, u, vs):
        """Distances for the points (u, v) of one row; -1 outside the outline."""
        cs = G.crossings(self.out, u)
        out = []
        for v in vs:
            if not bisect.bisect_left(cs, v) % 2:
                out.append(-1.0)
                continue
            d = self.coarse(u, v)
            if d < self.near:
                e = self.exact(u, v)
                d = e if e < INF else d
            out.append(d)
        return out


def _edt(f):
    """1D squared distance transform of f (0 = feature, INF = none), in cells (Felzenszwalb and
    Huttenlocher's lower envelope of parabolas)."""
    n = len(f)
    feats = [q for q in range(n) if f[q] < INF]
    if not feats:
        return [INF] * n
    v, z = [feats[0]], [-INF, INF]
    for q in feats[1:]:
        while True:
            p = v[-1]
            s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p)
            if s <= z[-2] and len(v) > 1:
                v.pop()
                z.pop()
                continue
            break
        v.append(q)
        z[-1] = s
        z.append(INF)
    d, k = [0.0] * n, 0
    for q in range(n):
        while z[k + 1] < q:
            k += 1
        p = v[k]
        d[q] = (q - p) * (q - p) + f[p]
    return d


# ================================================================ the shapes
def smooth(t):
    t = min(1.0, max(0.0, t))
    return t * t * (3 - 2 * t)


def ramp(t, knee=0.25):
    """1 at the edge (t = 0) falling straight to 0 at t = 1, the inner end rounded over `knee`:
    a flat bevel that blends into the face."""
    if t >= 1:
        return 0.0
    g = 1 - t - knee / 2 if t <= 1 - knee else (1 - t) ** 2 / (2 * knee)
    return g / (1 - knee / 2)


def taper(x, half, ends=0.35):
    """1 along the middle of a span 2 * half long, easing to 0 at its ends."""
    a = abs(x)
    if a >= half:
        return 0.0
    k = half * (1 - ends)
    return 1.0 if a <= k else 0.5 * (1 + math.cos(math.pi * (a - k) / (half - k)))


def roundover(R, d):
    return 0.0 if R <= 0 or d >= R else R - math.sqrt(max(R * R - (R - d) ** 2, 0.0))


class Shape:
    """How far the top and the back come down from the blank's faces at (u, v), given the
    distance d from the edge (0 on and outside the edge)."""

    def __init__(self, p, sp):
        self.p, self.S = p, sp.S
        self.side = 1.0 if p["contourSide"].startswith("bass") else -1.0
        # flat round the neck pocket and under the fretboard's end, so the neck sits as it should
        self.flat_u = sp.heelEnd + 20
        self.flat_v = p["heelW"] / 2 + 15

    def arch_w(self, u, v):
        """1 where the arch applies, 0 in the flat round the neck pocket."""
        du = max(0.0, u - self.flat_u)
        dv = max(0.0, abs(v) - self.flat_v)
        return smooth(math.hypot(du, dv) / 30.0)

    def top(self, u, v, d):
        p = self.p
        z = 0.0
        if p["archH"] > 0 and d < p["archW"]:
            z += p["archH"] * 0.5 * (1 + math.cos(math.pi * d / p["archW"])) * self.arch_w(u, v)
        z += roundover(p["roundT"], d)
        if p["bevelD"] > 0 and d < p["bevelW"]:
            e = taper(u - (self.S + p["bevelPos"]), p["bevelLen"] / 2) * smooth(self.side * v / 30.0)
            if e:
                z += p["bevelD"] * e * ramp(d / p["bevelW"])
        return z

    def back(self, u, v, d):
        p = self.p
        z = roundover(p["roundB"], d)
        if p["bellyD"] > 0 and d < p["bellyW"]:
            e = taper(u - (self.S + p["bellyPos"]), p["bellyLen"] / 2) * smooth(self.side * v / 30.0)
            if e:
                z += p["bellyD"] * e * ramp(d / p["bellyW"])
        return z


# ================================================================ the face relief
class Relief:
    """A picture (or an STL read top-down into one) placed on the face: depth below the shaped top
    at (u, v). Upright when the guitar is seen from the front with its neck up."""

    def __init__(self, p, sp):
        img = p["relief"]
        w, h = int(img["w"]), int(img["h"])
        raw = base64.b64decode(img["data"])
        if len(raw) != w * h:
            raise ParamError("the relief picture is damaged: load it again")
        mm = img.get("mm") or {}
        W = p["reliefW"] or float(mm.get("w") or 0)
        D = p["reliefD"] or float(mm.get("z") or 0)
        if W <= 0:
            raise ParamError("set the relief's width")
        if D <= 0:
            raise ParamError("set the relief's depth")
        self.w, self.h, self.W, self.D = w, h, W, D
        self.H = W * h / w
        self.mpx = W / w
        g = [b / 255.0 for b in raw]
        if p["reliefInv"]:
            g = [1 - x for x in g]
        for _ in range(int(p["reliefBlur"])):   # 3 x 3 box blur per pass
            g = _blur(g, w, h)
        self.g = g
        self.uc, self.vc = sp.S + p["reliefU"], p["reliefV"]
        a = math.radians(p["reliefAng"])
        self.ca, self.sa = math.cos(a), math.sin(a)
        self.edge = p["reliefEdge"]
        hw, hh = W / 2, self.H / 2
        corners = [self.to_uv(x, y) for x, y in ((-hw, -hh), (hw, -hh), (hw, hh), (-hw, hh))]
        self.box = (min(c[0] for c in corners), max(c[0] for c in corners),
                    min(c[1] for c in corners), max(c[1] for c in corners))

    def to_uv(self, x, y):
        """Picture mm (x right, y down from its centre) -> (u, v)."""
        X, Y = x * self.ca + y * self.sa, -x * self.sa + y * self.ca
        return self.uc + Y, self.vc - X

    def depth(self, u, v, d):
        if d < self.edge:
            return 0.0
        du, dv = u - self.uc, v - self.vc
        X, Y = -dv, du
        x, y = X * self.ca - Y * self.sa, X * self.sa + Y * self.ca
        px, py = (x + self.W / 2) / self.mpx - 0.5, (y + self.H / 2) / self.mpx - 0.5
        if px < -0.5 or py < -0.5 or px > self.w - 0.5 or py > self.h - 0.5:
            return 0.0
        px, py = min(max(px, 0.0), self.w - 1.0), min(max(py, 0.0), self.h - 1.0)
        i, j = min(int(px), self.w - 2), min(int(py), self.h - 2)
        fx, fy = px - i, py - j
        g, w = self.g, self.w
        a = g[j * w + i] * (1 - fx) + g[j * w + i + 1] * fx
        b = g[(j + 1) * w + i] * (1 - fx) + g[(j + 1) * w + i + 1] * fx
        return self.D * (1 - (a * (1 - fy) + b * fy))


def _blur(g, w, h):
    out = [0.0] * (w * h)
    for y in range(h):
        y0, y1 = max(0, y - 1), min(h - 1, y + 1)
        for x in range(w):
            x0, x1 = max(0, x - 1), min(w - 1, x + 1)
            s, n = 0.0, 0
            for yy in range(y0, y1 + 1):
                base = yy * w
                for xx in range(x0, x1 + 1):
                    s += g[base + xx]
                    n += 1
            out[y * w + x] = s / n
    return out


_FIELDS = {}


def edge_field(out):
    key = (len(out), out[0], out[len(out) // 2], out[-1])
    f = _FIELDS.get(key)
    if f is None:
        if len(_FIELDS) >= 4:
            _FIELDS.pop(next(iter(_FIELDS)))
        f = _FIELDS[key] = EdgeField(out)
    return f
