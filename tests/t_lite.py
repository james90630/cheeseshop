"""Cheese Shop Lite's JavaScript engine against the Python engine: the same jobs must give the same
G-code, byte for byte (and the same error when a job can't be made).

    python tests/t_lite.py [engines folder] [count of random jobs]

The engines folder is out/engines from `python build.py` (the box generator lives there). Needs Node.js.
Hand-picked jobs cover every op, both units, all four posts, tool changes, probing, Origin, copies,
work zero, through cuts, left-out steps; then random settings for every op (fixed seed, so a failure repeats)."""
import json
import math
import os
import struct
import random
import re
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
ENG = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "out", "engines")
# Cheese Shop 1.8.0 went back to 0.8's op names; Lite (set aside) keeps the 0.18 names. Only the names
# in the step comments and messages differ, so the Python side's names are put back before comparing.
LITE_NAMES = {"Rectangular pocket": "Pocket: rectangle", "Circular pocket / bore": "Pocket: circle / bore",
              "Rectangle profile": "Rectangle profile (old)", "Straight slot": "Slot: straight",
              "Arc / circle groove": "Groove: arc / circle"}


def as_lite(res):
    res = dict(res)
    for k in ("gcode", "error"):
        if isinstance(res.get(k), str):
            for new, old in LITE_NAMES.items():
                res[k] = res[k].replace(new, old if k == "error" else old.replace("(", "[").replace(")", "]"))
    return res
COUNT = int(sys.argv[2]) if len(sys.argv) > 2 else 400
os.environ.setdefault("CHEESESHOP_ENGINES", ENG)
sys.path.insert(0, os.path.join(ROOT, "src"))
from cheeseshop import api                 # noqa: E402
from cheeseshop.core import job as J       # noqa: E402

POSTS = ["grbl", "fluidnc", "fluidnc_m6", "linuxcnc"]


def tool(d=6.35, kind="flat", **kw):
    return {"name": {"flat": "End mill", "drill": "Drill", "ball": "Ball nose", "vbit": "V-bit"}[kind], "diameter": d,
            "rpm": 18000, "type": kind, "feed": 1000, "plunge": 300, **({"angle": 90} if kind == "vbit" else {}), **kw}


def job(steps, units="mm", tools=None, **kw):
    return {"name": "lite test", "units": units, "safe_z": 5 if units == "mm" else 0.2, "clearance": 1 if units == "mm" else 0.04,
            "rapid_rate": 3000, "tools": tools or {"1": tool()}, "steps": steps, **kw}


def step(op, params=None, t=1, enabled=True):
    return {"op": op, "tool": t, "enabled": enabled, "params": params or {}}


OPS = ["facing.zigzag", "drill.points", "drill.grid", "drill.boltcircle", "pocket.circle", "pocket.counterbore",
       "pocket.rect", "profile.rect", "slot.line", "path.arc", "box.panels"]


def fixed():
    out = []
    for op in OPS:   # defaults, both units
        for units in ("mm", "in"):
            out.append((job([step(op)], units), "grbl"))
    two = {"1": tool(6.35), "2": tool(3.175, "drill"), "3": tool(3.175)}
    multi = [step("facing.zigzag", {"width": 120, "length": 80}), step("drill.points", {"points": "10,10; 40,30; 70,10; 25,60"}, 2),
             step("pocket.rect", {"x": 20, "y": 20, "width": 50, "length": 30, "depth": 4}, 1),
             step("profile.rect", {"tabs_per_side": 2, "through": True}, 3)]
    for p in POSTS:
        out.append((job(multi, tools=two, stock_t=12, stock_w=150, stock_d=100), p))
        out.append((job(multi, tools=two, stock_t=12, stock_w=150, stock_d=100, zero="centre", probe_start="XYZ corner",
                        tool_change="probe Z", tc_at=True, tc_x=0, tc_y=200), p))
        out.append((job(multi, tools=two, stock_t=0.5, stock_w=6, stock_d=4, units="in", zero="back-right", probe_start="Z"), p))
    out.append((job([step("pocket.rect", {"place": "centre", "place_x": 50, "place_y": 50, "copies_x": 3, "copies_y": 2})]), "grbl"))
    out.append((job([step("pocket.circle", {"fill": True, "diameter": 20})], stock_w=120, stock_d=80), "grbl"))
    out.append((job([step("drill.points"), step("pocket.circle", {"diameter": 2})]), "grbl"))          # one step left out
    out.append((job([step("pocket.circle", {"diameter": 2})]), "grbl"))                                 # nothing to cut
    out.append((job([step("drill.points", {"through": True})]), "grbl"))                               # needs a thickness
    out.append((job([step("pocket.rect", {"depth": "nan"})]), "grbl"))                         # refused up front
    out.append((job([step("pocket.rect", {"stepover": 200})]), "grbl"))                               # past a limit
    out.append((job([step("nope.op"), step("slot.line")]), "grbl"))
    out.append((job([step("facing.zigzag")], direction="conventional"), "fluidnc"))
    for cut in ("everything", "rabbets (bit 1)", "profiles (bit 2)"):
        for d in ("auto", "conventional"):
            out.append((job([step("box.panels", {"cut": cut, "direction": d, "boxL": 200, "boxW": 150, "boxH": 100})]), "grbl"))
    out.append((job([step("box.panels", {"boxL": 8, "boxW": 6, "boxH": 4, "stockW": 24, "stockH": 18, "rabbetWidth": 0.5})], units="in", stock_t=0.5), "grbl"))
    return out


def rnd_params(op, r, units):
    k = 1 if units == "mm" else 1 / 25.4
    L = lambda a, b: round(r.uniform(a, b) * k, r.choice([0, 1, 2, 3]))
    pick = r.choice
    common = lambda: {"direction": pick(["auto", "climb", "conventional"])}
    if op == "facing.zigzag":
        return {"x": L(-5, 20), "y": L(-5, 20), "width": L(5, 150), "length": L(0, 90), "depth": L(0.2, 3), "stepdown": L(0.2, 2),
                "pattern": pick(["zigzag", "one-way"]), "stepover": r.randint(10, 90), **common()}
    if op in ("drill.points", "drill.grid", "drill.boltcircle"):
        q = {"depth": L(1, 20), "peck": pick([0, L(0.5, 5)]), "retract": L(0.5, 4), "dwell": pick([0, 0.5, 1]),
             "travel": pick(["safe Z", "retract height"]), "through": pick([False, False, True])}
        if op == "drill.points":
            q.update(points="; ".join(f"{L(0, 120)},{L(0, 90)}" for _ in range(r.randint(1, 14))), order=pick(["shortest path", "as listed"]))
        elif op == "drill.grid":
            q.update(x=L(0, 20), y=L(0, 20), width=L(20, 150), length=L(20, 120), spacing_x=L(5, 40), spacing_y=L(5, 40),
                     margin=L(0, 10), align=pick(["centred", "from corner"]), route=pick(["rows", "columns", "shortest path"]))
        else:
            q.update(cx=L(20, 80), cy=L(20, 80), circle=L(10, 100), count=r.randint(1, 13), start=round(r.uniform(-90, 90), 1),
                     span=pick([360, round(r.uniform(10, 359), 1)]), order=pick(["shortest path", "as listed"]))
        return q
    if op == "pocket.circle":
        return {"cx": L(0, 80), "cy": L(0, 80), "diameter": L(5, 60), "depth": L(0.5, 12), "stepdown": L(0.3, 4),
                "pattern": pick(["rings", "spiral"]), "stepover": r.randint(10, 90), "entry": pick(["auto", "plunge", "helix"]),
                "ramp_angle": round(r.uniform(0, 20), 1), "finish": pick([0, 0, L(0.1, 1)]), **common()}
    if op == "pocket.counterbore":
        cb = L(8, 20)
        return {"points": "; ".join(f"{L(10, 100)},{L(10, 80)}" for _ in range(r.randint(1, 4))), "cb_dia": cb,
                "cb_depth": L(1, 6), "hole_dia": round(cb * r.uniform(0.4, 0.9), 3), "hole_depth": L(7, 20), "stepdown": L(0.5, 3),
                "pattern": pick(["rings", "spiral"]), "stepover": r.randint(10, 90), "entry": pick(["auto", "plunge", "helix"]),
                "finish": pick([0, L(0.1, 0.5)]), **common()}
    if op == "pocket.rect":
        return {"x": L(0, 30), "y": L(0, 30), "width": L(8, 120), "length": L(8, 90), "depth": L(0.5, 10), "stepdown": L(0.3, 4),
                "pattern": pick(["offset", "spiral", "zigzag"]), "stepover": r.randint(10, 70), "entry": pick(["auto", "plunge", "ramp", "helix"]),
                "ramp_angle": round(r.uniform(0, 20), 1), "finish": pick([0, 0, L(0.1, 1)]), "dogbone": pick(["round", "dogbone", "T-bone"]), **common()}
    if op == "profile.rect":
        return {"x": L(0, 30), "y": L(0, 30), "width": L(8, 120), "length": L(8, 90), "side": pick(["outside", "inside", "on"]),
                "depth": L(1, 15), "stepdown": L(0.5, 4), "entry": pick(["auto", "plunge", "ramp"]), "ramp_angle": round(r.uniform(0, 20), 1),
                "finish": pick([0, 0, L(0.1, 1)]), "tabs_per_side": r.randint(0, 4), "tab_width": L(3, 12), "tab_height": L(0.5, 4),
                "through": pick([False, False, True]), **common()}
    if op == "slot.line":
        return {"x0": L(0, 50), "y0": L(0, 50), "x1": L(0, 120), "y1": L(0, 90), "depth": L(0.5, 8), "stepdown": L(0.3, 3),
                "entry": pick(["auto", "plunge", "ramp"]), "ramp_angle": round(r.uniform(0, 20), 1)}
    if op == "path.arc":
        return {"cx": L(20, 80), "cy": L(20, 80), "diameter": L(5, 80), "start": round(r.uniform(-180, 180), 1),
                "sweep": pick([360, -360, round(r.uniform(-359, 359), 1)]), "depth": L(0.5, 6), "stepdown": L(0.3, 3),
                "entry": pick(["auto", "plunge", "ramp"])}
    if op == "box.panels":
        return {"boxL": L(60, 300), "boxW": L(50, 200), "boxH": L(30, 150), "stockW": L(500, 900), "stockH": L(400, 700),
                "stockT": L(6, 18), "rabbetOn": pick([True, False]), "tabsOn": pick([True, False]), "rotateOn": pick([True, False]),
                "cut": pick(["everything", "everything", "rabbets (bit 1)", "profiles (bit 2)"]), "finOn": pick([True, False]),
                "chk_top": pick([True, True, False]), "passDepth": L(0.5, 3), **common()}
    return {}


def randoms(n):
    r = random.Random(2026)
    out = []
    for i in range(n):
        units = r.choice(["mm", "mm", "in"])
        k = 1 if units == "mm" else 1 / 25.4
        tools = {"1": tool(round(r.choice([3.175, 6.35, 6, 3, 1.5, 12.7]) * k, 4), r.choice(["flat", "flat", "drill", "ball"]),
                           center_cut=r.choice([True, True, False]))}
        tools["1"]["feed"] = round(r.uniform(300, 2000) * k, 2)
        tools["1"]["plunge"] = round(r.uniform(100, 500) * k, 2)
        steps = []
        for _ in range(r.randint(1, 3)):
            op = r.choice(OPS[:-1] if r.random() < 0.85 else OPS)
            p = rnd_params(op, r, units)
            if r.random() < 0.15:
                p.update(place=r.choice(["centre", "bottom-left", "top-right", "left-centre"]), place_x=round(r.uniform(0, 100) * k, 2),
                         place_y=round(r.uniform(0, 100) * k, 2))
            if r.random() < 0.1:
                p.update(copies_x=r.randint(1, 3), copies_y=r.randint(1, 2), copy_gap=round(r.uniform(0, 10) * k, 2))
            steps.append(step(op, p))
        kw = {}
        if r.random() < 0.5:
            kw.update(stock_t=round(r.uniform(3, 25) * k, 3), stock_w=round(r.uniform(100, 300) * k, 2), stock_d=round(r.uniform(80, 200) * k, 2))
        if r.random() < 0.3 and kw:
            kw["zero"] = r.choice(["centre", "back-left", "front-right", "back-right"])
        if r.random() < 0.3:
            kw["direction"] = "conventional"
        out.append((job(steps, units, tools, spinup=r.choice([0, 2, 3]), **kw), r.choice(POSTS)))
    return out


def main():
    cases = fixed() + randoms(COUNT)
    py = []
    for jb, post in cases:
        J._STEPS.clear()
        api._POST.clear()
        res = api.run_job(json.loads(json.dumps(jb, allow_nan=True)), post)
        py.append(res)
    with tempfile.TemporaryDirectory() as d:
        inp, outp = os.path.join(d, "in.json"), os.path.join(d, "out.json")
        with open(inp, "w", encoding="utf-8") as f:
            json.dump([{"job": jb, "post": post} for jb, post in cases], f)
        trig, tf, mf = {"sin": {}, "cos": {}, "tan": {}, "sqrt": {}}, os.path.join(d, "trig.json"), os.path.join(d, "miss.json")
        env = dict(os.environ, LITE_TRIG=tf, LITE_TRIG_MISS=mf)
        for _ in range(8):   # until the JavaScript side asks for no sin / cos / tan it hasn't got (see lite_run.js)
            with open(tf, "w") as f:
                json.dump(trig, f)
            subprocess.run(["node", os.path.join(HERE, "lite_run.js"), ENG, os.path.join(ROOT, "lite"), inp, outp], check=True, env=env)
            miss = json.load(open(mf))
            if not miss:
                break
            for m in miss:
                fn, k = m.split()
                x = struct.unpack("<d", bytes.fromhex(k))[0]
                trig[fn][k] = x ** 0.5 if fn == "sqrt" else getattr(math, fn)(x)
        js = json.load(open(outp, encoding="utf-8"))
    fails = 0
    same_ok = same_err = inch_box = copies = 0
    for n, ((jb, post), a, b) in enumerate(zip(cases, py, js)):
        if jb.get("units") == "in" and any(s.get("op") == "box.panels" for s in jb.get("steps", [])):
            # on purpose different: the Python op hands the mm-only box generator inch numbers, Lite converts
            inch_box += 1
            continue
        if any(s.get("params", {}).get("fill") is True or (s.get("params", {}).get(k) or 1) != 1
               for s in jb.get("steps", []) for k in ("copies_x", "copies_y")):
            # on purpose different: Cheese Shop 1.8.0 went back to 0.8's fields, with no copies; Lite (set aside) keeps them
            copies += 1
            continue
        a = as_lite(a)
        if a["ok"] != b["ok"]:
            fails += 1
            print(f"FAIL case {n} ({post}): python {'ok' if a['ok'] else 'error: ' + a['error']} / lite {'ok' if b['ok'] else 'error: ' + b['error']}")
            print("   job:", json.dumps(jb)[:600]); open(os.path.join(ROOT, "out", f"lite_fail_{n}.json"), "w").write(json.dumps({"job": jb, "post": post}))
            continue
        if a["ok"]:
            # the box generator names its file with the time: a minute can tick between the two runs
            stamp = lambda g: re.sub(r"_\d{8}_\d{4}", "_<time>", g)
            if stamp(a["gcode"]) != stamp(b["gcode"]):
                fails += 1
                la, lb = a["gcode"].splitlines(), b["gcode"].splitlines()
                k = next((i for i in range(min(len(la), len(lb))) if la[i] != lb[i]), min(len(la), len(lb)))
                print(f"FAIL case {n} ({post}): G-code differs at line {k + 1} of {len(la)} / {len(lb)}")
                print("   python:", la[max(0, k - 2):k + 2])
                print("   lite:  ", lb[max(0, k - 2):k + 2])
                print("   job:", json.dumps(jb)[:600]); open(os.path.join(ROOT, "out", f"lite_fail_{n}.json"), "w").write(json.dumps({"job": jb, "post": post}))
            else:
                same_ok += 1
        else:
            if a["error"] != b["error"]:
                fails += 1
                print(f"FAIL case {n}: errors differ\n   python: {a['error']}\n   lite:   {b['error']}")
            else:
                same_err += 1
    print(f"lite engine: {same_ok} jobs gave identical G-code, {same_err} gave the same error, {fails} differ, "
          f"{inch_box} inch box jobs and {copies} jobs with copies skipped ({len(cases)} cases)")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
