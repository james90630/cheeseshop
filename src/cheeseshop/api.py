"""JSON-in/JSON-out entry points used by the browser UI (and anything else)."""
from __future__ import annotations
import json
from . import ops, post as posts, __version__
from .core.job import build, bit_for, JobError
from .sim.analyze import analyze


class IncompleteJob(Exception):
    """A job with steps left out was asked for as a normal export. `omitted` lists them."""
    def __init__(self, omitted):
        self.omitted = omitted
        super().__init__(incomplete_notice(omitted))


def incomplete_notice(omitted):
    """What the operator is told before a job with steps left out is exported."""
    n = len(omitted)
    return (f"{n} step{'s' if n != 1 else ''} could not be made and {'are' if n != 1 else 'is'} NOT in this G-code: "
            + "; ".join(e["error"] for e in omitted))


def require_complete(result, acknowledge=False):
    """The G-code of a run_job result, for saving or sending. A result with steps left out is
    refused (IncompleteJob) unless the caller says, in so many words, that the operator has
    acknowledged it: acknowledge=True. Direct API users get the same guard as the page."""
    if not result.get("ok"):
        raise ValueError(result.get("error") or "the job made no G-code")
    if result.get("incomplete") and not acknowledge:
        raise IncompleteJob(result["incomplete"])
    return result["gcode"]


def list_ops():
    out = []
    for oid, mod in sorted(ops.registry().items(), key=lambda kv: (kv[1].META["category"], kv[0])):
        board = getattr(mod, "THICKNESS", None)   # filled from the Stock step: the page shows the one number
        params = {**mod.PARAMS, board: {**mod.PARAMS[board], "stock": True}} if board else mod.PARAMS
        out.append({**mod.META, "bit": bit_for(oid), "params": params})
    return out


def list_posts():
    return [{"name": p.name, "label": p.label} for p in posts.POSTS.values()]


def stock_warnings(job, cuts, bounds):
    """Steps that cut off the stock set in the Stock step, or deep into the spoilboard under it: [(text, step, fix)].
    Silent while the stock size / thickness isn't set. A tool centre may run its radius + 1.5 mm past the edge
    without a warning (outlines and facing do that on purpose); a V-bit or a drill, whose centre is the cut, 1.5 mm.
    Flip pins go into the spoilboard on purpose too.
    cuts: what each step cuts with (tp.cuts); bounds: where its tool went (analyze's step_bounds)."""
    out = []
    u, k = ("in", 1 / 25.4) if job.get("units") == "in" else ("mm", 1.0)
    dp = 1 if k == 1 else 2
    sw, sd, st = (float(job.get(n) or 0) for n in ("stock_w", "stock_d", "stock_t"))
    x0, y0 = corner(job)
    by_step = {c["step"]: c for c in cuts}
    for b in bounds:
        c, lo, hi = by_step.get(b["step"]), b["min"], b["max"]
        if c is None:
            continue
        r = c["radius"] if c["kind"] in ("flat", "ball") else 0.0
        tol = r + 1.5 * k
        if sw > 0 and sd > 0:
            over = max(x0 - lo[0], hi[0] - (x0 + sw), y0 - lo[1], hi[1] - (y0 + sd))
            if over > tol:
                w, d = hi[0] - lo[0] + 2 * r, hi[1] - lo[1] + 2 * r
                if w - 2 * r <= sw + 2 * tol and d - 2 * r <= sd + 2 * tol:
                    text = f"cuts run up to {over:.{dp}f} {u} off the {sw:g} x {sd:g} stock (X {lo[0]:g} to {hi[0]:g}, Y {lo[1]:g} to {hi[1]:g})"
                    fix = {"move": [_onto(lo[0] - r, hi[0] + r, x0, sw), _onto(lo[1] - r, hi[1] + r, y0, sd)]}
                else:
                    text = f"it needs {w:.{dp - 1}f} x {d:.{dp - 1}f} {u}, more than the {sw:g} x {sd:g} stock: cuts run up to {over:.{dp}f} {u} off the edge"
                    fix = {"shrink": round(0.9 * min(sw / w, sd / d), 4)}
                out.append((f"{c['label']}: {text}", b["step"], fix))
        below = -lo[2] - st
        if st > 0 and below > 2 * k + 1e-6 and below > c["spoil"] + 0.5 * k:
            # a depth typed deeper than the board: the whole board, or part of it for a carving
            deep = [(n, f) for n, f in (("hole_depth", 1), ("depth", 1), ("maxDepth", 0.6), ("pocketDepth", 0.6))
                    if not c["thickness"] and float(c["params"].get(n) or 0) > st]
            fix = {"set": {n: round(st * f, 4) for n, f in deep[:1]}} if deep and not c["params"].get("through") else {"goto": "stock"}
            out.append((f"{c['label']}: cuts reach Z{lo[2]:g}, {below:.{dp}f} {u} below the {st:g} {u} stock - into the spoilboard",
                        b["step"], fix))
    return out


def _onto(lo, hi, start, size):
    """How far to move a cut lo..hi so it sits on a stock running size from start (the middle if it is wider)."""
    if hi - lo >= size:
        d = start + size / 2 - (lo + hi) / 2
    else:
        d = max(0.0, start - lo) or min(0.0, start + size - hi)
    return round(d, 4)


def machine_warnings(job, b):
    """The picked machine (Machine tab) against the job: a job that spans more than the machine's travel
    (rapids included, so it can't fit wherever the zero is), and a tool speed outside its spindle's range.
    Silent while the travel or the spindle range isn't known (Custom with nothing set). [(text, fix)]"""
    out = []
    u = "in" if job.get("units") == "in" else "mm"
    mid = job.get("machine_id") or ""
    name = mid if mid and mid != "Custom" else "the machine"
    if b:
        for i, ax in enumerate("XYZ"):
            lim = float(job.get("travel_" + ax.lower()) or 0)
            span = b["max"][i] - b["min"][i]
            if lim > 0 and span > lim + 1e-6:
                out.append((f"the job spans {span:.1f} {u} in {ax}, more than {name + "'s" if name != "the machine" else "the machine's"} {lim:g} {u} of {ax} travel - it can't fit on the machine",
                            {"goto": "setup"}))
    lo, hi = float(job.get("spindle_min") or 0), float(job.get("spindle_max") or 0)
    if hi > 0:
        used = {str(s.get("tool")) for s in job.get("steps") or [] if s.get("enabled", True)}
        for n, t in sorted((job.get("tools") or {}).items()):
            rpm = float(t.get("rpm") or 0)
            if str(n) in used and rpm > 0 and (rpm > hi * 1.001 or rpm < lo * 0.999):
                out.append((f"T{n} is set to {rpm:g} rpm; {name + "'s" if name != "the machine" else "the machine's"} spindle runs {f"{lo:g} to " if lo > 0 else "up to "}{hi:g} rpm - change the tool's rpm",
                            {"rpm": {"tool": int(n), "to": hi if rpm > hi else lo}}))
    return out


def older_settings(P, moves):
    """A touch plate, or a place to change bits, set in a Cheese Shop from before 1.8.0. The page has no settings for
    them any more, but a job that has them still moves the machine that way: say so. P: the post, set up for the job
    (post_for). [(text, fix)]"""
    out, old = [], "(set in an older Cheese Shop)"
    changes = [m for m in moves if m.kind == "tool" and not m.first]
    each = bool(changes) and P.probe_change
    if P.probe_start == "XYZ corner":
        what = "X, Y and Z on a corner touch plate before the first cut" + (", and Z after each bit change" if each else "")
    elif P.probe_start != "none":
        what = "Z on a touch plate before the first cut" + (" and after each bit change" if each else "")
    else:
        what = "Z on a touch plate after each bit change" if each else ""
    if what:
        out.append((f"this job stops to zero {what} {old}", {"clear": ["probe_start", "tool_change"]}))
    place = f"X{P.n(P.tc_xy[0])} Y{P.n(P.tc_xy[1])}" if P.tc_xy else ""
    if place and any(f"G0 {place}" in P.tool_change(m) for m in changes):   # a post that uses M6 leaves it to the machine
        out.append((f"this job goes to {place} for each bit change {old}", {"clear": ["tc_at"]}))
    return out


def corner(job):
    """Where the stock's front-left corner is in work coordinates (the work zero may be elsewhere)."""
    sw, sd = float(job.get("stock_w") or 0), float(job.get("stock_d") or 0)
    zero = job.get("zero", "front-left")
    zx = sw / 2 if zero == "centre" else sw if zero.endswith("right") else 0.0
    zy = sd / 2 if zero == "centre" else sd if zero.startswith("back") else 0.0
    return -zx, -zy


def post_for(job, post_name):
    P = posts.get(post_name)(units=job.get("units", "mm"), safe_z=float(job.get("safe_z", 5)))
    return P.configure(job, corner(job))


def step_times(tp, rapid_rate):
    """Minutes of each step ({step, time_s}), from the moves between its span marks."""
    out, x, y, z = [], None, None, None
    spans = getattr(tp, "spans", None) or []
    marks = {i0: (key[1], i1) for key, i0, i1 in spans}
    cur, end, t = None, -1, 0.0
    for i, m in enumerate(tp.moves):
        if i in marks:
            cur, end = marks[i]
            t = 0.0
        k = m.kind
        if k in ("rapid", "feed", "arc"):
            nx = x if m.x is None else m.x
            ny = y if m.y is None else m.y
            nz = z if m.z is None else m.z
            if None not in (x, y, z, nx, ny, nz):
                d = ((nx - x) ** 2 + (ny - y) ** 2 + (nz - z) ** 2) ** 0.5
                if k == "arc":
                    d = max(d, (m.i ** 2 + m.j ** 2) ** 0.5 * 1.5)
                t += d / (rapid_rate if k == "rapid" else m.f)
            x, y, z = nx, ny, nz
        elif k == "dwell":
            t += m.seconds / 60
        if cur is not None and i == end - 1:
            out.append({"step": cur, "time_s": round(t * 60, 1)})
            cur = None
    return out


_POST, _ANALYSIS, _LAST = {}, {}, {}   # per-step G-code and preview parts; the last full answer


def run_job(job: dict, post_name: str = "grbl"):
    try:
        tp, warnings = build(job)
        P = post_for(job, post_name)
        omitted = [{"step": e["step"], "name": e.get("name", ""), "error": e["error"]} for e in getattr(tp, "step_errors", [])]
        banner = (["INCOMPLETE JOB - NOT EVERYTHING WAS MADE. DO NOT RUN THIS FILE AS THE FINISHED PART."]
                  + [f"left out: {e['error']}" for e in omitted]) if omitted else []
        gcode = P.emit(tp, title=job.get("name") or "cheeseshop job", cache=_POST, banner=banner)   # tool changes and probing sit between the cached steps
        a = analyze(tp, rapid_rate=float(job.get("rapid_rate", 3000)), cache=_ANALYSIS)
        mx = job.get("machine")
        if mx and a["bounds"]:
            for i, ax in enumerate("XYZ"):
                lim = mx.get(ax.lower())
                if lim and (a["bounds"]["min"][i] < lim[0] or a["bounds"]["max"][i] > lim[1]):
                    warnings.append(f"{ax} travel {a['bounds']['min'][i]:g} to "
                                    f"{a['bounds']['max'][i]:g} exceeds machine limits {lim}")
        fixes = dict(getattr(tp, "fixes", {}))   # warning text -> {step, fix}: what the page offers as a button
        limits = machine_warnings(job, a.get("bounds")) + older_settings(P, tp.moves)
        checks = stock_warnings(job, getattr(tp, "cuts", []), a.get("step_bounds", [])) + [(w, None, fx) for w, fx in limits]
        fixes.update({w: {"step": n, "fix": fx} for w, n, fx in checks})
        warnings += [w for w, *_ in checks]
        return {"ok": True, "gcode": gcode, "lines": gcode.count("\n"),
                "warnings": warnings, "warning_fixes": fixes, "notes": getattr(tp, "notes", []),
                "step_errors": getattr(tp, "step_errors", []), "incomplete": omitted,
                "export_notice": incomplete_notice(omitted) if omitted else "", "step_boxes": getattr(tp, "step_boxes", []),
                "targets": getattr(tp, "targets", []),
                "step_times": step_times(tp, float(job.get("rapid_rate", 3000))), **a}
    except (JobError, KeyError, ValueError) as e:
        return {"ok": False, "error": str(e.args[0] if e.args else e), "fix": getattr(e, "fix", None),
                "step": getattr(e, "step", None), "step_errors": getattr(e, "step_errors", [])}


def split_job(job: dict, post_name: str = "grbl"):
    """One file per bit: each run of steps on the same tool as its own job (in order)."""
    steps = [s for s in job.get("steps", []) if s.get("enabled", True)]
    runs = []
    for s in steps:
        if runs and int(runs[-1][-1].get("tool", 1)) == int(s.get("tool", 1)):
            runs[-1].append(s)
        else:
            runs.append([s])
    files = []
    for k, run in enumerate(runs, 1):
        tn = int(run[0].get("tool", 1))
        sub = dict(job, steps=run, name=f"{job.get('name') or 'cheeseshop job'} - part {k} of {len(runs)}, T{tn}")
        r = run_job(sub, post_name)
        if not r.get("ok"):
            return {"ok": False, "error": f"part {k} (T{tn}): {r.get('error')}"}
        t = (job.get("tools") or {}).get(str(tn), {})
        files.append({"part": k, "tool": tn, "tool_name": t.get("name", f"T{tn}"), "gcode": r["gcode"], "time_s": r["time_s"],
                      "incomplete": r["incomplete"]})
    return {"ok": True, "files": files}


def split_job_json(job_json: str, post_name: str):
    return json.dumps(split_job(json.loads(job_json), post_name))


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
