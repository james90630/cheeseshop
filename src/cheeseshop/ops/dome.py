import math
from ..core.ir import Toolpath
from ..core.paths import z_levels, approach, arc_by_angle
from ..core.schema import ParamError
from . import _common as c

META = {"id": "surface.dome", "name": "Dome / dish", "category": "Surfacing",
        "blurb": "Smooth round dome or hollow",
        "description": "Cuts a smooth spherical surface in a round area, e.g. a domed speaker "
                       "grill before drilling it. Dome: high in the middle, sunk at the edge. "
                       "Dish: hollow in the middle. Roughs in layers, then a fine spiral "
                       "finishing pass. Works with flat or ball end mills."}

PARAMS = {
    "cx": {"type": "length", "label": "Center X", "default": 50},
    "cy": {"type": "length", "label": "Center Y", "default": 50},
    "diameter": {"type": "length", "label": "Diameter", "default": 60, "min": 0.01},
    "height": {"type": "length", "label": "Dome height", "default": 3, "min": 0.01,
               "help": "difference between center and edge"},
    "shape": {"type": "choice", "label": "Shape", "default": "dome", "options": ["dome", "dish"]},
    "tip": {"type": "choice", "label": "Bit end", "default": "flat", "options": ["flat", "ball"],
            "help": "ball gives a smoother surface with fewer steps"},
    "stepdown": {"type": "length", "label": "Depth per pass", "default": 1.5, "min": 0.01},
    "stepover": {"type": "percent", "label": "Rough stepover", "default": 40, "min": 5, "max": 90,
                 "help": "% of tool diameter"},
    "finish_stepover": {"type": "percent", "label": "Finish stepover", "default": 8, "min": 1,
                        "max": 50, "help": "smaller = smoother, slower"},
    "allowance": {"type": "length", "label": "Rough allowance", "default": 0.3, "min": 0,
                  "help": "left on the surface for the finishing pass"},
    **c.feeds(1200, 300),
    **c.DIRECTION,
}


def surface(p, r):
    """Returns tool-tip height z(rho) along a ring of tool-center radius rho that just
    touches the sphere without gouging (exact for both bit shapes), and the max rho."""
    a, h, ball = p["diameter"] / 2, p["height"], p["tip"] == "ball"
    Rs = (a * a + h * h) / (2 * h)  # sphere radius of a cap with width 2a and height h
    if p["shape"] == "dome":
        # surface z(q) = sqrt(Rs^2 - q^2) - Rs: 0 at the center, -h at q = a; falls outward
        zs = lambda q: math.sqrt(max(0.0, Rs * Rs - q * q)) - Rs
        if ball:  # ball center rides on a sphere of radius Rs + r
            tip = lambda rho: math.sqrt((Rs + r) ** 2 - rho * rho) - Rs - r
        else:     # flat bottom: its inner edge (closest to the top) touches first
            tip = lambda rho: zs(max(0.0, rho - r))
        return tip, a - r  # tool stays inside the round wall
    # dish: z(q) = Rs - h - sqrt(Rs^2 - q^2): -h at the center, 0 at q = a; rises outward
    zs = lambda q: Rs - h - math.sqrt(max(0.0, Rs * Rs - q * q))
    if ball:
        if Rs <= r:
            raise ParamError("dish is too tight for this ball; make it shallower or use a smaller ball", fix={"bit_under": 2 * Rs})
        def tip(rho):  # ball center on a sphere of radius Rs - r, and clear of the rim edge
            z = Rs - h - math.sqrt(max(0.0, (Rs - r) ** 2 - rho * rho)) - r
            d = a - rho
            if d < r:
                z = max(z, math.sqrt(r * r - d * d) - r)
            return z
        return tip, min(a - r, a * (Rs - r) / Rs) if a > r else 0.0
    return (lambda rho: zs(min(a, rho + r))), a - r


def _half_turn(tp, cx, cy, rc, rn, side, zfun, cw, f, pieces=12):
    """Semicircle from radius rc on one side of the center to rn on the other. Split into
    15-degree pieces with Z taken from each piece end's true radius, so the bit never drops
    ahead of the surface on steep parts (Z along one arc can only change linearly)."""
    ax, ra = cx + side * (rc - rn) / 2, (rc + rn) / 2  # this half turn's own arc center/radius
    a0 = 0.0 if side > 0 else math.pi
    sweep = -math.pi if cw else math.pi
    for k in range(1, pieces + 1):
        t = a0 + sweep * k / pieces
        x, y = ax + ra * math.cos(t), cy + ra * math.sin(t)
        if k == pieces:
            x, y = cx - side * rn, cy  # exact end point
        tp.arc(x, y, ax - tp.x, cy - tp.y, cw, f, z=zfun(math.hypot(x - cx, y - cy)))


def _spiral(tp, cx, cy, R, step, zfun, cw, f, outward):
    """Continuous spiral of half-turn arcs between radius 0 and R, Z following zfun.
    Each half turn is an exact semicircle, cut in short helical pieces."""
    side, out = 1, []
    if outward:
        rc = 0.0
        tp.feed(cx, cy, zfun(0.0), f=f)
        while rc < R - 1e-9:
            rn = min(R, rc + step / 2)
            _half_turn(tp, cx, cy, rc, rn, side, zfun, cw, f)
            rc, side = rn, -side
        arc_by_angle(tp, cx, cy, R, 0 if side > 0 else 180, -360 if cw else 360, f)  # clean edge
    else:
        rc = R
        tp.feed(cx + R, cy, zfun(R), f=f)
        arc_by_angle(tp, cx, cy, R, 0, -360 if cw else 360, f)
        while rc > 1e-9:
            rn = max(0.0, rc - step / 2)
            _half_turn(tp, cx, cy, rc, rn, side, zfun, cw, f)
            rc, side = rn, -side


def generate(p, ctx):
    tp = Toolpath()
    r = ctx.tool.radius
    if p["diameter"] / 2 <= r:
        raise ParamError(f"area is smaller than the {ctx.tool.diameter:g} tool", fix={"bit_under": p["diameter"]})
    if p["tip"] == "ball" and getattr(ctx.tool, "kind", "flat") != "ball":
        # computed for a ball, cut with a flat end mill, the bit's corners would dig in: plan for a flat
        ctx.warn(f"Bit end is ball but T{ctx.tool.number} is a {getattr(ctx.tool, 'kind', 'flat')} bit: cut as for a flat bit",
                 {"set": {"tip": "flat"}})
        p = {**p, "tip": "flat"}
    elif p["tip"] == "flat" and getattr(ctx.tool, "kind", "flat") == "ball":
        ctx.warn(f"T{ctx.tool.number} is a ball nose but Bit end says flat: the curve comes out wrong", {"set": {"tip": "ball"}})
    tip, R = surface(p, r)
    if R <= 1e-6:
        raise ParamError("no room to move the tool inside the area", fix={"bit_under": p["diameter"] * 0.6})
    cx, cy, f = p["cx"], p["cy"], p["feed"]
    cw = not c.climb(p, ctx)
    outward = p["shape"] == "dome"  # start where the surface is highest: no plunge needed
    if not outward and not ctx.tool.center_cut:
        ctx.warn("The dish comes to a point in the middle, so the last turns cut with the bit's center")

    deepest = min(tip(0.0), tip(R))
    top = ctx.top
    z_of = lambda rho, extra=0.0: top + min(0.0, tip(rho) + extra)
    start = (cx, cy) if outward else (cx + R, cy)
    approach(tp, ctx, start[0], start[1], p["plunge"])

    # roughing: one spiral per layer, never below the layer or the surface + allowance
    s_r = ctx.tool.diameter * p["stepover"] / 100
    if -deepest > p["allowance"] + 1e-9:
        for L in z_levels(top, -deepest - p["allowance"], p["stepdown"]):
            _spiral(tp, cx, cy, R, s_r, lambda rho: max(L, z_of(rho, p["allowance"])), cw, f, outward)
            tp.rapid(z=top + ctx.clearance)
            tp.rapid(*start)
    # finishing: fine spiral right on the surface
    s_f = ctx.tool.diameter * p["finish_stepover"] / 100
    _spiral(tp, cx, cy, R, s_f, z_of, cw, f, outward)
    tp.rapid(z=ctx.safe_z)
    return tp
