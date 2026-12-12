"""Electric guitar geometry and toolpath helpers for guitar.py.

Instrument coordinates: u runs along the neck from the nut (u = 0) toward the bridge (u = scale at
the saddle line), v runs across it, + = bass side. Each part is cut on its own blank; a Frame maps
(u, v) to machine X/Y for the face being cut (front or back, the back mirrored about the blank's
long centreline, which is the axis the blank is flipped over).

The body and headstock outlines are original shapes; the fitting dimensions follow the common
bolt-on standard (see guitar.py)."""
from __future__ import annotations
import math
from dataclasses import replace
from ..core.schema import ParamError
from ._contour import ring_pocket

SEG = 0.6          # max chord on curves, mm
INF = float("inf")


def fret(scale, n):
    """Distance from the nut to fret n (equal temperament)."""
    return scale * (1 - 2 ** (-n / 12))


# ---------------------------------------------------------------- curves and polygons
def catmull(pts, closed=True, seg=SEG):
    """Centripetal Catmull-Rom spline through pts, chords no longer than seg."""
    P = list(pts)
    if not closed:   # phantom end points continue the end segments
        P = [(2 * P[0][0] - P[1][0], 2 * P[0][1] - P[1][1])] + P + \
            [(2 * P[-1][0] - P[-2][0], 2 * P[-1][1] - P[-2][1])]
    n = len(P)
    spans = range(n) if closed else range(1, n - 2)
    out = []
    for i in spans:
        p0, p1, p2, p3 = P[i - 1], P[i], P[(i + 1) % n], P[(i + 2) % n]
        t0 = 0.0
        t1 = t0 + max(math.dist(p0, p1), 1e-6) ** 0.5
        t2 = t1 + max(math.dist(p1, p2), 1e-6) ** 0.5
        t3 = t2 + max(math.dist(p2, p3), 1e-6) ** 0.5
        k = max(2, math.ceil(math.dist(p1, p2) / seg))
        for s in range(k):
            t = t1 + (t2 - t1) * s / k

            def mix(a, b, ta, tb):
                wa, wb = (tb - t) / (tb - ta), (t - ta) / (tb - ta)
                return (a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb)
            a1, a2, a3 = mix(p0, p1, t0, t1), mix(p1, p2, t1, t2), mix(p2, p3, t2, t3)
            b1, b2 = mix(a1, a2, t0, t2), mix(a2, a3, t1, t3)
            out.append(mix(b1, b2, t1, t2))
    if not closed:
        out.append(P[-2])
    return out


def area(pts):
    return 0.5 * sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pts, pts[1:] + pts[:1]))


def oriented(pts, ccw=True):
    return list(pts) if (area(pts) > 0) == ccw else list(pts)[::-1]


def dedupe(pts, eps=1e-6):
    out = []
    for p in pts:
        if not out or math.dist(out[-1], p) > eps:
            out.append(p)
    if len(out) > 1 and math.dist(out[0], out[-1]) <= eps:
        out.pop()
    return out


def offset(pts, d):
    """Closed polygon moved d outward (d < 0: inward) by mitred vertex normals. Meant for smooth,
    densely sampled outlines whose concave bends are wider than |d| (checked by the caller)."""
    P = oriented(dedupe(pts), True)
    n = len(P)
    normals = []
    for i in range(n):
        (x0, y0), (x1, y1) = P[i], P[(i + 1) % n]
        L = math.hypot(x1 - x0, y1 - y0)
        normals.append(((y1 - y0) / L, -(x1 - x0) / L))   # outward for an anticlockwise polygon
    out = []
    for i in range(n):
        a, b = normals[i - 1], normals[i]
        mx, my = a[0] + b[0], a[1] + b[1]
        L = math.hypot(mx, my)
        if L < 1e-9:
            mx, my, L = b[0], b[1], 1.0
        mx, my = mx / L, my / L
        k = min(4.0, 1.0 / max(mx * b[0] + my * b[1], 0.25))
        out.append((P[i][0] + mx * d * k, P[i][1] + my * d * k))
    return out


def tightest_concave(pts):
    """Smallest radius of the polygon's concave (inward) bends, from 3-point circles over ~3 mm."""
    P = oriented(dedupe(pts), True)
    n, best = len(P), INF
    step = max(1, int(round(3.0 / SEG)))
    for i in range(n):
        a, b, c = P[i - step], P[i], P[(i + step) % n]
        cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
        if cross >= 0:
            continue    # convex or straight
        ab, bc, ca = math.dist(a, b), math.dist(b, c), math.dist(c, a)
        best = min(best, ab * bc * ca / (2 * abs(cross)) if abs(cross) > 1e-12 else INF)
    return best


def crossings(pts, u):
    """v values where the vertical line at u crosses the closed polygon (u, v) pts, sorted."""
    vs = []
    n = len(pts)
    for i in range(n):
        (u0, v0), (u1, v1) = pts[i], pts[(i + 1) % n]
        if (u0 <= u < u1) or (u1 <= u < u0):
            vs.append(v0 + (v1 - v0) * (u - u0) / (u1 - u0))
    vs.sort()
    return vs


def inside(pts, u, v):
    return sum(1 for c in crossings(pts, u) if c < v) % 2 == 1


def seg_dist(p, a, b):
    ax, ay = b[0] - a[0], b[1] - a[1]
    L2 = ax * ax + ay * ay
    t = 0.0 if L2 < 1e-18 else max(0.0, min(1.0, ((p[0] - a[0]) * ax + (p[1] - a[1]) * ay) / L2))
    return math.hypot(p[0] - a[0] - ax * t, p[1] - a[1] - ay * t)


def edge_dist(pts, p):
    return min(seg_dist(p, pts[i], pts[(i + 1) % len(pts)]) for i in range(len(pts)))


def rect_pts(cu, cv, lu, lv, rc, ang=0.0):
    """Rounded rectangle centred on (cu, cv): lu along u, lv along v, corner radius rc, turned ang
    degrees. Anticlockwise in (u, v)."""
    hu, hv = lu / 2, lv / 2
    rc = max(0.0, min(rc, hu, hv))
    pts = []
    for cx, cy, a0 in ((hu - rc, -hv + rc, -90), (hu - rc, hv - rc, 0), (-hu + rc, hv - rc, 90), (-hu + rc, -hv + rc, 180)):
        if rc < 1e-9:
            pts.append((cx, cy))
            continue
        k = max(2, math.ceil(math.pi / 2 * rc / SEG))
        for s in range(k + 1):
            a = math.radians(a0 + 90 * s / k)
            pts.append((cx + rc * math.cos(a), cy + rc * math.sin(a)))
    c, s = math.cos(math.radians(ang)), math.sin(math.radians(ang))
    return [(cu + x * c - y * s, cv + x * s + y * c) for x, y in dedupe(pts)]


# ---------------------------------------------------------------- frames
class Frame:
    """(u, v) -> machine (X, Y). X = x0 + sx * (u - u0); Y = yc + sy * v."""

    def __init__(self, x0, u0, sx, yc, sy):
        self.x0, self.u0, self.sx, self.yc, self.sy = x0, u0, sx, yc, sy

    def xy(self, u, v):
        return self.x0 + self.sx * (u - self.u0), self.yc + self.sy * v

    def path(self, pts, ccw):
        """Map a closed (u, v) path and wind it anticlockwise (ccw) or clockwise on the machine."""
        return oriented([self.xy(u, v) for u, v in pts], ccw)

    def u_of(self, x):
        return self.u0 + (x - self.x0) / self.sx


def lowered(ctx, depth):
    """The context with its stock top `depth` lower: holes cut from a pocket floor."""
    return replace(ctx, top=ctx.top - depth)


# ---------------------------------------------------------------- pockets
def rect_pocket(tp, ctx, frame, cu, cv, lu, lv, rc, depth, stepdown, step, feed, plunge, climb, ang=0.0, name="pocket"):
    """Clear a rounded rectangle (instrument coords) to depth: rings from the middle out."""
    r = ctx.tool.radius
    hu, hv = lu / 2, lv / 2
    if min(hu, hv) < r - 1e-6:
        raise ParamError(f"{name} ({min(lu, lv):g} wide) is narrower than the {ctx.tool.diameter:g} bit")
    dmax = max(0.0, min(hu, hv) - r)

    def path_at(d):
        ins = r + dmax - d
        return frame.path(rect_pts(cu, cv, max(lu - 2 * ins, 0.05), max(lv - 2 * ins, 0.05), max(rc - ins, 0.0), ang), climb)
    ring_pocket(tp, ctx, path_at, 0.0, dmax, depth, stepdown, step, feed, plunge)


# ---------------------------------------------------------------- heightfield raster (drop cutter)
class Field:
    """Heights above the part's bottom face, sampled on rows u = u0 + n*du and columns v = v0 + j*dv.
    rowfun(u) -> list of heights for every column. Rows are cached."""

    def __init__(self, rowfun, u0, du, v0, dv, nv, T):
        self.rowfun, self.u0, self.du, self.v0, self.dv, self.nv, self.T = rowfun, u0, du, v0, dv, nv, T
        self.rows = {}

    def u(self, n):
        return self.u0 + n * self.du

    def v(self, j):
        return self.v0 + j * self.dv

    def row(self, n):
        h = self.rows.get(n)
        if h is None:
            h = self.rows[n] = self.rowfun(self.u(n))
        return h


def cutter(r, du, dv, ball):
    """[(row offset k, [(column offset m, z offset)])] covering the tool's disc. z offset: how far
    the tip sits below a surface point touched at that offset (0 for a flat end mill)."""
    K = int(r / du + 1e-9)
    rows = []
    for k in range(-K, K + 1):
        rr2 = r * r - (k * du) ** 2
        if rr2 < -1e-9:
            continue
        M = int(math.sqrt(max(rr2, 0)) / dv + 1e-9)
        offs = [(m, (math.sqrt(max(rr2 - (m * dv) ** 2, 0.0)) - r) if ball else 0.0) for m in range(-M, M + 1)]
        rows.append((k, offs, M))
    return rows


def drop_line(F, n, cut, j0, j1, tol=0.01):
    """Tool-tip heights along row n, columns j0..j1 (the lowest the tool can go without cutting
    into the field). Neighbour rows no higher than row n (within tol) are skipped: they can't lift
    the tool more than tol above what row n already does."""
    h0 = F.row(n)
    N = j1 - j0 + 1
    best = [-INF] * N
    for k, offs, M in cut:
        hk = F.row(n + k)
        if k:
            lo, hi = max(0, j0 - M), min(F.nv, j1 + M + 1)
            if all(a <= b + tol for a, b in zip(hk[lo:hi], h0[lo:hi])):
                continue
        for m, o in offs:
            a, b = j0 + m, j1 + m + 1
            seg = hk[max(a, 0):min(b, F.nv)]
            if a < 0:
                seg = [F.T] * (-a) + seg
            if b > F.nv:
                seg = seg + [F.T] * (b - F.nv)
            best = list(map(max, best, [h + o for h in seg]))
    return best


def drop_point(F, n, j, cut):
    return drop_line(F, n, cut, j, j, tol=-1.0)[0]


def raster(tp, ctx, F, frame, cut, rows, j_lo, j_hi, feed, plunge, levels=None, allow=0.0, cols=None):
    """Lines across the part (constant u) at the given rows, zigzag, linked along the field so no
    move dips below what the tool may cut. levels: None = one finishing pass on the surface;
    else roughing: [heights above the bottom], each pass clamped to the surface + allow.
    cols: optional; the tool is only worked out over the columns of each row where the field is
    below T (elsewhere it rides on the uncut top), which saves time on a wide, mostly flat part."""
    T = F.T
    zc = {}

    def line(n):
        z = zc.get(n)
        if z is None:
            if cols is None:
                z = drop_line(F, n, cut, j_lo, j_hi)
            else:
                h = F.row(n)
                z = [T] * (j_hi - j_lo + 1)
                a = None
                for j in range(j_lo, j_hi + 2):   # each run of columns below T
                    low = j <= j_hi and h[j] < T - 1e-9
                    if low and a is None:
                        a = j
                    elif not low and a is not None:
                        z[a - j_lo:j - j_lo] = drop_line(F, n, cut, a, j - 1)
                        a = None
            zc[n] = z
        return z

    def Z(h):
        return ctx.top - T + min(h, T)

    passes = [None] if levels is None else levels
    prev = T
    moved = False
    for lev in passes:
        def target(h):
            return h if lev is None else max(lev, h + allow)
        fwd, last = True, None
        for n in rows:
            hs = [target(h) for h in line(n)]
            cutting = [i for i, h in enumerate(hs) if h < (T - 1e-6 if lev is None else prev - 1e-9)]
            if not cutting:
                continue
            a, b = cutting[0], cutting[-1]
            idx = list(range(a, b + 1)) if fwd else list(range(b, a - 1, -1))
            fwd = not fwd
            u = F.u(n)
            if last is None:
                x, y = frame.xy(u, F.v(j_lo + idx[0]))
                tp.rapid(z=ctx.safe_z)
                tp.rapid(x, y)
                tp.rapid(z=ctx.top + ctx.clearance)
                tp.feed(z=Z(hs[idx[0]]), f=plunge)
            else:
                ln, lj = last
                # along the last row to this line's start column, then across the rows between
                prow = [target(h) for h in line(ln)]
                j_to = idx[0]
                step = 1 if j_to >= lj else -1
                for jj in range(lj + step, j_to + step, step):
                    tp.feed(*frame.xy(F.u(ln), F.v(j_lo + jj)), Z(prow[jj]), f=feed)
                for nn in range(ln + 1, n):
                    h = target(drop_point(F, nn, j_lo + j_to, cut))
                    tp.feed(*frame.xy(F.u(nn), F.v(j_lo + j_to)), Z(h), f=feed)
            pts = [(F.v(j_lo + i), hs[i]) for i in idx]
            for v, h in simplify(pts, 0.003):
                tp.feed(*frame.xy(u, v), Z(h), f=feed)
            last = (n, idx[-1])
            moved = True
        if last is not None:
            tp.rapid(z=ctx.top + ctx.clearance)
        prev = lev if lev is not None else prev
    tp.rapid(z=ctx.safe_z)
    return moved


def simplify(pts, tol):
    """Douglas-Peucker on (v, h) points: keep the ends and every point the chord would miss by
    more than tol (height)."""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        (va, ha), (vb, hb) = pts[a], pts[b]
        worst, at = tol, None
        for i in range(a + 1, b):
            v, h = pts[i]
            e = abs(ha + (hb - ha) * (v - va) / (vb - va) - h) if vb != va else abs(h - ha)
            if e > worst:
                worst, at = e, i
        if at is not None:
            keep[at] = True
            stack += [(a, at), (at, b)]
    return [q for q, k in zip(pts, keep) if k]


def row_maker(outline, band, f_in, f_band, T, vs):
    """rowfun for Field: f_in inside the outline, f_band in the band round it, T (uncut) outside."""
    def rowfun(u):
        ci, cb = crossings(outline, u), crossings(band, u)
        out = []
        for v in vs:
            if sum(1 for c in ci if c < v) % 2:
                out.append(min(T, f_in(u, v)))
            elif sum(1 for c in cb if c < v) % 2:
                out.append(min(T, f_band(u, v)))
            else:
                out.append(T)
        return out
    return rowfun
