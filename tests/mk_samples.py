"""Write G-code from every Cheese Shop operation (default settings) for the scanner's clean check.

    python tests/mk_samples.py out/extracted out/samples
    node tests/t_scan.js out/samples
"""
import os
import sys

sys.path.insert(0, sys.argv[1])
from cheeseshop import api   # noqa: E402

out = sys.argv[2]
sys.stdout.reconfigure(encoding="utf-8")
os.makedirs(out, exist_ok=True)
PLATE = ("0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n8\n0\n90\n4\n70\n1\n10\n0\n20\n0\n10\n80\n20\n0\n10\n80\n20\n50\n10\n0\n20\n50\n"
         "0\nCIRCLE\n8\n0\n10\n20\n20\n25\n40\n8\n0\nENDSEC\n0\nEOF\n")
n = 0
for op in api.list_ops():
    tool = {"name": "t1", "diameter": 6.35, "rpm": 18000, "type": "flat", "feed": 1000, "plunge": 300}
    if op["id"] in ("vcarve.design", "frame.scroll", "box.vmitre", "vcarve.inlay"):
        tool.update(type="vbit", angle=60 if op["id"] != "box.vmitre" else 90)
    if op["id"] == "marine.rudder_sensor":   # its M6 bore needs a bit under 6.2
        tool.update(diameter=3.175)
    params = {}
    if op["id"] == "profile.shape":   # a plate with a hole, cut through with tabs
        params = {"through": True, "file": {"name": "plate.dxf", "text": PLATE}}
    if op["id"] == "vcarve.inlay":   # the plug (its pocket is a plain V-carve), plate with a hole
        params = {"part": "plug", "file": {"name": "plate.dxf", "text": PLATE}}
    for post in ("grbl", "fluidnc", "linuxcnc"):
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
          "board dots": (3.175, "flat")}
for work in ("body top", "body back", "body outline", "neck front", "neck back rough", "neck back finish",
             "neck outline", "board radius", "board slots", "board dots", "board outline"):
    d, kind = GUITAR.get(work, (6.35, "flat"))
    tool = {"name": "t1", "diameter": d, "rpm": 18000, "type": kind, "feed": 1500 if d > 1 else 400,
            "plunge": 400 if d > 1 else 50}
    for post in ("grbl", "fluidnc", "linuxcnc"):
        job = {"name": work, "units": "mm", "safe_z": 5, "clearance": 1, "rapid_rate": 3000, "post": post,
               "tools": {"1": tool}, "steps": [{"op": "guitar.electric", "tool": 1, "params": {"work": work}}]}
        r = api.run_job(job, post)
        if not r["ok"]:
            raise SystemExit(f"guitar {work} {post}: {r['error']}")
        open(os.path.join(out, f"guitar-{work.replace(' ', '_')}-{post}.nc"), "w", encoding="utf-8").write(r["gcode"])
        n += 1
print(n, "files ->", out)
