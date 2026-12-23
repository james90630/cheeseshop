"""Preview polylines, bounds and cycle-time estimate, all from the IR."""
from __future__ import annotations
import math

DEFAULT_TOOL = (3.175, "flat", 0.0)


def _arc_points(sx, sy, sz, m, seg_deg=6):
    cx, cy = sx + m.i, sy + m.j
    r = math.hypot(m.i, m.j)
    a0 = math.atan2(sy - cy, sx - cx)
    a1 = math.atan2(m.y - cy, m.x - cx)
    sweep = a1 - a0
    if m.cw:
        while sweep >= -1e-12:
            sweep -= 2 * math.pi
    else:
        while sweep <= 1e-12:
            sweep += 2 * math.pi
    # chords within 0.005 of the arc (bounds and preview true to it), at most seg_deg apart
    step = min(math.radians(seg_deg), 2 * math.acos(max(-1.0, 1 - 0.005 / r)) if r > 0.005 else math.pi)
    n = max(2, math.ceil(abs(sweep) / step))
    ez = sz if m.z is None else m.z
    return [(cx + r * math.cos(a0 + sweep * t / n), cy + r * math.sin(a0 + sweep * t / n),
             sz + (ez - sz) * t / n) for t in range(1, n + 1)]


def extent(pts):
    if not pts:
        return [math.inf] * 3, [-math.inf] * 3
    cols = list(zip(*pts))
    return [min(c) for c in cols], [max(c) for c in cols]


def _part(moves, x, y, z, tool, rapid_rate):
    """Segments (flat x, y, z lists), extents, times and end state for a run of moves."""
    segs, cur_kind, cur = [], None, None
    pts_all, pts_feed = [], []
    t_feed = t_rapid = t_dwell = dist_feed = 0.0

    def add(kind, p):
        nonlocal cur_kind, cur
        if kind != cur_kind or cur is None:
            cur = [x, y, z] if x is not None else []
            segs.append({"k": kind, "p": cur, "t": list(tool)})
            cur_kind = kind
        cur += (round(p[0], 4), round(p[1], 4), round(p[2], 4))
        pts_all.append(p)
        if kind == "f":
            pts_feed.append(p)

    for m in moves:
        k = m.kind
        if k in ("rapid", "feed"):
            nx = x if m.x is None else m.x
            ny = y if m.y is None else m.y
            nz = z if m.z is None else m.z
            if None in (x, y, z, nx, ny, nz):
                x, y, z = nx, ny, nz
                continue
            d = math.dist((x, y, z), (nx, ny, nz))
            if k == "rapid":
                t_rapid += d / rapid_rate
                add("r", (nx, ny, nz))
            else:
                t_feed += d / m.f
                dist_feed += d
                add("f", (nx, ny, nz))
            x, y, z = nx, ny, nz
        elif k == "arc":
            pts = _arc_points(x, y, z, m)
            prev = (x, y, z)
            for p in pts:
                d = math.dist(prev, p)
                t_feed += d / m.f
                dist_feed += d
                add("f", p)
                prev = p
            x, y, z = m.x, m.y, pts[-1][2]
        elif k == "tool":
            tool = (m.diameter, getattr(m, "shape", "flat"), getattr(m, "angle", 0.0))
            cur = None   # next move starts a new segment, with this tool
        elif k == "dwell":
            t_dwell += m.seconds
    return {"segs": segs, "all": extent(pts_all), "feed": extent(pts_feed), "tf": t_feed, "tr": t_rapid,
            "td": t_dwell, "dist": dist_feed, "end": (x, y, z, tool)}


def analyze(tp, rapid_rate=3000.0, start=(None, None, None), cache=None):
    """With a cache dict and tp.spans (from the job builder), each step's part is kept and reused
    while the step and the point the tool enters it from stay the same."""
    x, y, z = start
    tool = DEFAULT_TOOL
    parts, own = [], []

    def run(moves, key=None):
        nonlocal x, y, z, tool
        if key is not None:
            ck = (key, x, y, z, tool, rapid_rate)
            hit = cache.get(ck)
            if hit is None:
                hit = _part(moves, x, y, z, tool, rapid_rate)
                if len(cache) >= 64:
                    cache.pop(next(iter(cache)))
                cache[ck] = hit
        else:
            hit = _part(moves, x, y, z, tool, rapid_rate)
        parts.append(hit)
        x, y, z, tool = hit["end"]

    i = 0
    for key, i0, i1 in (getattr(tp, "spans", None) or []) if cache is not None else []:
        run(tp.moves[i:i0])
        run(tp.moves[i0:i1], key)
        own.append((key[1], parts[-1]["feed"]))
        i = i1
    run(tp.moves[i:])

    def merged(which):
        lo = [min(p[which][0][k] for p in parts) for k in range(3)]
        hi = [max(p[which][1][k] for p in parts) for k in range(3)]
        return None if lo[0] == math.inf else {"min": [round(v, 4) for v in lo], "max": [round(v, 4) for v in hi]}

    return {
        "segments": [s for p in parts for s in p["segs"]],
        "bounds": merged("all"),
        "cut_bounds": merged("feed"),
        # the same for each step ({step, min, max}: the tool's centre, feed moves), from the marks in tp.spans
        "step_bounds": [{"step": n, "min": [round(v, 4) for v in lo], "max": [round(v, 4) for v in hi]}
                        for n, (lo, hi) in own if lo[0] != math.inf],
        "time_s": round(sum(p["tf"] + p["tr"] for p in parts) * 60 + sum(p["td"] for p in parts), 1),
        "feed_distance": round(sum(p["dist"] for p in parts), 2),
    }
