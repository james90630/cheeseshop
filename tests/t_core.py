"""Checks of the CAM engine's safety layer (core/numeric, core/ir validation, job export guard,
step cache keys, arc overlap cells, nesting clearance, engagement easing, G-code round trip).

    python tests/t_core.py [folder holding the cheeseshop package]     (default: ../src)

No dependencies beyond the standard library. The randomised checks use fixed seeds, so a failure
repeats; change SEEDS to look further. Only ops written in pure Python are used (no Node)."""
import glob
import json
import math
import os
import random
import re
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
PKG = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "..", "src")
sys.path.insert(0, PKG)
from cheeseshop import api, ops                                    # noqa: E402
from cheeseshop import __version__                                  # noqa: E402
from cheeseshop.core import ir, job as J, nest, engage, numeric     # noqa: E402
from cheeseshop.core.schema import validate, ParamError             # noqa: E402
from cheeseshop.core.ir import Toolpath                             # noqa: E402
from cheeseshop.post import get as get_post                         # noqa: E402

fails = 0
SEEDS = range(1, 41)


def check(ok, msg):
    global fails
    print(("ok  " if ok else "FAIL") + "  " + msg)
    fails += 0 if ok else 1


def tool(d=6.35, **kw):
    return {"name": "End mill", "diameter": d, "rpm": 18000, "type": "flat", "feed": 1000, "plunge": 300, **kw}


def mkjob(steps, units="mm", tools=None, **kw):
    return {"name": "t", "units": units, "safe_z": 7, "clearance": 1, "rapid_rate": 3000,
            "tools": tools or {"1": tool()}, "steps": steps, **kw}


def step(op, params=None, tool_no=1):
    return {"op": op, "tool": tool_no, "enabled": True, "params": params or {}}


def clear_caches():
    J._STEPS.clear()
    api._POST.clear()
    api._ANALYSIS.clear()
    api._LAST.clear()


# ---------------------------------------------------------------- 1. non-finite numbers
print("# non-finite numbers")
for bad in (float("nan"), float("inf"), float("-inf"), "nan", "NaN", "inf", "-Infinity"):
    try:
        validate({"w": {"type": "length", "default": 5, "min": 0}}, {"w": bad})
        check(False, f"schema accepted {bad!r}")
    except ParamError:
        check(True, f"schema refuses {bad!r}")
    try:
        validate({"n": {"type": "int", "default": 5}}, {"n": bad})
        check(False, f"int field accepted {bad!r}")
    except ParamError:
        check(True, f"int field refuses {bad!r} (no OverflowError)")
try:
    validate({"p": {"type": "points", "default": "0,0"}}, {"p": [(0, 0), (float("nan"), 1)]})
    check(False, "points accepted NaN")
except ParamError:
    check(True, "points refuse NaN")
# `nan < 0` is False: a plain "must be positive" test never catches NaN
check(not (float("nan") < 0) and not (float("nan") > 100), "premise: NaN passes any < / > range test")
for key in ("safe_z", "clearance", "stock_w", "rapid_rate", "slot_feed", "spinup"):
    j = mkjob([step("pocket.rect")], **{key: float("nan")})
    r = api.run_job(j)
    check(not r["ok"] and "finite" in r["error"] and key in r["error"], f"job {key}=NaN is refused, naming the field")
j = mkjob([step("pocket.rect", {"width": float("inf")})])
check(not api.run_job(j)["ok"], "a step setting of infinity is refused")
j = mkjob([step("pocket.rect")], tools={"1": tool(float("nan"))})
check(not api.run_job(j)["ok"], "a tool diameter of NaN is refused")
j = mkjob([step("pocket.rect")], machine={"x": [0, float("inf")]})
check(not api.run_job(j)["ok"], "machine limits of infinity are refused")
raw = '{"name":"t","units":"mm","tools":{"1":{"diameter":6,"rpm":18000}},"steps":[{"op":"pocket.rect","tool":1,"params":{"depth":NaN}}]}'
check(not api.run_job(json.loads(raw))["ok"], "a job file with a bare NaN literal (json.loads accepts it) is refused")
check(not json.loads(api.run_job_json(raw, "grbl"))["ok"], "the page's JSON entry point refuses it too")
try:
    Toolpath().feed(x=1, f=float("nan"))
    check(False, "Toolpath.feed accepted a NaN feed")
except ValueError:
    check(True, "Toolpath.feed refuses a NaN feed (f <= 0 alone would let it through)")
try:
    numeric.finite(float("nan"), "x")
    check(False, "numeric.finite accepted NaN")
except numeric.NumericError:
    check(True, "numeric.finite refuses NaN")
tp = Toolpath()
tp.rapid(z=5)
tp.moves.append(ir.Feed(float("nan"), 0, -1, 500))
check(numeric.moves_finite(tp.moves) is not None and ir.validate(tp.moves), "a NaN coordinate in the moves is found by both checks")

# ---------------------------------------------------------------- 2. IR validation
print("# toolpath validation")


def arc_issue(r_start, r_end, unit=1.0):
    t = Toolpath()
    t.rapid(0, 0, 5)
    t.feed(z=-1, f=300)
    # start (0,0), centre (r_start, 0): the end point sits r_end from the centre, straight above it
    t.moves.append(ir.Arc(r_start, r_end, -1, r_start, 0, False, 500))
    return ir.validate(t.moves, unit=unit)


check(arc_issue(10, 10) == [], "an arc that ends on its circle is fine")
check(arc_issue(3, 3.004) == [], "0.004 mm off a 3 mm radius is inside the controller's 0.005 mm")
check(arc_issue(3, 3.006) != [], "0.006 mm off a 3 mm radius is refused (0.005 mm and 0.1 % both exceeded)")
check(arc_issue(1000, 1000.4) == [], "0.4 mm off a 1000 mm radius is inside 0.1 %")
check(arc_issue(1000, 1000.9) != [], "0.9 mm off is over the 0.5 mm limit")
check(arc_issue(10, 10.012) != [], "0.012 mm off a 10 mm radius is over 0.1 %")
check(arc_issue(1.0, 1.0 + 0.004 / 25.4, 25.4) == [] and arc_issue(1.0, 1.0 + 0.2 / 25.4, 25.4) != [],
      "the tolerance is applied in millimetres in an inch job")
t = Toolpath()
t.rapid(0, 0, 5)
t.moves.append(ir.Arc(5, 0, -1, 0, 0, False, 500))
check(ir.validate(t.moves) != [], "an arc whose centre is its start point (radius 0) is refused")
t = Toolpath()
t.moves.append(ir.Arc(5, 0, -1, 2.5, 0, False, 500))
check(ir.validate(t.moves) != [], "an arc from an unknown position is refused")
t = Toolpath()
t.rapid(10, 0, 5)
t.feed(z=-1, f=300)
t.moves.append(ir.Arc(10, 0, -1, -10, 0, False, 500))   # ends where it starts: a full circle
check(ir.validate(t.moves) == [], "a full circle (end = start) is fine")
t = Toolpath()
t.rapid(0, 0, 5)
t.moves.append(ir.Feed(5, 0, -1, 0.0))
check(ir.validate(t.moves) != [], "a cutting feed of 0 is refused")
t = Toolpath()
t.rapid(0, 0, 5)
t.moves.append(ir.Dwell(-1))
check(ir.validate(t.moves) != [], "a negative dwell is refused")


def seq(*moves):
    t = Toolpath()
    t.rapid(0, 0, 5)
    for m in moves:
        t.moves.append(m)
    return ir.validate(t.moves, check_state=True)


check(seq(ir.Feed(5, 0, -1, 300)) != [], "state: a cut before any tool is loaded is refused")
check(seq(ir.ToolChange(1, "a", 6, True), ir.Feed(5, 0, -1, 300)) != [], "state: a cut after loading a tool but before the spindle is set is refused")
check(seq(ir.ToolChange(1, "a", 6, True), ir.Spindle(18000), ir.Feed(5, 0, -1, 300)) == [], "state: tool, spindle, cut is fine")
check(seq(ir.ToolChange(1, "a", 6, True), ir.Spindle(18000), ir.Spindle(0), ir.Feed(5, 0, -1, 300)) != [], "state: a cut after the spindle stopped is refused")
check(seq(ir.ToolChange(1, "a", 6, True), ir.Spindle(0), ir.Feed(5, 0, -1, 300)) == [], "state: a router started by hand (spindle 0 after the tool) may cut")
check(seq(ir.ToolChange(1, "a", 6, True), ir.Spindle(18000), ir.ToolChange(2, "b", 3), ir.Feed(5, 0, -1, 300)) != [], "state: a cut straight after a tool change, spindle not restarted, is refused")
check(seq(ir.ToolChange(1, "a", 0, True)) != [], "state: a tool of diameter 0 is refused")

# a step that makes a bad arc is left out like any step that can't be cut
orig_get = ops.get


class FakeOp:
    META = {"id": "fake.bad", "name": "Fake bad arc", "category": "x"}
    PARAMS = {}

    @staticmethod
    def generate(params, ctx):
        t = Toolpath()
        t.rapid(0, 0, ctx.safe_z)
        t.feed(z=-1, f=300)
        t.moves.append(ir.Arc(10, 5, -1, 5, 0, False, 500))   # starts 5 from its centre, ends 7.07 from it
        return t


ops.get = lambda oid: FakeOp if oid == "fake.bad" else orig_get(oid)
r = api.run_job(mkjob([step("fake.bad"), step("pocket.rect")]))
check(r["ok"] and [e["step"] for e in r["step_errors"]] == [1] and "can't be cut safely" in r["step_errors"][0]["error"],
      "a step whose arc the controller would refuse is left out, the rest still cut")
ops.get = orig_get

# ---------------------------------------------------------------- 3. incomplete jobs
print("# incomplete jobs")
good = mkjob([step("pocket.rect", {"width": 30, "length": 20, "depth": 3})])
r = api.run_job(good)
check(r["ok"] and r["incomplete"] == [] and r["export_notice"] == "" and "INCOMPLETE" not in r["gcode"], "a complete job: nothing to acknowledge, no banner")
check(api.require_complete(r) == r["gcode"], "require_complete hands over a complete job's G-code")
inc = mkjob([step("pocket.rect", {"width": 30, "length": 20, "depth": 3}), step("no.such.op"), step("pocket.rect", {"x": 50, "width": 10, "length": 10, "depth": -2})])
r = api.run_job(inc)
check(r["ok"] and [e["step"] for e in r["incomplete"]] == [2, 3], "failed steps are listed with their numbers (2 and 3)")
check(all(e["error"] for e in r["incomplete"]) and r["incomplete"][0]["name"] == "no.such.op", "each carries its error message and name")
top = r["gcode"].splitlines()[:4]
check(top[0].startswith("(INCOMPLETE JOB") and any("left out" in l for l in top[1:4]), "the G-code's first lines say it is incomplete and what was left out")
check("no.such.op" in r["export_notice"] or "no.such.op" in r["gcode"], "the notice / header name the failed operation")
try:
    api.require_complete(r)
    check(False, "require_complete let an incomplete job through")
except api.IncompleteJob as e:
    check(len(e.omitted) == 2, "require_complete refuses an incomplete job (IncompleteJob lists the steps)")
check(api.require_complete(r, acknowledge=True) == r["gcode"], "with acknowledge=True the file is released (and still marked)")
parts = api.split_job(inc)
check(parts["ok"] and all("incomplete" in f for f in parts["files"]), "per-bit files carry their own incomplete list")
with tempfile.TemporaryDirectory() as d:
    jp, op = os.path.join(d, "j.json"), os.path.join(d, "o.nc")
    json.dump(inc, open(jp, "w"))
    from cheeseshop import cli
    rc = cli.main(["run", jp, "-o", op])
    check(rc == 2 and not os.path.exists(op), "the command line refuses to write an incomplete job (exit 2, no file)")
    rc = cli.main(["run", jp, "-o", op, "--allow-incomplete"])
    check(rc == 0 and open(op).read().startswith("(INCOMPLETE JOB"), "--allow-incomplete writes it, marked in its first line")

# ---------------------------------------------------------------- 4. step cache keys
print("# step cache keys")


def keys(j):
    clear_caches()
    tp, _ = J.build(j)
    return [k[0] for k, *_ in tp.spans]


base = mkjob([step("pocket.rect", {"width": 40, "length": 30, "depth": 4}), step("drill.grid", {"width": 40, "length": 30, "depth": 3})],
             stock_t=18, stock_w=100, stock_d=100)
k0 = keys(base)
check(all(re.fullmatch(r"[0-9a-f]{64}", k) for k in k0), "keys are sha256 digests (not Python's per-run hash)")
env = dict(os.environ, PYTHONPATH=os.path.abspath(PKG))
code = ("import sys,json;from cheeseshop.core import job as J;j=json.load(open(sys.argv[1]));"
        "tp,_=J.build(j);print(tp.spans[0][0][0])")
with tempfile.TemporaryDirectory() as d:
    jp = os.path.join(d, "j.json")
    json.dump(base, open(jp, "w"))
    outs = {subprocess.run([sys.executable, "-c", code, jp], env=dict(env, PYTHONHASHSEED=str(s)), capture_output=True, text=True).stdout.strip()
            for s in (1, 2, 3)}
check(len(outs) == 1 and outs == {k0[0]}, "the same key in separate runs with different hash seeds")


def vary(**kw):
    j = json.loads(json.dumps(base))
    j.update(kw)
    return keys(j)


check(vary(name="renamed", rapid_rate=1234, machine={"x": [0, 500]}) == k0, "settings a step doesn't depend on (name, rapid rate, travel limits) keep its key")
tools2 = {"1": tool(3.175)}
for label, kw in (("tool diameter", {"tools": tools2}), ("tool feed", {"tools": {"1": tool(feed=777)}}), ("tool rpm", {"tools": {"1": tool(rpm=12000)}}),
                  ("safe Z", {"safe_z": 9}), ("clearance", {"clearance": 2}), ("cut direction", {"direction": "conventional"}),
                  ("arc fitting", {"arc_fit": True}), ("full-width feed", {"slot_feed": 50})):
    check(vary(**kw)[0] != k0[0], f"a changed {label} changes the step's key")
j = json.loads(json.dumps(base))
j["steps"][0]["params"]["depth"] = 5
check(keys(j)[0] != k0[0], "a changed step setting changes the key")
# stock thickness reaches an op through its THICKNESS parameter (through cuts)
th = [m for m in ops.registry().values() if getattr(m, "THICKNESS", None) and "through" in m.PARAMS]
if th:
    m = th[0]
    jt = mkjob([step(m.META["id"], {"through": True})], stock_t=18)
    a = keys(jt)
    jt["stock_t"] = 22
    check(a != keys(jt), f"a changed stock thickness changes the key of a through cut ({m.META['id']})")
else:
    check(True, "no pure op takes the stock thickness: skipped")
# units: the same numbers in inches are a different part
ji = json.loads(json.dumps(base))
ji["units"] = "in"
check(keys(ji)[0] != k0[0], "the same numbers in inches are not served from the millimetre step")
# a step that sees the steps above it (rest machining / fitting round earlier cuts) depends on them
jr = mkjob([step("pocket.rect", {"width": 40, "length": 30, "depth": 4}), step("pocket.shape", {"rest_prev": True, "size_x": 50, "size_y": 40, "depth": 4})])
a = keys(jr)
if len(a) == 2:
    jr["steps"][0]["params"]["width"] = 41
    check(keys(jr)[1] != a[1], "a rest-machining step's key follows the steps before it")
else:
    print("skip  rest machining key: pocket.shape needs the Node engine (run through build.py --test)")
# a cache hit must give the same G-code as a fresh build
clear_caches()
r1 = api.run_job(base)
r2 = api.run_job(base)
clear_caches()
r3 = api.run_job(base)
check(r1["gcode"] == r2["gcode"] == r3["gcode"], "G-code is byte-identical: first run, cached run, and a cold run")
for f in sorted(glob.glob(os.path.join(HERE, "fixtures", "jobs", "*.json"))):
    jj = json.load(open(f))
    clear_caches()
    a = api.run_job(jj)
    b = api.run_job(jj)
    clear_caches()
    c = api.run_job(jj)
    nm = os.path.basename(f)
    check(a["ok"] and not a["step_errors"] and a["gcode"] == b["gcode"] == c["gcode"], f"old job {nm}: still loads, builds in full, and is deterministic")

# ---------------------------------------------------------------- 5. arc overlap cells
print("# arc overlap cells")
C = J.CELL


def cells_of(*moves, start=(0.0, 0.0), radius=0.0):
    t = Toolpath()
    t.rapid(start[0], start[1], 5)
    t.feed(z=-1, f=300)
    for m in moves:
        t.moves.append(m)
    return J.cut_cells(t, 0.0, radius)


def cell(x, y):
    return (int(x // C), int(y // C))


def near(cells, x, y):
    """A cell within one step of (x, y): a sampled curve may fall either side of a cell border."""
    cx, cy = cell(x, y)
    return any((cx + i, cy + j) in cells for i in (-1, 0, 1) for j in (-1, 0, 1))


half_ccw = cells_of(ir.Arc(-20, 0, -1, -20, 0, False, 500), start=(20.0, 0.0))   # from (20,0) round the top to (-20,0)
half_cw = cells_of(ir.Arc(-20, 0, -1, -20, 0, True, 500), start=(20.0, 0.0))     # ... round the bottom
check(near(half_ccw, 0, 20) and not near(half_ccw, 0, -20) and not near(half_ccw, 0, 0), "anticlockwise half circle: over the top, not along its chord")
check(near(half_cw, 0, -20) and not near(half_cw, 0, 20) and not near(half_cw, 0, 0), "clockwise half circle: under the bottom, not along its chord")
full = cells_of(ir.Arc(20, 0, -1, -20, 0, False, 500), start=(20.0, 0.0))        # one arc that ends where it began
check(all(near(full, 20 * math.cos(a / 8 * math.pi), 20 * math.sin(a / 8 * math.pi)) for a in range(16)) and not near(full, 0, 0),
      "a full circle in one arc covers the whole ring and not its middle")
quarter = cells_of(ir.Arc(0, 20, -1, -20, 0, False, 500), start=(20.0, 0.0))
check(near(quarter, 20 * math.cos(math.pi / 4), 20 * math.sin(math.pi / 4)) and not near(quarter, -20, 0), "a quarter arc covers its own quarter only")
t = Toolpath()
t.rapid(20, 0, 5)
t.moves.append(ir.Arc(0, 20, -6, -20, 0, False, 500))   # a helix that starts above the stock and ends deep
check(near(J.cut_cells(t, 0.0), 0, 20), "a helical arc down into the stock is counted")
t = Toolpath()
t.rapid(20, 0, 5)
t.moves.append(ir.Arc(0, 20, 3, -20, 0, False, 500))
check(J.cut_cells(t, 0.0) == set(), "an arc entirely above the stock top cuts nothing")
two = lambda gap, r: (cells_of(ir.Feed(40, 0, -1, 500), radius=r), J.cut_cells(_line(0, gap, 40), 0.0, r))


def _line(x0, y0, x1):
    t = Toolpath()
    t.rapid(x0, y0, 5)
    t.feed(z=-1, f=300)
    t.feed(x1, y0, f=500)
    return t


a0, b0 = two(3.0, 0.0)
a1, b1 = two(3.0, 3.175)
check(not (a0 & b0) and len(a1 & b1) > 10, "paths 3 mm apart don't overlap as lines but do for a 6.35 mm bit (its radius is counted)")
a2, b2 = two(20.0, 3.175)
check(not (a2 & b2), "paths 20 mm apart don't overlap even with the bit's reach")
# the same step in inches finds the same overlap (the grid follows the units)
ti = Toolpath()
ti.rapid(0, 0, 0.2)
ti.feed(z=-0.04, f=12)
ti.feed(1.5, 0, f=40)
ci = J.cut_cells(ti, 0.0, 0.125, J.CELL / 25.4)
check(len(ci) > 10 and max(c[0] for c in ci) * (J.CELL / 25.4) > 1.2, "an inch toolpath is gridded in inches (not 2-inch cells)")

# ---------------------------------------------------------------- 6. nesting clearance
print("# nesting clearance")


def poly(pts, closed=True, depth=-3.0):
    t = Toolpath()
    t.rapid(z=5)
    t.rapid(*pts[0])
    t.feed(z=depth, f=300)
    for p in pts[1:] + ([pts[0]] if closed else []):
        t.feed(p[0], p[1], f=1000)
    t.rapid(z=5)
    return t


def star(n, R, r):
    return poly([((R if k % 2 == 0 else r) * math.cos(math.pi * k / n) + R, (R if k % 2 == 0 else r) * math.sin(math.pi * k / n) + R) for k in range(2 * n)])


def ell(w, h, notch):
    return poly([(0, 0), (w, 0), (w, notch), (notch, notch), (notch, h), (0, h)])


def disc(R):
    t = Toolpath()
    t.rapid(z=5)
    t.rapid(2 * R, R)
    t.feed(z=-3, f=300)
    t.moves.append(ir.Arc(0, R, -3, -R, 0, False, 500))
    t.moves.append(ir.Arc(2 * R, R, -3, R, 0, False, 500))
    t.rapid(z=5)
    return t


def crescent():
    t = Toolpath()
    t.rapid(z=5)
    t.rapid(0, 0)
    t.feed(z=-3, f=300)
    t.moves.append(ir.Arc(30, 0, -3, 15, 0, False, 500))     # outer arc, anticlockwise
    t.moves.append(ir.Arc(0, 0, -3, -12, 0, True, 500))      # a flatter way back: a thin crescent
    t.rapid(z=5)
    return t


def copy_points(sub, where, step=0.1):
    """Points along every copy's cut centre line (dense, by a different route than nest uses)."""
    out = []
    for q, dx, dy in where:
        t = nest.turned(sub, q)
        t = nest._moved(t, dx, dy)
        pts, x, y, z = [], None, None, None
        for m in t.moves:
            if m.kind not in ("rapid", "feed", "arc"):
                continue
            nx = x if m.x is None else m.x
            ny = y if m.y is None else m.y
            nz = z if m.z is None else m.z
            if m.kind != "rapid" and None not in (x, y, nx, ny, nz) and min(z, nz) < -0.05:
                if m.kind == "arc":
                    cx, cy, r = x + m.i, y + m.j, math.hypot(m.i, m.j)
                    a0, a1 = math.atan2(y - cy, x - cx), math.atan2(ny - cy, nx - cx)
                    sw = -((a0 - a1) % (2 * math.pi)) if m.cw else (a1 - a0) % (2 * math.pi)
                    if abs(sw) < 1e-9:
                        sw = -2 * math.pi if m.cw else 2 * math.pi
                    n = max(2, int(abs(sw) * r / step))
                    pts += [(cx + r * math.cos(a0 + sw * k / n), cy + r * math.sin(a0 + sw * k / n)) for k in range(n + 1)]
                else:
                    n = max(1, int(math.hypot(nx - x, ny - y) / step))
                    pts += [(x + (nx - x) * k / n, y + (ny - y) * k / n) for k in range(n + 1)]
            x, y, z = nx, ny, nz
        out.append(pts)
    return out


def closest(copies, cutoff):
    """Smallest distance between points of different copies (grid hash; stops looking past cutoff)."""
    g = cutoff
    grid = {}
    for ci, pts in enumerate(copies):
        for p in pts:
            grid.setdefault((int(p[0] // g), int(p[1] // g)), []).append((ci, p))
    best = math.inf
    for ci, pts in enumerate(copies):
        for p in pts:
            gx, gy = int(p[0] // g), int(p[1] // g)
            for ax in (gx - 1, gx, gx + 1):
                for ay in (gy - 1, gy, gy + 1):
                    for cj, q in grid.get((ax, ay), ()):
                        if cj != ci:
                            d = math.hypot(p[0] - q[0], p[1] - q[1])
                            if d < best:
                                best = d
    return best


shapes = {"star": star(5, 18, 7), "L": ell(40, 30, 14), "disc": disc(12), "crescent": crescent(), "thin star": star(7, 22, 3)}
for name, sub in shapes.items():
    for (radius, gap, turn) in ((3.175, 2.0, False), (1.5, 0.0, True), (3.0, 6.0, True)):
        res = nest.nest(sub, 0.0, radius, gap, 220 - 0, 160, 5, J.cut_box, turn=turn)
        if res is None:
            check(True, f"{name} (bit {2 * radius:g}, gap {gap:g}): no tight placement; the plain grid is used")
            continue
        out, n, how, where = res
        pts = copy_points(sub, where)
        need = 2 * radius + gap
        d = closest(pts, need + 5)
        check(n >= 2 and len(where) == n and d >= need - 0.01,
              f"{name} (bit {2 * radius:g}, gap {gap:g}{', turns' if turn else ''}): {n} copies, closest cuts {d:.2f} mm apart (need {need:.2f})")
# the checker itself: copies placed too close are caught, and a near-tangent pair passes
R, r, gap = 10.0, 3.0, 2.0
need = 2 * r + gap
dd = disc(R)
pair = lambda sep: [dd, nest._moved(dd, sep, 0.0)]
check(nest.clearance(pair(2 * R + need + 0.3), 0.0, need, 0.1) >= need - 1e-6, "near-tangent circles 0.3 mm beyond the required gap pass the check")
check(nest.clearance(pair(2 * R + need - 0.3), 0.0, need, 0.1) < need - 1e-6, "circles 0.3 mm too close fail the check")
check(nest.clearance(pair(2 * R + need), 0.0, need, 0.1) < need - 1e-6, "circles exactly at the limit fail: the check keeps a margin for its own sampling")
check(nest.clearance(pair(2 * R + need + 40), 0.0, need, 0.1) == math.inf or nest.clearance(pair(2 * R + need + 40), 0.0, need, 0.1) > need,
      "copies far apart report plenty of room")
# a placement that fails the final check is refused, and the job falls back to the plain grid
orig_once = nest._nest_once


def squeezed(sub, top, radius, gap, aw, ah, safe_z, box_fn, turn, extra):   # noqa
    got = orig_once(sub, top, radius, gap, aw, ah, safe_z, box_fn, turn, extra)
    if got is None:
        return got
    out, n, label, where, (placed, res) = got
    placed = [placed[0]] + [nest._moved(p, -1.2 * (2 * radius + gap), 0.0) for p in placed[1:]]   # push them together
    return out, n, label, where, (placed, res)


nest._nest_once = squeezed
check(nest.nest(shapes["star"], 0.0, 3.175, 2.0, 220, 160, 5, J.cut_box) is None, "a placement that fails the final check is refused after the retries")
nest._nest_once = orig_once
r = api.run_job(mkjob([step("pocket.circle", {"diameter": 30, "depth": 2, "fill": True, "fill_mode": "tight", "copy_gap": 4})], stock_w=200, stock_d=150, stock_t=18))
check(r["ok"] and not r["step_errors"], "a Fill with: tight job still builds through the job (grid fallback if tight finds nothing better)")

# ---------------------------------------------------------------- 7. engagement easing
print("# engagement easing")


def slot_path(x0=0.0, y0=0.0, n=40, step_=1.0, depth=-3.0):
    t = Toolpath()
    t.rapid(x0, y0, 5)
    t.feed(z=depth, f=300)
    for k in range(1, n + 1):
        t.feed(x0 + k * step_, y0, f=1000)
    return t


def feeds(tp):
    return [round(m.f, 3) for m in tp.moves if m.kind in ("feed", "arc")]


a = slot_path()
b = slot_path(x0=1e5, y0=-3e4)
ea, eb = engage.ease(a, 3.0, 0.0, 0.5), engage.ease(b, 3.0, 0.0, 0.5)
check(feeds(ea) == feeds(eb), "easing is the same wherever the path sits (a path 100 m away gives the same feeds)")
check(min(feeds(ea)[1:]) == 500.0 and max(feeds(ea)) <= 1000, "a first full-width pass runs at the eased feed, never above the programmed one")
for rad in (0.05, 0.2, 0.5, 1.0, 6.0):
    t = slot_path(n=20, step_=max(0.05, rad / 2))
    try:
        e = engage.ease(t, rad, 0.0, 0.4)
        fs = feeds(e)
        check(all(0.4 * 1000 - 1e-6 <= f <= 1000 + 1e-6 for f in fs[1:]), f"bit radius {rad:g}: feeds stay between the limit and the programmed feed")
    except Exception as ex:   # an index error here would mean the grid edge was crossed
        check(False, f"bit radius {rad:g}: {ex!r}")
# a path whose extremes are exactly on the grid's edge, going negative and positive, in every direction
rng = random.Random(7)
ok = True
for _ in range(25):
    t = Toolpath()
    t.rapid(rng.uniform(-50, 50), rng.uniform(-50, 50), 5)
    t.feed(z=-2, f=300)
    for _k in range(30):
        t.feed(rng.uniform(-50, 50), rng.uniform(-50, 50), f=800)
    try:
        engage.ease(t, rng.choice((0.5, 3.0, 6.35)), 0.0, 0.5)
    except Exception:
        ok = False
check(ok, "random paths touching the edges of the model's grid never run off it")
# cutting, then an air move, then cutting again: the air move keeps its feed class and the model restarts
t = slot_path(n=10)
t.rapid(z=5)
t.rapid(60, 0, 5)
t.feed(z=-3, f=300)
for k in range(1, 11):
    t.feed(60 + k, 0, f=1000)
e = engage.ease(t, 3.0, 0.0, 0.5)
check(sum(1 for m in e.moves if m.kind == "rapid") == sum(1 for m in t.moves if m.kind == "rapid"), "rapids are untouched by easing")
fe = feeds(e)
check(min(fe) < 1000 and fe[0] == 300 and 300 in fe[11:], "plunges keep their feed and the second cut is eased from a fresh start")
# arcs: a full circle slot takes the worst feed; never above the programmed
t = Toolpath()
t.rapid(10, 0, 5)
t.feed(z=-3, f=300)
t.moves.append(ir.Arc(-10, 0, -3, -10, 0, False, 900))
t.moves.append(ir.Arc(10, 0, -3, 10, 0, False, 900))
fa = feeds(engage.ease(t, 3.0, 0.0, 0.5))
check(all(f <= 900 + 1e-6 for f in fa[1:]) and min(fa[1:]) >= 450 - 1e-6, "arcs are eased within the limit and never sped up")
check(engage.ease(t, 3.0, 0.0, 1.0) is t, "100 % returns the toolpath as it is (easing off)")

# ---------------------------------------------------------------- 8. G-code round trip and post-rounding arcs
print("# G-code round trip")
WORD = re.compile(r"([A-Za-z])\s*([-+]?\d*\.?\d+)")


def parse_gcode(text):
    """Motion lines of a G-code file: (g, x, y, z, f, i, j), modal and absolute, plus counts of M3 / M0 / M6."""
    out, g, pos, f = [], 0, [None, None, None], None
    counts = {"M3": 0, "M5": 0, "M0": 0, "M6": 0, "G4": 0}
    for raw in text.splitlines():
        line = re.sub(r"\(.*?\)|;.*$", "", raw).strip()
        if not line:
            continue
        w = {k.upper(): float(v) for k, v in WORD.findall(line)}
        for key, code in (("M3", ("M", 3)), ("M5", ("M", 5)), ("M0", ("M", 0)), ("M6", ("M", 6)), ("G4", ("G", 4))):
            if w.get(code[0]) == code[1]:
                counts[key] += 1
        if "G" in w and w["G"] in (0, 1, 2, 3):
            g = int(w["G"])
        if "F" in w:
            f = w["F"]
        if not any(k in w for k in "XYZ") or w.get("G") == 4:
            continue
        start = list(pos)
        for k, i in (("X", 0), ("Y", 1), ("Z", 2)):
            if k in w:
                pos[i] = w[k]
        out.append((g, *pos, f, w.get("I"), w.get("J"), start[0], start[1]))
    return out, counts


def arc_radii(a):
    """(start radius, end radius) of a parsed G2/G3 as the controller reads it, or None when its start is unknown."""
    if a[7] is None or a[5] is None:
        return None
    cx, cy = a[7] + a[5], a[8] + a[6]
    return math.hypot(a[5], a[6]), math.hypot(a[1] - cx, a[2] - cy)


def expected(tp, safe_z, lifts=True):
    """What the post should write for the IR: absolute moves that change something (arcs always), plus
    the Z lift the post adds at each tool change and at the end, feeds as in the toolpath."""
    out, pos, forced = [], [None, None, None], False
    for m in tp.moves:
        if m.kind in ("rapid", "feed"):
            new = [pos[i] if v is None else v for i, v in enumerate((m.x, m.y, m.z))]
            changed = any(v is not None and (q is None or abs(v - q) > 1e-9) for v, q in zip((m.x, m.y, m.z), pos))
            if changed or (forced and m.z is not None):
                out.append((0 if m.kind == "rapid" else 1, *new, getattr(m, "f", None)))
            pos, forced = new, False
        elif m.kind == "arc":
            nz = pos[2] if m.z is None else m.z
            out.append((3 if not m.cw else 2, m.x, m.y, nz, m.f))
            pos, forced = [m.x, m.y, nz], False
        elif m.kind == "tool" and not m.first:
            if lifts:
                out.append((0, pos[0], pos[1], safe_z, None))   # the post lifts to safe Z, then the operator changes the bit
                pos[2] = safe_z
            forced = True   # the operator may have touched off: the next move writes its Z again
    out.append((0, pos[0], pos[1], safe_z, None))            # the footer
    return out


def round_trip(label, jb, post="grbl"):
    clear_caches()
    tp, _ = J.build(jb)
    P = get_post(post)(units=jb.get("units", "mm"), safe_z=float(jb.get("safe_z", 5)))
    text = P.emit(tp, "t")
    mv, counts = parse_gcode(text)
    ex = expected(tp, P.safe_z, lifts=any(l.startswith("G0 Z") for l in P.tool_change(ir.ToolChange(2, "x", 6.0, False))))
    tol = 0.5 * 10 ** -P.dec + 1e-9
    unit = 1.0 if jb.get("units", "mm") == "mm" else 25.4
    bad = []
    if len(mv) != len(ex):
        bad.append(f"{len(mv)} moves written, {len(ex)} in the toolpath")
    else:
        for n, (a, e) in enumerate(zip(mv, ex)):
            ge, xe, ye, ze, fe_ = e
            if a[0] != ge and not (ge in (2, 3) and a[0] in (2, 3)):
                bad.append(f"move {n}: G{a[0]} for G{ge}")
                break
            same = lambda p, q: (p is None and q is None) or (p is not None and q is not None and abs(p - q) <= tol)
            if not all(same(a[1 + k], e[1 + k]) for k in range(3)):
                bad.append(f"move {n}: {a[1:4]} for {e[1:4]}")
                break
            if ge != 0 and fe_ is not None and abs(a[4] - fe_) > 0.5 * 10 ** -P.dec + 1e-6:
                bad.append(f"move {n}: F{a[4]} for F{fe_}")
                break
    # the arcs as the controller reads them: start = the previous written point, centre = start + I J
    worst = 0.0
    for n, a in enumerate(mv):
        if a[0] in (2, 3) and arc_radii(a):
            r0, r1 = arc_radii(a)
            worst = max(worst, abs(r1 - r0) * unit)
            if ir.arc_radius_error(r0, r1, unit):
                bad.append(f"arc at move {n}: radius {r0:.4f} vs {r1:.4f} after rounding (refused by the controller)")
                break
    tools = sum(1 for m in tp.moves if m.kind == "tool" and not m.first)
    if counts["M0"] + counts["M6"] < tools + (1 if post == "linuxcnc" else 0):
        bad.append(f"{tools} tool changes but {counts['M0'] + counts['M6']} pauses / M6")
    if counts["M3"] != sum(1 for m in tp.moves if m.kind == "spindle" and m.rpm > 0):
        bad.append("spindle starts differ")
    check(not bad, f"{label} [{post}]: {len(mv)} moves match the toolpath; worst arc radius error {worst:.4f} mm" + (f" - {bad[0]}" if bad else ""))


for f in sorted(glob.glob(os.path.join(HERE, "fixtures", "jobs", "*.json"))):
    jj = json.load(open(f))
    for post in ("grbl", "fluidnc", "linuxcnc", "mach"):
        round_trip(os.path.basename(f), jj, post)

# arcs after the coordinates are rounded: tiny arcs, near-full circles, big ones, in mm and inches
rng = random.Random(11)
for units in ("mm", "in"):
    unit = 1.0 if units == "mm" else 25.4
    P = get_post("grbl")(units=units, safe_z=5)
    worst, refused, total = 0.0, 0, 0
    for _ in range(4000):
        r = rng.choice((0.3, 0.31, 0.5, 1, 2.5, 6, 20, 150)) * rng.uniform(0.8, 1.2) / unit
        sx, sy = rng.uniform(-100, 100) / unit, rng.uniform(-100, 100) / unit
        a0 = rng.uniform(0, 2 * math.pi)
        sweep = rng.choice((rng.uniform(0.02, 3.1), rng.uniform(3.1, 6.28), 6.2831))   # includes near-full circles
        cx, cy = sx - r * math.cos(a0), sy - r * math.sin(a0)
        ex, ey = cx + r * math.cos(a0 + sweep), cy + r * math.sin(a0 + sweep)
        t = Toolpath()
        t.rapid(sx, sy, 5 / unit)
        t.feed(z=-1 / unit, f=300)
        t.arc(ex, ey, cx - sx, cy - sy, rng.random() < 0.5, 500)
        text = "\n".join(P.emit(t).splitlines())
        mv, _c = parse_gcode(text)
        arcs = [a for a in mv if a[0] in (2, 3)]
        if not arcs:
            continue
        r0, r1 = arc_radii(arcs[0])
        d = abs(r1 - r0) * unit
        total += 1
        worst = max(worst, d)
        refused += ir.arc_radius_error(r0, r1, unit)
    check(refused == 0, f"arcs written in {units}: {total} random arcs (tiny, near-full-circle, large) - worst radius error {worst:.4f} mm, {refused} the controller would refuse")

# ---------------------------------------------------------------- 9. random jobs: invariants
print("# random jobs")
PURE = {
    "pocket.rect": lambda r: {"x": r.uniform(-20, 40), "y": r.uniform(-20, 40), "width": r.uniform(10, 90), "length": r.uniform(10, 70),
                              "depth": r.uniform(0.5, 9), "stepdown": r.uniform(0.5, 4), "stepover": r.choice((30, 45, 60))},
    "pocket.circle": lambda r: {"cx": r.uniform(-30, 60), "cy": r.uniform(-30, 60), "diameter": r.uniform(8, 70), "depth": r.uniform(0.5, 9),
                                "stepdown": r.uniform(0.5, 4)},
    "drill.grid": lambda r: {"x": r.uniform(-10, 30), "y": r.uniform(-10, 30), "width": r.uniform(20, 100), "length": r.uniform(20, 80),
                             "spacing_x": r.uniform(8, 30), "spacing_y": r.uniform(8, 30), "margin": r.uniform(0, 8), "depth": r.uniform(1, 9)},
    "profile.rect": lambda r: {"x": r.uniform(-10, 30), "y": r.uniform(-10, 30), "width": r.uniform(15, 100), "length": r.uniform(15, 80),
                               "side": r.choice(("outside", "inside", "on line")), "depth": r.uniform(1, 9), "tabs_per_side": r.choice((0, 1, 2))},
    "path.arc": lambda r: {"cx": r.uniform(0, 80), "cy": r.uniform(0, 80), "diameter": r.uniform(5, 80), "start": r.uniform(-180, 180),
                           "sweep": r.uniform(-360, 360), "depth": r.uniform(0.5, 6)},
    "slot.line": lambda r: {"x0": r.uniform(0, 80), "y0": r.uniform(0, 80), "x1": r.uniform(0, 80), "y1": r.uniform(0, 80), "depth": r.uniform(0.5, 6)},
}
built = refused = 0
problems = []
for seed in SEEDS:
    r = random.Random(seed)
    inch = r.random() < 0.3
    k = 1 / 25.4 if inch else 1.0
    dia = r.choice((1.0, 2.0, 3.175, 6.35, 8.0))
    steps = []
    for _ in range(r.randint(1, 3)):
        op = r.choice(sorted(PURE))
        p = {a: (round(b * k, 4) if isinstance(b, float) and a not in ("start", "sweep") else b) for a, b in PURE[op](r).items()}
        steps.append(step(op, p))
    jb = mkjob(steps, units="in" if inch else "mm", tools={"1": tool(round(dia * k, 4), feed=round(1000 * k, 2), plunge=round(300 * k, 2))},
               safe_z=round(r.uniform(4, 12) * k, 3), clearance=round(r.uniform(0.5, 2) * k, 3), arc_fit=r.random() < 0.5,
               slot_feed=r.choice((100, 100, 60, 40)), stock_w=round(150 * k, 3), stock_d=round(120 * k, 3), stock_t=round(18 * k, 3),
               direction=r.choice(("climb", "conventional")))
    clear_caches()
    res = api.run_job(jb)
    if not res["ok"]:
        refused += 1
        if not res["error"]:
            problems.append(f"seed {seed}: refused without a message")
        continue
    built += 1
    tp, _w = J.build(jb)
    g = res["gcode"]
    if re.search(r"[XYZIJFS]-?(nan|inf)|\b(nan|inf)\b", g, re.I):
        problems.append(f"seed {seed}: nan/inf in the G-code")
    iss = ir.validate(tp.moves, unit=1.0 if not inch else 25.4, check_state=True)
    if iss:
        problems.append(f"seed {seed}: {iss[0]['msg']}")
    zs = [m.z for m in tp.moves if m.kind in ("feed", "arc") and m.z is not None]
    deepest = max((s["params"].get("depth", 0) for s in steps), default=0)
    if zs and min(zs) < -deepest - 1e-6:
        problems.append(f"seed {seed}: cuts to Z{min(zs):g}, deeper than any step's depth ({deepest:g})")
    fs = [m.f for m in tp.moves if m.kind in ("feed", "arc")]
    if fs and not all(math.isfinite(f) and f > 0 for f in fs):
        problems.append(f"seed {seed}: a feed that is not a positive number")
    mv, _ = parse_gcode(g)
    for a in mv:
        if a[0] in (2, 3) and arc_radii(a):
            r0, r1 = arc_radii(a)
            if ir.arc_radius_error(r0, r1, 25.4 if inch else 1.0):
                problems.append(f"seed {seed}: an arc the controller would refuse after rounding")
                break
    res2 = api.run_job(jb)
    if res2["gcode"] != g:
        problems.append(f"seed {seed}: the cached run differs from the first")
check(not problems, f"{built} random jobs built ({refused} refused with a message): no NaN, no cut deeper than its step, positive feeds, arcs sound after rounding, cache identical"
      + ("" if not problems else " - " + "; ".join(problems[:4])))

print(f"\nversion {__version__}: {'all passed' if not fails else str(fails) + ' FAILED'}")
sys.exit(1 if fails else 0)
