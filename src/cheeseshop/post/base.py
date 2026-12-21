"""Post-processor base: walks the IR and emits G-code with modal suppression."""
from __future__ import annotations
import math

# An arc is checked by the controller with the numbers as written: it takes the previous written point
# as the start, the centre as start + I J, and refuses the arc when the end is further from the centre
# than the start by more than 0.005 mm (and 0.1 % of the radius). Rounding three numbers to the output
# precision (0.0001 in is 0.0025 mm each) can use up most of that, so I and J are picked on the output
# grid to keep the written arc as round as it can be.
ARC_SAFE_MM = 0.002   # a plain rounding that is already this good is left alone


class Post:
    name = "base"
    label = "Generic"
    program_end = "M2"
    uses_m6 = False

    def __init__(self, units="mm", safe_z=5.0):
        self.units = units
        self.safe_z = safe_z
        self.dec = 3 if units == "mm" else 4
        self._num = {}
        self.configure({})

    def configure(self, job, corner=(0.0, 0.0)):
        """Touch-plate probing and the tool change position, from the job's Machine settings.
        corner: where the stock's front-left corner is in work coordinates (the XYZ probe zeroes on it)."""
        k = 1.0 if self.units == "mm" else 1 / 25.4
        num = lambda key, d: float(job.get(key)) if job.get(key) not in (None, "") else d * k
        self.probe_start = job.get("probe_start", "none")     # none | Z | XYZ corner
        self.probe_change = job.get("tool_change", "pause") == "probe Z"
        self.plate_t = num("plate_t", 15)
        self.plate_lip = num("plate_lip", 10)
        self.probe_f = num("probe_feed", 100)
        self.probe_dist = 25 * k
        self.back = 2 * k
        tx, ty = job.get("tc_x"), job.get("tc_y")
        self.tc_xy = (float(tx), float(ty)) if job.get("tc_at") and tx not in (None, "") and ty not in (None, "") else None
        self.corner = corner
        return self

    # -- touch plate --
    def _probe_z(self):
        n, b = self.n, self.back
        return ["G91", f"G38.2 Z-{n(self.probe_dist)} F{n(self.probe_f)}", f"G0 Z{n(b)}",
                f"G38.2 Z-{n(2 * b)} F{n(self.probe_f / 4)}", "G90", f"G10 L20 P0 Z{n(self.plate_t)}",
                f"G0 Z{n(max(self.safe_z, self.plate_t + 5 * self.back / 2))}"]

    def probe_lines(self, m, start):
        """Probing after a tool is loaded: Z on the plate (start or change), or the XYZ corner (start)."""
        mode = self.probe_start if start else ("Z" if self.probe_change else "none")
        if mode == "none":
            return []
        n, b, r = self.n, self.back, m.diameter / 2
        if mode != "XYZ corner":
            return [self.comment("Touch plate on the stock under the bit, clip on, then resume"), "M0", *self._probe_z(),
                    self.comment("Take the touch plate and clip away, then resume"), "M0"]
        up, drop, travel = 5 * b / 2, self.plate_t + b, self.probe_dist
        cx, cy = self.corner
        out = [self.comment("Corner touch plate on the front-left corner of the stock, the bit over the plate, clip on, then resume"),
               "M0", *self._probe_z()[:-1], "G91", f"G0 Z{n(up)}"]
        for ax, other, at in (("X", None, cx), ("Y", "X", cy)):
            if other:   # back over the plate before going round it the other way
                out += ["G90", f"G0 {other}{n(cx + 2 * self.plate_lip)}", "G91"]
            out += [f"G0 {ax}-{n(travel)}", f"G0 Z-{n(up + drop)}", f"G38.2 {ax}{n(travel)} F{n(self.probe_f)}",
                    f"G0 {ax}-{n(b)}", f"G38.2 {ax}{n(2 * b)} F{n(self.probe_f / 4)}", "G90",
                    f"G10 L20 P0 {ax}{n(at - self.plate_lip - r)}", "G91", f"G0 {ax}-{n(b)}", f"G0 Z{n(up + drop)}"]
        out += ["G90", f"G0 Z{n(max(self.safe_z, self.plate_t + up))}",
                self.comment("Take the touch plate and clip away, then resume"), "M0"]
        return out

    def tool_lines(self, m):
        return self.tool_change(m) + self.probe_lines(m, m.first)

    # -- formatting --
    def n(self, v):
        # coordinates repeat a lot (pass after pass over the same path): format each value once
        s = self._num.get(v)
        if s is None:
            s = f"{v:.{self.dec}f}".rstrip("0").rstrip(".")
            if s in ("-0", ""):
                s = "0"
            if len(self._num) < 200000:
                self._num[v] = s
        return s

    def comment(self, text):
        return "(" + str(text).replace("(", "[").replace(")", "]") + ")"

    # -- dialect hooks --
    def header(self, title):
        return [self.comment(title),
                self.comment(f"post: {self.label}, units: {self.units}"),
                "G90 G94 G17",
                "G21" if self.units == "mm" else "G20"]

    def footer(self):
        return ["M5", f"G0 Z{self.n(self.safe_z)}", self.program_end]

    def tool_change(self, m):
        desc = f"T{m.number} {m.name} D{self.n(m.diameter)}"
        if m.first:
            return [self.comment(f"Load tool {desc}")]
        xy = [f"G0 X{self.n(self.tc_xy[0])} Y{self.n(self.tc_xy[1])}"] if self.tc_xy else []
        return ["M5", f"G0 Z{self.n(self.safe_z)}", *xy,
                self.comment(f"Change to {desc}, then resume"), "M0"]

    def spindle(self, m):
        return ["M5"] if m.rpm <= 0 else [f"M3 S{self.n(m.rpm)}"]

    def dwell(self, m):
        return [f"G4 P{self.n(m.seconds)}"]

    def _centre(self, sx, sy, m):
        """I and J as written. The plain rounding of the centre offset, unless the arc as the controller
        reads it (rounded start, rounded end, rounded I J) would be off its circle by more than
        ARC_SAFE_MM: then the nearest I J on the output grid that makes it roundest."""
        i, j = self.n(m.i), self.n(m.j)
        if sx is None or sy is None:
            return i, j
        unit = 1.0 if self.units == "mm" else 25.4
        sxr, syr = float(self.n(sx)), float(self.n(sy))
        exr, eyr = float(self.n(m.x)), float(self.n(m.y))

        def err(ii, jj):
            return abs(math.hypot(ii, jj) - math.hypot(exr - (sxr + ii), eyr - (syr + jj)))

        if err(float(i), float(j)) * unit <= ARC_SAFE_MM:
            return i, j
        step = 10.0 ** -self.dec
        # the exact centre, measured from the start the controller will see
        i0, j0 = (sx + m.i) - sxr, (sy + m.j) - syr
        bi, bj = round(i0 / step), round(j0 / step)
        best = None
        for a in (-1, 0, 1):
            for b in (-1, 0, 1):
                ii, jj = (bi + a) * step, (bj + b) * step
                key = (round(err(ii, jj) * unit, 9), math.hypot(ii - i0, jj - j0))
                if best is None or key < best[0]:
                    best = (key, ii, jj)
        return self.n(best[1]), self.n(best[2])

    # -- main --
    def emit(self, tp, title="cheeseshop", cache=None, banner=()):
        """G-code for the whole toolpath. With a cache dict and tp.spans (from the job builder),
        each step is written from a fresh modal state - so its text doesn't depend on what came
        before it - and kept for the next run. banner: lines of warning put in comments at the very
        top (an incomplete job says so in the file itself, which outlives any message on screen)."""
        out = [self.comment(" ".join(str(b).split())[:200]) for b in banner] + self.header(title)
        i = 0
        for key, i0, i1 in (getattr(tp, "spans", None) or []) if cache is not None else []:
            self._moves(tp.moves[i:i0], out)
            ck = (self.name, self.units, key)
            part = cache.get(ck)
            if part is None:
                part = []
                self._moves(tp.moves[i0:i1], part)
                if len(cache) >= 64:
                    cache.pop(next(iter(cache)))
                cache[ck] = part
            out += part
            i = i1
        self._moves(tp.moves[i:], out)
        out += self.footer()
        return "\n".join(out) + "\n"

    def _moves(self, moves, out):
        pos = [None, None, None]
        last_f = None
        for m in moves:
            k = m.kind
            if k in ("rapid", "feed"):
                words = ["G0" if k == "rapid" else "G1"]
                for ax, i, v in (("X", 0, m.x), ("Y", 1, m.y), ("Z", 2, m.z)):
                    if v is not None and (pos[i] is None or abs(v - pos[i]) > 1e-9):
                        words.append(f"{ax}{self.n(v)}")
                        pos[i] = v
                if len(words) == 1:
                    continue
                if k == "feed" and m.f != last_f:
                    words.append(f"F{self.n(m.f)}")
                    last_f = m.f
                out.append(" ".join(words))
            elif k == "arc":
                words = ["G2" if m.cw else "G3", f"X{self.n(m.x)}", f"Y{self.n(m.y)}"]
                if m.z is not None and (pos[2] is None or abs(m.z - pos[2]) > 1e-9):
                    words.append(f"Z{self.n(m.z)}")
                    pos[2] = m.z
                i_s, j_s = self._centre(pos[0], pos[1], m)
                words += [f"I{i_s}", f"J{j_s}"]
                if m.f != last_f:
                    words.append(f"F{self.n(m.f)}")
                    last_f = m.f
                pos[0], pos[1] = m.x, m.y
                out.append(" ".join(words))
            elif k == "dwell":
                out += self.dwell(m)
            elif k == "tool":
                out += self.tool_lines(m)
                if not m.first:
                    pos[2] = None  # operator may have touched off; force Z on next move
            elif k == "spindle":
                out += self.spindle(m)
            elif k == "comment":
                out.append(self.comment(m.text))
