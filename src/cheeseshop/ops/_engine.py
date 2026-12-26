"""Bridge to the JavaScript generators bundled in the page (<script data-engine> blocks).

The phone stand, box, image relief, V-carve and scroll frame generators are larger tools ported
whole: their engines stay JavaScript, tested as they were, and these ops call them. In the
browser that is a direct call through Pyodide. On the command line it runs the same engine
files with Node.js (set CHEESESHOP_ENGINES to the folder holding them; default: an
`engines` folder next to the package). The G-code an engine writes is read back into
toolpath moves, so previews, posts, tool changes and time estimates work as for any op.
"""
from __future__ import annotations
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
from ..core.ir import Toolpath, Comment, Rapid, Feed
from ..core.schema import ParamError

_WORD = re.compile(r"([A-Z])\s*([-+]?(?:\d+\.?\d*|\.\d+))")
_NODE_RUNNER = r"""
const fs = require('fs'), path = require('path'), vm = require('vm');
const dir = process.argv[2], order = JSON.parse(fs.readFileSync(path.join(dir, 'order.json'), 'utf8'));
// main context: engines in a separate vm context reach globals through a slow proxy
for (const f of order) vm.runInThisContext(fs.readFileSync(path.join(dir, f), 'utf8'), {filename: f});
// lettering: fonts from the folder in CHEESESHOP_FONTS, HarfBuzz from the module in CHEESESHOP_HB
if (typeof CSFonts !== 'undefined') CSFonts.nodeInit(require);
const hb = process.env.CHEESESHOP_HB && typeof CSFonts !== 'undefined'
  ? import(require('url').pathToFileURL(process.env.CHEESESHOP_HB).href).then(m => CSFonts.setHB(m.default || m)) : Promise.resolve();
let input = ''; process.stdin.on('data', d => input += d).on('end', () => hb.then(() => {
  const q = JSON.parse(input);
  process.stdout.write(CSEngine.run(q.name, JSON.stringify(q.params)));
}));
"""


def _engines_dir():
    d = os.environ.get("CHEESESHOP_ENGINES")
    if d:
        return d
    return os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "engines")


_CALLS = {}


def call(name, params, fixes=()):
    """Run engine `name`; returns its result dict. Raises ParamError with the engine's errors.
    fixes: (text in the error, fix) pairs; the first that matches goes with the error."""
    key = name + json.dumps(params, sort_keys=True)
    r = _CALLS.get(key)
    if r is None:   # an unchanged step skips the engine and the hand-over of its (large) result
        r = json.loads(_raw(name, params))
        if r["ok"]:   # a failure (a font still loading, say) is tried again next time
            if len(_CALLS) >= 8:
                _CALLS.pop(next(iter(_CALLS)))
            _CALLS[key] = r
    if not r["ok"]:
        msg = "; ".join(r["errors"]) or f"{name} engine failed"
        m = re.match(r"font not loaded: (?:\S*/)?(\S+)", msg)
        if m:
            msg = f"font not loaded: {m[1]} is fetched from the internet the first time it is used; connect once, or pick a built-in font"
        raise ParamError(msg, fix=next((fx for text, fx in fixes if text in msg), None))
    return r


def call_box(name, params, dims, fixes=()):
    """call() for the box engines. When the panels don't fit on the sheet, the error says so plainly and its fix
    is the biggest box of the same shape that does fit (dims: its size settings), or a bigger stock."""
    try:
        return call(name, params, fixes)
    except ParamError as e:
        m = re.match(r"DOES NOT FIT:\s*(?:Could not place:\s*)?([^\n]*)", str(e))
        if not m:
            raise
    fix = {"goto": "stock"}
    for f in (0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2):
        size = {k: 5 * math.floor(params[k] * f / 5) for k in dims}
        if min(size.values()) < max(25, 3 * params["stockT"]):   # too small to be a box in this board
            break
        try:
            call(name, {**params, **size})
        except ParamError:
            continue
        fix = {"set": {k: v for k, v in size.items() if v != params[k]}, "or": {"goto": "stock"}}
        break
    raise ParamError(f"the panels don't all fit on the {params['stockW']:g} x {params['stockH']:g} sheet (no room for {m[1].strip()}): "
                     "use bigger stock, make the box smaller, or untick panels and cut them from a second sheet", fix=fix)


def _raw(name, params):
    blob = json.dumps(params)
    try:
        import js  # Pyodide: the page's CSEngine
        out = str(js.CSEngine.run(name, blob))
    except ImportError:
        d, node = _engines_dir(), shutil.which("node")
        if not (node and os.path.exists(os.path.join(d, "order.json"))):
            raise ParamError("this operation runs its generator in JavaScript: use it in the Cheese Shop page, "
                             "or install Node.js and set CHEESESHOP_ENGINES to the extracted engines folder")
        runner = os.path.join(d, "_node_runner.js")
        if not os.path.exists(runner):
            with open(runner, "w") as f:
                f.write(_NODE_RUNNER)
        p = subprocess.run([node, runner, d], input=json.dumps({"name": name, "params": params}),
                           capture_output=True, text=True, encoding="utf-8", timeout=1800)
        if p.returncode:
            raise ParamError(f"{name} engine failed: {p.stderr.strip()[-400:]}")
        out = p.stdout
    return out


def pick(r, key=None):
    """The file whose name contains `key` (the only file when key is None)."""
    files = r["files"]
    if key is None:
        if len(files) != 1:
            raise ParamError(f"Something went wrong making this step. Please report it, with this: expected one file, the generator made {len(files)}")
        return files[0]
    for f in files:
        if key in f["name"]:
            return f
    raise ParamError(f"the generator made no '{key}' file with these settings "
                     f"(it made: {', '.join(f['name'] for f in files) or 'nothing'})")


_PARSED = {}   # the job reruns on every edit; an unchanged step's file is not read again


def to_toolpath(text, ctx, dx=0.0, dy=0.0, safe_above=None):
    """Read G0/G1/G2/G3 moves (absolute mm, Z0 = stock top) into a Toolpath shifted by dx, dy.
    Spindle, tool, dwell, unit and mode words are left to the job. Rapids at or above
    `safe_above` (the engine's own safe height) go to the job's safe Z instead."""
    key = (hashlib.sha1(text.encode("utf-8")).hexdigest(), len(text), ctx.safe_z, ctx.top, dx, dy, safe_above)
    hit = _PARSED.get(key)
    if hit is None:
        hit = _parse(text, ctx, dx, dy, safe_above)
        if len(_PARSED) >= 8:
            _PARSED.pop(next(iter(_PARSED)))
        _PARSED[key] = hit
    tp = Toolpath()
    tp.moves = list(hit.moves)
    tp.x, tp.y, tp.z = hit.x, hit.y, hit.z
    return tp


def _parse(text, ctx, dx, dy, safe_above):
    tp = Toolpath()
    g, f = 0, None
    x = y = z = None
    tp.rapid(z=ctx.safe_z)
    for raw in text.splitlines():
        line = re.sub(r"\(.*?\)|;.*$", "", raw).strip().upper()
        if not line:
            continue
        w = {}
        gs = []
        for k, v in _WORD.findall(line):
            if k == "G":
                gs.append(float(v))
            else:
                w[k] = float(v)
        for gv in gs:
            if gv in (0, 1, 2, 3):
                g = int(gv)
            elif gv == 20:
                raise ParamError("Something went wrong making this step. Please report it, with this: the generator wrote inches (G20)")
        if "F" in w:
            f = w["F"]
        if not any(k in w for k in "XYZ"):
            continue
        nx = x if "X" not in w else w["X"] + dx
        ny = y if "Y" not in w else w["Y"] + dy
        nz = z if "Z" not in w else w["Z"] + ctx.top
        if g == 0:
            if safe_above is not None and "Z" in w and w["Z"] >= safe_above - 1e-9:
                nz = ctx.safe_z
            tp.rapid(nx, ny, nz)
        elif g == 1:
            tp.feed(nx, ny, nz, f=f or 100.0)
        else:
            if "I" not in w and "J" not in w:
                raise ParamError("Something went wrong making this step. Please report it, with this: an arc without I/J")
            tp.arc(nx, ny, w.get("I", 0.0), w.get("J", 0.0), g == 2, f or 100.0, z=nz)
        x, y, z = nx, ny, nz
    tp.rapid(z=ctx.safe_z)
    return tp


def finish(r, ctx, f, dx=0.0, dy=0.0, safe_above=None):
    """Warnings and notes from the engine into ctx, the file's moves as a Toolpath."""
    for w in r.get("warnings", []):
        ctx.warn(w)
    tp = to_toolpath(f["text"], ctx, dx, dy, safe_above)
    if r.get("notes"):
        text = re.sub(r"[()\n]+", " ", r["notes"]).strip()
        tp.moves.insert(0, Comment(text[:240]))
        ctx.note(text[:400])   # shown above the G-code, like any op's notes
    return tp


def meta(name, key, fallback):
    """A list an engine publishes for its op's form (phone names, pattern ids)."""
    try:
        r = json.loads(_raw("__meta__", {"of": name}))
        return (r or {}).get(key) or fallback
    except Exception:
        return fallback


def reverse_loops(tp, plunge, top=0.0):
    """Cut every closed lap the other way round (climb <-> conventional).

    A lap is a run of rapids/feeds that leaves a point and comes back to it at the same depth
    without the tool leaving the wood (an outline pass; hops over holding tabs stay below the
    stock top). Open paths (spirals,
    rasters) are left as they are. Reversed, a rapid that would now go down - stepping off a
    holding tab into the slot - becomes a plunge-feed move, so nothing rapids into wood."""
    out, pos = [], [None, None, None]
    lap, p0, travel = [], None, 0.0

    def flush():
        out.extend(m for _, _, m in lap)

    for m in tp.moves:
        if m.kind not in ("rapid", "feed"):
            flush()
            lap, p0, travel = [], None, 0.0
            out.append(m)
            if m.kind == "arc":
                pos = [m.x, m.y, m.z if m.z is not None else pos[2]]
            continue
        a = tuple(pos)
        b = tuple(pos[i] if v is None else v for i, v in enumerate((m.x, m.y, m.z)))
        pos = list(b)
        moved_xy = None not in a and (abs(a[0] - b[0]) > 1e-9 or abs(a[1] - b[1]) > 1e-9)
        if None in a or (m.kind == "rapid" and (b[2] > top + 1e-6 or (moved_xy and travel == 0))):
            flush()
            out.append(m)
            lap, p0, travel = [], None, 0.0
            continue
        if p0 is None or (travel == 0 and not moved_xy):   # vertical moves before the lap starts
            flush()
            out.append(m)
            lap, p0, travel = [], b, 0.0
            continue
        lap.append((a, b, m))
        travel += math.hypot(b[0] - a[0], b[1] - a[1])
        if travel > 1e-6 and abs(b[0] - p0[0]) < 1e-6 and abs(b[1] - p0[1]) < 1e-6 and abs(b[2] - p0[2]) < 1e-6:
            for a2, b2, m2 in reversed(lap):   # closed: run it backwards
                if m2.kind == "rapid" and a2[2] < b2[2] - 1e-9:
                    out.append(Feed(a2[0], a2[1], a2[2], plunge))
                elif m2.kind == "rapid":
                    out.append(Rapid(a2[0], a2[1], a2[2]))
                else:
                    out.append(Feed(a2[0], a2[1], a2[2], m2.f))
            lap, p0, travel = [], b, 0.0
    flush()
    tp.moves = out
    return tp
