"""Landscape speaker stand geometry.

The stand is a block of two glued 19 mm layers standing upright at the phone's speaker end; the
layers stack along the phone's length, so every feature is a 2D shape in the block's face. Face
coordinates: y back from the block's front face, z up from the table (mm), seen from the phone.

Grip layer (the phone's side, cut from that face only): a socket the shape of the phone's end,
`grip` deep and open to the table (the phone's lower long edge stands on the table); in front of
the phone the face is stepped down so the wall over the screen stands only `cover` high; a port
one cutter wide runs through the floor under the speaker grille.
Horn layer (cut from its face that meets the grip layer): the horn, a D-section channel closed
by the grip layer's flat back, from a collector groove under the port to a mouth on the front.

Phone frame: P0 = the phone's back-bottom corner on the table, u = up its width (leaning back by
`lean`), f = towards its screen. A point at (alpha, beta) = P0 + alpha f + beta u.
"""
from __future__ import annotations
import math
from ..core.schema import ParamError
from . import _lsound as S

MIN_WALL = 3.0       # wood between the horn and an outside face
INNER_WALL = 1.5     # between two runs of the horn
TOP_WALL = 6.0       # block above the phone's end
BACK_WALL = 6.0      # block behind the socket, at its top
FRONT_MIN = 4.0      # block in front of the socket at the table
FLOOR_MIN = 4.0      # grip layer floor left under the phone
PORT_W = 3.2         # port slot width (a 1/8" end mill cuts it in one line)
COLLECT_A = PORT_W / 2 + 1.0   # collector half-width: the port lands in it with ~1 mm of glue-up slack
GRILLE_IN, GRILLE_OUT = 7.0, 6.0   # bottom speaker grille: from the phone's middle / short of its side
EXT = 3.0            # the horn's groove runs on past the front face, so it cuts out cleanly
SLOPE = 0.6          # max growth of the horn's half-width or depth per mm
MOUTH_K = (8, 16, 30)          # mouth areas tried, in throats
SIZE_STEP, SIZE_N = 15.0, (4, 3)   # auto size: depth and height steps tried
ROUTES = ("direct", "rise", "dive", "fold", "zig")


class Frame:
    def __init__(self, lean, yb):
        self.c, self.s, self.yb = math.cos(lean), math.sin(lean), yb

    def pt(self, al, be):
        return (self.yb - al * self.c + be * self.s, al * self.s + be * self.c)


# ---------------------------------------------------------------- polylines

def fillet(wps, radii, step=0.5):
    """Polyline through waypoints with round corners (radius per inner waypoint, shrunk to fit).
    -> (points, arc length where each corner's arc starts)."""
    pts, starts, s, cur = [wps[0]], [], 0.0, wps[0]
    for i in range(1, len(wps) - 1):
        p0, p1, p2 = cur, wps[i], wps[i + 1]
        l1, l2 = math.dist(p0, p1), math.dist(p1, p2)
        if l1 < 1e-9 or l2 < 1e-9:
            starts.append(s)
            continue
        d1 = ((p1[0] - p0[0]) / l1, (p1[1] - p0[1]) / l1)
        d2 = ((p2[0] - p1[0]) / l2, (p2[1] - p1[1]) / l2)
        phi = math.acos(max(-1.0, min(1.0, d1[0] * d2[0] + d1[1] * d2[1])))
        if phi < 1e-6:
            starts.append(s + l1)
            continue
        tl = min(radii[i - 1] * math.tan(phi / 2), l1 * 0.999, l2 * 0.5)
        R = tl / math.tan(phi / 2)
        a = (p1[0] - d1[0] * tl, p1[1] - d1[1] * tl)
        s += math.dist(cur, a)
        pts.append(a)
        starts.append(s)
        sg = 1 if d1[0] * d2[1] - d1[1] * d2[0] > 0 else -1
        cen = (a[0] - d1[1] * sg * R, a[1] + d1[0] * sg * R)
        a0 = math.atan2(a[1] - cen[1], a[0] - cen[0])
        n = max(2, math.ceil(R * phi / step))
        for k in range(1, n + 1):
            ang = a0 + sg * phi * k / n
            pts.append((cen[0] + R * math.cos(ang), cen[1] + R * math.sin(ang)))
        s += R * phi
        cur = pts[-1]
    pts.append(wps[-1])
    return pts, starts


def resample(pts, ds):
    """Evenly spaced points along a polyline -> [(y, z, s)]."""
    seg = [(a, b, math.dist(a, b)) for a, b in zip(pts, pts[1:]) if math.dist(a, b) > 1e-9]
    total = sum(L for _, _, L in seg)
    n = max(2, round(total / ds))
    out, k, acc = [], 0, 0.0
    for i in range(n + 1):
        s = total * i / n
        while k < len(seg) - 1 and acc + seg[k][2] < s:
            acc += seg[k][2]
            k += 1
        a, b, L = seg[k]
        u = min(1.0, max(0.0, (s - acc) / L))
        out.append((a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, s))
    return out


def _limit(v, ds):
    """No faster growth than SLOPE per mm either way along the horn (smooth walls)."""
    k = SLOPE * ds
    for i in range(1, len(v)):
        v[i] = min(v[i], v[i - 1] + k)
    for i in range(len(v) - 2, -1, -1):
        v[i] = min(v[i], v[i + 1] + k)


# ---------------------------------------------------------------- the design

def design(P):
    """P: resolved numbers (see stand_landscape.resolve). -> dict of everything."""
    th = math.radians(P["lean"])
    sn, cs = math.sin(th), math.cos(th)
    case = P["caseAdd"] if P["case"] else 0.0
    Tc, Wc, cl, t = P["T"] + case, P["W"] + case, P["fit"], P["t"]
    grip, cover = P["grip"], P["cover"]
    if not 0 < cover <= 3 + 1e-9:
        raise ParamError("the screen cover must be above 0 and at most 3 mm")
    if cover > grip:
        raise ParamError("the screen cover can't be deeper than the grip")
    if t - grip < FLOOR_MIN - 1e-9:
        fits = math.floor((t - FLOOR_MIN) * 10 + 1e-9) / 10
        raise ParamError(f"a {grip:g} mm grip leaves only {t - grip:g} mm of floor in {t:g} mm stock - "
                         f"grip at most {t - FLOOR_MIN:g} mm", fix={"set": {"grip": fits}} if fits >= max(4, cover) else {"goto": "stock"})
    a0, a1, bt = -cl, Tc + cl, Wc + P["endClear"]
    notch_h = a1 * sn + bt * cs
    span = (-a0 * cs + bt * sn) - (-a1 / cs)        # front foot to the socket's back wall top
    D_min, H_min = math.ceil(FRONT_MIN + span + BACK_WALL), math.ceil(notch_h + TOP_WALL)

    # the speaker grille along the phone's end, as heights up it (beta). Facing the screen with
    # the phone upright, x runs from its left side; volume up means the volume side is on top
    W, half = P["W"], P["W"] / 2
    spk, vol = P["speaker"], P["volume"]
    warnings = []
    if spk == "front":
        warnings.append("this phone's speakers fire from the front, not its bottom edge - the horn won't do much for it")
        spk = "right"
    x0, x1 = (half + GRILLE_IN, W - GRILLE_OUT) if spk == "right" else (GRILLE_OUT, half - GRILLE_IN)
    to_b = (lambda x: case / 2 + W - x) if vol == "left" else (lambda x: case / 2 + x)
    blo, bhi = sorted((to_b(x0), to_b(x1)))
    if bhi - blo < 6:
        raise ParamError("the speaker grille is too short for a port - check the phone size")
    base = {"P": P, "th": th, "Tc": Tc, "Wc": Wc, "cl": cl, "t": t, "grip": grip, "cover": cover,
            "notch": (a0, a1, bt), "blo": blo, "bhi": bhi, "grille_len": x1 - x0, "low": (blo + bhi) / 2 < Wc / 2,
            "side": vol, "warnings": warnings, "D_min": D_min, "H_min": H_min}

    if P["size"] == "custom":
        if P["depthD"] < D_min - 1e-9 or P["heightH"] < H_min - 1e-9:
            raise ParamError(f"the block must be at least {D_min} mm deep and {H_min} mm tall for this phone")
        sizes = [(P["depthD"], P["heightH"])]
    elif P["size"] == "smallest":
        sizes = [(D_min, H_min)]
    else:   # depth up to a square face (no deeper than the block is tall); a little taller too
        dmax_ = max(D_min, H_min)
        Ds = sorted({min(D_min + i * SIZE_STEP, dmax_) for i in range(SIZE_N[0])} | {dmax_})
        sizes = [(d, H_min + j * SIZE_STEP) for d in Ds for j in range(SIZE_N[1])]

    table = []
    for Dd, Hh in sizes:
        G = _block(base, Dd, Hh)
        b = _search(G, P)
        if b:
            table.append((Dd, Hh, b, S.band(b["resp"], *S.BASS)))
    if not table:
        raise ParamError("no horn fits this block - make it bigger or use a smaller mouth")
    top = max(q[3] for q in table)
    Dd, Hh, best, _ = min((q for q in table if q[3] >= top - 1.0), key=lambda q: (q[0] * q[1], -q[3]))
    G = _block(base, Dd, Hh)
    fin = _bore(G, P, best["key"], best["Am"], 0.5, S.FREQS) or best
    G.update(bore=fin, table=[(d, h, bass) for d, h, _, bass in table])
    return G


def _block(base, Dd, Hh):
    """Place the phone in a Dd x Hh face: as far back as leaves BACK_WALL behind the socket's top."""
    G = dict(base, D=Dd, H=Hh)
    a0, a1, bt = G["notch"]
    th = G["th"]
    yb = Dd - BACK_WALL - (-a0 * math.cos(th) + bt * math.sin(th))
    fr = Frame(th, yb)
    G["frame"] = fr
    G["port_ends"] = (fr.pt(G["Tc"] / 2, G["blo"]), fr.pt(G["Tc"] / 2, G["bhi"]))
    plen = G["bhi"] - G["blo"]
    floor = G["t"] - G["grip"]
    G["floor"] = floor
    G["port_sec"] = (floor, PORT_W * plen + math.pi * PORT_W ** 2 / 4, 2 * plen + math.pi * PORT_W)
    return G


def _search(G, P):
    """Best route x mouth for this block (coarse)."""
    S0 = P["throat"]
    routes = ROUTES if P["route"] == "auto" else (P["route"],)
    keys = []
    for r in routes:
        if r == "direct":
            keys += [("direct", 1, True, 0.0), ("direct", 1, False, 0.0)]
        elif r == "rise":
            keys += [("rise", 1, True, lam) for lam in (0.5, 1.0)]
        elif r == "dive":
            keys += [("dive", 1, False, lam) for lam in (0.5, 1.0)]
        elif r == "fold":
            keys += [("fold", n, up, 0.0) for n in (3, 5) for up in (True, False)]
        else:
            keys += [("zig", n, up, 0.0) for n in (1, 2, 3) for up in (True, False)]
    best = None
    for key in keys:
        for k in MOUTH_K:
            c = _bore(G, P, key, S0 * k, 2.0, S.QUICK)
            if c and (best is None or c["score"] > best["score"] + 1e-9):
                best = c
    return best


def _mouth(Am, asp, dmax):
    d = min(dmax, math.sqrt(2 * Am / (math.pi * asp)))
    return 2 * Am / (math.pi * d), d


def _route(G, key, am, mid):
    """Waypoints (y, z) and corner radii: along the collector under the port, then lanes out to
    the front face (am: the mouth's half-width, mid: the horn's middle half-width).
    -> (waypoints, radii) or None if it doesn't fit."""
    kind, n, up, lam = key
    fr, ac = G["frame"], G["Tc"] / 2
    Dd, Hh = G["D"], G["H"]
    b0, b1 = (G["blo"], G["bhi"]) if up else (G["bhi"], G["blo"])
    P0, P1 = fr.pt(ac, b0), fr.pt(ac, b1)
    ye, ze = P1
    sp = 2 * am + 2 * INNER_WALL
    zlo, zhi = MIN_WALL + am, Hh - MIN_WALL - am
    yf, yk = MIN_WALL + am, Dd - MIN_WALL - am
    turn = max(4.0, am)
    if kind == "direct":
        if not zlo <= ze <= zhi:
            return None
        return [P0, P1, (-EXT, ze)], [turn]
    if kind in ("rise", "dive"):
        z = ze + (zhi - ze) * lam if kind == "rise" else ze - (ze - zlo) * lam
        if not zlo <= z <= zhi or abs(z - ze) < 2 * turn:
            return None
        return [P0, P1, (ye, z), (-EXT, z)], [turn, turn]
    amid = mid
    if kind == "zig":
        # up and down runs side by side in front of the collector, then out level to the front:
        # the collector flows one way, the first run back the other way beside it, and so on
        sg = 1 if up else -1
        lo_z, hi_z = MIN_WALL + amid, Hh - MIN_WALL - amid
        yc = min(P0[0], P1[0]) - (COLLECT_A + amid + 2 * INNER_WALL)
        pitch = 2 * amid + 2 * INNER_WALL
        ys = [yc - k * pitch for k in range(n)]
        if ys[-1] - am - MIN_WALL < 2 * turn or not lo_z < ze < hi_z or hi_z - lo_z < 4 * turn:
            return None
        W, R = [P0, P1], [turn]
        z = ze
        for k, y in enumerate(ys):
            z_end = lo_z if (sg > 0) == (k % 2 == 0) else hi_z
            if k == n - 1:     # the last run stops where the mouth fits
                z_end = max(zlo, min(zhi, z_end))
            W += [(y, z), (y, z_end)]
            R += [pitch / 2, pitch / 2]
            z = z_end
        W.append((-EXT, z))
        return W, R[:len(W) - 2]
    # inner runs are spaced for the horn's middle width; only the last (mouth) run for the mouth
    sp = 2 * amid + 2 * INNER_WALL
    gaps = [sp] * (n - 2) + [amid + am + 2 * INNER_WALL]
    sg = 1 if up else -1
    zs = [ze]
    for g in gaps:
        zs.append(zs[-1] + sg * g)
    yf, yk = MIN_WALL + amid, Dd - MIN_WALL - amid
    if min(zs[:-1]) < MIN_WALL + amid or max(zs[:-1]) > Hh - MIN_WALL - amid or not zlo <= zs[-1] <= zhi \
            or yk - yf < 4 * amid or ye - yf < 2 * turn:
        return None
    W, R = [P0, P1], [turn]
    for k, z in enumerate(zs):
        y = -EXT if k == n - 1 else (yf if k % 2 == 0 else yk)
        W.append((y, z))
        if k < n - 1:
            W.append((y, zs[k + 1]))
            R += [gaps[k] / 2, gaps[k] / 2]
    return W, R


def _bore(G, P, key, Am, ds, freqs):
    asp, S0, t = P["aspect"], P["throat"], G["t"]
    dmax = t - MIN_WALL
    am, dm = _mouth(Am, asp, dmax)
    r = _route(G, key, am, _mouth(math.sqrt(S0 * Am), asp, dmax)[0])
    if r is None:
        return None
    wps, radii = r
    pts, starts = fillet(wps, radii)
    samp = resample(pts, ds)
    s_m = None
    for (y0, z0, s0), (y1, z1, s1) in zip(samp, samp[1:]):
        if y0 >= 0 > y1:
            s_m = s0 + (s1 - s0) * y0 / (y0 - y1)
            break
    if s_m is None:
        return None
    samp = [q for q in samp if q[2] <= s_m + EXT]
    s_tray = starts[0] if starts else 0.0
    s_last = starts[-1] if starts else 0.0
    L = s_m - s_tray
    if L < 15:
        return None
    Dd, Hh, N = G["D"], G["H"], len(samp)
    kind = P["profile"]
    want, aw, room = [], [], []
    for y, z, s in samp:
        A = S0 * (0.5 + 0.5 * s / max(s_tray, 1e-6)) if s < s_tray else S.profile(kind, s - s_tray, L, S0, Am)
        want.append(A)
        aw.append(_mouth(A, asp, dmax)[0])
        edge = min(Dd - y, z, Hh - z) if s > s_last else min(y, Dd - y, z, Hh - z)
        rm = edge - MIN_WALL
        if s < s_tray:
            rm = min(rm, COLLECT_A)
        room.append(rm)
    a = [max(0.6, min(aw[i], room[i])) for i in range(N)]
    if key[0] in ("fold", "zig"):     # keep clear of the horn's other runs
        ys, zs, ss = [q[0] for q in samp], [q[1] for q in samp], [q[2] for q in samp]
        for _ in range(2):
            lim = []
            for i in range(N):
                m = 1e9
                for j in range(N):
                    if abs(ss[i] - ss[j]) > 2 * (a[i] + a[j]) + 2:
                        m = min(m, math.hypot(ys[i] - ys[j], zs[i] - zs[j]) - a[j])
                lim.append(m - INNER_WALL)
            a = [max(0.6, min(aw[i], room[i], lim[i])) for i in range(N)]
    _limit(a, ds)
    d = [min(dmax, max(1.0, 2 * want[i] / (math.pi * a[i]))) for i in range(N)]
    _limit(d, ds)
    rl = P["lip"]
    if rl > 0:     # the mouth rolls out to the face over a quarter circle
        for i, (y, z, s) in enumerate(samp):
            x = min(s, s_m) - (s_m - rl)
            if x > 0:
                dl = rl - math.sqrt(max(rl * rl - x * x, 0.0))
                a[i] = min(a[i] + dl, max(a[i], z - MIN_WALL), max(a[i], Hh - z - MIN_WALL))
                d[i] = min(dmax, d[i] + dl)
    area = [math.pi * a[i] * d[i] / 2 for i in range(N)]
    secs = [G["port_sec"]]
    for i in range(1, N):
        if samp[i][2] > s_m:
            break
        secs.append((samp[i][2] - samp[i - 1][2], (area[i] + area[i - 1]) / 2, S.d_perimeter(a[i], d[i])))
    resp = S.response(secs, G["grille_len"], freqs)
    mi = max(i for i in range(N) if samp[i][2] <= s_m)
    return {"key": key, "Am": Am, "samp": samp, "a": a, "d": d, "area": area, "s_tray": s_tray, "s_m": s_m, "L": L,
            "resp": resp, "score": S.score(resp), "mouth": (a[mi], d[mi]), "mouth_z": samp[mi][1]}


# ---------------------------------------------------------------- shapes

def _walls(G):
    a0, a1, bt = G["notch"]
    fr, c, tn = G["frame"], math.cos(G["th"]), math.tan(G["th"])
    return (lambda z: fr.yb - a1 / c + z * tn), (lambda z: fr.yb - a0 / c + z * tn)


def socket_poly(G, m):
    """The phone's socket, run out m below the table. Anticlockwise."""
    a0, a1, bt = G["notch"]
    yf, yb = _walls(G)
    fr = G["frame"]
    return [(yf(-m), -m), (yb(-m), -m), fr.pt(a0, bt), fr.pt(a1, bt)]


def step_poly(G, m):
    """Everything in front of the socket's front wall, run out m past the block. Anticlockwise."""
    yf, _ = _walls(G)
    H = G["H"]
    return [(-m, -m), (yf(-m), -m), (yf(H + m), H + m), (-m, H + m)]


def inset(poly, d):
    """A convex anticlockwise polygon moved d inward."""
    n, lines = len(poly), []
    for i in range(n):
        (x0, y0), (x1, y1) = poly[i], poly[(i + 1) % n]
        L = math.hypot(x1 - x0, y1 - y0)
        nx, ny = -(y1 - y0) / L, (x1 - x0) / L
        lines.append(((x0 + nx * d, y0 + ny * d), ((x1 - x0) / L, (y1 - y0) / L)))
    out = []
    for i in range(n):
        (p, u), (q, v) = lines[i - 1], lines[i]
        den = u[0] * v[1] - u[1] * v[0]
        k = ((q[0] - p[0]) * v[1] - (q[1] - p[1]) * v[0]) / den
        out.append((p[0] + u[0] * k, p[1] + u[1] * k))
    return out


def outline(G, corner, r):
    """Tool-centre path round the block (the outline cut outside it), corners rounded."""
    D, H, R = G["D"], G["H"], max(0.0, min(corner, G["D"] / 2, G["H"] / 2))
    pts = []
    for cx, cy, a0 in ((D - R, R, -90), (D - R, H - R, 0), (R, H - R, 90), (R, R, 180)):
        n = max(1, math.ceil((R + r) * math.pi / 2 / 0.6))
        for k in range(n + 1):
            a = math.radians(a0 + 90 * k / n)
            pts.append((cx + (R + r) * math.cos(a), cy + (R + r) * math.sin(a)))
    return pts
