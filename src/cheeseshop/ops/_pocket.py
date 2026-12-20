"""Clear any region: the rings the 'pocket' engine (adapters/pocket.js) works out, cut level by
level. Shared by Pocket: any shape, the joints and the tray / sign blank.

Each level: the rings from the middle out. A ring one stepover out from the last is fed straight
on to; any other ring is entered afresh: up, across, down to the floor the last level left, and a
ramp down along the ring (over more than one lap on a small ring). Adaptive (light, deep): the
rings with nothing inside them (the middle of each area) are cut first at the usual stepdown, then
every other ring at the deep stepdown, each taking only a stepover of new wood, entered from the
cleared middle. A finish allowance leaves the walls for one light pass at each level."""
import json
import math
from ..core.paths import z_levels
from ..core.schema import ParamError
from . import _common as c
from . import _engine as E
from ._contour import Loop

ADAPTIVE = "adaptive (light, deep)"
PATTERN = {"pattern": {"type": "choice", "label": "Pattern", "default": "offset", "options": ["offset", ADAPTIVE],
                       "help": "offset = rings at the stepover, the usual stepdown; adaptive = a narrow middle first, then thin "
                               "rings at a deep stepdown (less load on the bit, faster on a router)"},
           "adaptive_stepover": {"type": "percent", "label": "Adaptive stepover", "default": 15, "min": 3, "max": 40,
                                 "when": {"pattern": [ADAPTIVE]}, "adv": True, "help": "% of the tool diameter per ring"},
           "adaptive_stepdown": {"type": "length", "label": "Adaptive stepdown", "default": 12, "min": 0.1,
                                 "when": {"pattern": [ADAPTIVE]}, "adv": True,
                                 "help": "how deep each thin ring goes at once; keep it under the bit's cutting length"}}
DOGBONE = {"dogbone": {"type": "choice", "label": "Corners", "default": "round", "options": ["round", "dogbone", "T-bone"],
                       "help": "round = the bit's radius stays in inside corners; dogbone / T-bone = the bit runs into "
                               "each corner so a square part fits (T-bone: along the longer side, less visible)"}}
REST = {"rest": {"type": "length", "label": "Rest: bigger bit Ø", "default": 0, "min": 0,
                 "help": "0 = clear it all; else only what a bit this size (an earlier step) couldn't reach"}}


def call(q, ctx, p, finish=0.0, dogbone="round", rest=0.0, adaptive=False, dogbone_in=None):
    climb = c.climb(p, ctx)
    so = (p.get("adaptive_stepover", 15) if adaptive else p["stepover"]) / 100 * ctx.tool.diameter
    q = dict(q, toolDia=ctx.tool.diameter, stepover=so, finish=finish, restDia=rest,
             dogbone="none" if dogbone == "round" else dogbone, climb=climb, adaptive=adaptive)
    if dogbone_in:
        q["dogboneIn"] = list(dogbone_in)
    r = E.call("pocket", q)
    for w in r.get("warnings", []):
        ctx.warn(w)
    if r.get("notes"):
        ctx.note(r["notes"])
    return json.loads(E.pick(r, "pocket.json")["text"])


def _pts(st):
    return [tuple(v) for v in st["pts"]]


def _nearest(pts, x, y):
    k = min(range(len(pts)), key=lambda i: (pts[i][0] - x) ** 2 + (pts[i][1] - y) ** 2)
    return pts[k:] + pts[:k]


def _over(tp, ctx, x, y, floor, plunge, quick=True):
    """Get to (x, y) at `floor` from wherever the tool is: up clear of the stock, across, down
    (quickly to just above the floor already cut, then at the plunge feed)."""
    if tp.x is not None and abs(tp.x - x) < 1e-9 and abs(tp.y - y) < 1e-9 and tp.z is not None and abs(tp.z - floor) < 1e-9:
        return
    lift = ctx.top + ctx.clearance
    if tp.z is None or tp.z < lift:
        tp.rapid(z=lift)
    tp.rapid(x, y)
    if quick and floor < ctx.top - 1e-9:
        tp.rapid(z=min(lift, floor + 0.5))
    tp.feed(z=floor, f=plunge)


def _lap(tp, loop, s0, s1, f, z=None, z0=None):
    """Feed along the loop from arc length s0 to s1 (s1 may pass L: it wraps); with z0 and z the
    tool descends evenly from z0 to z over the stretch."""
    span = s1 - s0
    done = 0.0
    while done < span - 1e-9:
        a = (s0 + done) % loop.L
        b = min(loop.L, a + (span - done))
        for v, (x, y) in loop.walk(a, b):
            if z0 is None:
                tp.feed(x, y, f=f)
            else:
                tp.feed(x, y, z0 + (z - z0) * (done + v - a) / span, f=f)
        done += b - a


def ring(tp, ctx, pts, z_from, z, feed, plunge, ramp):
    """Tool at pts[0], at z_from (above or at z): ramp down along the ring to z, run a lap at z,
    then clean the ramp's stretch. Ends on the ring at z."""
    loop = Loop(pts)
    if loop.L < 1e-6:
        tp.feed(z=z, f=plunge)
        return
    drop = z_from - z
    if drop <= 1e-9:
        _lap(tp, loop, 0, loop.L, feed)
        return
    need = drop / math.tan(math.radians(max(ramp, 0.5)))
    if need <= loop.L:
        _lap(tp, loop, 0, need, feed, z=z, z0=z_from)
        _lap(tp, loop, need, loop.L + need, feed)
    else:   # a small ring: down over more than one lap (a helix), then a flat one
        laps = math.ceil(need / loop.L - 1e-9)
        _lap(tp, loop, 0, laps * loop.L, feed, z=z, z0=z_from)
        _lap(tp, loop, 0, loop.L, feed)


def cut(tp, ctx, data, p, depth, stepdown, feed, plunge, ramp, adaptive=False, adaptive_down=0.0):
    """Cut the rings of every area in `data` (from call) down to `depth`."""
    levels = z_levels(ctx.top, depth, stepdown)
    for comp in data["comps"]:
        if adaptive and comp.get("pilot"):
            _seq(tp, ctx, comp["pilot"], levels, feed, plunge, ramp)
            pilots = [v for st in comp["pilot"] for v in _pts(st)]
            _seq(tp, ctx, comp["seq"], z_levels(ctx.top, depth, adaptive_down or depth), feed, plunge, ramp, pilots, ctx.top - depth)
        else:
            _seq(tp, ctx, comp["seq"], levels, feed, plunge, ramp)
        for w in comp.get("wall") or []:
            pts = _nearest([tuple(v) for v in w], tp.x, tp.y) if tp.x is not None else [tuple(v) for v in w]
            loop = Loop(pts)
            _over(tp, ctx, pts[0][0], pts[0][1], ctx.top, plunge)
            for z in levels:
                tp.feed(z=z, f=plunge)
                _lap(tp, loop, 0, loop.L, feed)
    tp.rapid(z=ctx.safe_z)


def _seq(tp, ctx, seq, levels, feed, plunge, ramp, pilots=None, pilot_floor=None):
    z_prev = ctx.top
    for z in levels:
        for i, st in enumerate(seq):
            pts = _pts(st)
            if not pts:
                continue
            if st["link"] and i > 0 and tp.z is not None and abs(tp.z - z) < 1e-9:
                pts = _nearest(pts, tp.x, tp.y)
                tp.feed(pts[0][0], pts[0][1], f=feed)
                ring(tp, ctx, pts, z, z, feed, plunge, ramp)
            elif pilots:
                # adaptive: down in the cleared middle, then out a stepover onto the ring
                x0, y0 = pts[0]
                px, py = min(pilots, key=lambda v: (v[0] - x0) ** 2 + (v[1] - y0) ** 2)
                _over(tp, ctx, px, py, max(z, pilot_floor), plunge)
                pts = _nearest(pts, px, py)
                tp.feed(pts[0][0], pts[0][1], f=feed)
                ring(tp, ctx, pts, z, z, feed, plunge, ramp)
            else:
                if tp.x is not None:
                    pts = _nearest(pts, tp.x, tp.y)
                _over(tp, ctx, pts[0][0], pts[0][1], z_prev, plunge)
                ring(tp, ctx, pts, z_prev, z, feed, plunge, ramp)
        z_prev = z


def run(tp, ctx, q, p, depth, *, finish=0.0, dogbone="round", rest=0.0, dogbone_in=None):
    """Pocket the shapes in engine query q down to depth, with the step's feeds, stepover,
    stepdown, ramp and pattern (p)."""
    adaptive = p.get("pattern") == ADAPTIVE
    if rest and rest <= ctx.tool.diameter + 1e-9:
        raise ParamError(f"the rest bit must be bigger than this {ctx.tool.diameter:g} bit (0 = clear it all)",
                         fix={"set": {"rest": 0}})
    data = call(q, ctx, p, finish, dogbone, rest, adaptive, dogbone_in)
    if not data["comps"]:
        raise ParamError("nothing to pocket")
    cut(tp, ctx, data, p, depth, p["stepdown"], p["feed"], p["plunge"], p.get("ramp_angle", 3), adaptive,
        p.get("adaptive_stepdown", 0))
    return data
