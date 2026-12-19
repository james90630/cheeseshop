"""JSON-in/JSON-out entry points used by the browser UI (and anything else)."""
from __future__ import annotations
import json
from . import ops, post as posts, __version__
from .core.job import build, JobError
from .sim.analyze import analyze


def list_ops():
    out = []
    for oid, mod in sorted(ops.registry().items(), key=lambda kv: (kv[1].META["category"], kv[0])):
        out.append({**mod.META, "params": mod.PARAMS})
    return out


def list_posts():
    return [{"name": p.name, "label": p.label} for p in posts.POSTS.values()]


def stock_warnings(job, cb):
    """Cuts (tool centre, feed moves) that run off the stock set in the Stock step, or deep into
    the spoilboard under it. Silent while the stock size / thickness isn't set. A tool centre may
    run its radius + 1.5 mm past the edge without a warning: outlines and facing do that on purpose."""
    out = []
    if not cb:
        return out
    tol = max((float(t.get("diameter") or 0) / 2 for t in (job.get("tools") or {}).values()), default=0) + 1.5
    sw, sd, st = (float(job.get(k) or 0) for k in ("stock_w", "stock_d", "stock_t"))
    if sw > 0 and sd > 0:
        zero = job.get("zero", "front-left")
        zx = sw / 2 if zero == "centre" else sw if zero.endswith("right") else 0.0
        zy = sd / 2 if zero == "centre" else sd if zero.startswith("back") else 0.0
        x0, y0, x1, y1 = -zx, -zy, sw - zx, sd - zy
        over = max(x0 - cb["min"][0], cb["max"][0] - x1, y0 - cb["min"][1], cb["max"][1] - y1)
        if over > tol:
            out.append(f"cuts run up to {over:.1f} mm off the {sw:g} x {sd:g} stock (X {cb['min'][0]:g} to {cb['max'][0]:g}, "
                       f"Y {cb['min'][1]:g} to {cb['max'][1]:g}) - check the positions or the stock size")
    if st > 0 and -cb["min"][2] > st + 2 + 1e-6:
        out.append(f"cuts reach Z{cb['min'][2]:g}, {-cb['min'][2] - st:.1f} mm below the {st:g} mm stock - into the spoilboard")
    return out


_POST, _ANALYSIS, _LAST = {}, {}, {}   # per-step G-code and preview parts; the last full answer


def run_job(job: dict, post_name: str = "grbl"):
    try:
        tp, warnings = build(job)
        P = posts.get(post_name)(units=job.get("units", "mm"), safe_z=float(job.get("safe_z", 5)))
        gcode = P.emit(tp, title=job.get("name") or "cheeseshop job", cache=_POST)
        a = analyze(tp, rapid_rate=float(job.get("rapid_rate", 3000)), cache=_ANALYSIS)
        mx = job.get("machine")
        if mx and a["bounds"]:
            for i, ax in enumerate("XYZ"):
                lim = mx.get(ax.lower())
                if lim and (a["bounds"]["min"][i] < lim[0] or a["bounds"]["max"][i] > lim[1]):
                    warnings.append(f"{ax} travel {a['bounds']['min'][i]:g} to "
                                    f"{a['bounds']['max'][i]:g} exceeds machine limits {lim}")
        warnings += stock_warnings(job, a.get("cut_bounds"))
        return {"ok": True, "gcode": gcode, "lines": gcode.count("\n"),
                "warnings": warnings, "notes": getattr(tp, "notes", []),
                "step_errors": getattr(tp, "step_errors", []), "step_boxes": getattr(tp, "step_boxes", []), **a}
    except (JobError, KeyError, ValueError) as e:
        return {"ok": False, "error": str(e.args[0] if e.args else e),
                "fix": getattr(e, "fix", None), "step": getattr(e, "step", None)}


# string wrappers for Pyodide
def list_ops_json():
    return json.dumps({"version": __version__, "ops": list_ops(), "posts": list_posts()})


def run_job_json(job_json: str, post_name: str):
    """The page reruns after every edit; an unchanged job (focus moves, a re-render) is answered
    from the last result."""
    if _LAST.get("in") == (job_json, post_name):
        return _LAST["out"]
    res = run_job(json.loads(job_json), post_name)
    out = json.dumps(res)
    if res.get("ok"):   # a failure (a font still loading) is tried again next time
        _LAST.update({"in": (job_json, post_name), "out": out})
    return out
