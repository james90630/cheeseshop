"""Ease off where the bit is buried: a quick 2D model of the wood (the floor height on a grid
under the step) follows the bit, and on each feed move measures how much of the bit's width is
in wood. A side cut at the usual stepover keeps its feed; a full-width cut (slotting: the first
ring of a pocket, a profile groove, the way into a corner) runs at `pct` of it, with a straight
line between them for anything from half width to full width. Long moves whose engagement
changes are split where it does; arcs take the feed of their worst point. Ramps and plunges
keep their own feed. The model starts from untouched stock at the step's top, so each step is
judged on its own.

What the model is, and is not (read before trusting it):
- It only ever slows the feed: never above the programmed one, never below `pct` of it (the page
  limits pct to 20-100 %; 100 = off, and off is the default). A wrong estimate costs time or a
  little finish, it can't speed a cut up.
- Engagement is the share of the bit's width that has wood above the cut floor, from a grid of
  heights about a sixth of the bit's radius per cell (0.1 mm at the finest), measured over the last
  bit radius of travel. Resolution is therefore about 1/6 of the radius; tiny bits are limited by
  the 0.1 mm floor on the cell size, and a bit smaller than a cell reads as one cell.
- The bit is a flat disc whatever its shape, so ball nose and V-bits are judged by the width at the
  floor, not by their real cutting width at a depth. The job applies it to flat and ball only.
- It knows only this step's own earlier moves, not what earlier steps cut (a rest-machined or
  re-cut area reads as full wood and is slowed more than it needs to be: safe, not optimal).
- Depth of cut is not measured, only width. A deep pass at light width keeps its feed.
- Arcs take the slowest feed of any point along them. Ramps and plunges keep their own feed.
- A step too large for the grid (about 6 million cells) is left alone; the job says so."""
from __future__ import annotations
import math
from .ir import Toolpath, Feed, Arc

QUANT = 0.05   # feed factors are rounded to 5%, so a move isn't split for nothing


def _samples(x, y, z, m, h):
    """Points along a move every h (the end included): (x, y, z)."""
    if m.kind == "arc":
        cx, cy = x + m.i, y + m.j
        r = math.hypot(m.i, m.j)
        a0, a1 = math.atan2(y - cy, x - cx), math.atan2(m.y - cy, m.x - cx)
        sw = -((a0 - a1) % (2 * math.pi)) if m.cw else (a1 - a0) % (2 * math.pi)
        if abs(sw) < 1e-9:
            sw = -2 * math.pi if m.cw else 2 * math.pi
        n = max(1, math.ceil(abs(sw) * r / h))
        z1 = z if m.z is None else m.z
        return [(cx + r * math.cos(a0 + sw * k / n), cy + r * math.sin(a0 + sw * k / n), z + (z1 - z) * k / n) for k in range(1, n + 1)]
    nx = x if m.x is None else m.x
    ny = y if m.y is None else m.y
    nz = z if m.z is None else m.z
    n = max(1, math.ceil(math.hypot(nx - x, ny - y) / h))
    return [(x + (nx - x) * k / n, y + (ny - y) * k / n, z + (nz - z) * k / n) for k in range(1, n + 1)]


def ease(tp: Toolpath, radius: float, top: float, pct: float, unit=1.0) -> Toolpath:
    """A new toolpath with the feeds eased (pct: 0..1, the feed at full width)."""
    if pct >= 0.999 or radius <= 0:
        return tp
    # the grid: about 6 cells across the radius, at least 0.1 mm
    g = max(radius / 6, 0.1 * unit)
    pts, x, y, z = [], None, None, None
    for m in tp.moves:
        if m.kind in ("rapid", "feed", "arc"):
            x = x if m.x is None else m.x
            y = y if m.y is None else m.y
            z = z if m.z is None else m.z
            if x is not None and y is not None:
                pts.append((x, y))
            if m.kind == "arc":
                pts.append((x + m.i - math.hypot(m.i, m.j), y + m.j - math.hypot(m.i, m.j)))
                pts.append((x + m.i + math.hypot(m.i, m.j), y + m.j + math.hypot(m.i, m.j)))
    if not pts:
        return tp
    x0 = min(p[0] for p in pts) - radius - 2 * g
    y0 = min(p[1] for p in pts) - radius - 2 * g
    nx = int((max(p[0] for p in pts) + radius + 2 * g - x0) / g) + 1
    ny = int((max(p[1] for p in pts) + radius + 2 * g - y0) / g) + 1
    if nx * ny > 6_000_000:   # a huge step: too big to model quickly, left as it is
        return tp
    floor = [[top] * nx for _ in range(ny)]
    rc = radius / g
    disk = [(i, j) for i in range(-int(rc) - 1, int(rc) + 2) for j in range(-int(rc) - 1, int(rc) + 2) if i * i + j * j <= rc * rc]
    nd = len(disk)
    eps = 0.05 * unit

    def at(px, py, pz):
        """Cells of wood the bit takes at (px, py, pz), cut away."""
        ci, cj = int((py - y0) / g + 0.5), int((px - x0) / g + 0.5)
        n = 0
        lim = pz + eps
        for di, dj in disk:
            row = floor[ci + di]
            v = row[cj + dj]
            if v > lim:
                n += 1
                row[cj + dj] = pz
        return n

    # engagement = the wood taken per distance travelled, over the bit's width (1 = full width),
    # averaged over the last radius of travel so short moves read true
    win = []

    def engage(cells, ds):
        win.append((cells, ds))
        tc = td = 0.0
        for k in range(len(win) - 1, -1, -1):
            tc += win[k][0]
            td += win[k][1]
            if td >= radius:
                del win[:k]
                break
        return 0.0 if td < 1e-9 else min(1.0, tc * g * g / (2 * radius * td))

    def factor(e):
        f = 1.0 - (1.0 - pct) * min(1.0, max(0.0, (e - 0.5) / 0.5))
        return max(pct, round(f / QUANT) * QUANT)

    out = Toolpath()
    mv = out.moves
    h = radius / 2
    x = y = z = None
    for m in tp.moves:
        k = m.kind
        if k not in ("rapid", "feed", "arc") or x is None or y is None or z is None:
            mv.append(m)
            if k in ("rapid", "feed", "arc"):
                x = x if m.x is None else m.x
                y = y if m.y is None else m.y
                z = z if m.z is None else m.z
            continue
        nz = z if m.z is None else m.z
        if k == "rapid" or nz >= top - 1e-9 and z >= top - 1e-9:
            mv.append(m)   # in the air: no wood, nothing to model
            win.clear()
        else:
            sm = _samples(x, y, z, m, h)
            down = (z - nz) > 0.1 * unit and (z - nz) > 0.05 * math.hypot((m.x if m.x is not None else x) - x,
                                                                           (m.y if m.y is not None else y) - y)
            es, qx, qy = [], x, y
            for px, py, pz in sm:
                es.append(engage(at(px, py, pz), math.hypot(px - qx, py - qy)))
                qx, qy = px, py
            if down:
                mv.append(m)   # ramps and plunges keep their own feed
            elif k == "arc":
                fk = factor(max(es))
                mv.append(m if fk >= 0.999 else Arc(m.x, m.y, m.z, m.i, m.j, m.cw, m.f * fk))
            else:
                # split where the feed factor changes
                fs = [factor(e) for e in es]
                start = 0
                for i in range(1, len(sm) + 1):
                    if i == len(sm) or abs(fs[i] - fs[start]) > 1e-9:
                        px, py, pz = sm[i - 1]
                        if i == len(sm):
                            px = x if m.x is None else m.x
                            py = y if m.y is None else m.y
                            pz = nz
                        mv.append(Feed(px, py, pz, m.f * fs[start]))
                        start = i
        x = x if m.x is None else m.x
        y = y if m.y is None else m.y
        z = nz
    out.x, out.y, out.z = tp.x, tp.y, tp.z
    return out
