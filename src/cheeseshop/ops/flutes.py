"""Flutes and reeds: decorative parallel grooves (flutes) or rounded beads (reeds) across a panel,
a door, a box side or a table leg's face.

Flutes: one groove per flute, the width of the bit or wider (side-by-side passes); the ends
stopped square to the bit, tapered (the bit rises out over a length: with a ball nose that is the
classic teardrop end), or run out past the panel's ends. Reeds: half-round beads side by side,
each cut by passes along it whose depth follows the bead's curve (for a ball nose: the curve
offset by the ball, so the bead comes out true). Passes run back and forth to save moves."""
import math
from ..core.ir import Toolpath
from ..core.paths import z_levels
from ..core.schema import ParamError
from . import _common as c

META = {"id": "surface.flutes", "name": "Flutes / reeds", "category": "Surfacing",
        "blurb": "Parallel decorative grooves or rounded beads across a panel",
        "description": "Fluting: parallel grooves with a ball nose or V-bit, ends stopped, tapered (teardrop) or run out. "
                       "Reeding: rounded beads side by side, cut with a ball nose in passes that follow the bead's curve. "
                       "Set the area, the direction and how many."}

FLUTES = {"style": ["flutes"]}
REEDS = {"style": ["reeds"]}
PARAMS = {
    "style": {"type": "choice", "label": "Make", "default": "flutes", "options": ["flutes", "reeds"]},
    "direction": {"type": "choice", "label": "Running", "default": "along Y", "options": ["along Y", "along X"],
                  "help": "the way the grooves or beads run"},
    "cx": {"type": "length", "label": "Center X", "default": 100},
    "cy": {"type": "length", "label": "Center Y", "default": 100},
    "length": {"type": "length", "label": "Length", "default": 150, "min": 1, "help": "along the grooves"},
    "across": {"type": "length", "label": "Across", "default": 120, "min": 1, "help": "the width they fill, edge to edge"},
    "count": {"type": "int", "label": "How many", "default": 7, "min": 1, "max": 400},
    "width": {"type": "length", "label": "Flute width", "default": 0, "min": 0, "when": FLUTES,
              "help": "0 = the bit's width; wider = side by side passes"},
    "depth": {"type": "length", "label": "Depth", "default": 3, "min": 0.05,
              "help": "flutes: their depth; reeds: from the top of a bead down to where two meet"},
    "ends": {"type": "choice", "label": "Ends", "default": "tapered", "options": ["tapered", "stopped", "run out"],
             "when": FLUTES, "help": "tapered = the bit rises out (a teardrop end with a ball nose); "
                                     "stopped = square to the bit; run out = past the ends of the length"},
    "taper": {"type": "length", "label": "Taper length", "default": 20, "min": 0.5, "when": {"style": ["flutes"], "ends": ["tapered"]}},
    "stepover": {"type": "percent", "label": "Stepover", "default": 10, "min": 2, "max": 90, "when": REEDS,
                 "help": "% of the bit's diameter between passes across a bead: smaller = smoother"},
    "stepdown": {"type": "length", "label": "Max stepdown", "default": 3, "min": 0.01},
    **c.feeds(1500, 300),
}


def _frame(p):
    """(along, across) -> (x, y)."""
    if p["direction"] == "along Y":
        return lambda a, b: (p["cx"] + b, p["cy"] + a)
    return lambda a, b: (p["cx"] + a, p["cy"] + b)


def _profile_z(z_top, depth, ramp, a, a0, a1):
    """Depth at `a` along a flute from a0 to a1 with tapered ends of length `ramp`."""
    t = min(a - a0, a1 - a, ramp)
    return z_top - depth * max(0.0, min(1.0, t / ramp)) if ramp > 0 else z_top - depth


def _flutes(tp, ctx, p):
    r = ctx.tool.radius
    L, A, n = p["length"], p["across"], p["count"]
    pitch = A / n
    w = p["width"] or 2 * r
    if w < 2 * r - 1e-9:
        raise ParamError(f"a {w:g} flute is narrower than the {2 * r:g} bit: 0 = the bit's width",
                         fix={"set": {"width": 0}})
    if w > pitch + 1e-9:
        raise ParamError(f"{n} flutes {w:g} wide don't fit in {A:g}: at most {int(A // w)}",
                         fix={"set": {"count": max(1, int(A // w))}})
    if p["ends"] == "tapered" and 2 * p["taper"] > L:
        raise ParamError(f"two {p['taper']:g} tapers are longer than the {L:g} flute", fix={"set": {"taper": round(L / 3, 1)}})
    to = _frame(p)
    half = max(0.0, (w - 2 * r) / 2)
    offs = [0.0] if half < 1e-9 else [-half + 2 * half * k / math.ceil(2 * half / (1.6 * r)) for k in range(math.ceil(2 * half / (1.6 * r)) + 1)]
    # ends: the bit's centre stops a radius in (stopped), at the ends (tapered: the end is where it leaves
    # the wood), or a radius past them (run out)
    ends = p["ends"]
    a0, a1 = (-L / 2 + r, L / 2 - r) if ends == "stopped" else (-L / 2 - r - 1, L / 2 + r + 1) if ends == "run out" else (-L / 2, L / 2)
    if a1 <= a0:
        raise ParamError("the length is shorter than the bit")
    top = ctx.top
    levels = z_levels(top, p["depth"], p["stepdown"])
    lo, hi = min(a0, a1), max(a0, a1)
    tl = p["taper"] if ends == "tapered" else 0.0
    # along a flute: every mm through the tapers, straight between them
    stations = [lo + tl * k / max(1, math.ceil(tl)) for k in range(max(1, math.ceil(tl)) + 1)] if tl else [lo]
    stations += [hi - tl + tl * k / max(1, math.ceil(tl)) for k in range(max(1, math.ceil(tl)) + 1)] if tl else [hi]
    flip = False
    for i in range(n):
        b = -A / 2 + pitch * (i + 0.5)
        for zl in levels:
            frac = (top - zl) / p["depth"]
            for d in offs:
                seq = stations[::-1] if flip else stations
                x, y = to(seq[0], b + d)
                tp.rapid(z=top + ctx.clearance)
                tp.rapid(x, y)
                z0 = top - (top - _profile_z(top, p["depth"], tl, seq[0], lo, hi)) * frac
                tp.feed(z=z0, f=p["plunge"])
                for a in seq[1:]:
                    tp.feed(*to(a, b + d), top - (top - _profile_z(top, p["depth"], tl, a, lo, hi)) * frac, f=p["feed"])
                flip = not flip
            tp.rapid(z=top + ctx.clearance)
    tp.rapid(z=ctx.safe_z)
    ctx.note(f"{n} flutes {w:g} wide, {p['depth']:g} deep, {pitch:.2f} apart, ends {ends}")


def _reeds(tp, ctx, p):
    r = ctx.tool.radius
    L, A, n, h = p["length"], p["across"], p["count"], p["depth"]
    w = A / n
    if h > w / 2 + 1e-9:
        raise ParamError(f"a bead {w:.2f} wide can be at most {w / 2:.2f} high (a half round)", fix={"set": {"depth": round(w / 2, 2)}})
    if ctx.tool.kind not in ("ball",):
        ctx.warn("reeds come out rounded only with a ball nose bit; this bit leaves them faceted")
    rho = (w * w / 4 + h * h) / (2 * h)   # the bead's radius
    ball = r if ctx.tool.kind == "ball" else 0.0
    top = ctx.top
    so = max(0.02, p["stepover"] / 100 * 2 * r)
    m = max(2, math.ceil(w / so))
    to = _frame(p)
    a0, a1 = -L / 2 - r - 1, L / 2 + r + 1   # run out past both ends
    flip = False
    for i in range(n):
        bc = -A / 2 + w * (i + 0.5)
        zc = top - rho   # the bead's axis
        passes = []
        for k in range(m + 1):
            u = -w / 2 + w * k / m
            # tip height: the ball's centre rides the bead's circle grown by the ball, tip a ball below it
            zt = zc + math.sqrt(max(0.0, (rho + ball) ** 2 - u * u)) - ball if ball else zc + math.sqrt(max(0.0, rho * rho - u * u))
            passes.append((u, max(top - h, min(top, zt))))
        for u, zt in passes:
            for zl in z_levels(top, top - zt, p["stepdown"]) if top - zt > 1e-6 else []:
                aa, bb = (a1, a0) if flip else (a0, a1)
                x, y = to(aa, bc + u)
                tp.rapid(z=top + ctx.clearance)
                tp.rapid(x, y)
                tp.feed(z=zl, f=p["plunge"])
                tp.feed(*to(bb, bc + u), f=p["feed"])
                flip = not flip
    tp.rapid(z=ctx.safe_z)
    low = min(z for _, z in passes)
    ctx.note(f"{n} reeds {w:.2f} wide, {h:g} high (bead radius {rho:.2f}), {m + 1} passes each" +
             (f"; the {2 * r:g} ball reaches {top - low:.2f} down between beads (a smaller ball goes deeper)" if top - low < h - 0.05 else ""))


def generate(p, ctx):
    tp = Toolpath()
    tp.rapid(z=ctx.safe_z)
    (_flutes if p["style"] == "flutes" else _reeds)(tp, ctx, p)
    return tp
