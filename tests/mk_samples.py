"""Write G-code from every Cheese Shop operation (default settings) for the scanner's clean check.

    python tests/mk_samples.py out/extracted out/samples        (a last "2/3" makes only the 2nd third of them)
    node tests/t_scan.js out/samples
"""
import base64
import math
import os
import sys

sys.path.insert(0, sys.argv[1])
from cheeseshop import api, ops   # noqa: E402

out = sys.argv[2]
sys.stdout.reconfigure(encoding="utf-8")
os.makedirs(out, exist_ok=True)
PLATE = ("0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n8\n0\n90\n4\n70\n1\n10\n0\n20\n0\n10\n80\n20\n0\n10\n80\n20\n50\n10\n0\n20\n50\n"
         "0\nCIRCLE\n8\n0\n10\n20\n20\n25\n40\n8\n0\nENDSEC\n0\nEOF\n")
# lettering: an outline font when HarfBuzz is at hand (CHEESESHOP_HB), else a built-in single-line one
HB = bool(os.environ.get("CHEESESHOP_HB"))
LETTER_FONT = {"src": "google", "n": "Pinyon Script", "l": "o", "f": "PinyonScript-|400"} if HB else "hershey_script_1"
n = 0
SHARE, turn = tuple(map(int, sys.argv[3].split("/"))) if len(sys.argv) > 3 else (1, 1), 0


def mine():
    """Is the next sample in this share?"""
    global turn
    turn += 1
    return turn % SHARE[1] == SHARE[0] - 1


for op in api.list_ops():
    if not mine():
        continue
    tool = {"name": "t1", "diameter": 6.35, "rpm": 18000, "type": "flat", "feed": 1000, "plunge": 300}
    if op["id"] in ("vcarve.design", "frame.scroll", "box.vmitre", "vcarve.inlay", "text.lettering"):
        tool.update(type="vbit", angle=60 if op["id"] != "box.vmitre" else 90)
    if op["id"] == "marine.rudder_sensor":   # its M6 bore needs a bit under 6.2
        tool.update(diameter=3.175)
    params = {}
    if op["id"] == "profile.shape":   # a plate with a hole, cut through with tabs
        params = {"through": True, "file": {"name": "plate.dxf", "text": PLATE}}
    if op["id"] == "profile.cut":   # an oval cut through with tabs (every shape is checked in t_ops)
        params = {"through": True, "shape": "oval"}
    if op["id"] == "vcarve.inlay":   # the plug (its pocket is a plain V-carve), plate with a hole
        params = {"part": "plug", "file": {"name": "plate.dxf", "text": PLATE}}
    if op["id"] == "text.lettering":   # the page fetches the default font; here a font that's at hand
        params = {"font": LETTER_FONT}
    for post in ("grbl", "fluidnc", "linuxcnc", "mach"):
        job = {"name": op["id"], "units": "mm", "safe_z": 5, "clearance": 1, "rapid_rate": 3000, "post": post,
               "tools": {"1": tool}, "steps": [{"op": op["id"], "tool": 1, "params": params}]}
        if params.get("through"):
            job["stock_t"] = 12
        r = api.run_job(job, post)
        if not r["ok"]:
            print("skip", op["id"], post, r["error"][:80])
            break
        open(os.path.join(out, f"{op['id']}-{post}.nc"), "w", encoding="utf-8").write(r["gcode"])
        n += 1
# the guitar op: every Work, each with the bit it is meant for
GUITAR = {"neck back finish": (6.35, "ball"), "board radius": (6.35, "ball"), "board slots": (0.6, "flat"),
          "board dots": (3.175, "flat"), "body back carve rough": (12.7, "flat"), "body back carve finish": (12.7, "ball"),
          "body top carve rough": (12.7, "flat"), "body top carve finish": (12.7, "ball"), "body relief": (3.175, "ball")}
# a small picture for the face relief: a ring, dark (deep) between white
RING = {"name": "ring.png", "w": 64, "h": 64, "data": base64.b64encode(bytes(
    0 if 18 < math.hypot(x - 31.5, y - 31.5) < 26 else 255 for y in range(64) for x in range(64))).decode()}
for work in ("body top", "body back", "body outline", "body back carve rough", "body back carve finish",
             "body top carve rough", "body top carve finish", "body relief", "neck front", "neck back rough",
             "neck back finish", "neck outline", "board radius", "board slots", "board dots", "board outline"):
    if not mine():
        continue
    d, kind = GUITAR.get(work, (6.35, "flat"))
    params = {"work": work}
    if work == "body relief":
        params.update(relief=RING, reliefW=60, reliefD=3)
    tool = {"name": "t1", "diameter": d, "rpm": 18000, "type": kind, "feed": 1500 if d > 1 else 400,
            "plunge": 400 if d > 1 else 50}
    for post in ("grbl", "fluidnc", "linuxcnc", "mach"):
        job = {"name": work, "units": "mm", "safe_z": 5, "clearance": 1, "rapid_rate": 3000, "post": post,
               "tools": {"1": tool}, "steps": [{"op": "guitar.electric", "tool": 1, "params": params}]}
        r = api.run_job(job, post)
        if not r["ok"]:
            raise SystemExit(f"guitar {work} {post}: {r['error']}")
        open(os.path.join(out, f"guitar-{work.replace(' ', '_')}-{post}.nc"), "w", encoding="utf-8").write(r["gcode"])
        n += 1
# every built-in body shape: the routes, the back with its placed cavity, the outline and a rough top carve
from cheeseshop.ops import _guitarshapes as GS
for key in GS.ORDER[1:]:
    for work in ("body top", "body back", "body outline", "body top carve rough"):
        if not mine():
            continue
        d, kind = GUITAR.get(work, (6.35, "flat"))
        tool = {"name": "t1", "diameter": d, "rpm": 18000, "type": kind, "feed": 1500, "plunge": 400}
        params = {"work": work, "bodyShape": GS.SHAPES[key]["label"]}
        for post in ("grbl", "fluidnc", "linuxcnc", "mach"):
            job = {"name": work, "units": "mm", "safe_z": 5, "clearance": 1, "rapid_rate": 3000, "post": post,
                   "tools": {"1": tool}, "steps": [{"op": "guitar.electric", "tool": 1, "params": params}]}
            r = api.run_job(job, post)
            if not r["ok"]:
                raise SystemExit(f"guitar {key} {work} {post}: {r['error']}")
            open(os.path.join(out, f"guitar-{key}-{work.replace(' ', '_')}-{post}.nc"), "w", encoding="utf-8").write(r["gcode"])
            n += 1
# lettering on curves, as an engraving, a cutout and an inlay
LETTERS = [("lettering-circle-engrave", "text.lettering", {"font": "hershey_script_1", "layout": "circle", "radius": 40}, 1, "ball")]
if HB:
    LETTERS += [("lettering-wave-vcarve", "text.lettering", {"font": LETTER_FONT, "layout": "wave"}, 6.35, "vbit"),
                ("lettering-cutout", "profile.cut", {"shape": "lettering", "font": LETTER_FONT, "text": "Ahoy", "height": 30,
                                                       "depth": 3}, 1.5, "flat"),
                ("lettering-inlay-plug", "vcarve.inlay", {"source": "lettering", "font": LETTER_FONT, "text": "Ahoy", "height": 25,
                                                          "part": "plug"}, 6.35, "vbit")]
for name, opid, params, dia, kind in LETTERS:
    if not mine():
        continue
    if opid in getattr(ops, "OFF", ()):
        print("skip", name, f"({opid} is not in this version)")
        continue
    tool = {"name": "t1", "diameter": dia, "rpm": 18000, "type": kind, "feed": 1000, "plunge": 300}
    if kind == "vbit":
        tool["angle"] = 60
    for post in ("grbl", "fluidnc", "linuxcnc", "mach"):
        job = {"name": name, "units": "mm", "safe_z": 5, "clearance": 1, "rapid_rate": 3000, "post": post,
               "tools": {"1": tool}, "steps": [{"op": opid, "tool": 1, "params": params}]}
        r = api.run_job(job, post)
        if not r["ok"]:
            raise SystemExit(f"{name} {post}: {r['error']}")
        open(os.path.join(out, f"{name}-{post}.nc"), "w", encoding="utf-8").write(r["gcode"])
        n += 1
# 0.13: the new ops' other settings, dogbones, finish passes, copies and touch-plate probing
FLAT, BALL, V90 = (6.35, "flat", 0), (6.35, "ball", 0), (12.7, "vbit", 90)
NEW = [("pocket-star-dogbone", "pocket.shape", {"shape": "star", "dogbone": "dogbone"}, FLAT, {}),
       ("pocket-adaptive", "pocket.shape", {"pattern": "adaptive (light, deep)", "depth": 10, "shape": "oval"}, FLAT, {}),
       ("pocket-trochoidal", "pocket.shape", {"pattern": "trochoidal (loops, deep)", "depth": 10, "adaptive_stepdown": 10, "shape": "oval"}, FLAT, {}),
       ("pocket-finish-tbone", "pocket.shape", {"finish": 0.5, "dogbone": "T-bone"}, FLAT, {}),
       ("pocket-rest", "pocket.shape", {"rest": 12.7}, (3.175, "flat", 0), {}),
       ("pocket-plate-islands", "pocket.shape", {"shape": "drawing (SVG / DXF)", "file": {"name": "plate.dxf", "text": PLATE}}, FLAT, {}),
       ("profile-finish-lead", "profile.cut", {"shape": "star", "through": True, "finish": 0.5}, FLAT, {"stock_t": 12}),
       ("profile-dogbone-inside", "profile.cut", {"shape": "rectangle", "side": "inside", "dogbone": "dogbone"}, FLAT, {}),
       ("pocket-rect-dogbone", "pocket.rect", {"dogbone": "dogbone"}, FLAT, {}),
       ("edge-roundover-ball", "edge.profile", {"edge": "round-over", "size": 6}, BALL, {}),
       ("edge-chamfer-vbit", "edge.profile", {}, V90, {}),
       ("thread-internal", "thread.mill", {"mode": "internal thread", "diameter": 20}, (8, "flat", 0), {}),
       ("thread-external", "thread.mill", {"mode": "external thread", "diameter": 20}, FLAT, {}),
       ("tray-sign", "project.tray", {"kind": "sign blank"}, FLAT, {}),
       ("copies-fill", "pocket.circle", {"cx": 20, "cy": 20, "diameter": 20, "fill": True}, FLAT, {"stock_w": 120, "stock_d": 80}),
       # 0.15: curves written as arcs
       ("arcs-pocket-oval", "pocket.shape", {"shape": "oval"}, FLAT, {"arc_fit": True}),
       ("arcs-profile-star", "profile.cut", {"shape": "star", "through": True}, FLAT, {"arc_fit": True, "stock_t": 12}),
       ("arcs-guitar", "guitar.electric", {}, FLAT, {"arc_fit": True}),
       ("arcs-vcarve", "vcarve.design", {"source": "rosette", "cx": 80, "cy": 70, "size": 80, "maxDepth": 4}, (12.7, "vbit", 60), {"arc_fit": True}),
       ("slotfeed-pocket", "pocket.shape", {"shape": "star"}, FLAT, {"slot_feed": 60}),
       ("board", "project.board", {"handles": "both ends", "hang_hole": 10}, BALL, {}),
       ("board-paddle", "project.board", {"shape": "paddle (handle)", "hang_hole": 12}, FLAT, {"arc_fit": True}),
       ("flutes", "surface.flutes", {}, BALL, {}),
       ("flutes-stopped", "surface.flutes", {"ends": "stopped", "direction": "along X"}, V90, {}),
       ("reeds", "surface.flutes", {"style": "reeds"}, BALL, {}),
       ("hinge-cups", "drill.cabinet", {"hinges": 3}, FLAT, {}),
       ("shelf-pins", "drill.cabinet", {"make": "shelf pins"}, (5, "flat", 0), {}),
       ("shelf-pins-bored", "drill.cabinet", {"make": "shelf pins"}, (3.175, "flat", 0), {}),
       ("texture-dimples", "surface.texture", {"shape": "circle"}, BALL, {}),
       ("texture-waves", "surface.texture", {"pattern": "waves"}, BALL, {}),
       ("texture-basket", "surface.texture", {"pattern": "basket weave"}, V90, {}),
       ("texture-strokes", "surface.texture", {"pattern": "strokes", "shape": "star"}, BALL, {})]
NEW += [(f"joint-{j.split(':')[0].replace(' ', '-')}{'-b' if j.endswith('B') else ''}", "joint.cut", {"joint": j}, FLAT, {})
        for j in ("finger joint: board A", "finger joint: board B", "half lap", "tenon", "mortise", "bow-tie pocket", "bow-tie key")]
# 1.8.0: arcs and full-width feed on the ops this version ships too (the ones above use ops it leaves out)
NEW += [("arcs-pocket-circle", "pocket.circle", {"diameter": 40}, FLAT, {"arc_fit": True}),
        ("arcs-cutout-plate", "profile.shape", {"through": True, "file": {"name": "plate.dxf", "text": PLATE}}, FLAT, {"arc_fit": True, "stock_t": 12}),
        ("arcs-grate", "marine.grate", {}, FLAT, {"arc_fit": True}),
        ("arcs-dropboards", "marine.dropboards", {}, FLAT, {"arc_fit": True}),
        ("arcs-ladder", "marine.ladder", {}, FLAT, {"arc_fit": True}),
        ("slotfeed-pocket-rect", "pocket.rect", {}, FLAT, {"slot_feed": 60}),
        ("slotfeed-arcs-pocket-circle", "pocket.circle", {"diameter": 40}, FLAT, {"slot_feed": 60, "arc_fit": True})]
OFF = set(getattr(ops, "OFF", ()))   # ops this version doesn't ship: their samples are skipped
for name, opid, params, (dia, kind, ang), extra in NEW:
    if not mine():
        continue
    if opid in OFF:
        print("skip", name, f"({opid} is not in this version)")
        continue
    tool = {"name": "t1", "diameter": dia, "rpm": 18000, "type": kind, "angle": ang, "feed": 1000, "plunge": 300}
    for post in ("grbl", "fluidnc", "linuxcnc", "mach"):
        job = dict({"name": name, "units": "mm", "safe_z": 5, "clearance": 1, "rapid_rate": 3000, "post": post,
                    "tools": {"1": tool}, "steps": [{"op": opid, "tool": 1, "params": params}]}, **extra)
        r = api.run_job(job, post)
        if not r["ok"]:
            raise SystemExit(f"{name} {post}: {r['error']}")
        open(os.path.join(out, f"{name}-{post}.nc"), "w", encoding="utf-8").write(r["gcode"])
        n += 1
print(n, "files ->", out)
