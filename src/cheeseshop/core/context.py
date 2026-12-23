from __future__ import annotations
from dataclasses import dataclass, field


@dataclass
class Tool:
    number: int = 1
    name: str = "End mill"
    diameter: float = 6.0
    rpm: float = 18000
    center_cut: bool = True  # can plunge straight down
    kind: str = "flat"        # flat | ball | vbit | drill
    angle: float = 0.0        # V-bit included angle, degrees
    feed: float = 1000.0      # used by ops whose feed is left at 0
    plunge: float = 300.0

    @property
    def radius(self):
        return self.diameter / 2


@dataclass
class Ctx:
    tool: Tool
    units: str = "mm"
    safe_z: float = 5.0
    clearance: float = 1.0   # height above stock top for rapid approach
    top: float = 0.0         # stock top Z
    direction: str = "climb"  # job default: climb | conventional (M3 spindle)
    warnings: list = field(default_factory=list)
    # areas the earlier steps cut: [{"step", "name", "box": (x0, y0, x1, y1)}], tool width included,
    # so an op can fit itself round them (a frame round the carving)
    prev: list = field(default_factory=list)
    notes: list = field(default_factory=list)   # results worth showing (a box design), not problems
    # earlier(z, tol, cell): rectangles the job's earlier steps already cleared down to z (rest machining)
    earlier: object = None
    # areas the step means to clear: [{"polys": [[[x, y], ...], ...], "z": floor}] (even-odd), for the preview
    targets: list = field(default_factory=list)
    fixes: dict = field(default_factory=dict)   # warning text -> the change that settles it (as ParamError's fix)
    spoil: float = 0.0   # how far this step drills into the spoilboard on purpose (flip pins)

    def note(self, msg):
        self.notes.append(msg)

    def warn(self, msg, fix=None):
        """A problem worth telling; fix, when given, is a change the page offers as a button."""
        if msg not in self.warnings:
            self.warnings.append(msg)
        if fix:
            self.fixes[msg] = fix
