"""A job = machine settings + tool table + ordered op steps."""
from __future__ import annotations
import hashlib
import json
import math
from dataclasses import replace
from .ir import Toolpath, validate as validate_moves
from .context import Ctx, Tool
from .schema import validate, ParamError
from .numeric import check_job, NumericError
from . import arcfit, engage, nest, stock
from .. import ops, __version__


class JobError(ValueError):
    """The job can't make any G-code. `fix` as for ParamError; `step` = the step it is about."""
    def __init__(self, msg, fix=None, step=None):
        super().__init__(msg)
        self.fix = fix
        self.step = step


BIT_TYPES = ("flat", "ball", "vbit", "drill")
# bits each op is meant for; anything else gets a warning (ops not listed: flat end mills)
BITS = {"vcarve.design": {"vbit"}, "vcarve.inlay": {"vbit", "flat"}, "frame.scroll": {"vbit"}, "box.vmitre": {"vbit"},
        "relief.image": {"flat", "ball", "vbit"}, "relief.lastsupper": {"flat", "ball", "vbit"},
        "surface.dome": {"flat", "ball"}, "stand.landscape": {"flat", "ball"},
        "engrave.bezel": set(BIT_TYPES), "engrave.ruler": set(BIT_TYPES), "test.grid": set(BIT_TYPES),
        "path.arc": {"flat", "ball", "vbit"}, "slot.line": {"flat", "ball", "vbit"},
        "drill.points": {"flat", "drill"}, "drill.grid": {"flat", "drill"}, "drill.boltcircle": {"flat", "drill"},
        "drill.grill": {"flat", "drill"}, "guitar.electric": {"flat", "ball"},
        "text.lettering": {"vbit", "ball", "flat"}, "edge.profile": {"vbit", "ball", "flat"},
        "thread.mill": {"flat", "ball"}, "project.board": {"flat", "ball"}, "surface.flutes": {"ball", "vbit", "flat"},
        "surface.texture": {"ball", "vbit", "flat"}}
BIT_NAME = {"flat": "flat end mill", "ball": "ball nose", "vbit": "V-bit", "drill": "drill"}


def tools_from(job):
    tools = {}
    for k, t in (job.get("tools") or {}).items():
        n = int(k)
        kind = str(t.get("type", "flat"))
        if kind not in BIT_TYPES:
            raise JobError(f"tool T{n}: type '{kind}' must be one of {', '.join(BIT_TYPES)}")
        tools[n] = Tool(number=n, name=str(t.get("name", f"T{n}")),
                        diameter=float(t.get("diameter", 6)), rpm=float(t.get("rpm", 18000)),
                        center_cut=t.get("center_cut", True) not in (False, "false", 0, "0"),
                        kind=kind, angle=float(t.get("angle") or 0), feed=float(t.get("feed") or 1000),
                        plunge=float(t.get("plunge") or 300))
        if tools[n].diameter <= 0:
            raise JobError(f"tool T{n}: diameter must be greater than 0")
        if kind == "vbit" and not 0 < tools[n].angle < 180:
            raise JobError(f"tool T{n}: a V-bit needs its included angle (e.g. 60 or 90)")
    if not tools:
        raise JobError("the job has no tools")
    return tools


def anchor(box, where):
    """The point of box (x0, y0, x1, y1) named by an Origin choice."""
    x0, y0, x1, y1 = box
    fx = {"left": 0, "right": 1}.get(next((w for w in ("left", "right") if w in where), ""), 0.5)
    fy = {"bottom": 0, "top": 1}.get(next((w for w in ("bottom", "top") if w in where), ""), 0.5)
    return x0 + (x1 - x0) * fx, y0 + (y1 - y0) * fy


def shift(tp, dx, dy):
    """Move every XY in place (arcs keep their relative centres)."""
    if abs(dx) < 1e-12 and abs(dy) < 1e-12:
        return
    # new move objects: generated ops share theirs with a cache that must not move
    tp.moves = [replace(m, x=None if m.x is None else m.x + dx, y=None if m.y is None else m.y + dy)
                if m.kind in ("rapid", "feed", "arc") else m for m in tp.moves]
    if tp.x is not None:
        tp.x += dx
        tp.y += dy


def replicate(sub, nx, ny, px, py, safe_z):
    """The step's moves nx x ny times, px / py apart, row by row back and forth."""
    out = Toolpath()
    for j in range(ny):
        for i in (range(nx) if j % 2 == 0 else range(nx - 1, -1, -1)):
            c = Toolpath()
            c.moves = list(sub.moves)
            c.x, c.y, c.z = sub.x, sub.y, sub.z
            shift(c, i * px, j * py)
            if out.moves:
                out.rapid(z=safe_z)
            out.extend(c)
    return out


CELL = 2.0   # mm, grid for the overlap check
MAX_DILATE = 3   # cells: the bit's reach is added to the footprint up to this far (6 mm radius; wider bits are capped)
_STEPS = {}  # generated steps, by everything that shapes them (see step_key)


def _digest(*parts):
    """A stable key for the things that shape a step: the same in every run of the program and
    every browser session (Python's own hash() of text changes from one run to the next, so it is
    no use for a key that is kept or compared between sessions), and it changes with the engine
    version, so a new release never reuses a step an old one made."""
    def canon(o):
        if isinstance(o, (set, frozenset)):
            return sorted(o, key=repr)
        return repr(o)
    blob = json.dumps([__version__, 2, *parts], sort_keys=True, separators=(",", ":"), default=canon, allow_nan=False)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()


def _arc_samples(x, y, m, step):
    """Points along an arc that starts at (x, y): clockwise or anticlockwise, a full circle when it
    ends where it began, at most `step` apart (and never a chord further than step / 2 from the arc)."""
    cx, cy = x + m.i, y + m.j
    r = math.hypot(m.i, m.j)
    a0 = math.atan2(y - cy, x - cx)
    a1 = math.atan2(m.y - cy, m.x - cx)
    sweep = -((a0 - a1) % (2 * math.pi)) if m.cw else (a1 - a0) % (2 * math.pi)
    if abs(sweep) < 1e-9:   # same start and end: a full circle
        sweep = -2 * math.pi if m.cw else 2 * math.pi
    n = max(2, math.ceil(abs(sweep) * r / step))
    return [(cx + r * math.cos(a0 + sweep * k / n), cy + r * math.sin(a0 + sweep * k / n), k / n) for k in range(n + 1)]


def cut_cells(tp, top, radius=0.0, cell=CELL):
    """Grid cells the toolpath's cutting moves pass over (below the stock top), as (column, row).
    Lines are walked; arcs (either way round, full circles and helixes) are sampled along their
    real curve, not between their end points. radius (the bit's, in the toolpath's units) widens
    every cell by the bit's reach, so two cuts side by side count as overlapping when the bits
    would meet, not only when the paths cross."""
    centres, x, y, z = set(), None, None, None
    tol = 0.05 * cell / CELL   # in the job's units
    for m in tp.moves:
        if m.kind not in ("rapid", "feed", "arc"):
            continue
        nx = x if m.x is None else m.x
        ny = y if m.y is None else m.y
        nz = z if m.z is None else m.z
        if m.kind != "rapid" and None not in (x, y, nx, ny, nz) and min(z if z is not None else nz, nz) < top - tol:
            if m.kind == "arc":
                for px, py, _ in _arc_samples(x, y, m, cell * 0.5):
                    centres.add((int(px // cell), int(py // cell)))
            else:
                n = max(1, int(max(abs(nx - x), abs(ny - y)) / cell))
                for k in range(n + 1):
                    centres.add((int((x + (nx - x) * k / n) // cell), int((y + (ny - y) * k / n) // cell)))
        x, y, z = nx, ny, nz
    rc = min(MAX_DILATE, radius / cell) if radius > 0 else 0
    if rc < 0.5:
        return centres
    offs = [(i, j) for i in range(-int(rc), int(rc) + 1) for j in range(-int(rc), int(rc) + 1) if i * i + j * j <= rc * rc]
    return {(cx + i, cy + j) for cx, cy in centres for i, j in offs}


def cut_box(tp, r):
    """XY extent of a toolpath's cutting moves, widened by the tool radius r (None if it cuts nothing)."""
    x0 = y0 = float("inf")
    x1 = y1 = float("-inf")
    x = y = None
    for m in tp.moves:
        k = m.kind
        if k not in ("rapid", "feed", "arc"):
            continue
        nx = x if m.x is None else m.x
        ny = y if m.y is None else m.y
        if k != "rapid" and None not in (x, y, nx, ny):
            if k == "arc":  # the whole circle: a safe bound for any arc
                cx, cy = x + m.i, y + m.j
                rr = (m.i * m.i + m.j * m.j) ** 0.5
                x0, x1, y0, y1 = min(x0, cx - rr), max(x1, cx + rr), min(y0, cy - rr), max(y1, cy + rr)
            for px, py in ((x, y), (nx, ny)):
                x0, x1, y0, y1 = min(x0, px), max(x1, px), min(y0, py), max(y1, py)
        x, y = nx, ny
    return None if x0 == float("inf") else (x0 - r, y0 - r, x1 + r, y1 + r)


def build(job: dict):
    """Returns (Toolpath, warnings). A step that can't be cut is left out and listed in
    tp.step_errors ({step, error, fix}); the rest still make G-code. Raises JobError only when no
    step can be cut, or the job itself is wrong."""
    try:
        check_job(job)   # NaN and infinity pass every range check, so they are refused up front
    except NumericError as e:
        raise JobError(str(e))
    units = job.get("units", "mm")
    safe_z = float(job.get("safe_z", 5))
    clearance = float(job.get("clearance", 1))
    spinup = float(job.get("spinup", 2))
    direction = job.get("direction", "climb")
    if direction not in ("climb", "conventional"):
        raise JobError(f"cut direction '{direction}' must be climb or conventional")
    tools = tools_from(job)
    # arc fitting (Machine: Arcs): 0.01 mm, the same in inches
    arc_tol = (0.01 if units == "mm" else 0.01 / 25.4) if job.get("arc_fit") else 0.0
    # Machine: full-width feed (% of the feed where the bit is buried; 100 = off)
    slot = min(1.0, max(0.2, float(job.get("slot_feed") or 100) / 100))

    tp = Toolpath()
    warnings = []
    tp.rapid(z=safe_z)
    cur = None
    areas = []
    notes = []
    occupied = []
    spans = []
    stock_t = float(job.get("stock_t") or 0)
    stock_wd = (float(job.get("stock_w") or 0), float(job.get("stock_d") or 0))
    steps = [s for s in job.get("steps", []) if s.get("enabled", True)]
    if not steps:
        raise JobError("add an operation to generate G-code")
    step_errors = []
    targets = []   # what pocketing steps mean to clear, for the preview's uncut check

    for idx, step in enumerate(job.get("steps", []), 1):
        if not step.get("enabled", True):
            continue
        try:
            mod = ops.get(step["op"])
        except KeyError as e:
            step_errors.append({"step": idx, "name": str(step.get("op")), "error": f"step {idx}: {e.args[0]}", "fix": None})
            continue
        label = f"step {idx} ({mod.META['name']})"
        try:
            cut = _step(mod, step, idx, label, tools, tp, cur, units, safe_z, clearance, direction, spinup,
                        stock_t, areas, warnings, notes, occupied, spans, stock_wd, arc_tol, slot, targets)
        except (ValueError, KeyError, TypeError) as e:   # ParamError is a ValueError
            msg = e.args[0] if e.args else e
            step_errors.append({"step": idx, "name": mod.META["name"], "error": f"{label}: {msg}", "fix": getattr(e, "fix", None)})
            tp.comment(f"{idx}: {mod.META['name']} LEFT OUT - {msg}")
            continue
        cur = cut

    if len(step_errors) == len(steps):   # nothing to cut: the first step's error is the job's
        e = step_errors[0]
        raise JobError(e["error"], fix=e["fix"], step=e["step"])
    _finish(job, tp, notes, spans, areas, step_errors, targets)
    return tp, warnings


def _step(mod, step, idx, label, tools, tp, cur, units, safe_z, clearance, direction, spinup,
          stock_t, areas, warnings, notes, occupied, spans, stock_wd=(0.0, 0.0), arc_tol=0.0, slot=1.0, targets=None):
    """Adds one step's moves to tp; returns the tool now in the spindle. Raises ParamError (and
    adds nothing to tp) when the step can't be cut."""
    tn = int(step.get("tool", 1))
    if tn not in tools:
        raise ParamError(f"tool T{tn} is not in the tool table", fix={"tool": min(tools)})
    tool = tools[tn]
    params = validate(mod.PARAMS, step.get("params"), units)
    # feeds left at 0 come from the tool; a job-wide stock thickness fills the op's own
    for k, spec in mod.PARAMS.items():
        if spec["type"] == "feed" and spec.get("tool_feed") and params[k] == 0:
            params[k] = tool.plunge if "plunge" in spec.get("label", "").lower() else tool.feed
    if stock_t > 0 and getattr(mod, "THICKNESS", None):
        params[mod.THICKNESS] = stock_t
    if params.get("through"):   # cut right through: the depth follows the stock
        if stock_t <= 0:
            raise ParamError("Through stock needs the stock thickness: set it in the Stock step", fix={"goto": "stock"})
        params["depth"] = stock_t + params["breakthrough"]

    ctx = Ctx(tool=tool, units=units, safe_z=safe_z, clearance=clearance, direction=direction, prev=list(areas))
    if params.get("rest_prev"):
        earlier_moves = list(tp.moves)
        ctx.earlier = lambda z, tol, cell: stock.cleared(earlier_moves, tools, ctx.top, z, tol, cell)
    # an unchanged step (same op, settings, tool, units, heights - and the steps above, for an op that
    # fits itself round them) is not generated again: editing one step reruns only that step
    key = _digest(mod.META["id"], params, vars(tool), units, safe_z, clearance, direction,
                  areas if getattr(mod, "USES_PREV", False) else None,
                  stock_wd if params.get("fill") else None, arc_tol, slot,
                  [k for k, *_ in spans] if params.get("rest_prev") else None)
    hit = _STEPS.get(key)
    if hit is None:
        sub = mod.generate(params, ctx)   # before anything goes into tp, so a failing step leaves no trace
        mx = my = 0.0   # the Origin move, and then where each copy goes
        if params.get("place", "as set") != "as set":
            box = cut_box(sub, tool.radius)
            if box:
                ax, ay = anchor(box, params["place"])
                mx, my = params["place_x"] - ax, params["place_y"] - ay
                shift(sub, mx, my)
        copies = [(0, 0.0, 0.0)]
        nx, ny = params.get("copies_x", 1), params.get("copies_y", 1)
        if params.get("fill") or nx * ny > 1:
            box = cut_box(sub, tool.radius)
            if box:
                gap = params.get("copy_gap", 0)
                bw, bh = box[2] - box[0] + gap, box[3] - box[1] + gap
                packed, grid_n = None, nx * ny
                if params.get("fill"):
                    sw, sd = stock_wd
                    if not (sw > 0 and sd > 0):
                        raise ParamError("Fill the stock needs the stock width and depth: set them in the Stock step",
                                         fix={"goto": "stock"})
                    nx = int((sw - box[0] + gap + 1e-6) // bw)
                    ny = int((sd - box[1] + gap + 1e-6) // bh)
                    grid_n = nx * ny   # 0 when even one copy runs off the stock
                    nx, ny = max(1, nx), max(1, ny)
                    mode = params.get("fill_mode", "boxes")
                    if mode != "boxes":
                        packed = nest.nest(sub, ctx.top, tool.radius, gap, sw - box[0], sd - box[1], safe_z, cut_box,
                                           turn=mode != "tight")
                if packed and packed[1] > grid_n:
                    sub, n, how, copies = packed
                    ctx.note(f"{n} copies nested tight ({how}); a plain grid fits {grid_n}")
                elif nx * ny > 1:
                    sub = replicate(sub, nx, ny, bw, bh, safe_z)
                    copies = [(0, i * bw, j * bh) for j in range(ny) for i in range(nx)]
                    ctx.note(f"{nx * ny} copies ({nx} x {ny}), {bw:g} x {bh:g} apart")
        if arc_tol:
            sub = arcfit.fit(sub, arc_tol, 1.0 if units == "mm" else 1 / 25.4)
        if slot < 0.999 and tool.kind in ("flat", "ball"):
            eased = engage.ease(sub, tool.radius, ctx.top, slot, 1.0 if units == "mm" else 1 / 25.4)
            if eased is sub and sub.moves:   # the model gave up (a step too large for its grid): say so
                ctx.warn("full-width feed easing was skipped: this step is too large to model, so it keeps its feed")
            sub = eased
        problems = validate_moves(sub.moves, unit=1.0 if units == "mm" else 25.4)
        if problems:   # a bad toolpath is left out like any step that can't be cut (and is never kept in the cache)
            more = f" (and {len(problems) - 1} more)" if len(problems) > 1 else ""
            raise ParamError(f"the toolpath it made can't be cut safely: {problems[0]['msg']}{more}")
        aims = [{"z": t["z"], "polys": [[_turn(x + mx, y + my, q, dx, dy) for x, y in poly] for poly in t["polys"]]}
                for t in ctx.targets for q, dx, dy in copies]
        hit = (list(sub.moves), (sub.x, sub.y, sub.z), list(ctx.warnings), list(ctx.notes),
               cut_cells(sub, ctx.top, tool.radius, CELL if units == "mm" else CELL / 25.4), cut_box(sub, tool.radius), aims)
        if len(_STEPS) >= 48:
            _STEPS.pop(next(iter(_STEPS)))
        _STEPS[key] = hit

    if tn != cur:
        if cur is not None:
            tp.spindle(0)
        tp.rapid(z=safe_z)
        tp.tool_change(tool.number, tool.name, tool.diameter, first=cur is None, shape=tool.kind, angle=tool.angle)
        tp.spindle(tool.rpm)
        tp.dwell(spinup)
        cur = tn
    i0 = len(tp.moves)
    tp.comment(f"{idx}: {mod.META['name']} with T{tn}")
    sub = Toolpath()
    sub.moves = list(hit[0])
    sub.x, sub.y, sub.z = hit[1]
    ctx.warnings[:] = hit[2]
    ctx.notes[:] = hit[3]
    cells, box = hit[4], hit[5]
    if targets is not None:
        targets += [dict(t, step=idx) for t in hit[6]]
    ok_bits = BITS.get(mod.META["id"], {"flat"})
    if tool.kind not in ok_bits:
        warnings.append(f"{label}: T{tn} is a {BIT_NAME[tool.kind]}; this operation expects a "
                        + " or ".join(BIT_NAME[b] for b in sorted(ok_bits)))
    for prev_id, prev_label, prev_cells in occupied:
        if prev_id != mod.META["id"]:
            both = len(cells & prev_cells)
            small = min(len(cells), len(prev_cells))
            # a real share of both, or most of a small step (a few holes inside a pocket)
            if (both > 20 and both > 0.02 * small) or (both >= 3 and both >= 0.5 * small):
                warnings.append(f"{label} cuts where {prev_label} already cut (about {both * CELL * CELL:.0f} mm²) - "
                                "check the positions if that isn't meant")
    occupied.append((mod.META["id"], label, cells))
    tp.extend(sub)
    tp.rapid(z=safe_z)
    spans.append((key, idx, i0, len(tp.moves)))
    if box:
        areas.append({"step": idx, "name": mod.META["name"], "box": box})
    warnings += [f"{label}: {w}" for w in ctx.warnings]
    notes += [f"{idx}: {n}" for n in ctx.notes]
    return cur


def _turn(x, y, q, dx, dy):
    """(x, y) turned q quarter turns anticlockwise about the origin, then moved by (dx, dy)."""
    for _ in range(q % 4):
        x, y = -y, x
    return [round(x + dx, 4), round(y + dy, 4)]


def _finish(job, tp, notes, spans, areas, step_errors, targets=()):
    tp.spindle(0)
    # the whole job once more, with the tool and spindle order: a fault here is the engine's, not a setting
    problems = validate_moves(tp.moves, unit=1.0 if job.get("units", "mm") == "mm" else 25.4, check_state=True)
    if problems:
        raise JobError(f"internal check failed: {problems[0]['msg']}")
    # work zero: with a stock size, the machine can be zeroed on its centre or another corner
    zero = job.get("zero", "front-left")
    sw, sd = float(job.get("stock_w") or 0), float(job.get("stock_d") or 0)
    if zero != "front-left":
        if not (sw > 0 and sd > 0):
            raise JobError(f"work zero '{zero}' needs the stock width and depth (Stock step)", fix={"goto": "stock"})
        zx, zy = anchor((0, 0, sw, sd), {"centre": "centre", "back-left": "top-left", "front-right": "bottom-right",
                                         "back-right": "top-right"}[zero])
        shift(tp, -zx, -zy)
    else:
        zx = zy = 0.0
    tp.step_errors = step_errors
    # each step's cut area in machine coordinates, for picking a step by clicking the preview
    tp.step_boxes = [{"step": a["step"], "box": [a["box"][0] - zx, a["box"][1] - zy, a["box"][2] - zx, a["box"][3] - zy]}
                     for a in areas]
    tp.notes = notes
    tp.targets = [{"step": t["step"], "z": t["z"], "polys": [[[x - zx, y - zy] for x, y in poly] for poly in t["polys"]]}
                  for t in targets]
    # where each step's moves are (for per-step G-code / preview caching); the work-zero shift
    # is part of the key, as it moves every step
    z0 = (zero, sw, sd)
    tp.spans = [((k, idx, z0), i0, i1) for k, idx, i0, i1 in spans]
