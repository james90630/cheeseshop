import sys, hashlib
sys.path.insert(0, sys.argv[1])
from cheeseshop import api
for op, prm, d in [("stand.phone", {"phone": "Pixel 8a", "cable": "90\u00b0"}, 3.175), ("box.panels", {}, 3.175),
                   ("box.vmitre", {}, 25.4), ("vcarve.design", {"source": "rosette"}, 12), ("surface.dome", {}, 6),
                   ("pocket.rect", {"entry": "ramp"}, 6), ("drill.grill", {}, 3), ("profile.rect", {"tabs_per_side": 2}, 6)]:
    r = api.run_job({"name": "t", "units": "mm", "safe_z": 6, "tools": {"1": {"diameter": d, "rpm": 18000}},
                     "steps": [{"op": op, "tool": 1, "params": prm}]})
    print(op, r["ok"], hashlib.md5(r.get("gcode", r.get("error", "")).encode()).hexdigest()[:10], r.get("time_s"), r.get("bounds"))
