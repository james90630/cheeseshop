"""Shared toolpath building blocks."""
from __future__ import annotations
import math
from .schema import ParamError

EPS = 1e-9


def z_levels(top, depth, stepdown):
    """Equal passes no deeper than stepdown, ending exactly at top - depth."""
    if depth <= 0:
        raise ParamError("depth must be greater than 0")
    sd = stepdown if stepdown > 0 else depth
    n = max(1, math.ceil(depth / sd - 1e-9))
    return [top - depth * (k + 1) / n for k in range(n)]


def approach(tp, ctx, x, y, plunge):
    """Safe Z -> over XY -> clearance plane -> feed to stock top."""
    tp.rapid(z=ctx.safe_z)
    tp.rapid(x=x, y=y)
    tp.rapid(z=ctx.top + ctx.clearance)
    tp.feed(z=ctx.top, f=plunge)


def ramp_entry(tp, a, b, z_from, z_to, angle, feed, plunge, ctx=None):
    """Tool is at a, z_from. Zig-zag ramp along a<->b down to z_to; ends at a, z_to.
    An even number of legs, each dropping the same amount (never steeper than `angle`), so the
    last leg arrives back at a still cutting - no flat run back over the ramp."""
    L = math.hypot(b[0] - a[0], b[1] - a[1])
    if angle <= 0 or L < 1e-6:
        if ctx is not None and angle > 0:
            ctx.warn("no room to ramp; plunging (needs a center-cutting end mill)")
        tp.feed(a[0], a[1], z_to, f=plunge)
        return
    drop = L * math.tan(math.radians(angle))
    legs = 2 * max(1, math.ceil((z_from - z_to) / (2 * drop) - 1e-9))
    for k in range(1, legs + 1):
        tgt = b if k % 2 else a
        tp.feed(tgt[0], tgt[1], z_from + (z_to - z_from) * k / legs, f=feed)


def relocate(tp, ctx, x, y, floor, plunge, lift=0.5):
    """Move to (x, y) over a floor already cut down to `floor`: up `lift` above it, rapid across,
    feed back down - instead of feeding the whole way through cleared space."""
    if tp.x is not None and abs(tp.x - x) < 1e-9 and abs(tp.y - y) < 1e-9:
        return
    tp.rapid(z=min(floor + lift, ctx.top + ctx.clearance))
    tp.rapid(x, y)
    tp.feed(z=floor, f=plunge)


def rect_corners(x0, y0, x1, y1, ccw):
    if ccw:
        return [(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)]
    return [(x0, y0), (x0, y1), (x1, y1), (x1, y0), (x0, y0)]


def full_circle(tp, cx, cy, r, cw, f, z_end=None):
    """Two half arcs starting from (cx + r, cy). Optional Z descent (helix)."""
    z0 = tp.z
    zm = None if z_end is None else z0 + (z_end - z0) / 2
    tp.arc(cx - r, cy, -r, 0, cw, f, z=zm)
    tp.arc(cx + r, cy, r, 0, cw, f, z=z_end)


def arc_by_angle(tp, cx, cy, r, a0, sweep, f, z_end=None):
    """Tool is at angle a0 (deg) on the circle. Cut `sweep` degrees (+ = CCW).
    Split into pieces of at most 180 deg so no G2/G3 is ambiguous; 360 works too.
    With z_end the arc descends evenly (a helical ramp)."""
    n = max(1, math.ceil(abs(sweep) / 180 - 1e-9))
    z0 = tp.z
    for k in range(1, n + 1):
        a = math.radians(a0 + sweep * k / n)
        x, y = cx + r * math.cos(a), cy + r * math.sin(a)
        z = None if z_end is None else z0 + (z_end - z0) * k / n
        tp.arc(x, y, cx - tp.x, cy - tp.y, sweep < 0, f, z=z)


def helix_down(tp, cx, cy, rh, z_from, z_to, angle, cw, f):
    """Tool is at (cx + rh, cy, z_from). Spiral down to z_to at `angle` deg slope,
    then one flat turn to clean the floor. Ends back at (cx + rh, cy, z_to)."""
    pitch = max(1e-3, 2 * math.pi * rh * math.tan(math.radians(max(angle, 0.5))))
    turns = max(1, math.ceil((z_from - z_to) / pitch - 1e-9))
    for t in range(turns):
        full_circle(tp, cx, cy, rh, cw, f, z_end=z_from + (z_to - z_from) * (t + 1) / turns)
    full_circle(tp, cx, cy, rh, cw, f)


def engrave_segments(tp, ctx, segs, depth, stepdown, feed, plunge):
    """Cut straight lines [((x0, y0), (x1, y1)), ...] in the given order.
    Travels between lines at the clearance plane; multi-pass lines go back and forth."""
    levels = z_levels(ctx.top, depth, stepdown)
    lift = ctx.top + ctx.clearance
    tp.rapid(z=ctx.safe_z)
    for a, b in segs:
        tp.rapid(a[0], a[1])
        tp.rapid(z=lift)
        tp.feed(z=ctx.top, f=plunge)
        fwd = True
        for z in levels:
            tp.feed(z=z, f=plunge)
            tp.feed(*(b if fwd else a), f=feed)
            fwd = not fwd
        tp.rapid(z=lift)
    tp.rapid(z=ctx.safe_z)
