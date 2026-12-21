"""Toolpath intermediate representation.

Every operation emits moves, never G-code text. Axis values are absolute.
An axis set to None means "unchanged from the previous move".
"""
from __future__ import annotations
import math
from dataclasses import dataclass, asdict


@dataclass
class Rapid:
    x: float | None = None
    y: float | None = None
    z: float | None = None
    kind = "rapid"


@dataclass
class Feed:
    x: float | None = None
    y: float | None = None
    z: float | None = None
    f: float = 0.0
    kind = "feed"


@dataclass
class Arc:
    """Arc in the XY plane, optional Z change (helix). i, j = center offset from start."""
    x: float
    y: float
    z: float | None
    i: float
    j: float
    cw: bool
    f: float
    kind = "arc"


@dataclass
class Dwell:
    seconds: float
    kind = "dwell"


@dataclass
class ToolChange:
    number: int
    name: str
    diameter: float
    first: bool = False
    shape: str = "flat"   # for the simulated preview
    angle: float = 0.0
    kind = "tool"


@dataclass
class Spindle:
    rpm: float  # <= 0 means off
    kind = "spindle"


@dataclass
class Comment:
    text: str
    kind = "comment"


class Toolpath:
    def __init__(self):
        self.moves: list = []
        self.x = self.y = self.z = None
        self._before = None   # tool position before the last move appended by rapid()

    def _resolve(self, x, y, z):
        return (self.x if x is None else float(x),
                self.y if y is None else float(y),
                self.z if z is None else float(z))

    def _set(self, x, y, z):
        self.x, self.y, self.z = x, y, z

    def rapid(self, x=None, y=None, z=None):
        nx, ny, nz = self._resolve(x, y, z)
        if (nx, ny, nz) == (self.x, self.y, self.z):
            return self
        b = self._before
        if (b is not None and self.moves and self.moves[-1].kind == "rapid" and (nx, ny) == (self.x, self.y)
                and (b[0], b[1]) == (self.x, self.y)):
            # a vertical rapid straight after another: one move from where the first began
            # (up-then-up, or up-and-back-down to where it started)
            self.moves.pop()
            self._set(*b)
            self._before = None
            if nz == b[2]:
                return self
        before = (self.x, self.y, self.z)
        self.moves.append(Rapid(nx, ny, nz))
        self._set(nx, ny, nz)
        self._before = before
        return self

    def feed(self, x=None, y=None, z=None, f=None):
        self._before = None
        if f is None or not f > 0 or not math.isfinite(f):   # `f <= 0` lets NaN through
            raise ValueError("feed move needs a positive, finite feed rate")
        nx, ny, nz = self._resolve(x, y, z)
        if (nx, ny, nz) == (self.x, self.y, self.z):
            return self
        self.moves.append(Feed(nx, ny, nz, float(f)))
        self._set(nx, ny, nz)
        return self

    def arc(self, x, y, i, j, cw, f, z=None):
        self._before = None
        if self.x is None or self.y is None:
            raise ValueError("arc needs a known start position")
        nz = self.z if z is None else float(z)
        self.moves.append(Arc(float(x), float(y), nz, float(i), float(j), bool(cw), float(f)))
        self._set(float(x), float(y), nz)
        return self

    def dwell(self, seconds):
        self._before = None
        if seconds > 0:
            self.moves.append(Dwell(float(seconds)))
        return self

    def comment(self, text):
        self._before = None
        self.moves.append(Comment(str(text)))
        return self

    def tool_change(self, number, name, diameter, first=False, shape="flat", angle=0.0):
        self._before = None
        self.moves.append(ToolChange(int(number), str(name), float(diameter), first, str(shape), float(angle)))
        return self

    def spindle(self, rpm):
        self._before = None
        self.moves.append(Spindle(float(rpm)))
        return self

    def extend(self, other: "Toolpath"):
        self._before = None
        for m in other.moves:
            self.moves.append(m)
            if m.kind in ("rapid", "feed", "arc"):
                self._set(self.x if m.x is None else m.x,
                          self.y if m.y is None else m.y,
                          self.z if m.z is None else m.z)
        return self

    def to_list(self):
        return [{"kind": m.kind, **asdict(m)} for m in self.moves]


# ---------------------------------------------------------------------------------------------
# Validation. Runs on the finished moves (before they are posted), so a bad value is caught
# where it was made and not as an error on the machine halfway through a cut.

# The controllers' own rule for an arc (GRBL and FluidNC, error 33): the end may be this far
# from the centre, compared with the start, before the move is refused.
ARC_ABS_MM = 0.005    # below this the difference is always accepted
ARC_MAX_MM = 0.5      # above this it never is
ARC_REL = 0.001       # in between: up to 0.1 % of the radius


def arc_radius_error(r_start, r_end, unit=1.0):
    """True when a controller following the GRBL rule would refuse an arc with these radii
    (lengths in the job's units; unit = millimetres per unit)."""
    d = abs(r_end - r_start) * unit
    if d <= ARC_ABS_MM:
        return False
    return d > ARC_MAX_MM or d > ARC_REL * r_start * unit


def validate(moves, unit=1.0, start=(None, None, None), check_state=False, limit=20):
    """Problems in a list of moves, as [{"index", "msg"}] (index counts from 0; at most `limit`).

    - every coordinate, feed, arc centre, dwell, spindle speed and tool size is a finite number
    - cutting feeds are positive (rapids carry none)
    - an arc has a start, a centre away from its start, and ends the same distance from its
      centre as it began, to the controller's own tolerance (see arc_radius_error)
    - dwells are not negative
    - check_state: the moves also load a tool and set the spindle (on, or deliberately 0 for a
      router started by hand) before the first cut, and do not cut after the spindle was
      stopped (or a tool changed) without being set again

    unit = millimetres per job unit (1 for mm, 25.4 for inches)."""
    out = []
    isf = math.isfinite

    def bad(i, msg):
        out.append({"index": i, "msg": msg})
        return len(out) >= limit

    x, y, z = start
    tool_loaded = False
    spin = "none"   # none (nothing yet) | on | manual (set to 0 after a tool change) | off | pending (tool just changed)
    for i, m in enumerate(moves):
        k = m.kind
        if k == "rapid" or k == "feed":
            vals = (m.x, m.y, m.z)
            if any(v is not None and not isf(v) for v in vals):
                if bad(i, f"{k} move {i + 1}: a coordinate is not a finite number"):
                    return out
                continue
            if k == "feed":
                if not (isf(m.f) and m.f > 0):
                    if bad(i, f"feed move {i + 1}: the feed rate must be a positive number (it is {m.f})"):
                        return out
                if check_state and not (tool_loaded and spin in ("on", "manual")):
                    if bad(i, f"feed move {i + 1}: cutting with {'no tool loaded' if not tool_loaded else 'the spindle stopped'}"):
                        return out
            x = x if m.x is None else m.x
            y = y if m.y is None else m.y
            z = z if m.z is None else m.z
        elif k == "arc":
            vals = (m.x, m.y, m.z, m.i, m.j)
            if any(v is not None and not isf(v) for v in vals):
                if bad(i, f"arc {i + 1}: a coordinate or centre is not a finite number"):
                    return out
                continue
            if not (isf(m.f) and m.f > 0):
                if bad(i, f"arc {i + 1}: the feed rate must be a positive number (it is {m.f})"):
                    return out
            if x is None or y is None:
                if bad(i, f"arc {i + 1}: starts from an unknown position"):
                    return out
            else:
                r0 = math.hypot(m.i, m.j)
                r1 = math.hypot(m.x - (x + m.i), m.y - (y + m.j))
                if r0 < 1e-9:
                    if bad(i, f"arc {i + 1}: its centre is on its start point (radius 0)"):
                        return out
                elif arc_radius_error(r0, r1, unit):
                    if bad(i, f"arc {i + 1}: ends {abs(r1 - r0) * unit:.4f} mm further from its centre than it starts "
                              f"(radius {r0 * unit:.3f} mm); the controller refuses arcs that are off by more than "
                              f"0.005 mm and 0.1 % of the radius"):
                        return out
            if check_state and not (tool_loaded and spin in ("on", "manual")):
                if bad(i, f"arc {i + 1}: cutting with {'no tool loaded' if not tool_loaded else 'the spindle stopped'}"):
                    return out
            x, y = m.x, m.y
            z = z if m.z is None else m.z
        elif k == "dwell":
            if not (isf(m.seconds) and m.seconds >= 0):
                if bad(i, f"dwell {i + 1}: the time must be a number of seconds, 0 or more (it is {m.seconds})"):
                    return out
        elif k == "spindle":
            if not isf(m.rpm):
                if bad(i, f"spindle {i + 1}: the speed is not a finite number"):
                    return out
            elif m.rpm > 0:
                spin = "on"
            else:
                spin = "manual" if spin == "pending" else "off"
        elif k == "tool":
            if not (isf(m.diameter) and m.diameter > 0):
                if bad(i, f"tool change {i + 1}: the diameter must be a positive number (it is {m.diameter})"):
                    return out
            tool_loaded = True
            spin = "pending"   # the post stops the spindle for a change; the next Spindle move sets it again
    return out
