"""What the earlier steps of a job have already cut, for rest machining.

The earlier moves are run over a grid with the bit each one was cut with (flat, ball nose or
V-bit): a cell counts as cleared where some move took the wood down to the depth asked for. The
cleared cells come back as rectangles (runs along a row, merged with the same run in the rows
above), which the pocket engine unions and takes away from what it has to clear.

Rows are Python ints (bit c = column c), so a bit's footprint is stamped a row at a time.
"""
from __future__ import annotations
import math
from .engage import _samples

MAX_CELLS = 3_000_000


def _reach(kind, radius, angle, depth_below):
    """Radius at which a bit with its tip depth_below under the target still cuts to the target."""
    if depth_below < 0:
        return -1.0
    if kind == "ball":
        if depth_below >= radius:
            return radius
        return math.sqrt(max(0.0, radius * radius - (radius - depth_below) ** 2))
    if kind == "vbit":
        half = math.radians((angle or 90) / 2)
        return min(radius, depth_below * math.tan(half))
    return radius


def cleared(moves, tools, top, z_target, tol, cell):
    """Rectangles (x0, y0, x1, y1) of the cells the moves took down to z_target (+ tol).

    moves: the job's toolpath so far (tool changes say which bit cuts what); tools: {number: Tool}.
    Returns ([], cell) when nothing reaches that deep."""
    lim = z_target + tol
    hits = []   # (x, y, reach)
    tool = None
    x = y = z = None
    for m in moves:
        k = m.kind
        if k == "tool":
            tool = tools.get(m.number)
            continue
        if k not in ("rapid", "feed", "arc"):
            continue
        if k != "rapid" and tool is not None and None not in (x, y, z):
            nz = z if m.z is None else m.z
            if min(z, nz) <= lim:
                for px, py, pz in _samples(x, y, z, m, cell):
                    r = _reach(tool.kind, tool.radius, tool.angle, lim - pz)
                    if r > 0:
                        hits.append((px, py, r))
                r0 = _reach(tool.kind, tool.radius, tool.angle, lim - z)
                if r0 > 0:
                    hits.append((x, y, r0))
        if k == "arc":
            x, y = m.x, m.y
            z = z if m.z is None else m.z
        else:
            x = x if m.x is None else m.x
            y = y if m.y is None else m.y
            z = z if m.z is None else m.z
    if not hits:
        return [], cell
    rmax = max(h[2] for h in hits)
    x0 = min(h[0] for h in hits) - rmax - cell
    y0 = min(h[1] for h in hits) - rmax - cell
    x1 = max(h[0] for h in hits) + rmax + cell
    y1 = max(h[1] for h in hits) + rmax + cell
    while ((x1 - x0) / cell + 1) * ((y1 - y0) / cell + 1) > MAX_CELLS:
        cell *= 1.5
    nx = int((x1 - x0) / cell) + 2
    ny = int((y1 - y0) / cell) + 2
    rows = [0] * ny
    disks = {}
    for px, py, r in hits:
        rc = r / cell
        key = round(rc * 4)
        d = disks.get(key)
        if d is None:
            q = key / 4
            # only cells wholly inside the bit's reach count (centre within reach - half a cell)
            qi = max(0.0, q - 0.71)
            n = int(qi) + 1
            d = disks[key] = [(dy, int(math.floor(math.sqrt(max(0.0, qi * qi - dy * dy)))))
                              for dy in range(-n, n + 1) if abs(dy) <= qi]
        ci = int((py - y0) / cell + 0.5)
        cj = int((px - x0) / cell + 0.5)
        for dy, w in d:
            yy = ci + dy
            if 0 <= yy < ny:
                lo = cj - w
                if lo < 0:
                    rows[yy] |= ((1 << (2 * w + 1)) - 1) >> (-lo)
                else:
                    rows[yy] |= ((1 << (2 * w + 1)) - 1) << lo
    # runs along each row, merged upwards while the same run carries on
    rects, open_runs = [], {}
    for j in range(ny + 1):
        runs = set()
        r = rows[j] if j < ny else 0
        c = 0
        while r:
            if r & 1:
                s = c
                while r & 1:
                    r >>= 1
                    c += 1
                runs.add((s, c))
            else:
                t = (r & -r).bit_length() - 1
                r >>= t
                c += t
        still = {}
        for run, start in open_runs.items():
            if run in runs:
                still[run] = start
            else:
                rects.append((x0 + (run[0] - 0.5) * cell, y0 + (start - 0.5) * cell,
                              x0 + (run[1] - 0.5) * cell, y0 + (j - 0.5) * cell))
        for run in runs:
            if run not in still:
                still[run] = j
        open_runs = still
    return rects, cell
