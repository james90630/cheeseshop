import sys, time, json
sys.path.insert(0, sys.argv[1])
from cheeseshop import api
from cheeseshop.core.job import build
from cheeseshop.sim.analyze import analyze
from cheeseshop import post as posts
job = {"name":"t","units":"mm","safe_z":6,"tools":{"1":{"diameter":3.175,"rpm":18000}},
       "steps":[{"op":"stand.phone","tool":1,"params":{"phone":"Pixel 8a","cable":"90°"}},
                {"op":"surface.dome","tool":1,"params":{}}, {"op":"pocket.rect","tool":1,"params":{}}]}
api.run_job(job)
def t(f, n=3):
    best = 9e9
    for _ in range(n):
        t0 = time.perf_counter(); r = f(); best = min(best, time.perf_counter() - t0)
    return best, r
tb, (tp, w) = t(lambda: build(job))
ta, a = t(lambda: analyze(tp))
P = posts.get("grbl")(units="mm", safe_z=6)
te, g = t(lambda: posts.get("grbl")(units="mm", safe_z=6).emit(tp))
print(f"build {tb*1000:.0f} ms (incl. Node engine call)   analyze {ta*1000:.0f} ms   post {te*1000:.0f} ms   moves {len(tp.moves)}  gcode {len(g)} chars  bounds {a['bounds']}")
