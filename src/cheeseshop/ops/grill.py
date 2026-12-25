import math
from . import drill
from ..core.schema import ParamError

META = {"id": "drill.grill", "name": "Grill / vent holes", "category": "Holes",
        "blurb": "Fill a circle, oval or rectangle with holes",
        "description": "Fills a circle, ellipse or rectangle with holes. Rings: concentric rows "
                       "that follow the outline. Sunflower: even golden-angle spiral. Hex/square: "
                       "straight grids. Holes stay inside the outline and never closer than the spacing."}

PARAMS = {
    "cx": {"type": "length", "label": "Center X", "default": 50},
    "cy": {"type": "length", "label": "Center Y", "default": 50},
    "shape": {"type": "choice", "label": "Outline", "default": "circle",
              "options": ["circle", "ellipse", "rectangle"]},
    "width": {"type": "length", "label": "Width (X)", "default": 60, "min": 0.01,
              "help": "circle uses this as its diameter", "label_when": [[{"shape": ["circle"]}, "Diameter"]]},
    "length": {"type": "length", "label": "Length (Y)", "default": 40, "min": 0.01,
               "when": {"shape": ["ellipse", "rectangle"]}},
    "pitch": {"type": "length", "label": "Hole spacing", "default": 6, "min": 0.01,
              "help": "center to center"},
    "layout": {"type": "choice", "label": "Pattern", "default": "rings",
               "options": ["rings", "sunflower", "hex", "square"]},
    "hole": {"type": "length", "label": "Hole Ø", "default": 3, "min": 0,
             "help": "Size of each hole. Every hole stays inside the outline."},
    **{k: v for k, v in drill.PARAMS.items() if k != "points"},
}


GOLDEN = math.pi * (3 - math.sqrt(5))  # 137.5 deg


def _min_dist(pts, s):
    """Smallest center distance below s (or s if none), via a hash grid: O(n)."""
    cell, best = {}, s
    for x, y in pts:
        i, j = int(math.floor(x / s)), int(math.floor(y / s))
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                for q in cell.get((i + di, j + dj), ()):
                    best = min(best, math.hypot(x - q[0], y - q[1]))
        cell.setdefault((i, j), []).append((x, y))
    return best


def _thin(pts, s):
    """Drop any point closer than s to one already kept (safety net)."""
    cell, out = {}, []
    for x, y in pts:
        i, j = int(math.floor(x / s)), int(math.floor(y / s))
        if all(math.hypot(x - q[0], y - q[1]) >= s * (1 - 1e-9)
               for di in (-1, 0, 1) for dj in (-1, 0, 1) for q in cell.get((i + di, j + dj), ())):
            cell.setdefault((i, j), []).append((x, y))
            out.append((x, y))
    return out


def _even_on_ellipse(a, b, s, phase):
    """Points evenly spaced by arc length around an ellipse, every chord >= s."""
    if b < 1e-9 or a < 1e-9:  # degenerate ring = a line along the long axis
        L = max(a, b)
        n = int(2 * L / s + 1e-9)
        pts = [(-L + 2 * L * k / n, 0.0) if n else (0.0, 0.0) for k in range(n + 1)]
        return pts if a >= b else [(y, x) for x, y in pts]
    N = 720
    xy = [(a * math.cos(2 * math.pi * t / N), b * math.sin(2 * math.pi * t / N)) for t in range(N + 1)]
    cum = [0.0]
    for u, v in zip(xy, xy[1:]):
        cum.append(cum[-1] + math.dist(u, v))
    P = cum[-1]
    m = int(P / s)
    while m >= 2:
        out, j = [], 0
        for k in range(m):
            target = (k + phase) * P / m
            while cum[j + 1] < target:
                j += 1
            f = (target - cum[j]) / (cum[j + 1] - cum[j])
            out.append((xy[j][0] + (xy[j + 1][0] - xy[j][0]) * f, xy[j][1] + (xy[j + 1][1] - xy[j][1]) * f))
        if min(math.dist(out[k], out[k - 1]) for k in range(m)) >= s * (1 - 1e-9):
            return out
        m -= 1
    return [(a, 0.0)] if m == 1 else []


def _rect_ring(a, b, s):
    """Concentric rectangle: corners plus evenly divided sides, all gaps >= s."""
    if a < 1e-9 and b < 1e-9:
        return [(0.0, 0.0)]
    if a < 1e-9 or b < 1e-9:
        return _even_on_ellipse(a, b, s, 0)
    nx, ny = max(1, int(2 * a / s + 1e-9)), max(1, int(2 * b / s + 1e-9))
    pts = [(-a + 2 * a * i / nx, -b) for i in range(nx)]
    pts += [(a, -b + 2 * b * j / ny) for j in range(ny)]
    pts += [(a - 2 * a * i / nx, b) for i in range(nx)]
    pts += [(-a, b - 2 * b * j / ny) for j in range(ny)]
    return pts


def _rings(a, b, s, rect):
    """Rings from the outline inward, evenly spread so the last one lands on the center."""
    n = int(min(a, b) / s + 1e-9)
    if n == 0:
        return _even_on_ellipse(a if a >= b else 0, b if b > a else 0, s, 0)
    d = min(a, b) / n  # >= s: rings never closer than the spacing
    rings = []
    for k in range(n + 1):
        ak, bk = a - k * d, b - k * d
        ring = _rect_ring(ak, bk, s) if rect else _even_on_ellipse(ak, bk, s, 0.5 * (k % 2))
        if ring:
            rings.append(ring)
    pts, cur = [], (a, 0.0)
    for ring in rings:  # start each ring at the hole nearest the last one, keep its direction
        i0 = min(range(len(ring)), key=lambda i: math.dist(ring[i], cur))
        ring = ring[i0:] + ring[:i0]
        pts += ring
        cur = ring[-1]
    return pts


def _sunflower(a, b, s, rect):
    """Vogel (golden-angle) spiral on a disk that covers the outline, clipped to it.
    Not squashed, so spacing stays even for ellipses and rectangles too. Picks the
    density that fits the most holes while thinning drops at most ~5% (center crowding)."""
    R = math.hypot(a, b) if rect else max(a, b)
    if R < s:
        return [(0.0, 0.0)]

    def inside(x, y):
        if rect:
            return abs(x) <= a + 1e-9 and abs(y) <= b + 1e-9
        return a > 0 and b > 0 and (x / a) ** 2 + (y / b) ** 2 <= 1 + 1e-9

    def make(N):
        raw = [(R * math.sqrt((k + 0.5) / N) * math.cos(k * GOLDEN),
                R * math.sqrt((k + 0.5) / N) * math.sin(k * GOLDEN)) for k in range(N)]
        clip = [q for q in raw if inside(*q)]
        return clip, _thin(clip, s)

    est = math.pi * R * R / (s * s)  # one hole per s^2 of disk area
    best = make(max(1, int(0.5 * est)))[1]
    step = max(1, int(est / 120))
    for N in range(max(1, int(0.5 * est)), int(1.3 * est) + 2, step):
        clip, kept = make(N)
        if len(clip) - len(kept) <= max(2, 0.05 * len(clip)) and len(kept) > len(best):
            best = kept
    return best


def _sunflower_bordered(a, b, s, rect):
    """Clean edge: one even ring on the outline, spiral fills the inside (inset by s)."""
    border = _rect_ring(a, b, s) if rect else _even_on_ellipse(a, b, s, 0)
    if min(a, b) < s:
        return border
    inner = _sunflower(a - s, b - s, s, rect)
    return _nearest_order(_thin(border + inner, s))


def _nearest_order(pts):
    """Drill order: always go to the closest undrilled hole (spiral order jumps 137 deg each time)."""
    if not pts:
        return pts
    left = pts[:]
    cur = max(left, key=lambda q: q[0])  # start on the +X edge
    left.remove(cur)
    out = [cur]
    while left:
        i = min(range(len(left)), key=lambda i: (left[i][0] - cur[0]) ** 2 + (left[i][1] - cur[1]) ** 2)
        cur = left.pop(i)
        out.append(cur)
    return out


def points(p):
    a = p["width"] / 2 - p["hole"] / 2
    b = (p["width"] if p["shape"] == "circle" else p["length"]) / 2 - p["hole"] / 2
    if a < 0 or b < 0:
        raise ParamError("outline is smaller than one hole", fix={"set": {"hole": 0}})
    s = p["pitch"]
    rect = p["shape"] == "rectangle"
    if p["layout"] in ("rings", "sunflower"):
        pts = (_rings if p["layout"] == "rings" else _sunflower_bordered)(a, b, s, rect)
        pts = _thin(pts, s)
        if not pts:
            raise ParamError("no holes fit; reduce the hole spacing")
        return [(p["cx"] + x, p["cy"] + y) for x, y in pts]
    dy = s * math.sqrt(3) / 2 if p["layout"] == "hex" else s

    def inside(x, y):
        if rect:
            return abs(x) <= a + 1e-9 and abs(y) <= b + 1e-9
        return (x / a) ** 2 + (y / b) ** 2 <= 1 + 1e-9 if a > 0 and b > 0 else abs(x) <= a and abs(y) <= b

    rows = []
    j_max = int(b / dy + 1e-9)
    for j in range(-j_max, j_max + 1):
        y = j * dy
        off = s / 2 if p["layout"] == "hex" and j % 2 else 0.0
        i_max = int((a + s) / s) + 1
        row = [(i * s + off, y) for i in range(-i_max, i_max + 1) if inside(i * s + off, y)]
        if row:
            rows.append(row if len(rows) % 2 == 0 else row[::-1])  # serpentine: short travel
    pts = [(p["cx"] + x, p["cy"] + y) for row in rows for x, y in row]
    if not pts:
        raise ParamError("no holes fit; reduce the hole spacing")
    return pts


def generate(p, ctx):
    pts = points(p)
    d = ctx.tool.diameter
    if p["pitch"] <= max(d, p["hole"]):   # the bit makes the holes; Hole dia only keeps them inside the outline
        ctx.warn(f"the holes run into each other: {'T%d drills them' % ctx.tool.number if d >= p['hole'] else 'they are'} "
                 f"{max(d, p['hole']):g} {ctx.units} wide, {p['pitch']:g} apart",
                 {"bit_under": round(p["pitch"] * 0.75, 4)} if d >= p["hole"] else {"set": {"pitch": round(p["hole"] * 1.5, 4)}})
    return drill.generate({**p, "points": pts}, ctx)
