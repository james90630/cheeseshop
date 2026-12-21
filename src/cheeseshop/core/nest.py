"""Tight nesting of a step's copies on the stock.

The grid fill puts copies a whole bounding box apart. Here each copy takes the space its cuts
really cover (the outline filled in, so a cut-out part keeps its middle), and rows of copies slide
sideways and drop into each other's gaps: stars, ovals, triangles and guitar bodies sit closer
than their boxes allow. Alternate rows can be turned 180 degrees (triangles point up, then down),
and the whole lot can be turned 90 degrees, whichever fits the most copies.

The footprint is a grid of cells held as one Python int per row (bit c = column c). A copy may sit
above another wherever, column by column, its lowest cell clears the other's highest cell widened
by the gap: never an overlap, if sometimes a little looser than a true no-fit polygon.
"""
from __future__ import annotations
import math
from dataclasses import replace
from .ir import Toolpath

MAX_CELLS = 200   # across the part's longer side
CANDIDATES = 24   # sideways offsets tried for each row


def absolute(tp):
    """The same moves with every rapid and feed carrying both X and Y (needed before turning)."""
    out, x, y = [], None, None
    for m in tp.moves:
        if m.kind in ("rapid", "feed"):
            nx = x if m.x is None else m.x
            ny = y if m.y is None else m.y
            if (m.x is None) != (m.y is None) and None not in (nx, ny):
                m = replace(m, x=nx, y=ny)
            x, y = nx, ny
        elif m.kind == "arc":
            x, y = m.x, m.y
        out.append(m)
    t = Toolpath()
    t.moves, t.x, t.y, t.z = out, tp.x, tp.y, tp.z
    return t


def turned(tp, quarter):
    """tp turned quarter x 90 degrees anticlockwise about the origin (cut direction is kept)."""
    q = quarter % 4
    if q == 0:
        return tp
    c, s = [(1, 0), (0, 1), (-1, 0), (0, -1)][q]

    def rot(px, py):
        return c * px - s * py, s * px + c * py

    out = []
    for m in absolute(tp).moves:
        if m.kind in ("rapid", "feed") and m.x is not None and m.y is not None:
            nx, ny = rot(m.x, m.y)
            m = replace(m, x=nx, y=ny)
        elif m.kind == "arc":
            nx, ny = rot(m.x, m.y)
            ni, nj = rot(m.i, m.j)
            m = replace(m, x=nx, y=ny, i=ni, j=nj)
        out.append(m)
    t = Toolpath()
    t.moves = out
    if tp.x is not None and tp.y is not None:
        t.x, t.y = rot(tp.x, tp.y)
    t.z = tp.z
    return t


def _moved(tp, dx, dy):
    t = Toolpath()
    t.moves = [replace(m, x=None if m.x is None else m.x + dx, y=None if m.y is None else m.y + dy)
               if m.kind in ("rapid", "feed", "arc") else m for m in tp.moves]
    t.x = None if tp.x is None else tp.x + dx
    t.y = None if tp.y is None else tp.y + dy
    t.z = tp.z
    return t


def _smear(row, w):
    """row with every set bit widened w bits to each side."""
    t, d = 0, 1
    while t < w:
        d = min(d, w - t)
        row |= (row << d) | (row >> d)
        t += d
        d *= 2
    return row


def _dilate(rows, rc):
    if rc <= 0:
        return list(rows)
    h = len(rows)
    widths = [int(math.floor(math.sqrt(max(0, rc * rc - dy * dy)))) for dy in range(rc + 1)]
    cache = {}
    out = [0] * h
    for y in range(h):
        acc = 0
        for dy in range(-rc, rc + 1):
            yy = y + dy
            if 0 <= yy < h and rows[yy]:
                w = widths[abs(dy)]
                k = (yy, w)
                v = cache.get(k)
                if v is None:
                    v = cache[k] = _smear(rows[yy], w)
                acc |= v
        out[y] = acc
    return out


def _filled(rows, width):
    """rows with every enclosed hole filled (cells not reachable from the border are inside)."""
    h = len(rows)
    full = (1 << width) - 1
    free = [full & ~r for r in rows]
    out = [0] * h
    out[0], out[-1] = free[0], free[-1]
    edge = 1 | (1 << (width - 1))
    for y in range(h):
        out[y] |= free[y] & edge
    changed = True
    while changed:
        changed = False
        for order in (range(h), range(h - 1, -1, -1)):
            for y in order:
                v = out[y]
                if y > 0:
                    v |= out[y - 1]
                if y < h - 1:
                    v |= out[y + 1]
                v |= (v << 1) | (v >> 1)
                v &= free[y]
                # spread along the row through free cells in one go
                while True:
                    n = (v | (v << 1) | (v >> 1)) & free[y]
                    if n == v:
                        break
                    v = n
                if v != out[y]:
                    out[y] = v
                    changed = True
    return [full & ~o for o in out]


class Footprint:
    """The cells one copy covers (m) and the same widened by the gap (g), with column and row profiles."""

    def __init__(self, tp, top, radius, res, pad, gap_cells, w_mm, h_mm):
        self.res, self.pad = res, pad
        self.w_mm, self.h_mm = w_mm, h_mm
        width = int(math.ceil(w_mm / res)) + 2 * pad + 2
        height = int(math.ceil(h_mm / res)) + 2 * pad + 2
        rows = [0] * height
        step = res / 2

        def mark(px, py):
            cx, cy = int(px / res) + pad, int(py / res) + pad
            if 0 <= cy < height and 0 <= cx < width:
                rows[cy] |= 1 << cx

        x = y = z = None
        for m in tp.moves:
            if m.kind not in ("rapid", "feed", "arc"):
                continue
            nx = x if m.x is None else m.x
            ny = y if m.y is None else m.y
            nz = z if m.z is None else m.z
            cutting = m.kind != "rapid" and None not in (x, y, nx, ny, nz) and min(z if z is not None else nz, nz) < top - 0.05
            if cutting:
                if m.kind == "arc":
                    cx, cy = x + m.i, y + m.j
                    r = math.hypot(m.i, m.j)
                    a0 = math.atan2(y - cy, x - cx)
                    a1 = math.atan2(ny - cy, nx - cx)
                    sweep = (a0 - a1) if m.cw else (a1 - a0)
                    sweep %= 2 * math.pi
                    if sweep < 1e-9:
                        sweep = 2 * math.pi
                    n = max(2, int(r * sweep / step) + 1)
                    for k in range(n + 1):
                        a = a0 + (-sweep if m.cw else sweep) * k / n
                        mark(cx + r * math.cos(a), cy + r * math.sin(a))
                else:
                    n = max(1, int(math.hypot(nx - x, ny - y) / step) + 1)
                    for k in range(n + 1):
                        mark(x + (nx - x) * k / n, y + (ny - y) * k / n)
            x, y, z = nx, ny, nz
        rows = _dilate(rows, int(math.ceil(radius / res)) + 1)
        self.m = _filled(rows, width)
        full = (1 << width) - 1
        self.g = [r & full for r in _dilate(self.m, gap_cells)]
        self.width, self.height = width, height
        self.bot = self._cols(self.m, low=True)
        self.top = self._cols(self.g, low=False)
        self.left = [(r & -r).bit_length() - 1 if r else None for r in self.m]
        self.right = [r.bit_length() - 1 if r else None for r in self.g]

    def _cols(self, rows, low):
        prof = [None] * self.width
        order = range(len(rows)) if low else range(len(rows) - 1, -1, -1)
        for y in order:
            r = rows[y]
            while r:
                b = r & -r
                c = b.bit_length() - 1
                if prof[c] is None:
                    prof[c] = y
                r ^= b
        return prof


def _pitch(f):
    """Smallest step along a row so neighbouring copies clear each other by the gap."""
    a = 1
    for lm, rg in zip(f.left, f.right):
        if lm is not None and rg is not None:
            a = max(a, rg - lm + 1)
    return a


def _need_table(lo, hi, span):
    """need[dx + span] = how far up hi must sit, dx cells to the right of lo, to clear it (None: never meet)."""
    out = []
    for dx in range(-span, span + 1):
        best = None
        for c, t in enumerate(lo.top):
            if t is None:
                continue
            j = c - dx
            if 0 <= j < hi.width:
                b = hi.bot[j]
                if b is not None:
                    v = t - b + 1
                    if best is None or v > best:
                        best = v
        out.append(best)
    return out


def _rows(kinds, foot, need, span, a, avail_w, avail_h, res):
    """Greedy rows: each row slides sideways to drop as low as it can. Returns [(kind, x_cells, y_cells)]."""
    placed_rows = []   # (kind, s, y)
    out = []
    j = 0
    step = max(1, a // CANDIDATES)
    while True:
        kind = kinds[j % len(kinds)]
        f = foot[kind]
        if j == 0:
            best = (0, 0)
        else:
            best = None
            for s in range(0, a, step):
                y = 0
                for (pk, ps, py) in placed_rows:
                    tab = need[(pk, kind)]
                    base = s - ps
                    k0 = -((span + base) // a) - 1
                    for k in range(k0, k0 + 2 * span // a + 4):
                        dx = base + k * a
                        if -span <= dx <= span:
                            v = tab[dx + span]
                            if v is not None and py + v > y:
                                y = py + v
                if best is None or y < best[1]:
                    best = (s, y)
        s, y = best
        if y * res + f.h_mm > avail_h + 1e-6:
            break
        n = 0
        k = 0
        while (s + k * a) * res + f.w_mm <= avail_w + 1e-6:
            out.append((kind, s + k * a, y))
            k += 1
            n += 1
        if n == 0:
            break
        placed_rows.append((kind, s, y))
        j += 1
        if j > 2000:
            break
    return out


EXTRA_CELLS = (0, 2, 4)   # extra margin (in raster cells) tried when the final check finds copies too close


def _segments(tp, top, sag):
    """The cutting centre line of a toolpath as straight segments (x0, y0, x1, y1). Arcs are split
    into chords no further than sag from the arc."""
    segs, x, y, z = [], None, None, None
    for m in tp.moves:
        if m.kind not in ("rapid", "feed", "arc"):
            continue
        nx = x if m.x is None else m.x
        ny = y if m.y is None else m.y
        nz = z if m.z is None else m.z
        if m.kind != "rapid" and None not in (x, y, nx, ny, nz) and min(z, nz) < top - 0.05:
            if m.kind == "arc":
                cx, cy = x + m.i, y + m.j
                r = math.hypot(m.i, m.j)
                a0, a1 = math.atan2(y - cy, x - cx), math.atan2(ny - cy, nx - cx)
                sweep = -((a0 - a1) % (2 * math.pi)) if m.cw else (a1 - a0) % (2 * math.pi)
                if abs(sweep) < 1e-9:
                    sweep = -2 * math.pi if m.cw else 2 * math.pi
                da = 2 * math.acos(max(-1.0, 1 - sag / r)) if 0 < sag < r else math.pi / 4
                n = max(2, math.ceil(abs(sweep) / max(da, 1e-3)))
                px, py = x, y
                for k in range(1, n + 1):
                    a = a0 + sweep * k / n
                    qx, qy = (nx, ny) if k == n else (cx + r * math.cos(a), cy + r * math.sin(a))
                    segs.append((px, py, qx, qy))
                    px, py = qx, qy
            elif (nx, ny) != (x, y):
                segs.append((x, y, nx, ny))
        x, y, z = nx, ny, nz
    return segs


def _seg_dist(px, py, s):
    x0, y0, x1, y1 = s
    dx, dy = x1 - x0, y1 - y0
    L2 = dx * dx + dy * dy
    t = 0.0 if L2 < 1e-18 else max(0.0, min(1.0, ((px - x0) * dx + (py - y0) * dy) / L2))
    return math.hypot(px - (x0 + t * dx), py - (y0 + t * dy))


def clearance(copies, top, need, step):
    """The closest the cutting centre lines of different copies come to each other, checked
    on the real geometry (not the raster the copies were placed with): points every `step` along
    each copy against the other copies' segments. copies: toolpaths, already placed. Returns the
    distance, less the most the sampling and the chords can hide (so it never reads too high),
    or inf when no two copies come within `need`. Stops at the first pair that is too close."""
    sag = step / 4
    segs = [_segments(t, top, sag) for t in copies]
    g = max(need, step * 4, 1e-6)
    grid = {}
    for ci, ss in enumerate(segs):
        for k, (x0, y0, x1, y1) in enumerate(ss):
            for gx in range(int(min(x0, x1) // g), int(max(x0, x1) // g) + 1):
                for gy in range(int(min(y0, y1) // g), int(max(y0, y1) // g) + 1):
                    grid.setdefault((gx, gy), []).append((ci, k))
    best = math.inf
    hidden = step / 2 + sag
    for ci, ss in enumerate(segs):
        for (x0, y0, x1, y1) in ss:
            L = math.hypot(x1 - x0, y1 - y0)
            n = max(1, math.ceil(L / step))
            for j in range(n + 1):
                px, py = x0 + (x1 - x0) * j / n, y0 + (y1 - y0) * j / n
                gx, gy = int(px // g), int(py // g)
                seen = set()
                for ax in (gx - 1, gx, gx + 1):
                    for ay in (gy - 1, gy, gy + 1):
                        for cj, k in grid.get((ax, ay), ()):
                            if cj != ci and (cj, k) not in seen:
                                seen.add((cj, k))
                                d = _seg_dist(px, py, segs[cj][k])
                                if d < best:
                                    best = d
                                    if best - hidden < need - 1e-6:
                                        return best - hidden
    return best - hidden if best < math.inf else math.inf


def nest(sub, top, radius, gap, avail_w, avail_h, safe_z, box_fn, turn=False):
    """Copies of sub packed into avail_w x avail_h from sub's own corner. Returns (toolpath, count, how,
    [(quarter turns, dx, dy) per copy])
    or None if the part doesn't fit at all - or if the placement fails the final check.

    The raster placement is only an estimate of where copies may sit, so every placement is checked
    on the real geometry (clearance()): the cut centre lines of two copies must stay 2 x the bit
    radius + the gap apart, to a conservative tolerance. A placement that fails is tried again with
    more margin; if that fails too, None comes back and the job falls back to the plain grid."""
    for extra in EXTRA_CELLS:
        got = _nest_once(sub, top, radius, gap, avail_w, avail_h, safe_z, box_fn, turn, extra)
        if got is None:
            return None
        out, n, label, where, (placed, res) = got
        if n < 2:
            return out, n, label, where
        need = 2 * radius + gap
        if clearance(placed, top, need, max(0.1, res / 2)) >= need - 1e-6:
            return out, n, label, where
    return None


def _nest_once(sub, top, radius, gap, avail_w, avail_h, safe_z, box_fn, turn, extra):
    variants = {}
    base = absolute(sub)
    b0 = box_fn(base, radius)
    if not b0:
        return None
    for name, quarter in (("0", 0), ("180", 2), ("90", 1), ("270", 3))[:4 if turn else 2]:
        t = turned(base, quarter)
        b = box_fn(t, radius)
        t = _moved(t, -b[0], -b[1])
        variants[name] = (t, b[2] - b[0], b[3] - b[1], quarter, b[0], b[1])
    longest = max(b0[2] - b0[0], b0[3] - b0[1])
    res = max(0.25, longest / MAX_CELLS)
    gap_cells = int(math.ceil(gap / res)) + 1 + extra
    pad = int(math.ceil(radius / res)) + gap_cells + 3
    foot = {k: Footprint(t, top, radius, res, pad, gap_cells, w, h) for k, (t, w, h, *_) in variants.items()}
    span = max(f.width for f in foot.values()) + pad
    best = None
    for kinds, label in ((("0",), "staggered rows"), (("0", "180"), "staggered rows, every other row turned 180°"),
                         (("90",), "turned 90°, staggered rows"),
                         (("90", "270"), "turned 90°, staggered rows, every other row turned 180°"))[:4 if turn else 2]:
        need = {(p, q): _need_table(foot[p], foot[q], span) for p in set(kinds) for q in set(kinds)}
        a = max(_pitch(foot[k]) for k in kinds)
        spots = _rows(kinds, foot, need, span, a, avail_w, avail_h, res)
        if spots and (best is None or len(spots) > len(best[0])):
            best = (spots, label)
    if not best:
        return None
    spots, label = best
    # cut row by row, back and forth
    rows = {}
    for kind, xc, yc in spots:
        rows.setdefault(yc, []).append((xc, kind))
    out = Toolpath()
    where = []   # (quarter turns, dx, dy): a copy = the part turned, then moved
    placed = []
    for n, yc in enumerate(sorted(rows)):
        line = sorted(rows[yc], reverse=n % 2 == 1)
        for xc, kind in line:
            t = _moved(variants[kind][0], b0[0] + xc * res, b0[1] + yc * res)
            placed.append(t)
            v = variants[kind]
            where.append((v[3], b0[0] + xc * res - v[4], b0[1] + yc * res - v[5]))
            if out.moves:
                out.rapid(z=safe_z)
            out.extend(t)
    return out, len(spots), label, where, (placed, res)
