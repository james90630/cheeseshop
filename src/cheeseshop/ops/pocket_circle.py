from ..core.ir import Toolpath
from ..core.paths import relocate, z_levels, approach, full_circle, helix_down, arc_by_angle
from ..core.schema import ParamError
from . import _common as c

META = {"id": "pocket.circle", "name": "Circular pocket / bore", "category": "Pockets",
        "blurb": "Clear a round recess, or bore a hole",
        "description": "A round pocket or hole, cleared from the center out to the wall. Rings: separate "
                       "circles. Spiral: one smooth path that never stops. Works as a helical bore when the "
                       "hole is close to the bit size."}

PARAMS = {
    "cx": {"type": "length", "label": "Center X", "default": 0},
    "cy": {"type": "length", "label": "Center Y", "default": 0},
    "diameter": {"type": "length", "label": "Hole Ø", "default": 20, "min": 0.01},
    **c.depth(5),
    "pattern": {"type": "choice", "label": "Pattern", "default": "spiral",
                "options": ["rings", "spiral"]},
    **c.stepover(40, 90),
    **c.feeds(800, 300),
    **c.DIRECTION,
    **c.entry("plunge", "helix"),
    **c.RAMP,
    **c.FINISH,
}


def generate(p, ctx):
    tp = Toolpath()
    r = ctx.tool.radius
    Rw = p["diameter"] / 2 - r  # tool-center radius at the wall
    if Rw < -1e-9:
        raise ParamError(f"hole is smaller than the {ctx.tool.diameter:g} tool", fix={"bit_under": p["diameter"]})
    Rw = max(Rw, 0.0)
    fa = p["finish"]
    if fa >= Rw - 1e-9 and fa > 0:
        ctx.warn(f"{p['diameter']:g} hole is too close to tool size for the finish allowance; "
                 "cut in one pass")
        fa = 0.0
    R = Rw - fa  # roughing radius
    s = ctx.tool.diameter * p["stepover"] / 100
    cw = not c.climb(p, ctx)  # climb inside a hole = CCW (G3) with an M3 spindle
    cx, cy, f = p["cx"], p["cy"], p["feed"]
    sweep = -360 if cw else 360

    entry = c.pick_entry(p, ctx, "helix", "helix")
    r0 = min(R, r * 0.5)
    if R < 1e-6:
        if entry != "plunge":
            ctx.warn("hole equals tool size; plunging straight down")
        entry, r0 = "plunge", 0.0
    elif p.get("entry", "auto") == "auto" and entry == "helix" and R < 0.25 * r:
        # a hole within half a radius of the tool size: a helix this tight takes dozens of turns
        # per level (the M6 counterbore's 6.6 mm hole with a 1/4" bit: ~37), so plunge instead
        if ctx.tool.center_cut:
            entry = "plunge"
        else:
            ctx.warn("hole is close to tool size: slow helix (the tool can't plunge)")
    if entry == "plunge" and r0 > 0:
        r0 = min(R, s / 2)

    approach(tp, ctx, cx + r0, cy, p["plunge"])
    z_prev = ctx.top
    for z in z_levels(ctx.top, p["depth"], p["stepdown"]):
        if z_prev < ctx.top:   # back to the centre over the cleared floor
            relocate(tp, ctx, cx + r0, cy, z_prev, p["plunge"])
        tp.feed(cx + r0, cy, f=f)
        if entry == "helix":
            helix_down(tp, cx, cy, r0, z_prev, z, p["ramp_angle"], cw, f)
        else:
            tp.feed(z=z, f=p["plunge"])
            if r0 > 0:
                full_circle(tp, cx, cy, r0, cw, f)
        if R > r0 + 1e-9:
            if p["pattern"] == "rings":
                ri = r0
                while ri < R - 1e-9:
                    ri = min(R, ri + s)
                    tp.feed(cx + ri, cy, f=f)
                    full_circle(tp, cx, cy, ri, cw, f)
            else:
                # continuous spiral of half-turn arcs; radius grows s/2 per half turn.
                # A half turn from radius r1 (+X side) to r2 (-X side) is an exact
                # semicircle centred (r1 - r2)/2 from the hole center.
                rc, side = r0, 1  # side: +1 = tool on +X, -1 = on -X
                while rc < R - 1e-9:
                    rn = min(R, rc + s / 2)
                    ex = cx - side * rn
                    i_off = -side * (rc + rn) / 2
                    tp.arc(ex, cy, i_off, 0, cw, f)
                    rc, side = rn, -side
                arc_by_angle(tp, cx, cy, R, 0 if side > 0 else 180, sweep, f)  # true circle at the edge
        z_prev = z

    if fa > 0:  # finishing pass on the wall at each depth, top down
        tp.rapid(z=ctx.top + ctx.clearance)
        tp.rapid(cx + Rw, cy)
        for z in z_levels(ctx.top, p["depth"], p["stepdown"]):
            tp.feed(z=z, f=p["plunge"])
            full_circle(tp, cx, cy, Rw, cw, f)
    return tp
