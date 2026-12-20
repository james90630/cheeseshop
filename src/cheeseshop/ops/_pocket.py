"""Clear any region: the rings the 'pocket' engine (adapters/pocket.js) works out, cut level by
level. Shared by Pocket: any shape, the joints and the tray / sign blank.

Each level: the rings from the middle out. A ring one stepover out from the last is fed straight
on to; any other ring is entered afresh: up, across, down to the floor the last level left, and a
ramp down along the ring (over more than one lap on a small ring). Adaptive (light, deep): the
rings with nothing inside them (the middle of each area) are cut first at the usual stepdown, then
every other ring at the deep stepdown, each taking only a stepover of new wood, entered from the
cleared middle. Trochoidal: at the deep stepdown the bit runs in small loops (G2 / G3 arcs) that
creep along loop centrelines from the middle out, each turn taking only the step per loop of new
wood; each chain of loops is entered with a helix, and a lap of the walls at each level takes the
corners the loops round off. Slots narrower than the loop are cleared first in plain rings at the
usual stepdown. A finish allowance leaves the walls for one light pass at each level."""
import json
import math
from ..core.paths import z_levels
from ..core.schema import ParamError
from . import _common as c
from . import _engine as E
from ._contour import Loop

ADAPTIVE = "adaptive (light, deep)"
TROCHOIDAL = "trochoidal (loops, deep)"
PATTERN = {"pattern": {"type": "choice", "label": "Pattern", "default": "offset", "options": ["offset", ADAPTIVE, TROCHOIDAL],
                       "help": "offset = rings at the stepover, the usual stepdown; adaptive = a narrow middle first, then thin "
                               "rings at a deep stepdown; trochoidal = small loops that creep along at a deep stepdown, the "
                               "bit never buried (least load on the bit, best in hard wood, aluminium and plastics)"},
           "adaptive_stepover": {"type": "percent", "label": "Adaptive stepover", "default": 15, "min": 3, "max": 40,
                                 "when": {"pattern": [ADAPTIVE]}, "adv": True, "help": "% of the tool diameter per ring"},
           "troch_loop": {"type": "percent", "label": "Loop width", "default": 60, "min": 10, "max": 100,
                          "when": {"pattern": [TROCHOIDAL]}, "adv": True,
                          "help": "% of the tool diameter: how wide each loop is (the slot it cuts is the bit plus this)"},
           "troch_step": {"type": "percent", "label": "Step per loop", "default": 10, "min": 2, "max": 40,
                          "when": {"pattern": [TROCHOIDAL]}, "adv": True,
                          "help": "% of the tool diameter the loop moves on at each turn: the most new wood the bit takes"},
           "adaptive_stepdown": {"type": "length", "label": "Deep stepdown", "default": 12, "min": 0.1,
                                 "when": {"pattern": [ADAPTIVE, TROCHOIDAL]}, "adv": True,
                                 "help": "how deep the thin rings or loops go at once; keep it under the bit's cutting length"}}
DOGBONE = {"dogbone": {"type": "choice", "label": "Corners", "default": "round", "options": ["round", "dogbone", "T-bone"],
                       "help": "round = the bit's radius stays in inside corners; dogbone / T-bone = the bit runs into "
                               "each corner so a square part fits (T-bone: along the longer side, less visible)"}}
REST = {"rest": {"type": "length", "label": "Rest: bigger bit Ø", "default": 0, "min": 0,
                 "help": "0 = clear it all; else only what a bit this size (an earlier step) couldn't reach"},
        "rest_prev": {"type": "bool", "label": "Rest: only what earlier steps left", "default": False,
                      "help": "follows the earlier steps' real cuts (any bit, any shape) and clears only the wood "
                              "they left above this depth: corners, slots, the ridges a ball nose leaves"}}


def call(q, ctx, p, finish=0.0, dogbone="round", rest=0.0, adaptive=False, dogbone_in=None, trochoid=False):
    climb = c.climb(p, ctx)
    so = (p.get("adaptive_stepover", 15) if adaptive else p["stepover"]) / 100 * ctx.tool.diameter
    q = dict(q, toolDia=ctx.tool.diameter, stepover=so, finish=finish, restDia=rest,
             dogbone="none" if dogbone == "round" else dogbone, climb=climb, adaptive=adaptive)
    if trochoid:
        q.update(trochoid=True, loopDia=p.get("troch_loop", 60) / 100 * ctx.tool.diameter)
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
        if loop.L - a < 1e-9:   # at the end of the loop (rounding): round to its start
            a = 0.0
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
        # (at most 50 laps: on a ring that small - the middle of a deep, narrow hole - that is all but a plunge anyway)
        laps = min(50, math.ceil(need / loop.L - 1e-9))
        _lap(tp, loop, 0, laps * loop.L, feed, z=z, z0=z_from)
        _lap(tp, loop, 0, loop.L, feed)


def _unit(ax, ay, bx, by):
    L = math.hypot(bx - ax, by - ay)
    return ((bx - ax) / L, (by - ay) / L) if L > 1e-9 else None


def _side(t, sg):
    """The wall side of travel t: right for climb (sg = 1), left for conventional (sg = -1)."""
    return (t[1] * sg, -t[0] * sg)


def _circle(tp, cx, cy, rt, a0, sweep, sg, f, z0=None, z1=None):
    """Arcs (G2 / G3, at most a half turn each) round (cx, cy) from angle a0 through `sweep`
    radians (counter-clockwise when sg = 1); with z0 and z1 a helix from z0 to z1."""
    n = max(1, math.ceil(sweep / math.pi - 1e-9))
    for k in range(1, n + 1):
        a = a0 + sg * sweep * k / n
        z = None if z1 is None else z0 + (z1 - z0) * k / n
        tp.arc(cx + rt * math.cos(a), cy + rt * math.sin(a), cx - tp.x, cy - tp.y, sg < 0, f, z=z)


def _centres(pts, step):
    """Loop centres every `step` along the polyline, each with its travel direction; a sharp
    corner (over ~30 degrees) is a centre too, so the loops follow it round."""
    segs = [(a, b, t, math.dist(a, b)) for a, b in zip(pts, pts[1:]) for t in [_unit(*a, *b)] if t is not None]
    if not segs:
        return []
    out = [(segs[0][0], segs[0][2])]
    since = 0.0   # length fed since the last centre
    prev_t = segs[0][2]
    for a, b, t, L in segs:
        if prev_t[0] * t[0] + prev_t[1] * t[1] < 0.866 and since > 1e-6:
            out.append((a, t))
            since = 0.0
        prev_t = t
        pos = 0.0
        while since + (L - pos) >= step - 1e-9:
            pos += step - since
            since = 0.0
            out.append(((a[0] + t[0] * pos, a[1] + t[1] * pos), t))
        since += L - pos
    if since > 0.2 * step:
        out.append((segs[-1][1], segs[-1][2]))
    return out


def troch_chain(tp, ctx, pts, rt, step, z_from, z, feed, plunge, ramp, sg):
    """One chain of loops at z: helix down at its start from z_from (the floor already cut), one
    flat turn, then loops along the centreline, each turn moving on to the next centre."""
    cs = _centres([tuple(v) for v in pts], step)
    if not cs:
        return
    (cx, cy), t = cs[0]
    w = _side(t, sg)
    a0 = math.atan2(w[1], w[0])
    _over(tp, ctx, cx + rt * w[0], cy + rt * w[1], z_from, plunge)
    drop = z_from - z
    if drop > 1e-9:
        need = drop / math.tan(math.radians(max(ramp, 0.5)))
        turns = max(1, math.ceil(need / (2 * math.pi * rt) - 1e-9))
        _circle(tp, cx, cy, rt, a0, 2 * math.pi * turns, sg, feed, z_from, z)
    _circle(tp, cx, cy, rt, a0, 2 * math.pi, sg, feed)
    for i in range(len(cs) - 1):
        (cx, cy), _ = cs[i]
        (nx, ny), t1 = cs[i + 1]
        w1 = _side(t1, sg)
        a = math.atan2(tp.y - cy, tp.x - cx)
        b = math.atan2(w1[1], w1[0])
        d = ((b - a) * sg) % (2 * math.pi)
        if d < math.pi:
            d += 2 * math.pi
        _circle(tp, cx, cy, rt, a, d, sg, feed)
        tp.feed(nx + rt * w1[0], ny + rt * w1[1], f=feed)
    (cx, cy), _ = cs[-1]
    _circle(tp, cx, cy, rt, math.atan2(tp.y - cy, tp.x - cx), 2 * math.pi, sg, feed)


def _troch(tp, ctx, comp, rt, p, levels, deep, feed, plunge, ramp):
    sg = 1 if c.climb(p, ctx) else -1
    step = max(0.01, p.get("troch_step", 10) / 100 * ctx.tool.diameter)
    if comp.get("pilot"):
        _seq(tp, ctx, comp["pilot"], levels, feed, plunge, ramp)
    z_prev = ctx.top
    for z in deep:
        for ch in comp["troch"]:
            troch_chain(tp, ctx, ch, rt, step, z_prev, z, feed, plunge, ramp, sg)
        for w in comp.get("lap") or []:
            pts = _nearest([tuple(v) for v in w], tp.x, tp.y) if tp.x is not None else [tuple(v) for v in w]
            _over(tp, ctx, pts[0][0], pts[0][1], z, plunge)
            _lap(tp, Loop(pts), 0, Loop(pts).L, feed)
            tp.feed(pts[0][0], pts[0][1], f=feed)
        z_prev = z


def cut(tp, ctx, data, p, depth, stepdown, feed, plunge, ramp, adaptive=False, adaptive_down=0.0):
    """Cut the rings of every area in `data` (from call) down to `depth`."""
    levels = z_levels(ctx.top, depth, stepdown)
    for comp in data["comps"]:
        if comp.get("troch") is not None:
            _troch(tp, ctx, comp, data["rt"], p, levels, z_levels(ctx.top, depth, adaptive_down or depth),
                   feed, plunge, ramp)
        elif adaptive and comp.get("pilot"):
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
    trochoid = p.get("pattern") == TROCHOIDAL
    if rest and rest <= ctx.tool.diameter + 1e-9:
        raise ParamError(f"the rest bit must be bigger than this {ctx.tool.diameter:g} bit (0 = clear it all)",
                         fix={"set": {"rest": 0}})
    if p.get("rest_prev") and ctx.earlier is not None:
        cell = max(0.05, min(0.5, ctx.tool.radius / 4))
        rects, cell = ctx.earlier(ctx.top - depth, 0.02, cell)
        if rects:
            q = dict(q, cleared=[list(r) for r in rects], clearedCell=cell)
        else:
            ctx.warn("no earlier step reaches this depth here: the whole pocket is cleared")
    data = call(q, ctx, p, finish, dogbone, rest, adaptive, dogbone_in, trochoid)
    if not data["comps"]:
        raise ParamError("nothing to pocket")
    if data.get("region"):
        ctx.targets.append({"polys": data["region"], "z": ctx.top - depth})
    cut(tp, ctx, data, p, depth, p["stepdown"], p["feed"], p["plunge"], p.get("ramp_angle", 3), adaptive,
        p.get("adaptive_stepdown", 0) if adaptive or trochoid else 0)
    return data
