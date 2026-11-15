"""Toolpath diagnostics for every Cheese Shop op: wasted motion and air cutting.

    python diagnose.py <extracted page folder> [op id ...]

Per op (default parameters, a typical tool) it reports:
  feed      total cutting-feed distance and the job's time estimate
  air-feed  feed moves entirely above the stock top (cutting air at feed rate)
  hi-plunge feed-rate Z moves that start more than the clearance above the stock top
  dup-rapid a rapid made pointless by the next rapid (same axis set again, nothing between)
  lift      a retract that comes straight back down at the same XY
  recut     feed distance that removes no wood: a heightmap replay (flat end mill, radius
            shrunk to 60% so only clear cases count) finds moves through already-cleared space
"""
import base64
import math
import sys
import time

sys.path.insert(0, sys.argv[1])
from cheeseshop import api, ops            # noqa: E402
from cheeseshop.core.job import build       # noqa: E402
from cheeseshop.sim.analyze import _arc_points   # noqa: E402

CELL = 0.4
VBIT = {"vcarve.design": 60, "frame.scroll": 60, "box.vmitre": 90}   # V-bits: cut radius follows the depth
DETAIL = "--detail" in sys.argv


def picture():
    w, h = 80, 60
    pix = bytes(230 if math.hypot(i - 40, j - 30) < 18 else round(255 * i / w * 0.6) for j in range(h) for i in range(w))
    return {"name": "t.png", "w": w, "h": h, "data": base64.b64encode(pix).decode()}


CASES = {   # params and tool for each op's diagnosis (defaults otherwise)
    "relief.image": [({"image": picture(), "width": 80, "res": 0.3, "pass": "roughing"}, 6.35),
                     ({"image": picture(), "width": 80, "res": 0.3, "fStep": 15}, 3.175)],
    "vcarve.design": [({"source": "rosette", "size": 60}, 12)],
    "frame.scroll": [({"around": "rectangle"}, 12)],
    "box.panels": [({"cut": "everything", "stockW": 700}, 3.175)],
    "box.vmitre": [({"chk_bottom": False, "chk_back": False}, 25.4)],
    "stand.phone": [({}, 3.175)],
    "stand.landscape": [({}, 3.175), ({"phone": "Galaxy A16"}, 3.175)],
}


class Grid:
    def __init__(self, x0, y0, x1, y1):
        self.x0, self.y0 = x0 - 5, y0 - 5
        self.nx, self.ny = int((x1 - x0 + 10) / CELL) + 1, int((y1 - y0 + 10) / CELL) + 1
        self.h = [0.0] * (self.nx * self.ny)

    def cut(self, x, y, z, r):
        """Lower the disc to z; True if any cell was above z (wood removed)."""
        h, nx, ny = self.h, self.nx, self.ny
        ci, cj, rc = (x - self.x0) / CELL, (y - self.y0) / CELL, r / CELL
        removed = False
        for j in range(max(0, int(cj - rc)), min(ny - 1, int(cj + rc) + 1) + 1):
            dj = j - cj
            span = rc * rc - dj * dj
            if span < 0:
                continue
            s = math.sqrt(span)
            row = j * nx
            for i in range(max(0, int(ci - s)), min(nx - 1, int(ci + s) + 1) + 1):
                if (i - ci) ** 2 + dj * dj <= rc * rc and h[row + i] > z + 1e-3:
                    h[row + i] = z
                    removed = True
        return removed


def moves(tp):
    """Resolved (kind, x0, y0, z0, x1, y1, z1) for rapids and feeds; arcs split into short feeds."""
    x = y = z = None
    out = []
    for m in tp.moves:
        if m.kind not in ("rapid", "feed", "arc"):
            continue
        nx = x if m.x is None else m.x
        ny = y if m.y is None else m.y
        nz = z if m.z is None else m.z
        if None not in (x, y, z, nx, ny, nz):
            if m.kind == "arc":   # follow the arc, not its chord
                px, py, pz = x, y, z
                for q in _arc_points(x, y, z, m, 4):
                    out.append(("f", px, py, pz, *q))
                    px, py, pz = q
            else:
                out.append(("r" if m.kind == "rapid" else "f", x, y, z, nx, ny, nz))
        x, y, z = nx, ny, nz
    return out


def diagnose(op, params, dia):
    ang = VBIT.get(op)
    job = {"name": "d", "units": "mm", "safe_z": 5, "clearance": 1, "rapid_rate": 3000,
           "tools": {"1": dict({"name": "t", "diameter": dia, "rpm": 18000}, **({"type": "vbit", "angle": ang} if ang else {}))},
           "steps": [{"op": op, "tool": 1, "params": params}]}
    t0 = time.perf_counter()
    try:
        tp, warns = build(job)
    except Exception as e:
        return f"{op}: ERROR {e}"
    res = api.run_job(job)
    mv = moves(tp)
    feed = air = hiplunge = recut = 0.0
    dup = lift = 0
    cb = res["cut_bounds"]
    g = Grid(cb["min"][0] - dia, cb["min"][1] - dia, cb["max"][0] + dia, cb["max"][1] + dia)
    r = 0.6 * dia / 2
    for k, (kind, x0, y0, z0, x1, y1, z1) in enumerate(mv):
        L = math.dist((x0, y0, z0), (x1, y1, z1))
        if kind == "r":
            nxt = mv[k + 1] if k + 1 < len(mv) else None
            if nxt and nxt[0] == "r":
                same_xy = abs(x0 - x1) < 1e-9 and abs(y0 - y1) < 1e-9
                if same_xy and abs(nxt[1] - nxt[4]) < 1e-9 and abs(nxt[2] - nxt[5]) < 1e-9:
                    dup += 1           # two Z-only rapids in a row
                if z1 > z0 and same_xy and abs(nxt[4] - x1) < 1e-9 and abs(nxt[5] - y1) < 1e-9 and nxt[6] < z1:
                    lift += 1          # up and straight back down
            continue
        feed += L
        if min(z0, z1) > 1e-3 and (abs(x1 - x0) > 1e-6 or abs(y1 - y0) > 1e-6):
            air += L
        if abs(x1 - x0) < 1e-9 and abs(y1 - y0) < 1e-9 and z0 > 1.0 + 1e-6 and z1 < z0:
            hiplunge += z0 - max(z1, 1.0)
        if max(z0, z1) < -1e-3:      # below the stock top: does it remove anything?
            n = max(1, int(L / (CELL * 1.5)))
            hit = False
            for s in range(n + 1):
                t = s / n
                zz = z0 + (z1 - z0) * t
                rr = r if ang is None else min(r, 0.6 * -zz * math.tan(math.radians(ang / 2)))
                if g.cut(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, zz, max(rr, CELL * 0.5)):
                    hit = True
            if not hit:
                recut += L
                if DETAIL and L > 0.5:
                    print(f"      recut #{k}: ({x0:.2f},{y0:.2f},{z0:.2f}) -> ({x1:.2f},{y1:.2f},{z1:.2f})  {L:.1f} mm")
    t = time.perf_counter() - t0
    pct = lambda v: f"{v:8.0f} mm ({100 * v / feed:4.1f}%)" if feed else "   -"
    return (f"{op:<18} feed {feed:9.0f} mm  ~{res['time_s'] / 60:6.1f} min | air-feed {pct(air)} | hi-plunge {hiplunge:6.0f} mm"
            f" | dup-rapid {dup:4d} | lift {lift:4d} | recut {pct(recut)}  [{t:.0f}s]")


want = [a for a in sys.argv[2:] if not a.startswith("--")]
for oid in sorted(ops.registry()):
    if want and oid not in want:
        continue
    for params, dia in CASES.get(oid, [({}, 6.35)]):
        print(diagnose(oid, params, dia), flush=True)
