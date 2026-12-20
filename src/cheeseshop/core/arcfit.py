"""Arc fitting: runs of short straight feeds at one height that follow a circle become G2 / G3
arcs, and straight runs become one line. The path moves by no more than `tol` anywhere (the
points and the middle of every chord are checked), so the cut is the same, the file much smaller
and the machine's planner gets smooth curves instead of hundreds of tiny segments.

Only feed moves at a constant Z and feed rate are touched; ramps, plunges, rapids and the arcs an
op wrote itself are left as they are."""
from __future__ import annotations
import math
from .ir import Toolpath, Feed, Arc

MAX_PTS = 256        # points one fitted arc may span
MIN_R, MAX_R = 0.3, 2000.0   # mm: smaller arcs are not worth it, larger ones are straight lines


def _circle(a, b, c):
    """Centre and radius of the circle through three points (None when they're in a line)."""
    ax, ay = a
    bx, by = b
    cx, cy = c
    d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
    if abs(d) < 1e-12:
        return None
    a2, b2, c2 = ax * ax + ay * ay, bx * bx + by * by, cx * cx + cy * cy
    ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d
    uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d
    return ux, uy, math.hypot(ax - ux, ay - uy)


def _line_ok(pts, i, j, tol):
    """pts[i..j] all within tol of the chord pts[i] -> pts[j], in order along it."""
    (x0, y0), (x1, y1) = pts[i], pts[j]
    dx, dy = x1 - x0, y1 - y0
    L = math.hypot(dx, dy)
    if L < 1e-9:
        return False
    ux, uy = dx / L, dy / L
    last = -1e-9
    for k in range(i + 1, j):
        px, py = pts[k][0] - x0, pts[k][1] - y0
        t = px * ux + py * uy
        if abs(px * uy - py * ux) > tol or t < last - tol or t > L + tol:
            return False
        last = t
    return True


def _arc_ok(pts, i, j, tol, unit):
    """The arc through pts[i], the middle point and pts[j] (or None): every point and chord
    middle within tol of it, turning one way, under half a turn."""
    if j - i < 3:
        return None
    c = _circle(pts[i], pts[(i + j) // 2], pts[j])
    if c is None:
        return None
    ux, uy, r = c
    if not (MIN_R * unit <= r <= MAX_R * unit):
        return None
    sweep, sign = 0.0, 0
    for k in range(i, j + 1):
        px, py = pts[k]
        if abs(math.hypot(px - ux, py - uy) - r) > tol:
            return None
        if k > i:
            qx, qy = pts[k - 1]
            mx, my = (px + qx) / 2, (py + qy) / 2
            if abs(math.hypot(mx - ux, my - uy) - r) > tol:
                return None
            a = math.atan2(py - uy, px - ux) - math.atan2(qy - uy, qx - ux)
            a = (a + math.pi) % (2 * math.pi) - math.pi
            s = 1 if a > 0 else -1 if a < 0 else 0
            if s == 0 or (sign and s != sign):
                return None
            sign = s
            sweep += abs(a)
    if sweep > math.pi * 0.999:
        return None
    return ux, uy, sign < 0


def _fit_run(pts, z, f, tol, unit, out):
    """pts: the run's points (the first is where the tool already is). Appends moves to out."""
    i, n = 0, len(pts)
    while i < n - 1:
        # the longest arc from i (grow by doubling, then halve back): else the longest straight
        best_j, best = i + 1, None
        lo, hi = i + 3, min(n - 1, i + MAX_PTS)
        if lo <= hi and _arc_ok(pts, i, lo, tol, unit):
            good, step = lo, 4
            while good + step <= hi and _arc_ok(pts, i, good + step, tol, unit):
                good += step
                step *= 2
            step //= 2
            while step >= 1:
                if good + step <= hi and _arc_ok(pts, i, good + step, tol, unit):
                    good += step
                step //= 2
            best_j, best = good, _arc_ok(pts, i, good, tol, unit)
        lj = i + 1
        step = 1
        while lj + step <= min(n - 1, i + 4 * MAX_PTS) and _line_ok(pts, i, lj + step, tol):
            lj += step
            step *= 2
        step //= 2
        while step >= 1:
            if lj + step <= min(n - 1, i + 4 * MAX_PTS) and _line_ok(pts, i, lj + step, tol):
                lj += step
            step //= 2
        if best is not None and best_j >= lj:
            ux, uy, cw = best
            x0, y0 = pts[i]
            x1, y1 = pts[best_j]
            out.append(Arc(x1, y1, z, ux - x0, uy - y0, cw, f))
            i = best_j
        else:
            x1, y1 = pts[lj]
            out.append(Feed(x1, y1, z, f))
            i = lj


def fit(tp: Toolpath, tol=0.01, unit=1.0) -> Toolpath:
    """A new toolpath with the arcs fitted (tol and the radius limits in the job's units; unit =
    1 for mm, 1 / 25.4 for inches)."""
    out = Toolpath()
    moves = out.moves
    x = y = z = None
    run, rz, rf = [], None, None

    def flush():
        nonlocal run
        if len(run) >= 3:
            _fit_run(run, rz, rf, tol, unit, moves)
        else:
            moves.extend(Feed(px, py, rz, rf) for px, py in run[1:])
        run = []

    for m in tp.moves:
        k = m.kind
        if k == "feed" and x is not None and y is not None and z is not None:
            nx = x if m.x is None else m.x
            ny = y if m.y is None else m.y
            nz = z if m.z is None else m.z
            if abs(nz - z) < 1e-9 and (nx, ny) != (x, y):
                if run and (abs(rz - nz) > 1e-9 or m.f != rf):
                    flush()
                if not run:
                    run, rz, rf = [(x, y)], nz, m.f
                run.append((nx, ny))
                x, y = nx, ny
                continue
        if run:
            flush()
        moves.append(m)
        if k in ("rapid", "feed", "arc"):
            x = x if m.x is None else m.x
            y = y if m.y is None else m.y
            z = z if m.z is None else m.z
    if run:
        flush()
    out.x, out.y, out.z = tp.x, tp.y, tp.z
    return out
