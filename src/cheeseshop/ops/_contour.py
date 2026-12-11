"""Closed outlines and holes of any shape: tool-centre paths, ramped multi-level cutting with
holding tabs, ring pockets and peck-drilled pilot holes. Shared by ops that cut parts."""
from __future__ import annotations
import math
from ..core.paths import z_levels

SEG = 0.6   # max chord on curves, mm


def circle(cx, cy, r, ccw=True):
    n = max(24, math.ceil(2 * math.pi * r / SEG))
    pts = [(cx + r * math.cos(2 * math.pi * k / n), cy + r * math.sin(2 * math.pi * k / n)) for k in range(n)]
    return pts if ccw else pts[::-1]


def ellipse(cx, cy, a, b, off=0.0, ccw=True):
    """Ellipse with semi-axes a (X) and b (Y), moved `off` along its normal (- = inward):
    the tool-centre path for a cutter of radius |off| (valid while |off| < b*b/a)."""
    n = max(48, math.ceil(2 * math.pi * max(a, b) / SEG))
    pts = []
    for k in range(n):
        t = 2 * math.pi * k / n
        nx, ny = b * math.cos(t), a * math.sin(t)
        L = math.hypot(nx, ny)
        pts.append((cx + a * math.cos(t) + off * nx / L, cy + b * math.sin(t) + off * ny / L))
    return pts if ccw else pts[::-1]


def rrect(x0, y0, x1, y1, rc, ccw=True):
    """Rounded rectangle; corner radius rc (0 = sharp). Starts at the bottom-left of the left side."""
    rc = max(0.0, min(rc, (x1 - x0) / 2, (y1 - y0) / 2))
    pts = []

    def arc(cx, cy, a0):
        if rc < 1e-9:
            pts.append((cx, cy))
            return
        n = max(4, math.ceil(math.pi / 2 * rc / SEG))
        for k in range(n + 1):
            a = math.radians(a0 + 90 * k / n)
            pts.append((cx + rc * math.cos(a), cy + rc * math.sin(a)))
    arc(x1 - rc, y0 + rc, -90)
    arc(x1 - rc, y1 - rc, 0)
    arc(x0 + rc, y1 - rc, 90)
    arc(x0 + rc, y0 + rc, 180)
    return pts if ccw else pts[::-1]


class Loop:
    """A closed path walked by arc length (wraps round)."""

    def __init__(self, pts):
        self.p = list(pts)
        self.s = [0.0]
        for a, b in zip(self.p, self.p[1:] + self.p[:1]):
            self.s.append(self.s[-1] + math.dist(a, b))
        self.L = self.s[-1]

    def at(self, s):
        s %= self.L
        lo, hi = 0, len(self.p)
        while hi - lo > 1:
            m = (lo + hi) // 2
            if self.s[m] <= s:
                lo = m
            else:
                hi = m
        a, b = self.p[lo], self.p[(lo + 1) % len(self.p)]
        t = (s - self.s[lo]) / max(self.s[lo + 1] - self.s[lo], 1e-12)
        return a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t

    def walk(self, s0, s1, extra=()):
        """(s, point) strictly after s0 up to and including s1 (0 <= s0 <= s1 <= L): every
        vertex in between, plus points at the arc lengths in `extra` (tab ends)."""
        ss = [v for v in self.s[1:-1] if s0 + 1e-9 < v < s1 - 1e-9]
        ss += [v for v in extra if s0 + 1e-9 < v < s1 - 1e-9]
        ss = sorted(set(ss)) + [s1]
        return [(v, self.at(v)) for v in ss]


def cut_loop(tp, ctx, pts, depth, stepdown, feed, plunge, ramp=4.0, tabs=0, tab_w=6.0, tab_h=1.5, floor=0.0,
             feed_in=False):
    """Cut a closed tool-centre path down to `depth` below the stock top, from a surface already
    at `floor` below it. Each level ramps down along the path (`ramp` degrees), runs the lap,
    then re-runs the ramp stretch flat to clean it. `tabs` holding tabs (tab_w long, tab_h high
    above the bottom), spread evenly away from the ramp; once a level is down to the tab tops,
    later levels hop over them with a rapid. feed_in: when the floor was cut by another job, come
    down to it at the plunge feed from above the stock top (a rapid there would be one into wood
    if that job was skipped)."""
    loop = Loop(pts)
    top = ctx.top - floor
    levels = z_levels(top, depth - floor, stepdown) if depth > floor else []
    if not levels:
        return
    step = top - levels[0]
    rl = min(loop.L / 3, step / math.tan(math.radians(max(ramp, 0.5))))   # ramp length per level
    tab_z = ctx.top - depth + tab_h
    half = (tab_w + 2 * ctx.tool.radius) / 2
    spans = []
    if tabs and tab_h < depth - floor:
        room = loop.L - rl
        for k in range(tabs):
            c = rl + room * (k + 0.5) / tabs
            if c - half > rl and c + half < loop.L:
                spans.append((c - half, c + half))
    cuts = [v for ab in spans for v in ab]
    x0, y0 = loop.at(0)
    tp.rapid(z=ctx.safe_z)
    tp.rapid(x0, y0)
    tp.rapid(z=(ctx.top if feed_in else top) + ctx.clearance)
    tp.feed(z=top, f=plunge)
    z_prev = top
    for z in levels:
        # ramp down over the first stretch (this also clears the previous level's ramp wedge),
        # then the rest of the lap back to the start
        for v, (x, y) in loop.walk(0, rl):
            tp.feed(x, y, z_prev + (z - z_prev) * v / rl, f=feed)
        cur, prev = z, rl
        for v, (x, y) in loop.walk(rl, loop.L, cuts):
            mid = (prev + v) / 2
            in_tab = z < tab_z - 1e-9 and any(a < mid < b for a, b in spans)
            want = tab_z if in_tab else z
            if abs(want - cur) > 1e-9:
                tp.feed(z=want, f=plunge)          # up onto a tab / back down past it
                cur = want
            if in_tab and z_prev <= tab_z + 1e-9:
                tp.rapid(x, y)                     # tab top already cut flat: hop over it
            else:
                tp.feed(x, y, f=feed)
            prev = v
        if abs(cur - z) > 1e-9:
            tp.feed(z=z, f=plunge)
        z_prev = z
    for v, (x, y) in loop.walk(0, rl):            # clean the last ramp's wedge
        tp.feed(x, y, f=feed)
    tp.rapid(z=ctx.safe_z)


def ring_pocket(tp, ctx, path_at, r_in, r_out, depth, stepdown, step, feed, plunge):
    """Clear the band between two offsets of a shape down to `depth`: path_at(d) gives the
    closed tool-centre path at offset d; rings from r_in out to r_out, at most `step` apart."""
    if r_out < r_in - 1e-9:
        return
    n = max(1, math.ceil((r_out - r_in) / step - 1e-9)) if r_out > r_in + 1e-9 else 0
    rings = [r_in + (r_out - r_in) * k / max(n, 1) for k in range(n + 1)]
    levels = z_levels(ctx.top, depth, stepdown)
    first = path_at(rings[0])
    tp.rapid(z=ctx.safe_z)
    tp.rapid(*first[0])
    tp.rapid(z=ctx.top + ctx.clearance)
    tp.feed(z=ctx.top, f=plunge)
    z_prev = ctx.top
    for z in levels:
        if z_prev < ctx.top:   # back to the inner ring over the cleared floor
            tp.rapid(z=z_prev + 0.5)
            tp.rapid(*first[0])
        # helical drop round the inner ring, then a flat lap, then the rings outward
        L = Loop(first)
        for s, (x, y) in L.walk(0, L.L):
            tp.feed(x, y, z_prev + (z - z_prev) * s / L.L, f=feed)
        for x, y in first[1:] + first[:1]:
            tp.feed(x, y, f=feed)
        for r in rings[1:]:
            ring = path_at(r)
            tp.feed(*ring[0], f=feed)
            for x, y in ring[1:] + ring[:1]:
                tp.feed(x, y, f=feed)
        z_prev = z
    tp.rapid(z=ctx.safe_z)


def peck(tp, ctx, pts, depth, peck_depth, plunge, retract=1.0):
    """Pilot holes no wider than the bit: plunge (pecking) at each point."""
    bottom = ctx.top - depth
    for x, y in pts:
        tp.rapid(z=ctx.safe_z)
        tp.rapid(x, y)
        tp.rapid(z=ctx.top + retract)
        cur = ctx.top
        while cur > bottom + 1e-9:
            cur = max(bottom, cur - (peck_depth if peck_depth > 0 else depth))
            tp.feed(z=cur, f=plunge)
            if cur > bottom + 1e-9:
                tp.rapid(z=ctx.top + retract)
                tp.rapid(z=cur + 0.3)
    tp.rapid(z=ctx.safe_z)
