"use strict";
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const uid = () => Math.random().toString(36).slice(2, 10);

// the job is kept in this browser (autosave) and comes back on the next visit; Export/Import
// moves it between browsers
const blankJob = (post = "grbl") => ({ name: "Untitled job", units: "mm", post, direction: "climb", safe_z: 5, clearance: 1, rapid_rate: 3000, arc_fit: true,
  tools: { "1": { name: "1/4 flat end mill", diameter: 6.35, rpm: 18000, center_cut: true, type: "flat", angle: 0, feed: 1000, plunge: 300 } }, steps: [] });
const SAVE_KEY = "cheeseshop.job.v1";
let saveFailed = false;
function restoreJob() {
  try { const j = JSON.parse(localStorage.getItem(SAVE_KEY) || "null"); return j && Array.isArray(j.steps) && j.tools ? j : null; }
  catch (e) { return null; }
}

let api = null, OPS = [], OPMAP = {}, POSTS = [], result = null;
// the Machine tab stands out until a machine is picked (a tap on any machine, the one already lit
// included). A job saved before 1.8.2 counts as picked: its maker already had the page set up.
const MACHINE_KEY = "cheeseshop.machine.v1";
const hadJob = !!restoreJob();
let machinePicked = (() => {
  try {
    let v = localStorage.getItem(MACHINE_KEY);
    if (v === null) { v = hadJob ? "1" : "0"; localStorage.setItem(MACHINE_KEY, v); }
    return v === "1";
  } catch (e) { return hadJob; }
})();
function pickMachine() { machinePicked = true; try { localStorage.setItem(MACHINE_KEY, "1"); } catch (e) {} }
let job = normalize(restoreJob() || blankJob());
const open = new Set();

function normalize(j) { (j.steps || []).forEach(s => { s.id ||= uid(); s.params ||= {}; if (s.enabled === undefined) s.enabled = true; }); j.tools ||= {}; return j; }
function save() {
  try { localStorage.setItem(SCAN_KEY, JSON.stringify(Object.assign({}, scanOpts, { tools: {}, fs: {} }))); } catch (e) {}
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(job)); saveFailed = false; }
  catch (e) { saveFailed = true; }   // storage off or full (a big picture): shown in the output pane
}

function setStatus(state, text) { const s = $("#status"); s.dataset.state = state; s.textContent = text; }

/* ---------- Python ---------- */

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
    } else if (m.type === "scan") {
      const t0 = performance.now(), transfer = [];
      let r;
      try { r = GScan.scan(m.text, JSON.parse(m.opts)); }
      catch (err) { r = { ok: false, error: String(err && err.message || err) }; }
      if (r.ok && r.segments) r.segments = r.segments.map(sg => {
        const a = new Float32Array(sg.p);
        transfer.push(a.buffer);
        return { k: sg.k, t: sg.t, p: a };
      });
      post({ type: "result", id: m.id, ms: performance.now() - t0, result: r }, transfer);
    } else if (m.type === "check") {   // the scanner on finished G-code, for the export guard: only what it found
      let issues = null;
      try {
        const r = GScan.scan(m.text, JSON.parse(m.opts));
        issues = (r.scan?.issues || []).filter(i => i.sev === "error" && i.n > 0).map(i => ({ id: i.id, title: i.title, n: i.n, line: i.lines?.[0]?.[0] || null }));
      } catch (err) { issues = null; }
      post({ type: "checked", id: m.id, issues });
    } else if (m.type === "run") {
      const t0 = performance.now(), transfer = [];
      let r;
      if (typeof CSFonts !== "undefined") {
        for (const [k, b] of m.fonts || []) CSFonts.put(k, b);
        if (m.hb && !CSFonts.hbReady()) try { await CSFonts.loadHB(); } catch (e) { /* the op says it isn't loaded */ }
      }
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
const PYODIDE = "https://cdn.jsdelivr.net/npm/pyodide@0.29.5/pyodide.js";
let worker = null, runId = 0, busy = false, queued = false, alive = false, runSteps = [];   // runSteps: ids of the running job's steps
const pyFiles = () => [...document.querySelectorAll('script[type="text/x-python"]')].map(b => [b.dataset.path, b.textContent.replace(/^\n/, "")]);
const engineCode = () => [...document.querySelectorAll("script[data-engine]")].map(b => b.textContent).join("\n;\n");
function bootFailed(msg) {
  setStatus("error", "Couldn't start");
  $("#pane-job").innerHTML = `<div class="empty" style="color:var(--stop)">${esc(msg)}</div>`;
}
function onHost(m) {
  if (m.type === "alive") { alive = true; return; }
  if (m.type === "checked") { const f = checkWait[m.id]; if (f) { delete checkWait[m.id]; f(m.issues); } return; }
  if (m.type === "ready") {
    const meta = JSON.parse(m.meta);
    OPS = meta.ops; POSTS = meta.posts;
    OPS.forEach(o => OPMAP[o.id] = o);
    api = true;
    setStatus("ready", "Ready");
    refreshAuto(); renderJob(); run();
  } else if (m.type === "error") {
    bootFailed(m.error.includes("loadPyodide") ? "Couldn't download the cutting engine. Connect to the internet once; after that it works offline." : m.error);
  } else if (m.type === "result") {
    busy = false;
    lastRunMs = m.ms;
    if (m.id === runId) {
      result = m.result; result.ids = runSteps;
      if (settle()) return;   // a step just added was put right: its new run is under way
      renderOutput();
    }
    if (queued) { queued = false; run(); } else setStatus(api || SCAN_ONLY ? "ready" : "loading", api || SCAN_ONLY ? "Ready" : "Loading Python");
  }
}
function bootScanOnly() {
  try {
    const src = "postMessage({ type: 'alive' });\n" + engineCode() + "\n" + cheeseHost.toString() +
      "\nconst host = cheeseHost((m, t) => postMessage(m, t || []));\nself.onmessage = e => host(e.data);";
    worker = new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
    worker.onmessage = e => onHost(e.data);
    worker.onerror = e => { e.preventDefault(); scanInPage(); };
  } catch (e) { scanInPage(); }
  setStatus("ready", "Ready");
  result = { ok: false, error: "" };
  renderJob(); renderOutput();
}
function scanInPage() {   // no worker: GScan is a plain script on this page
  const host = cheeseHost(m => setTimeout(() => onHost(m)));
  worker = { postMessage: m => host(m) };
  busy = false; run();
}
async function boot() {
  if (SCAN_ONLY) return bootScanOnly();
  const files = pyFiles();
  if (!files.length) return bootFailed("This page is damaged: download Cheese Shop again.");
  try {   // normal case: the library runs in a worker built from this page's own scripts
    const src = "postMessage({ type: 'alive' });\n" + engineCode() + "\n" + cheeseHost.toString() +
      `\nimportScripts(${JSON.stringify(PYODIDE)});\nconst host = cheeseHost((m, t) => postMessage(m, t || []));\nself.onmessage = e => host(e.data);`;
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
  s.onerror = () => bootFailed("Couldn't download the cutting engine. Connect to the internet once; after that it works offline.");
  document.head.appendChild(s);
}

/* ---------- Fonts (Lettering) ---------- */
// The font list, fetching and keeping font files, and the picker. A font field's value is
// {src: "google", n, l, f, d, w} (a catalogue family), {src: "single", id} or {src: "own", key, name}.
const FontStore = (() => {   // font files kept in this browser: fetched ones, and your own
  let db = null;
  const open = () => db || (db = new Promise((ok, no) => {
    const r = indexedDB.open("cheeseshop.fonts", 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("files"); r.result.createObjectStore("own"); };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  }));
  const tx = (store, mode, fn) => open().then(d => new Promise((ok, no) => {
    const t = d.transaction(store, mode), q = fn(t.objectStore(store));
    t.oncomplete = () => ok(q && q.result); t.onerror = () => no(t.error); t.onabort = () => no(t.error);
  }));
  return {
    get: (store, k) => tx(store, "readonly", s => s.get(k)).catch(() => undefined),
    put: (store, k, v) => tx(store, "readwrite", s => s.put(v, k)).catch(() => {}),
    del: (store, k) => tx(store, "readwrite", s => s.delete(k)).catch(() => {}),
    all: store => tx(store, "readonly", s => s.getAll()).catch(() => []),
  };
})();
let FONTCAT = null;
const fontCat = () => FONTCAT || (FONTCAT = JSON.parse(document.getElementById("fontcat")?.textContent || '{"families":[]}'));
function fontLib() {   // the font helpers (adapters/fontlib.js) on the page too
  if (typeof CSFonts === "undefined") {
    const b = document.querySelector('script[data-engine="fontlib.js"]');
    if (b) (0, eval)(b.textContent);
  }
  return typeof CSFonts === "undefined" ? null : CSFonts;
}
function fontValue(v) {
  if (typeof v === "string" && v) return { src: "single", id: v };
  return v && typeof v === "object" && v.src ? v : null;
}
function fontLabel(f) {
  f = fontValue(f);
  if (!f) return "none";
  if (f.src === "google") return f.n;
  if (f.src === "own") return f.name || "your font";
  const s = fontLib()?.SINGLE.find(x => x.id === f.id);
  return s ? s.name : f.id;
}
const cssName = n => String(n).replace(/['"\\<>;{}]/g, "");
const fontLinks = new Set();
function fontCss(f, text) {   // the style that shows text in a font (a catalogue family: its letters fetched from Google Fonts)
  if (!f) return "";
  if (f.src === "own") { ownFace(f.key); return `font-family:'csown-${cssName(f.key)}',var(--ui)`; }
  if (f.src !== "google") return "";
  previewFont(f.n, text);
  return `font-family:'${cssName(f.n)}',var(--ui)`;
}
function previewFont(name, text) {   // a small font file with just these letters, for showing a family
  const chars = [...new Set([...String(text || name)].filter(c => c.trim()))].join("") || name;
  const href = "https://fonts.googleapis.com/css2?family=" + encodeURIComponent(name).replace(/%20/g, "+") + "&text=" + encodeURIComponent(chars);
  if (fontLinks.has(href)) return;
  fontLinks.add(href);
  const l = document.createElement("link");
  l.rel = "stylesheet"; l.href = href;
  document.head.appendChild(l);
}
const ownFaces = new Set();
function ownFace(key) {   // your font, for showing on the page
  if (ownFaces.has(key) || !window.FontFace) return;
  ownFaces.add(key);
  FontStore.get("files", "o:" + key).then(b => {
    if (!b) return;
    new FontFace("csown-" + key, b).load().then(ff => document.fonts.add(ff), () => {});
  });
}
async function fontData(k) {   // a font's file: kept in this browser, or fetched (and then kept)
  let v = await FontStore.get("files", k.key);
  if (v != null) return v;
  if (k.own) return null;
  for (const u of k.urls || []) {
    try {
      const r = await fetch(u);
      if (!r.ok) continue;
      v = k.kind === "svgfont" ? await r.text() : new Uint8Array(await r.arrayBuffer());
      if (k.kind === "svgfont" && !/<glyph/.test(v)) continue;
      FontStore.put("files", k.key, v);
      return v;
    } catch (e) { /* the next address */ }
  }
  return null;
}
let fontsTo = null, fontsSent = new Set();
async function jobFonts(j) {   // the font files a run needs that the worker doesn't have yet
  const lib = fontLib();
  if (!lib || !j.steps) return {};
  const steps = j.steps.map(s => {   // fields left at their default use the op's default font
    const op = OPMAP[s.op], p = {};
    if (op) for (const [k, sp] of Object.entries(op.params)) if (sp.default !== undefined) p[k] = sp.default;
    return { ...s, params: { ...p, ...s.params } };
  });
  const need = lib.needs({ steps });
  if (!need.fonts.length) return {};
  if (fontsTo !== worker) { fontsTo = worker; fontsSent = new Set(); }
  const fonts = [];
  for (const k of need.fonts) {
    if (fontsSent.has(k.key) || k.bundled) continue;
    setStatus("loading", "Fetching " + k.label);
    const b = await fontData(k);
    if (b == null) continue;   // the op says it couldn't be loaded
    fonts.push([k.key, b]);
    fontsSent.add(k.key);
  }
  setStatus("loading", "Working…");
  return { fonts, hb: need.outline };
}

// your own font files: TTF and OTF as they are, WOFF unpacked to TTF / OTF (WOFF2 needs
// Brotli and glyph rebuilding the browser can't do for us: convert it first)
async function fontFileBytes(f) {
  let b = new Uint8Array(await f.arrayBuffer());
  const tag = String.fromCharCode(...b.slice(0, 4));
  if (tag === "wOF2") throw new Error("WOFF2 files can't be read here: convert it to TTF or OTF first (any font converter does it)");
  if (tag === "wOFF") b = await unwoff(b);
  else if (!["\0\x01\0\0", "OTTO", "true", "ttcf"].includes(tag)) throw new Error(f.name + " isn't a TTF, OTF or WOFF font file");
  return b;
}
async function unwoff(w) {
  const dv = new DataView(w.buffer, w.byteOffset, w.byteLength), n = dv.getUint16(12);
  const tabs = [];
  for (let i = 0; i < n; i++) {
    const o = 44 + i * 20;
    tabs.push({ tag: dv.getUint32(o), off: dv.getUint32(o + 4), comp: dv.getUint32(o + 8), len: dv.getUint32(o + 12), sum: dv.getUint32(o + 16) });
  }
  for (const t of tabs) {
    const raw = w.subarray(t.off, t.off + t.comp);
    t.data = t.comp < t.len ? new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer()) : raw;
  }
  let size = 12 + 16 * n;
  for (const t of tabs) size += (t.len + 3) & ~3;
  const out = new Uint8Array(size), ov = new DataView(out.buffer);
  let es = 0; while ((2 << es) <= n) es++;
  ov.setUint32(0, dv.getUint32(4)); ov.setUint16(4, n);
  ov.setUint16(6, 16 << es); ov.setUint16(8, es); ov.setUint16(10, n * 16 - (16 << es));
  let at = 12 + 16 * n;
  tabs.forEach((t, i) => {
    const o = 12 + i * 16;
    ov.setUint32(o, t.tag); ov.setUint32(o + 4, t.sum); ov.setUint32(o + 8, at); ov.setUint32(o + 12, t.len);
    out.set(t.data.subarray(0, t.len), at);
    at += (t.len + 3) & ~3;
  });
  return out;
}
function fontFileName(b, fallback) {   // the family name inside a font file (its name table)
  try {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let base = 0;
    if (dv.getUint32(0) === 0x74746366) base = dv.getUint32(12);   // a collection: its first font
    const n = dv.getUint16(base + 4);
    for (let i = 0; i < n; i++) {
      const o = base + 12 + i * 16;
      if (dv.getUint32(o) !== 0x6e616d65) continue;   // 'name'
      const t = dv.getUint32(o + 8), cnt = dv.getUint16(t + 2), str = t + dv.getUint16(t + 4), found = {};
      for (let r = 0; r < cnt; r++) {
        const q = t + 6 + r * 12, pid = dv.getUint16(q), id = dv.getUint16(q + 6), len = dv.getUint16(q + 8), off = str + dv.getUint16(q + 10);
        if (id !== 4 && id !== 1) continue;
        let s = "";
        if (pid === 3 || pid === 0) for (let c = 0; c < len; c += 2) s += String.fromCharCode(dv.getUint16(off + c));
        else if (pid === 1) for (let c = 0; c < len; c++) s += String.fromCharCode(dv.getUint8(off + c));
        if (s && !found[id]) found[id] = s;
      }
      return found[4] || found[1] || fallback;
    }
  } catch (e) { /* the file name will do */ }
  return fallback;
}
function hashBytes(b) {   // a short id for a font file (FNV-1a and the size)
  let h = 0x811c9dc5;
  for (let i = 0; i < b.length; i++) { h ^= b[i]; h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0") + b.length.toString(16);
}

const FontPicker = (() => {
  const KIND = { s: "Serif", a: "Sans", d: "Display", h: "Handwriting", m: "Mono" };
  const LIC = { o: "OFL", a: "Apache", u: "UFL", h: "Hershey" };
  // the quick filters: calligraphy first, because that is what most lettering is for
  const CHIPS = [
    ["all", "All", () => true],
    ["call", "Calligraphy", r => r.t.includes("formal script")],
    ["script", "Script", r => r.t.some(t => /script|handwritten/.test(t))],
    ["hand", "Handwriting", r => r.k.includes("h")],
    ["black", "Blackletter", r => r.t.includes("blackletter") || r.t.includes("medieval")],
    ["brush", "Brush", r => r.t.includes("brush")],
    ["serif", "Serif", r => r.k.includes("s")],
    ["sans", "Sans", r => r.k.includes("a")],
    ["display", "Display", r => r.k.includes("d")],
    ["mono", "Mono", r => r.k.includes("m")],
  ];
  let el = null, path = "", tab = "lib", chip = "call", q = "", ws = "", style = "", sample = "", rows = null, io = null;
  const $f = s => el.querySelector(s);
  function data() {
    if (rows) return rows;
    rows = fontCat().families.map((r, i) => {
      const x = r[3] || {};
      return { i, n: r[0], k: r[1][0] + (x.k || ""), l: r[1][1], f: r[2], d: x.d, w: x.w, p: x.p || "", s: x.s || [], t: x.t || [],
               lo: r[0].toLowerCase() };
    });
    return rows;
  }
  function value(r) {
    const v = { src: "google", n: r.n, l: r.l, f: r.f };
    if (r.d) v.d = r.d;
    if (r.w) v.w = r.w;
    return v;
  }
  function current() {
    const keys = path.split(".");
    let o = job;
    for (const k of keys) o = o?.[k];
    return fontValue(o);
  }
  function build() {
    el = document.createElement("div");
    el.className = "fp-back"; el.hidden = true;
    const styles = [...new Set(data().flatMap(r => r.t))].sort();
    const scripts = {};
    data().forEach(r => r.s.forEach(s => scripts[s] = (scripts[s] || 0) + 1));
    el.innerHTML = `<div class="fp" role="dialog" aria-modal="true" aria-label="Choose a font">
  <div class="fp-head"><input type="search" id="fp-q" placeholder="Search ${data().length.toLocaleString()} font families" aria-label="Search fonts"><button type="button" class="ib" data-fp="close" title="Close" aria-label="Close">${SVG('<path d="M6 6l12 12M18 6L6 18"/>')}</button></div>
  <div class="fp-tabs">
    <button type="button" class="ib" data-fp="tab" data-v="lib">Font library</button>
    <button type="button" class="ib" data-fp="tab" data-v="single">Single-line (engraving)</button>
    <button type="button" class="ib" data-fp="tab" data-v="own">Your fonts</button>
  </div>
  <div class="fp-filt" id="fp-filt">
    ${CHIPS.map(([k, n]) => `<button type="button" class="ib" data-fp="chip" data-v="${k}">${n}</button>`).join("")}
    <select id="fp-style" aria-label="Style"><option value="">Any style</option>${styles.map(t => `<option>${esc(t)}</option>`).join("")}</select>
    <select id="fp-ws" aria-label="Writing system"><option value="">Any writing system</option><option value="latin">Latin only</option>${Object.keys(scripts).sort().map(s => `<option value="${esc(s)}">${esc(s[0].toUpperCase() + s.slice(1).replace(/-/g, " "))} (${scripts[s]})</option>`).join("")}</select>
    <input id="fp-sample" placeholder="Preview text" aria-label="Preview text">
  </div>
  <div class="fp-list" id="fp-list"></div>
  <div class="fp-foot"><span id="fp-note"></span><span id="fp-count"></span></div>
</div>`;
    document.body.appendChild(el);
    el.addEventListener("click", e => {
      if (e.target === el) return close();
      const t = e.target.closest("[data-fp]");
      if (!t) return;
      const a = t.dataset.fp;
      if (a === "close") return close();
      if (a === "tab") { tab = t.dataset.v; return show(); }
      if (a === "chip") { chip = t.dataset.v; return show(); }
      if (a === "lib") return choose(value(data()[+t.dataset.i]));
      if (a === "single") return choose({ src: "single", id: t.dataset.v });
      if (a === "own") return choose({ src: "own", key: t.dataset.v, name: t.dataset.n });
      if (a === "ownload") return $("#fontfile").click();
      if (a === "owndel") { e.stopPropagation(); FontStore.del("own", t.dataset.v); FontStore.del("files", "o:" + t.dataset.v); return show(); }
    });
    el.addEventListener("keydown", e => { if (e.key === "Escape") { e.stopPropagation(); close(); } });
    let tq = 0;
    $f("#fp-q").addEventListener("input", e => { clearTimeout(tq); tq = setTimeout(() => { q = e.target.value.trim().toLowerCase(); show(); }, 120); });
    $f("#fp-style").addEventListener("change", e => { style = e.target.value; show(); });
    $f("#fp-ws").addEventListener("change", e => { ws = e.target.value; show(); });
    let ts = 0;
    $f("#fp-sample").addEventListener("input", e => { clearTimeout(ts); ts = setTimeout(() => { sample = e.target.value; show(); }, 300); });
    io = new IntersectionObserver(es => es.forEach(en => {
      if (!en.isIntersecting) return;
      io.unobserve(en.target);
      const r = data()[+en.target.dataset.i];
      previewFont(r.n, previewText());
    }), { root: $f("#fp-list"), rootMargin: "300px" });
  }
  const previewText = () => sample.trim() || "Calligraphy";
  function libRows() {
    const f = CHIPS.find(c => c[0] === chip)[2], words = q.split(/\s+/).filter(Boolean);
    return data().filter(r => f(r) && (!style || r.t.includes(style)) &&
      (!ws || (ws === "latin" ? (!r.p || r.p === "Latn") : r.s.includes(ws))) &&
      words.every(w => r.lo.includes(w) || r.t.some(t => t.includes(w))));
  }
  function meta(r) {
    const fs = fontLib()?.files(r.f) || [];
    const wts = r.w ? `weights ${r.w[0]} to ${r.w[1]}` : `${new Set(fs.map(x => x.weight)).size} weight${new Set(fs.map(x => x.weight)).size > 1 ? "s" : ""}`;
    return [KIND[r.k[0]], r.t[0], wts, fs.some(x => x.italic) ? "italic" : "", LIC[r.l]].filter(Boolean).join(" · ");
  }
  function show() {
    el.querySelectorAll('[data-fp="tab"]').forEach(b => b.classList.toggle("on", b.dataset.v === tab));
    el.querySelectorAll('[data-fp="chip"]').forEach(b => b.classList.toggle("on", b.dataset.v === chip));
    $f("#fp-filt").style.display = tab === "lib" ? "" : "none";
    $f("#fp-q").style.visibility = tab === "lib" ? "" : "hidden";
    const list = $f("#fp-list"), cur = current(), text = previewText();
    io.disconnect();
    if (tab === "lib") {
      const rs = libRows();
      list.innerHTML = rs.length ? rs.map(r => `<button type="button" class="fp-row${cur?.src === "google" && cur.n === r.n ? " cur" : ""}" data-fp="lib" data-i="${r.i}"><span class="n">${esc(r.n)}</span><span class="m">${esc(meta(r))}</span><span class="pv" style="font-family:'${cssName(r.n)}',var(--ui)">${esc(text)}</span></button>`).join("")
        : `<div class="fp-empty">No family matches. Clear the search or pick another filter.</div>`;
      list.querySelectorAll(".fp-row").forEach(b => io.observe(b));
      $f("#fp-count").textContent = `${rs.length.toLocaleString()} of ${data().length.toLocaleString()}`;
      $f("#fp-note").textContent = "Free Google fonts. Each one downloads the first time you use it, then stays in this browser.";
    } else if (tab === "single") {
      const lib = fontLib();
      list.innerHTML = lib.SINGLE.map(s => `<button type="button" class="fp-row${cur?.src === "single" && cur.id === s.id ? " cur" : ""}" data-fp="single" data-v="${s.id}"><span class="n">${esc(s.name)}</span><span class="m">${esc(s.kind)} · ${LIC[s.lic === "o" ? "o" : "h"]}${lib.isBuiltin(s.id) ? " · built in" : ""}</span><span class="pv" data-single="${s.id}"></span></button>`).join("");
      lib.SINGLE.forEach(s => singlePreview(s, text));
      $f("#fp-count").textContent = `${lib.SINGLE.length} fonts`;
      $f("#fp-note").textContent = "The bit traces each letter once. For engraving only: these can't be cut out or inlaid.";
    } else {
      FontStore.all("own").then(own => {
        if (tab !== "own") return;
        own.sort((a, b) => a.name.localeCompare(b.name));
        list.innerHTML = `<div class="fp-empty"><button type="button" class="ib" data-fp="ownload">${SVG('<path d="M4 15v5h16v-5M12 4v11M7 9l5-5 5 5"/>')}Load a font file</button> TTF, OTF or WOFF. It stays in this browser only.</div>` +
          own.map(o => { ownFace(o.key); return `<div class="fp-row${cur?.src === "own" && cur.key === o.key ? " cur" : ""}" data-fp="own" data-v="${esc(o.key)}" data-n="${esc(o.name)}" role="button" tabindex="0"><span class="n">${esc(o.name)}</span><span class="m">${(o.size / 1024).toFixed(0)} KB <button type="button" class="ib del" data-fp="owndel" data-v="${esc(o.key)}" title="Remove from this browser" aria-label="Remove">${SVG(IC.del)}</button></span><span class="pv" style="font-family:'csown-${cssName(o.key)}',var(--ui)">${esc(text)}</span></div>`; }).join("");
        $f("#fp-count").textContent = `${own.length} font${own.length === 1 ? "" : "s"}`;
        $f("#fp-note").textContent = "Fonts you loaded. Check a font's licence allows it to be used for what you make.";
      });
    }
  }
  async function singlePreview(s, text) {
    const lib = fontLib(), k = lib.pick({ src: "single", id: s.id });
    let f = lib.isBuiltin(s.id) ? lib.get(k.key) : null;
    if (!f) { const t = await fontData(k); if (t) try { f = lib.parseSvgFont(t); } catch (e) { /* shown as missing */ } }
    const box = el.querySelector(`[data-single="${s.id}"]`);
    if (!box) return;
    if (!f) { box.textContent = "(couldn't be fetched: connect to the internet)"; box.style.fontSize = "13px"; return; }
    let x = 0, d = "";
    for (const ch of text) {
      const g = f.glyphs[ch] || f.glyphs["?"];
      if (g && g.d) d += `<path transform="translate(${x} 0)" d="${esc(g.d)}"/>`;
      x += g ? g.adv : f.upem / 2;
    }
    box.innerHTML = `<svg viewBox="0 ${-f.ascent} ${Math.max(1, x)} ${f.ascent - f.descent}"><g transform="scale(1 -1)">${d}</g></svg>`;
  }
  function choose(v) {
    setPath(path, v, "font");
    close();
    renderJob(); schedule();
  }
  function close() { if (el) el.hidden = true; }
  function open(p) {
    if (!el) build();
    path = p;
    const cur = current();
    tab = cur?.src === "single" ? "single" : cur?.src === "own" ? "own" : "lib";
    const keys = p.split(".");   // the step's own text as the preview, when it has some
    const st = keys[0] === "steps" ? job.steps[+keys[1]] : null;
    const txt = st && typeof st.params?.text === "string" ? st.params.text.split("\n")[0].trim() : "";
    if (txt && !sample) { sample = txt.slice(0, 40); $f("#fp-sample").value = sample; }
    el.hidden = false;
    show();
    if (tab === "lib" && cur?.src === "google") setTimeout(() => $f(".fp-row.cur")?.scrollIntoView({ block: "center" }));
    $f("#fp-q").focus();
  }
  async function load(file) {   // your own font file, kept in this browser
    try {
      const b = await fontFileBytes(file), key = hashBytes(b);
      const name = fontFileName(b, file.name.replace(/\.[^.]+$/, ""));
      await FontStore.put("files", "o:" + key, b);
      await FontStore.put("own", key, { key, name, size: b.length, file: file.name });
      tab = "own"; show();
    } catch (e) {
      OutputFolder.toast(String(e && e.message || e));
    }
  }
  return { open, load, close };
})();
$("#fontfile").addEventListener("change", e => { const f = e.target.files[0]; e.target.value = ""; if (f) FontPicker.load(f); });

let timer = 0;
// rerun once typing pauses; after a slow run (a big relief or V-carve) wait longer, so the
// form stays responsive while you type
let lastRunMs = 0;
function schedule() { save(); clearTimeout(timer); timer = setTimeout(run, Math.min(1500, Math.max(200, 1.5 * lastRunMs))); }
function run() {   // one run at a time; edits made meanwhile are run once it's back
  if (scanOn) return runScan();
  if (!api) return;
  if (busy) { queued = true; return; }
  busy = true;
  runId++;
  setStatus("loading", "Working…");
  const id = runId, text = JSON.stringify(job), post = job.post || "grbl";
  runSteps = job.steps.map(s => s.id);
  jobFonts(job).catch(() => ({})).then(extra => worker.postMessage({ type: "run", id, job: text, post, ...extra }));
}

/* ---------- Job pane ---------- */
const UNIT = t => ({ mmv: "mm", mmf: "mm/min", length: job.units === "in" ? "in" : "mm", feed: job.units === "in" ? "in/min" : "mm/min", rpm: "rpm", percent: "%", angle: "°", time: "s" }[t] || "");
const IN = () => job.units === "in";
const SCALED_T = new Set(["length", "feed"]);
const toUnits = (spec, v) => IN() && SCALED_T.has(spec.type) && !spec.mm_only && typeof v === "number" ? +(v / 25.4).toFixed(4) : v;
const dflt = spec => spec.type === "points" && IN() && typeof spec.default === "string"
  ? spec.default.split(";").map(c => c.split(",").map(v => +(v / 25.4).toFixed(4)).join(",")).join("; ") : toUnits(spec, spec.default);
function convertParams(op, params, f, dp) {        // a step's (or remembered) settings into the other units
  const cv = v => v === "" || v == null || isNaN(+v) ? v : +(+v * f).toFixed(dp);
  for (const [k, v] of Object.entries(params || {})) {
    const sp = op?.params[k];
    if (!sp || sp.mm_only) continue;
    if (SCALED_T.has(sp.type)) params[k] = cv(v);
    else if (sp.type === "points" && Array.isArray(v)) params[k] = v.map(p => p.map(cv));
    else if (sp.type === "points" && typeof v === "string")
      params[k] = v.split(/[;\n]/).map(c => c.trim()).filter(Boolean).map(c => c.split(/[\s,]+/).filter(Boolean).map(cv).join(",")).join("; ");
  }
  return params;
}
function convertJob(j, to) {   // every size, depth and feed of a job into the other units
  const f = to === "in" ? 1 / 25.4 : 25.4, dp = to === "in" ? 5 : 3;   // 5 places: mm -> in -> mm comes back exact
  const cv = v => v === "" || v == null || isNaN(+v) ? v : +(+v * f).toFixed(dp);
  for (const k of ["stock_w", "stock_d", "stock_t", "safe_z", "clearance", "rapid_rate", "travel_x", "travel_y", "travel_z", "cut_max",
    "plate_t", "plate_lip", "probe_feed", "tc_x", "tc_y"]) if (j[k] != null) j[k] = cv(j[k]);   // the last five: jobs from before 1.8 (older_settings in api.py)
  for (const t of Object.values(j.tools)) for (const k of ["diameter", "feed", "plunge"]) if (t[k] != null) t[k] = cv(t[k]);
  for (const st of j.steps) { convertParams(OPMAP[st.op], st.params, f, dp); if (st.put) convertParams(OPMAP[st.op], st.put, f, dp); }
  j.units = to;
}

// Tap help (1.11.3): a field or an operation with help gets a small "i"; tapping it opens that help in a line under it,
// and a second tap, or a tap anywhere else, closes it. It works the same with a finger and a mouse (a hover title
// stays for the mouse). Only one is open at a time, and it stays open when the job is redrawn.
let helpOpen = "";
const helpId = s => "help-" + String(s).replace(/[^\w-]/g, "_");
// a span, not a button: inside a <label> a button would become the label's control in place of the field's box
const helpBtn = (id, name) => `<span class="hi" role="button" tabindex="0" data-act="help" data-h="${id}" aria-label="${esc(name)}: what it is" aria-expanded="${helpOpen === id}" aria-controls="${id}">i</span>`;
const helpLine = (id, html) => `<span class="hl" id="${id}"${helpOpen === id ? "" : " hidden"}>${html}</span>`;
// help for a row of choices that isn't a field(): its name with the "i", and the help line, to go inside its .f
const fh = (path, name, help) => { const id = helpId(path), cut = name.lastIndexOf(" ") + 1; return [`<span>${esc(name.slice(0, cut))}<span class="nw">${esc(name.slice(cut))}${helpBtn(id, name)}</span></span>`, helpLine(id, esc(help))]; };
const fw = (path, name, help, inner) => { const [a, b] = fh(path, name, help); return `<div class="f wide" title="${esc(name + ": " + help)}">${a}${inner}${b}</div>`; };
function setHelp(id) {
  const was = helpOpen && document.getElementById(helpOpen);
  if (was) { was.hidden = true; was.parentElement.classList.remove("hopen"); document.querySelectorAll(`[data-h="${helpOpen}"]`).forEach(b => b.setAttribute("aria-expanded", "false")); }
  helpOpen = id && id !== helpOpen ? id : "";
  const now = helpOpen && document.getElementById(helpOpen);
  if (now) { now.hidden = false; now.parentElement.classList.add("hopen"); document.querySelectorAll(`[data-h="${helpOpen}"]`).forEach(b => b.setAttribute("aria-expanded", "true")); }
  else helpOpen = "";
}
document.addEventListener("click", e => {
  const b = e.target.closest?.('[data-act="help"]');
  if (b) { e.preventDefault(); setHelp(b.dataset.h); return; }   // preventDefault: a tap on it doesn't focus the field's box
  if (helpOpen && !e.target.closest?.(".hl")) setHelp("");
});
document.addEventListener("keydown", e => {
  const b = e.target.closest?.('[data-act="help"]');
  if (b && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setHelp(b.dataset.h); }
  else if (e.key === "Escape" && helpOpen) setHelp("");
});

const usSpell = t => t.replace(/centred/g, "centered").replace(/centre/g, "center").replace(/Centre/g, "Center").replace(/anticlockwise/g, "counterclockwise").replace(/luminium/g, "luminum");
function field(spec, key, value, path) {
  const val = value ?? dflt(spec) ?? "";
  const hid = helpId(path), hb = spec.help ? helpBtn(hid, spec.label || key) : "";
  // the last word, the unit and the "i" stay together, so the "i" never wraps onto a line of its own
  const words = String(spec.label || key), cut = words.lastIndexOf(" ") + 1, unit = UNIT(spec.type) ? `&nbsp;<span class="u">${UNIT(spec.type)}</span>` : "";
  const lab = hb ? `<span>${esc(words.slice(0, cut))}<span class="nw">${esc(words.slice(cut))}${unit}${hb}</span></span>` : `<span>${esc(words)}${unit}</span>`;
  const hl = spec.help ? helpLine(hid, esc(spec.help)) : "";
  const tip = `title="${esc((spec.label || key) + (spec.help ? ": " + spec.help : ""))}"`;
  const d = `data-path="${path}" data-type="${spec.type}"`;
  // a choice can show other words than the value it stores (a saved job keeps the value): "labels": {value: words}
  // (and US spelling for the values that have the other one: "centre" stays "centre" in the job)
  const optLab = o => spec.labels?.[o] ?? usSpell(String(o));
  switch (spec.type) {
    case "bool": return `<div class="f wide" ${tip}>${lab}${seg(path, "bool", [[true, "On"], [false, "Off"]], !!val)}${hl}</div>`;
    case "choice":
      // a long list (phones, patterns) would be a wall of buttons: a drop-down instead
      if (spec.options.length > 8) return `<label class="f wide" ${tip}>${lab}<select ${d}>${spec.options.map(o => `<option value="${esc(o)}"${String(o) === String(val) ? " selected" : ""}>${esc(optLab(o))}</option>`).join("")}</select>${hl}</label>`;
      // names too long for a third of the row get all of it; on a phone, so do more than six
      return `<div class="f wide${spec.options.some(o => String(optLab(o)).length > 14) ? " full" : spec.options.length > 6 ? " many" : ""}" ${tip}>${lab}${seg(path, "choice", spec.options.map(o => [o, optLab(o)]), val)}${hl}</div>`;
    case "longtext": return `<label class="f wide" ${tip}>${lab}<textarea ${d} rows="5" spellcheck="false">${esc(val)}</textarea>${hl}</label>`;
    case "file": case "image": {
      const has = val && typeof val === "object" && (val.text || val.data);
      const info = !has ? "none loaded" : spec.type === "image" ? `${esc(val.name || "picture")} · ${val.w} × ${val.h} px` : `${esc(val.name || "file")} · ${(val.text.length / 1024).toFixed(1)} KB`;
      return `<div class="f wide full" ${tip}>${lab}<span class="filebox"><button type="button" class="ib" data-act="loadfile" data-path="${path}" data-type="${spec.type}" data-accept="${esc(spec.accept || (spec.type === "image" ? "image/*" : ""))}">${SVG('<path d="M4 15v5h16v-5M12 4v11M7 9l5-5 5 5"/>')}Load</button><span class="fname">${info}</span>${has ? `<button type="button" class="ib del" data-act="clearfile" data-path="${path}" title="Remove" aria-label="Remove">${SVG(IC.del)}</button>` : ""}</span>${hl}</div>`;
    }
    case "font": {
      const f = fontValue(val);
      return `<div class="f wide full" ${tip}>${lab}<span class="filebox"><button type="button" class="ib" data-act="pickfont" data-path="${path}">${SVG('<path d="M3 19L8.5 5h1L15 19M5.2 14h7.6"/><path d="M15.5 12.5c1-1.4 2.4-2 3.7-1.6 1.2.4 1.5 1.6 1.3 3.1L20 19M20.4 15.2c-2.4-.4-4.6.2-4.7 2-.1 1.4 1.4 2.1 2.8 1.6 1.2-.4 1.8-1.4 1.9-2.7"/>')}Choose</button><span class="fname fontname" style="${fontCss(f, fontLabel(f))}">${esc(fontLabel(f))}</span></span>${hl}</div>`;
    }
    case "points": return `<label class="f wide" ${tip}>${lab}<textarea ${d} rows="2" placeholder="x,y; x,y">${esc(Array.isArray(val) ? val.map(p => p.join(",")).join("; ") : val)}</textarea>${hl}</label>`;
    case "text": return `<label class="f wide" ${tip}>${lab}<input ${d} value="${esc(val)}">${hl}</label>`;
    default: {
      const step = spec.type === "int" ? 1 : "any";
      const mm = `${spec.min != null ? `min="${toUnits(spec, spec.min)}"` : ""} ${spec.max != null ? `max="${toUnits(spec, spec.max)}"` : ""}`;
      return `<label class="f" ${tip}>${lab}<input type="number" inputmode="decimal" step="${step}" ${mm} ${d} value="${esc(val)}">${hl}</label>`;
    }
  }
}

// a field with "when": {other: [values]} only shows while each other field has one of those values
// (">0" stands for any number above zero: tab sizes show while there are tabs); a list of such
// conditions shows the field when any one of them holds. Hidden fields keep their values, and the
// G-code doesn't change: a field is hidden only when the current choices don't use it.
function shown(spec, vals, all) {
  if (Array.isArray(spec.when)) return spec.when.some(w => shown({ when: w }, vals, all));
  return !spec.when || Object.entries(spec.when).every(([k, ok]) => {
    const v = vals[k] ?? all[k]?.default;
    return ok.some(o => o === ">0" ? +v > 0 : String(o) === String(v));
  });
}
// the fields another field's "when" looks at: changing one of these redraws the step
const controls = op => new Set(Object.values(op.params).flatMap(s => [].concat(s.when || []).flatMap(w => Object.keys(w))));
// a field's label can follow a choice: "label_when": [[{shape: ["circle"]}, "Diameter"], ...]
const labelFor = (spec, vals, all) => {
  const hit = (spec.label_when || []).find(([w]) => shown({ when: w }, vals, all));
  return hit ? Object.assign({}, spec, { label: hit[1] }) : spec;
};

// a row of buttons that sets job[path]; replaces every <select>
function seg(path, type, opts, cur) {
  return `<span class="seg pick">${opts.map(([v, lab, tip]) => `<button type="button" data-act="pick" data-path="${path}" data-type="${type}" data-v="${esc(v)}" aria-pressed="${String(v) === String(cur)}"${tip ? ` title="${esc(tip)}"` : ""}>${esc(lab)}</button>`).join("")}</span>`;
}
const toolSeg = (i, sel) => seg(`steps.${i}.tool`, "int", Object.keys(job.tools).sort((a, b) => a - b).map(n => [n, "T" + n, `T${n}: ${job.tools[n].name || "bit"}`]), sel);
const POSTSHORT = { grbl: "GRBL", fluidnc: "FluidNC", fluidnc_m6: "FluidNC M6", linuxcnc: "LinuxCNC", mach: "Mach3/4" };

// Machine presets: [make, model, controller, X, Y, Z travel in mm (0 = built to size), spindle rpm low, high
// (0 = not published)]. From the makers' spec pages (Dec 2026); the generic rows are typical sizes.
// grblHAL, Carbide Motion, Easel and BlackBox machines all take the GRBL output.
// make, model, controller, travel X Y Z (mm), spindle min and max rpm, top cutting feed (mm/min), class
// (light, hobby, rigid: how hard Auto feeds pushes it), router dial chart. The top feed and class are
// conservative figures for the machine's build, not the maker's rapid speed; both can be changed.
const MACHINES = [
  ["Carbide 3D", "Shapeoko 4 Standard", "grbl", 445, 445, 102, 12000, 30000, 5000, "hobby", "carbide"],
  ["Carbide 3D", "Shapeoko 4 XL", "grbl", 838, 445, 102, 12000, 30000, 5000, "hobby", "carbide"],
  ["Carbide 3D", "Shapeoko 4 XXL", "grbl", 838, 838, 102, 12000, 30000, 5000, "hobby", "carbide"],
  ["Carbide 3D", "Shapeoko 5 Pro 4x2", "grbl", 1237, 623, 155, 12000, 30000, 10000, "rigid", "carbide"],
  ["Carbide 3D", "Shapeoko 5 Pro 4x4", "grbl", 1237, 1237, 155, 12000, 30000, 10000, "rigid", "carbide"],
  ["Carbide 3D", "Nomad 3", "grbl", 203, 203, 76, 9000, 24000, 2000, "rigid", null],
  ["Genmitsu", "3018-PROVer V2", "grbl", 290, 180, 40, 0, 0, 1000, "light", null],
  ["Genmitsu", "PROVerXL 4030 V2", "grbl", 400, 300, 110, 0, 10000, 2500, "hobby", null],
  ["Genmitsu", "4040-PRO", "grbl", 400, 400, 78, 0, 9000, 2500, "light", null],
  ["Lunyee", "3018 Pro Max", "grbl", 300, 180, 80, 0, 12000, 1500, "light", null],
  ["Lunyee", "3018 Pro Ultra", "grbl", 300, 180, 80, 0, 12000, 1500, "light", null],
  ["Sienci Labs", "LongMill MK2.5 12x30", "grbl", 820, 358, 125, 10000, 30000, 4000, "hobby", "makita"],
  ["Sienci Labs", "LongMill MK2.5 30x30", "grbl", 820, 872, 125, 10000, 30000, 4000, "hobby", "makita"],
  ["Sienci Labs", "LongMill MK2.5 48x30", "grbl", 1280, 872, 125, 10000, 30000, 4000, "hobby", "makita"],
  ["Sienci Labs", "LongMill MK3 30x30", "grbl", 813, 813, 130, 0, 0, 4000, "hobby", null],
  ["Sienci Labs", "LongMill MK3 48x30", "grbl", 1245, 813, 130, 0, 0, 4000, "hobby", null],
  ["Sienci Labs", "AltMill 2x4", "grbl", 1265, 635, 174, 7500, 24000, 10000, "rigid", null],
  ["Sienci Labs", "AltMill 4x4", "grbl", 1265, 1251, 174, 7500, 24000, 10000, "rigid", null],
  ["Sienci Labs", "AltMill 4x8", "grbl", 1265, 2460, 210, 7500, 24000, 10000, "rigid", null],
  ["Inventables", "X-Carve Pro 4x2", "grbl", 1219, 610, 102, 8000, 24000, 7500, "rigid", null],
  ["Inventables", "X-Carve Pro 4x4", "grbl", 1219, 1219, 102, 8000, 24000, 7500, "rigid", null],
  ["OpenBuilds", "LEAD 1010", "grbl", 730, 810, 100, 0, 0, 3000, "hobby", null],
  ["OpenBuilds", "LEAD 1515", "grbl", 1170, 1250, 90, 0, 0, 3000, "hobby", null],
  ["FoxAlien", "Masuter Pro", "grbl", 400, 400, 60, 0, 10000, 3000, "hobby", null],
  ["Two Trees", "TTC450 Pro", "grbl", 460, 460, 80, 0, 8000, 2000, "light", null],
  ["BobsCNC", "E4", "grbl", 610, 610, 85, 0, 30000, 3000, "hobby", null],
  ["BobsCNC", "KL744", "grbl", 1219, 1219, 127, 10000, 30000, 4000, "hobby", null],
  ["V1 Engineering", "LowRider 4", "fluidnc", 0, 0, 0, 0, 0, 2500, "hobby", null],
  ["V1 Engineering", "MPCNC Primo", "fluidnc", 0, 0, 0, 0, 0, 1500, "light", null],
  ["Generic", "3018 (most brands)", "grbl", 300, 180, 45, 0, 10000, 1000, "light", null],
  ["Generic", "6040 (Mach3)", "mach", 600, 400, 60, 0, 24000, 3000, "rigid", null],
];
const MAKES = [...new Set(MACHINES.map(m => m[0]))];
// The Machine picker works on a draft: tapping makes, models and Custom changes nothing until Save
// machine, which stores it, closes the picker and goes back to where you were. Cancel drops the draft.
let machMake = "", machOpen = false, mdraft = null, machBack = "stock";
const MKEYS = ["machine_id", "post", "travel_x", "travel_y", "travel_z", "spindle_min", "spindle_max", "cut_max", "mclass", "dial"];
const fmtN = v => +(+v).toFixed(IN() ? 2 : 0);
const isCustom = m => !m.machine_id || m.machine_id === "Custom";
const makeOf = m => isCustom(m) ? (m.machine_id ? "Custom" : "") : MACHINES.find(r => m.machine_id === r[0] + " " + r[1])?.[0] || "";
function machStart() {   // open the picker on a copy of the job's machine
  mdraft = Object.fromEntries(MKEYS.map(k => [k, job[k]]));
  if (!machinePicked) mdraft.machine_id = undefined;   // nothing chosen yet: Save waits for a choice
  machMake = makeOf(mdraft); machOpen = true;
}
function draftModel(i) {
  const [mk, md, post, x, y, z, lo, hi, top, cls, dial] = MACHINES[i], k = IN() ? 1 / 25.4 : 1;
  Object.assign(mdraft, { machine_id: `${mk} ${md}`, post, travel_x: +(x * k).toFixed(3), travel_y: +(y * k).toFixed(3),
    travel_z: +(z * k).toFixed(3), spindle_min: lo, spindle_max: hi, cut_max: +(top * k).toFixed(2), mclass: cls, dial: dial || "" });
}
function machSave() {
  for (const k of MKEYS) if (mdraft[k] !== undefined) job[k] = mdraft[k];
  pickMachine(); mdraft = null; machOpen = false; machMake = "";
  section = machBack && machBack !== "setup" ? machBack : "stock";
}
function machInfo(m) {
  const travel = +m.travel_x > 0 && +m.travel_y > 0 ? `${fmtN(m.travel_x)} × ${fmtN(m.travel_y)}${+m.travel_z > 0 ? " × " + fmtN(m.travel_z) : ""} ${UNIT("length")} travel` : "work area not set, so the job size isn't checked";
  const spin = +m.spindle_max > 0 ? ` · spindle ${+m.spindle_min > 0 ? (+m.spindle_min).toLocaleString() + " to " : "up to "}${(+m.spindle_max).toLocaleString()} rpm` : "";
  const cls = CSFeeds.CLASSES[m.mclass] ? ` · ${CSFeeds.CLASSES[m.mclass].label.toLowerCase()} machine` : "";
  const top = +m.cut_max > 0 ? `, cuts up to ${(+m.cut_max).toLocaleString()} ${UNIT("feed")}` : "";
  return travel + spin + cls + top;
}
const machName = m => isCustom(m) ? "Custom machine" : m.machine_id;
function machineBlock() {
  if (!machOpen && !machinePicked) machStart();   // nothing picked yet: the picker is the tab
  if (!machOpen) return `<div class="f wide" style="margin-bottom:0">Machine</div>
      <button class="ib wide-btn mach-cur" data-act="machopen" title="Pick another machine">${SVG(IC.gear)}<span class="mn">${esc(machName(job))}</span><span class="mp">${esc(POSTSHORT[job.post] || job.post)}</span><span class="mc">Change</span></button>
      <div class="help mach-info">${machInfo(job)}</div>`;
  const d = mdraft, chosen = d.machine_id !== undefined;
  const custom = chosen && isCustom(d);
  const models = machMake && machMake !== "Custom" ? `<div class="opbar sub mach">${MACHINES.map((m, i) => m[0] !== machMake ? "" : `<button class="ib ${d.machine_id === m[0] + " " + m[1] ? "on" : ""}" data-act="machmodel" data-v="${i}">${esc(m[1])}<span class="ms">${POSTSHORT[m[2]]}</span></button>`).join("")}</div>` : "";
  const own = !custom ? "" : `
      <div class="f wide">Controller${seg("mdraft.post", "text", POSTS.map(p => [p.name, POSTSHORT[p.name] || p.label]), d.post)}</div>
      <div class="grid">
        ${field({ type: "length", label: "Travel X", help: "0 = not known (not checked)." }, "", d.travel_x ?? 0, "mdraft.travel_x")}
        ${field({ type: "length", label: "Travel Y", help: "0 = not known (not checked)." }, "", d.travel_y ?? 0, "mdraft.travel_y")}
        ${field({ type: "length", label: "Travel Z", help: "0 = not known (not checked)." }, "", d.travel_z ?? 0, "mdraft.travel_z")}
        ${field({ type: "rpm", label: "Spindle min", help: "0 = not known (not checked)." }, "", d.spindle_min ?? 0, "mdraft.spindle_min")}
        ${field({ type: "rpm", label: "Spindle max", help: "0 = not known (not checked)." }, "", d.spindle_max ?? 0, "mdraft.spindle_max")}
        ${field({ type: "feed", label: "Top cutting feed", help: "The fastest speed Auto will cut at. 0 = 3000 mm/min." }, "", d.cut_max ?? 0, "mdraft.cut_max")}
      </div>
      ${fw("mdraft.mclass", "Machine build", "How hard Auto feeds pushes this machine.", seg("mdraft.mclass", "text", Object.entries(CSFeeds.CLASSES).map(([k, c]) => [k, c.label]), d.mclass || "hobby"))}
      <div class="help">${esc((CSFeeds.CLASSES[d.mclass] || CSFeeds.CLASSES.hobby).help)}</div>`;
  const pick = chosen && !custom ? `<div class="mach-pick"><b>${esc(d.machine_id)}</b> · ${esc(POSTSHORT[d.post] || d.post)}<br>${machInfo(d)}</div>` : "";
  return `<div class="f wide" style="margin-bottom:0">Machine: tap a make, then its model</div>
      <div class="opbar mach">${MAKES.concat("Custom").map(mk => `<button class="ib grp ${machMake === mk ? "on" : ""}" data-act="machmake" data-v="${esc(mk)}" aria-expanded="${machMake === mk}">${esc(mk)}</button>`).join("")}</div>
      ${models}${own}${pick}
      <div class="mach-acts">${chosen ? `<button class="ib solid" data-act="machsave">${SVG('<path d="M5 12l5 5 9-10"/>')}Save machine</button>` : ""}${machinePicked ? `<button class="ib" data-act="machcancel">Cancel</button>` : ""}</div>`;
}

const toolNums = () => Object.keys(job.tools).map(Number).sort((a, b) => a - b);
const stepsUsing = n => job.steps.map((s, i) => +s.tool === +n ? i + 1 : 0).filter(Boolean);
const stepList = a => (a.length > 1 ? "steps " : "step ") + a.join(", ");
const SVG = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const OPICON = {
  "facing.zigzag": '<path d="M3 5h18v4.5H3V14h18v4.5H3"/>',
  "pocket.rect": '<rect x="3" y="5" width="18" height="14" rx="1.5"/><rect x="8" y="9.5" width="8" height="5" rx="1"/>',
  "pocket.circle": '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4"/>',
  "drill.points": '<circle cx="5.5" cy="12" r="2.2"/><circle cx="12" cy="12" r="2.2"/><circle cx="18.5" cy="12" r="2.2"/>',
  "profile.rect": '<rect x="3" y="5" width="18" height="14" rx="1.5" stroke-dasharray="4 2.5"/>',
  "slot.line": '<rect x="2.5" y="9" width="19" height="6" rx="3"/>',
  "drill.boltcircle": '<circle cx="12" cy="12" r="8" stroke-dasharray="2 3" opacity=".5"/><circle cx="12" cy="4" r="1.8"/><circle cx="19" cy="16" r="1.8"/><circle cx="5" cy="16" r="1.8"/>',
  "drill.grill": '<circle cx="12" cy="12" r="9.5" opacity=".5"/><circle cx="8" cy="9" r="1.2"/><circle cx="12" cy="9" r="1.2"/><circle cx="16" cy="9" r="1.2"/><circle cx="10" cy="12.5" r="1.2"/><circle cx="14" cy="12.5" r="1.2"/><circle cx="8" cy="16" r="1.2"/><circle cx="12" cy="16" r="1.2"/><circle cx="16" cy="16" r="1.2"/>',
  "pocket.counterbore": '<path d="M3 5h5v6h3v9M21 5h-5v6h-3v9"/>',
  "path.arc": '<path d="M4 18A9 9 0 0 1 20 10"/>',
  "engrave.bezel": '<circle cx="12" cy="12" r="6"/><path d="M12 2v3M22 12h-3M12 22v-3M2 12h3M19 5l-1.5 1.5M5 19l1.5-1.5M19 19l-1.5-1.5M5 5l1.5 1.5"/>',
  "engrave.ruler": '<path d="M3 16h18M4 16V8M8 16v-4M12 16V9M16 16v-4M20 16V8"/>',
  "surface.dome": '<path d="M3 18h18M5 18a7 7 0 0 1 14 0"/><path d="M8.5 18a3.5 4 0 0 1 7 0" opacity=".5"/>',
  "test.grid": '<path d="M4 4h16v16H4zM4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16"/>',
  "drill.grid": '<circle cx="6" cy="6" r="1.8"/><circle cx="12" cy="6" r="1.8"/><circle cx="18" cy="6" r="1.8"/><circle cx="6" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="18" cy="12" r="1.8"/><circle cx="6" cy="18" r="1.8"/><circle cx="12" cy="18" r="1.8"/><circle cx="18" cy="18" r="1.8"/>',
  "stand.phone": '<rect x="8" y="2.5" width="8" height="14" rx="1.5" transform="rotate(12 12 10)"/><path d="M3 21h18M5 21l1.5-4h11l1.5 4"/>',
  "stand.landscape": '<rect x="2" y="6" width="7" height="13" rx="1"/><path d="M5 10v5"/><rect x="9" y="9" width="13" height="7" rx="1.5" transform="rotate(-8 9 16)"/><path d="M1 21h22"/>',
  "box.panels": '<path d="M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8"/>',
  "box.vmitre": '<path d="M3 7h18v10H3zM3 7l4 4h10l4-4M3 17l4-4h10l4 4M7 11v2M17 11v2"/>',
  "profile.shape": '<path d="M12 2.5l2.8 5.8 6.3.8-4.6 4.4 1.2 6.3L12 16.7l-5.7 3.1 1.2-6.3-4.6-4.4 6.3-.8z"/><circle cx="12" cy="12" r="1.8"/>',
  "marine.rudder_sensor": '<rect x="2.5" y="12" width="12" height="9" rx="1.5"/><circle cx="8.5" cy="9" r="2.2"/><path d="M8.5 9L20 5"/><circle cx="20" cy="5" r="1.4"/><path d="M5 21v-2M12 21v-2"/>',
  "relief.image": '<rect x="3" y="4" width="18" height="16" rx="1.5"/><path d="M3 17l5-5 4 4 3-3 6 6"/><circle cx="15.5" cy="9" r="1.6"/>',
  "vcarve.design": '<path d="M4 5l8 14 8-14"/><path d="M8.5 5L12 11.5 15.5 5" opacity=".5"/>',
  "text.lettering": '<path d="M3 17c2.5 0 3.5-3 4.5-6.5S9.8 4 11.5 4c1.4 0 1.9 1.4 1.2 3.2C11.8 9.6 9 11.3 6.2 11.6"/><path d="M12 17c1.2-2.6 2.6-4.7 4-4.7 1 0 1.2 1 .7 2.3-.5 1.4-.3 2.4.9 2.4 1.4 0 2.6-1.3 3.4-2.7"/><path d="M3 20.5h18" opacity=".5"/>',
  "vcarve.inlay": '<path d="M2 14h5l2.5 5h5L17 14h5"/><path d="M9.5 10L7 5h10l-2.5 5z"/><path d="M12 10v2" opacity=".5"/>',
  "box.speaker": '<rect x="5" y="2.5" width="14" height="19" rx="1.5"/><circle cx="12" cy="9" r="3.5"/><circle cx="12" cy="9" r="1"/><circle cx="12" cy="17" r="1.8"/>',
  "guitar.electric": '<path d="M13.8 10.2L20 4M18.3 2.3l3.4 3.4"/><path d="M12.2 8.3c1.3-.6 2.5.2 3.1.8s1.4 1.8.8 3.1c-.5 1-1.7.9-2.1 2.1-.5 1.5.1 2.7-1.4 4.2-2.1 2.1-5.3 2.1-7.3.1s-2-5.2.1-7.3c1.5-1.5 2.7-.9 4.2-1.4 1.2-.4 1.6-1.1 2.6-1.6z"/><circle cx="9.6" cy="14.4" r="1.6"/>',
  "marine.grate": '<rect x="3" y="3" width="18" height="18" rx="1.5"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
  "marine.dropboards": '<path d="M5 3h14l-1 18H6z"/><path d="M5.3 9h13.4M5.6 15h12.8"/>',
  "marine.ladder": '<path d="M7 2l-2 20M17 2l2 20M6.6 6h10.8M6.1 11h11.8M5.6 16h12.8"/>',
  "frame.scroll": '<rect x="2.5" y="4.5" width="19" height="15" rx="1"/><rect x="6.5" y="8.5" width="11" height="7"/><circle cx="4.5" cy="6.5" r="1"/><circle cx="19.5" cy="6.5" r="1"/><circle cx="4.5" cy="17.5" r="1"/><circle cx="19.5" cy="17.5" r="1"/>',
};
const opIcon = id => SVG(OPICON[id] || '<path d="M12 5v14M5 12h14"/>');
const opBtn = o => `<button class="ib" data-act="add" data-op="${o.id}" title="${esc(o.blurb || firstLine(o) || o.name)}">${opIcon(o.id)}${esc(o.name)}</button>`;
// ops of these categories sit under one button in the op row that opens to them
// related ops sit under one button that opens to its parts (his rule, Dec 22: "Organize this way when available");
// a category with a single op stays a plain button. icon: an svg path, or the id of the op whose icon it borrows
const GROUPS = {
  "Engraving": { title: "Engraving: lettering, V-carve, inlay, dial ticks, ruler, scroll frame", what: "Lettering, V-carving, inlays, dial and ruler marks, and a scroll frame.", icon: "text.lettering" },
  "Holes": { title: "Holes: drill holes, drill grid, bolt circle, grill / vent holes, counterbore", what: "Single holes, a grid of holes, holes on a circle, grill or vent holes, and counterbores.", icon: "drill.points" },
  "Pockets": { title: "Pockets: rectangular and circular", what: "Rectangular and round pockets.", icon: "pocket.rect" },
  "Profiles": { title: "Profiles: rectangle profile and shape cutout (SVG / DXF)", what: "Cut out a rectangle, or shapes from an SVG or DXF drawing.", icon: "profile.rect" },
  "Projects": { title: "Projects: boxes, speaker enclosure, guitar, stands", what: "Boxes, a speaker box, an electric guitar, and phone stands.", icon: "box.panels" },
  "Slots": { title: "Slots: straight slot and arc / circle groove", what: "A straight slot, and an arc or circle groove.", icon: "slot.line" },
  "Surfacing": { title: "Surfacing: dome / dish and image relief", what: "A dome or dish, and a carving from a picture.", icon: "surface.dome" },
  "Boat Shop": { title: "Boat Shop: parts for a sailboat (grate, drop boards, ladder, rudder sensor housing)",
                 what: "Parts for a sailboat: a grate, drop boards, a ladder, and a rudder sensor housing.", icon: '<path d="M12 3v13M12 4l7 11h-7M11 6L5 15h6"/><path d="M3 18h18l-2.5 3h-13z"/>' },
};
const isGroup = c => GROUPS[c] && OPS.filter(o => o.category === c).length > 1;
const grpIcon = g => GROUPS[g].icon.startsWith("<") ? SVG(GROUPS[g].icon) : opIcon(GROUPS[g].icon);
// the op row: plain op buttons and group buttons, in the library's order
function opRow() {
  const seen = new Set(), last = o => o.category === "Boat Shop";   // Boat Shop stays at the end of the row
  return OPS.filter(o => !last(o)).concat(OPS.filter(last)).map(o => {
    if (!isGroup(o.category)) return opBtn(o);
    if (seen.has(o.category)) return "";
    seen.add(o.category); const g = o.category;
    return `<button class="ib grp ${opGroup === g ? "on" : ""}" data-act="grp" data-v="${esc(g)}" aria-expanded="${opGroup === g}" title="${esc(GROUPS[g].title)}">${grpIcon(g)}${esc(g)}</button>`;
  }).join("");
}
let opGroup = "";
// the help an "i" at the end of an op row opens: one line for each of its buttons (an op's first sentence)
function firstLine(o) { return o.blurb || String(o.description || "").split(/(?<=[.!?])\s+/)[0]; }
const helpRows = rows => rows.map(([n, t]) => `<span class="hr"><b>${esc(n)}</b>: ${esc(t)}</span>`).join("");
function opRowHelp(sub) {
  const id = helpId(sub ? "ops-" + sub : "ops"), rows = [];
  if (sub) for (const o of OPS.filter(o => o.category === sub)) rows.push([o.name, firstLine(o)]);
  else { const seen = new Set(), last = o => o.category === "Boat Shop";
    for (const o of OPS.filter(o => !last(o)).concat(OPS.filter(last))) {
      if (!isGroup(o.category)) rows.push([o.name, firstLine(o)]);
      else if (!seen.has(o.category)) { seen.add(o.category); rows.push([o.category, GROUPS[o.category].what]); }
    } }
  return [helpBtn(id, sub ? sub + " operations" : "The operations"), `<div class="oph">${helpLine(id, helpRows(rows))}</div>`];
}
// ops of other Cheese Shop versions, for a job saved there
const NOT_HERE = { "profile.cut": "Profile cut", "pocket.shape": "Pocket: any shape", "edge.profile": "Edge: chamfer / round-over",
  "joint.cut": "Joints", "hang.keyhole": "Keyhole hanger", "thread.mill": "Helical bore / thread mill", "project.tray": "Tray / sign blank",
  "project.board": "Cutting / cheese board", "surface.flutes": "Flutes / reeds", "surface.texture": "Texture fill",
  "drill.cabinet": "Hinge cups / shelf pins" };
const IC = {
  up: '<path d="M6 15l6-6 6 6"/>', down: '<path d="M6 9l6 6 6-6"/>',
  dup: '<rect x="8" y="8" width="12" height="12" rx="1.5"/><path d="M16 8V4H4v12h4"/>',
  reset: '<path d="M4 12a8 8 0 1 0 2.5-5.8M4 4v5h5"/>', del: '<path d="M6 6l12 12M18 6L6 18"/>',
  eye: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/>',
  eyeoff: '<path d="M3 3l18 18M10.6 5.6A10 10 0 0 1 12 5.5c6.4 0 10 6.5 10 6.5a17 17 0 0 1-3 3.7M6.4 6.5A17 17 0 0 0 2 12s3.6 6.5 10 6.5a9.6 9.6 0 0 0 4.3-1"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
};
const ib = (act, i, icon, tip, extra = "") => `<button class="ib ${extra}" data-act="${act}" data-i="${i}" title="${tip}" aria-label="${tip}">${SVG(IC[icon])}</button>`;
let section = job.steps.length ? "ops" : "stock";

/* ---------- Auto feeds ---------- */
// One button beside the Tools tab opens to the material, how hard to push (Gentle, Standard, Push)
// and the bits. Every bit's rpm, feed and plunge, and every step's depth per pass, stepover, ramp
// and peck, are then worked out from adapters/feeds.js for this machine (its top cutting feed,
// spindle range and build). A number you type is yours (gold) and stays; Auto puts it back.
// A job without job.feeds is left as it is.
let autoOpen = false, autoGrp = "", autoTool = "", autoLevel = "standard";
const mmOf = v => IN() ? +v * 25.4 : +v;
const fromMm = (v, dp) => IN() ? +(v / 25.4).toFixed(dp ?? 4) : +(+v).toFixed(dp ?? 2);
const toolMm = t => ({ d: mmOf(+t.diameter || 3.175), type: t.type || "flat", angle: +t.angle || 0, cut: t.cut || "up", flutes: +t.flutes || 0 });
const feedCtx = () => ({ material: job.feeds.mat, level: job.feeds.level, mclass: job.mclass || "hobby", rpm_min: +job.spindle_min || 0,
  rpm_max: +job.spindle_max || 0, top: mmOf(+job.cut_max || 0) || 3000, dial: job.dial || "" });
const usersOf = n => job.steps.filter(s => +s.tool === +n && OPMAP[s.op]).map(s => s.op);
function stepAuto(s) {   // the settings Auto feeds gives a step (in the job's units), or {}
  const op = OPMAP[s.op], t = job.tools[s.tool];
  if (!job.feeds || !op || !t) return {};
  const vals = CSFeeds.step(s.op, Object.keys(op.params), toolMm(t), feedCtx()), out = {};
  for (const [k, v] of Object.entries(vals)) {
    const sp = op.params[k];
    let x = SCALED_T.has(sp.type) && !sp.mm_only ? fromMm(v, sp.type === "feed" ? 1 : IN() ? 4 : 2) : v;
    if (sp.min != null && x !== 0) x = Math.max(x, toUnits(sp, sp.min));
    if (sp.max != null) x = Math.min(x, toUnits(sp, sp.max));
    out[k] = x;
  }
  return out;
}
function applyAuto() {
  if (!job.feeds) return;
  const c = feedCtx();
  for (const t of Object.values(job.tools)) {
    const r = CSFeeds.tool(toolMm(t), c), m = t.mine ||= {};
    if (!m.rpm) t.rpm = r.rpm;
    if (!m.feed) t.feed = fromMm(r.feed, 1);
    if (!m.plunge) t.plunge = fromMm(r.plunge, 1);
  }
  for (const s of job.steps) {
    const m = s.mine ||= {};
    for (const [k, v] of Object.entries(stepAuto(s))) if (!m[k]) s.params[k] = v;
  }
}
function refreshAuto() {   // a job saved with Auto feeds on opens with today's numbers: the table may have changed since
  if (!job.feeds) return;
  const nums = () => JSON.stringify([Object.values(job.tools).map(t => [t.rpm, t.feed, t.plunge]), job.steps.map(s => s.params)]), was = nums(), before = snap();
  applyAuto();
  if (nums() !== was) undoBar("Auto feeds updated the feeds and depths in this job", before);
}
// a field's Auto state: "auto" (set by the button), "mine" (typed), or "" (Auto feeds off or not its field)
const toolState = (t, k) => !job.feeds ? "" : t.mine?.[k] ? "mine" : "auto";
const stepState = (s, k, auto) => !job.feeds || !(k in auto) ? "" : s.mine?.[k] ? "mine" : "auto";
function tagField(html, state, path) {
  if (!state) return html;
  const h = html.lastIndexOf('<span class="hl"'), i = h > 0 ? h : html.lastIndexOf("</label>");   // the mark goes before the help line, which stays last
  if (!html.startsWith('<label class="f"') || i < 0) return html;
  return `<label class="f ${state}"` + html.slice('<label class="f"'.length, i) +
    `<span class="amk"><i>auto</i><button type="button" data-act="autoback" data-path="${path}" title="Back to the Auto value">↺ auto</button></span>` + html.slice(i);
}
const AUTO_IC = '<path d="M12 3l1.8 4.7L18.5 9l-4.7 1.8L12 15.5l-1.8-4.7L5.5 9l4.7-1.3zM18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z"/>';
const BADGE = ["Avoid", "Works", "Good", "Best"];
function autoPanel() {
  const F = job.feeds, mat = F?.mat, grp = autoGrp || (mat && CSFeeds.BY_NAME[mat]?.group) || "";
  const lvl = F?.level || autoLevel, anyMine = Object.values(job.tools).some(t => Object.values(t.mine || {}).some(Boolean)) ||
    job.steps.some(s => Object.values(s.mine || {}).some(Boolean));
  const c = F ? feedCtx() : null;
  const bits = Object.keys(job.tools).sort((a, b) => a - b).map(n => {
    const t = job.tools[n], tm = toolMm(t), ops = usersOf(n), isOpen = autoTool === n;
    const r = c ? CSFeeds.tool(tm, c) : null;
    const cutName = t.type === "flat" || t.type === "ball" ? (CSFeeds.CUTS.find(x => x[0] === (t.cut || "up")) || [0, "Upcut"])[1] + " · " : "";
    const head = `<button class="ib wide-btn bitrow ${isOpen ? "on" : ""}" data-act="autotool" data-n="${n}" aria-expanded="${isOpen}"><span class="tn">T${n}</span><span class="mn">${esc(t.name)}</span><span class="mp">${cutName}${CSFeeds.flutesOf(tm)} flute${CSFeeds.flutesOf(tm) > 1 ? "s" : ""}</span>${r ? `<span class="mc">${r.rpm.toLocaleString()}${r.dial ? ` · dial ${r.dial}` : ""}</span>` : ""}</button>`;
    const fits = F ? [...new Set(ops)].map(o => CSFeeds.fit(tm, CSFeeds.famOf(mat), o)).filter(f => f && f[0] < 2) : [];
    const warn = [...new Set(fits.map(f => `<div class="help ${f[0] ? "fitw" : "fitb"}">${esc(f[1])}</div>`))].join("") + (r?.thin ? `<div class="help fitw">${esc(r.why.at(-1))}</div>` : "");
    if (!isOpen) return head + warn;
    const rank = F ? CSFeeds.rank(CSFeeds.famOf(mat), [...new Set(ops)]) : CSFeeds.BITS.map(b => ({ bit: b, score: -1, why: "" }));
    const cuts = t.type === "flat" || t.type === "ball" ? `<div class="f wide">Cut${seg(`tools.${n}.cut`, "text", CSFeeds.CUTS, t.cut || "up")}</div>` : "";
    return head + `<div class="opbar sub bitsub">
      ${cuts}<div class="f wide">Flutes${seg(`tools.${n}.flutes`, "int", [[1, "1"], [2, "2"], [3, "3"], [4, "4"]], CSFeeds.flutesOf(tm))}</div>
      ${warn}${r ? `<div class="help">${r.why.map(esc).join(" ")}</div>` : ""}
      ${t.mine && Object.values(t.mine).some(Boolean) ? `<button class="ib wide-btn" data-act="autotoolback" data-n="${n}">↺ Reset T${n} to Auto</button>` : ""}
      <div class="f wide" style="margin-top:6px">${F ? "Better bits for " + esc(mat.toLowerCase()) + (ops.length ? " and these steps" : "") + ", best first" : "Other bits"}</div>
      <div class="bitlist">${rank.map(x => `<button class="ib bitpick" data-act="autobit" data-n="${n}" data-v="${CSFeeds.BITS.indexOf(x.bit)}">${x.score >= 0 ? `<span class="bdg b${x.score}">${BADGE[x.score]}</span>` : ""}<span class="bn">${esc(x.bit.name)}</span>${x.why ? `<span class="bw">${esc(x.why)}</span>` : ""}</button>`).join("")}</div></div>`;
  }).join("");
  const notes = F ? CSFeeds.notes(CSFeeds.famOf(mat)).map(n => `<div class="help fitw">${esc(n)}</div>`).join("") : "";
  return `<div class="autop">
    <div class="help" style="margin-bottom:6px">${F ? "Every bit and step below is set for this material and machine. Numbers you type stay yours (gold)."
      : "Pick a material and every bit and step gets its rpm, feeds, depth per pass and stepover for your machine."}</div>
    <div class="f wide">Material</div>
    <div class="opbar mach">${CSFeeds.MATERIALS.map(([g]) => `<button class="ib grp ${grp === g ? "on" : ""}" data-act="autogrp" data-v="${esc(g)}" aria-expanded="${grp === g}">${esc(g)}</button>`).join("")}</div>
    ${grp ? `<div class="opbar sub mach">${CSFeeds.MATERIALS.find(m => m[0] === grp)[1].map(m => `<button class="ib ${mat === m[0] ? "on" : ""}" data-act="automat" data-v="${esc(m[0])}">${esc(m[0])}${m[2] ? `<span class="ms">hardness ${m[2]}</span>` : ""}</button>`).join("")}</div>` : ""}
    <div class="f wide">How hard to push</div>
    <div class="opbar mach">${Object.entries(CSFeeds.LEVELS).map(([k, l]) => `<button class="ib ${lvl === k ? "on" : ""}" data-act="autolevel" data-v="${k}">${l.label}<span class="ms">${esc(l.help)}</span></button>`).join("")}</div>
    <div class="help">${esc((CSFeeds.CLASSES[job.mclass] || CSFeeds.CLASSES.hobby).label)} machine${job.machine_id && !isCustom(job) ? ` (${esc(job.machine_id)})` : ""}, cuts up to ${(+job.cut_max || fromMm(3000, 0)).toLocaleString()} ${UNIT("feed")}. <button class="ib inl" data-act="sec" data-v="setup">Machine</button></div>
    ${notes}
    <div class="f wide" style="margin-top:8px">Bits</div>
    ${bits}
    <div class="mach-acts"><button class="ib solid" data-act="autodone">${SVG('<path d="M5 12l5 5 9-10"/>')}Done</button>${anyMine ? `<button class="ib" data-act="autoall">All back to Auto</button>` : ""}${F ? `<button class="ib" data-act="autooff" title="Stop Auto. The numbers now in place stay.">Turn off</button>` : ""}</div>
  </div>`;
}

/* ---------- G-code scanner ---------- */
const SCAN_ONLY = false;   // the scanner-only page (tools/mk_scanner.py) sets this
const SCAN_KEY = "cheeseshop.scan.v1";
const SCAN_POSTS = [["grbl", "GRBL"], ["fluidnc", "FluidNC"], ["fluidnc_m6", "FluidNC M6"], ["linuxcnc", "LinuxCNC"], ["mach", "Mach3/4"]];
const SCAN_MATERIALS = [["softwood", "Softwood"], ["hardwood", "Hardwood"], ["plywood", "Plywood"], ["mdf", "MDF"], ["acrylic", "Acrylic"], ["hdpe", "HDPE"], ["aluminium", "Aluminium"]];
const SEV_LABEL = { error: "Error", warn: "Warning", info: "Note" };
// an example with the usual mistakes, marked as one, for a first look
const SCAN_SAMPLE = `(EXAMPLE FILE - a small pocket and three holes, with the usual mistakes)
(T1 D=6.35 CR=0. - ZMIN=-3. - flat end mill)
(T2 D=3.175 - drill)
O1001
(2D Pocket – roughing)
G90 G94 G17
T1 M6
S18000 M3
G0 X20 Y20
G0 Z-1
G1 X60 F1500
G1 Y40
G1 X20
G1 Y20
G0 X25 Y25
G1 Z-3 F1500
G1 X55
G2 X60 Y30 I0 J5.03
G1 Y35
G1 X25
G1 Y25
G0 Z0.3
G0 X80 Y20
T2 M6
S12000 M3
G0 X80 Y20
G81 X80 Y20 Z-6 R2 F200
X80 Y30
X80 Y40
G80
G0 Z15
`;
let scanOn = SCAN_ONLY, scanFile = null, scanSetOpen = false, scanPending = false, codeStart = 0;
let scanOpts = (() => { try { return JSON.parse(localStorage.getItem(SCAN_KEY) || "null"); } catch (e) { return null; } })() || {};
(function scanDefaults() {
  const d = { post: job.post || "fluidnc", z0: "top", stock_t: +job.stock_t || 0, safe_z: job.safe_z ?? 5, clear: job.clearance ?? 1,
              spindle: "gcode", dwell: 3, rpm_min: 8000, rpm_max: 24000, max_feed: job.rapid_rate || 3000, material: "softwood" };
  for (const k in d) if (scanOpts[k] === undefined || scanOpts[k] === "") scanOpts[k] = d[k];
  scanOpts.tools = {}; scanOpts.fs = {}; scanOpts.fix ||= {};   // bits and applied advice belong to one file
})();
const scanPayload = () => JSON.stringify(Object.assign({ mclass: SCAN_ONLY ? "hobby" : job.mclass || "hobby" }, scanOpts, { job_tools: SCAN_ONLY ? {} : job.tools }));

function runScan() {
  if (!scanFile) { result = { ok: false, error: "" }; renderOutput(); return; }
  if (!worker) return;
  if (busy) { queued = true; return; }
  busy = true; runId++;
  setStatus("loading", "Scanning…");
  worker.postMessage({ type: "scan", id: runId, text: scanFile.text, opts: scanPayload() });
}
function setScan(on) {
  scanOn = on; runId++;
  result = { ok: false, error: "" }; sim = null; view.userMoved = false; codeStart = 0;
  $("#scanbtn")?.classList.toggle("on", on);
  const nb = document.querySelector('.nav button[data-tab="job"]');
  if (nb && nb.lastChild) nb.lastChild.textContent = on ? "Scan" : "Job";
  renderJob(); renderOutput(); run(); toJob();
}
function loadScan(name, text) {
  scanFile = { name, text, lines: text.split("\n").length };
  scanOpts.tools = {}; scanOpts.fs = {}; codeStart = 0; sim = null; view.userMoved = false;
  if (!scanOn) return setScan(true);
  renderJob(); run();
}
const scanName = () => (scanFile?.name || "file.nc").replace(/(\.[^.]+)?$/, m => "-fixed" + (m || ".nc"));
function scanSave() { if (result?.ok && result.scan) download(scanName(), result.gcode, "text/plain"); }

function renderScan() {
  const o = scanOpts, num = (label, key, type, help, step) => field({ type, label, help, step }, "", o[key], "scan." + key);
  $("#pane-job").innerHTML = `
    <div class="scanhead">${SCAN_ONLY ? "" : `<button class="ib" data-act="scanback" title="Back to the job">${SVG('<path d="M15 6l-6 6 6 6"/>')}Job</button>`}
      <span class="h" style="margin:0">Scan G-code</span></div>
    <div class="desc help scanintro">Load any G-code file. The scanner finds mistakes that break bits or stop the machine, fixes what
      it can in a copy, and checks the feeds and speeds. Your own file isn't changed.</div>
    <div class="filebox scanfile"><button class="ib solid" data-act="scanload">${SVG('<path d="M4 15v5h16v-5M12 4v11M7 9l5-5 5 5"/>')}Load G-code</button>
      <span class="fname">${scanFile ? `${esc(scanFile.name)} · ${scanFile.lines.toLocaleString()} lines` : "no file loaded"}</span>
      ${scanFile ? `<button class="ib del" data-act="scanclear" title="Clear: unload this file" aria-label="Clear the file">${SVG(IC.del)}</button>`
        : `<button class="ib" data-act="scansample" title="Load an example file with the usual mistakes, to see what the scanner does">Example</button>`}</div>
    <div id="scanres"></div>
    <details class="scanset" ${scanSetOpen ? "open" : ""}><summary>Machine and stock</summary>
      ${fw("scan.post", "Controller", "The controller that will run the file. What it accepts decides what counts as an error.", seg("scan.post", "text", SCAN_POSTS, o.post))}
      ${fw("scan.z0", "Z0 is on the", "Where Z0 was set on the machine. The checks measure from the board top.", seg("scan.z0", "text", [["top", "Stock top"], ["bottom", "Spoilboard"]], o.z0))}
      ${fw("scan.spindle", "Spindle", "Switched by hand: a router you turn on yourself, so there are no spindle checks.", seg("scan.spindle", "text", [["gcode", "Run by the G-code (M3/S)"], ["manual", "Switched by hand"]], o.spindle))}
      <div class="grid">
        ${num("Stock thickness", "stock_t", "mmv", "Used to catch cuts into the spoilboard, and needed when Z0 is on the spoilboard. 0 = not known.")}
        ${num("Safe Z", "safe_z", "mmv", "The height the fixes lift the bit to.")}
        ${num("Clearance", "clear", "mmv", "Height above the board top where a fix starts the bit down.")}
        ${num("Top feed", "max_feed", "mmf", "The fastest your machine moves. The suggested feeds stay under it.")}
        ${num("Spindle min", "rpm_min", "rpm", "The lowest rpm your spindle runs.")}
        ${num("Spindle max", "rpm_max", "rpm", "The highest rpm your spindle runs.")}
        ${num("Spin-up", "dwell", "time", "Seconds to let the spindle get up to speed before cutting.")}
      </div>
    </details>`;
  renderScanRes();
}

function renderScanRes() {
  const el = $("#scanres");
  if (!el) return;
  if (el.contains(document.activeElement) && document.activeElement.matches("input")) { scanPending = true; return; }   // after the field is left
  scanPending = false;
  if (!scanFile) { el.innerHTML = `<div class="empty">Load a G-code file, or drop one anywhere on the page. It is read in this browser and never uploaded.<br>No file at hand? <b>Example</b> loads one with the usual mistakes.</div>`; return; }
  const R = result && result.ok && result.scan ? result : null;
  if (!R) { el.innerHTML = result && result.error ? `<div class="err">${esc(result.error)}</div>` : `<div class="help">Scanning…</div>`; return; }
  const S = R.scan, cls = S.errorsLeft ? "e" : S.warningsLeft ? "w" : "ok", pl = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const sum = `<div class="scansum ${cls}">
      <div class="big">${S.errors + S.warnings ? `${pl(S.errors, "error")} · ${pl(S.warnings, "warning")}${cls === "ok" ? " fixed" : ""}` : "No errors or warnings"}</div>
      <div>${S.errors + S.warnings ? `After the fixes: ${pl(S.errorsLeft, "error")}, ${pl(S.warningsLeft, "warning")} left.` : "The file looks fine for this controller."}
        ${S.changed.length ? ` ${pl(S.changed.length, "line")} added or changed.` : ""}</div>
      <div class="help">${S.linesIn.toLocaleString()} lines in, ${R.lines.toLocaleString()} out · run time about ${fmtTime(S.timeBefore)}${S.timeAfter !== S.timeBefore ? ` → ${fmtTime(S.timeAfter)}` : ""} · file in ${S.units === "in" ? "inches" : "mm"}</div>
      <div class="acts"><button class="ib solid" data-act="scandl">${SVG('<path d="M4 15v5h16v-5M12 15V4M7 10l5 5 5-5"/>')}Save the fixed file</button>
        <button class="ib" data-act="scancopy">${SVG('<rect x="8" y="8" width="12" height="12" rx="1.5"/><path d="M16 8V4H4v12h4"/>')}Copy</button></div>
    </div>`;
  const iss = S.issues.map(i => `<div class="iss ${i.sev}${i.left ? "" : " done"}">
      <div class="iss-h"><span class="sev">${SEV_LABEL[i.sev]}</span><span class="t">${esc(i.title)}</span><span class="cnt">${i.n > 1 ? i.n + "×" : ""}</span>
        ${i.fix ? `<button class="ib fixb ${i.on ? "on" : ""}" data-act="scanfix" data-id="${i.id}" aria-pressed="${i.on}" title="${i.on ? "Fix is on; click to leave these lines as they are" : "Click to fix these lines"}">${i.on ? "Fixed" : "Fix"}</button>` : ""}</div>
      <div class="iss-b">${esc(i.why)}${i.extra ? ` <span class="x">(${esc(i.extra)})</span>` : ""}
        <div class="ln">${i.lines.map(([a, b]) => `<button class="lnk" data-act="scanline" data-out="${b}" title="${a ? `line ${a} in your file, ${b} in the fixed one` : `line ${b} in the fixed file`}">${a ?? b}</button>`).join("")}${i.n > i.lines.length ? "<span>…</span>" : ""}</div>
        <div class="fx">${i.fix ? (i.on ? `Fix: ${esc(i.fix)}${i.fixed && i.fixed < i.n ? ` (${i.fixed} of ${i.n})` : ""}.` : `Fix off: ${esc(i.fix)}.`) : "No automatic fix."}${i.left ? ` <b>${i.left} left</b>` : ""}</div>
      </div></div>`).join("");
  const tools = S.tools.map(t => {
    const p = `scan.tools.${t.key}`, r = t.rec, src = { yours: "your setting", file: "from the file's comments", job: "from this job's tools", default: "not in the file: assumed, set it here" }[t.src];
    return `<div class="fs">
      <div class="fs-h"><span class="tn">${t.key === "0" ? "Bit" : "T" + esc(t.key)}</span>
        <label title="Diameter">Ø<input type="number" step="any" min="0.1" inputmode="decimal" data-path="${p}.d" data-type="number" value="${+t.d.toFixed(3)}" aria-label="diameter mm">mm</label>
        <label title="Flutes (cutting edges)">flutes<input type="number" step="1" min="1" max="8" inputmode="numeric" data-path="${p}.flutes" data-type="int" value="${t.flutes}" aria-label="flutes"></label>
        ${seg(`${p}.type`, "text", [["flat", "Flat"], ["ball", "Ball"], ["vbit", "V"], ["drill", "Drill"]], t.type)}
        ${t.type === "vbit" ? `<label title="V-bit tip angle, e.g. 60 or 90">∠<input type="number" step="any" min="1" max="179" data-path="${p}.angle" data-type="number" value="${t.angle}" aria-label="V angle"></label>` : ""}</div>
      <div class="fs-src">Size ${src}${t.label ? `: <span title="${esc(t.label)}">${esc(t.label.slice(0, 60))}</span>` : ""}</div>
      <div class="fstw"><table class="fst"><tr><th></th><th>rpm</th><th>feed</th><th>plunge</th><th>bite per tooth (mm)</th></tr>
        <tr><td>File</td><td>${Math.round(t.rpm)}${t.rpmSrc === "file" ? "" : "*"}</td><td>${t.cut ? Math.round(t.cut) : "–"}${t.cutMax > t.cut * 1.05 ? `<small> to ${Math.round(t.cutMax)}</small>` : ""}</td><td>${t.plunge ? Math.round(t.plunge) : "–"}</td><td class="${t.verdict[0]}">${t.chip ? t.chip.toFixed(3) : "–"}</td></tr>
        <tr><td>Suggested</td><td>${r.rpm}</td><td>${r.feed}</td><td>${r.plunge}</td><td>${r.chip[0].toFixed(3)} to ${r.chip[1].toFixed(3)}</td></tr></table></div>
      <div class="verdict ${t.verdict[0]}">Chip load ${esc(t.verdict[1])}.</div>
      ${t.rpmSrc !== "file" ? `<div class="help">* The file sets no spindle speed, so ${t.rpmSrc === "dial" ? "the router's dial setting" : "the speed below"} is used.</div>` : ""}
      ${r.doc ? `<div class="help">Depth per pass: ${t.docMax ? `up to ${t.docMax.toFixed(1)} mm in the file` : "no side cuts measured"}; about ${r.doc.toFixed(1)} mm for a full-width pass in ${esc(SCAN_MATERIALS.find(m => m[0] === scanOpts.material)?.[1].toLowerCase() || "")}.</div>` : ""}
      ${t.notes.map(n => `<div class="help">${esc(n)}</div>`).join("")}
      ${t.cut > 0 ? `<button class="ib wide-btn ${t.apply ? "on" : ""}" data-act="scanfs" data-k="${esc(t.key)}" aria-pressed="${t.apply}">${t.apply ? "Applied to the fixed file (click to undo)" : `Apply ${scanOpts.spindle === "gcode" ? r.rpm + " rpm and " : ""}these feeds to the fixed file`}</button>` : ""}
    </div>`;
  }).join("");
  el.innerHTML = sum + `<div class="h">Problems</div>` + (iss || `<div class="help">None found.</div>`) +
    `<div class="h">Feeds and speeds</div>
     ${fw("scan.material", "Material", "What the file cuts. It sets the suggested feeds and depths.", seg("scan.material", "text", SCAN_MATERIALS, scanOpts.material))}
     ${fw("scan.mclass", "Machine build", "How hard a machine like yours can cut: light, hobby or rigid (the same as Auto feeds).", seg("scan.mclass", "text", Object.entries(CSFeeds.CLASSES).map(([k, c]) => [k, c.label]), scanOpts.mclass || (SCAN_ONLY ? "hobby" : job.mclass || "hobby")))}
     ${tools || `<div class="help">No cutting moves found.</div>`}
     <div class="help">Suggestions come from hobby-router charts, scaled to this machine's build, on the safe side and under your top feed. Run a new file in the air first.</div>`;
}

// jump to a line of the corrected file in the G-code pane
function scanJump(n) {
  if (!result?.ok) return;
  const lines = result.gcode.split("\n");
  if (n - 1 < codeStart || n - 1 >= codeStart + 6000) { codeStart = Math.max(0, n - 1000); showCode(lines); }
  const nav = $(".nav");
  if (nav && getComputedStyle(nav).display !== "none") nav.querySelector('button[data-tab="code"]')?.click();
  const el = $(`#gcode [data-l="${n}"]`);
  if (!el) return;
  el.scrollIntoView({ block: "center" });
  el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1600);
}

function renderJob() {
  if (scanOn) return renderScan();
  const last = job.steps.length - 1;
  const steps = job.steps.map((s, i) => {
    const op = OPMAP[s.op];
    const isOpen = open.has(s.id);
    if (!op) return `<div class="step"><div class="step-h"><span class="n">${i + 1}</span><span class="name" style="color:var(--stop)">${esc(NOT_HERE[s.op] || s.op)}: not in this version</span>${ib("del", i, "del", "Delete step", "del")}</div><div class="help" style="padding:0 8px 6px">This step comes from another version of Cheese Shop. It is left out of the G-code; delete it, or open the job in that version.</div></div>`;
    const auto = stepAuto(s);
    const fields = Object.entries(op.params).filter(([, spec]) => shown(spec, s.params, op.params))
      .map(([k, spec]) => [k, labelFor(spec, s.params, op.params)])
      .map(([k, spec]) => spec.stock && +job.stock_t > 0
        ? field(Object.assign({}, spec, { label: spec.label + " (Stock)", help: "Set on the Stock tab, and shared with every step that uses it." }), k, job.stock_t, "stock_t")
        : tagField(field(spec, k, s.params[k], `steps.${i}.params.${k}`), stepState(s, k, auto), `steps.${i}.params.${k}`)).join("");
    const said = stepMsgs(s);
    return `<div class="step ${isOpen ? "open" : ""} ${s.enabled ? "" : "off"} ${said.bad ? "bad" : ""}" data-id="${s.id}">
      <div class="step-h" data-act="toggle" data-i="${i}" title="${esc(op.description || "")}">
        <span class="n">${i + 1}</span><span class="si">${opIcon(s.op)}</span><span class="name">${esc(op.name)}${op.description ? helpBtn(helpId("step-" + s.id), op.name) : ""}</span>
        ${toolSeg(i, s.tool)}
        <span class="acts">
          ${ib("en", i, s.enabled ? "eye" : "eyeoff", s.enabled ? "Skip this step" : "Include this step", s.enabled ? "" : "on")}
          ${ib("up", i, "up", "Move up")}${ib("down", i, "down", "Move down")}
          ${ib("dup", i, "dup", "Duplicate")}${ib("reset", i, "reset", "Reset to defaults")}
          ${ib("del", i, "del", "Delete", "del")}
        </span>
      </div>
      ${op.description ? helpLine(helpId("step-" + s.id), esc(op.description)) : ""}
      <div class="step-m">${said.html}</div>
      <div class="step-b"><div class="tool-bit">${bitPick(`data-bit-step="${i}"`, s.tool)}</div><div class="grid">${fields}</div></div></div>`;
  }).join("").replace(/data-act="up" data-i="0"/, '$& disabled').replace(new RegExp(`data-act="down" data-i="${last}"`), '$& disabled');

  const tools = Object.keys(job.tools).sort((a, b) => a - b).map(n => {
    const t = job.tools[n];
    return `<div class="toolbox"><div class="tool"><span class="tn">T${n}</span>
      <input class="t-name" data-path="tools.${n}.name" data-type="text" value="${esc(t.name)}" aria-label="T${n} name">
      <label class="tf t-d"><span class="m">Ø ${UNIT("length")}</span><input type="number" step="any" min="0.01" inputmode="decimal" data-path="tools.${n}.diameter" data-type="number" value="${t.diameter}" aria-label="T${n} diameter" title="Diameter"></label>
      <label class="tf t-rpm"><span class="m">rpm</span><input type="number" step="100" min="0" inputmode="numeric" class="${toolState(t, "rpm")}" data-path="tools.${n}.rpm" data-type="number" value="${t.rpm}" aria-label="T${n} rpm" title="Spindle rpm${job.feeds ? (t.mine?.rpm ? " (yours)" : " (Auto)") : ""}"></label>
      <button class="ib t-cc ${t.center_cut !== false ? "on" : ""}" data-act="pick" data-path="tools.${n}.center_cut" data-type="bool" data-v="${t.center_cut === false}" title="${t.center_cut !== false ? "This bit can go straight down into the wood. Tap if it can't." : "This bit can't go straight down, so cuts ramp or spiral in. Tap if it can."}" aria-label="T${n} drills down">${SVG('<path d="M12 3v14M7 12l5 5 5-5M5 21h14"/>')}<span class="m">Drills down</span></button>
      <button class="ib del t-del" data-act="deltool" data-n="${n}" title="Delete T${n}${stepsUsing(n).length ? ` (${stepList(stepsUsing(n))} move to another tool)` : ""}" aria-label="Delete T${n}">${SVG(IC.del)}</button></div>
      <div class="tool-used">${stepsUsing(n).length ? "used by " + stepList(stepsUsing(n)) : "not used yet"}</div>
      <div class="tool-bit">${bitPick(`data-bit-tool="${n}"`)}</div>
      <div class="tool2"><span></span>${seg(`tools.${n}.type`, "text", [["flat", "Flat"], ["ball", "Ball"], ["vbit", "V-bit"], ["drill", "Drill"]], t.type || "flat")}
      ${(t.type || "flat") === "vbit" ? `<label class="t-ang" title="V-bit tip angle, e.g. 60 or 90"><span class="d">∠</span><span class="m">Angle °</span><input type="number" step="any" min="1" max="179" data-path="tools.${n}.angle" data-type="number" value="${t.angle || ""}" placeholder="60" aria-label="T${n} angle"></label>` : "<span></span>"}
      <label class="t-f" title="Cutting speed for this bit. Steps use it unless they set their own${job.feeds ? (t.mine?.feed ? " (yours)" : " (Auto)") : ""}"><span class="d">F</span><span class="m">Feed</span><input type="number" step="any" min="1" class="${toolState(t, "feed")}" data-path="tools.${n}.feed" data-type="number" value="${t.feed ?? 1000}" aria-label="T${n} feed"></label>
      <label class="t-fz" title="Speed going down into the wood. Steps use it unless they set their own${job.feeds ? (t.mine?.plunge ? " (yours)" : " (Auto)") : ""}"><span class="d">Fz</span><span class="m">Down feed</span><input type="number" step="any" min="1" class="${toolState(t, "plunge")}" data-path="tools.${n}.plunge" data-type="number" value="${t.plunge ?? 300}" aria-label="T${n} plunge"></label></div></div>`;
  }).join("");

  const stockSet = +job.stock_w > 0 && +job.stock_d > 0;
  const tabs = [["stock", "1 Stock", '<path d="M3 8l9-4 9 4-9 4zM3 8v8l9 4 9-4V8M12 12v8"/>'],
                ["tools", `2 Tools ${Object.keys(job.tools).length}`, '<path d="M9 3h6v4l-1 1v9l-2 4-2-4V8L9 7z"/>'],
                ["ops", `3 Operations ${job.steps.length}`, '<path d="M4 6h16M4 12h16M4 18h10"/>'],
                ["setup", "Machine", IC.gear]];
  const next = (k, lab) => `<button class="ib solid wide-btn" data-act="sec" data-v="${k}">${lab} →</button>`;
  const body = {
    stock: `
      <div class="desc help" style="margin:0 0 8px">The size of your board, so the preview can draw it and warn you when a cut goes off the edge.</div>
      <label class="f wide">Job name<input data-path="name" data-type="text" value="${esc(job.name || "")}"></label>
      <div class="grid" style="margin-top:6px">
        ${field({ type: "length", label: "Width (X)", help: "Leave 0 if you don't know it yet." }, "", job.stock_w ?? 0, "stock_w")}
        ${field({ type: "length", label: "Depth (Y)", help: "Leave 0 if you don't know it yet." }, "", job.stock_d ?? 0, "stock_d")}
        ${field({ type: "length", label: "Thickness", help: "Steps that cut through, or need the board thickness, use this. 0 = set it in each step." }, "", job.stock_t ?? 0, "stock_t")}
      </div>
      ${fw("zero", "Work zero", "The spot on the board where you set X0 Y0 on the machine. Anything but Front-left needs Width and Depth.", seg("zero", "text", [["front-left", "Front-left"], ["centre", "Center"], ["back-left", "Back-left"], ["front-right", "Front-right"], ["back-right", "Back-right"]], job.zero || "front-left"))}
      <div class="help">Set Z0 on the top of the board.</div>
      ${next("tools", "Next: tools")}`,
    setup: `
      ${machinePicked ? "" : `<div class="help need-h">Pick your machine, then Save. Until then the G-code suits most hobby machines (GRBL).</div>`}
      ${machineBlock()}${machOpen ? "" : `
      ${fw("units", "Units", "Switching converts every size, depth and feed in the job.", seg("units", "text", [["mm", "Millimeters"], ["in", "Inches"]], job.units === "in" ? "in" : "mm"))}
      ${fw("direction", "Cut direction", "For every step left on auto. Climb gives a cleaner edge but needs a stiff machine. Conventional is safer on belt-driven machines.", seg("direction", "text", [["climb", "Climb"], ["conventional", "Conventional"]], job.direction || "climb"))}
      <div class="grid" style="margin-top:6px">
        ${field({ type: "length", label: "Safe Z", help: "Height above the board top the bit moves at between cuts. Keep it above your clamps." }, "", job.safe_z, "safe_z")}
        ${field({ type: "length", label: "Clearance", help: "Height above the board top where the bit stops moving fast and starts down at the plunge feed." }, "", job.clearance, "clearance")}
        ${field({ type: "feed", label: "Rapid", help: "Your machine's fast-move speed. Only used to estimate the run time." }, "", job.rapid_rate, "rapid_rate")}
        ${field({ type: "percent", label: "Slot feed", help: "Where the bit cuts its full width (a slot, a pocket's first ring), the feed slows to this % of the step's. 100 = no slow-down.", min: 20, max: 100 }, "", job.slot_feed ?? 100, "slot_feed")}
      </div>
      ${fw("arc_fit", "Curves as", "Arcs: smaller files and smoother curves. Lines only: for a controller that has trouble with arcs.", seg("arc_fit", "bool", [[true, "Arcs (G2 / G3)"], [false, "Lines only"]], !!job.arc_fit))}`}`,
    tools: `
      <div class="tool-head"><span></span><span>Name</span><span>Ø ${UNIT("length")}</span><span>rpm</span><span title="Can the bit go straight down into the wood?">Drills down</span><span></span></div>
      <div class="tools">${tools}</div>
      <button class="ib wide-btn" data-act="addtool">${SVG(IC.plus)}Add tool</button>
      ${next("ops", "Next: operations")}`,
    ops: `
      ${(([b, l]) => `<div class="opbar">${opRow()}${b}</div>${l}`)(opRowHelp(""))}
      ${opGroup && isGroup(opGroup) ? (([b, l]) => `<div class="opbar sub">${OPS.filter(o => o.category === opGroup).map(opBtn).join("")}${b}</div>${l}`)(opRowHelp(opGroup)) : ""}
      ${stockSet ? "" : `<div class="help" style="display:flex;align-items:center;gap:8px;margin-bottom:6px">Set the board size so the preview can show it and warn about cuts off the edge. <button class="ib" data-act="sec" data-v="stock">Stock</button></div>`}
      <div class="job-m">${jobMsgs()}</div>
      <div class="steps">${steps || `<div class="empty">Tap an operation above.</div>`}</div>`,
  };
  $("#pane-job").innerHTML = `
    <div class="menu">${tabs.map(([k, lab, ic]) => `<button class="ib ${section === k ? "on" : ""}${k === "setup" && !machinePicked ? " need" : ""}" data-act="sec" data-v="${k}" title="${k === "setup" ? (machinePicked ? "Machine, units, cut direction and safe heights" : "Pick your machine. Until then the G-code suits most hobby machines (GRBL)") : lab}">${SVG(ic)}${k === "setup" ? "" : lab}</button>` +
      (k === "tools" ? `<button class="ib autob ${autoOpen ? "on" : ""} ${job.feeds ? "set" : ""}" data-act="autofeeds" aria-expanded="${autoOpen}" title="${job.feeds ? `Auto feeds: ${esc(job.feeds.mat)}, ${CSFeeds.LEVELS[job.feeds.level].label}` : "Auto feeds: pick the material, bits and how hard to push"}">${SVG(AUTO_IC)}Auto</button>` : "")).join("")}</div>
    ${autoOpen ? autoPanel() : ""}
    ${body[section]}`;
}

// Change bit: swap the bit of a tool, or of one step, without starting over. A step that shares its
// tool gets a new tool of its own, so the other steps keep theirs.
const bitPick = (attrs, n) => `<select class="bitpick" ${attrs} aria-label="Change bit" title="Pick a bit from the list"><option value="">${job.tools[n] ? `T${n}: ${esc(job.tools[n].name || "bit")} (change…)` : "Change bit…"}</option>${CSFeeds.BITS.map((b, i) => `<option value="${i}">${esc(b.name)}</option>`).join("")}</select>`;
function setBit(t, b) {
  Object.assign(t, { name: b.name, diameter: fromMm(b.d, 4), type: b.type, angle: b.angle || 0, cut: b.cut || "up", flutes: b.flutes, center_cut: !/^Surfacing/.test(b.name) });
  if (t.mine) t.mine = {};
  return t;
}
function changeBit(el) {
  const b = CSFeeds.BITS[+el.value];
  if (el.value === "" || !b) return;
  const before = snap();
  let said;
  if (el.dataset.bitTool !== undefined) {
    const n = +el.dataset.bitTool;
    setBit(job.tools[n], b);
    stepsUsing(n).forEach(k => tipFollows(job.steps[k - 1]));
    said = `T${n} is now ${b.name}`;
  } else {
    const i = +el.dataset.bitStep, st = job.steps[i], cur = +st.tool, others = stepsUsing(cur).filter(x => x !== i + 1);
    if (job.tools[cur] && !others.length) { setBit(job.tools[cur], b); said = `Step ${i + 1}: T${cur} is now ${b.name}`; }
    else {
      const n = Math.max(0, ...toolNums()) + 1;
      job.tools[n] = setBit(job.tools[cur] ? JSON.parse(JSON.stringify(job.tools[cur])) : { rpm: 18000, feed: fromMm(1000, 1), plunge: fromMm(300, 1) }, b);
      st.tool = n;
      said = `Step ${i + 1} now uses T${n}, ${b.name}` + (others.length ? ` (T${cur} stays for ${stepList(others)})` : "");
    }
    tipFollows(st); remember(st, true);
  }
  if (job.feeds) applyAuto();
  fresh = null;
  renderJob(); schedule(); undoBar(said, before);
}

// A change that removes or replaces something says what it did, with Undo for 10 s.
const snap = () => ({ job: JSON.parse(JSON.stringify(job)), section });
let undoTimer = 0;
function undoBar(said, before) {
  let bar = $("#undo");
  if (!bar) { bar = document.createElement("div"); bar.id = "undo"; bar.setAttribute("role", "status"); document.body.appendChild(bar); }
  bar.innerHTML = `<span>${esc(said)}</span><button type="button">Undo</button>`;
  bar.hidden = false;
  bar.querySelector("button").onclick = () => {
    job = normalize(before.job); section = before.section; fresh = null; bar.hidden = true; clearTimeout(undoTimer);
    renderJob(); schedule();
  };
  clearTimeout(undoTimer); undoTimer = setTimeout(() => { bar.hidden = true; }, 10000);
}
$("#pane-job").addEventListener("change", e => { if (e.target.matches("select.bitpick")) changeBit(e.target); });

/* ---------- A new step: the right bit, on the stock ---------- */
// Tapping an operation gives a step that cuts as it stands: with a bit that suits it (one the job has, or a new
// tool), on the middle of the stock, no bigger and no deeper than the stock is. The library says which bits suit
// (BIT_FOR in core/job.py) and, when something is wrong, what settles it (ParamError.fix in core/schema.py). The
// first run of a new step settles that by itself; after that it is a button under the message.
const typeOf = t => t?.type || "flat";
const wants = opId => OPMAP[opId]?.bit || { types: ["flat"], add: "flat-1/4" };
function suits(opId, n, types) {   // would tool n cut this operation, being one of these types?
  const t = job.tools[n], w = wants(opId), d = mmOf(+t?.diameter || 0);
  return !!t && d > 0 && types.includes(typeOf(t)) && !(w.max && d > w.max + 1e-6) && !(w.angle && Math.abs((+t.angle || 0) - w.angle) > .01);
}
function addBit(b) {   // a new tool with this bit in it; its number
  const n = Math.max(0, ...toolNums()) + 1, fine = b.d < 1, lo = +job.spindle_min || 0, hi = +job.spindle_max || 0;
  job.tools[n] = setBit({ rpm: hi > 0 ? Math.min(hi, Math.max(lo, 18000)) : 18000, feed: fromMm(fine ? 400 : 1000, 1), plunge: fromMm(fine ? 50 : 300, 1) }, b);
  return n;
}
function pickBit(opId, last) {   // a new step's tool: the best type (any type the operation takes, for a hole or a slot)
  const w = wants(opId), best = [w.types[0]], have = types => toolNums().filter(n => suits(opId, n, types));
  const widest = w.widest && have(w.types).sort((a, b) => job.tools[b].diameter - job.tools[a].diameter)[0];
  // the tool it had last time, when it is that kind of bit, or one chosen by hand
  const again = last.tool && suits(opId, last.tool, w.any || last.kind && last.kind === typeOf(job.tools[last.tool]) ? w.types : best) && last.tool;
  const tool = widest || again || have(best)[0] || w.any && have(w.types)[0];
  return tool ? { tool } : { tool: addBit(CSFeeds.bitByKey(w.add)), added: true };
}

// operations that lay their parts out on a sheet: the sheet is the stock, until another size is typed
const SHEET = { "box.panels": ["stockW", "stockH"], "box.vmitre": ["stockW", "stockH"], "box.speaker": ["sheetW", "sheetH"], "stand.landscape": ["sheetW", "sheetH"] };
let stockSteps = null;   // the steps on the stock's own size while its width or depth is being typed
function sheetIsStock(s) {
  const k = SHEET[s.op], at = [+job.stock_w || 0, +job.stock_d || 0];
  return !!k && k.every((p, j) => s.params[p] == null || s.params[p] === "" || Math.abs(+s.params[p] - at[j]) < 1e-6);
}
function useStockSheet(s) { const k = SHEET[s.op]; if (k) { s.params[k[0]] = +job.stock_w; s.params[k[1]] = +job.stock_d; } }

// the settings that make each operation bigger or smaller ([] = its points). Text and drawings: see scaleParams
const TEXT = ["height", "radius", "shapeW", "shapeH", "corner", "waveAmp", "waveLen"];
const RECT = ["width", "length"];
const SIZES = { "pocket.rect": RECT, "profile.rect": RECT, "facing.zigzag": RECT, "drill.grid": RECT, "test.grid": RECT, "drill.grill": RECT,
  "pocket.circle": ["diameter"], "path.arc": ["diameter"], "surface.dome": ["diameter"], "drill.boltcircle": ["circle"],
  "engrave.bezel": ["radius", "minor_len", "major_len"], "engrave.ruler": ["length"], "relief.image": ["width"],
  "slot.line": [], "drill.points": [], "pocket.counterbore": [], "frame.scroll": ["width", "height"],
  "text.lettering": TEXT, "vcarve.inlay": TEXT, "profile.shape": TEXT, "vcarve.design": ["size"] };
const canShrink = s => s.op === "frame.scroll" ? s.params.around === "rectangle" : !!SIZES[s.op];
const tidy = v => +(+v).toFixed(IN() ? 3 : 1), exact = v => +(+v).toFixed(IN() ? 4 : 2);   // a size, a position
const valueOf = (opId, p) => k => +(p[k] ?? dflt(OPMAP[opId].params[k]));
function mapPoints(opId, p, fn) {   // the coordinates of a step set by a list of points or by two ends
  const P = OPMAP[opId].params, g = valueOf(opId, p);
  if (P.x0) { const [a, b] = fn([[g("x0"), g("y0")], [g("x1"), g("y1")]]); Object.assign(p, { x0: exact(a[0]), y0: exact(a[1]), x1: exact(b[0]), y1: exact(b[1]) }); return; }
  const v = p.points ?? dflt(P.points);
  const a = Array.isArray(v) ? v : String(v).split(/[;\n]/).map(c => c.trim()).filter(Boolean).map(c => c.split(/[\s,]+/).filter(Boolean).map(Number));
  if (a.length && a.every(q => q.length === 2 && q.every(Number.isFinite))) p.points = fn(a).map(q => q.map(exact).join(",")).join("; ");
}
const spanOf = a => { const lo = [0, 1].map(k => Math.min(...a.map(q => q[k]))), hi = [0, 1].map(k => Math.max(...a.map(q => q[k]))); return { size: [hi[0] - lo[0], hi[1] - lo[1]], mid: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2] }; };
function extentOf(opId, p) {   // [X, Y] size, where the settings give it (null: only the cut shows it)
  const P = OPMAP[opId].params, g = valueOf(opId, p), sq = v => [v, v];
  if (P.points || P.x0) { let e = null; mapPoints(opId, { ...p }, a => (e = spanOf(a).size, a)); return e; }
  switch (opId) {
    case "pocket.circle": case "path.arc": case "surface.dome": return sq(g("diameter"));
    case "drill.boltcircle": return sq(g("circle"));
    case "drill.grill": return (p.shape ?? P.shape.default) === "circle" ? sq(g("width")) : [g("width"), g("length")];
    case "engrave.bezel": return sq(2 * (g("radius") + (p.outward === false ? 0 : g("major_len"))));
    case "engrave.ruler": return (p.axis ?? P.axis.default) === "Y" ? [g("major_len"), g("length")] : [g("length"), g("major_len")];
  }
  return SIZES[opId] === RECT ? [g("width"), g("length")] : null;
}
function scaleParams(opId, p, f, drawn) {   // drawn: how wide its cut came out, for a drawing left at its own size
  const P = OPMAP[opId].params, g = valueOf(opId, p);
  if (P.points || P.x0) return mapPoints(opId, p, a => { const m = spanOf(a).mid; return a.map(q => q.map((v, k) => m[k] + (v - m[k]) * f)); });
  if (P.fitWidth && (p.source ?? P.source.default) === "file") {
    const set = ["fitWidth", "fitHeight"].filter(k => P[k] && g(k) > 0);
    if (set.length) set.forEach(k => { p[k] = tidy(g(k) * f); }); else p.fitWidth = tidy(drawn * f);
    return;
  }
  for (const k of SIZES[opId]) if (P[k] && shown(P[k], p, P) && g(k) > 0) p[k] = tidy(g(k) * f);
}
function toMiddle(opId, p) {   // onto the middle of the stock
  const at = [job.stock_w / 2, job.stock_d / 2], P = OPMAP[opId].params;
  if (P.points || P.x0) return mapPoints(opId, p, a => { const m = spanOf(a).mid; return a.map(q => q.map((v, k) => v - m[k] + at[k])); });
  if (P.cx) return Object.assign(p, { cx: exact(at[0]), cy: exact(at[1]) });
  if (opId === "relief.image") return Object.assign(p, { origin: "centre", x: exact(at[0]), y: exact(at[1]) });
  const e = extentOf(opId, p);
  if (e) Object.assign(p, { x: exact(at[0] - e[0] / 2), y: exact(at[1] - e[1] / 2) });
}
function frameOnStock(p) {   // a frame round nothing runs along the edge of the stock
  const g = valueOf("frame.scroll", p), W = +job.stock_w, D = +job.stock_d, small = Math.min(W, D);
  if (g("band") > small * .2) p.band = tidy(small * .2);
  if (g("margin") > small * .06) p.margin = tidy(small * .06);
  const e = g("band") + g("margin") + small * .03;
  Object.assign(p, { around: "rectangle", x: exact(e), y: exact(e), width: exact(W - 2 * e), height: exact(D - 2 * e) });
}
// in an inch job the usual sizes are even fractions, not 2.3622 (60 mm)
const evenInch = v => v >= .15 ? Math.round(v * 16) / 16 : v >= .04 ? Math.round(v * 32) / 32 : v;
const INCH_START = { "engrave.ruler": { length: 4, spacing: .0625, mid_every: 8, major_every: 16 },   // marks every 1/16
  "pocket.counterbore": { cb_dia: .4375, cb_depth: .25, hole_dia: .2656, hole_depth: .625 } };   // a 1/4 in cap screw
const EVEN = ["width", "length", "diameter", "circle", "radius", "height", "depth", "stepdown", "spacing", "spacing_x", "spacing_y", "margin", "minor_len", "major_len"];
function startParams(opId, last, n, above) {   // a new step's settings: what this operation was last set to, on this stock
  const P = OPMAP[opId].params, p = { ...last }, g = valueOf(opId, p), W = +job.stock_w || 0, D = +job.stock_d || 0, T = +job.stock_t || 0;
  const stock = W > 0 && D > 0, mm = v => IN() ? v / 25.4 : v;
  if (IN() && !Object.keys(last).length && (P.points || P.x0 || extentOf(opId, p) || opId === "text.lettering")) {
    Object.assign(p, INCH_START[opId]);
    for (const k of EVEN) if (P[k]?.type === "length" && p[k] === undefined) p[k] = evenInch(g(k));
    if (P.points || P.x0) mapPoints(opId, p, a => a.map(q => q.map(evenInch)));
  }
  if (opId === "surface.dome") p.tip = typeOf(job.tools[n]) === "ball" ? "ball" : "flat";
  if (opId === "frame.scroll") {
    if (above.some(s => s.enabled && OPMAP[s.op])) { if (p.around === "rectangle") delete p.around; }
    else if (stock) frameOnStock(p);
    else if (p.around !== "rectangle") Object.assign(p, { around: "rectangle", x: exact(mm(30)), y: exact(mm(30)) });
  } else if (SHEET[opId]) { if (stock) { useStockSheet({ op: opId, params: p }); if (p.x) p.x = 0; if (p.y) p.y = 0; } }
  else if (opId === "facing.zigzag" && stock) Object.assign(p, { x: 0, y: 0, width: W, length: D });
  else if (stock && (p.place ?? "as set") === "as set") {
    const e = extentOf(opId, p), f = e ? Math.min(.8 * W / e[0], .8 * D / e[1]) : opId === "relief.image" ? .9 * W / g("width") : 1;
    if (f < 1) scaleParams(opId, p, f);
    toMiddle(opId, p);
  } else if (!stock && (p.place ?? "as set") === "as set") {   // no stock size yet: clear of its corner
    const at = v => exact(IN() ? evenInch(v / 25.4) : v);
    if (opId === "pocket.circle") { p.cx ??= at(50); p.cy ??= at(50); }
    else if (/^(pocket\.rect|profile\.rect|test\.grid|relief\.image)$/.test(opId)) { p.x ??= at(10); p.y ??= at(10); }
    else if (opId === "slot.line" && !Object.keys(last).length) mapPoints(opId, p, a => a.map(q => q.map(v => v + at(10))));
  }
  if (opId === "box.panels" && T > 0 && g("rabbetWidth") < T) p.rabbetWidth = T;   // a rabbet takes the next panel's edge
  if (T > 0 && !Object.values(P).some(sp => sp.stock)) {   // no deeper than the board
    const most = (k, v, over = T) => { if (P[k] && g(k) > over + 1e-9) p[k] = exact(v); }, out = /^(drill|profile)\./.test(opId);
    if (!p.through) most("depth", out ? T : T / 2, out ? T : T * .8);
    most("hole_depth", T); most("maxDepth", T * .6, T * .8); most("pocketDepth", T * .6, T * .8);
    if (P.cb_depth && g("cb_depth") >= g("hole_depth")) p.cb_depth = exact(g("hole_depth") / 2);
    if (opId === "surface.dome") most("height", T / 2);
    if (P.tab_height && !p.through && g("depth") >= T) {   // cut out of a thin board: held by tabs
      if (P.tabs_per_side && !(g("tabs_per_side") > 0)) p.tabs_per_side = 2;
      if (g("tab_height") > T / 2) p.tab_height = exact(T / 2);
    }
  }
  return p;
}
const putHere = (s, was) => { for (const [k, v] of Object.entries(s.params)) if (v !== was[k]) (s.put ||= {})[k] = v; };   // see remember()
let fresh = null;   // the step just added (all), or just given a drawing: {id, before, tries, done: fixes made, said, all}
function addStep(opId) {
  const before = snap(), last = recall(opId), bit = pickBit(opId, last);
  const s = { id: uid(), op: opId, tool: bit.tool, enabled: true, params: startParams(opId, last.params, bit.tool, job.steps) };
  putHere(s, last.params);
  job.steps.push(s); open.clear(); open.add(s.id);
  fresh = { id: s.id, before, tries: 0, done: [], said: bit.added ? [`Added T${bit.tool} for this step: ${job.tools[bit.tool].name}`] : [], all: true };
  if (job.feeds) applyAuto();
  renderJob(); schedule();
  if (fresh.said.length) undoBar(fresh.said[0], before);
  const el = $(`.step[data-id="${s.id}"]`), pane = $("#pane-job");   // bring it up only when it opened below the edge
  if (el?.scrollIntoView && el.getBoundingClientRect().top > pane.getBoundingClientRect().bottom - 120) el.scrollIntoView({ block: "center" });
}
// The first run of a new step: what the library knows the answer to is settled at once (the page says what it did,
// with Undo). True when that started another run.
function settle() {
  const f = fresh, i = f ? job.steps.findIndex(s => s.id === f.id) : -1, n = f ? (result.ids || []).indexOf(f.id) + 1 : 0;
  if (!f || queued || scanOn) return false;
  if (i < 0 || !n || f.tries++ >= 4) { fresh = null; return false; }
  const own = runMsgs().filter(r => r.id === f.id && r.fix), err = own.find(r => r.cls !== "warn");
  const does = x => x.move || x.shrink && canShrink(job.steps[i]) || f.all && (x.set || x.bit || x.bit_under || x.bit_size || x.tool || x.angle);
  if (err?.fix.load) return false;   // waiting for its drawing
  let fix = (err ? [err] : own).map(r => r.fix).find(does), quiet = !!fix?.move;
  if (!fix && !err && f.all) { const by = freshSpot(job.steps[i], result.step_bounds?.find(b => b.step === n)); if (by) { fix = { move: by }; quiet = true; } }
  if (!fix || f.done.includes(JSON.stringify(fix))) { fresh = null; return false; }   // right as it is, or no more to do
  f.done.push(JSON.stringify(fix));
  const was = { ...job.steps[i].params }, said = applyFix(i, fix, false);
  putHere(job.steps[i], was);
  if (job.feeds) applyAuto();
  renderJob(); save(); run();
  if (!quiet) { f.said.push(said); undoBar(f.said.join(". "), f.before); }
  return true;
}
// A new step that only its cut shows the size of (a project's parts, a drawing): how far to move it so it is on the
// middle of the stock or, with no stock size set, clear of the corner the job is zeroed on. null: it is fine there.
function freshSpot(s, b) {
  const P = OPMAP[s.op].params, parts = P.x && !P.cx && !SHEET[s.op] && !SIZES[s.op], sr = stockRect();
  if (!b || !(parts || P.cx) || (s.params.place ?? "as set") !== "as set") return null;
  if (sr) {
    const by = [0, 1].map(k => exact((sr[k] + sr[k + 2] - b.min[k] - b.max[k]) / 2)), fits = [0, 1].every(k => b.max[k] - b.min[k] <= sr[k + 2] - sr[k]);
    return parts && fits && Math.max(...by.map(Math.abs)) > fromMm(.5) ? by : null;
  }
  const edge = fromMm(5) + (+job.tools[s.tool]?.diameter || 0) / 2;
  return Math.min(b.min[0], b.min[1]) < 0 ? [0, 1].map(k => exact(Math.max(0, edge - b.min[k]))) : null;
}

/* ---------- Put right with one tap ---------- */
function bitFix(s, fix) {   // {tool} when the job has the bit a fix asks for, else {bit} to add
  if (fix.tool) return { tool: fix.tool };
  const w = wants(s.op), now = typeOf(job.tools[s.tool]), d = n => mmOf(+job.tools[n].diameter), have = ty => toolNums().filter(n => n !== +s.tool && suits(s.op, n, [ty]));
  if (fix.bit) { const bit = CSFeeds.bitByKey(fix.bit), n = have(bit.type)[0]; return n ? { tool: n } : { bit }; }
  const ty = w.types.includes(now) ? now : w.types[0], size = mmOf(fix.bit_size ?? fix.bit_under), ok = fix.bit_size ? v => Math.abs(v - size) < .02 : v => v <= size + 1e-6;
  const n = have(ty).filter(k => ok(d(k))).sort((a, b) => d(b) - d(a))[0];
  if (n) return { tool: n };
  const bit = CSFeeds.BITS.filter(b => b.type === ty && !/oflute|alu/.test(b.cut) && ok(b.d)).sort((a, b) => b.d - a.d)[0];
  if (bit) return { bit };
  const own = fix.bit_size ? size : Math.max(.2, Math.floor(size * 10 + 1e-6) / 10);   // no such bit in the list: a plain one
  return { bit: { name: `${IN() ? +(own / 25.4).toFixed(3) + " in" : +own.toFixed(2) + " mm"} ${{ flat: "end mill", ball: "ball nose", drill: "drill", vbit: "V-bit" }[ty]}`, type: ty, d: own, flutes: 2, angle: ty === "vbit" ? 60 : 0, cut: /flat|ball/.test(ty) ? "up" : "" } };
}
function sayValue(s, k, v) {   // "Depth 5 mm"
  const P = OPMAP[s.op].params, sp = labelFor(P[k] || {}, s.params, P);
  return `${sp.label || k} ${sp.type === "bool" ? (v ? "on" : "off") : sp.type === "font" ? fontLabel(fontValue(v)) : v}${UNIT(sp.type) ? (sp.type === "percent" || sp.type === "angle" ? "" : " ") + UNIT(sp.type) : ""}`;
}
const GOTO = { stock: "Set the stock", tools: "Open Tools", setup: "Open Machine" };
function fixLabel(s, fix) {
  if (fix.goto) return GOTO[fix.goto];
  if (fix.move) return "Move it onto the stock";
  if (fix.shrink) return "Fit it to the stock";
  if (fix.rpm) return `Set T${fix.rpm.tool} to ${fix.rpm.to.toLocaleString()} rpm`;
  if (fix.angle) return `Set T${fix.angle.tool} to ${fix.angle.to}°`;
  if (fix.clear) return fix.clear.includes("tc_at") ? "Change bits wherever the machine stops" : "Don't use a touch plate";
  if (fix.set) return "Set " + Object.entries(fix.set).map(([k, v]) => sayValue(s, k, v)).join(", ");
  const b = bitFix(s, fix);
  return `Use ${b.tool ? `T${b.tool}: ${job.tools[b.tool]?.name || "bit"}` : b.bit.name}`;
}
const tipFollows = s => { if (s.op === "surface.dome" && job.tools[s.tool]) s.params.tip = typeOf(job.tools[s.tool]) === "ball" ? "ball" : "flat"; };   // its Bit end goes with the bit
function moveStep(s, dx, dy) {
  const P = OPMAP[s.op].params, p = s.params, g = valueOf(s.op, p), by = [dx, dy];
  const go = (x, y) => Object.assign(p, { [x]: exact(g(x) + dx), [y]: exact(g(y) + dy) });
  if ((p.place ?? "as set") !== "as set") go("place_x", "place_y");
  else if (P.points || P.x0) mapPoints(s.op, p, a => a.map(q => q.map((v, k) => v + by[k])));
  else P.cx ? go("cx", "cy") : go("x", "y");
}
function applyFix(i, fix, keep = true) {   // makes the change (not the redraw); what it did, in words. keep: remember it for next time
  const s = job.steps[i], who = `Step ${i + 1}`;
  if (fix.angle) { job.tools[fix.angle.tool].angle = fix.angle.to; return `T${fix.angle.tool} set to ${fix.angle.to}°: check it against your bit`; }
  if (fix.rpm) { const t = job.tools[fix.rpm.tool]; t.rpm = fix.rpm.to; if (t.mine) delete t.mine.rpm; return `T${fix.rpm.tool} set to ${fix.rpm.to.toLocaleString()} rpm`; }
  if (fix.clear) { for (const k of fix.clear) delete job[k]; return fix.clear.includes("tc_at") ? "Bits are changed where the machine stops" : "No touch plate: you set the zero"; }
  let said = "";
  if (fix.set) {
    Object.assign(s.params, fix.set);
    if (job.feeds) for (const k of Object.keys(fix.set)) if (k in stepAuto(s)) (s.mine ||= {})[k] = true;
    if (s.op === "frame.scroll" && fix.set.around === "rectangle" && +job.stock_w > 0 && +job.stock_d > 0) frameOnStock(s.params);
    said = `${who}: ${Object.entries(fix.set).map(([k, v]) => sayValue(s, k, v)).join(", ")}`;
  } else if (fix.move) { moveStep(s, ...fix.move); said = `${who} moved onto the stock`; }
  else if (fix.shrink) {
    const was = { ...s.params }, b = (result.step_bounds || []).find(x => x.step === i + 1), P = OPMAP[s.op].params;
    if (s.op === "frame.scroll") frameOnStock(s.params);
    else { scaleParams(s.op, s.params, fix.shrink, b ? b.max[0] - b.min[0] : 0); if ((s.params.place ?? "as set") === "as set") toMiddle(s.op, s.params); }
    const k = [...SIZES[s.op], "fitWidth"].find(x => P[x] && s.params[x] !== was[x]);
    said = `${who} fitted to the stock${k ? ": " + sayValue(s, k, s.params[k]) : ""}`;
  } else {
    const b = bitFix(s, fix);
    s.tool = b.tool || addBit(b.bit); tipFollows(s);
    said = `${who} uses T${s.tool}, ${job.tools[s.tool]?.name || "bit"}${b.bit ? ", added to your tools" : ""}`;
  }
  if (keep) remember(s);
  return said;
}
function onFix(t) {
  const fix = JSON.parse(t.dataset.fix), before = snap();
  if (fix.goto) return goTo(fix.goto);
  const said = applyFix(job.steps.findIndex(s => s.id === t.dataset.id), fix);
  fresh = null;
  (result.settled ||= new Set()).add(t.dataset.msg);   // its message goes now, not after the next run
  if (job.feeds) applyAuto();
  renderJob(); schedule(); undoBar(said, before);
  if (t.closest("#msgs")) t.parentElement.remove();
}
function goTo(sec) {   // the tab a fix points to; on a phone that is behind the Job button
  if (sec === "setup" && section !== "setup") machBack = section;
  section = sec; renderJob();
  toJob();
}
function toJob() {
  const nav = $(".nav");
  if (nav && getComputedStyle(nav).display !== "none") nav.querySelector('button[data-tab="job"]')?.click();
  $("#pane-job").scrollTop = 0;
}
// what the last run said: {cls: err | warn | todo (waiting for a file), text, fix, id: the step's (none: the whole job)}
function runMsgs() {
  const R = result || {}, out = [], ids = R.ids || [];
  const add = (cls, text, step, fix) => { const id = ids[step - 1] || ""; if (!R.settled?.has(id + JSON.stringify(fix))) out.push({ cls: fix?.load ? "todo" : cls, text, fix, id }); };
  for (const e of R.step_errors || []) add("err", e.error + (R.ok && !e.fix?.load ? ". This step is left out of the G-code." : ""), e.step, e.fix);
  if (!R.ok && R.error && !out.length) add("err", R.error, R.step, R.fix);
  if (R.ok) for (const w of R.warnings || []) add("warn", w, R.warning_fixes?.[w]?.step, R.warning_fixes?.[w]?.fix);
  return out;
}
function fixBtn(r) {
  const i = job.steps.findIndex(s => s.id === r.id), s = job.steps[i];
  if (!r.fix || r.id && !s) return "";
  if (r.fix.load) {
    const sp = OPMAP[s.op].params[r.fix.load];
    return `<button type="button" class="fixit" data-act="loadfile" data-path="steps.${i}.params.${r.fix.load}" data-type="${sp.type}" data-accept="${esc(sp.accept || (sp.type === "image" ? "image/*" : ""))}">Load a ${sp.type === "image" ? "picture" : "drawing"}</button>`;
  }
  const { or, ...main } = r.fix.shrink && !canShrink(s) ? { goto: "stock" } : r.fix;
  return [main, or].filter(Boolean).map(fix => `<button type="button" class="fixit" data-act="fix" data-id="${esc(r.id)}" data-msg="${esc(r.id + JSON.stringify(r.fix))}" data-fix="${esc(JSON.stringify(fix))}">${esc(fixLabel(s, fix))}</button>`).join("");
}
const msgRow = r => `<div class="${r.cls}">${esc(r.text)}${fixBtn(r)}</div>`;
function stepMsgs(s) {   // the step's own, under its title: errors, and warnings with something to do about them
  const rows = scanOn || !s.enabled ? [] : runMsgs().filter(r => r.id === s.id && (r.cls !== "warn" || r.fix));
  const tell = x => { x = x.replace(/^step \d+ \(.*?\): /, ""); return x.charAt(0).toUpperCase() + x.slice(1); };
  return { html: rows.map(r => msgRow({ ...r, text: tell(r.text) })).join(""), bad: rows.some(r => r.cls === "err") };
}
// the whole job's messages with a button, above the steps where the preview (and its messages) is on another tab
const jobMsgs = () => scanOn ? "" : runMsgs().filter(r => !r.id && r.fix).map(msgRow).join("");

const MEM_KEY = "cheeseshop.opmem.v1";
const MEM_SKIP = new Set(["file", "image"]);      // big or file-bound: not carried to new steps
let opMem = (() => { try { return JSON.parse(localStorage.getItem(MEM_KEY) || "{}") || {}; } catch (e) { return {}; } })();
// entries carry their units (u); ones from before 1.11 are in the job's
for (const m of Object.values(opMem)) if (m && !m.u) m.u = IN() ? "in" : "mm";
function memSave() { try { localStorage.setItem(MEM_KEY, JSON.stringify(opMem)); } catch (e) {} }
function remember(s, picked) {   // picked: the bit was chosen by hand, not given to the step
  const op = OPMAP[s.op];
  if (!op) return;
  const params = {}, was = opMem[s.op] || {}, u = IN() ? "in" : "mm";
  for (const [k, v] of Object.entries(s.params || {})) {
    if (MEM_SKIP.has(op.params[k]?.type)) continue;
    if (s.put?.[k] !== v) params[k] = v;   // put there by the page (its place on this stock, a size that fits it): not a choice
    else if (was.u === u && was.params?.[k] !== undefined) params[k] = was.params[k];
  }
  const kind = picked ? typeOf(job.tools[s.tool]) : +was.tool === +s.tool ? was.kind : undefined;
  opMem[s.op] = { params, tool: s.tool, u, ...(kind ? { kind } : {}) };
  memSave();
}
function recall(opId) {
  const m = opMem[opId], u = IN() ? "in" : "mm";
  // a ruler's marks are 1 mm or 1/16 in apart: one unit's are no use in the other
  if (!m || m.u !== u && opId === "engrave.ruler") return { params: {}, tool: null };
  const params = structuredClone(m.params || {});
  if (m.u !== u) convertParams(OPMAP[opId], params, IN() ? 1 / 25.4 : 25.4, IN() ? 4 : 3);
  return { params, tool: job.tools[m.tool] ? +m.tool : null, kind: m.kind };
}
function setPath(path, raw, type, el) {
  const keys = path.split(".");
  let o = job;
  if (keys[0] === "scan") { keys.shift(); o = scanOpts; }
  else if (keys[0] === "mdraft") { keys.shift(); o = mdraft || {}; }
  for (let i = 0; i < keys.length - 1; i++) o = o[keys[i]] ??= {};
  const onStock = /^stock_[wd]$/.test(path) ? job.steps.filter(s => stockSteps ? stockSteps.has(s.id) : sheetIsStock(s)) : [];
  let v = raw;
  if (type === "bool") v = el.checked;
  else if (type === "int") v = raw === "" ? "" : parseInt(raw, 10);
  else if (!["text", "longtext", "choice", "points", "font"].includes(type)) v = raw === "" ? "" : parseFloat(raw);
  o[keys.at(-1)] = v;
  if (+job.stock_w > 0 && +job.stock_d > 0) onStock.forEach(useStockSheet);
  if (keys[0] === "steps" && (keys[2] === "params" || keys[2] === "tool") && job.steps[+keys[1]]) remember(job.steps[+keys[1]], keys[2] === "tool");
}

$("#pane-job").addEventListener("input", e => {
  const el = e.target;
  if (!el.dataset.path) return;
  setPath(el.dataset.path, el.value, el.dataset.type, el);
  fresh = null;
  if (job.feeds) {   // a number typed over an Auto one is yours from now on
    let m = /^tools\.(\d+)\.(rpm|feed|plunge)$/.exec(el.dataset.path), o = null, k = null;
    if (m) { o = job.tools[m[1]]; k = m[2]; }
    else if ((m = /^steps\.(\d+)\.params\.(\w+)$/.exec(el.dataset.path)) && m[2] in stepAuto(job.steps[+m[1]])) { o = job.steps[+m[1]]; k = m[2]; }
    if (o) { (o.mine ||= {})[k] = true; const box = el.closest(".f") || el; box.classList.remove("auto"); box.classList.add("mine"); if (el.classList.contains("auto")) el.classList.replace("auto", "mine"); }
  }
  if (el.tagName === "SELECT") renderJob();   // other fields may show or hide with it
  if (/^stock_/.test(el.dataset.path)) { sim = null; if (!view.userMoved) fit(); draw(); }
  if (el.dataset.path.endsWith(".enabled")) el.closest(".step").classList.toggle("off", !el.checked);
  schedule();
});
function onAct(e) {
  const t = e.target.closest("[data-act]");
  if (!t || t.disabled || e.target.matches("select,input,textarea")) return;
  const i = +t.dataset.i, a = t.dataset.act, S = job.steps;
  if (a === "help") return;   // tap help opens and closes on its own (setHelp)
  if (a === "toggle") { const id = S[i].id; open.has(id) ? open.delete(id) : open.add(id); t.parentElement.classList.toggle("open"); return; }
  if (a === "sec") {
    if (t.dataset.v === "setup" && section !== "setup") { machBack = section; if (!machinePicked && !machOpen) machStart(); }
    if (t.dataset.v !== "setup" && machOpen) { mdraft = null; machOpen = false; machMake = ""; }   // leaving the tab drops an unsaved pick
    section = t.dataset.v; renderJob(); return;
  }
  if (a === "machopen") { machStart(); renderJob(); return; }
  if (a === "machmake") {
    const mk = t.dataset.v;
    if (mk === "Custom") { machMake = "Custom"; mdraft.machine_id = "Custom"; mdraft.post ||= job.post || "grbl"; }
    else machMake = machMake === mk ? "" : mk;
    renderJob(); return;
  }
  if (a === "machmodel") { draftModel(+t.dataset.v); renderJob(); return; }
  if (a === "machsave") { machSave(); applyAuto(); renderJob(); schedule(); $("#pane-job").scrollTop = 0; return; }
  if (a === "machcancel") { mdraft = null; machOpen = false; machMake = ""; renderJob(); return; }
  if (a === "grp") { opGroup = opGroup === t.dataset.v ? "" : t.dataset.v; renderJob(); return; }
  if (a === "autofeeds") { autoOpen = !autoOpen; renderJob(); return; }
  if (a === "autodone") { autoOpen = false; autoTool = ""; renderJob(); return; }
  if (a === "autogrp") { const g = t.dataset.v; autoGrp = (autoGrp || CSFeeds.BY_NAME[job.feeds?.mat]?.group) === g ? "-" : g; renderJob(); return; }
  if (a === "autotool") { autoTool = autoTool === t.dataset.n ? "" : t.dataset.n; renderJob(); return; }
  if (a === "automat") { job.feeds = { mat: t.dataset.v, level: job.feeds?.level || autoLevel }; autoGrp = ""; }
  if (a === "autolevel") { autoLevel = t.dataset.v; if (job.feeds) job.feeds.level = autoLevel; }
  if (a === "autooff") { delete job.feeds; for (const x of [...Object.values(job.tools), ...job.steps]) delete x.mine; }
  if (a === "autoall") for (const x of [...Object.values(job.tools), ...job.steps]) x.mine = {};
  if (a === "autotoolback") job.tools[t.dataset.n].mine = {};
  if (a === "autoback") {   // one field back to its Auto value
    const m = /^steps\.(\d+)\.params\.(\w+)$/.exec(t.dataset.path || "");
    if (m && job.steps[+m[1]]?.mine) delete job.steps[+m[1]].mine[m[2]];
  }
  if (a === "autobit") {   // swap the tool for a bit from the list: its name, size, type, cut and flutes
    const b = CSFeeds.BITS[+t.dataset.v], tl = job.tools[t.dataset.n], was = snap();
    setTimeout(() => undoBar(`T${t.dataset.n} is now ${b.name}`, was));
    Object.assign(tl, { name: b.name, diameter: fromMm(b.d, IN() ? 4 : 4), type: b.type, angle: b.angle || 0, cut: b.cut || "up", flutes: b.flutes, center_cut: !/^Surfacing/.test(b.name) });
    if (tl.mine) tl.mine = {};
  }
  if (a === "scan") return setScan(!scanOn);
  if (a === "scanback") return setScan(false);
  if (a === "scanload") return $("#scanfile").click();
  if (a === "scansample") return loadScan("example.nc", SCAN_SAMPLE);
  if (a === "scanclear") {   // back to an empty scanner
    scanFile = null; scanOpts.tools = {}; scanOpts.fs = {}; codeStart = 0; sim = null; view.userMoved = false;
    runId++; result = { ok: false, error: "" };
    renderJob(); renderOutput();
    return;
  }
  if (a === "scandl") return scanSave();
  if (a === "scanline") return scanJump(+t.dataset.out);
  if (a === "scancopy") {
    if (!result?.ok) return;
    navigator.clipboard.writeText(result.gcode).then(() => { t.classList.add("on"); setTimeout(() => t.classList.remove("on"), 1400); },
      () => { scanJump(1); const r = document.createRange(); r.selectNodeContents($("#gcode")); getSelection().removeAllRanges(); getSelection().addRange(r); });
    return;
  }
  if (a === "scanfix" || a === "scanfs") {
    const on = t.getAttribute("aria-pressed") !== "true";
    if (a === "scanfix") scanOpts.fix[t.dataset.id] = on; else scanOpts.fs[t.dataset.k] = on;
    t.setAttribute("aria-pressed", on); t.classList.toggle("on", on);
    return schedule();
  }
  if (a === "pick") {
    if (t.dataset.path === "post") pickMachine();
    const v = t.dataset.type === "bool" ? t.dataset.v === "true" : t.dataset.v;
    if (t.dataset.path === "units") { if (v !== (IN() ? "in" : "mm")) convertJob(job, v); }
    else setPath(t.dataset.path, v, t.dataset.type === "bool" ? "text" : t.dataset.type, t);
    const m = /^tools\.(\d+)\.type$/.exec(t.dataset.path || "");
    if (m && v === "vbit" && !(+job.tools[m[1]].angle > 0)) job.tools[m[1]].angle = 60;
    if (m) stepsUsing(m[1]).forEach(k => tipFollows(S[k - 1]));
    const st = /^steps\.(\d+)\.tool$/.exec(t.dataset.path || "");
    if (st) tipFollows(S[+st[1]]);
  }
  if (a === "fix") return onFix(t);
  if (a === "pickfont") return FontPicker.open(t.dataset.path);
  if (a === "loadfile") { fileTarget = { path: t.dataset.path, type: t.dataset.type }; $("#paramfile").accept = t.dataset.accept || ""; $("#paramfile").click(); return; }
  if (a === "clearfile") setPath(t.dataset.path, "", "text", t);
  if (a === "en") S[i].enabled = !S[i].enabled;
  if (a === "add") return addStep(t.dataset.op);
  const before = /^(del|reset|deltool|new)$/.test(a) ? snap() : null;
  let undone = "";
  if (a === "del") { undone = `Deleted step ${i + 1}`; S.splice(i, 1); }
  if (a === "up") [S[i - 1], S[i]] = [S[i], S[i - 1]];
  if (a === "down") [S[i + 1], S[i]] = [S[i], S[i + 1]];
  if (a === "dup") { const c = structuredClone(S[i]); c.id = uid(); S.splice(i + 1, 0, c); open.add(c.id); }
  if (a === "reset") { undone = `Step ${i + 1} reset to defaults`; S[i].params = startParams(S[i].op, {}, S[i].tool, S.slice(0, i)); S[i].mine = {}; delete S[i].put; putHere(S[i], {}); delete opMem[S[i].op]; memSave(); }
  if (a === "addtool") { const n = Math.max(0, ...Object.keys(job.tools).map(Number)) + 1; job.tools[n] = { name: `Tool ${n}`, diameter: fromMm(3.175, 4), rpm: 18000, type: "flat", angle: 0, feed: fromMm(1000, 1), plunge: fromMm(300, 1) }; }
  if (a === "deltool") {   // steps on it move to the nearest tool left; the last tool gives way to a fresh T1
    const n = +t.dataset.n, used = stepsUsing(n);
    delete job.tools[n];
    let said = `Deleted T${n}`;
    if (!toolNums().length) { job.tools[1] = { name: "Tool 1", diameter: fromMm(3.175, 4), rpm: 18000, type: "flat", angle: 0, feed: fromMm(1000, 1), plunge: fromMm(300, 1) }; said += "; T1 is a new blank tool"; }
    if (used.length) {
      const to = toolNums().reduce((p, c) => Math.abs(c - n) < Math.abs(p - n) ? c : p);
      job.steps.forEach(s => { if (+s.tool === n) { s.tool = to; tipFollows(s); } });
      said += `; ${stepList(used)} now use${used.length > 1 ? "" : "s"} T${to}`;
    }
    undone = said;
  }
  if (a === "export") return exportJob();
  if (a === "import") return $("#importer").click();
  if (a === "new") {
    if (!confirm("Start a new job? The current job is replaced.")) return;
    const keep = ["machine_id", "travel_x", "travel_y", "travel_z", "spindle_min", "spindle_max", "cut_max", "mclass", "dial", "feeds",
      "direction", "safe_z", "clearance", "rapid_rate", "slot_feed", "arc_fit", "spinup"].filter(k => job[k] != null);
    const was = job;
    job = normalize(blankJob(job.post || "grbl"));
    if (was.units === "in") convertJob(job, "in");
    for (const k of keep) job[k] = was[k];   // the machine and its settings stay: it's the same machine
    open.clear();
    section = "stock";
    undone = "Started a new job";
  }
  fresh = a === "reset" ? { id: S[i].id, before, tries: 0, done: [], said: [undone], all: true } : null;
  if (job.feeds && /^(auto|dup|reset|addtool|deltool|new)/.test(a) || job.feeds && a === "pick" && /^(tools\.\d+\.(type|cut|flutes)|steps\.\d+\.tool|units)$/.test(t.dataset.path || "")) applyAuto();
  renderJob(); schedule();
  if (before && undone) undoBar(undone, before);
  if (a === "new") toJob();
}
// clicking into a field highlights its contents so typing replaces them;
// a second click places the cursor for a partial edit
let justFocused = null;
$("#pane-job").addEventListener("focusin", e => {
  const el = e.target;
  if (!el.matches("input:not([type=checkbox]),textarea") || !el.dataset.path) return;
  el.dataset.prev = el.value; el.select(); justFocused = el;
  if (/^stock_[wd]$/.test(el.dataset.path)) stockSteps = new Set(job.steps.filter(sheetIsStock).map(s => s.id));
});
$("#pane-job").addEventListener("mouseup", e => {
  if (e.target === justFocused) { e.preventDefault(); justFocused = null; }  // keep the highlight after the focusing click
});
$("#pane-job").addEventListener("focusout", e => {
  const el = e.target;
  if (el.dataset.prev === undefined) return;
  const changed = el.value !== el.dataset.prev;
  if (el.value === "") { el.value = el.dataset.prev; setPath(el.dataset.path, el.value, el.dataset.type, el); schedule(); }
  delete el.dataset.prev;
  stockSteps = null;
  if (justFocused === el) justFocused = null;
  // a number other fields depend on (a tab count, say): redraw the step so they show or hide,
  // and keep the cursor in the field it moved to
  if (changed && job.feeds && /^tools\.\d+\.(diameter|angle)$/.test(el.dataset.path || "")) setTimeout(() => {   // a new bit size: new feeds
    const to = e.relatedTarget?.dataset?.path;
    applyAuto(); renderJob(); schedule();
    const f = to && $(`#pane-job [data-path="${to}"]`);
    if (f) f.focus();
  });
  const m = changed && /^steps\.(\d+)\.params\.(\w+)$/.exec(el.dataset.path || "");
  const op = m && OPMAP[job.steps[+m[1]]?.op];
  if (op && controls(op).has(m[2])) setTimeout(() => {
    const to = e.relatedTarget?.dataset?.path;
    renderJob();
    const f = to && $(`#pane-job [data-path="${to}"]`);
    if (f) f.focus();
  });
});
$("#pane-job").addEventListener("keydown", e => {
  const el = e.target;
  if (e.key === "Enter" && el.matches("input")) el.blur();
  if (e.key === "Escape" && el.dataset.prev !== undefined) {
    el.value = el.dataset.prev; setPath(el.dataset.path, el.value, el.dataset.type, el); schedule(); el.blur();
  }
});
$("#pane-job").addEventListener("click", onAct);
$("#pane-job").addEventListener("toggle", e => { if (e.target.matches?.(".scanset")) scanSetOpen = e.target.open; }, true);
$("#pane-job").addEventListener("focusout", () => setTimeout(() => { if (scanPending) renderScanRes(); }));
$("#scanfile").addEventListener("change", async e => {
  const f = e.target.files[0]; e.target.value = "";
  if (f) loadScan(f.name, await f.text());
});
// drop a G-code file anywhere on the page to scan it
document.addEventListener("dragover", e => { if ([...(e.dataTransfer?.types || [])].includes("Files")) e.preventDefault(); });
document.addEventListener("drop", async e => {
  const f = e.dataTransfer?.files?.[0];
  if (!f || /\.(json|svg|dxf|png|jpe?g|gif|webp)$/i.test(f.name)) return;
  e.preventDefault();
  loadScan(f.name, await f.text());
});
$("#proj").addEventListener("click", onAct);

// Saves go into one folder picked on the first save and remembered after
// (Documents\Projects\Cheese Shop\output on the author's PC); browsers
// without folder access download instead.
function download(name, text, type) {
  return OutputFolder.saveAndTell("cheeseshop",
    "a folder you pick for Cheese Shop files", name, text, type);
}
const slug = () => (job.name || "job").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "job";
function exportJob() { const { ...j } = job; download(slug() + ".json", JSON.stringify({ ...j, steps: j.steps.map(({ id, put, ...s }) => s) }, null, 2), "application/json"); }
// file and picture fields: a file is kept in the job as text; a picture as greyscale, at most
// IMG_MAX px on its longer side (transparency on white), base64 - so jobs export whole
const IMG_MAX = 600;
let fileTarget = null;
function importer() {   // the engines' SVG, DXF and STL readers, on the page (a worker has no DOMParser)
  if (typeof CSEngine === "undefined" || !CSEngine.importShapes)
    (0, eval)(["csengine.js", "vcarve.js"].map(n => document.querySelector(`script[data-engine="${n}"]`).textContent).join("\n;\n"));
  return CSEngine;
}
// A drawing or picture just loaded that is bigger than the stock is fitted to it before it is cut: what was set, or ""
function fitLoaded(s, k, v) {
  const P = OPMAP[s.op].params, p = s.params, g = valueOf(s.op, p), W = +job.stock_w, D = +job.stock_d;
  if (!(W > 0 && D > 0)) return "";
  let key = "", to = 0;
  if (s.op === "relief.image" && k === "image" && v.w > 0) {
    if (g("width") * v.h / v.w > D) { key = "width"; to = .9 * D * v.w / v.h; }
  } else if (k === "file" && P.fitWidth && !(g("fitWidth") > 0) && !(P.fitHeight && g("fitHeight") > 0)) {
    let q;
    try { q = (v.shapes || importer().importShapes(v.name, v.text)).paths.flatMap(x => x.pts); } catch (e) { return ""; }   // the run says what is wrong with it
    const xy = [0, 1].map(j => q.reduce((m, z) => [Math.min(m[0], z[j]), Math.max(m[1], z[j])], [1 / 0, -1 / 0]));
    // a DXF that doesn't say its units counts as drawn in the job's
    const units = +(/\$INSUNITS\s*\n\s*70\s*\n\s*(\d+)/.exec(v.text || "")?.[1] || 0), own = !v.shapes && /\.dxf$/i.test(v.name) && ![1, 2, 4, 5, 6].includes(units);
    const [w, h] = xy.map(m => (m[1] - m[0]) / (IN() && !own ? 25.4 : 1));
    if (w > W || h > D) { key = "fitWidth"; to = .9 * w * Math.min(W / w, D / h); }
  }
  if (!(to > 0)) return "";
  p[key] = tidy(to);
  return `Step ${job.steps.indexOf(s) + 1} fitted to the stock: ${sayValue(s, key, p[key])}`;
}
async function readParamFile(f, type) {
  if (type === "image" && /\.stl$/i.test(f.name)) {   // an STL relief: its top, seen from above
    return importer().stlHeightmap(f.name, new Uint8Array(await f.arrayBuffer()));
  }
  if (type !== "image") {
    const text = await f.text(), out = { name: f.name, text };
    if (/\.svg$/i.test(f.name) || /<svg[\s>]/i.test(text.slice(0, 2000))) {
      out.shapes = importer().importShapes(f.name, text);
      if (!out.shapes.paths.length) throw new Error("no shapes found in it");
    }
    return out;
  }
  const bmp = await createImageBitmap(f);
  const k = Math.min(1, IMG_MAX / Math.max(bmp.width, bmp.height));
  const w = Math.max(8, Math.round(bmp.width * k)), h = Math.max(8, Math.round(bmp.height * k));
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.imageSmoothingQuality = "high"; g.drawImage(bmp, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data;
  let bin = "";
  for (let i = 0, p = 0; i < w * h; i++, p += 4) bin += String.fromCharCode(Math.round(0.2126 * px[p] + 0.7152 * px[p + 1] + 0.0722 * px[p + 2]));
  return { name: f.name, w, h, data: btoa(bin) };
}
$("#paramfile").addEventListener("change", async e => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f || !fileTarget) return;
  const { path, type } = fileTarget; fileTarget = null;
  try {
    const got = await readParamFile(f, type), before = snap(), at = path.split("."), s = job.steps[+at[1]], was = { ...s?.params };
    setPath(path, got, "text");
    const said = s ? fitLoaded(s, at[3], got) : "";
    if (said) putHere(s, { ...was, [at[3]]: got });
    // the first run looks after it too: all it does for a step just added, the fit alone for an older one
    if (s) fresh = { id: s.id, tries: 0, done: [], said: said ? [said] : [], before, all: fresh?.id === s.id && fresh.all };
    renderJob(); schedule();
    if (said) undoBar(said, before);
  }
  catch (err) { alert(`Couldn't read ${f.name}: ${err.message}`); }
});
$("#importer").addEventListener("change", async e => {
  const f = e.target.files[0]; if (!f) return;
  try { job = normalize(JSON.parse(await f.text())); fresh = null; if (job.post) pickMachine(); open.clear(); section = job.steps.length ? "ops" : "stock"; refreshAuto(); renderJob(); schedule(); }
  catch (err) { alert("That file isn't a valid job: " + err.message); }
  e.target.value = "";
});

/* ---------- Output ---------- */
function fmtTime(s) { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), r = s % 60; return h ? `${h}h ${m}m` : m ? `${m}m ${r}s` : `${r}s`; }
function rng(b, i) { return b ? `${+b.min[i].toFixed(2)} to ${+b.max[i].toFixed(2)}` : "–"; }

let lastCut = "";   // the steps of the last job that made G-code, for keeping its picture through a passing error
function renderOutput() {
  renderOutput0();
  if (scanOn) return renderScanRes();
  for (const el of document.querySelectorAll("#pane-job .step[data-id]")) {   // each step's own messages, in place
    const s = job.steps.find(x => x.id === el.dataset.id), box = $(".step-m", el);
    if (!s || !box) continue;
    const said = stepMsgs(s);
    box.innerHTML = said.html; el.classList.toggle("bad", said.bad);
  }
  const all = $("#pane-job .job-m");
  if (all) all.innerHTML = jobMsgs();
}
function renderOutput0() {
  const m = $("#msgs"), st = $("#stats"), g = $("#gcode");
  const full = saveFailed ? `<div class="warn">This job is too big to keep in the browser (or its storage is off). Save it to a file with Export.</div>` : "";
  $("#dl").disabled = $("#copy").disabled = !result.ok;
  $("#resume").disabled = !result.ok && !(scanOn && scanFile);
  const cut = job.steps.filter(s => s.enabled).map(s => s.id).join();
  if (!result.ok) {
    const empty = scanOn ? !scanFile || !result.error : !job.steps.some(s => s.enabled);
    m.innerHTML = empty ? `<div style="color:var(--muted)">${scanOn ? (scanFile ? "" : "Load a G-code file to scan it.") : "Add an operation to start."}</div>`
      : scanOn ? `<div class="err">${esc(result.error)}</div>` : full + runMsgs().map(msgRow).join("");
    st.innerHTML = ""; g.innerHTML = "";   // nothing old is left looking like this job's
    if (empty || scanOn || cut !== lastCut) { if (!view.userMoved) fit(); draw(); $("#cv").style.opacity = 1; }
    else $("#cv").style.opacity = .35;
    return;
  }
  lastCut = cut;
  $("#cv").style.opacity = 1;
  const left = (result.step_errors || []).length, rows = scanOn ? [] : runMsgs();
  m.innerHTML = full +
    (left ? `<div class="err">INCOMPLETE: ${left} step${left > 1 ? "s are" : " is"} missing from the G-code. See the red messages.</div>` : "") +
    rows.filter(r => r.cls !== "warn").map(msgRow).join("") +
    (result.notes || []).map(n => `<div class="note">${esc(n)}</div>`).join("") +
    (scanOn ? result.warnings.map(w => `<div class="warn">${esc(w)}</div>`) : rows.filter(r => r.cls === "warn").map(msgRow)).join("");
  const b = result.cut_bounds || result.bounds;
  st.innerHTML = [["Lines", result.lines], ["Cycle time", "~" + fmtTime(result.time_s)], ["X range", rng(b, 0)], ["Y range", rng(b, 1)], ["Z range", rng(b, 2)]]
    .map(([k, v]) => `<div class="stat"><b>${esc(v)}</b><span>${k}</span></div>`).join("");
  showCode(result.gcode.split("\n"));
  if (!view.userMoved) fit();
  draw();
}
$("#msgs").addEventListener("click", onAct);

// the G-code pane shows 6000 lines at a time (from codeStart); scanned files mark the lines the fixes changed
function showCode(lines) {
  const g = $("#gcode"), N = 6000, chg = scanOn && result.scan ? new Set(result.scan.changed) : null;
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  const a = lines.length > N ? Math.min(codeStart, lines.length - N) : 0, b = Math.min(lines.length, a + N);
  const fmt = l => l.startsWith("(") || l === "%" ? `<span class="c">${esc(l)}</span>` : l.startsWith("M0") ? `<span class="w">${esc(l)}</span>` : esc(l);
  const out = a > 0 ? [`<span class="c">(… ${a} lines above)</span>`] : [];
  for (let k = a; k < b; k++) out.push(chg ? `<span data-l="${k + 1}"${chg.has(k) ? ' class="chg"' : ""}>${fmt(lines[k])}</span>` : fmt(lines[k]));
  if (b < lines.length) out.push(`<span class="c">(… ${lines.length - b} more lines in the download)</span>`);
  g.innerHTML = out.join("\n");
}
/* ---------- Export guard ---------- */
// Nothing leaves the page as a finished file when the job is incomplete (steps left out because they
// couldn't be cut) or when the G-code scanner finds errors a controller would stop on. The operator
// is shown what, and has to say yes for each export; the answer is never remembered. An incomplete
// file also says so in its first lines and in its file name.
let checkSeq = 0;
const checkWait = {};
function checkGcode(text) {   // the scanner's errors in this G-code (null when it couldn't run)
  return new Promise(resolve => {
    if (!worker || !text) return resolve(null);
    const id = ++checkSeq;
    checkWait[id] = resolve;
    setTimeout(() => { if (checkWait[id]) { delete checkWait[id]; resolve(null); } }, 20000);
    worker.postMessage({ type: "check", id, text, opts: JSON.stringify({ post: job.post || "grbl", z0: "top", stock_t: +job.stock_t || 0,
      safe_z: job.safe_z ?? 5, clear: job.clearance ?? 1, max_feed: job.rapid_rate || 3000, job_tools: job.tools }) });
  });
}
async function exportOk(what) {
  if (scanOn) return true;   // the scanner works on files made elsewhere
  const lines = (result?.incomplete || []).map(e => `• ${e.error}`);
  const found = (await checkGcode(result?.gcode)) || [];
  const where = i => i.n > 1 ? ` (${i.n} places${i.line ? `, first at line ${i.line}` : ""})` : i.line ? ` (line ${i.line})` : "";
  const scanned = found.map(i => `• ${i.title}${where(i)}`);
  if (!lines.length && !scanned.length) return true;
  const msg = (lines.length ? `This job is INCOMPLETE. These steps are NOT in the G-code:\n${lines.join("\n")}\n\n` : "") +
    (scanned.length ? `The G-code scanner found errors a machine would stop on:\n${scanned.join("\n")}\n\n` : "") +
    `${what} anyway? ${lines.length ? "The file is marked incomplete in its first lines and in its name." : ""}`;
  return confirm(msg);
}
const markIncomplete = name => result?.incomplete?.length ? name.replace(/(\.[A-Za-z0-9]+)$/, "_INCOMPLETE$1") : name;

/* ---------- Resume after a stop ---------- */
// Asks where the job stopped and saves a file that starts there (resume.js), with a safe way back down.
async function resumeJob() {
  const text = result?.ok && result.gcode ? result.gcode : scanOn ? scanFile?.text || "" : "";
  if (!text) return OutputFolder.toast("Nothing to resume: make the G-code first");
  if (!scanOn && !(await exportOk("Make the resume file"))) return;
  const spec = prompt("Start again from where it stopped. Type one of these:\n  a line number (1234)\n  a step (s3)\n  or the % done from FluidNC (47.5%; it starts 20 lines earlier to be safe)", "");
  if (spec == null || !spec.trim()) return;
  const w = Resume.where(text, spec);
  if (w.error) return OutputFolder.toast(w.error);
  const t = job.tools?.[String((job.steps.find(s => s.enabled) || {}).tool || 1)] || {};
  const base = scanOn ? scanName().replace(/\.(nc|gcode|ngc|tap|txt)$/i, "") : slug();
  const r = Resume.from(text, w.line, { name: job.name || base, plunge: scanOn ? 0 : +t.plunge || 0, spinup: +job.spinup || 3 });
  if (r.error) return OutputFolder.toast(r.error);
  const name = scanOn ? `${base}_resume-L${r.line}.nc` : markIncomplete(`${base}_resume-L${r.line}.nc`);
  await download(name, r.text, "text/plain");
  OutputFolder.toast(`Saved ${name}: ${r.info}. It pauses first: check the bit and zero, then resume.`);
}
$("#resume").addEventListener("click", () => resumeJob());
$("#dl").addEventListener("click", async () => {
  if (!result?.ok) return;
  if (scanOn) return scanSave();
  if (await exportOk("Save it")) download(markIncomplete(slug() + ".nc"), result.gcode, "text/plain");
});
$("#copy").addEventListener("click", async () => {
  if (!result?.ok) return;
  if (!scanOn && !(await exportOk("Copy it"))) return;
  const c = $("#copy");
  try { await navigator.clipboard.writeText(result.gcode); c.title = "Copied"; }
  catch (e) { const r = document.createRange(); r.selectNodeContents($("#gcode")); getSelection().removeAllRanges(); getSelection().addRange(r); c.title = "Selected"; }
  c.classList.add("on");
  setTimeout(() => { c.classList.remove("on"); c.title = "Copy G-code"; }, 1400);
});

/* ---------- Preview canvas ---------- */
const cv = $("#cv"), ctx = cv.getContext("2d");
const view = { mode: "top", s: 1, ox: 0, oy: 0, userMoved: false };
const proj = p => view.mode !== "side" ? [p[0], p[1]] : [p[0], p[2]];

function size() {
  const r = cv.getBoundingClientRect(), d = devicePixelRatio || 1;
  cv.width = Math.max(1, r.width * d); cv.height = Math.max(1, r.height * d);
  ctx.setTransform(d, 0, 0, d, 0, 0);
  return r;
}
// the stock as [x0, y0, x1, y1] (machine X/Y after the work zero), or null when its size isn't set
function stockRect() {
  if (scanOn) return null;
  const w = +job.stock_w, d = +job.stock_d;
  if (!(w > 0 && d > 0)) return null;
  const z = job.zero || "front-left";
  const zx = z === "centre" ? w / 2 : z.endsWith("right") ? w : 0, zy = z === "centre" ? d / 2 : z.startsWith("back") ? d : 0;
  return [-zx, -zy, w - zx, d - zy];
}
function fit() {
  const sr = stockRect(), t = +(scanOn ? scanOpts.stock_t : job.stock_t) || 0, cut = result?.ok && result.bounds;
  if (!cut && !sr) return;
  const r = cv.getBoundingClientRect(); if (!r.width) return;
  const a = view.mode !== "side" ? [0, 1] : [0, 2];
  const b = cut ? { min: result.bounds.min.slice(), max: result.bounds.max.slice() } : { min: [sr[0], sr[1], 0], max: [sr[2], sr[3], +job.safe_z || 5] };
  if (sr) { b.min[0] = Math.min(b.min[0], sr[0]); b.max[0] = Math.max(b.max[0], sr[2]); b.min[1] = Math.min(b.min[1], sr[1]); b.max[1] = Math.max(b.max[1], sr[3]); }
  if (t > 0) b.min[2] = Math.min(b.min[2], -t);
  const w = Math.max(1e-3, b.max[a[0]] - b.min[a[0]]), h = Math.max(1e-3, b.max[a[1]] - b.min[a[1]]);
  view.s = Math.min((r.width - 40) / w, (r.height - 40) / h);
  view.ox = r.width / 2 - (b.min[a[0]] + w / 2) * view.s;
  view.oy = r.height / 2 + (b.min[a[1]] + h / 2) * view.s;
  view.userMoved = false;
}
const X = v => view.ox + v * view.s, Y = v => view.oy - v * view.s;

function niceStep(px) { const raw = 60 / view.s, p = 10 ** Math.floor(Math.log10(raw)), n = raw / p; return (n < 2 ? 2 : n < 5 ? 5 : 10) * p; }

function draw() {
  const r = size();
  ctx.clearRect(0, 0, r.width, r.height);
  if (!result?.ok && !stockRect()) return;
  // grid
  const st = niceStep();
  ctx.lineWidth = 1; ctx.strokeStyle = "rgba(214,170,74,.06)"; ctx.beginPath();
  for (let gx = Math.floor(-view.ox / view.s / st) * st; X(gx) < r.width; gx += st) { ctx.moveTo(X(gx) + .5, 0); ctx.lineTo(X(gx) + .5, r.height); }
  for (let gy = Math.floor((view.oy - r.height) / view.s / st) * st; Y(gy) > 0; gy += st) { ctx.moveTo(0, Y(gy) + .5); ctx.lineTo(r.width, Y(gy) + .5); }
  ctx.stroke();
  // axes at origin
  ctx.strokeStyle = "rgba(214,170,74,.35)"; ctx.beginPath();
  ctx.moveTo(X(0), Y(0)); ctx.lineTo(X(0) + 28, Y(0)); ctx.moveTo(X(0), Y(0)); ctx.lineTo(X(0), Y(0) - 28); ctx.stroke();
  ctx.fillStyle = "rgba(214,170,74,.6)"; ctx.font = "11px JetBrains Mono, monospace";
  ctx.fillText("X", X(0) + 31, Y(0) + 4); ctx.fillText(view.mode !== "side" ? "Y" : "Z", X(0) - 3, Y(0) - 32);
  ctx.fillText(`grid ${+st.toPrecision(3)} ${scanOn ? "mm" : job.units}`, 10, r.height - 10);

  drawStock();
  if (!result?.ok) return;
  if (view.mode === "sim") return drawSim(r);
  const zmin = result.bounds.min[2], zr = Math.max(1e-6, 0 - zmin);
  const side = view.mode === "side";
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
  ctx.setLineDash([]);
  // feeds: deeper = brighter, in 8 depth bands - one path and one stroke per band. Tiny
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
}

// the stock: its outline from above, or its thickness from the side
function drawStock() {
  const sr = stockRect(), t = +(scanOn ? scanOpts.stock_t : job.stock_t) || 0;
  if (!sr && !(t > 0)) return;
  const side = view.mode === "side";
  let x0, y0, x1, y1;
  if (side) {
    const xs = sr ? [sr[0], sr[2]] : [result.bounds.min[0], result.bounds.max[0]];
    [x0, x1] = xs; y0 = t > 0 ? -t : result?.bounds?.min[2] ?? 0; y1 = 0;
  } else {
    if (!sr) return;
    [x0, y0, x1, y1] = sr;
  }
  ctx.fillStyle = "rgba(214,170,74,.05)"; ctx.strokeStyle = "rgba(214,170,74,.45)"; ctx.lineWidth = 1; ctx.setLineDash([6, 4]);
  ctx.fillRect(X(x0), Y(y1), (x1 - x0) * view.s, (y1 - y0) * view.s);
  ctx.strokeRect(X(x0) + .5, Y(y1) + .5, (x1 - x0) * view.s, (y1 - y0) * view.s);
  ctx.setLineDash([]);
  ctx.fillStyle = "rgba(214,170,74,.6)"; ctx.font = "11px JetBrains Mono, monospace";
  const lab = side ? `stock ${t > 0 ? +t.toFixed(2) + " thick" : ""}` : `stock ${+(+job.stock_w).toFixed(1)} × ${+(+job.stock_d).toFixed(1)}${t > 0 ? " × " + +t.toFixed(2) : ""}`;
  ctx.fillText(lab, X(x0) + 4, Y(y1) + (view.mode === "sim" && Y(y1) < 34 ? 14 : -5));   // clear of the simulation's own line
}

// ---- simulated cut: every feed stamped into a heightmap with its tool's shape ----
let sim = null;
function simulate() {
  if (sim && sim.result === result) return sim;
  const b = result.cut_bounds;
  if (!b) return null;
  let rmax = 0;
  for (const sg of result.segments) if (sg.k === "f" && sg.t) rmax = Math.max(rmax, sg.t[0] / 2);
  const x0 = b.min[0] - rmax - 2, y0 = b.min[1] - rmax - 2, x1 = b.max[0] + rmax + 2, y1 = b.max[1] + rmax + 2;
  const cell = Math.max(0.08, Math.max(x1 - x0, y1 - y0) / 700);
  const nx = Math.ceil((x1 - x0) / cell) + 1, ny = Math.ceil((y1 - y0) / cell) + 1, h = new Float32Array(nx * ny);
  const stamps = {}, gouges = new Map();
  const stamp = t => {   // cells under the tool and how far above its tip each one is
    const key = t.join("/");
    if (stamps[key]) return stamps[key];
    const R = t[0] / 2, n = Math.ceil(R / cell), out = [];
    for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
      const r = Math.hypot(i, j) * cell;
      if (r > R) continue;
      const dz = t[1] === "ball" ? R - Math.sqrt(R * R - r * r) : t[1] === "vbit" && t[2] > 0 ? r / Math.tan(t[2] * Math.PI / 360) : 0;
      out.push(i, j, dz);
    }
    return (stamps[key] = out);
  };
  for (const sg of result.segments) {
    const p = sg.p, feed = sg.k === "f", st = feed ? stamp(sg.t || [3.175, "flat", 0]) : null;
    for (let k = 3; k < p.length; k += 3) {
      const a = [p[k - 3], p[k - 2], p[k - 1]], c = [p[k], p[k + 1], p[k + 2]];
      if (a[0] !== a[0] || c[0] !== c[0]) continue;
      const n = Math.max(1, Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1]) / (cell * 0.8)));
      for (let s = feed ? 0 : 1; s <= n; s++) {
        const x = a[0] + (c[0] - a[0]) * s / n, y = a[1] + (c[1] - a[1]) * s / n, z = a[2] + (c[2] - a[2]) * s / n;
        const ci = Math.round((x - x0) / cell), cj = Math.round((y - y0) / cell);
        if (!feed) {   // a rapid below the surface left there = through wood
          if (z < 0 && ci >= 0 && cj >= 0 && ci < nx && cj < ny && z < h[cj * nx + ci] - 0.05) gouges.set(ci + "," + cj, [x, y]);
          continue;
        }
        if (z >= 0) continue;
        for (let q = 0; q < st.length; q += 3) {
          const i = ci + st[q], j = cj + st[q + 1];
          if (i < 0 || j < 0 || i >= nx || j >= ny) continue;
          const v = z + st[q + 2], idx = j * nx + i;
          if (v < h[idx]) h[idx] = v;
        }
      }
    }
  }
  let zmin = 0;
  for (let i = 0; i < h.length; i++) if (h[i] < zmin) zmin = h[i];
  const img = new ImageData(nx, ny), zr = Math.max(1e-6, -zmin);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const v = h[j * nx + i], d = -v / zr;
    const gx = (h[j * nx + Math.min(nx - 1, i + 1)] - h[j * nx + Math.max(0, i - 1)]) / (2 * cell);
    const gy = (h[Math.min(ny - 1, j + 1) * nx + i] - h[Math.max(0, j - 1) * nx + i]) / (2 * cell);
    const light = Math.max(0.35, Math.min(1.25, 0.9 - 0.45 * gx + 0.45 * gy));   // lit from the top left
    const k = (light * (1 - 0.55 * d));
    const o = ((ny - 1 - j) * nx + i) * 4;
    img.data[o] = 214 * k; img.data[o + 1] = 170 * k; img.data[o + 2] = 106 * k; img.data[o + 3] = 255;
  }
  const can = document.createElement("canvas");
  can.width = nx; can.height = ny; can.getContext("2d").putImageData(img, 0, 0);
  return (sim = { result, can, x0, y0, x1: x0 + (nx - 1) * cell, y1: y0 + (ny - 1) * cell, gouges: [...gouges.values()], zmin });
}
function drawSim(r) {
  const S = simulate();
  if (!S) return;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(S.can, X(S.x0), Y(S.y1), (S.x1 - S.x0) * view.s, (S.y1 - S.y0) * view.s);
  ctx.fillStyle = "#e5484d";
  S.gouges.forEach(([x, y]) => { ctx.beginPath(); ctx.arc(X(x), Y(y), 4, 0, 7); ctx.fill(); });
  ctx.fillStyle = "rgba(230,230,230,.85)"; ctx.font = "12px JetBrains Mono, monospace";
  ctx.fillText(`simulated cut · deepest ${(-S.zmin).toFixed(2)} ${scanOn ? "mm" : job.units}` + (S.gouges.length ? ` · ${S.gouges.length} rapid gouges (red)` : " · no rapid gouges"), 10, 18);
}

// pan / zoom: mouse wheel, drag, pinch
const ptrs = new Map(); let pinch0 = null;
cv.addEventListener("pointerdown", e => { cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.offsetX, e.offsetY]); if (ptrs.size === 2) pinch0 = null; });
cv.addEventListener("pointermove", e => {
  if (!ptrs.has(e.pointerId)) return;
  const prev = ptrs.get(e.pointerId); ptrs.set(e.pointerId, [e.offsetX, e.offsetY]);
  if (ptrs.size === 1) { view.ox += e.offsetX - prev[0]; view.oy += e.offsetY - prev[1]; }
  else if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (pinch0) zoomAt(c[0], c[1], d / pinch0);
    pinch0 = d;
  }
  view.userMoved = true; draw();
});
const up = e => { ptrs.delete(e.pointerId); pinch0 = null; };
cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
cv.addEventListener("wheel", e => { e.preventDefault(); zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * .0015)); view.userMoved = true; draw(); }, { passive: false });
cv.addEventListener("dblclick", () => { fit(); draw(); });
function zoomAt(x, y, k) { view.ox = x - (x - view.ox) * k; view.oy = y - (y - view.oy) * k; view.s *= k; }
$("#fit").addEventListener("click", () => { fit(); draw(); });
const zoomBtn = k => { const r = cv.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, k); view.userMoved = true; draw(); };
$("#zin").addEventListener("click", () => zoomBtn(1.4));
$("#zout").addEventListener("click", () => zoomBtn(1 / 1.4));
$("#viewmode").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  view.mode = b.dataset.v;
  $("#viewmode").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", x === b));
  fit(); draw();
});
new ResizeObserver(() => { if (!view.userMoved) fit(); draw(); }).observe($(".canvas-wrap"));

/* ---------- Tabs (narrow layouts) ---------- */
$(".nav").addEventListener("click", e => {
  const b = e.target.closest("button[data-tab]"); if (!b) return;
  document.querySelectorAll(".nav button").forEach(x => x.setAttribute("aria-selected", x === b));
  document.querySelectorAll(".pane").forEach(p => p.classList.toggle("active", p.dataset.tab === b.dataset.tab));
  if (b.dataset.tab === "view") requestAnimationFrame(() => { if (!view.userMoved) fit(); draw(); });
});

boot();
