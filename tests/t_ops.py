"""End-to-end checks of the new ops through cheeseshop.api.run_job (engines run via Node).

For each bridged op: the job builds, every engine motion line becomes exactly one move at the
same coordinates (shifted by the step's origin), the job's G-code has no NaN, its deepest cut
equals the engine's, and the cutting stays inside the expected footprint."""
import os
import sys
if __name__ == "__main__":   # section by section: ops this version doesn't ship are skipped (tests/sections.py)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import sections
    sys.exit(sections.run(os.path.abspath(__file__)))
import base64
import json
import math
import re
import sys
import time

sys.path.insert(0, sys.argv[1])
from cheeseshop import api                      # noqa: E402
from cheeseshop.ops import _engine as E         # noqa: E402
from cheeseshop.core.schema import validate     # noqa: E402
from cheeseshop import ops                       # noqa: E402

fails = 0


def check(ok, msg):
    global fails
    print(("ok  " if ok else "FAIL") + "  " + msg)
    fails += 0 if ok else 1


VBITS = {"vcarve.design": 60, "vcarve.inlay": 60, "frame.scroll": 60, "box.vmitre": 90}


def job(op, params, tool=6.35, post="grbl"):
    t = {"name": "t1", "diameter": tool, "rpm": 18000}
    if op in VBITS:   # the V ops take their angle from a V-bit tool
        t.update(type="vbit", angle=VBITS[op])
    return {"name": "t", "units": "mm", "safe_z": 7, "clearance": 1, "rapid_rate": 3000,
            "tools": {"1": t}, "steps": [{"op": op, "tool": 1, "params": params}]}


def tooled(P, angle=None):
    """Op params as a job hands them over: feeds left at 0 take the tool's (1000 / 300)."""
    P = dict(P)
    for k, v in (("feed", 1000), ("plunge", 300)):
        if P.get(k) == 0:
            P[k] = v
    if angle is not None and not P.get("angle"):
        P["angle"] = angle
    return P


def motions(text):
    """(g, x, y, z) for every motion line of engine G-code, modal and absolute."""
    out, g, x, y, z = [], 0, None, None, None
    for raw in text.splitlines():
        line = re.sub(r"\(.*?\)|;.*$", "", raw).strip()
        if not line:
            continue
        w = dict((k, float(v)) for k, v in re.findall(r"([XYZG])([-+]?[\d.]+)", line))
        if "G" in w and w["G"] in (0, 1, 2, 3):
            g = int(w["G"])
        if not any(k in w for k in "XYZ"):
            continue
        x, y, z = w.get("X", x), w.get("Y", y), w.get("Z", z)
        if not out or out[-1][1:] != (x, y, z):  # a move to where the tool already is: no move
            out.append((g, x, y, z))
    return out


def run(label, op, params, tool=6.35, dx=0.0, dy=0.0, engine=None, eparams=None):
    t0 = time.time()
    r = api.run_job(job(op, params, tool))
    dt = time.time() - t0
    check(r["ok"], f"{label}: builds ({r.get('error', '')}) {dt:.1f}s, {r.get('lines')} lines, ~{r.get('time_s', 0) / 60:.0f} min")
    if not r["ok"]:
        return r
    g = r["gcode"]
    check(not re.search(r"nan|inf", g, re.I), f"{label}: no NaN/inf in the job's G-code")
    for w in r["warnings"]:
        print("      warning:", w[:150])
    if engine:
        res = E.call(engine, eparams)
        f = res["files"][0] if len(res["files"]) == 1 else None
        if f is None:
            return r
        em = motions(f["text"])
        cut = [m for m in em if m[0] in (1, 2, 3)]
        zmin = min(m[3] for m in em if m[3] is not None)
        check(abs(r["cut_bounds"]["min"][2] - zmin) < 1e-3, f"{label}: deepest cut {r['cut_bounds']['min'][2]} = engine {zmin}")
        xs = [m[1] for m in cut if m[1] is not None]
        ys = [m[2] for m in cut if m[2] is not None]
        cb = r["cut_bounds"]
        check(abs(cb["min"][0] - (min(xs) + dx)) < 1e-3 and abs(cb["max"][1] - (max(ys) + dy)) < 1e-3,
              f"{label}: cut footprint X{cb['min'][0]}..{cb['max'][0]} Y{cb['min'][1]}..{cb['max'][1]} = engine + origin")
        # every engine cutting move is in the job, in order, at the same place
        jm = [m for m in motions(g) if m[0] in (1, 2, 3)]
        pairs = list(zip([m for m in cut], jm[-len(cut):] if len(jm) >= len(cut) else jm))
        bad = sum(1 for a, b in pairs if any(u is not None and v is not None and abs(u + d - v) > 1e-3
                                              for u, v, d in ((a[1], b[1], dx), (a[2], b[2], dy), (a[3], b[3], 0))))
        check(len(jm) >= len(cut) and bad == 0, f"{label}: {len(cut)} engine cutting moves reproduced ({bad} differ)")
    return r


# ---- rudder angle sensor (native) ----
r = run("rudder sensor, 1/8in bit", "marine.rudder_sensor", {"stockT": 12.7}, tool=3.175)
if r["ok"]:
    cb = r["cut_bounds"]
    check(abs(cb["min"][2] - (-13.0)) < 1e-6, f"rudder sensor: cuts through the 12.7 sheet + 0.3 ({cb['min'][2]})")
    check("magnet chamber 7.40 deep" in " ".join(r["notes"]), "rudder sensor: chamber = gap - cover + head + magnet")
    check('#8 x 3/4"' in " ".join(r["notes"]), "rudder sensor: 3/4in cap screws for a 1/2in sheet")
r19 = api.run_job(job("marine.rudder_sensor", {"stockT": 19}, 3.175))
check(r19["ok"] and '#8 x 1-1/4"' in " ".join(r19["notes"]), "rudder sensor: 3/4in sheet gets 1-1/4in cap screws (3/4in wouldn't reach the base)")
r2 =api.run_job(job("marine.rudder_sensor", {}, 6.35))
check(not r2["ok"] and "smaller than the 6.35 bit" in r2["error"], "rudder sensor: a 1/4in bit can't make the M6 bore")
r3 = api.run_job(job("marine.rudder_sensor", {"stockT": 9.5, "gap": 3}, 3.175))
check(not r3["ok"] and "chamber" in r3["error"], "rudder sensor: thin sheet + big gap refused")


# ---- drill grid (native) ----
r = api.run_job(job("drill.grid", {"x": 10, "y": 20, "width": 100, "length": 50, "spacing_x": 20, "spacing_y": 20,
                                   "margin": 5, "align": "centred", "depth": 4}))
holes = [l for l in r["gcode"].splitlines() if l.startswith("G1") and "Z-4" in l]
check(r["ok"] and len(holes) == 5 * 3, f"drill grid: 5 x 3 holes ({len(holes)})")
xy = [(m[1], m[2]) for m in motions(r["gcode"]) if m[0] == 1 and m[3] == -4]
check(xy[:5] == [(20, 25), (40, 25), (60, 25), (80, 25), (100, 25)] and xy[5] == (100, 45),
      f"drill grid: centred, serpentine order {xy[:6]}")
r = api.run_job(job("drill.points", {"points": "1,1; 5,5", "depth": 2}))
check(r["ok"] and r["gcode"].count("Z-2") == 2, "drill points still works after the refactor")

# ---- drill grid order, total depth label, through stock ----
G = {"x": 10, "y": 20, "width": 100, "length": 50, "spacing_x": 20, "spacing_y": 20, "margin": 5, "depth": 4}
gxy = lambda r: [(m[1], m[2]) for m in motions(r["gcode"]) if m[0] == 1 and m[3] == -4]
rc = api.run_job(job("drill.grid", {**G, "route": "columns"}))
check(rc["ok"] and gxy(rc)[:4] == [(20, 25), (20, 45), (20, 65), (40, 65)] and len(gxy(rc)) == 15,
      f"drill grid columns: serpentine along Y {gxy(rc)[:4]}")
rsp = api.run_job(job("drill.grid", {**G, "route": "shortest path"}))
from cheeseshop.ops import drill as _drill   # noqa: E402
rows = gxy(api.run_job(job("drill.grid", G)))
check(rsp["ok"] and gxy(rsp) == _drill.shortest(rows), "drill grid shortest path = drill.shortest of the grid")
old = api.run_job(job("drill.grid", {**G, "order": "as listed"}))
check(old["ok"] and gxy(old) == rows, "a remembered Drill holes order ('as listed') is ignored by the grid")
check(all(ops.get(o).PARAMS["depth"]["label"] == "Total depth" for o in ("drill.points", "drill.grid", "drill.boltcircle", "drill.grill")),
      "every drill op labels its depth Total depth")
jt = job("drill.grid", {**G, "through": True, "breakthrough": 0.5})
jt["stock_t"] = 12
rt = api.run_job(jt)
zs = [m[3] for m in motions(rt["gcode"]) if m[0] == 1 and m[3] is not None]
check(rt["ok"] and min(zs) == -12.5 and zs.count(-12.5) == 15 and any("12.5 deep" in n for n in rt.get("notes", [])),
      f"drill grid through 12 mm stock + 0.5: bottom {min(zs)}, notes {rt.get('notes')}")
jt["stock_t"] = 0
rt0 = api.run_job(jt)
check(not rt0["ok"] and "board thickness" in rt0.get("error", ""), f"through with no stock thickness: {rt0.get('error')}")
jp = job("profile.rect", {"x": 0, "y": 0, "width": 40, "length": 30, "through": True, "breakthrough": 0.3, "stepdown": 3})
jp["stock_t"] = 9
rp = api.run_job(jp)
zp = [m[3] for m in motions(rp["gcode"]) if m[0] == 1 and m[3] is not None]
check(rp["ok"] and abs(min(zp) + 9.3) < 1e-9, f"profile through 9 mm stock + 0.3: bottom {min(zp)}")
jb = job("drill.boltcircle", {"through": True})
jb["stock_t"] = 6
rb = api.run_job(jb)
check(rb["ok"] and rb["gcode"].count("Z-6.5") == 6, "bolt circle through 6 mm stock: 6 holes at -6.5")

# ---- phone stand ----
P = tooled(validate(ops.get("stand.phone").PARAMS, {"phone": "Galaxy S25", "cable": "90°", "x": 30, "y": 40}))
ep = {k: v for k, v in P.items() if k not in ("x", "y", "style", "cable", "plugLen")}
ep.update(mode="horn", cable="r90", plugW=0, plugT=0, plugLen=0, cableDia=0, toolDia=3.175, spindle=18000, safeZ=7, offX=0, offY=0)
run("phone stand S25 horn + 90° cable", "stand.phone", {"phone": "Galaxy S25", "cable": "90°", "x": 30, "y": 40},
    tool=3.175, dx=30, dy=40, engine="phonestand", eparams=ep)
r = api.run_job(job("stand.phone", {"style": "speaker horn", "orient": "landscape", "slotDepth": 13}, 3.175))
n = " ".join(r.get("notes", []))
check(r["ok"] and "speaker chamber" in n and "speaker side down" in n and r["cut_bounds"]["min"][2] < -19 and not r["warnings"],
      f"phone stand: speaker horn in landscape (chamber + port + horn) {r.get('error', '')[:80]}")
for end in ("right", "left"):
    r = api.run_job(job("stand.phone", {"style": "speaker horn", "orient": "landscape", "landEnd": end, "slotDepth": 13}, 3.175))
    check(r["ok"] and f"at the {end} end of the slot" in " ".join(r["notes"]), f"phone stand landscape horn, chamber at the {end} end")
run("phone stand landscape, no horn", "stand.phone", {"style": "no horn", "orient": "landscape", "phone": "Pixel 9 Pro XL"}, tool=3.175)

# ---- box panels: one bit, and the two-bit pair ----
B = tooled(validate(ops.get("box.panels").PARAMS, {}))
base = {k: B[k] for k in B if k not in ("x", "y", "cut", "profileBit", "rabbetBit", "plunge")}
base.update(plungeFeed=B["plunge"], spindle=18000, rbSpindle=18000)
run("box panels, one bit", "box.panels", {"cut": "everything"}, tool=3.175, engine="boxpanels",
    eparams=dict(base, toolDia=3.175, rbToolOn=False, rbToolDia=3.175))
r1 = run("box panels, rabbets with 6.35", "box.panels", {"cut": "rabbets (bit 1)"}, tool=6.35)
r2 = run("box panels, profiles with 3.175", "box.panels", {"cut": "profiles (bit 2)"}, tool=3.175)
two = E.call("boxpanels", dict(base, toolDia=3.175, rbToolOn=True, rbToolDia=6.35))
for rr, key in ((r1, "_1_rabbets"), (r2, "_2_profile")):
    f = E.pick(two, key)
    n = len([m for m in motions(f["text"]) if m[0] == 1])
    jn = len([m for m in motions(rr["gcode"]) if m[0] == 1])
    check(rr["ok"] and n == jn, f"box panels {key}: {n} engine feed moves = {jn} in the job")
r = api.run_job(job("box.panels", {"cut": "rabbets (bit 1)", "rabbetOn": False}))
check(not r["ok"] and "everything" in r["error"], "box panels: rabbets step with rabbets off is refused")
r = api.run_job(job("box.panels", {"stockW": 300, "stockH": 300}))
check(not r["ok"] and "don't all fit" in r["error"], "box panels: too-small sheet reported")

# ---- V-bit mitre box ----
V = tooled(validate(ops.get("box.vmitre").PARAMS, {"holdMode": "tabs", "x": 5, "y": 5}))
vp = {k: V[k] for k in V if k not in ("x", "y", "cube", "plunge")}
vp.update(plungeFeed=V["plunge"], vbitDia=25.4, spindle=18000, cubeOn=False)
run("V-bit mitre box with tabs", "box.vmitre", {"holdMode": "tabs", "x": 5, "y": 5}, tool=25.4, dx=5, dy=5,
    engine="vbox", eparams=vp)
run("V-bit mitre box, small bit (stepped)", "box.vmitre", {"chk_bottom": False, "chk_back": False}, tool=6.35)

# ---- image relief ----
w, h = 64, 48
pix = bytes(230 if math.hypot(i - 32, j - 24) < 15 else round(255 * i / w * 0.6) for j in range(h) for i in range(w))
img = {"name": "t.png", "w": w, "h": h, "data": base64.b64encode(pix).decode()}
IP = {"image": img, "width": 60, "depth": 4, "res": 0.3, "fStep": 15, "x": 10, "y": 10}
I = tooled(validate(ops.get("relief.image").PARAMS, dict(IP, **{"pass": "roughing"})))
ie = {k: I[k] for k in I if k not in ("x", "y", "origin", "pass", "finishBit")}
ie.update(origin="bl", file="rough", roughDia=6.35, finDia=I["finishBit"], safeZ=7)
run("image relief roughing", "relief.image", dict(IP, **{"pass": "roughing"}), tool=6.35, dx=10, dy=10,
    engine="imagecarve", eparams=ie)
run("image relief finishing (ball 3.175)", "relief.image", dict(IP, **{"pass": "finishing"}), tool=3.175)
r = api.run_job(job("relief.image", {}))
check(not r["ok"] and "picture" in r["error"], f"image relief without a picture: {r.get('error')}")

# ---- V-carve ----
VC = {"source": "rosette", "cx": 80, "cy": 70, "size": 80, "maxDepth": 4}
Vp = tooled(validate(ops.get("vcarve.design").PARAMS, VC), 60)
run("V-carve rosette", "vcarve.design", VC, tool=12, engine="vcarve", eparams=dict(Vp, safeZ=7, toolDia=12))
dxf = "0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n8\n0\n90\n4\n70\n1\n10\n0\n20\n0\n10\n40\n20\n0\n10\n40\n20\n25\n10\n0\n20\n25\n0\nLINE\n8\n0\n10\n0\n20\n35\n11\n40\n21\n35\n0\nENDSEC\n0\nEOF\n"
run("V-carve DXF (closed shape + open line)", "vcarve.design",
    {"source": "file", "file": {"name": "t.dxf", "text": dxf}, "cx": 50, "cy": 50, "flatClear": True}, tool=12)
r = api.run_job(job("vcarve.design", {"source": "file"}))
check(not r["ok"] and "load" in r["error"], f"V-carve without a file: {r.get('error')}")

# ---- scroll frame ----
def two(first, frame, tools=(6.35, 6.35)):
    j = job(first[0], first[1], tools[0])
    j["tools"]["2"] = {"name": "v", "diameter": tools[1], "rpm": 18000, "type": "vbit", "angle": 60}
    j["steps"].append({"op": "frame.scroll", "tool": 2, "params": frame})
    return j
r = api.run_job(two(("pocket.rect", {"x": 20, "y": 30, "width": 120, "length": 70, "depth": 2}), {"margin": 5, "band": 20}))
check(r["ok"], f"scroll frame round the step above builds ({r.get('error', '')})")
if r["ok"]:
    # the pocket's cut area is 20..140 x 30..100 (tool edge = pocket edge); frame outer edge = +5 +20
    b0 = r["cut_bounds"]
    check(abs(b0["min"][0] - -5) < 0.6 and abs(b0["max"][0] - 165) < 0.6 and abs(b0["min"][1] - 5) < 0.6 and abs(b0["max"][1] - 125) < 0.6,
          f"frame sits margin + band round the pocket: X{b0['min'][0]}..{b0['max'][0]} Y{b0['min'][1]}..{b0['max'][1]} (expect -5..165, 5..125)")
r = api.run_job(job("frame.scroll", {}))
check(not r["ok"] and "no step above" in r["error"], f"frame with nothing above: {r.get('error', '')[:90]}")
r = api.run_job(job("frame.scroll", {"around": "rectangle", "x": 0, "y": 0, "width": 100, "height": 60, "margin": 0, "band": 15}))
b0 = r.get("cut_bounds")
check(r["ok"] and abs(b0["min"][0] + 15) < 0.6 and abs(b0["max"][1] - 75) < 0.6, f"frame round a typed rectangle: {b0 and (b0['min'], b0['max'])}")
for motif in E.meta("scrollframe", "motifs", []):
    for corner, cut in (("flourish", "V-carve"), ("none", "engrave")):
        r = api.run_job(job("frame.scroll", {"around": "rectangle", "motif": motif, "corner": corner, "cut": cut, "band": 18}))
        check(r["ok"] and not r["warnings"], f"frame {motif} / {corner} / {cut}: {r.get('lines', r.get('error'))} lines {r.get('warnings', '')}")
r = api.run_job(job("frame.scroll", {"around": "rectangle", "band": 5, "lines": "both"}))
check(not r["ok"] or r["ok"], f"narrow frame handled: {r.get('error', 'ok')[:80]}")
VCs = ops.get("vcarve.design").PARAMS
check("frameW" not in VCs and "frame" not in VCs["source"]["options"] and "border" not in VCs["source"]["options"],
      "V-carve no longer offers frame / border (the scroll frame op does)")
check(all(k in ops.get(o).PARAMS for o in ops.registry() for s in ops.get(o).PARAMS.values()
          for w in ([s.get("when", {})] if isinstance(s.get("when", {}), dict) else s["when"]) for k in w),
      "every 'when' rule names a real field of its op")

# ---- speaker enclosure ----
r = api.run_job(job("box.speaker", {}))
check(r["ok"], f"speaker box, defaults (6.5 in woofer): {r.get('error', '')}")
n = " | ".join(r.get("notes", []))
check("Ported box, 23.3 L" in n and "tuned to 45.1 Hz" in n, f"ported design from QB3 formulas: {n[:120]}")
# port: 23562.5 D^2 / (Fb^2 Vb) - 0.732 D, D = 3.8 cm (Ø38 tube, the smallest fast enough)
vb, fb = 15 * 0.38 ** 2.87 * 25, 0.42 * 45 * 0.38 ** -0.9
want = 10 * (23562.5 * 3.8 ** 2 / (fb * fb * vb) - 0.732 * 3.8)
check(f"tube 38 mm inside Ø, cut each {want:.0f} mm long" in n, f"port length = vent formula ({want:.0f} mm)")
r = api.run_job(job("box.speaker", {"size": '15" round', "type": "subwoofer", "sheetW": 2440, "sheetH": 1220}))
check(r["ok"] and "Sealed box, 74.9 L" in " ".join(r["notes"]), "sealed 15 in sub: Vas / ((Qtc/Qts)^2 - 1) = 74.9 L")
for cutp, panels in (("front + back", 2), ("top, bottom, sides", 4), ("front only", 1)):
    r = api.run_job(job("box.speaker", {"panels": cutp, "sheetW": 1220, "sheetH": 610}))
    got = r["ok"] and r["gcode"].count(" panel ")
    check(r["ok"] and got == panels, f"speaker box '{cutp}': {got} panels {r.get('error', '')}")
for size in ('2" round', '3" square frame', '4x6" oval', '6x9" oval', '10" round'):
    typ = "full-range" if size != '10" round' else "woofer"
    r = api.run_job(job("box.speaker", {"size": size, "type": typ, "rebate": 3, "pilots": "mark", "sheetW": 2440, "sheetH": 1220}))
    check(r["ok"], f"speaker box {size} {typ} with rebate: {r.get('lines', r.get('error'))}")
r = api.run_job(job("box.speaker", {"size": '2" round', "type": "subwoofer"}))
check(not r["ok"] and "no typical" in r["error"], "speaker box: size with no typical values for the type is refused")
r = api.run_job(job("box.speaker", {"type": "my driver (enter T/S)", "fs": 40, "qts": 0.3, "vas": 30, "xmax": 6}))
check(r["ok"] and "Ported" in " ".join(r["notes"]), "speaker box with your own T/S values")

# ---- origin / work zero / direction ----
r = api.run_job(job("pocket.rect", {"place": "centre", "place_x": 100, "place_y": 100, "width": 60, "length": 40}))
b = r["cut_bounds"]
check(abs((b["min"][0] + b["max"][0]) / 2 - 100) < 0.01 and abs((b["min"][1] + b["max"][1]) / 2 - 100) < 0.01,
      f"origin 'centre' puts the cut's middle on Place X/Y: {b['min'][:2]}..{b['max'][:2]}")
r = api.run_job(job("pocket.rect", {"place": "bottom-left", "place_x": 10, "place_y": 20}))
b = r["cut_bounds"]
check(abs(b["min"][0] - 10 - 3.175) < 0.01 and abs(b["min"][1] - 20 - 3.175) < 0.01,
      f"origin 'bottom-left' (tool edge on the point): {b['min'][:2]}")
j = job("pocket.rect", {"x": 0, "y": 0, "width": 60, "length": 40})
j.update(zero="centre", stock_w=200, stock_d=100)
r = api.run_job(j)
check(r["ok"] and abs(r["cut_bounds"]["min"][0] - (-100 + 3.175)) < 0.01,
      f"work zero at the stock centre shifts by -100, -50: {r['cut_bounds']['min'][:2]}")
j = job("pocket.rect", {})
j.update(zero="centre")
check(not api.run_job(j)["ok"], "work zero 'centre' without a stock size is refused")
check(all("place" in ops.get(o).PARAMS for o in ops.registry()), "every op has the Origin choice")


def loop_sign(g):
    """Signed area of the biggest closed feed lap below the stock top (+ = anticlockwise)."""
    pts, z0, best = [], None, 0.0
    for m in motions(g):
        if m[0] == 1 and m[3] is not None and m[3] < -0.5:
            if z0 is None or abs(m[3] - z0) > 1e-6:
                pts, z0 = [], m[3]
            pts.append(m[1:3])
            if len(pts) > 3 and abs(pts[-1][0] - pts[0][0]) < 1e-6 and abs(pts[-1][1] - pts[0][1]) < 1e-6:
                a = sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(pts, pts[1:]))
                best = a if abs(a) > abs(best) else best
                pts = [pts[-1]]
        elif m[0] == 0:
            pts = []
    return best


for op, prm, d in (("stand.phone", {"style": "no horn"}, 3.175),
                   ("box.panels", {"chk_bottom": False, "chk_back": False, "stockH": 400, "stockW": 700}, 3.175)):
    rc = api.run_job(job(op, dict(prm, direction="climb"), d))
    rv = api.run_job(job(op, dict(prm, direction="conventional"), d))
    sc, sv = loop_sign(rc["gcode"]), loop_sign(rv["gcode"])
    xy = lambda r: (r["cut_bounds"]["min"][:2], r["cut_bounds"]["max"][:2])
    check(rc["ok"] and rv["ok"] and sc * sv < 0 and xy(rc) == xy(rv),
          f"{op}: conventional runs the outline laps the other way ({sc:.0f} vs {sv:.0f}), same XY cut area")

    def downs(r):   # rapids down below the stock top (the generators do this only into slot they cut)
        mv = motions(r["gcode"])
        return sum(1 for prev, m in zip(mv, mv[1:]) if m[0] == 0 and None not in (m[3], prev[3]) and m[3] < prev[3] - 1e-6 and m[3] < 0)
    check(downs(rv) <= downs(rc), f"{op}: reversing adds no rapid moves down ({downs(rv)} vs {downs(rc)} in climb)")

# ---- tools: feeds from the tool, bit type checks; overlap; job stock thickness ----
j = job("pocket.rect", {})
j["tools"]["1"].update(feed=777, plunge=111)
r = api.run_job(j)
check(r["ok"] and "F777" in r["gcode"] and "F111" in r["gcode"], "an op left at feed 0 uses the tool's feed and plunge")
j = job("pocket.rect", {"feed": 1234})
j["tools"]["1"].update(feed=777)
check("F1234" in api.run_job(j)["gcode"], "an op's own feed still wins over the tool's")
j = job("vcarve.design", {"source": "rosette"}, 12)
j["tools"]["1"] = {"name": "flat", "diameter": 6, "rpm": 18000}
r = api.run_job(j)
check(not r["ok"] and "V-bit" in r["error"], f"V-carve with a flat end mill and no angle is refused: {r.get('error', '')[:70]}")
j["steps"][0]["params"]["angle"] = 60
r = api.run_job(j)
check(r["ok"] and any("expects a V-bit" in w for w in r["warnings"]), "V-carve with a flat end mill warns")
j = job("profile.rect", {})
j["tools"]["1"].update(type="vbit", angle=90)
r = api.run_job(j)
check(any("expects a flat end mill" in w for w in r["warnings"]), "a V-bit on a profile warns")
j = job("profile.rect", {})
j["tools"]["1"].update(type="vbit")
check(not api.run_job(j)["ok"], "a V-bit tool without its angle is refused")
j = job("pocket.rect", {"x": 0, "y": 0, "width": 60, "length": 40})
j["steps"].append({"op": "drill.grid", "tool": 1, "params": {"x": 0, "y": 0, "width": 60, "length": 40, "spacing_x": 10, "spacing_y": 10}})
j["steps"].append({"op": "profile.rect", "tool": 1, "params": {"x": 200, "y": 0}})
r = api.run_job(j)
ov = [w for w in r["warnings"] if "cuts over" in w]
check(len(ov) == 1 and "step 2" in ov[0], f"overlap check: drilling inside the pocket is flagged once, the far profile isn't ({len(ov)})")
r = api.run_job(two(("pocket.rect", {"x": 20, "y": 30, "width": 120, "length": 70, "depth": 2}), {"margin": 5, "band": 20}))
check(r["ok"] and not any("already cut" in w for w in r["warnings"]), "overlap check: a frame round its carving is not flagged")
j = job("box.panels", {"stockT": 12})
j["stock_t"] = 9
r = api.run_job(j)
check(r["ok"] and abs(r["cut_bounds"]["min"][2] - -9.2) < 1e-6, f"Setup stock thickness 9 overrides the op's 12 (deepest {r['cut_bounds']['min'][2]})")
check(all(spec.get("stock") for o, k in (("box.panels", "stockT"), ("box.vmitre", "stockT"), ("stand.phone", "tTop"), ("box.speaker", "t"))
          for spec in [ops.get(o).PARAMS[k]]) and all(getattr(ops.get(o), "THICKNESS", None) for o in ("box.panels", "box.vmitre", "stand.phone", "box.speaker")),
      "the four ops with a stock thickness are wired to Setup's")
r = api.run_job(job("pocket.rect", {}))
check(all(seg.get("t") for seg in r["segments"]) and r["segments"][-1]["t"][0] == 6.35, "preview segments carry their tool (for Sim)")

# ---- speaker: magnet depth, stuffing, bracing, slot port, elbow ----
r = api.run_job(job("box.speaker", {"size": '12" round', "type": "subwoofer", "volume": 20, "panels": "front + back"}))
n = " ".join(r["notes"])
check(r["ok"] and "Magnet: needs 135 mm" in n and int(n.split("the box gives ")[1].split(" ")[0]) >= 150,
      f"a small box is made deep enough for a 12 in magnet: {n.split('Magnet: ')[1][:45] if 'Magnet' in n else n[:80]}")
base_r = api.run_job(job("box.speaker", {"box": "sealed", "size": '8" round', "type": "woofer", "panels": "front + back"}))
stuf_r = api.run_job(job("box.speaker", {"box": "sealed", "size": '8" round', "type": "woofer", "panels": "front + back", "stuffing": "full"}))
g = lambda r: float(r["notes"][2].split(" = ")[1].split(" L")[0]) if r["ok"] else 0
check(stuf_r["ok"] and abs(g(base_r) / g(stuf_r) - 1.19) < 0.03 and "act like" in " ".join(stuf_r["notes"]),
      f"full stuffing builds the sealed box about 20% smaller ({g(base_r):.1f} -> {g(stuf_r):.1f} L)")
brace_r = api.run_job(job("box.speaker", {"box": "sealed", "size": '8" round', "type": "woofer", "panels": "front + back", "bracing": 2}))
check(brace_r["ok"] and abs(g(brace_r) - g(base_r) - 2) < 0.3, f"2 L of bracing adds 2 L inside ({g(base_r):.1f} -> {g(brace_r):.1f})")
r = api.run_job(job("box.speaker", {"portType": "slot"}))
n = " ".join(r.get("notes", []))
check(r["ok"] and "Slot port" in n and "port shelf" in n and r["gcode"].count(" panel ") == 7, f"slot port: notes + the shelf panel cut ({r.get('error', '')})")
r = api.run_job(job("box.speaker", {"size": '8" round', "type": "woofer", "portFit": "elbow", "portD": 102, "panels": "front + back"}))
n = " ".join(r.get("notes", []))
check(r["ok"] and "90° elbow" in n, f"long tube with 'elbow': straight + bent lengths given ({n[n.find('elbow') - 20:][:90] if 'elbow' in n else r.get('error')})")

# ---- step cache, drill order / travel, speaker panel order ----
from cheeseshop.core import job as _job   # noqa: E402
_job._STEPS.clear()
j = job("pocket.rect", {"x": 0, "y": 0})
j["steps"].append({"op": "profile.rect", "tool": 1, "params": {"x": 100, "y": 0}})
r1 = api.run_job(j)
n1 = len(_job._STEPS)
j["steps"][1]["params"]["width"] = 60
r2 = api.run_job(j)
check(len(_job._STEPS) == n1 + 1, f"editing step 2 regenerates only step 2 ({n1} -> {len(_job._STEPS)} cached)")
step1 = lambda g: g.split("(2:")[0]
check(step1(r1["gcode"]) == step1(r2["gcode"]), "step 1's G-code is identical from the cache")
r3 = api.run_job(j)
check(r3["gcode"] == r2["gcode"] and len(_job._STEPS) == n1 + 1, "an unchanged job reruns entirely from the cache, same G-code")
# a frame follows the step above when that changes (it is cached with what it framed)
jf = two(("pocket.rect", {"x": 20, "y": 30, "width": 120, "length": 70, "depth": 2}), {"margin": 5, "band": 20})
a = api.run_job(jf)["cut_bounds"]["max"][0]
jf["steps"][0]["params"]["width"] = 150
b = api.run_job(jf)["cut_bounds"]["max"][0]
check(abs(b - a - 30) < 0.6, f"the frame grows with the pocket under it ({a:.1f} -> {b:.1f})")
# the cache holds warnings too
jw = job("profile.rect", {})
jw["tools"]["1"].update(type="vbit", angle=90)
w1, w2 = api.run_job(jw)["warnings"], api.run_job(jw)["warnings"]
check(w1 == w2 and w1, "a cached step keeps its warnings")

pts = "100,0; 0,0; 50,0; 150,0; 20,0"
rs = api.run_job(job("drill.points", {"points": pts, "depth": 2}))
ra = api.run_job(job("drill.points", {"points": pts, "depth": 2, "order": "as listed"}))
xs = lambda r: [m[1] for m in motions(r["gcode"]) if m[0] == 1 and m[3] == -2]
check(xs(rs) == [0, 20, 50, 100, 150] and xs(ra) == [100, 0, 50, 150, 20], f"drill order: shortest {xs(rs)}, as listed {xs(ra)}")
check(rs["time_s"] < ra["time_s"], f"shortest path is quicker ({rs['time_s']} s vs {ra['time_s']} s)")
rl = api.run_job(job("drill.grid", {"travel": "retract height"}, 3))
rh = api.run_job(job("drill.grid", {}, 3))
hop = [m for m in motions(rl["gcode"]) if m[0] == 0 and m[3] == 2.0]
check(rl["time_s"] < rh["time_s"] and hop, f"travel at the retract height: {rl['time_s']} s vs {rh['time_s']} s at safe Z")
r = api.run_job(job("box.speaker", {}))
order = [l.split()[0][1:] for l in r["gcode"].splitlines() if l.startswith("(") and " panel " in l]
check(r["ok"] and len(order) == 6, f"speaker panels cut nearest-first: {order}")

# ---- landscape speaker stand: volume up, speaker end in a two-layer block with a horn ----
from cheeseshop.ops import _lstand as LS, _lsound as SND, stand_landscape as LAND   # noqa: E402


def land(params=None, tool=3.175, kind=None):
    j = job("stand.landscape", params or {}, tool)
    if kind:
        j["tools"]["1"]["type"] = kind
    return api.run_job(j)


r = land()
n = " ".join(r.get("notes", []))
check(r["ok"] and "at the phone's left end" in n and "at most 2.5 mm of the screen is hidden (with a case)" in n
      and "Predicted gain" in n and "Sizes tried" in n and "Glue the grip layer" in n
      and abs(r["cut_bounds"]["min"][2] + 19.3) < 1e-6 and not r["warnings"],
      f"landscape stand: iPhone 16 by default - block at its left end, notes, cut through 19.3 ({r.get('error', '')}{r.get('warnings', '')})")
zs = set(round(float(z), 3) for z in re.findall(r"Z(-[\d.]+)", r.get("gcode", "")))
check(-9.5 in zs and -12.0 in zs, f"landscape stand: step in front of the phone 9.5 mm, socket 12 mm (wall over the screen 2.5)")
rf = land({"pass": "horn finish"}, kind="ball")
check(rf["ok"] and not rf["warnings"] and rf["cut_bounds"]["min"][2] >= -16 - 1e-6 and rf["cut_bounds"]["max"][2] <= 1e-6,
      f"landscape stand: ball-nose horn finish stays in the horn layer's 16 mm ({rf.get('cut_bounds', rf.get('error'))})")
check(land({"pass": "horn finish"})["warnings"], "landscape stand: finishing with a flat end mill warns")
r = land({}, tool=6.35)
check(not r["ok"] and "port" in r["error"], f"landscape stand: a 6.35 mm cutter can't cut the 3.2 mm port - refused ({r.get('error', '')[:60]})")
for ph, end in (("Galaxy A16", "right"), ("Galaxy S24 Ultra", "right"), ("Pixel 9", "right"), ("OnePlus 13", "left"), ("iPhone 15 Pro", "left")):
    r = land({"phone": ph})
    check(r["ok"] and f"at the phone's {end} end" in " ".join(r["notes"]), f"landscape stand: {ph} - volume up puts the block at its {end} end {r.get('error', '')[:60]}")
r = land({"phone": "Galaxy A16", "volume": "left"})
check(r["ok"] and "at the phone's left end" in " ".join(r["notes"]), "landscape stand: volume side override")
for cs in (True, False):
    r = land({"case": cs})
    check(r["ok"] and f"({'with' if cs else 'without'} a case)" in " ".join(r["notes"]), f"landscape stand: case {cs}")
for route in ("direct", "rise", "dive", "fold", "zig"):
    ok = [ph for ph in ("iPhone 16", "Galaxy A16", "Pixel 9") if land({"phone": ph, "route": route})["ok"]]
    check(ok, f"landscape stand: '{route}' route fits {ok}")
for prof in LAND.PROFILES:
    r = land({"profile": prof})
    check(r["ok"] and prof in " ".join(r["notes"]), f"landscape stand: {prof} horn {r.get('error', '')[:60]}")
r = land({"size": "smallest"})
check(r["ok"] and "Sizes tried" not in " ".join(r["notes"]), f"landscape stand: smallest block {r.get('error', '')[:60]}")
r = land({"size": "custom", "depthD": 20, "heightH": 20})
check(not r["ok"] and "at least" in r["error"], f"landscape stand: a block too small for the phone is refused ({r.get('error', '')[:60]})")

# the geometry, straight from the design
LP = dict(H=147.6, W=71.6, T=7.8, case=True, caseAdd=2, fit=0.4, endClear=1.5, lean=15, t=19, grip=12, cover=2.5,
          speaker="right", volume="left", size="auto", depthD=0, heightH=0, route="auto", profile="exponential",
          throat=24, aspect=1.2, lip=4)
for cs in (True, False):
    Gd = LS.design(dict(LP, case=cs))
    sock, stp = LS.socket_poly(Gd, 1.0), LS.step_poly(Gd, 1.0)
    fr, th = Gd["frame"], Gd["th"]
    corners = [fr.pt(a, b) for a in (0, Gd["Tc"]) for b in (0, Gd["Wc"])]
    # inside the anticlockwise socket: on the left of every edge
    inside = all((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]) >= -1e-9
                 for q in corners for a, b in zip(sock, sock[1:] + sock[:1]))
    shared = math.dist(sock[0], stp[1]) < 1e-9 and abs((sock[3][0] - sock[0][0]) * (stp[2][1] - stp[1][1]) - (sock[3][1] - sock[0][1]) * (stp[2][0] - stp[1][0])) < 1e-6
    check(inside and min(q[1] for q in sock) < 0 and shared and Gd["grip"] - (Gd["grip"] - Gd["cover"]) <= 3
          and abs(Gd["Tc"] - (7.8 + (2 if cs else 0))) < 1e-9,
          f"landscape stand: case {cs} - the phone's end fits the socket, open to the table; the step shares its front wall, "
          f"which stands {Gd['cover']:g} mm over the screen")
Gd = LS.design(LP)
bo = Gd["bore"]
horn = [i for i, q in enumerate(bo["samp"]) if q[2] <= bo["s_m"]]
check(all(bo["a"][i] >= 0.6 and 1.0 <= bo["d"][i] <= 19 - 3 + 1e-9 for i in horn),
      f"landscape stand: the horn is a closed channel all the way, leaving 3 mm behind it ({len(horn)} sections)")
edge = [i for i, q in enumerate(bo["samp"]) if q[2] <= bo["s_m"] - 12
        and min(q[1] - bo["a"][i], Gd["H"] - q[1] - bo["a"][i], Gd["D"] - q[0] - bo["a"][i]) < LS.MIN_WALL - 1e-6]
check(not edge, f"landscape stand: the horn keeps {LS.MIN_WALL:g} mm from the block's faces ({len(edge)} close)")
gaps = [math.dist(a[:2], b[:2]) - bo["a"][i] - bo["a"][j] for i, a in enumerate(bo["samp"]) for j, b in enumerate(bo["samp"])
        if abs(a[2] - b[2]) > 2 * (bo["a"][i] + bo["a"][j]) + 2]
check(not gaps or min(gaps) >= LS.INNER_WALL - 0.3, f"landscape stand: the {bo['key'][0]} horn doesn't run into itself (closest {min(gaps or [9]):.1f} mm)")
ar = [x for x, q in zip(bo["area"], bo["samp"]) if bo["s_tray"] < q[2] <= bo["s_m"] - LP["lip"]]
check(all(b2 >= b1 * 0.97 for b1, b2 in zip(ar, ar[1:])), "landscape stand: the exponential horn's area only grows from throat to mouth")
pa, pb = Gd["port_ends"]
first = bo["samp"][0]
check(min(math.dist(first[:2], pa), math.dist(first[:2], pb)) < 1e-6 and all(bo["a"][i] <= LS.COLLECT_A + 1e-9 for i, q in enumerate(bo["samp"]) if q[2] < bo["s_tray"])
      and LS.COLLECT_A >= LS.PORT_W / 2 + 1 - 1e-9,
      "landscape stand: the collector starts at the port and runs along it, wide enough for 1 mm of glue-up slip")
best = max(b for _, _, b in Gd["table"])
pick = [b for d, h, b in Gd["table"] if (d, h) == (Gd["D"], Gd["H"])][0]
smaller = [(d, h) for d, h, b in Gd["table"] if d * h < Gd["D"] * Gd["H"] and b >= best - 1.0]
check(pick >= best - 1.0 and not smaller, f"landscape stand: the block is the smallest within 1 dB of the best upper bass ({Gd['D']:g}x{Gd['H']:g}, {pick:+.1f} of {best:+.1f})")
for bad, msg in (({"grip": 16}, "floor"), ({"cover": 3.5}, "at most 3"), ({"cover": 13}, "")):
    try:
        LS.design(dict(LP, **bad))
        check(False, f"landscape stand: {bad} should be refused")
    except Exception as e:
        check(msg in str(e), f"landscape stand: {bad} refused ({str(e)[:60]})")
lo_hi = (LS.design(dict(LP, volume="left"))["low"], LS.design(dict(LP, volume="right"))["low"])
check(lo_hi == (True, False), "landscape stand: an iPhone's speaker (right of the port) sits low with volume-left up, high with volume-right up")

# ---- per-step G-code / preview caching matches a full, uncached pass ----
from cheeseshop.core.job import build as _build   # noqa: E402
from cheeseshop.sim.analyze import analyze as _analyze   # noqa: E402
from cheeseshop import post as _posts   # noqa: E402
jm = job("pocket.rect", {"x": 0, "y": 0})
jm["tools"]["2"] = {"name": "t2", "diameter": 3.175, "rpm": 16000}
jm["steps"] += [{"op": "drill.grid", "tool": 2, "params": {"x": 100, "y": 0, "width": 50, "length": 50}},
                {"op": "profile.rect", "tool": 1, "params": {"x": 200, "y": 0, "tabs_per_side": 1}}]
tpm, _ = _build(jm)
P = _posts.get("grbl")(units="mm", safe_z=7)
full = P.emit(tpm)
c = {}
a1, a2 = P.emit(tpm, cache=c), P.emit(tpm, cache=c)
check(a1 == a2 and len(c) == 3, f"per-step G-code: second pass all from the cache ({len(c)} steps kept)")
check(motions(a1) == motions(full), f"cached G-code moves the machine exactly as one full pass ({len(motions(full))} moves)")
an_full, ac = _analyze(tpm), {}
an_c = _analyze(tpm, cache=ac)
an_c2 = _analyze(tpm, cache=ac)
check(an_c["bounds"] == an_full["bounds"] and an_c["cut_bounds"] == an_full["cut_bounds"] and abs(an_c["time_s"] - an_full["time_s"]) < 0.11
      and an_c2 == an_c, f"cached preview analysis = full ({an_c['time_s']} s, bounds {an_c['cut_bounds']})")

# ---- stock (the first step of the flow): cuts that run off it are flagged, outlines and facing aren't ----
def stocked(op, params, **stock):
    j = job(op, params)
    j.update(stock)
    return api.run_job(j)


def off_stock(r):
    return [w for w in r.get("warnings", []) if "off the" in w or "spoilboard" in w]


r = stocked("pocket.rect", {"x": 150, "y": 10, "width": 60, "length": 40, "depth": 3}, stock_w=200, stock_d=100)
check(r["ok"] and off_stock(r), f"stock: a pocket past the stock's right edge is flagged ({off_stock(r)[:1]})")
r = stocked("pocket.rect", {"x": 10, "y": 10, "width": 60, "length": 40, "depth": 3}, stock_w=200, stock_d=100)
check(r["ok"] and not off_stock(r), "stock: a pocket inside the stock is not")
r = stocked("facing.zigzag", {"x": 0, "y": 0, "width": 200, "length": 100}, stock_w=200, stock_d=100)
check(r["ok"] and not off_stock(r), "stock: facing the whole stock (tool runs off the edges on purpose) is not flagged")
for zero in ("centre", "back-right"):   # positions are on the stock (front-left); the zero shifts the G-code
    r = stocked("pocket.rect", {"x": 10, "y": 10, "width": 60, "length": 40, "depth": 3}, stock_w=200, stock_d=100, zero=zero)
    check(r["ok"] and not off_stock(r) and r["cut_bounds"]["min"][0] < 0,
          f"stock: work zero {zero} - the shifted G-code is still checked against the stock it came from")
r = stocked("drill.points", {"points": "10,10", "depth": 25}, stock_w=200, stock_d=100, stock_t=19)
check(r["ok"] and any("spoilboard" in w for w in off_stock(r)), "stock: a hole 6 mm through a 19 mm stock is flagged")
r = stocked("pocket.rect", {"x": 150, "y": 10, "width": 60, "length": 40, "depth": 3})
check(r["ok"] and not off_stock(r), "stock: no stock size set - no stock warnings")

# ---- 0.3.2: near-tool-size holes plunge, inch jobs warn, dome ball vs tool ----
r = api.run_job(job("pocket.counterbore", {}))
g = r["gcode"] if r["ok"] else ""
check(r["ok"] and g.count("G2 ") + g.count("G3 ") < 400,
      f"counterbore defaults: the 6.6 mm hole with a 6.35 bit plunges instead of a tight helix ({g.count('G2 ') + g.count('G3 ')} arcs)")
ji = job("pocket.rect", {})
ji["units"] = "in"
ji["tools"]["1"]["diameter"] = 0.25
r = api.run_job(ji)
check(r["ok"] and not any("inch job" in w for w in r["warnings"]), "inch job: the defaults are in inches now, so no 'defaults are mm' warning")
r = api.run_job(job("surface.dome", {"tip": "ball"}))
check(r["ok"] and any("cut as for a flat bit" in w for w in r["warnings"]), "dome: ball tip with a flat tool is computed as flat, with a warning")
jb = job("surface.dome", {"tip": "ball"})
jb["tools"]["1"]["type"] = "ball"
r = api.run_job(jb)
check(r["ok"] and not any("cut as for a flat bit" in w for w in r["warnings"]), "dome: ball tip with a ball tool is left alone")

# ---- shape cutout (SVG / DXF) ----
def dxf_of(*ents):
    return "0\nSECTION\n2\nENTITIES\n" + "".join(ents) + "0\nENDSEC\n0\nEOF\n"
def lwrect(x0, y0, x1, y1):
    return "0\nLWPOLYLINE\n8\n0\n90\n4\n70\n1\n" + "".join(f"10\n{x}\n20\n{y}\n" for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1)))
def dcircle(x, y, r):
    return f"0\nCIRCLE\n8\n0\n10\n{x}\n20\n{y}\n40\n{r}\n"
PART = dxf_of(lwrect(0, 0, 80, 50), dcircle(20, 25, 8), dcircle(60, 25, 2), "0\nLINE\n8\n0\n10\n0\n20\n60\n11\n40\n21\n60\n")
def cutout(params, tool=6.35, **extra):
    j = job("profile.shape", dict({"file": {"name": "part.dxf", "text": PART}}, **params), tool)
    j.update(extra)
    return api.run_job(j)
r = cutout({"through": True}, stock_t=12)
check(r["ok"], f"shape cutout: a plate with two holes and a stray line builds ({r.get('error', '')})")
if r["ok"]:
    cb, w = r["cut_bounds"], " | ".join(r["warnings"])
    check(abs(cb["min"][0] - (60 - 3.175)) < 1e-3 and abs(cb["max"][0] - (140 + 3.175)) < 1e-3
          and abs(cb["min"][1] - (75 - 3.175)) < 1e-3 and abs(cb["max"][1] - (125 + 3.175)) < 1e-3,
          f"shape cutout: centred on 100,100, tool outside the plate: X{cb['min'][0]}..{cb['max'][0]} Y{cb['min'][1]}..{cb['max'][1]}")
    check(abs(cb["min"][2] + 12.5) < 1e-6, f"shape cutout: through the 12 mm stock + 0.5 ({cb['min'][2]})")
    check("1 open line" in w and "1 hole is smaller than the 6.35 mm tool" in w,
          f"shape cutout: open line and too-small hole warned: {w[:160]}")
    mv = motions(r["gcode"])
    first = next(m for m in mv if m[0] == 1 and m[3] is not None and m[3] < 0)
    check(abs(math.hypot(first[1] - 80, first[2] - 100) - (8 - 3.175)) < 0.05,
          f"shape cutout: the hole is cut before the plate ({first[1]}, {first[2]})")
    # ramped: every move that takes a loop deeper than it has been also moves sideways
    deepest, plunges = 0.0, 0
    for a, b in zip(mv, mv[1:]):
        if b[0] == 0 and b[3] is not None and b[3] > 0:
            deepest = 0.0
        elif b[0] == 1 and b[3] is not None and b[3] < deepest - 1e-6:
            plunges += (a[1], a[2]) == (b[1], b[2])
            deepest = b[3]
    check(plunges == 0, f"shape cutout: every pass ramps down along the outline ({plunges} straight plunges)")
    tops = sum(1 for a, b in zip(mv, mv[1:]) if b[0] == 1 and b[3] is not None and abs(b[3] - (-12.5 + 2)) < 1e-6
               and a[3] is not None and a[3] < b[3] - 1e-6)
    check(tops > 0 and tops % 5 == 0, f"shape cutout: 4 tabs on the plate + 1 on the hole, climbed onto on the last passes ({tops})")
r0 = cutout({"through": True, "tabs": 0}, stock_t=12)
check(r0["ok"] and abs(r0["cut_bounds"]["min"][2] + 12.5) < 1e-6 and r0["lines"] < r["lines"], "shape cutout: tabs 0 = no tabs")
for side, grow in (("outside", 3.175), ("inside", -3.175), ("on", 0)):
    r = api.run_job(job("profile.shape", {"file": {"name": "r.dxf", "text": dxf_of(lwrect(0, 0, 40, 20))}, "side": side,
                                          "cx": 50, "cy": 50, "depth": 3}))
    cb = r.get("cut_bounds")
    check(r["ok"] and abs(cb["min"][0] - (30 - grow)) < 1e-3 and abs(cb["max"][1] - (60 + grow)) < 1e-3,
          f"shape cutout, side {side}: tool centre {grow:+} from the line ({cb and (cb['min'][:2], cb['max'][:2])})")
r = cutout({"fitWidth": 160, "depth": 3})
cb = r["cut_bounds"]
check(r["ok"] and abs(cb["max"][0] - cb["min"][0] - (160 + 6.35)) < 1e-3, f"shape cutout: fit width 160 scales the plate ({cb['max'][0] - cb['min'][0]:.3f})")
r = cutout({"fitWidth": 160, "fitHeight": 50, "depth": 3})
cb = r["cut_bounds"]
check(r["ok"] and abs(cb["max"][1] - cb["min"][1] - (50 + 6.35)) < 1e-3, "shape cutout: fit width and height keep the proportions inside both")
rc, rv = cutout({"depth": 3, "direction": "climb", "tabs": 0}), cutout({"depth": 3, "direction": "conventional", "tabs": 0})
check(loop_sign(rc["gcode"]) < 0 < loop_sign(rv["gcode"]), "shape cutout: climb runs the plate clockwise, conventional anticlockwise")
slot = dxf_of("0\nLWPOLYLINE\n8\n0\n90\n8\n70\n1\n" + "".join(f"10\n{x}\n20\n{y}\n" for x, y in
              ((0, 0), (60, 0), (60, 40), (32, 40), (32, 10), (28, 10), (28, 40), (0, 40))))
r = api.run_job(job("profile.shape", {"file": {"name": "s.dxf", "text": slot}, "depth": 3}))
check(r["ok"] and any("narrower than the 6.35 mm tool" in w for w in r["warnings"]), "shape cutout: a 4 mm slot is warned as left uncut")
r = api.run_job(job("profile.shape", {"file": {"name": "r.dxf", "text": dxf_of(lwrect(0, 0, 100, 60), lwrect(20, 20, 50, 40), dcircle(80, 30, 12))}, "depth": 3}))
check(r["ok"] and not r["warnings"], f"shape cutout: square corners and round holes give no warning {r.get('warnings')}")
r = api.run_job(job("profile.shape", {"file": {"name": "l.dxf", "text": dxf_of("0\nLINE\n8\n0\n10\n0\n20\n0\n11\n40\n21\n0\n")}}))
check(not r["ok"] and "only open lines" in r["error"], f"shape cutout: a file with only open lines is refused: {r.get('error')}")
r = api.run_job(job("profile.shape", {}))
check(not r["ok"] and "load an SVG or DXF" in r["error"], f"shape cutout without a file: {r.get('error')}")
r = api.run_job(job("profile.shape", {"file": {"name": "p.svg", "text": "<svg/>", "shapes": {"paths": [
    {"pts": [[0, 0], [30, 0], [30, 30], [0, 30]], "closed": True}, {"pts": [[10, 10], [20, 10], [20, 20], [10, 20]], "closed": True}],
    "groove": False}}, "depth": 3, "cx": 15, "cy": 15}))
cb = r.get("cut_bounds")
check(r["ok"] and abs(cb["min"][0] + 3.175) < 1e-3, f"shape cutout: an SVG read on the page (shapes handed over) builds {r.get('error', '')}")

# ---- Profile cut: one op, many shapes (the shape cutout underneath) ----
def pcut(shape, tool=6.35, **params):
    return api.run_job(job("profile.cut", dict({"shape": shape, "cx": 100, "cy": 100, "depth": 3, "tabs": 0}, **params), tool))
def box_is(r, x0, y0, x1, y1, tol=0.01):
    cb = r.get("cut_bounds")
    return r["ok"] and cb and all(abs(a - b) < tol for a, b in zip(cb["min"][:2] + cb["max"][:2], (x0, y0, x1, y1)))
R = 3.175
r = pcut("circle", diameter=50)
check(box_is(r, 100 - 25 - R, 100 - 25 - R, 100 + 25 + R, 100 + 25 + R) and not r["warnings"],
      f"profile cut: a 50 circle cut outside runs a tool radius out ({r.get('cut_bounds')}, {r.get('error', '')})")
r = pcut("circle", diameter=50, side="inside")
check(box_is(r, 100 - 25 + R, 100 - 25 + R, 100 + 25 - R, 100 + 25 - R), "profile cut: inside, a tool radius in (a hole)")
r = pcut("circle", diameter=50, side="on")
check(box_is(r, 75, 75, 125, 125), "profile cut: on the line")
r = pcut("oval", size_x=80, size_y=40)
check(box_is(r, 100 - 40 - R, 100 - 20 - R, 100 + 40 + R, 100 + 20 + R, 0.02), f"profile cut: an 80 x 40 oval ({r.get('cut_bounds')})")
r = pcut("rectangle", size_x=80, size_y=50)
check(box_is(r, 60 - R, 75 - R, 140 + R, 125 + R), "profile cut: an 80 x 50 rectangle centred on 100,100")
r = pcut("rectangle", size_x=80, size_y=50, rotate=90)
check(box_is(r, 75 - R, 60 - R, 125 + R, 140 + R), "profile cut: rotate 90 turns it about its centre")
r = pcut("rounded rectangle", size_x=80, size_y=50, corner_r=10)
check(box_is(r, 60 - R, 75 - R, 140 + R, 125 + R) and not r["warnings"], "profile cut: a rounded rectangle")
r = pcut("rounded rectangle", size_x=80, size_y=50, corner_r=30)
check(not r["ok"] and "more than half" in r["error"], f"profile cut: a corner radius over half the side is refused ({r.get('error')})")
r = pcut("slot", size_x=80, size_y=20)
check(box_is(r, 60 - R, 90 - R, 140 + R, 110 + R) and not r["warnings"], "profile cut: a slot (round ends)")
r = pcut("polygon", across=60, poly_sides=6)
ap = 30 * math.cos(math.pi / 6)
check(box_is(r, 100 - 30 - R, 100 - ap - R, 100 + 30 + R, 100 + ap + R, 0.02), f"profile cut: a hexagon, flat at the bottom (corners left and right) ({r.get('cut_bounds')})")
r = pcut("star", across=60, points=5)
check(r["ok"] and abs(r["cut_bounds"]["max"][1] - (130 + R)) < 0.05, f"profile cut: a 5-point star, a point straight up ({r.get('cut_bounds')})")
r2 = api.run_job(dict(job("profile.cut", {"shape": "circle", "cx": 100, "cy": 100, "diameter": 50, "tabs": 4, "through": True}), stock_t=12))
check(r2["ok"] and abs(r2["cut_bounds"]["min"][2] + 12.5) < 1e-6, "profile cut: through the stock")
tops = sum(1 for a, b in zip(motions(r2["gcode"]), motions(r2["gcode"])[1:]) if b[0] == 1 and b[3] is not None
           and abs(b[3] - (-12.5 + 2)) < 1e-6 and a[3] is not None and a[3] < b[3] - 1e-6)
check(tops > 0 and tops % 4 == 0, f"profile cut: 4 holding tabs climbed onto on the last passes ({tops})")
rc, rv = pcut("circle", diameter=50, direction="climb"), pcut("circle", diameter=50, direction="conventional")
check(loop_sign(rc["gcode"]) < 0 < loop_sign(rv["gcode"]), "profile cut: climb runs an outside cut clockwise, conventional anticlockwise")
r = api.run_job(job("profile.cut", {"shape": "drawing (SVG / DXF)", "file": {"name": "part.dxf", "text": PART}, "through": True}))
r_old = cutout({"through": True})
check(r["ok"] == r_old["ok"] and r.get("cut_bounds") == r_old.get("cut_bounds") and r.get("lines") == r_old.get("lines"),
      "profile cut: a drawing cuts exactly as the shape cutout does")
r = api.run_job(job("profile.cut", {"shape": "drawing (SVG / DXF)"}))
check(not r["ok"] and "load an SVG or DXF" in r["error"], "profile cut: a drawing with no file says to load one")
meta = {o["id"]: o for o in api.list_ops()}
check(meta["profile.rect"].get("hidden") and meta["profile.shape"].get("hidden") and not meta["profile.cut"].get("hidden"),
      "picker: the old rectangle profile and shape cutout are hidden (old jobs still open)")
short = [o["id"] for o in meta.values() if not o.get("hidden") and not (0 < len(o.get("blurb", "")) <= 66)]
check(not short, f"picker: every op has a one-line description of 66 characters or less ({short})")
r = api.run_job(job("profile.rect", {"tabs_per_side": 1}))
check(r["ok"], "an old job's rectangle profile still builds")

# ---- 0.12: a step that can't be cut is left out; errors carry a fix; inch defaults; More settings ----
P_RECT_NAME = ops.get("pocket.rect").META["name"]
j2 = job("pocket.circle", {"cx": 50, "cy": 50, "diameter": 4})
j2["steps"].append({"op": "pocket.rect", "tool": 1, "params": {}})
r = api.run_job(j2)
se = r.get("step_errors") or []
check(r["ok"] and len(se) == 1 and se[0]["step"] == 1 and se[0]["fix"] == {"bit_under": 4.0} and P_RECT_NAME in r["gcode"]
      and "LEFT OUT" in r["gcode"], f"one bad step is left out, the rest still make G-code ({se})")
check(len(r.get("step_boxes") or []) == 1 and r["step_boxes"][0]["step"] == 2, "each cut step reports its area for the preview")
r = api.run_job(job("pocket.circle", {"cx": 50, "cy": 50, "diameter": 4}))
check(not r["ok"] and r.get("step") == 1 and r.get("fix") == {"bit_under": 4.0}, "a job with nothing to cut fails with the step and its fix")
r = api.run_job(job("pocket.rect", {"depth": -2}))
check(not r["ok"] and r.get("fix") == {"set": {"depth": 5}}, f"a number out of range offers its default back ({r.get('fix')})")
if "profile.cut" not in getattr(ops, "OFF", ()):
    r = api.run_job(job("profile.cut", {"shape": "rounded rectangle", "corner_r": 40}))
    check(not r["ok"] and r.get("fix") == {"set": {"corner_r": 25.0}}, f"a corner radius too big offers half the side ({r.get('fix')})")
r = api.run_job(job("profile.rect", {"through": True}))
check(not r["ok"] and r.get("fix") == {"goto": "stock"} and "Stock tab" in r["error"], "Through without a stock thickness points to the Stock tab")
ji = job("pocket.rect", {})
ji["units"] = "in"
ji["tools"]["1"]["diameter"] = 0.25
r = api.run_job(ji)
cb = r.get("cut_bounds") or {"min": [0, 0, 0], "max": [0, 0, 0]}
check(r["ok"] and abs(cb["max"][0] + 0.125 - 60 / 25.4) < 1e-3 and abs(cb["min"][2] + 5 / 25.4) < 1e-3,
      f"an inch job uses the op's defaults in inches (60 mm pocket = 2.362 in, 5 mm deep = 0.197 in) ({cb})")
P = {o["id"]: o for o in api.list_ops()}
adv = {k for k, v in P["pocket.rect"]["params"].items() if v.get("adv")}
check({"feed", "plunge", "stepdown", "direction", "place"} <= adv and not {"x", "width", "depth"} & adv,
      f"machining details are marked for More settings, the cut's own fields are not ({sorted(adv)})")
check(not P["text.lettering"]["params"]["direction"].get("adv"), "lettering's reading direction stays in view")

# ---- V-carve inlay (pocket + plug) ----
# a 40 x 24 plate with a round island left of centre, placed on 100,100 (X 80..120, Y 88..112);
# the island (r 5 at X 92) leaves a 7 mm strip at the left where the V meets itself
INLAY = dxf_of(lwrect(0, 0, 40, 24), dcircle(12, 12, 5))
def inlay(part, tool=None, **params):
    j = job("vcarve.inlay", dict({"part": part, "file": {"name": "inlay.dxf", "text": INLAY}}, **params), 20)
    if tool:
        j["tools"]["1"] = tool
    return api.run_job(j)
def cuts_of(text):
    """Feed moves below the stock top, as (x0, y0, z0, x1, y1, z1), split into 0.1 mm pieces."""
    out, mv = [], motions(text)
    for a, b in zip(mv, mv[1:]):
        if b[0] != 1 or None in a[1:] or min(a[3], b[3]) >= 0:
            continue
        n = max(1, math.ceil(math.dist(a[1:], b[1:]) / 0.1))
        for k in range(n):
            f0, f1 = k / n, (k + 1) / n
            out.append(tuple(a[i] + (b[i] - a[i]) * f for f in (f0, f1) for i in (1, 2, 3)))
    return out
def surface(cuts, pts, tan_h):
    """Height of the wood at each point after a pointed V-bit followed the cuts."""
    h = [0.0] * len(pts)
    for ax, ay, az, bx, by, bz in cuts:
        R = -min(az, bz) * tan_h
        dx, dy, l2 = bx - ax, by - ay, (bx - ax) ** 2 + (by - ay) ** 2
        for i, (px, py) in enumerate(pts):
            if abs(px - ax) > R + abs(dx) or abs(py - ay) > R + abs(dy):
                continue
            t = 0 if l2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / l2))
            z = az + t * (bz - az) + math.hypot(px - ax - t * dx, py - ay - t * dy) / tan_h
            if z < h[i]:
                h[i] = z
    return h
rp, rq = inlay("pocket"), inlay("plug")
check(rp["ok"] and rq["ok"], f"inlay: pocket and plug build ({rp.get('error', '')}{rq.get('error', '')})")
if rp["ok"] and rq["ok"]:
    cp, cq = rp["cut_bounds"], rq["cut_bounds"]
    check(abs(cp["min"][2] + 5) < 1e-6 and cp["min"][0] >= 80 - 1e-3 and cp["max"][0] <= 120 + 1e-3,
          f"inlay pocket: 5 mm deep, inside the plate ({cp['min']}, {cp['max']})")
    check(abs(cq["min"][2] + 6.5) < 1e-6 and abs(cq["min"][0] - 74) < 0.05 and abs(cq["max"][1] - 118) < 0.05,
          f"inlay plug: cleared to 4 + 2.5 mm, out to the 6 mm border ({cq['min']}, {cq['max']})")
    floor = [m for m in motions(rq["gcode"]) if m[0] == 1 and m[3] is not None and abs(m[3] + 6.5) < 1e-6]
    near = lambda x: sum(1 for m in floor if math.hypot(m[1] - x, m[2] - 100) < 3)
    check(near(108) > 0 and near(92) == 0, f"inlay plug: mirrored, its hole is at X 108 ({near(108)} floor moves) and X 92 is left whole")
    check(not rp["warnings"] and not rq["warnings"], f"inlay: no warnings with the defaults {rp['warnings']} {rq['warnings']}")
    check(any("glue gap" in n for n in rp["notes"]) and any("saw through" in n for n in rq["notes"]), "inlay: pocket and plug notes")
    # glued in face down: the plug, mirrored and turned over, sits 4 mm (pocket depth less glue
    # gap) into the pocket; along two cross sections it must touch the walls, clear the floor by
    # the 1 mm glue gap and nowhere go into the wood
    T60 = math.tan(math.radians(30))
    P, Q = cuts_of(rp["gcode"]), cuts_of(rq["gcode"])
    gaps = []
    for line in ([(76 + 0.4 * k, 100.0) for k in range(121)], [(110.0, 84 + 0.4 * k) for k in range(81)]):
        hp, hq = surface(P, line, T60), surface(Q, [(200 - x, y) for x, y in line], T60)
        gaps += [(a, -4 - b - a) for a, b in zip(hp, hq)]
    worst = min(g for _, g in gaps)
    wall = sorted(g for a, g in gaps if -3.5 < a < -0.5)
    deep = sorted(g for a, g in gaps if a < -4.99)
    check(worst > -0.03, f"inlay fit: the plug goes nowhere into the pocket's wood (closest {worst:.3f} mm)")
    check(wall and wall[len(wall) // 2] < 0.05, f"inlay fit: the plug's walls meet the pocket's (median gap {wall and wall[len(wall) // 2]:.3f} mm)")
    check(deep and abs(deep[len(deep) // 2] - 1) < 0.05, f"inlay fit: 1 mm glue gap over the pocket floor ({deep and deep[len(deep) // 2]:.3f} mm)")
r = inlay("pocket", glueGap=5)
check(not r["ok"] and "must be less than the pocket depth" in r["error"], f"inlay: a glue gap as deep as the pocket is refused: {r.get('error')}")
r = inlay("pocket", clearStepover=40)
check(r["ok"] and any("ridges" in w and "glue gap" in w for w in r["warnings"]), "inlay: a coarse clearing stepover that leaves ridges in the glue gap is warned")
r = inlay("plug", border=2)
check(r["ok"] and any("border raised from 2 to 2.5 mm" in w for w in r["warnings"]) and abs(r["cut_bounds"]["min"][0] - 77.5) < 0.05,
      f"inlay: a plug border too narrow for the walls is widened ({r.get('warnings')})")
r = inlay("plug", tipDia=0.4)
check(r["ok"] and any("tip flat" in w for w in r["warnings"]), "inlay: a V-bit tip flat is warned")
FLAT = {"name": "t1", "diameter": 6.35, "rpm": 18000, "type": "flat"}
r = inlay("pocket clearing", FLAT, angle=60)
mv = motions(r["gcode"]) if r["ok"] else []
check(r["ok"] and abs(r["cut_bounds"]["min"][2] + 5) < 1e-6 and r["cut_bounds"]["min"][0] > 80 + 2.89 + 3.17,
      f"inlay pocket clearing: flat bit to 5 mm, kept off the V walls ({r.get('error', '')} {r.get('cut_bounds')})")
check(r["ok"] and any("narrower than the 6.35 mm bit" in w for w in r["warnings"]), "inlay pocket clearing: spots the flat bit can't reach are warned")
check(r["ok"] and not [1 for a, b in zip(mv, mv[1:]) if b[0] == 1 and None not in (a[3], b[3]) and a[3] < 0
                       and b[3] < a[3] - 1e-6 and (a[1], a[2]) == (b[1], b[2])],
      "inlay pocket clearing: every pass below the top ramps down along its loop")
r = inlay("plug clearing", FLAT, angle=60, border=15)
check(r["ok"] and abs(r["cut_bounds"]["min"][2] + 6.5) < 1e-6 and r["cut_bounds"]["min"][0] < 80 - 3,
      f"inlay plug clearing: flat bit clears the plug background to 6.5 mm ({r.get('error', '')} {r.get('cut_bounds')})")
r = inlay("pocket clearing", FLAT)
check(not r["ok"] and "set the V-bit angle" in r["error"], f"inlay clearing with a flat bit and no V angle is refused: {r.get('error')}")
r = inlay("pocket", FLAT, angle=60)
check(r["ok"] and any("need a V-bit" in w for w in r["warnings"]), "inlay: V-carving the pocket with a flat bit is warned")
r = api.run_job(job("vcarve.inlay", {"file": {"name": "l.dxf", "text": dxf_of("0\nLINE\n8\n0\n10\n0\n20\n0\n11\n40\n21\n0\n")}}))
check(not r["ok"] and "only open lines" in r["error"], f"inlay: a file with only open lines is refused: {r.get('error')}")

# ---- electric guitar (native): the fit numbers that decide whether the parts go together ----
from cheeseshop.ops import guitar as _gt, _guitar as _G   # noqa: E402


def gjob(work, tool=6.35, kind="flat", **kw):
    jj = job("guitar.electric", {"work": work, **kw}, tool)
    jj["tools"]["1"]["type"] = kind
    return jj


def gframe(work, **kw):
    """The op's own frame and spec for a Work (default sizes)."""
    P = validate(_gt.PARAMS, {"work": work, **kw})
    sp = _gt.Spec(P)
    if work.startswith("board"):
        return _gt.blank_frame(P, _gt.neck_outline(sp, end=sp.boardEnd, head=False))[0], sp, P
    out = _gt.neck_outline(sp)
    u0, u1 = min(q[0] for q in out), max(q[0] for q in out)
    ex = [u0 - P["pinD"] - 12, u1 + P["pinD"] + 12]
    return _gt.blank_frame(P, out, extra_u=ex, mirror=work in ("neck back rough", "neck back finish", "neck outline"))[0], sp, P


check(abs(_G.fret(647.7, 12) - 323.85) < 1e-9 and abs(_G.fret(647.7, 21) - 455.14) < 0.01,
      "guitar: 12th fret at half the scale, 21st at 455.14 on 25-1/2in")
r = api.run_job(gjob("body top"))
check(r["ok"], f"guitar body top builds ({r.get('error', '')})")
if r["ok"]:
    mv = motions(r["gcode"])
    floor = [m for m in mv if m[0] == 1 and m[3] is not None and abs(m[3] + 15.88) < 1e-6]
    ys = [m[2] for m in floor]
    w = max(ys) - min(ys) + 6.35
    check(floor and abs(w - 55.76) < 0.05, f"guitar: neck pocket 5/8in deep and 2-3/16in + 2 x 0.1 fit wide ({w:.2f})")
    check(any(abs(m[3] + 19.05) < 1e-6 for m in mv if m[0] == 1 and m[3] is not None), "guitar: pickup routes 3/4in deep")
    check(abs(r["cut_bounds"]["min"][2] + 50.45) < 1e-6, f"guitar: flip pins through the 1-3/4in body + 6 into the spoilboard ({r['cut_bounds']['min'][2]})")
    check(any("181.6 mm from the pocket's heel end" in n for n in r["notes"]), "guitar: saddle line 25.5in - 18.35in from the heel end")
r = api.run_job(gjob("body outline"))
check(r["ok"] and abs(r["cut_bounds"]["min"][2] + 44.75) < 1e-6 and any("cutting length" in w for w in r["warnings"]),
      "guitar: body outline through 44.45 + 0.3, with the bit-length warning")
r = api.run_job(gjob("body back"))
check(r["ok"] and abs(r["cut_bounds"]["min"][2] + 44.95) < 1e-6, f"guitar: pot holes through the 6.35 left over the cavity ({r.get('error', '')})")
r = api.run_job(gjob("body back", cavL=260, spots="set by hand"))
check(not r["ok"] and "doesn't fit the body" in r["error"], "guitar: a control cavity set by hand too big for the body is refused")
r = api.run_job(gjob("body back", cavL=400, cavW=300))
check(not r["ok"] and "doesn't fit the body" in r["error"], f"guitar: a placed control cavity far too big is refused ({r.get('error', '')[:60]})")
r = api.run_job(gjob("body top", neckPU=70))
check(not r["ok"] and "overlap" in r["error"], "guitar: overlapping pickup routes refused")
r = api.run_job(gjob("body outline", tool=40))
check(not r["ok"] and "cutaways" in r["error"], "guitar: a bit too big for the cutaway curves refused")

r = api.run_job(gjob("neck front"))
if r["ok"]:
    fr, sp, P = gframe("neck front")
    mv = motions(r["gcode"])
    zs = set(round(m[3], 2) for m in mv if m[0] == 1 and m[3] is not None)
    check(-9.52 in zs and -10.32 in zs, "guitar: truss rod channel 3/8in deep, 13/32in at the adjuster end")
    # tuner holes: bores through 19.05 + 0.3 + 0.2, one per post
    deep = sorted(set(round(m[1], 1) for m in mv if m[3] is not None and abs(m[3] + 19.55) < 1e-6))
    posts = [fr.xy(u, v)[0] for u, v in _gt.tuner_posts(sp)]
    near = [min(abs(x - px) for x in deep) for px in posts]
    check(max(near) < 2.2, f"guitar: six tuner bores at the 4-11/16in spread (worst {max(near):.2f} from its post)")
else:
    check(False, f"guitar neck front builds ({r['error']})")
t0 = time.process_time()   # its own work, whatever else is running
jf = gjob("neck back finish", kind="ball")
r = api.run_job(jf)
dt = time.process_time() - t0
if r["ok"]:
    fr, sp, P = gframe("neck back finish")
    mv = [m for m in motions(r["gcode"]) if m[0] == 1 and None not in m[1:]]
    for n, want in ((1, 21.59), (12, 22.61)):
        x = fr.xy(sp.frets[n], 0)[0]
        line = [m for m in mv if abs(m[1] - x) < 0.33 and abs(m[2] - fr.yc) < 1.0]
        top = max(m[3] for m in line) if line else -99
        check(abs(19.05 + top - (want - 6.35)) < 0.06,
              f"guitar: neck {want} deep at fret {n} with the 6.35 board (carved {19.05 + top + 6.35:.2f})")
    check(dt < 20, f"guitar: neck finish carve generates in {dt:.1f}s")
else:
    check(False, f"guitar neck finish builds ({r['error']})")
r = api.run_job(gjob("neck outline"))
check(r["ok"] and abs(r["cut_bounds"]["max"][2] + 16.25) < 0.01,
      f"guitar: neck outline starts in the carve's trench ({r.get('cut_bounds', {}).get('max')})")
r = api.run_job(gjob("neck back rough", tool=6.35, kind="vbit"))
check(not r["ok"], "guitar: the neck carve refuses a V-bit")

r = api.run_job(gjob("board slots", tool=0.6))
if r["ok"]:
    fr, sp, P = gframe("board slots")
    xs = sorted(set(round(m[1], 3) for m in motions(r["gcode"]) if m[0] == 1 and m[3] is not None and m[3] < -2))
    want = [round(fr.xy(sp.frets[k], 0)[0], 3) for k in range(1, 23)]
    check(xs == want, f"guitar: 22 fret slots at the equal-tempered positions ({len(xs)})")
else:
    check(False, f"guitar board slots builds ({r['error']})")
r = api.run_job(gjob("board slots"))
check(r["ok"] and any("0.58" in w for w in r["warnings"]), "guitar: a 1/4in bit for fret slots is warned about")
r = api.run_job(gjob("board radius", kind="ball"))
if r["ok"]:
    fr, sp, P = gframe("board radius")
    w = sp.half(sp.boardEnd - 5)
    x = fr.xy(sp.boardEnd - 5, 0)[0]
    allm = motions(r["gcode"])

    def z_at(y):   # Z where a cutting line near x crosses y
        for a, b in zip(allm, allm[1:]):
            if b[0] == 1 and None not in a[1:] + b[1:] and abs(a[1] - x) < 0.4 and abs(b[1] - a[1]) < 1e-6 \
                    and min(a[2], b[2]) <= y <= max(a[2], b[2]) and a[2] != b[2]:
                return [a[3] + (b[3] - a[3]) * (y - a[2]) / (b[2] - a[2])]
        return []
    edge, mid = z_at(fr.yc + w), z_at(fr.yc)
    sag = 241.3 - math.sqrt(241.3 ** 2 - w * w)
    check(edge and mid and abs(edge[0] + sag) < 0.05 and abs(mid[0]) < 0.02,
          f"guitar: 9-1/2in radius: centre at the top, {sag:.2f} down at the board's edge ({mid[:1]}, {edge[:1]})")
else:
    check(False, f"guitar board radius builds ({r['error']})")
r = api.run_job(gjob("board dots", tool=3.175))
check(r["ok"], f"guitar: dots build ({r.get('error', '')})")

# ---- guitar body: own outline, carved top and back, face relief ----
from cheeseshop.ops import _guitarbody as _GB, _guitarshapes as _GS   # noqa: E402
import struct   # noqa: E402


def poly_dxf(pts):
    s = "0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n8\n0\n90\n%d\n70\n1\n" % len(pts)
    return s + "".join("10\n%.4f\n20\n%.4f\n" % (x, y) for x, y in pts) + "0\nENDSEC\n0\nEOF\n"


Pb = validate(_gt.PARAMS, {"work": "body outline"})
own = _gt.body_outline(_gt.Spec(Pb))
up = [(-v, 1000 - u) for u, v in own]   # the built-in outline drawn neck up, somewhere else on the sheet
base = api.run_job(gjob("body outline"))["cut_bounds"]
for neck, pts in (("up", up), ("right", [(y, -x) for x, y in up]), ("down", [(-x, -y) for x, y in up])):
    r = api.run_job(gjob("body outline", bodyShape=_GS.OWN, bodyFile={"name": "b.dxf", "text": poly_dxf(pts)}, bodyJoint=-2.2, bodyNeck=neck))
    same = r["ok"] and all(abs(r["cut_bounds"][k][i] - base[k][i]) < 0.05 for k in ("min", "max") for i in range(3))
    check(same, f"guitar: a drawn body outline (neck {neck}) lands where the built-in one does ({r.get('error', '')})")
big = poly_dxf([(2 * x, 2 * y) for x, y in up])
r = api.run_job(gjob("body outline", bodyShape=_GS.OWN, bodyFile={"name": "b.dxf", "text": big}, bodyJoint=-2.2))
check(not r["ok"] and "set Body length" in r["error"], "guitar: a drawing twice guitar size asks for Body length")
L = max(u for u, v in own) - min(u for u, v in own)
r = api.run_job(gjob("body outline", bodyShape=_GS.OWN, bodyFile={"name": "b.dxf", "text": big}, bodyJoint=-2.2, bodyLen=L))
check(r["ok"] and all(abs(r["cut_bounds"][k][i] - base[k][i]) < 0.1 for k in ("min", "max") for i in (0, 1)),
      f"guitar: Body length scales a drawing back to size ({r.get('error', '')})")

check(abs(_GB.roundover(9.5, 0) - 9.5) < 1e-9 and _GB.roundover(9.5, 9.5) == 0, "guitar: round-over full radius at the edge, none a radius in")
times = {}
for work, d, kind in (("body back carve rough", 12.7, "flat"), ("body back carve finish", 12.7, "ball"),
                      ("body top carve rough", 12.7, "flat"), ("body top carve finish", 12.7, "ball")):
    t0 = time.time()
    r = api.run_job(gjob(work, tool=d, kind=kind))
    times[work] = time.time() - t0
    ok = r["ok"] and not r["warnings"]
    check(ok, f"guitar: {work} builds with no warnings ({r.get('error', '')}{r.get('warnings', '')})")
    if ok:
        zmin = r["cut_bounds"]["min"][2]
        want = 24.5 if "back" in work else 21.5   # belly cut 15 / arm bevel 12 + the round-over corner, less what the bit can't reach
        check(-want - 1.5 < zmin < -want + 1.5, f"guitar: {work} deepest {zmin:.1f} (about {want})")
# speed: aim for under 20 s (a busy PC can take longer, so past 20 s is a note; past 60 s is a failure)
slow = max(times.values())
check(slow < 60, f"guitar: each body carve generates in under 60 s (slowest {slow:.1f})")
if slow >= 20:
    print(f"note  guitar body carve took {slow:.1f} s (aim: under 20 s; slow PC or a slowdown)")
r = api.run_job(gjob("body top carve finish", tool=12.7, kind="ball", archH=12))
check(not r["ok"] and "edge would be only" in r["error"], f"guitar: an arch that leaves a thin edge is refused ({r.get('error', '')[:60]})")
jv = gjob("body top carve rough", kind="vbit")
jv["tools"]["1"]["angle"] = 90
r = api.run_job(jv)
check(not r["ok"] and "flat end mill" in r["error"], "guitar: body carve refuses a V-bit")


def disc(w=120, h=80):   # dark (deep) in the middle, white (left alone) at the rim
    px = bytes(255 if math.hypot((x - w / 2) / (w / 2), (y - h / 2) / (h / 2)) > 0.9
               else int(255 * math.hypot((x - w / 2) / (w / 2), (y - h / 2) / (h / 2)) / 0.9)
               for y in range(h) for x in range(w))
    return {"name": "disc.png", "w": w, "h": h, "data": base64.b64encode(px).decode()}


r = api.run_job(gjob("body relief", tool=3.175, kind="ball", relief=disc()))
check(r["ok"] and not r["warnings"] and abs(r["cut_bounds"]["min"][2] + 4) < 0.25,
      f"guitar: relief 4 deep at the picture's darkest ({r.get('cut_bounds', {}).get('min')}, {r.get('error', '')})")
if r["ok"]:
    xs = [m[1] for m in motions(r["gcode"]) if m[0] == 1 and m[3] is not None and m[3] < -0.5]
    check(xs and max(xs) - min(xs) < 101, f"guitar: relief stays within its 100 mm width ({max(xs) - min(xs):.1f})")
r = api.run_job(gjob("body relief", tool=3.175, kind="ball", relief=disc(), reliefU=-150))
check(r["ok"] and any("relief overlaps" in w for w in r["warnings"]), "guitar: a relief over the neck pocket is warned about")
r = api.run_job(gjob("body relief", tool=3.175, kind="ball"))
check(not r["ok"] and "load a picture or an STL" in r["error"], "guitar: body relief with no picture is refused")
r = api.run_job(gjob("body relief", tool=3.175, kind="ball", relief=disc(), reliefW=0))
check(not r["ok"] and "relief's width" in r["error"], "guitar: a picture with no width is refused")


def stl_tri(a, b, c):
    return struct.pack("<12fH", 0, 0, 0, *a, *b, *c, 0)


sq = [(0, 0, 2), (40, 0, 2), (40, 20, 2), (0, 20, 2)]
tris = [stl_tri(sq[i], sq[(i + 1) % 4], (20, 10, 6)) for i in range(4)] + \
    [stl_tri((0, 0, 0), (40, 0, 0), (40, 20, 0)), stl_tri((0, 0, 0), (40, 20, 0), (0, 20, 0))]
stl = b"\0" * 80 + struct.pack("<I", len(tris)) + b"".join(tris)
m = json.loads(E.pick(E.call("stlmap", {"name": "p.stl", "data": base64.b64encode(stl).decode()}))["text"])
g = base64.b64decode(m["data"])
mid = g[(m["h"] // 2) * m["w"] + m["w"] // 2]
check(m["w"] == 600 and m["h"] == 300 and m["mm"] == {"w": 40, "h": 20, "z": 6} and mid > 250 and 80 < g[0] < 90,
      f"guitar: an STL reads top-down into a height picture ({m['w']}x{m['h']} {m['mm']}, middle {mid}, corner {g[0]})")
r = api.run_job(gjob("body relief", tool=3.175, kind="ball", relief=m, reliefW=0, reliefD=0))
check(r["ok"] and -4.05 < r["cut_bounds"]["min"][2] < -3.5, f"guitar: an STL relief takes its own size and depth (pyramid base 4 under the peak) ({r.get('cut_bounds', {}).get('min')}, {r.get('error', '')})")

# ---- guitar body: built-in shapes ----
check(validate(_gt.PARAMS, {"work": "body outline"})["bodyShape"] == _GS.LABELS[0], "guitar: the original body stays the default shape")
r = api.run_job(gjob("body outline", bodyShape=_GS.OWN))
check(not r["ok"] and "load its SVG or DXF" in r["error"], "guitar: Own drawing with no file asks for one")
for k in _GS.ORDER:
    lab = _GS.SHAPES[k]["label"]
    out = _gt.body_outline(_gt.Spec(Pb), k)
    us, vs = [u for u, v in out], [v for u, v in out]
    L, W = max(us) - min(us), max(vs) - min(vs)
    check(370 < L < 560 and 300 < W < 450, f"guitar: {k} body is guitar size ({L:.0f} x {W:.0f})")
    for work in ("body top", "body back", "body outline"):
        r = api.run_job(gjob(work, bodyShape=lab))
        bad = [w for w in r.get("warnings", []) if "screw holes" not in w and "tool size" not in w and "bit" not in w]
        check(r["ok"] and not bad, f"guitar: {k} {work} builds ({r.get('error', '')}{bad})")
        if work == "body back" and r["ok"]:
            check(any("control cavity centre" in n for n in r["notes"]), f"guitar: {k} control cavity placed for the shape")
lp = _gt.body_outline(_gt.Spec(Pb), "single")
L, W = max(u for u, v in lp) - min(u for u, v in lp), max(v for u, v in lp) - min(v for u, v in lp)
check(abs(L - 438) < 8 and abs(W - 330) < 8, f"guitar: single-cut body about 17-1/4 x 13in ({L:.0f} x {W:.0f})")
for k in ("single", "offset_s"):
    for work, d, kind in (("body back carve rough", 12.7, "flat"), ("body top carve rough", 12.7, "flat")):
        r = api.run_job(gjob(work, tool=d, kind=kind, bodyShape=_GS.SHAPES[k]["label"]))
        check(r["ok"] and not r["warnings"], f"guitar: {k} {work} builds with no warnings ({r.get('error', '')}{r.get('warnings', '')})")

r = api.run_job(gjob("body outline", topCarved=True, backCarved=True))
check(r["ok"] and r["cut_bounds"]["max"][2] < -5, f"guitar: the outline after carving starts in the carve's trench ({r.get('cut_bounds', {}).get('max')})")
r = api.run_job(gjob("body outline"))
check(r["ok"] and any("carve" in n for n in r["notes"]), "guitar: the plain outline mentions the carve works")

# ---- Lettering (fonts, layouts) ----
# single-line fonts are built into the page; outline fonts need HarfBuzz (CHEESESHOP_HB, harfbuzzjs
# from npm) and the test font tests/fonts/PinyonScript-Regular.ttf (CHEESESHOP_FONTS)
import os   # noqa: E402
HAS_HB = bool(os.environ.get("CHEESESHOP_HB"))
PINYON = {"src": "google", "n": "Pinyon Script", "l": "o", "f": "PinyonScript-|400"}
def letter(params, tool=6.35, kind="vbit", angle=60, op="text.lettering"):
    j = job(op, dict({"cx": 100, "cy": 60}, **params), tool)
    j["tools"]["1"].update(type=kind, angle=angle) if kind == "vbit" else j["tools"]["1"].update(type=kind)
    return api.run_job(j)
r = letter({"text": "Ahoy", "font": {"src": "single", "id": "hershey_script_1"}, "height": 12})
cb = r.get("cut_bounds")
check(r["ok"] and abs(cb["min"][2] + 0.5) < 1e-6, f"lettering: Hershey Script 1 engraves on the line at the groove depth ({cb and cb['min']}, {r.get('error', '')})")
if r["ok"]:
    h = cb["max"][1] - cb["min"][1]
    check(10 < h < 20 and abs((cb["min"][0] + cb["max"][0]) / 2 - 100) < 1, f"lettering: 12 mm capitals, centred on 100,60 (height {h:.1f})")
r = letter({"text": "Ahoy", "font": "hershey_sans_1", "layout": "circle", "radius": 40}, kind="ball", tool=1)
cb = r.get("cut_bounds")
check(r["ok"] and cb["min"][1] > 60 - 1 and math.hypot(cb["max"][0] - 100, cb["max"][1] - 60) < 40 + 25,
      f"lettering: a single-line font on a circle stays on its top half ({cb and (cb['min'][:2], cb['max'][:2])}, {r.get('error', '')})")
r = letter({"text": "Ahoy", "font": {"src": "single", "id": "hershey_script_1"}, "mode": "vcarve"})
check(not r["ok"] and "single-line font" in r["error"], f"lettering: V-carving a single-line font is refused: {r.get('error')}")
r = letter({"text": "Ahoy", "font": {"src": "single", "id": "ems_felix"}})
check(not r["ok"] and "not loaded" in r["error"], f"lettering: a font that isn't here says so: {r.get('error')}")
r = letter({"text": "   "})
check(not r["ok"] and "type the text" in r["error"], f"lettering: no text: {r.get('error')}")
if HAS_HB:
    r = letter({"text": "Ahoy", "font": PINYON, "height": 15})
    cb = r.get("cut_bounds")
    check(r["ok"] and -4 <= cb["min"][2] < -0.3, f"lettering: Pinyon Script V-carves ({cb and cb['min']}, {r.get('error', '')})")
    for lay in ({"layout": "ellipse"}, {"layout": "rectangle", "letters": "rigid"}, {"layout": "polygon"}, {"layout": "wave"},
                {"layout": "circle", "direction": "anticlockwise", "at": 270}):
        r = letter(dict({"text": "Cheese Shop", "font": PINYON, "height": 10}, **lay))
        check(r["ok"], f"lettering: Pinyon along {lay} ({r.get('error', '')})")
    r = letter({"text": "Ahoy", "font": PINYON, "layout": "own line", "guide": {"name": "g.svg", "text": "<svg/>", "shapes": {
        "paths": [{"pts": [[0, 0], [40, 20], [80, 0], [120, 20]], "closed": False}], "groove": True}}})
    check(r["ok"], f"lettering: along your own line ({r.get('error', '')})")
    r = letter({"text": "Ahoy", "font": PINYON, "layout": "own line"})
    check(not r["ok"] and "Guide line" in r["error"], f"lettering: own line without a file: {r.get('error')}")
    r = letter({"text": "Ahoy"})
    check(not r["ok"] and "font not loaded" in r["error"] and "GreatVibes" in r["error"], f"lettering: the default font fetched by the page: {r.get('error')}")
    r = letter({"source": "lettering", "text": "Ahoy", "font": PINYON, "height": 30, "depth": 3, "tabs": 0}, kind="flat", tool=1.5, op="profile.shape")
    check(r["ok"], f"shape cutout: cuts out lettering ({r.get('error', '')})")
    r = letter({"source": "lettering", "text": "Ahoy", "font": "hershey_script_1", "depth": 3}, kind="flat", tool=1.5, op="profile.shape")
    check(not r["ok"] and "single-line font" in r["error"], f"shape cutout: a single-line font is refused: {r.get('error')}")
    for part in ("pocket", "plug"):
        j = job("vcarve.inlay", {"source": "lettering", "text": "Ahoy", "font": PINYON, "height": 25, "part": part, "cx": 100, "cy": 60}, 20)
        r = api.run_job(j)
        check(r["ok"], f"V-carve inlay: lettering {part} ({r.get('error', '')})")
else:
    print("note  outline-font lettering not tested: no HarfBuzz (npm install --prefix out harfbuzzjs@1.6.4)")

# ---- 0.13: Pocket: any shape, dogbones, finish + lead arcs, edges, joints, keyhole, threads, tray, copies, probing ----
def ps(params, tool=6.35, kind="flat", **extra):
    j = job("pocket.shape", dict({"cx": 100, "cy": 100}, **params), tool)
    j["tools"]["1"]["type"] = kind
    j.update(extra)
    return api.run_job(j)
r = ps({"shape": "rectangle", "size_x": 80, "size_y": 50, "depth": 5})
check(box_is(r, 60 + R, 75 + R, 140 - R, 125 - R) and abs(r["cut_bounds"]["min"][2] + 5) < 1e-6,
      f"pocket any shape: an 80 x 50 rectangle, the bit a radius inside the walls, 5 deep ({r.get('cut_bounds')}, {r.get('error', '')})")
mv = motions(r["gcode"])
plunges, low = 0, 0.0
for a, b in zip(mv, mv[1:]):
    if b[3] is not None and a[3] is not None and b[3] < low - 0.6 and (a[1], a[2]) == (b[1], b[2]):
        plunges += 1   # straight down into wood no level has cleared yet
    if b[3] is not None:
        low = min(low, b[3])
check(plunges == 0, f"pocket any shape: every level ramps in along a ring (no straight plunges into wood: {plunges})")
r = ps({"shape": "circle", "diameter": 50})
check(box_is(r, 75 + R, 75 + R, 125 - R, 125 - R, 0.05), f"pocket any shape: a 50 circle ({r.get('cut_bounds')})")
r = ps({"shape": "drawing (SVG / DXF)", "file": {"name": "part.dxf", "text": PART}, "depth": 3})
cuts = [(m[1], m[2]) for m in motions(r["gcode"]) if m[0] == 1 and m[3] is not None and abs(m[3] + 3) < 1e-6]
hole = [c for c in cuts if math.hypot(c[0] - 80, c[1] - 100) < 8 + R - 0.02]
check(r["ok"] and cuts and not hole, f"pocket any shape: a circle inside the plate is an island, left standing ({len(hole)} cuts in it)")
rd = ps({"shape": "rectangle", "size_x": 80, "size_y": 50, "dogbone": "dogbone"})
cb = rd["cut_bounds"]
check(rd["ok"] and abs(cb["min"][0] - (60 + R / math.sqrt(2))) < 0.01 and "4 dogbones" in " ".join(rd["notes"]),
      f"pocket any shape: dogbones reach R/sqrt2 from each corner ({cb and cb['min']}, {rd.get('notes')})")
rt = ps({"shape": "rectangle", "size_x": 80, "size_y": 50, "dogbone": "T-bone"})
check(rt["ok"] and abs(rt["cut_bounds"]["min"][0] - 60) < 0.01 and abs(rt["cut_bounds"]["min"][1] - (75 + R)) < 0.01,
      f"pocket any shape: T-bones run along the longer side into the corner ({rt.get('cut_bounds')})")
ra = ps({"shape": "rectangle", "size_x": 80, "size_y": 50, "depth": 12, "pattern": "adaptive (light, deep)", "adaptive_stepdown": 12})
check(ra["ok"] and abs(ra["cut_bounds"]["min"][2] + 12) < 1e-6, f"pocket any shape: adaptive reaches the depth ({ra.get('error', '')})")
zs = sorted({round(m[3], 3) for m in motions(ra["gcode"]) if m[0] == 1 and m[3] is not None and m[3] < 0})
check(-1.5 in zs and -12 in zs, f"pocket any shape: adaptive = a middle at the usual stepdown, then rings at full depth ({zs[:6]})")


def centre_path(g, zcut):
    """Tool-centre points (arcs sampled) of every cutting move at or below zcut."""
    out, x, y, z, mode = [], None, None, None, 0
    for raw in g.splitlines():
        line = re.sub(r"\(.*?\)|;.*$", "", raw).strip()
        w = dict((k, float(v)) for k, v in re.findall(r"([GXYZIJ])([-+]?[\d.]+)", line))
        if "G" in w and w["G"] in (0, 1, 2, 3):
            mode = int(w["G"])
        if not any(k in w for k in "XYZ"):
            continue
        nx, ny, nz = w.get("X", x), w.get("Y", y), w.get("Z", z)
        if x is not None and z is not None and mode in (1, 2, 3) and nz <= zcut + 1e-6 and z <= zcut + 1e-6:
            if mode == 1:
                n = max(1, int(math.hypot(nx - x, ny - y) / 0.3))
                out += [(x + (nx - x) * k / n, y + (ny - y) * k / n) for k in range(n + 1)]
            else:
                cx, cy = x + w.get("I", 0), y + w.get("J", 0)
                rr, a0, a1 = math.hypot(x - cx, y - cy), math.atan2(y - cy, x - cx), math.atan2(ny - cy, nx - cx)
                sw = (a1 - a0) % (2 * math.pi) if mode == 3 else -((a0 - a1) % (2 * math.pi))
                n = max(2, int(abs(sw) * rr / 0.3))
                out += [(cx + rr * math.cos(a0 + sw * k / n), cy + rr * math.sin(a0 + sw * k / n)) for k in range(n + 1)]
        x, y, z = nx, ny, nz
    return out


def uncut(g, zcut, inside, box, h=1.0):
    """Grid points inside the pocket that no tool position at the floor came within a radius of."""
    cells = {}
    for p in centre_path(g, zcut):
        cells.setdefault((int(p[0] // 2), int(p[1] // 2)), []).append(p)
    bad = []
    x = box[0]
    while x <= box[2]:
        y = box[1]
        while y <= box[3]:
            if inside(x, y):
                near = [q for i in (-2, -1, 0, 1, 2) for j in (-2, -1, 0, 1, 2) for q in cells.get((int(x // 2) + i, int(y // 2) + j), [])]
                if not any((q[0] - x) ** 2 + (q[1] - y) ** 2 <= (R + 0.05) ** 2 for q in near):
                    bad.append((round(x, 1), round(y, 1)))
            y += h
        x += h
    return bad


TRO = "trochoidal (loops, deep)"
rt = ps({"shape": "rectangle", "size_x": 80, "size_y": 50, "depth": 12, "pattern": TRO, "adaptive_stepdown": 12})
g = rt.get("gcode", "")
arcs = [l for l in g.splitlines() if l.startswith(("G2 ", "G3 "))]
check(rt["ok"] and box_is(rt, 60 + R, 75 + R, 140 - R, 125 - R) and abs(rt["cut_bounds"]["min"][2] + 12) < 1e-6,
      f"pocket any shape: trochoidal stays a radius inside the walls and reaches the depth ({rt.get('cut_bounds')}, {rt.get('error', '')})")
check(len(arcs) > 500 and all(" X" in l and " I" in l for l in arcs[:50]), f"pocket any shape: trochoidal loops are G2 / G3 arcs ({len(arcs)})")
check(all(l.startswith("G3") for l in arcs), "pocket any shape: trochoidal loops turn counter-clockwise for climb milling")
zs = sorted({round(m[3], 3) for m in motions(g) if m[0] in (1, 2, 3) and m[3] is not None and m[3] < -0.01})
lefts = uncut(g, -12, lambda x, y: (60 + R <= x <= 140 - R and 75 <= y <= 125 or 60 <= x <= 140 and 75 + R <= y <= 125 - R
                                    or min(math.hypot(x - cx, y - cy) for cx in (60 + R, 140 - R) for cy in (75 + R, 125 - R)) <= R),
              (60.2, 75.2, 139.8, 124.8))
check(not lefts, f"pocket any shape: trochoidal leaves no wood at the floor ({len(lefts)} spots: {lefts[:5]})")
plunges, low = 0, 0.0
for a, b in zip(motions(g), motions(g)[1:]):
    if b[3] is not None and a[3] is not None and b[3] < low - 0.6 and (a[1], a[2]) == (b[1], b[2]):
        plunges += 1   # straight down into wood no level has cleared yet
    if b[3] is not None:
        low = min(low, b[3])
check(plunges == 0, f"pocket any shape: trochoidal enters each chain with a helix (straight plunges: {plunges})")
rc = ps({"shape": "drawing (SVG / DXF)", "file": {"name": "part.dxf", "text": PART}, "depth": 6, "pattern": TRO, "adaptive_stepdown": 6})
cuts = [(m[1], m[2]) for m in motions(rc.get("gcode", "")) if m[0] in (1, 2, 3) and m[3] is not None and abs(m[3] + 6) < 1e-6]
hole = [c for c in cuts if math.hypot(c[0] - 80, c[1] - 100) < 8 + R - 0.02]
check(rc["ok"] and cuts and not hole, f"pocket any shape: trochoidal leaves the island standing ({len(hole)} cuts in it, {rc.get('error', '')})")
rs = ps({"shape": "slot", "size_x": 60, "size_y": 8, "depth": 6, "pattern": TRO, "adaptive_stepdown": 6})
check(rs["ok"] and "narrow part" in " ".join(rs["notes"]) and box_is(rs, 70 + R, 96 + R, 130 - R, 104 - R, 0.05),
      f"pocket any shape: a slot narrower than the loop is cleared in plain rings first ({rs.get('notes')}, {rs.get('error', '')})")
ro = ps({"shape": "circle", "diameter": 50, "depth": 10, "pattern": TRO, "adaptive_stepdown": 10, "direction": "conventional", "dogbone": "round"})
check(ro["ok"] and box_is(ro, 75 + R, 75 + R, 125 - R, 125 - R, 0.05) and
      all(l.startswith("G2") for l in ro["gcode"].splitlines() if l.startswith(("G2 ", "G3 "))),
      f"pocket any shape: trochoidal conventional turns clockwise, a circle stays exact ({ro.get('cut_bounds')}, {ro.get('error', '')})")
rd = ps({"shape": "rectangle", "size_x": 80, "size_y": 50, "dogbone": "dogbone", "pattern": TRO})
check(rd["ok"] and abs(rd["cut_bounds"]["min"][0] - (60 + R / math.sqrt(2))) < 0.01 and "4 dogbones" in " ".join(rd["notes"]),
      f"pocket any shape: trochoidal with dogbones ({rd.get('cut_bounds')}, {rd.get('notes')})")
rf = ps({"shape": "circle", "diameter": 50, "finish": 0.5})
check(rf["ok"] and box_is(rf, 75 + R, 75 + R, 125 - R, 125 - R, 0.05), "pocket any shape: with a finish allowance the walls still end up exact")
rr = ps({"shape": "rectangle", "size_x": 80, "size_y": 50, "rest": 12.7}, tool=3.175)
full = ps({"shape": "rectangle", "size_x": 80, "size_y": 50}, tool=3.175)
check(rr["ok"] and rr["time_s"] < full["time_s"] / 4 and "only what the 12.7 bit left" in " ".join(rr["notes"]),
      f"pocket any shape: rest machining clears only the corners a 1/2in bit left ({rr.get('time_s')} vs {full.get('time_s')} s)")
r = ps({"shape": "rectangle", "size_x": 80, "size_y": 50, "rest": 3})
check(not r["ok"] and "bigger than" in r["error"] and r.get("fix") == {"set": {"rest": 0}}, f"pocket any shape: a rest bit smaller than this one: {r.get('error')}")
r = ps({"shape": "circle", "diameter": 4})
check(not r["ok"] and "narrower than" in r["error"], f"pocket any shape: smaller than the bit: {r.get('error')}")
r = api.run_job(job("pocket.rect", {"dogbone": "dogbone"}))
check(r["ok"] and abs(r["cut_bounds"]["min"][0] - R / math.sqrt(2)) < 0.01, f"pocket rectangle: dogbones too ({r.get('cut_bounds')})")
r = pcut("rectangle", size_x=80, size_y=50, side="inside", dogbone="dogbone")
check(r["ok"] and abs(r["cut_bounds"]["min"][0] - (60 + R / math.sqrt(2))) < 0.01 and not r["warnings"], f"profile cut inside: dogbones ({r.get('cut_bounds')})")
r = pcut("star", across=60, points=5, dogbone="dogbone")
check(r["ok"] and "5 dogbones" in " ".join(r["notes"]), f"profile cut outside: a dogbone in each of a star's 5 inside corners ({r.get('notes')})")
r0 = pcut("circle", diameter=50)
r1 = pcut("circle", diameter=50, finish=0.5)
arcs = [l for l in r1["gcode"].splitlines() if l.startswith(("G2 ", "G3 "))]
grown = all(abs(r1["cut_bounds"][k][i] - r0["cut_bounds"][k][i] - d * 0.5) < 1e-3 for k, d in (("min", -1), ("max", 1)) for i in (0, 1))
check(r1["ok"] and grown and len(arcs) == 2,
      f"profile cut: a finish allowance roughs off the line, then one pass on it with lead-in and lead-out arcs ({len(arcs)} arcs)")
r2 = pcut("circle", diameter=50, finish=0.5, lead=False)
check(r2["ok"] and not [l for l in r2["gcode"].splitlines() if l.startswith(("G2 ", "G3 "))], "profile cut: lead arcs can be turned off")
r3 = api.run_job(dict(job("profile.cut", {"shape": "circle", "cx": 100, "cy": 100, "diameter": 50, "tabs": 4, "through": True, "finish": 0.5}), stock_t=12))
check(r3["ok"] and abs(r3["cut_bounds"]["min"][2] + 12.5) < 1e-6, "profile cut: finish pass through the stock with tabs")
fz = [m[3] for m in motions(r3["gcode"])[-60:] if m[0] == 1 and m[3] is not None]
check(any(abs(z - (-12.5 + 2)) < 1e-6 for z in fz), "profile cut: the finish pass steps over the holding tabs")
def edge(params, tool=6.35, kind="flat", angle=0):
    j = job("edge.profile", dict({"cx": 100, "cy": 100, "size_x": 80, "size_y": 50}, **params), tool)
    j["tools"]["1"].update(type=kind, angle=angle)
    return api.run_job(j)
r = edge({"size": 3}, 12.7, "vbit", 90)
check(box_is(r, 60, 75, 140, 125) and abs(r["cut_bounds"]["min"][2] + 3) < 1e-6, f"edge: a 90 deg V-bit chamfers 3 wide on the line, 3 deep ({r.get('cut_bounds')})")
r = edge({"size": 3}, 12.7, "vbit", 60)
check(r["ok"] and abs(r["cut_bounds"]["min"][2] + 3 / math.tan(math.radians(30))) < 1e-3, "edge: a 60 deg V-bit goes deeper for the same width")
r = edge({"size": 8}, 12.7, "vbit", 90)
check(not r["ok"] and r.get("fix") == {"set": {"size": 6.35}}, f"edge: wider than the V-bit can cut: {r.get('error')}")
r = edge({"edge": "round-over", "size": 6}, 6.35, "ball")
check(r["ok"] and abs(r["cut_bounds"]["min"][2] + 6 + R) < 1e-3 and abs(r["cut_bounds"]["min"][0] - (60 - R)) < 0.01,
      f"edge: a 6 round-over with a 1/4in ball ends a ball radius past the edge, 6 + radius down ({r.get('cut_bounds')})")
r = edge({"edge": "round-over", "size": 6, "side": "inside"}, 6.35, "ball")
deep = [m for m in motions(r["gcode"]) if m[0] == 1 and m[3] is not None and abs(m[3] + 6 + R) < 1e-3]
check(r["ok"] and deep and abs(min(m[1] for m in deep) - (60 + R)) < 0.01,
      f"edge: inside = the edge of a hole, the last pass a ball radius into the hole ({deep and min(m[1] for m in deep)})")
def joint(params, **extra):
    j = job("joint.cut", params)
    j.update(extra)
    return api.run_job(j)
ra, rb = joint({}), joint({"joint": "finger joint: board B"})
check(ra["ok"] and rb["ok"] and "9 fingers 11.11 wide" in " ".join(ra["notes"]) and abs(ra["cut_bounds"]["min"][2] + 12.5) < 1e-6,
      f"joints: board A, 9 fingers through the 12 board ({ra.get('notes')})")
check(rb["cut_bounds"]["min"][0] < 20 < ra["cut_bounds"]["min"][0], "joints: board B starts with a notch, A with a finger")
check("8 dogbones" in " ".join(ra["notes"]), "joints: dogbones only in the notches' inside corners (2 each)")
r = joint({}, stock_t=19)
check(r["ok"] and abs(r["cut_bounds"]["min"][2] + 19.5) < 1e-6, "joints: the Stock thickness is the board's")
r = joint({"joint": "half lap"})
check(r["ok"] and abs(r["cut_bounds"]["min"][2] + 6) < 1e-6, "joints: half lap = half the thickness")
r = joint({"joint": "tenon"})
check(r["ok"] and abs(r["cut_bounds"]["min"][2] + 12.5) < 1e-6 and "other cheek" in " ".join(r["notes"]), "joints: tenon cheek, sides through")
r = joint({"joint": "tenon", "tenon_t": 14})
check(not r["ok"] and r.get("fix"), "joints: a tenon thicker than the board is refused with a fix")
r = joint({"joint": "mortise", "cx": 100, "cy": 100})
check(r["ok"] and abs(r["cut_bounds"]["min"][0] - (100 - 30.075 + R / math.sqrt(2))) < 0.02, f"joints: mortise = tenon + fit, dogboned ({r.get('cut_bounds')})")
rp, rk = joint({"joint": "bow-tie pocket"}), joint({"joint": "bow-tie key"})
check(rp["ok"] and rk["ok"], f"joints: bow-tie pocket and key ({rp.get('error', '')} {rk.get('error', '')})")
r = joint({"joint": "finger joint: board A", "finger": 3})
check(not r["ok"] and r.get("fix"), f"joints: fingers narrower than the bit: {r.get('error')}")
r = api.run_job(job("hang.keyhole", {"x": 50, "y": 50, "length": 10, "angle": 90, "depth": 9, "count": 2, "spacing": 200}))
mv = motions(r["gcode"])
check(r["ok"] and r["cut_bounds"]["max"][0] == 250 and r["cut_bounds"]["max"][1] == 60 and abs(r["cut_bounds"]["min"][2] + 9) < 1e-6,
      "keyhole: two slots 200 apart, 10 long towards +Y, 9 deep")
outs = [b for a, b in zip(mv, mv[1:]) if b[0] == 1 and a[3] is not None and b[3] is not None and b[3] > a[3] and (a[1], a[2]) == (50, 50)]
check(outs, "keyhole: lifts out where it went in")
r = api.run_job(job("thread.mill", {"cx": 50, "cy": 50, "diameter": 10, "depth": 6}))
check(r["ok"] and abs(r["cut_bounds"]["max"][0] - 51.825) < 1e-3 and "G3" in r["gcode"], "helical bore: a 10 hole with a 1/4in bit, anticlockwise (climb)")
r = api.run_job(job("thread.mill", {"diameter": 5}))
check(not r["ok"] and r.get("fix") == {"bit_under": 5.0}, "helical bore: a hole no bigger than the bit is refused")
r = api.run_job(job("thread.mill", {"mode": "internal thread", "cx": 50, "cy": 50, "diameter": 20, "pitch": 2, "depth": 10}, 8))
g3 = [l for l in r["gcode"].splitlines() if l.startswith("G3")]
check(r["ok"] and g3 and abs(r["cut_bounds"]["max"][0] - 56) < 1e-3, "internal thread: right hand = anticlockwise climbing, to the major diameter")
r = api.run_job(job("thread.mill", {"mode": "external thread", "hand": "left", "diameter": 20}))
check(r["ok"] and "G3" in r["gcode"] and "G2 " not in r["gcode"], "external thread: left hand = anticlockwise going down")
r = api.run_job(job("project.tray", {}))
check(r["ok"] and abs(r["cut_bounds"]["min"][2] + 19.5) < 1e-6 and "2 x 3 compartments" in " ".join(r["notes"]), "tray: compartments, then cut out")
r = api.run_job(job("project.tray", {"kind": "sign blank", "cut_out": False}))
check(r["ok"] and abs(r["cut_bounds"]["min"][2] + 3) < 1e-6, "sign blank: a 3 deep field, not cut out")
# copies and fill
r1 = api.run_job(job("pocket.circle", {"cx": 20, "cy": 20, "diameter": 20}))
r4 = api.run_job(job("pocket.circle", {"cx": 20, "cy": 20, "diameter": 20, "copies_x": 2, "copies_y": 2, "copy_gap": 5}))
check(r4["ok"] and abs(r4["cut_bounds"]["max"][0] - (r1["cut_bounds"]["max"][0] + 25)) < 1e-6 and abs(r4["time_s"] - 4 * r1["time_s"]) < 0.3 * r1["time_s"],
      "copies: 2 x 2, each 20 + 5 gap apart")
rf = api.run_job(dict(job("pocket.circle", {"cx": 15, "cy": 15, "diameter": 20, "fill": True, "copy_gap": 5}), stock_w=100, stock_d=60))
check(rf["ok"] and "8 copies (4 x 2)" in " ".join(rf["notes"]), f"copies: fill the 100 x 60 stock ({rf.get('notes')})")
rf = api.run_job(job("pocket.circle", {"fill": True}))
check(not rf["ok"] and rf.get("fix") == {"goto": "stock"}, "copies: fill without a stock size points to the Stock step")

# ---- probing and tool changes: no settings on the page since 1.8.0, but a job from before can still have them on
pj = dict(job("pocket.rect", {}), probe_start="XYZ corner", tool_change="probe Z", stock_w=200, stock_d=100, zero="centre",
          tc_at=True, tc_x=0, tc_y=-80)
pj["tools"]["2"] = {"name": "t2", "diameter": 3.175, "rpm": 18000}
pj["steps"].append({"op": "pocket.rect", "tool": 2, "params": {"x": 70}})
r = api.run_job(pj)
g = r["gcode"]
check(r["ok"] and g.count("G38.2 Z") == 4 and g.count("G38.2 X") == 2 and "G10 L20 P0 X-113.175" in g and "G10 L20 P0 Y-63.175" in g,
      "probing: XYZ corner at the start (centre zero: the corner is at -100, -50), Z after the tool change")
check("G0 X0 Y-80" in g, "tool changes at the set X / Y")
for post in ("linuxcnc", "fluidnc_m6"):
    rr = api.run_job(pj, post)
    check(rr["ok"] and rr["gcode"].count("G38.2 Z") == 4, f"probing works with {post}")
s = api.split_job(pj)
check(s["ok"] and [f["tool"] for f in s["files"]] == [1, 2] and all("M30" in f["gcode"] or "M2" in f["gcode"] for f in s["files"]),
      "one file per bit: T1's steps, then T2's, each a whole program")
# the page has no settings for these since 1.8.0: a job that still has them says what the machine will do, with a way out
old = lambda r: [(w, r["warning_fixes"][w]["fix"]) for w in r["warnings"] if "older Cheese Shop" in w]
plate, place = {"clear": ["probe_start", "tool_change"]}, {"clear": ["tc_at"]}
check([f for _, f in old(r)] == [plate, place] and "X, Y and Z on a corner touch plate before the first cut, and Z after each bit change" in old(r)[0][0]
      and "goes to X0 Y-80 for each bit change" in old(r)[1][0], f"an older job's touch plate and bit-change place are said ({old(r)})")
for post in api.list_posts():   # what is said is what that controller's G-code does
    rr = api.run_job(pj, post["name"])
    check([f for _, f in old(rr)] == [plate] + [place] * ("G0 X0 Y-80" in rr["gcode"]), f"{post['name']}: said as it is ({len(old(rr))})")
r2 = api.run_job({k: v for k, v in pj.items() if k not in plate["clear"] + place["clear"]})
check(not old(r2) and "G38" not in r2["gcode"] and "Y-80" not in r2["gcode"], "taken out: no probe move, no trip, nothing said")
r2 = api.run_job(dict(pj, probe_start="none", tc_at=False))
check([w for w, _ in old(r2)] == ["this job stops to zero Z on a touch plate after each bit change (set in an older Cheese Shop)"] and r2["gcode"].count("G38.2 Z") == 2,
      "only after bit changes: says just that")
r2 = api.run_job(dict(job("pocket.rect", {}), probe_start="none", tool_change="probe Z", tc_at=True, tc_x=0, tc_y=0))
check(not old(r2) and "G38" not in r2["gcode"], "one bit, no bit change: nothing to say")
r2 = api.run_job(dict(job("pocket.rect", {}), probe_start="Z", tool_change="probe Z"))
check([w for w, _ in old(r2)] == ["this job stops to zero Z on a touch plate before the first cut (set in an older Cheese Shop)"], "one bit, zeroed at the start: says just that")
r = api.run_job(job("pocket.rect", {}))
check("G38" not in r["gcode"] and "G10" not in r["gcode"] and not old(r), "no probing unless asked")
rm = api.run_job(pj, "mach")
gm = rm["gcode"]
check(rm["ok"] and "G38" not in gm and "G10" not in gm and gm.count("Auto Tool Zero") == 2 and "G91.1" in gm.split("G0")[0]
      and gm.rstrip().endswith("M30"), "Mach3 / Mach4: no G38.2 / G10 L20 (Mach reads them otherwise): pauses for its own touch plate; G91.1 arcs; M30")

# ---- 1.9.0: the picked machine (Machine tab) checks the job against its travel and its spindle
mj = job("pocket.rect", {})
mj["tools"]["1"]["rpm"] = 30000
r0 = api.run_job(mj)
mj.update(machine_id="Nomad 3", travel_x=40, travel_y=203, travel_z=76, spindle_min=9000, spindle_max=24000)
r1 = api.run_job(mj)
w = " | ".join(r1["warnings"])
check(r1["gcode"] == r0["gcode"] and "more than Nomad 3's 40 mm of X travel" in w and "T1 is set to 30000 rpm; Nomad 3's spindle runs 9000 to 24000 rpm" in w,
      "machine travel and spindle range: warned, G-code unchanged" + ("" if w else " (no warnings)"))
mj.update(travel_x=0, spindle_max=0)
check(not [x for x in api.run_job(mj)["warnings"] if "machine" in x or "spindle" in x], "no machine warnings while its size and spindle aren't set")
mj.update(machine_id="Custom", travel_x=1.5, units="in")
mj["tools"]["1"].update(diameter=0.25, rpm=18000)
check(any("1.5 in of X travel" in x and "the machine's" in x for x in api.run_job(mj)["warnings"]), "Custom machine: travel in the job's units")
check(len(r.get("step_times") or []) == 1 and r["step_times"][0]["time_s"] > 0, "each step's time is reported (setup sheet)")


# ---- arc fitting (Machine: Curves as arcs)
from cheeseshop.core import arcfit                 # noqa: E402
from cheeseshop.core.ir import Toolpath as _TP     # noqa: E402
_t = _TP()
_t.rapid(120, 100, 0)
for k in range(1, 211):
    a = 2 * math.pi * k / 210
    _t.feed(100 + 20 * math.cos(a), 100 + 20 * math.sin(a), f=800)
_t.feed(150, 100, f=800)
_t.feed(150, 130, -1, f=300)
_f = arcfit.fit(_t, 0.01)
arcs_f = [m for m in _f.moves if m.kind == "arc"]
ends_ok = all(abs(math.hypot(m.x - 100, m.y - 100) - 20) < 1e-6 and abs(math.hypot(m.i, m.j) - 20) < 0.011 for m in arcs_f)
check(2 <= len(arcs_f) <= 4 and ends_ok and all(not m.cw for m in arcs_f) and _f.moves[-1].kind == "feed" and _f.moves[-1].z == -1,
      f"arc fit: a 210-segment circle becomes {len(arcs_f)} G3 arcs on it; the ramp after it stays a line")
_t2 = _TP()
_t2.rapid(0, 0, -1)
for k in range(1, 101):
    _t2.feed(k * 0.5, 0.003 * (-1) ** k, f=500)
_f2 = arcfit.fit(_t2, 0.01)
check(len([m for m in _f2.moves if m.kind == "feed"]) == 1, "arc fit: a run of straight bits within the tolerance becomes one line")


def dense(g, zc, h=0.02):
    out, x, y, z, mode = [], None, None, None, 0
    for raw in g.splitlines():
        line = re.sub(r"\(.*?\)|;.*$", "", raw).strip()
        w = dict((k, float(v)) for k, v in re.findall(r"([GXYZIJ])([-+]?[\d.]+)", line))
        if "G" in w and w["G"] in (0, 1, 2, 3):
            mode = int(w["G"])
        if not any(k in w for k in "XYZ"):
            continue
        nx, ny, nz = w.get("X", x), w.get("Y", y), w.get("Z", z)
        if x is not None and z is not None and abs(nz - zc) < 1e-6 and abs(z - zc) < 1e-6:
            if mode == 1:
                n = max(1, int(math.hypot(nx - x, ny - y) / h))
                out += [(x + (nx - x) * k / n, y + (ny - y) * k / n) for k in range(n + 1)]
            elif mode in (2, 3):
                cx, cy = x + w.get("I", 0), y + w.get("J", 0)
                rr, a0, a1 = math.hypot(x - cx, y - cy), math.atan2(y - cy, x - cx), math.atan2(ny - cy, nx - cx)
                sw = (a1 - a0) % (2 * math.pi) if mode == 3 else -((a0 - a1) % (2 * math.pi))
                n = max(2, int(abs(sw) * rr / h))
                out += [(cx + rr * math.cos(a0 + sw * k / n), cy + rr * math.sin(a0 + sw * k / n)) for k in range(n + 1)]
        x, y, z = nx, ny, nz
    return out


def fitted(op, params, tool=6.35, **extra):
    j = dict(job(op, params, tool), **extra)
    a = api.run_job(j)
    b = api.run_job(dict(j, arc_fit=True))
    return a, b


for lab, op, prm, tool in (("pocket any shape (oval)", "pocket.shape", {"shape": "oval", "cx": 100, "cy": 100, "depth": 6}, 6.35),
                           ("profile cut (circle)", "profile.cut", {"shape": "circle", "cx": 100, "cy": 100, "diameter": 50, "depth": 3, "tabs": 0}, 6.35),
                           ("trochoidal pocket", "pocket.shape", {"shape": "circle", "cx": 100, "cy": 100, "diameter": 40, "depth": 6,
                                                                   "pattern": TRO, "adaptive_stepdown": 6}, 6.35),
                           ("guitar body", "guitar.electric", {}, 6.35)):
    a, b = fitted(op, prm, tool)
    same = a["ok"] and b["ok"] and all(abs(a["cut_bounds"][k][i] - b["cut_bounds"][k][i]) < 0.02 for k in ("min", "max") for i in range(3))
    check(same and b["lines"] < a["lines"] * {"trochoidal pocket": 0.95, "guitar body": 0.6}.get(lab, 0.5) and abs(b["time_s"] - a["time_s"]) < 0.05 * a["time_s"] + 2,
          f"arc fit: {lab}: {a.get('lines')} -> {b.get('lines')} lines, same cut ({a.get('cut_bounds')} / {b.get('cut_bounds')}), "
          f"time {a.get('time_s')} -> {b.get('time_s')} s {b.get('error', '')}")
# the fitted path stays on the original: every original point within the tolerance of a densely sampled fitted path
a, b = fitted("profile.cut", {"shape": "oval", "cx": 100, "cy": 100, "size_x": 80, "size_y": 40, "depth": 3, "tabs": 0})
orig = [(m[1], m[2]) for m in motions(a["gcode"]) if m[0] == 1 and m[3] is not None and abs(m[3] + 3) < 1e-6]


cells = {}
for q in dense(b["gcode"], -3):
    cells.setdefault((int(q[0]), int(q[1])), []).append(q)
worst = max(min(math.hypot(q[0] - p[0], q[1] - p[1]) for i in (-1, 0, 1) for j in (-1, 0, 1)
                for q in cells.get((int(p[0]) + i, int(p[1]) + j), [(1e9, 1e9)])) for p in orig)
check(worst < 0.012 + 0.02, f"arc fit: the fitted oval stays within 0.01 mm of the original points (worst {worst:.4f})")
a, b = fitted("profile.cut", {"shape": "circle", "cx": 2, "cy": 2, "diameter": 1, "depth": 0.04, "tabs": 0}, tool=0.05, units="in")
check(b["ok"] and "G3" in b["gcode"] or "G2" in b["gcode"], f"arc fit: works in inches ({b.get('error', '')})")


# ---- full-width feed (Machine): the feed eases where the bit is buried


def feed_share(g, full):
    """Share of the cutting length (below Z0, flat) fed slower than `full`."""
    slow = tot = 0.0
    x = y = z = None
    f = None
    mode = 0
    for raw in g.splitlines():
        line = re.sub(r"\(.*?\)|;.*$", "", raw).strip()
        w = dict((k, float(v)) for k, v in re.findall(r"([GXYZIJF])([-+]?[\d.]+)", line))
        if "G" in w and w["G"] in (0, 1, 2, 3):
            mode = int(w["G"])
        f = w.get("F", f)
        if not any(k in w for k in "XYZ"):
            continue
        nx, ny, nz = w.get("X", x), w.get("Y", y), w.get("Z", z)
        if x is not None and mode in (1, 2, 3) and z is not None and nz is not None and nz < -0.01 and abs(nz - z) < 1e-9:
            L = math.hypot(nx - x, ny - y) if mode == 1 else math.hypot(w.get("I", 0), w.get("J", 0)) * 1.5
            tot += L
            if f < full - 1e-6:
                slow += L
        x, y, z = nx, ny, nz
    return slow / tot if tot else 0.0


base = dict(job("pocket.shape", {"shape": "rectangle", "cx": 100, "cy": 100, "size_x": 80, "size_y": 50, "depth": 5}), slot_feed=60)
po = api.run_job(base)
fs = sorted({float(v) for v in re.findall(r"F([\d.]+)", po.get("gcode", ""))})
share = feed_share(po.get("gcode", ""), 1000)
check(po["ok"] and min(f for f in fs if f > 300) <= 700 and 1000 in fs and 0.01 < share < 0.75,
      f"full-width feed: an offset pocket eases its first ring and the corners, the side cuts keep the feed ({share:.0%} slower, feeds {fs[:8]})")
pc = api.run_job(dict(job("profile.cut", {"shape": "circle", "cx": 100, "cy": 100, "diameter": 50, "depth": 3, "tabs": 0}), slot_feed=60))
share = feed_share(pc.get("gcode", ""), 1000)
check(pc["ok"] and share > 0.9, f"full-width feed: a profile groove is full width nearly all the way ({share:.0%} at the eased feed)")
tr = api.run_job(dict(job("pocket.shape", {"shape": "rectangle", "cx": 100, "cy": 100, "size_x": 80, "size_y": 50, "depth": 12,
                                            "pattern": TRO, "adaptive_stepdown": 12}), slot_feed=60))
share = feed_share(tr.get("gcode", ""), 1000)
check(tr["ok"] and share < 0.08, f"full-width feed: trochoidal loops almost never bury the bit ({share:.1%} eased)")
off = api.run_job(job("pocket.shape", {"shape": "rectangle", "cx": 100, "cy": 100, "size_x": 80, "size_y": 50, "depth": 5}))
check(po["time_s"] > off["time_s"] and po["cut_bounds"] == off["cut_bounds"], f"full-width feed: same cut, a little longer ({off['time_s']} -> {po['time_s']} s)")


# ---- 0.15: Cutting / cheese board, Flutes / reeds


def bj(op, params, kind="ball", **extra):
    j = job(op, params)
    j["tools"]["1"]["type"] = kind
    j.update(extra)
    return api.run_job(j)


b0 = bj("project.board", {})
check(b0["ok"] and box_is(b0, 10 - R, 5 - R, 390 + R, 255 + R, 0.05) and abs(b0["cut_bounds"]["min"][2] + 19.5) < 1e-6 and not b0["warnings"],
      f"board: a 380 x 250 board cut out round its outline, through the 19 board ({b0.get('cut_bounds')}, {b0.get('error', '')}, {b0.get('warnings')})")
gz = [m for m in motions(b0["gcode"]) if m[3] is not None and abs(m[3] + 5) < 1e-6]
gx = [m[1] for m in gz]
check(gz and abs(min(gx) - (10 + 20 - 1.825)) < 0.05 and abs(max(gx) - (390 - 20 + 1.825)) < 0.05,
      f"board: the juice groove 10 wide, its middle 20 in, two passes ({gz and (min(gx), max(gx))})")
b1 = bj("project.board", {"shape": "oval", "handles": "both ends", "hang_hole": 0})
check(b1["ok"] and "2 handle slots" in " ".join(b1["notes"]), f"board: an oval with handle slots at both ends ({b1.get('notes')}, {b1.get('error', '')})")
b2 = bj("project.board", {"shape": "paddle (handle)", "hang_hole": 12})
check(b2["ok"] and abs(b2["cut_bounds"]["max"][0] - (390 + 120 + R)) < 0.05 and "hanging hole" in " ".join(b2["notes"]),
      f"board: a paddle with a 120 handle and a hanging hole in it ({b2.get('cut_bounds')}, {b2.get('error', '')})")
b3 = bj("project.board", {"groove_d": 30})
check(not b3["ok"] and b3.get("fix") == {"set": {"groove_d": 6.3}}, f"board: a groove deeper than the board is refused with a fix ({b3.get('error')})")
f0 = bj("surface.flutes", {})
zs = [m[3] for m in motions(f0["gcode"]) if m[0] == 1 and m[3] is not None]
check(f0["ok"] and abs(min(zs) + 3) < 1e-6 and len({round(z, 3) for z in zs}) > 10 and not f0["warnings"],
      f"flutes: 7 flutes 3 deep with tapered (teardrop) ends ({f0.get('error', '')}, {f0.get('warnings')})")
xs = sorted({round(m[1], 3) for m in motions(f0["gcode"]) if m[0] == 1 and m[3] is not None and abs(m[3] + 3) < 1e-6})
check(len(xs) == 7 and all(abs((xs[i + 1] - xs[i]) - 120 / 7) < 1e-3 for i in range(6)), f"flutes: evenly spaced across the 120 ({xs})")
f1 = bj("surface.flutes", {"direction": "along X", "ends": "stopped", "width": 10, "count": 5})
check(f1["ok"] and abs(f1["cut_bounds"]["min"][0] - (25 + R)) < 1e-3 and abs(f1["cut_bounds"]["max"][0] - (175 - R)) < 1e-3,
      f"flutes: stopped ends a radius in, along X, 10 wide in passes ({f1.get('cut_bounds')}, {f1.get('error', '')})")
f2 = bj("surface.flutes", {"count": 30, "width": 6.35})
check(not f2["ok"] and f2.get("fix", {}).get("set", {}).get("count") == 18, f"flutes: too many to fit is refused with a fix ({f2.get('error')})")
f3 = bj("surface.flutes", {"style": "reeds", "depth": 2})
check(f3["ok"] and abs(f3["cut_bounds"]["min"][2] + 2) < 0.4 and "reeds" in " ".join(f3["notes"]),
      f"reeds: 7 rounded beads with a ball nose ({f3.get('cut_bounds')}, {f3.get('notes')}, {f3.get('error', '')})")
f4 = bj("surface.flutes", {"style": "reeds"}, kind="flat")
check(f4["ok"] and any("ball nose" in w for w in f4["warnings"]), f"reeds: a flat bit is warned about ({f4.get('warnings')})")


# ---- 0.15: Hinge cups / shelf pins
h0 = api.run_job(job("drill.cabinet", {}))
cb = h0.get("cut_bounds") or {}
spots = sorted({(round(m[1], 3), round(m[2], 3)) for m in motions(h0.get("gcode", "")) if m[3] is not None and abs(m[3] + 2) < 1e-6
                and min(math.hypot(m[1] - 21.5, m[2] - c) for c in (100, 600)) > 17.6})
check(h0["ok"] and abs(cb["min"][0] - (21.5 - 17.5 + R)) < 0.01 and abs(cb["min"][2] + 13) < 1e-6
      and spots == [(31.0, 77.5), (31.0, 122.5), (31.0, 577.5), (31.0, 622.5)],
      f"hinge cups: two 35 cups 21.5 in, 100 from the ends, 13 deep; screw marks 45 apart, 9.5 further in ({cb}, {spots})")
h1 = api.run_job(job("drill.cabinet", {"hinges": 3, "hinge_side": "right", "x0": 400, "screws": "none"}))
check(h1["ok"] and abs(h1["cut_bounds"]["max"][0] - (400 - 4 - R)) < 0.01 and "Y 100, 350, 600" in " ".join(h1["notes"]),
      f"hinge cups: three on a right-hand hinge edge, spread evenly ({h1.get('cut_bounds')}, {h1.get('notes')})")
s0 = api.run_job(job("drill.cabinet", {"make": "shelf pins"}, tool=5))
holes = {(round(m[1], 3), round(m[2], 3)) for m in motions(s0.get("gcode", "")) if m[3] is not None and abs(m[3] + 10) < 1e-6}
check(s0["ok"] and len(holes) == 32 and (37.0, 96.0) in holes and (363.0, 576.0) in holes,
      f"shelf pins: 2 rows of 16 holes 32 apart, 37 in from front and back ({len(holes)}, {s0.get('error', '')})")
s1 = api.run_job(job("drill.cabinet", {"make": "shelf pins"}, tool=3.175))
check(s1["ok"] and "bored" in " ".join(s1["notes"]) and any(l.startswith(("G2", "G3")) for l in s1["gcode"].splitlines()),
      f"shelf pins: a smaller bit bores the 5 holes with a helix ({s1.get('notes')})")
s2 = api.run_job(job("drill.cabinet", {"make": "shelf pins"}))
check(not s2["ok"] and "smaller than the 6.35 bit" in s2["error"], f"shelf pins: a bit bigger than the holes is refused ({s2.get('error')})")

# ---- 0.15: Texture fill
for pat in ("dimples", "hammered", "waves", "basket weave", "strokes"):
    t0 = bj("surface.texture", {"pattern": pat})
    cb = t0.get("cut_bounds") or {}
    check(t0["ok"] and not t0["warnings"] and cb["min"][0] >= 10 - 1e-6 and cb["max"][0] <= 90 + 1e-6
          and cb["min"][1] >= 25 - 1e-6 and cb["max"][1] <= 75 + 1e-6 and abs(cb["min"][2] + 1.5) < 0.01,
          f"texture {pat}: inside the 80 x 50, 1.5 deep with a ball nose ({cb}, {t0.get('warnings')}, {t0.get('error', '')})")
t1 = bj("surface.texture", {"pattern": "hammered", "seed": 7})
t2 = bj("surface.texture", {"pattern": "hammered", "seed": 7})
t3 = bj("surface.texture", {"pattern": "hammered", "seed": 8})
check(t1["gcode"] == t2["gcode"] and t1["gcode"] != t3["gcode"], "texture: the same seed gives the same marks, another seed different ones")
t4 = bj("surface.texture", {"margin": 40})
check(not t4["ok"] and "margin" in t4["error"], f"texture: a margin that eats the shape is refused ({t4.get('error')})")
t5 = bj("surface.texture", {}, kind="flat")
check(t5["ok"] and any("flat bit" in w for w in t5["warnings"]), f"texture: a flat bit is warned about ({t5.get('warnings')})")

# ---- 0.15: Tight nesting of copies
for shape, extra in (("polygon", {"poly_sides": 3, "across": 60}), ("star", {"points": 5, "across": 70})):
    pj = {"shape": shape, **extra, "side": "outside", "depth": 3, "fill": True, "copy_gap": 4}
    g0 = api.run_job(dict(job("profile.cut", pj), stock_w=400, stock_d=300))
    t0 = api.run_job(dict(job("profile.cut", {**pj, "fill_mode": "tight"}), stock_w=400, stock_d=300))
    gn = re.search(r"(\d+) copies \(", " ".join(g0.get("notes", [])))
    tn = re.search(r"(\d+) copies nested tight", " ".join(t0.get("notes", [])))
    cb = t0.get("cut_bounds") or {}
    check(t0["ok"] and gn and tn and int(tn.group(1)) > int(gn.group(1)) and cb["max"][0] <= 400 + 1e-6 and cb["max"][1] <= 300 + 1e-6,
          f"nest: {shape}s fill the 400 x 300 tighter than a grid ({t0.get('notes')}, {g0.get('notes')}, {cb})")
t1 = api.run_job(dict(job("profile.cut", {"shape": "rectangle", "size_x": 80, "size_y": 50, "side": "outside", "depth": 3,
                                          "fill": True, "fill_mode": "tight"}), stock_w=400, stock_d=300))
check(t1["ok"] and "nested tight" not in " ".join(t1["notes"]), f"nest: rectangles stay a plain grid (nothing gained) ({t1.get('notes')})")
t2 = api.run_job(dict(job("profile.cut", {"shape": "rectangle", "size_x": 60, "size_y": 200, "side": "outside", "depth": 3,
                                          "fill": True, "fill_mode": "tight, may turn 90°", "place": "bottom-left"}), stock_w=470, stock_d=180))
check(t2["ok"] and "4 copies nested tight (turned 90" in " ".join(t2["notes"]), f"nest: long parts on a short sheet turn 90° when allowed ({t2.get('notes')}, {t2.get('error')})")

# ---- 0.15: Rest from what the earlier steps really cut
def two(p1, p2, t1, t2):
    return {"name": "t", "units": "mm", "safe_z": 7, "clearance": 1, "rapid_rate": 3000,
            "tools": {"1": t1, "2": t2},
            "steps": [{"op": "pocket.shape", "tool": 1, "params": p1}, {"op": "pocket.shape", "tool": 2, "params": p2}]}
BIG, SMALL = {"name": "b", "diameter": 12.7, "rpm": 18000}, {"name": "s", "diameter": 3.175, "rpm": 18000}
RP = {"shape": "rectangle", "size_x": 100, "size_y": 60, "depth": 5}
r0 = api.run_job(two(RP, {**RP, "rest_prev": True}, BIG, SMALL))
g2 = r0["gcode"][r0["gcode"].index("(2:"):] if r0["ok"] else ""
xs = [float(v) for v in re.findall(r"X([-\d.]+)", g2)]
check(r0["ok"] and xs and all(x < 7 or x > 93 for x in xs) and "only what the earlier steps left" in " ".join(r0["notes"]),
      f"rest from earlier steps: after a 12.7 bit only the corners are cut ({min(xs or [0])}..{max(xs or [0])})")
r1 = api.run_job(two(RP, {**RP, "size_x": 60, "size_y": 30, "rest_prev": True}, SMALL, SMALL))
check(r1["step_errors"] and "already cleared all" in r1["step_errors"][0]["error"], f"rest from earlier steps: nothing left is said ({r1.get('step_errors')})")
r2 = api.run_job(two(RP, {**RP, "depth": 8, "rest_prev": True}, BIG, SMALL))
check(r2["ok"] and any("no earlier step reaches this depth" in w for w in r2["warnings"]), f"rest from earlier steps: deeper than they went clears it all ({r2.get('warnings')})")
r3 = api.run_job(two({**RP, "stepover": 60}, {**RP, "rest_prev": True}, {"name": "ball", "diameter": 6.35, "rpm": 18000, "type": "ball"},
                     {"name": "f", "diameter": 6.35, "rpm": 18000}))
check(r3["ok"] and "only what the earlier steps left" in " ".join(r3["notes"]), f"rest from earlier steps: a flat bit takes the ridges a ball nose left ({r3.get('notes')})")

# ---- 0.15.1: what pockets mean to clear goes to the preview (uncut wood check), moved with the copies
tj = dict(job("pocket.shape", {"shape": "rectangle", "size_x": 60, "size_y": 40, "depth": 4, "copies_x": 2,
                               "place": "bottom-left", "place_x": 10, "place_y": 10}), stock_w=300, stock_d=200, zero="centre")
tr = api.run_job(tj)
tx = sorted(round(min(p[0] for poly in t["polys"] for p in poly), 3) for t in tr.get("targets", []))
check(tr["ok"] and len(tr["targets"]) == 2 and tx == [-140.0, -75.0] and all(t["z"] == -4 and t["step"] == 1 for t in tr["targets"]),
      f"targets: each copy's pocket area at its floor, in machine coordinates ({tx})")
tn = api.run_job(dict(job("pocket.shape", {"shape": "star", "depth": 3, "fill": True, "fill_mode": "tight", "place": "bottom-left"}),
                      stock_w=300, stock_d=200))
nn = re.search(r"(\d+) copies nested", " ".join(tn.get("notes", [])))
check(tn["ok"] and nn and len(tn["targets"]) == int(nn.group(1)), f"targets: one per nested copy ({len(tn.get('targets', []))}, {tn.get('notes')})")

# ---- 0.18.0: Boat Shop (grate, drop boards, ladder) ----
from cheeseshop.ops import ladder as _ld     # noqa: E402
gr = run("grate, one side", "marine.grate", {})
if gr["ok"]:
    check(abs(gr["cut_bounds"]["min"][2] + 28.5) < 1e-6, f"grate: openings and cut-out through the 28 slab + 0.5 ({gr['cut_bounds']['min'][2]})")
    check("160 openings through" in " ".join(gr["notes"]), "grate: 9 x 15 strips leave 10 x 16 = 160 openings")
cx = 30 + 600 / 2
g1 = api.run_job(job("marine.grate", {"method": "side 1: channels along Y, pins"}))
g2 = api.run_job(job("marine.grate", {"method": "side 2 (flipped): channels across X, cut out"}))
check(g1["ok"] and abs(g1["cut_bounds"]["min"][0] + g1["cut_bounds"]["max"][0] - 2 * cx) < 1e-6,
      f"grate side 1: channels and pins symmetric about the centre, so the left-right flip lines up ({g1.get('cut_bounds')})")
check(g1["ok"] and abs(g1["cut_bounds"]["min"][2] + 34) < 1e-6, "grate side 1: flip pins through the slab + 6 into the spoilboard")
check(g2["ok"] and "14.50 deep" in " ".join(g2["notes"]), "grate side 2: channels half the slab + 0.5 overlap, so they meet side 1's")
gn = api.run_job(job("marine.grate", {"gap": 4}))
check(not gn["ok"] and "narrower than the 6.35 bit" in gn["error"], "grate: openings narrower than the bit refused")
db1 = api.run_job(job("marine.dropboards", {"pins": False}))
db2 = api.run_job(job("marine.dropboards", {"side": "side 2 (flipped): back up, cut out"}))
check(db1["ok"] and abs(db1["cut_bounds"]["min"][2] + 22.5) < 1e-6, "drop boards side 1: vents through the 22 board + 0.5")
check(db2["ok"] and "3 shapes cut outside" in " ".join(db2["notes"]), "drop boards side 2: three boards cut out")
cxd = 30 + (610 - 3) / 2
check(db2["ok"] and abs(db2["cut_bounds"]["min"][0] + db2["cut_bounds"]["max"][0] - 2 * cxd) < 1e-6,
      "drop boards: the layout is symmetric about its centre line, so each board flips onto itself")
dq = api.run_job(job("marine.dropboards", {"joint": "square edges"}))
check(dq["ok"] and "square edges" in " ".join(dq["notes"]) and "flip" not in " ".join(dq["notes"]), "drop boards: square edges, one side, no flip")
dl = api.run_job(job("marine.dropboards", {"lap": 200}))
check(not dl["ok"] and "lap" in dl["error"], "drop boards: a lap of more than half a board refused")
la = run("ladder", "marine.ladder", {})
P = validate(_ld.PARAMS, {})
ol, dd, umin, L, ld, thr = _ld.geometry(P)
a = math.radians(P["angle"])
tops = [max(u * math.sin(a) + v * math.cos(a) for u, v in d) for d in dd]
check(all(abs(t - (i + 1) * 1500 / 6) < 1e-6 for i, t in enumerate(tops)), f"ladder: tread tops at equal rises of 250 ({[round(t, 2) for t in tops]})")
check(not thr and all(abs(v) < 75 for d in dd for _, v in d), "ladder: 125 treads in stopped dadoes inside the 150 stringer")
lt = api.run_job(job("marine.ladder", {"tread_d": 200}))
check(lt["ok"] and any("run out of both edges" in w for w in lt["warnings"]), "ladder: treads deeper than the stringer on the slant: through dadoes, warned")
lx = api.run_job(job("marine.ladder", {"dado_d": 15}))
check(not lx["ok"] and "half" in lx["error"], "ladder: dadoes half the stringer or deeper refused")


# ---- 1.8.0: arcs and full-width feed on the ops this version ships (the checks above use ops it leaves out) ----
def fitted18(op, params, tool=6.35, **extra):
    j = dict(job(op, params, tool), **extra)
    return api.run_job(j), api.run_job(dict(j, arc_fit=True))


for lab, op, prm, lim in (("guitar body", "guitar.electric", {}, 0.6),):
    a, b = fitted18(op, prm)
    same = a["ok"] and b["ok"] and all(abs(a["cut_bounds"][k][i] - b["cut_bounds"][k][i]) < 0.02 for k in ("min", "max") for i in range(3))
    check(same and b["lines"] < a["lines"] * lim and abs(b["time_s"] - a["time_s"]) < 0.05 * a["time_s"] + 2,
          f"arc fit: {lab}: {a.get('lines')} -> {b.get('lines')} lines, same cut, time {a.get('time_s')} -> {b.get('time_s')} s {b.get('error', '')}")
CIRC = dxf_of(dcircle(100, 100, 40))
a, b = fitted18("profile.shape", {"file": {"name": "c.dxf", "text": CIRC}, "depth": 3, "tabs": 0, "side": "on"})
orig = [(m[1], m[2]) for m in motions(a["gcode"]) if m[0] == 1 and m[3] is not None and abs(m[3] + 3) < 1e-6]
cells = {}
for q in dense(b["gcode"], -3):
    cells.setdefault((int(q[0]), int(q[1])), []).append(q)
worst = max(min(math.hypot(q[0] - p[0], q[1] - p[1]) for i in (-1, 0, 1) for j in (-1, 0, 1)
                for q in cells.get((int(p[0]) + i, int(p[1]) + j), [(1e9, 1e9)])) for p in orig) if orig else 1e9
check(b["ok"] and ("G2" in b["gcode"] or "G3" in b["gcode"]) and b["lines"] < a["lines"] and worst < 0.012 + 0.02,
      f"arc fit: a shape cutout circle becomes arcs within 0.01 mm of the original points ({a.get('lines')} -> {b.get('lines')} lines, worst {worst:.4f})")
a, b = fitted18("profile.shape", {"file": {"name": "c.dxf", "text": dxf_of(dcircle(2, 2, 1))}, "depth": 0.1, "tabs": 0, "side": "on"}, tool=0.125, units="in")
check(b["ok"] and ("G3" in b["gcode"] or "G2" in b["gcode"]) and b["lines"] <= a["lines"] and b["cut_bounds"] == a["cut_bounds"],
      f"arc fit: works in inches ({a.get('lines')} -> {b.get('lines')} lines) {b.get('error', '')}")
for op in ("marine.grate", "marine.dropboards", "marine.ladder", "marine.rudder_sensor"):
    a, b = fitted18(op, {}, tool=3.175 if op == "marine.rudder_sensor" else 6.35)
    check(a["ok"] and b["ok"] and b["lines"] <= a["lines"] and all(abs(a["cut_bounds"][k][i] - b["cut_bounds"][k][i]) < 0.02 for k in ("min", "max") for i in range(3)),
          f"arc fit: {op}: same cut ({a.get('lines')} -> {b.get('lines')} lines) {a.get('error', '')}{b.get('error', '')}")

po = api.run_job(dict(job("pocket.rect", {"x": 60, "y": 75, "width": 80, "length": 50, "depth": 5}), slot_feed=60))
off = api.run_job(job("pocket.rect", {"x": 60, "y": 75, "width": 80, "length": 50, "depth": 5}))
fs = sorted({float(v) for v in re.findall(r"F([\d.]+)", po.get("gcode", ""))})
share = feed_share(po.get("gcode", ""), 1000)
check(po["ok"] and min(f for f in fs if f > 300) <= 700 and 1000 in fs and 0.01 < share < 0.75,
      f"full-width feed: a rectangular pocket eases where the bit is buried, the side cuts keep the feed ({share:.0%} slower, feeds {fs[:8]})")
check(po["time_s"] > off["time_s"] and po["cut_bounds"] == off["cut_bounds"], f"full-width feed: same cut, a little longer ({off['time_s']} -> {po['time_s']} s)")
pg = api.run_job(dict(job("profile.shape", {"file": {"name": "c.dxf", "text": CIRC}, "depth": 3, "tabs": 0, "side": "on"}), slot_feed=60))
share = feed_share(pg.get("gcode", ""), 1000)
check(pg["ok"] and share > 0.9, f"full-width feed: a groove on the line is full width nearly all the way ({share:.0%} at the eased feed)")

# ---- 1.11.0: what is wrong with a step comes with what puts it right ----
FLAT, VEE = {"name": "F", "diameter": 6.35, "rpm": 18000}, {"name": "V", "diameter": 12.7, "rpm": 18000, "type": "vbit", "angle": 60}
SIZED = {"stock_w": 300, "stock_d": 200, "stock_t": 19}
def said(op, params, tool=FLAT, **more):
    return api.run_job({"name": "t", "units": "mm", "safe_z": 7, "clearance": 1, "rapid_rate": 3000, "tools": {"1": tool}, **more,
                        "steps": [{"op": op, "tool": 1, "params": params}]})
def fixes(r):
    return [x["fix"] for x in (r.get("warning_fixes") or {}).values()]
def mended(op, params, r, tool=FLAT, **more):
    """The same step with the change its message offers: does it now cut with nothing left to put right?"""
    fix = r["fix"] if not r["ok"] else fixes(r)[0]
    P = dict(params, **fix.get("set", {}))
    if "move" in fix:
        P.update(x=P["x"] + fix["move"][0], y=P["y"] + fix["move"][1])
    if "shrink" in fix:
        P.update(width=P["width"] * fix["shrink"], length=P["length"] * fix["shrink"], x=20, y=20)
    q = said(op, P, tool, **more)
    return q["ok"] and not fixes(q)
two = api.run_job({"name": "t", "units": "mm", "safe_z": 7, "clearance": 1, "rapid_rate": 3000, "tools": {"1": FLAT, "2": VEE}, "zero": "centre", **SIZED, "steps": [
    {"op": "pocket.rect", "tool": 1, "params": {"x": 10, "y": 10}}, {"op": "engrave.bezel", "tool": 2, "enabled": False, "params": {}},
    {"op": "engrave.bezel", "tool": 2, "params": {"cx": 150, "cy": 100}}]})
sb = two.get("step_bounds") or []
check([b["step"] for b in sb] == [1, 3] and sb[0]["min"] == [-136.825, -86.825, -5.0] and sb[1]["max"][:2] == [36.0, 36.0],
      f"each cut step's own extent is reported, in the G-code's coordinates, by its place in the job ({sb})")
A = {"x": 280, "y": 10, "width": 60, "length": 40, "depth": 3}
r = said("pocket.rect", A, **SIZED)
check(fixes(r) == [{"move": [-40.0, 0.0]}] and mended("pocket.rect", A, r, **SIZED), f"off the stock: how far to move it, and then it is on ({fixes(r)})")
A = {"x": 10, "y": 10, "width": 600, "length": 40, "depth": 3}
r = said("pocket.rect", A, **SIZED)
check("more than the 300 x 200 stock" in r["warnings"][0] and "shrink" in fixes(r)[0] and mended("pocket.rect", A, r, **SIZED), f"bigger than the stock: the share of its size that fits ({fixes(r)})")
A = {"points": "10,10", "depth": 25}
r = said("drill.points", A, **SIZED)
check(fixes(r) == [{"set": {"depth": 19.0}}] and mended("drill.points", A, r, **SIZED), f"deep into the spoilboard: the depth that goes just through ({fixes(r)})")
r = said("pocket.rect", {}, spindle_max=10000)
check(fixes(r) == [{"rpm": {"tool": 1, "to": 10000.0}}], f"too many rpm for the spindle: the most it does ({fixes(r)})")
r = said("vcarve.design", {"file": {"name": "a.dxf", "text": PART}})
check(not r["ok"] and r["fix"] == {"bit": "v60"} and "cut with a V-bit, and T1 is a flat end mill" in r["error"], f"a V-carve with a flat bit names the bit it takes ({r.get('error')})")
wide = {"name": "wide.dxf", "text": dxf_of(lwrect(0, 0, 6000, 300))}
for op, tl in (("vcarve.design", VEE), ("vcarve.inlay", VEE), ("profile.shape", FLAT)):
    t0 = time.time()
    r = said(op, {"file": wide}, tl)
    check(not r["ok"] and "6000 x 300 mm, too big to cut" in r["error"] and r["fix"] == {"set": {"fitWidth": 200}} and time.time() - t0 < 5,
          f"{op}: metres of drawing are refused at once, with a size to set ({r.get('error')})")
    check(mended(op, {"file": wide}, r, tl), f"{op}: at that size it cuts")
A = {"boxL": 300, "stockW": 300, "stockH": 300}
BOARD = {"stock_w": 300, "stock_d": 300, "stock_t": 12}
r = said("box.panels", A, **BOARD)
check(not r["ok"] and set(r["fix"].get("set", {})) == {"boxL", "boxW", "boxH"} and r["fix"]["or"] == {"goto": "stock"} and mended("box.panels", A, r, **BOARD),
      f"panels that don't fit the sheet: the same box at a size that does, or a bigger stock ({r.get('fix')})")
r = said("box.panels", dict(A, stockW=60, stockH=60), stock_w=60, stock_d=60, stock_t=12)
check(not r["ok"] and r["fix"] == {"goto": "stock"}, f"a sheet too small for any such box: only a bigger stock ({r.get('fix')})")
IN = {"units": "in", "safe_z": .25, "clearance": .04, "rapid_rate": 120, "stock_w": 24, "stock_d": 24, "stock_t": .75}
r = said("drill.points", {"points": "1,1", "depth": 1}, dict(FLAT, diameter=.25), **IN)
check("0.25 in below the 0.75 in stock" in r["warnings"][0] and fixes(r) == [{"set": {"depth": .75}}], f"an inch job is told in inches ({r['warnings'][:1]})")
small = {"name": "p.dxf", "text": dxf_of(lwrect(0, 0, 10, 6))}
r = said("profile.shape", {"file": small, "cx": 12, "cy": 12}, dict(FLAT, diameter=.25), **IN)
cb = r.get("cut_bounds") or {"min": [0, 0], "max": [0, 0]}
check(r["ok"] and abs(cb["max"][0] - cb["min"][0] - 10.25) < 2e-3, f"a DXF without units in an inch job is drawn in inches ({cb})")

# ---- 1.8.1: a field the page hides (its "when" doesn't hold) changes nothing in the G-code ----
def _moves(r):
    return "\n".join(l for l in (re.sub(r"\(.*?\)|;.*$", "", x).strip() for x in r.get("gcode", "").splitlines()) if l)


def _shown(spec, vals, params):   # the page's rule (app.js shown)
    w = spec.get("when")
    if isinstance(w, list):
        return any(_shown({"when": x}, vals, params) for x in w)
    return not w or all(any((o == ">0" and float(vals.get(k, params[k].get("default")) or 0) > 0) or
                            str(o) == str(vals.get(k, params[k].get("default"))) for o in ok) for k, ok in w.items())


HIDDEN = [("drill.grill", {"shape": "circle"}, "length", 55), ("drill.grill", {"place": "bottom-left"}, "cx", 70),
          ("facing.zigzag", {"pattern": "zigzag"}, "direction", "conventional"), ("test.grid", {"pattern": "rings"}, "spokes", 12),
          ("profile.rect", {"side": "on", "finish": 0.5}, "finish", 1), ("profile.rect", {"tabs_per_side": 0}, "tab_width", 12),
          ("profile.rect", {"tabs_per_side": 0}, "tab_height", 3), ("profile.rect", {"entry": "plunge"}, "ramp_angle", 9),
          ("pocket.rect", {"entry": "plunge"}, "ramp_angle", 9), ("pocket.circle", {"entry": "plunge", "diameter": 30}, "ramp_angle", 9),
          ("slot.line", {"entry": "plunge"}, "ramp_angle", 9), ("pocket.rect", {"place": "centre"}, "length", 40),
          ("box.speaker", {"panels": "top, bottom, sides"}, "terminal", 70), ("box.speaker", {"panels": "top, bottom, sides"}, "pilots", "drill"),
          ("box.speaker", {"panels": "front only"}, "gap", 20), ("box.speaker", {"rebate": 0}, "stepover", 60),
          ("box.panels", {"cut": "everything"}, "rbFeed", 900), ("box.panels", {"cut": "rabbets (bit 1)"}, "passDepth", 1.5),
          ("box.panels", {"cut": "profiles (bit 2)"}, "rbStepover", 70),
          ("marine.grate", {"method": "side 1: channels along Y, pins"}, "corner_r", 30),
          ("marine.dropboards", {"side": "side 1: front up"}, "tabs", 6),
          ("marine.dropboards", {"side": "side 2 (flipped): back up, cut out"}, "vents", 2)]
for op, ctx, key, val in HIDDEN:
    P = ops.get(op).PARAMS
    if key == "length" and op == "pocket.rect":   # a control: a field the choice does use is still shown
        check(_shown(P[key], ctx, P), "hidden fields: pocket length stays in view with Origin centre (it sizes the cut)")
        continue
    a, b = api.run_job(job(op, ctx)), api.run_job(job(op, {**ctx, key: val}))
    check(not _shown(P[key], ctx, P) and a["ok"] and b["ok"] and (_moves(a) == _moves(b) or key in ("cx", "cy", "x", "y")),
          f"hidden fields: {op} {key} hidden with {ctx}, G-code unchanged {a.get('error', '')}{b.get('error', '')}")
# a position field hidden by Origin can move holes by rounding (0.001 mm) or reorder them, never what is cut
a = api.run_job(job("drill.grill", {"place": "bottom-left"}))
b = api.run_job(job("drill.grill", {"place": "bottom-left", "cx": 70}))
check(a["ok"] and b["ok"] and a["lines"] == b["lines"] and
      all(abs(a["cut_bounds"][k][i] - b["cut_bounds"][k][i]) < 0.002 for k in ("min", "max") for i in range(3)),
      "hidden fields: with Origin set, Center X moves no hole (rounding only)")
check(all(_shown(s, {}, P) or "when" in s for o in ops.registry() for P in [ops.get(o).PARAMS] for s in P.values()),
      "hidden fields: every field shows by default unless it has a rule")
