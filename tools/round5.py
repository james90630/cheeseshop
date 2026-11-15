# ---- round 5: Python in a Web Worker, flat preview arrays, batched drawing ----
# (exec'd by mk_html.py after round 4; `s` is the page, `rep` replaces exactly once)

# Pyodide now loads inside the worker; the page itself doesn't need it (the fallback adds it)
rep('''<script src="https://cdn.jsdelivr.net/npm/pyodide@0.29.5/pyodide.js"></script>''', '')

HOST = r'''
// Runs the Python library: inside a Web Worker (so the page never freezes while a job is
// computed), or in the page itself if workers aren't available. Results come back with the
// preview points as flat Float32Arrays (x, y, z per point), transferred
// rather than copied.
function cheeseHost(post) {
  let api = null;
  return async function (m) {
    if (m.type === "init") {
      try {
        const py = await loadPyodide();
        for (const [p, text] of m.files) {
          const path = "/home/pyodide/" + p;
          py.FS.mkdirTree(path.slice(0, path.lastIndexOf("/")));
          py.FS.writeFile(path, text);
        }
        py.runPython("import sys, importlib\nif '/home/pyodide' not in sys.path: sys.path.insert(0, '/home/pyodide')\nimportlib.invalidate_caches()");
        api = py.pyimport("cheeseshop.api");
        post({ type: "ready", meta: api.list_ops_json() });
      } catch (err) { post({ type: "error", error: String(err && err.message || err) }); }
    } else if (m.type === "run") {
      const t0 = performance.now(), transfer = [];
      let r;
      try { r = JSON.parse(api.run_job_json(m.job, m.post)); }
      catch (err) { r = { ok: false, error: String(err && err.message || err) }; }
      if (r.ok && r.segments) r.segments = r.segments.map(sg => {   // points arrive flat: x, y, z, x, y, z ...
        const a = new Float32Array(sg.p);
        transfer.push(a.buffer);
        return { k: sg.k, t: sg.t, p: a };
      });
      post({ type: "result", id: m.id, ms: performance.now() - t0, result: r }, transfer);
    }
  };
}
'''

rep('''async function boot() {
  try {
    if (typeof loadPyodide !== "function") throw new Error("Couldn't reach the Pyodide CDN. Connect to the internet once; your browser caches it afterwards.");
    const py = await loadPyodide();
    const blocks = document.querySelectorAll('script[type="text/x-python"]');
    if (!blocks.length) throw new Error("No Python bundle found. Open dist/cheeseshop.html, or run python web/build_single.py.");
    for (const b of blocks) {
      const path = "/home/pyodide/" + b.dataset.path;
      py.FS.mkdirTree(path.slice(0, path.lastIndexOf("/")));
      py.FS.writeFile(path, b.textContent.replace(/^\\n/, ""));
    }
    py.runPython("import sys, importlib\\nif '/home/pyodide' not in sys.path: sys.path.insert(0, '/home/pyodide')\\nimportlib.invalidate_caches()");
    api = py.pyimport("cheeseshop.api");
    const meta = JSON.parse(api.list_ops_json());
    OPS = meta.ops; POSTS = meta.posts;
    OPS.forEach(o => OPMAP[o.id] = o);
    setStatus("ready", "Ready");
    renderJob(); run();
  } catch (e) {
    console.error(e);
    setStatus("error", "Python failed to load");
    $("#pane-job").innerHTML = `<div class="empty" style="color:var(--stop)">${esc(e.message || e)}</div>`;
  }
}''', HOST + '''const PYODIDE = "https://cdn.jsdelivr.net/npm/pyodide@0.29.5/pyodide.js";
let worker = null, runId = 0, busy = false, queued = false, alive = false;
const pyFiles = () => [...document.querySelectorAll('script[type="text/x-python"]')].map(b => [b.dataset.path, b.textContent.replace(/^\\n/, "")]);
const engineCode = () => [...document.querySelectorAll("script[data-engine]")].map(b => b.textContent).join("\\n;\\n");
function bootFailed(msg) {
  setStatus("error", "Python failed to load");
  $("#pane-job").innerHTML = `<div class="empty" style="color:var(--stop)">${esc(msg)}</div>`;
}
function onHost(m) {
  if (m.type === "alive") { alive = true; return; }
  if (m.type === "ready") {
    const meta = JSON.parse(m.meta);
    OPS = meta.ops; POSTS = meta.posts;
    OPS.forEach(o => OPMAP[o.id] = o);
    api = true;
    setStatus("ready", "Ready");
    renderJob(); run();
  } else if (m.type === "error") {
    bootFailed(m.error.includes("loadPyodide") ? "Couldn't reach the Pyodide CDN. Connect to the internet once; your browser caches it afterwards." : m.error);
  } else if (m.type === "result") {
    busy = false;
    lastRunMs = m.ms;
    if (m.id === runId) { result = m.result; renderOutput(); }
    if (queued) { queued = false; run(); } else setStatus("ready", "Ready");
  }
}
async function boot() {
  const files = pyFiles();
  if (!files.length) return bootFailed("No Python bundle found in this page.");
  try {   // normal case: the library runs in a worker built from this page's own scripts
    const src = "postMessage({ type: 'alive' });\\n" + engineCode() + "\\n" + cheeseHost.toString() +
      `\\nimportScripts(${JSON.stringify(PYODIDE)});\\nconst host = cheeseHost((m, t) => postMessage(m, t || []));\\nself.onmessage = e => host(e.data);`;
    worker = new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
    worker.onmessage = e => onHost(e.data);
    worker.onerror = e => { e.preventDefault(); worker = null; bootInPage(files); };
    worker.postMessage({ type: "init", files });
    // a browser that won't start the worker (some lock down file:// pages) gets the page fallback
    setTimeout(() => { if (!alive && worker && worker.terminate) { worker.terminate(); bootInPage(files); } }, 4000);
  } catch (e) { bootInPage(files); }
}
function bootInPage(files) {   // fallback: same host, on the page (it freezes while computing)
  (0, eval)(engineCode());
  const s = document.createElement("script");
  s.src = PYODIDE;
  s.onload = () => {
    const host = cheeseHost(m => setTimeout(() => onHost(m)));
    worker = { postMessage: m => host(m) };
    worker.postMessage({ type: "init", files });
  };
  s.onerror = () => bootFailed("Couldn't reach the Pyodide CDN. Connect to the internet once; your browser caches it afterwards.");
  document.head.appendChild(s);
}''')

rep('''function run() {
  if (!api) return;
  const t0 = performance.now();
  try { result = JSON.parse(api.run_job_json(JSON.stringify(job), job.post || "grbl")); }
  catch (e) { result = { ok: false, error: String(e.message || e) }; }
  lastRunMs = performance.now() - t0;
  renderOutput();
}''', '''function run() {   // one run at a time; edits made meanwhile are run once it's back
  if (!api) return;
  if (busy) { queued = true; return; }
  busy = true;
  runId++;
  setStatus("loading", "Working…");
  worker.postMessage({ type: "run", id: runId, job: JSON.stringify(job), post: job.post || "grbl" });
}''')

# drawing: one path per depth band (8 bands) instead of a stroke per segment
rep('''  // rapids
  ctx.setLineDash([3, 4]); ctx.strokeStyle = "rgba(214,170,74,.28)"; ctx.lineWidth = 1;
  for (const sg of result.segments) if (sg.k === "r") { ctx.beginPath(); sg.p.forEach((p, i) => { const [a, b] = proj(p); i ? ctx.lineTo(X(a), Y(b)) : ctx.moveTo(X(a), Y(b)); }); ctx.stroke(); }
  ctx.setLineDash([]);''', '''  const side = view.mode === "side";
  // rapids: one dashed path
  const rp = new Path2D();
  for (const sg of result.segments) if (sg.k === "r") {
    const p = sg.p;
    let on = false;
    for (let i = 0; i < p.length; i += 3) {
      if (p[i] !== p[i]) continue;   // NaN: position not known yet
      const sx = X(p[i]), sy = Y(side ? p[i + 2] : p[i + 1]);
      on ? rp.lineTo(sx, sy) : rp.moveTo(sx, sy);
      on = true;
    }
  }
  ctx.setLineDash([3, 4]); ctx.strokeStyle = "rgba(214,170,74,.28)"; ctx.lineWidth = 1; ctx.stroke(rp);
  ctx.setLineDash([]);''')
rep('''  // feeds: deeper = brighter
  ctx.lineWidth = 1.2; ctx.lineJoin = "round";
  for (const sg of result.segments) if (sg.k === "f") {
    // tiny segments (fine curves zoomed out) add up: draw from the last point drawn once the
    // path has moved half a pixel, instead of dropping every segment shorter than that
    let last = sg.p[0];
    for (let i = 1; i < sg.p.length; i++) {
      const p0 = last, p1 = sg.p[i], d = Math.min(1, Math.max(0, -Math.min(p0[2], p1[2]) / zr));
      const [a0, b0] = proj(p0), [a1, b1] = proj(p1);
      if (Math.abs(a1 - a0) * view.s < .5 && Math.abs(b1 - b0) * view.s < .5) {
        if (view.mode !== "side" && sg.p[i - 1][2] >= -1e-6 && p1[2] < -1e-6) {  // plunge from stock top: drill hole
          ctx.strokeStyle = `rgba(${Math.round(156 + 90 * d)},${Math.round(114 + 110 * d)},${Math.round(36 + 102 * d)},${.45 + .55 * d})`;
          ctx.beginPath(); ctx.arc(X(a1), Y(b1), 3, 0, 7); ctx.stroke();
        }
        continue;
      }
      ctx.strokeStyle = `rgba(${Math.round(156 + 90 * d)},${Math.round(114 + 110 * d)},${Math.round(36 + 102 * d)},${.45 + .55 * d})`;
      ctx.beginPath(); ctx.moveTo(X(a0), Y(b0)); ctx.lineTo(X(a1), Y(b1)); ctx.stroke();
      last = p1;
    }
  }
}''', '''  // feeds: deeper = brighter, in 8 depth bands - one path and one stroke per band. Tiny
  // segments (fine curves zoomed out) add up: a line is drawn from the last point drawn once
  // the path has moved half a pixel
  const BANDS = 8, bands = Array.from({ length: BANDS }, () => new Path2D()), holes = Array.from({ length: BANDS }, () => new Path2D());
  for (const sg of result.segments) if (sg.k === "f") {
    const p = sg.p;
    let lx = NaN, ly = NaN, lz = NaN, pz = NaN;
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i], y = p[i + 1], z = p[i + 2];
      if (x !== x) continue;
      if (lx !== lx) { lx = x; ly = y; lz = z; pz = z; continue; }
      const d = Math.min(1, Math.max(0, -Math.min(lz, z) / zr)), band = Math.round(d * (BANDS - 1));
      const sx0 = X(lx), sy0 = Y(side ? lz : ly), sx1 = X(x), sy1 = Y(side ? z : y);
      if (Math.abs(sx1 - sx0) < .5 && Math.abs(sy1 - sy0) < .5) {
        if (!side && pz >= -1e-6 && z < -1e-6) { holes[band].moveTo(sx1 + 3, sy1); holes[band].arc(sx1, sy1, 3, 0, 7); }  // plunge from the top: a hole
        pz = z;
        continue;
      }
      bands[band].moveTo(sx0, sy0); bands[band].lineTo(sx1, sy1);
      lx = x; ly = y; lz = z; pz = z;
    }
  }
  ctx.lineWidth = 1.2; ctx.lineJoin = "round";
  for (let b = 0; b < BANDS; b++) {
    const d = b / (BANDS - 1);
    ctx.strokeStyle = `rgba(${Math.round(156 + 90 * d)},${Math.round(114 + 110 * d)},${Math.round(36 + 102 * d)},${.45 + .55 * d})`;
    ctx.stroke(bands[b]); ctx.stroke(holes[b]);
  }
}''')

# simulated cut reads the flat arrays
rep('''  for (const sg of result.segments) {
    const p = sg.p, feed = sg.k === "f", st = feed ? stamp(sg.t || [3.175, "flat", 0]) : null;
    for (let k = 1; k < p.length; k++) {
      const a = p[k - 1], c = p[k];
      if (a[0] == null || c[0] == null) continue;''', '''  for (const sg of result.segments) {
    const p = sg.p, feed = sg.k === "f", st = feed ? stamp(sg.t || [3.175, "flat", 0]) : null;
    for (let k = 3; k < p.length; k += 3) {
      const a = [p[k - 3], p[k - 2], p[k - 1]], c = [p[k], p[k + 1], p[k + 2]];
      if (a[0] !== a[0] || c[0] !== c[0]) continue;''')

# SVG files: read into shapes on the page, where DOMParser exists (the worker has none)
rep("""  if (type !== "image") return { name: f.name, text: await f.text() };""", """  if (type !== "image") {
    const text = await f.text(), out = { name: f.name, text };
    if (/\\.svg$/i.test(f.name) || /<svg[\\s>]/i.test(text.slice(0, 2000))) {
      if (typeof CSEngine === "undefined" || !CSEngine.importShapes)   // the V-carve importer, on the page
        (0, eval)(["csengine.js", "vcarve.js"].map(n => document.querySelector(`script[data-engine="${n}"]`).textContent).join("\\n;\\n"));
      out.shapes = CSEngine.importShapes(f.name, text);
      if (!out.shapes.paths.length) throw new Error("no shapes found in it");
    }
    return out;
  }""")

# stock-thickness fields: when Setup has a stock thickness, show it in the op (editing it there
# changes Setup's value, which every op that asks for one uses) instead of hiding the field
rep('''  if (spec.stock && +job.stock_t > 0) return false;   // Setup's stock thickness is used
''', '')
rep('''      .map(([k, spec]) => field(spec, k, s.params[k], `steps.${i}.params.${k}`)).join("");''',
    '''      .map(([k, spec]) => spec.stock && +job.stock_t > 0
        ? field(Object.assign({}, spec, { label: spec.label + " (Setup)", help: "the job's stock thickness, shared with Setup and every operation that uses one" }), k, job.stock_t, "stock_t")
        : field(spec, k, s.params[k], `steps.${i}.params.${k}`)).join("");''')

# every operation remembers the settings you last gave it (in this browser, across visits):
# a new step of that op starts from them, not from the defaults; Reset to defaults forgets them
rep('''function setPath(path, raw, type, el) {''', '''const MEM_KEY = "cheeseshop.opmem.v1";
const MEM_SKIP = new Set(["file", "image"]);      // big or file-bound: not carried to new steps
let opMem = (() => { try { return JSON.parse(localStorage.getItem(MEM_KEY) || "{}") || {}; } catch (e) { return {}; } })();
function memSave() { try { localStorage.setItem(MEM_KEY, JSON.stringify(opMem)); } catch (e) {} }
function remember(s) {
  const op = OPMAP[s.op];
  if (!op) return;
  const params = {};
  for (const [k, v] of Object.entries(s.params || {})) if (!MEM_SKIP.has(op.params[k]?.type)) params[k] = v;
  opMem[s.op] = { params, tool: s.tool };
  memSave();
}
function recall(opId) {
  const m = opMem[opId];
  return m ? { params: structuredClone(m.params || {}), tool: job.tools[m.tool] ? +m.tool : null } : { params: {}, tool: null };
}
function setPath(path, raw, type, el) {''')
rep('''  o[keys.at(-1)] = v;
}''', '''  o[keys.at(-1)] = v;
  if (keys[0] === "steps" && (keys[2] === "params" || keys[2] === "tool") && job.steps[+keys[1]]) remember(job.steps[+keys[1]]);
}''')
rep('''    const ns = { id: uid(), op: t.dataset.op, tool: +Object.keys(job.tools)[0] || 1, enabled: true, params: {} };''',
    '''    const m = recall(t.dataset.op);
    const ns = { id: uid(), op: t.dataset.op, tool: m.tool || +Object.keys(job.tools)[0] || 1, enabled: true, params: m.params };''')
rep('''  if (a === "reset") S[i].params = {};''', '''  if (a === "reset") { S[i].params = {}; delete opMem[S[i].op]; memSave(); }''')
