"""G-code -> 3D model: the cut sheet, each part freed from its tabs, and (for ops that know how
they go together) the finished assembly, plus a viewer page that animates sheet -> assembled.

    pip install -r tools/requirements-model.txt
    python tools/gcode_model.py job.nc [--stock 19] [--tool 3.175] [--shape flat|ball|vbit --angle 60]
                                       [--res 0.1] [--margin 5] [--out folder]

Writes, next to the G-code (or into --out):
    job.stl              the sheet as it comes off the machine (parts still in it)
    job-parts/<name>.stl each part on its own, tabs trimmed, sitting on Z=0
    job-assembly.stl     the parts and hardware put together (rudder angle sensor)
    job-model.html       viewer: drag to turn, wheel/pinch to zoom, slider from sheet to assembled
    job.png              shaded top view

The bit is simulated sweeping through a block (Z=0 is the stock top); anything cut to -stock or
deeper goes through. Handles G0/G1/G2/G3 (I/J or R, helical), G90/G91, G20/G21. Parts are found
as material the through-cuts (and cuts that stop within 3 mm of the bottom: tabs) enclose, and are
named from Cheese Shop's "(name: outline)" comments.
"""
import argparse
import base64
import json
import math
import re
import struct
import sys
import time
from pathlib import Path

import numpy as np

WORD = re.compile(r"([A-Z])\s*([-+]?\d*\.?\d+)")
TAB_ALLOW = 3.0          # a cut ending this close to the bottom still frees a part (tabs)
HERE = Path(__file__).resolve().parent


# ---------------------------------------------------------------- G-code
def parse(text, arc_tol=0.01):
    """Tool-tip polyline (N, 3) in mm, arcs flattened, with the comment label each point was cut under."""
    pos = np.array([0.0, 0.0, 50.0])
    pts, labs, names = [pos.copy()], [0], [""]
    motion, absolute, scale = 0, True, 1.0
    for raw in text.splitlines():
        for c in re.findall(r"\(([^)]*)\)", raw):
            names.append(c.strip())
        line = re.sub(r"\(.*?\)|;.*", "", raw).upper()
        words = WORD.findall(line)
        if not words:
            continue
        w = {}
        for k, v in words:
            v = float(v)
            if k == "G":
                g = round(v, 1)
                if g in (0, 1, 2, 3):
                    motion = int(g)
                elif g == 90:
                    absolute = True
                elif g == 91:
                    absolute = False
                elif g == 20:
                    scale = 25.4
                elif g == 21:
                    scale = 1.0
            else:
                w[k] = v * (scale if k in "XYZIJR" else 1)
        if not any(k in w for k in "XYZ"):
            continue
        end = pos.copy()
        for i, k in enumerate("XYZ"):
            if k in w:
                end[i] = w[k] if absolute else pos[i] + w[k]
        lab = len(names) - 1
        if motion in (2, 3):
            cw = motion == 2
            if "R" in w:
                r = w["R"]
                dx, dy = end[0] - pos[0], end[1] - pos[1]
                q = math.hypot(dx, dy) or 1e-9
                h = math.sqrt(max(r * r - q * q / 4, 0))
                sgn = (-1 if cw else 1) * (1 if r > 0 else -1)
                cx, cy = pos[0] + dx / 2 - sgn * h * dy / q, pos[1] + dy / 2 + sgn * h * dx / q
            else:
                cx, cy = pos[0] + w.get("I", 0), pos[1] + w.get("J", 0)
            rad = math.hypot(pos[0] - cx, pos[1] - cy)
            a0 = math.atan2(pos[1] - cy, pos[0] - cx)
            a1 = math.atan2(end[1] - cy, end[0] - cx)
            sw = a1 - a0
            if cw and sw >= -1e-9:
                sw -= 2 * math.pi
            if not cw and sw <= 1e-9:
                sw += 2 * math.pi
            step = 2 * math.acos(max(-1.0, 1 - arc_tol / rad)) if rad > arc_tol else math.pi / 4
            n = max(2, int(math.ceil(abs(sw) / max(step, 1e-3))))
            for k in range(1, n + 1):
                t = k / n
                a = a0 + sw * t
                pts.append(np.array([cx + rad * math.cos(a), cy + rad * math.sin(a), pos[2] + (end[2] - pos[2]) * t]))
                labs.append(lab)
            pts[-1] = end.copy()
        else:
            pts.append(end.copy())
            labs.append(lab)
        pos = end
    return np.array(pts), np.array(labs), names


# ---------------------------------------------------------------- material removal
def sweep(pts, shape, radius, angle, res, margin, stock):
    """Height map of the stock top after every move."""
    below = np.concatenate([[False], (pts[1:, 2] < 0) | (pts[:-1, 2] < 0)])
    xy = pts[below | np.roll(below, -1), :2]
    if not len(xy):
        sys.exit("nothing in the file cuts below Z0")
    lo = xy.min(0) - radius - margin
    hi = xy.max(0) + radius + margin
    nx, ny = (np.ceil((hi - lo) / res).astype(int) + 1)
    H = np.zeros((ny, nx), np.float32)
    xs = lo[0] + np.arange(nx) * res
    ys = lo[1] + np.arange(ny) * res
    tan_half = math.tan(math.radians(angle) / 2) if shape == "vbit" else 1.0
    for a, b in zip(pts[:-1], pts[1:]):
        if a[2] >= 0 and b[2] >= 0:
            continue
        i0 = max(int((min(a[0], b[0]) - radius - lo[0]) / res), 0)
        i1 = min(int((max(a[0], b[0]) + radius - lo[0]) / res) + 2, nx)
        j0 = max(int((min(a[1], b[1]) - radius - lo[1]) / res), 0)
        j1 = min(int((max(a[1], b[1]) + radius - lo[1]) / res) + 2, ny)
        if i0 >= i1 or j0 >= j1:
            continue
        cx = xs[i0:i1][None, :]
        cy = ys[j0:j1][:, None]
        d = b - a
        L2 = d[0] ** 2 + d[1] ** 2
        if shape == "flat":
            # covered while the XY path is within the radius; Z is linear along the move,
            # so the lowest Z over the covered stretch is at one of its ends
            if L2 < 1e-12:
                hit = (cx - a[0]) ** 2 + (cy - a[1]) ** 2 <= radius * radius
                z = np.where(hit, min(a[2], b[2]), np.inf)
            else:
                ex, ey = a[0] - cx, a[1] - cy
                B = 2 * (d[0] * ex + d[1] * ey)
                C = ex * ex + ey * ey - radius * radius
                disc = B * B - 4 * L2 * C
                ok = disc >= 0
                s = np.sqrt(np.where(ok, disc, 0))
                ta, tb = (-B - s) / (2 * L2), (-B + s) / (2 * L2)
                ok &= (tb >= 0) & (ta <= 1)
                t1, t2 = np.clip(ta, 0, 1), np.clip(tb, 0, 1)
                z = np.where(ok, np.minimum(a[2] + d[2] * t1, a[2] + d[2] * t2), np.inf)
        else:
            n = max(1, int(math.ceil(math.sqrt(L2 + d[2] ** 2) / (res / 2))))
            z = np.full((j1 - j0, i1 - i0), np.inf)
            for t in np.linspace(0, 1, n + 1):
                p = a + d * t
                r2 = (cx - p[0]) ** 2 + (cy - p[1]) ** 2
                inside = r2 <= radius * radius
                prof = (radius - np.sqrt(np.maximum(radius * radius - r2, 0))) if shape == "ball" else np.sqrt(r2) / tan_half
                z = np.minimum(z, np.where(inside, p[2] + prof, np.inf))
        blk = H[j0:j1, i0:i1]
        np.minimum(blk, z.astype(np.float32), out=blk)
    np.maximum(H, -stock, out=H)
    return H, lo


# ---------------------------------------------------------------- parts
def find_parts(H, lo, res, stock, pts, labs, names):
    from scipy import ndimage
    through = H <= -stock + 1e-4
    free = H <= -stock + TAB_ALLOW
    comp, n = ndimage.label(~free)
    border = set(np.unique(np.concatenate([comp[0], comp[-1], comp[:, 0], comp[:, -1]])))
    parts = []
    for k in range(1, n + 1):
        if k in border:
            continue
        filled = ndimage.binary_fill_holes(comp == k)
        if filled.sum() * res * res < 4:          # crumbs
            continue
        mask = filled & ~through
        jj, ii = np.nonzero(mask)
        bb = (lo[0] + ii.min() * res, lo[1] + jj.min() * res, lo[0] + ii.max() * res, lo[1] + jj.max() * res)
        parts.append({"name": None, "mask": mask, "filled": filled, "bbox": bb,
                      "centre": np.array([(bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2])})
    # names from "(name: outline)" comments: the outline's cut points centre on its part
    for li, nm in enumerate(names):
        m = re.match(r"^(.+?):\s*outline$", nm)
        if not m:
            continue
        sel = (labs == li) & (pts[:, 2] < 0)
        if not sel.any():
            continue
        c = pts[sel, :2].mean(0)
        free_parts = [p for p in parts if p["name"] is None]
        if free_parts:
            min(free_parts, key=lambda p: np.linalg.norm(p["centre"] - c))["name"] = m.group(1).strip()
    for i, p in enumerate(parts):
        p["name"] = p["name"] or f"part {i + 1}"
    waste = ~through & ~np.any([p["filled"] for p in parts], axis=0) if parts else ~through
    return parts, waste


def holes(part, H, lo, res, stock):
    """Through holes inside a part: centre (x, y) and diameter."""
    from scipy import ndimage
    h = part["filled"] & (H <= -stock + 1e-4)
    lab, n = ndimage.label(h)
    out = []
    for k in range(1, n + 1):
        jj, ii = np.nonzero(lab == k)
        out.append({"c": np.array([lo[0] + ii.mean() * res, lo[1] + jj.mean() * res]),
                    "d": 2 * math.sqrt(len(ii) * res * res / math.pi)})
    return out


# ---------------------------------------------------------------- meshes
def surface(H, solid, lo, res, stock, zstep=0.5):
    """Closed surface of the solid cells via marching cubes on f = min(H - z, z + stock)."""
    from skimage.measure import marching_cubes
    jj, ii = np.nonzero(solid)
    if not len(ii):
        return np.zeros((0, 3), np.float32), np.zeros((0, 3), np.int64)
    j0, j1, i0, i1 = max(jj.min() - 2, 0), jj.max() + 3, max(ii.min() - 2, 0), ii.max() + 3
    Hc, Sc = H[j0:j1, i0:i1], solid[j0:j1, i0:i1] & (H[j0:j1, i0:i1] > -stock + 1e-4)
    zs = np.unique(np.concatenate([np.arange(-stock - zstep, zstep + 1e-9, zstep), [-stock, 0.0]]))
    F = np.full((len(zs), Hc.shape[0] + 2, Hc.shape[1] + 2), -1.0, np.float32)
    for k, z in enumerate(zs):
        f = np.minimum(Hc - z, z + stock)
        f[~Sc] = -1.0
        F[k, 1:-1, 1:-1] = f
    verts, faces, _, _ = marching_cubes(F, level=0.0, allow_degenerate=False)
    k = np.clip(np.floor(verts[:, 0]).astype(int), 0, len(zs) - 2)
    z = zs[k] + (verts[:, 0] - k) * (zs[k + 1] - zs[k])
    x = lo[0] + (i0 + verts[:, 2] - 1) * res
    y = lo[1] + (j0 + verts[:, 1] - 1) * res
    v = np.column_stack([x, y, z]).astype(np.float64)
    f = faces.astype(np.int64)
    if volume(v, f) < 0:
        f = f[:, ::-1]
    return v, f


def volume(v, f):
    t = v[f]
    return np.einsum("ij,ij->i", t[:, 0], np.cross(t[:, 1], t[:, 2])).sum() / 6


def reduce(v, f, budget):
    if budget and len(f) > budget:
        import fast_simplification
        v, f = fast_simplification.simplify(v.astype(np.float32), f, target_reduction=1 - budget / len(f))
    return np.asarray(v, np.float64), np.asarray(f, np.int64)


def prism(outline, z0, z1, hole=None):
    """Solid from a closed XY outline (and an optional hole with the same point count)."""
    o = np.asarray(outline, float)
    n = len(o)
    V, F = [], []
    if hole is None:
        V = [[*p, z0] for p in o] + [[*p, z1] for p in o] + [[*o.mean(0), z0], [*o.mean(0), z1]]
        cb, ct = 2 * n, 2 * n + 1
        for i in range(n):
            j = (i + 1) % n
            F += [[i, j, n + j], [i, n + j, n + i], [cb, j, i], [ct, n + i, n + j]]
    else:
        h = np.asarray(hole, float)
        V = [[*p, z0] for p in o] + [[*p, z1] for p in o] + [[*p, z0] for p in h] + [[*p, z1] for p in h]
        ob, ot, hb, ht = 0, n, 2 * n, 3 * n
        for i in range(n):
            j = (i + 1) % n
            F += [[ob + i, ob + j, ot + j], [ob + i, ot + j, ot + i],          # outer wall
                  [hb + j, hb + i, ht + i], [hb + j, ht + i, ht + j],          # hole wall
                  [ot + i, ot + j, ht + j], [ot + i, ht + j, ht + i],          # top ring
                  [ob + j, ob + i, hb + i], [ob + j, hb + i, hb + j]]          # bottom ring
    v, f = np.array(V, float), np.array(F, np.int64)
    if volume(v, f) < 0:
        f = f[:, ::-1]
    return v, f


def circle(c, r, n=48):
    a = np.linspace(0, 2 * math.pi, n, endpoint=False)
    return np.column_stack([c[0] + r * np.cos(a), c[1] + r * np.sin(a)])


def hexagon(c, r_corner, n=48):
    """Hexagon sampled at n points (so it can pair with a circle of n points)."""
    a = np.linspace(0, 2 * math.pi, n, endpoint=False)
    sector = (a + math.pi / 6) % (math.pi / 3) - math.pi / 6
    rr = r_corner * math.cos(math.pi / 6) / np.cos(sector)
    return np.column_stack([c[0] + rr * np.cos(a), c[1] + rr * np.sin(a)])


def box(x0, y0, x1, y1, z0, z1):
    return prism([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z0, z1)


def write_stl(path, meshes):
    tris = np.concatenate([v[f] for v, f in meshes if len(f)]).astype(np.float32)
    n = np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0])
    n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
    rec = np.zeros(len(tris), dtype=[("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")])
    rec["n"], rec["v"] = n, tris
    with open(path, "wb") as fh:
        fh.write(b"Cheese Shop gcode_model".ljust(80, b" "))
        fh.write(struct.pack("<I", len(tris)))
        fh.write(rec.tobytes())


def preview(path, H, stock):
    from PIL import Image
    gy, gx = np.gradient(H.astype(np.float64))
    shade = np.clip(0.75 + (-gx - gy) * 0.6, 0.25, 1.0)
    img = np.clip(shade * (1 - (-H / stock) * 0.6), 0, 1) * 235
    rgb = np.stack([img * 0.98, img * 0.93, img * 0.82], -1).astype(np.uint8)
    rgb[H <= -stock + 1e-4] = (40, 44, 52)
    Image.fromarray(rgb[::-1]).save(path)


# ---------------------------------------------------------------- transforms
def rot(axis, ang):
    x, y, z = np.asarray(axis, float) / np.linalg.norm(axis)
    c, s, C = math.cos(ang), math.sin(ang), 1 - math.cos(ang)
    return np.array([[c + x * x * C, x * y * C - z * s, x * z * C + y * s],
                     [y * x * C + z * s, c + y * y * C, y * z * C - x * s],
                     [z * x * C - y * s, z * y * C + x * s, c + z * z * C]])


def place(v, item):
    """Final position: pivot c moved to p, turned by ang about axis."""
    R = rot(item["axis"], item["ang"])
    return (v - item["c"]) @ R.T + item["p"]


# ---------------------------------------------------------------- assemblies
def steel_screw(c, head_d, head_h, shank_d, top, length):
    return [prism(circle(c, head_d / 2, 32), top, top + head_h), prism(circle(c, shank_d / 2, 24), top - length, top)]


def rudder_sensor(parts, H, lo, res, stock):
    """Put the AS5600 rudder angle sensor together from its cut parts; returns (placements, hardware, notes)."""
    by = {p["name"]: p for p in parts}
    if not all(k in by for k in ("base", "cap", "arm")):
        return None
    base, cap, arm = by["base"], by["cap"], by["arm"]
    T = stock

    def cell(x, y):
        return int(round((y - lo[1]) / res)), int(round((x - lo[0]) / res))

    def ring(part, c, r0, r1):
        jj, ii = np.nonzero(part["mask"])
        x, y = lo[0] + ii * res, lo[1] + jj * res
        r = np.hypot(x - c[0], y - c[1])
        sel = (r >= r0) & (r <= r1)
        return H[jj[sel], ii[sel]], r[sel]

    axis = base["centre"]
    # cap: shaft bore at its centre, magnet chamber around it
    ch = holes(cap, H, lo, res, T)
    bore = min(ch, key=lambda h: np.linalg.norm(h["c"] - cap["centre"]))
    cc = bore["c"]
    hz, _ = ring(cap, cc, bore["d"] / 2 + 0.3, bore["d"] / 2 + 1.5)
    chamber = -float(np.median(hz))
    hz, rr = ring(cap, cc, 0, 12)
    chamber_d = 2 * float(rr[np.abs(hz + chamber) < 0.05].max()) + 2 * res
    bolt_d = round(bore["d"] - 0.2)
    head_h, mag_t = 4.0, 2.5
    head_ac = chamber_d - 2
    mag_d = min(6.0, head_ac)
    # base: board pocket under the shaft, cable channel to the edge, pilots and mounting holes
    j, i = cell(*axis)
    pdepth = -float(H[j, i])
    floor = base["mask"] & (np.abs(H + pdepth) < 0.05)

    def run(line, k):           # extent of the floor through the middle (corner reliefs don't count)
        a = b = k
        while a > 0 and line[a - 1]:
            a -= 1
        while b < len(line) - 1 and line[b + 1]:
            b += 1
        return a, b
    a_, b_ = run(floor[j], i)
    i_off = i + int(round(5 / res))      # beside the middle, clear of the cable channel
    c_, d_ = run(floor[:, i_off], j) if floor[j, i_off] else run(floor[:, i], j)
    px0, px1 = lo[0] + (a_ - 0.5) * res, lo[0] + (b_ + 0.5) * res
    py0, py1 = lo[1] + (c_ - 0.5) * res, lo[1] + (d_ + 0.5) * res
    bh = holes(base, H, lo, res, T)
    pilots = [h["c"] for h in bh if h["d"] < 4.5]
    mounts = [h["c"] for h in bh if h["d"] >= 4.5]
    yb0 = base["bbox"][1]
    jj, ii = np.nonzero(base["mask"])
    x, y = lo[0] + ii * res, lo[1] + jj * res
    sel = (np.abs(x - axis[0]) < 0.3) & (y > yb0 + 2) & (y < py0 - 2)
    ch_depth = -float(np.median(H[jj[sel], ii[sel]])) if sel.any() else 5.0
    jsel = cell(axis[0], (yb0 + py0) / 2)[0]
    row = base["mask"][jsel] & (H[jsel] < -0.5)
    ch_w = 0.0
    if row[i]:
        a_, b_ = run(row, i)
        ch_w = (b_ - a_ + 1) * res
    cable_d = max(ch_w - 0.5, 3.0)
    # arm: hub = its biggest hole
    hub = max(holes(arm, H, lo, res, T), key=lambda h: h["d"])["c"]

    washer_t = 1.5
    place_ = {
        "base": dict(c=np.array([*axis, 0.0]), p=np.array([*axis, 0.0]), axis=[1, 0, 0], ang=0.0, explode=0),
        "cap": dict(c=np.array([*cc, 0.0]), p=np.array([*axis, 0.0]), axis=[1, 0, 0], ang=math.pi, explode=75),
        "arm": dict(c=np.array([*hub, 0.0]), p=np.array([*axis, 2 * T + washer_t]), axis=[1, 0, 0], ang=0.0, explode=135),
    }
    if "jig" in by:
        jig = by["jig"]
        side = (base["bbox"][2] - base["bbox"][0]) / 2 + (jig["bbox"][2] - jig["bbox"][0]) / 2 + 25
        place_["jig"] = dict(c=np.array([*jig["centre"], 0.0]), p=np.array([axis[0] + side, axis[1], 0.0]),
                             axis=[1, 0, 0], ang=0.0, explode=0, aside=True)

    STEEL, MAG, NYLON, PCB, CHIP, CABLE = "#9ea3aa", "#5a5d66", "#f1efe6", "#2f7a46", "#1b1b1d", "#202124"
    bolt_len = 5 * math.ceil((T + 25) / 5)
    screw_len = next((L for L in (12.7, 15.9, 19.05, 25.4, 31.75, 38.1, 44.45, 50.8) if L >= 1.5 * T), 50.8)
    hw = []

    def add(name, meshes, color, explode, group=None):
        hw.append({"name": name, "meshes": meshes, "color": color, "explode": explode, "group": group or name})

    ax3 = lambda z: np.array([axis[0], axis[1], z])
    add("sensor board (AS5600)", [box(px0 + 0.15, py0 + 0.15, px1 - 0.15, py1 - 0.15, -pdepth, -pdepth + 1.6)], PCB, 30)
    add("AS5600 chip", [box(axis[0] - 2.45, axis[1] - 1.95, axis[0] + 2.45, axis[1] + 1.95, -pdepth + 1.6, -pdepth + 3.1)], CHIP, 30)
    # the cable lies in the channel, from the pocket out past the base edge (-Y): a cylinder laid down
    L = (py0 + 1.0) - (yb0 - 40)
    v, f = prism(circle((0, 0), cable_d / 2, 20), 0, L)
    v = v[:, [0, 2, 1]]
    v[:, 1] = (py0 + 1.0) - v[:, 1]
    v[:, 0] += axis[0]
    v[:, 2] += -ch_depth + cable_d / 2
    if volume(v, f) < 0:
        f = f[:, ::-1]
    add("sensor cable", [(v, f)], CABLE, 30)
    add("magnet", [prism(circle(axis, mag_d / 2), chamber - head_h - mag_t, chamber - head_h)], MAG, 50, "shaft")
    add(f"M{bolt_d}x{bolt_len} hex bolt",
        [prism(hexagon(axis, head_ac / 2), chamber - head_h, chamber),
         prism(circle(axis, bolt_d / 2, 32), chamber, chamber + bolt_len)], STEEL, 50, "shaft")
    add("nylon washer", [prism(circle(axis, bolt_d + 0.2 + 2.5 * 1.2), T, T + washer_t, hole=circle(axis, bolt_d / 2 + 0.2))], NYLON, 110)
    nut_r = (bolt_d * 1.67) / math.sqrt(3)
    top = 2 * T + washer_t          # top of the arm
    for k in range(2):
        add(f"M{bolt_d} nut {k + 1}", [prism(hexagon(axis, nut_r), top + k * 0.8 * bolt_d, top + (k + 1) * 0.8 * bolt_d,
                                              hole=circle(axis, bolt_d / 2))], STEEL, 160 + 15 * k, "nuts")
    for k, c in enumerate(pilots):
        add(f"#8 cap screw {k + 1}", steel_screw(c, 7.9, 2.4, 4.2, T, screw_len), STEEL, 190, "cap screws")
    for k, c in enumerate(mounts):
        add(f"#10 mounting screw {k + 1}", steel_screw(c, 9.5, 3.0, 4.8, 0.0, T + 19), STEEL, 35, "mounting screws")

    def inch(mm):
        return {12.7: '1/2"', 15.9: '5/8"', 19.05: '3/4"', 25.4: '1"', 31.75: '1-1/4"', 38.1: '1-1/2"',
                44.45: '1-3/4"', 50.8: '2"'}.get(mm, f"{mm:g} mm")
    notes = [f"shaft axis at X{axis[0]:.2f} Y{axis[1]:.2f}; board pocket {pdepth:.2f} deep, {px1 - px0:.1f} x {py1 - py0:.1f}",
             f"magnet chamber {chamber:.2f} deep, Ø{chamber_d:.1f}; shaft bore Ø{bore['d']:.2f} -> M{bolt_d} bolt",
             f"hardware: M{bolt_d}x{bolt_len} bolt, {mag_d:g}x{mag_t:g} magnet, nylon washer, 2 M{bolt_d} nuts, "
             f"{len(pilots)} #8 x {inch(screw_len)} cap screws, {len(mounts)} #10 mounting screws"]
    return place_, hw, notes


ASSEMBLIES = [(re.compile(r"rudder angle sensor", re.I), rudder_sensor)]


# ---------------------------------------------------------------- viewer
def b64(a):
    return base64.b64encode(np.ascontiguousarray(a).tobytes()).decode()


def item_json(name, color, group, v, f, c, keys, axis, angs, kind):
    v = np.asarray(v, np.float32)
    f = np.asarray(f, np.uint32)
    return {"name": name, "color": color, "group": group, "kind": kind,
            "c": [float(x) for x in c], "p": [[float(x) for x in k] for k in keys],
            "axis": [float(x) for x in axis], "ang": [float(a) for a in angs],
            "v": b64(v), "f": b64(f)}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("gcode")
    ap.add_argument("--stock", type=float, help="stock thickness, mm (default: the deepest cut)")
    ap.add_argument("--tool", type=float, help="bit diameter, mm (default: read from a D... comment)")
    ap.add_argument("--shape", choices=["flat", "ball", "vbit"], default="flat")
    ap.add_argument("--angle", type=float, default=60, help="V-bit included angle")
    ap.add_argument("--res", type=float, help="grid size, mm (default: 0.1, coarser for big sheets)")
    ap.add_argument("--margin", type=float, default=5, help="stock shown beyond the cuts, mm")
    ap.add_argument("--faces", type=int, default=150_000, help="triangle budget per part STL")
    ap.add_argument("--out", help="output folder (default: next to the G-code)")
    a = ap.parse_args()

    sys.stdout.reconfigure(line_buffering=True)
    t0 = time.time()
    src = Path(a.gcode)
    text = src.read_text(errors="ignore")
    if a.tool is None:
        m = re.search(r"\bD(\d+\.?\d*)", " ".join(re.findall(r"\(([^)]*)\)", text)))
        if not m:
            sys.exit("the bit diameter isn't in the file: pass --tool")
        a.tool = float(m.group(1))
    pts, labs, names = parse(text)
    if a.stock is None:
        a.stock = round(-pts[:, 2].min(), 3)
    T = a.stock
    out = Path(a.out) if a.out else src.parent
    out.mkdir(parents=True, exist_ok=True)
    stem = src.stem
    op = next((m.group(1) for n in names if (m := re.match(r"^\d+:\s*(.+?)\s+with\s+T\d+", n))), stem)
    if a.res is None:           # keep the grid near 4 million cells: 0.1 mm for small jobs
        cut = pts[pts[:, 2] < 0, :2]
        span = (cut.max(0) - cut.min(0) + a.tool + 2 * a.margin) if len(cut) else np.array([100.0, 100.0])
        a.res = max(0.1, math.ceil(math.sqrt(span[0] * span[1] / 4e6) / 0.05) * 0.05)
    print(f"{op}: {len(pts)} points, {a.shape} bit Ø{a.tool} mm, stock {T} mm, deepest {pts[:, 2].min():.2f}, "
          f"grid {a.res:g} mm")

    H, lo = sweep(pts, a.shape, a.tool / 2, a.angle, a.res, a.margin, T)
    preview(out / f"{stem}.png", H, T)
    parts, waste = find_parts(H, lo, a.res, T, pts, labs, names)
    print(f"sheet {H.shape[1] * a.res:.0f} x {H.shape[0] * a.res:.0f} mm; parts: {', '.join(p['name'] for p in parts) or 'none'} "
          f"({time.time() - t0:.0f}s)")

    wv, wf = surface(H, waste, lo, a.res, T)
    meshes = {}
    for p in parts:
        meshes[p["name"]] = reduce(*surface(H, p["mask"], lo, a.res, T), a.faces)
    wv, wf = reduce(wv, wf, 2 * a.faces)
    write_stl(out / f"{stem}.stl", [(wv, wf)] + list(meshes.values()))
    pdir = out / f"{stem}-parts"
    pdir.mkdir(exist_ok=True)
    for name, (v, f) in meshes.items():
        v = v - [v[:, 0].min(), v[:, 1].min(), -T]
        write_stl(pdir / f"{re.sub(r'[^A-Za-z0-9 _-]', '', name).strip() or 'part'}.stl", [(v, f)])
    print(f"meshes done ({time.time() - t0:.0f}s)")

    asm = None
    for pat, fn in ASSEMBLIES:
        if pat.search(op):
            asm = fn(parts, H, lo, a.res, T)
            break

    # viewer items: keyframes = in the sheet, lifted out, exploded, assembled
    lift = T + 20
    items = []
    sheet_c = np.array([lo[0] + H.shape[1] * a.res / 2, lo[1] + H.shape[0] * a.res / 2, 0])
    vv, ff = reduce(wv, wf, 60_000)
    items.append(item_json("sheet (waste)", "#c9c2ae", "sheet", vv, ff, sheet_c, [sheet_c] * 4, [1, 0, 0], [0] * 4, "sheet"))
    tints = ["#efe9da", "#e4ebef", "#efe4dc", "#e6efe3", "#ece3ee", "#eeeedd"]
    placed, assembled = {}, []
    spread_x = lo[0]
    for k, p in enumerate(parts):
        v, f = meshes[p["name"]]
        c = np.array([*p["centre"], 0.0])
        if asm and p["name"] in asm[0]:
            pl = asm[0][p["name"]]
            c = pl["c"]
            fin = pl["p"]
            ex = fin + [0, 0, pl["explode"]]
            keys = [c, c + [0, 0, lift], ex, fin]
            angs = [0, 0, pl["ang"], pl["ang"]]
            axis = pl["axis"]
            if not pl.get("aside"):     # the jig is a setup tool, not part of the sensor
                assembled.append((place(v, {"c": c, "p": fin, "axis": axis, "ang": pl["ang"]}), f))
        else:
            w = p["bbox"][2] - p["bbox"][0]
            fin = np.array([spread_x + w / 2, lo[1] - (p["bbox"][3] - p["bbox"][1]) / 2 - 30, 0.0])
            spread_x += w + 15
            keys = [c, c + [0, 0, lift], fin + [0, 0, lift], fin]
            angs, axis = [0] * 4, [1, 0, 0]
        vv, ff = reduce(v, f, 40_000)
        items.append(item_json(p["name"], tints[k % len(tints)], p["name"], vv, ff, c, keys, axis, angs, "part"))
    notes = []
    if asm:
        _, hw, notes = asm
        for h in hw:
            for v, f in h["meshes"]:
                c = np.array([*v[:, :2].mean(0), 0.0])
                fin = c
                items.append(item_json(h["name"], h["color"], h["group"], v, f, c,
                                       [fin + [0, 0, h["explode"]]] * 3 + [fin], [1, 0, 0], [0] * 4, "hardware"))
                assembled.append((v, f))
        write_stl(out / f"{stem}-assembly.stl", assembled)
    # camera framing per stage: the sphere around what's showing at that keyframe
    views = []
    for k in range(4):
        pts_k = []
        for it in items:
            if (it["kind"] == "sheet" and k > 0) or (it["kind"] == "hardware" and k < 2):
                continue
            v = np.frombuffer(base64.b64decode(it["v"]), np.float32).reshape(-1, 3)
            mn, mx = v.min(0), v.max(0)
            corners = np.array([[x, y, z] for x in (mn[0], mx[0]) for y in (mn[1], mx[1]) for z in (mn[2], mx[2])])
            pts_k.append(place(corners, {"c": np.array(it["c"]), "p": np.array(it["p"][k]), "axis": it["axis"], "ang": it["ang"][k]}))
        pk = np.concatenate(pts_k)
        c = (pk.min(0) + pk.max(0)) / 2
        views.append({"c": [float(x) for x in c], "r": float(np.linalg.norm(pk.max(0) - pk.min(0)) / 2)})
    data = {"title": op, "file": src.name, "stock": T, "views": views,
            "assembly": bool(asm), "notes": notes, "items": items}
    html = (HERE / "gcode_model.html").read_text(encoding="utf-8").replace("/*DATA*/null", json.dumps(data))
    (out / f"{stem}-model.html").write_text(html, encoding="utf-8")
    for n in notes:
        print("  " + n)
    print(f"wrote {stem}.stl, {stem}-parts/ ({len(parts)}), "
          f"{stem + '-assembly.stl, ' if asm else ''}{stem}-model.html, {stem}.png in {out} ({time.time() - t0:.0f}s)")


if __name__ == "__main__":
    main()
