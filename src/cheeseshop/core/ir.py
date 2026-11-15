"""Toolpath intermediate representation.

Every operation emits moves, never G-code text. Axis values are absolute.
An axis set to None means "unchanged from the previous move".
"""
from __future__ import annotations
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
        if f is None or f <= 0:
            raise ValueError("feed move needs a positive feed rate")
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
