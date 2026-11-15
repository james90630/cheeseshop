import sys
sys.path.insert(0, sys.argv[1])
from cheeseshop import api
for prm in [{}, {"size": "12\" round", "type": "subwoofer", "panels": "front + back"}, {"size": '6x9" oval', "type": "full-range", "rebate": 4},
            {"size": '4" round', "type": "full-range", "box": "sealed", "panels": "front + back"},
            {"size": '3" square frame', "type": "full-range", "rebate": 3}, {"size": '8" round', "type": "woofer", "portOn": "back", "ports": 2},
            {"size": '15" round', "type": "subwoofer", "sheetW": 2440, "sheetH": 1220}]:
    r = api.run_job({"name": "s", "units": "mm", "safe_z": 6, "tools": {"1": {"diameter": 6.35, "rpm": 18000}}, "steps": [{"op": "box.speaker", "tool": 1, "params": prm}]})
    print(prm, r["ok"], r.get("error", ""), r.get("lines"), round(r.get("time_s", 0) / 60, 1), "min")
    for n in r.get("notes", []): print("   ", n)
    for w in r.get("warnings", []): print("   !", w)
