"use strict";
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const uid = () => Math.random().toString(36).slice(2, 10);

// the job is kept in this browser (autosave) and comes back on the next visit; Export/Import
// moves it between browsers
const blankJob = (post = "grbl") => ({ name: "", units: "mm", post, direction: "climb", safe_z: 5, clearance: 1, rapid_rate: 3000, arc_fit: true,
  tools: { "1": { name: "1/4 flat end mill", diameter: 6.35, rpm: 18000, center_cut: true, type: "flat", angle: 0, feed: 1000, plunge: 300 } }, steps: [] });
const SAVE_KEY = "cheeseshop.job.v1";
let saveFailed = false;
function restoreJob() {
  try { const j = JSON.parse(localStorage.getItem(SAVE_KEY) || "null"); return j && Array.isArray(j.steps) && j.tools ? j : null; }
  catch (e) { return null; }
}

let api = null, OPS = [], OPMAP = {}, POSTS = [], result = null;
let job = normalize(restoreJob() || blankJob());
job.name = "";                                     // the job name is for this session only: blank on every launch
const open = new Set();

function normalize(j) { (j.steps || []).forEach(s => { s.id ||= uid(); s.params ||= {}; if (s.enabled === undefined) s.enabled = true; }); j.tools ||= {}; return j; }
function save() {
  try { localStorage.setItem(SCAN_KEY, JSON.stringify(Object.assign({}, scanOpts, { tools: {}, fs: {} }))); } catch (e) {}
  try { localStorage.setItem(SAVE_KEY, JSON.stringify({ ...job, name: "" })); saveFailed = false; }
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
    } else if (m.type === "split") {   // one file per bit
      let r;
      try { r = JSON.parse(api.split_job_json(m.job, m.post)); }
      catch (err) { r = { ok: false, error: String(err && err.message || err) }; }
      post({ type: "split", result: r });
    }
  };
}
const PYODIDE = "https://cdn.jsdelivr.net/npm/pyodide@0.29.5/pyodide.js";
let worker = null, runId = 0, busy = false, queued = false, alive = false;
const pyFiles = () => [...document.querySelectorAll('script[type="text/x-python"]')].map(b => [b.dataset.path, b.textContent.replace(/^\n/, "")]);
const engineCode = () => [...document.querySelectorAll("script[data-engine]")].map(b => b.textContent).join("\n;\n");
function bootFailed(msg) {
  setStatus("error", "Python failed to load");
  $("#pane-job").innerHTML = `<div class="empty" style="color:var(--stop)">${esc(msg)}</div>`;
}
function onHost(m) {
  if (m.type === "alive") { alive = true; return; }
  if (m.type === "split") return splitDone(m.result);
  if (m.type === "checked") { const f = checkWait[m.id]; if (f) { delete checkWait[m.id]; f(m.issues); } return; }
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
  if (!files.length) return bootFailed("No Python bundle found in this page.");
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
  s.onerror = () => bootFailed("Couldn't reach the Pyodide CDN. Connect to the internet once; your browser caches it afterwards.");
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
      $f("#fp-note").textContent = "Google Fonts families (OFL, Apache, UFL). A font's file is fetched the first time a job uses it, then kept in this browser.";
    } else if (tab === "single") {
      const lib = fontLib();
      list.innerHTML = lib.SINGLE.map(s => `<button type="button" class="fp-row${cur?.src === "single" && cur.id === s.id ? " cur" : ""}" data-fp="single" data-v="${s.id}"><span class="n">${esc(s.name)}</span><span class="m">${esc(s.kind)} · ${LIC[s.lic === "o" ? "o" : "h"]}${lib.isBuiltin(s.id) ? " · built in" : ""}</span><span class="pv" data-single="${s.id}"></span></button>`).join("");
      lib.SINGLE.forEach(s => singlePreview(s, text));
      $f("#fp-count").textContent = `${lib.SINGLE.length} fonts`;
      $f("#fp-note").textContent = "Strokes, not outlines: the bit follows each letter's line once. For engraving; they can't be cut out or inlaid.";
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
  jobFonts(job).catch(() => ({})).then(extra => worker.postMessage({ type: "run", id, job: text, post, ...extra }));
}

/* ---------- Job pane ---------- */
const UNIT = t => ({ mmv: "mm", mmf: "mm/min", length: job.units === "in" ? "in" : "mm", feed: job.units === "in" ? "in/min" : "mm/min", rpm: "rpm", percent: "%", angle: "°", time: "s" }[t] || "");

// An inch job shows and uses the ops' millimetre defaults and limits in inches (as the Python side does)
const IN = () => job.units === "in";
const SCALED_T = new Set(["length", "feed"]);
const toUnits = (spec, v) => IN() && SCALED_T.has(spec.type) && !spec.mm_only && typeof v === "number" ? +(v / 25.4).toFixed(4) : v;
const dflt = spec => toUnits(spec, spec.default);
const mmOf = v => IN() ? v * 25.4 : v;            // a job-unit length or feed in mm
const fromMm = (v, dp) => IN() ? +(v / 25.4).toFixed(dp ?? 4) : +(+v).toFixed(dp ?? 3);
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
function convertUnits(to) {
  const f = to === "in" ? 1 / 25.4 : 25.4, dp = to === "in" ? 4 : 3;
  const cv = v => v === "" || v == null || isNaN(+v) ? v : +(+v * f).toFixed(dp);
  for (const k of ["stock_w", "stock_d", "stock_t", "safe_z", "clearance", "rapid_rate", "max_feed", "plate_t", "plate_lip", "probe_feed", "tc_x", "tc_y"]) if (job[k] != null) job[k] = cv(job[k]);
  for (const t of Object.values(job.tools)) for (const k of ["diameter", "feed", "plunge"]) if (t[k] != null) t[k] = cv(t[k]);
  for (const st of job.steps) convertParams(OPMAP[st.op], st.params, f, dp);
  for (const [id, m] of Object.entries(opMem)) convertParams(OPMAP[id], m.params, f, dp);
  memSave();
  job.units = to;
}

function field(spec, key, value, path) {
  const val = value ?? dflt(spec) ?? "";
  const lab = `<span class="l">${esc(spec.label || key)}${UNIT(spec.type) ? ` <span class="u">${UNIT(spec.type)}</span>` : ""}</span>`;
  const tip = `title="${esc((spec.label || key) + (spec.help ? ": " + spec.help : ""))}"`;
  const fh = spec.help ? `<span class="fh">${esc(spec.help)}</span>` : "";
  const d = `data-path="${path}" data-type="${spec.type}"`;
  switch (spec.type) {
    case "bool": return `<div class="f wide" ${tip}>${lab}${seg(path, "bool", [[true, "On"], [false, "Off"]], !!val)}${fh}</div>`;
    case "choice":
      // a long list (phones, patterns) would be a wall of buttons: a drop-down instead
      if (spec.options.length > 8) return `<label class="f wide" ${tip}>${lab}<select ${d}>${spec.options.map(o => `<option${String(o) === String(val) ? " selected" : ""}>${esc(o)}</option>`).join("")}</select>${fh}</label>`;
      return `<div class="f wide" ${tip}>${lab}${seg(path, "choice", spec.options.map(o => [o, o]), val)}${fh}</div>`;
    case "longtext": return `<label class="f wide" ${tip}>${lab}<textarea ${d} rows="5" spellcheck="false">${esc(val)}</textarea>${fh}</label>`;
    case "file": case "image": {
      const has = val && typeof val === "object" && (val.text || val.data);
      const info = !has ? "none loaded" : spec.type === "image" ? `${esc(val.name || "picture")} · ${val.w} × ${val.h} px` : `${esc(val.name || "file")} · ${(val.text.length / 1024).toFixed(1)} KB`;
      return `<div class="f wide" ${tip}>${lab}<span class="filebox"><button type="button" class="ib" data-act="loadfile" data-path="${path}" data-type="${spec.type}" data-accept="${esc(spec.accept || (spec.type === "image" ? "image/*" : ""))}">${SVG('<path d="M4 15v5h16v-5M12 4v11M7 9l5-5 5 5"/>')}Load</button><span class="fname">${info}</span>${has ? `<button type="button" class="ib del" data-act="clearfile" data-path="${path}" title="Remove" aria-label="Remove">${SVG(IC.del)}</button>` : ""}</span></div>`;
    }
    case "font": {
      const f = fontValue(val);
      return `<div class="f wide" ${tip}>${lab}<span class="filebox"><button type="button" class="ib" data-act="pickfont" data-path="${path}">${SVG('<path d="M3 19L8.5 5h1L15 19M5.2 14h7.6"/><path d="M15.5 12.5c1-1.4 2.4-2 3.7-1.6 1.2.4 1.5 1.6 1.3 3.1L20 19M20.4 15.2c-2.4-.4-4.6.2-4.7 2-.1 1.4 1.4 2.1 2.8 1.6 1.2-.4 1.8-1.4 1.9-2.7"/>')}Choose</button><span class="fname fontname" style="${fontCss(f, fontLabel(f))}">${esc(fontLabel(f))}</span></span></div>`;
    }
    case "points": return `<label class="f wide" ${tip}>${lab}<textarea ${d} rows="2" placeholder="x,y; x,y">${esc(Array.isArray(val) ? val.map(p => p.join(",")).join("; ") : val)}</textarea>${fh}</label>`;
    case "text": return `<label class="f wide" ${tip}>${lab}<input ${d} value="${esc(val)}">${fh}</label>`;
    default: {
      const step = spec.type === "int" ? 1 : "any";
      const mm = `${spec.min != null ? `min="${toUnits(spec, spec.min)}"` : ""} ${spec.max != null ? `max="${toUnits(spec, spec.max)}"` : ""}`;
      const u = UNIT(spec.type);
      return `<label class="f" ${tip}><span class="l">${esc(spec.label || key)}</span><span class="in"><input type="number" inputmode="decimal" step="${step}" ${mm} ${d} value="${esc(val)}">${u ? `<i class="u">${u}</i>` : ""}</span>${fh}</label>`;
    }
  }
}

// a field with "when": {other: [values]} only shows while each other field has one of those values
function shown(spec, vals, all) {
  return !spec.when || Object.entries(spec.when).every(([k, ok]) => {
    const v = vals[k] ?? all[k]?.default;
    return ok.some(o => String(o) === String(v));
  });
}

// a row of buttons that sets job[path]; replaces every <select>
function seg(path, type, opts, cur) {
  return `<span class="seg pick">${opts.map(([v, lab]) => `<button type="button" data-act="pick" data-path="${path}" data-type="${type}" data-v="${esc(v)}" aria-pressed="${String(v) === String(cur)}">${esc(lab)}</button>`).join("")}</span>`;
}
const toolSeg = (i, sel) => seg(`steps.${i}.tool`, "int", Object.keys(job.tools).sort((a, b) => a - b).map(n => [n, "T" + n]), sel);
// Bits: swap the bit of a tool, or of one step, on the fly. Feeds and rpm stay as they were.
const BITS = [   // key, name, diameter mm, type, V angle, can plunge
  ["flat-1/8", "1/8 in flat end mill", 3.175, "flat"], ["flat-1/4", "1/4 in flat end mill", 6.35, "flat"],
  ["flat-1/16", "1/16 in flat end mill", 1.5875, "flat"], ["flat-3", "3 mm flat end mill", 3, "flat"],
  ["flat-6", "6 mm flat end mill", 6, "flat"], ["ball-1/8", "1/8 in ball nose", 3.175, "ball"],
  ["ball-1/4", "1/4 in ball nose", 6.35, "ball"], ["v30", "30° engraving V-bit, 1/8 in", 3.175, "vbit", 30],
  ["v60", "60° V-bit, 1/2 in", 12.7, "vbit", 60], ["v90", "90° V-bit, 1/2 in", 12.7, "vbit", 90],
  ["surf-1", "1 in surfacing bit", 25.4, "flat", 0, false], ["drill-1/8", "1/8 in drill", 3.175, "drill"],
  ["drill-1/4", "1/4 in drill", 6.35, "drill"]];
const bitPick = attrs => `<select class="bitpick" ${attrs} aria-label="Change bit" title="Pick a bit: sets the name, size, type, and feeds and rpm for the Stock step's material">
  <option value="">Change bit…</option>${BITS.map(b => `<option value="${b[0]}">${esc(b[1])}</option>`).join("")}</select>`;
const toolNums = () => Object.keys(job.tools).map(Number).sort((a, b) => a - b);
const stepsUsing = n => job.steps.map((s, i) => +s.tool === +n ? i + 1 : 0).filter(Boolean);
const nextTool = () => Math.max(0, ...toolNums()) + 1;
const newTool = n => suggestFeeds({ name: `Tool ${n}`, diameter: fromMm(3.175), rpm: 18000, center_cut: true, type: "flat", angle: 0, feed: fromMm(1000, 1), plunge: fromMm(300, 1) });
const stepList = a => (a.length > 1 ? "steps " : "step ") + a.join(", ");
function toolText(n) {
  const t = job.tools[n];
  if (!t) return `T${n} (missing)`;
  return `T${n} · ${t.name || "bit"} · Ø${+(+t.diameter).toFixed(3)} ${UNIT("length")}${t.type === "vbit" && t.angle ? " " + t.angle + "°" : ""}`;
}
function setBit(t, key) {   // the bit's name, size and type, and feeds for it
  const b = BITS.find(x => x[0] === key), k = job.units === "in" ? 1 / 25.4 : 1;
  return suggestFeeds(Object.assign(t, { name: b[1], diameter: +(b[2] * k).toFixed(4), type: b[3], angle: b[4] || 0, center_cut: b[5] !== false }));
}
// a bit picked in a step: change that step's tool if no other step uses it, else give the step its own
function applyBit(key, toolN, stepI) {
  if (!BITS.some(b => b[0] === key)) return;
  const before = snap();
  let msg;
  if (stepI === undefined) {
    setBit(job.tools[toolN], key);
    const used = stepsUsing(toolN);
    msg = `T${toolN} is now a ${job.tools[toolN].name}` + (used.length ? ` (${stepList(used)})` : "");
  } else {
    const s = job.steps[stepI], cur = +s.tool, others = stepsUsing(cur).filter(x => x !== stepI + 1);
    if (job.tools[cur] && !others.length) { setBit(job.tools[cur], key); msg = `Step ${stepI + 1}: T${cur} is now a ${job.tools[cur].name}`; }
    else {
      const nn = nextTool();
      job.tools[nn] = setBit({ ...(job.tools[cur] || newTool(nn)) }, key); s.tool = nn; remember(s);
      msg = `Step ${stepI + 1} now uses T${nn}, a ${job.tools[nn].name}` + (job.tools[cur] ? ` (T${cur} stays for ${stepList(others)})` : "");
    }
  }
  renderJob(); schedule(); undoBar(msg, before);
}

// A new step gets a bit that suits it: a tool already in the job when one fits, else a common bit is
// added (lettering and V-carve get a 60° V-bit, a dome a ball nose, a pocket a flat end mill).
// Per op: the bit types it takes (best first), and the bit to add when no tool is of the best type
// (null: any type it takes will do). Mirrors BITS in core/job.py.
const ALLB = ["flat", "ball", "vbit", "drill"];
const BIT_FOR = {
  "text.lettering": [["vbit", "ball", "flat"], "v60"], "vcarve.design": [["vbit"], "v60"], "frame.scroll": [["vbit"], "v60"],
  "vcarve.inlay": [["vbit", "flat"], "v60"], "box.vmitre": [["vbit"], "v90"],
  "engrave.ruler": [["vbit", ...ALLB], "v60"], "engrave.bezel": [["vbit", ...ALLB], "v60"],
  "surface.dome": [["ball", "flat"], "ball-1/4"], "relief.image": [["ball", "flat", "vbit"], "ball-1/8"],
  "relief.lastsupper": [["ball", "flat", "vbit"], "ball-1/8"],
  "drill.points": [["drill", "flat"], null], "drill.grid": [["drill", "flat"], null], "drill.boltcircle": [["drill", "flat"], null],
  "drill.grill": [["drill", "flat"], null], "path.arc": [["flat", "ball", "vbit"], null], "slot.line": [["flat", "ball", "vbit"], null],
  "test.grid": [ALLB, null], "stand.landscape": [["flat", "ball"], null], "guitar.electric": [["flat", "ball"], null],
  "edge.profile": [["vbit", "ball", "flat"], "v90"], "thread.mill": [["flat", "ball"], null]};
const FALLBACK_BIT = { flat: "flat-1/4", ball: "ball-1/4", vbit: "v60", drill: "drill-1/8" };
// A new step is placed on the middle of the stock (when its size is set). Projects lay out their own sheet.
function centreOnStock(opId, p) {
  const W = +job.stock_w, D = +job.stock_d, op = OPMAP[opId];
  if (!(W > 0 && D > 0) || !op || /^(guitar|box|stand|marine)\./.test(opId)) return p;
  const P = op.params, g = k => +(p[k] ?? dflt(P[k])), r = v => +(+v).toFixed(IN() ? 4 : 2), out = { ...p };
  if (opId === "facing.zigzag" || opId === "drill.grid") return Object.assign(out, { x: 0, y: 0, width: r(W), length: r(D) });
  if (P.cx && P.cy) return Object.assign(out, { cx: r(W / 2), cy: r(D / 2) });
  if (P.origin && P.origin.options?.includes("centre") && P.x && P.y) return Object.assign(out, { origin: "centre", x: r(W / 2), y: r(D / 2) });
  if (P.x && P.y && P.width && (P.length || P.height)) {
    const lk = P.length ? "length" : "height";
    return Object.assign(out, { x: r(Math.max(0, (W - g("width")) / 2)), y: r(Math.max(0, (D - g(lk)) / 2)) });
  }
  if (opId === "slot.line") {
    const dx = g("x1") - g("x0"), dy = g("y1") - g("y0");
    return Object.assign(out, { x0: r(W / 2 - dx / 2), y0: r(D / 2 - dy / 2), x1: r(W / 2 + dx / 2), y1: r(D / 2 + dy / 2) });
  }
  if (opId === "engrave.ruler") {
    const L = g("length");
    return (p.axis ?? P.axis?.default) === "Y" ? Object.assign(out, { x: r(W / 2), y: r(Math.max(0, (D - L) / 2)) })
      : Object.assign(out, { x: r(Math.max(0, (W - L) / 2)), y: r(D / 2) });
  }
  if (P.points?.type === "points") {   // a list of holes: move its middle to the stock's
    const raw = p.points ?? dflt(P.points);
    const pts = String(raw).split(/[;\n]/).map(c => c.trim()).filter(Boolean).map(c => c.split(/[\s,]+/).filter(Boolean).map(Number));
    if (pts.length && pts.every(q => q.length === 2 && q.every(Number.isFinite))) {
      const xs = pts.map(q => q[0]), ys = pts.map(q => q[1]);
      const mx = (Math.min(...xs) + Math.max(...xs)) / 2, my = (Math.min(...ys) + Math.max(...ys)) / 2;
      out.points = pts.map(([x, y]) => `${r(x - mx + W / 2)},${r(y - my + D / 2)}`).join("; ");
    }
  }
  return out;
}

function autoTool(opId, remembered) {
  const [types, preset] = BIT_FOR[opId] || [["flat"], "flat-1/4"];
  const pb = preset && BITS.find(b => b[0] === preset);
  const fits = (n, ty) => job.tools[n] && (job.tools[n].type || "flat") === ty
    && (opId !== "box.vmitre" || +job.tools[n].angle === pb[4]);   // the mitre needs its 90° V-bit
  const pick = ty => {
    if (remembered && fits(remembered, ty)) return remembered;
    const c = toolNums().filter(n => fits(n, ty));
    if (opId === "facing.zigzag") c.sort((a, b) => job.tools[b].diameter - job.tools[a].diameter);   // the widest flat
    return c[0];
  };
  const best = pick(types[0]);
  if (best) return { tool: best };
  if (!preset) for (const ty of types.slice(1)) { const n = pick(ty); if (n) return { tool: n }; }
  const key = preset || FALLBACK_BIT[types[0]], n = nextTool();
  job.tools[n] = setBit(newTool(n), key);
  return { tool: n, added: `T${n}, a ${job.tools[n].name}` };
}

// Feeds and speeds: the scanner's chip-load figures (inch per tooth at 1/8, 1/4, 3/8, 1/2 in) for the
// Stock step's material, aimed at the low end and kept under the machine's fastest feed.
const MATERIALS = {   // id: [label, chip ranges, plunge share of the feed]
  softwood: ["Softwood", [[.003, .005], [.009, .011], [.015, .018], [.019, .021]], .33],
  hardwood: ["Hardwood", [[.002, .004], [.008, .010], [.013, .015], [.016, .018]], .25],
  plywood: ["Plywood", [[.003, .006], [.010, .012], [.015, .017], [.019, .021]], .33],
  mdf: ["MDF", [[.004, .007], [.013, .016], [.020, .023], [.024, .027]], .33],
  acrylic: ["Acrylic", [[.002, .004], [.006, .008], [.008, .010], [.010, .012]], .25],
  hdpe: ["HDPE", [[.003, .006], [.007, .010], [.010, .012], [.012, .016]], .33],
  aluminium: ["Aluminium", [[.0005, .001], [.001, .002], [.002, .003], [.003, .004]], .2]};
function chipLo(mat, d) {   // the low end of the chip load, mm per tooth, for a cutting diameter d mm
  const A = [3.175, 6.35, 9.525, 12.7], t = (MATERIALS[mat] || MATERIALS.softwood)[1];
  d = Math.max(0.2, d);
  if (d <= A[0]) return t[0][0] * d / A[0] * 25.4;
  if (d >= A[3]) return t[3][0] * 25.4;
  for (let a = 0; a < 3; a++) if (d <= A[a + 1]) return (t[a][0] + (t[a + 1][0] - t[a][0]) * (d - A[a]) / (A[a + 1] - A[a])) * 25.4;
}
function suggestFeeds(t) {   // sets t.rpm, t.feed, t.plunge for the job's material and machine; returns t
  const mat = job.material || "softwood", d = mmOf(+t.diameter || 3.175);
  // V-bits and ball noses cut with less than their diameter at a usual depth
  const deff = t.type === "vbit" && t.angle > 0 ? Math.max(0.3, Math.min(d, 2 * 1.5 * Math.tan(t.angle * Math.PI / 360)))
    : t.type === "ball" ? d * 0.87 : d;
  const z = d < 1.6 ? 1 : 2, chip = chipLo(mat, deff) * (t.type === "drill" ? 0.5 : 1);
  const top = mmOf(+job.max_feed || fromMm(3000, 1)), rlo = +job.rpm_min || 8000, rhi = +job.rpm_max || 24000;
  let r = Math.min(Math.max(+t.rpm || 18000, rlo), rhi), f = r * z * chip;
  if (f > top) { r = Math.min(Math.max(top / (z * chip), rlo), rhi); f = Math.min(top, r * z * chip); }
  const share = t.type === "drill" ? 1 : (MATERIALS[mat] || MATERIALS.softwood)[2];
  t.rpm = Math.round(r / 100) * 100;
  t.feed = fromMm(Math.round(f), 1);
  t.plunge = fromMm(Math.max(20, Math.round(Math.min(f * share, top / 3))), 1);
  return t;
}

// Nothing is refused and nothing asks "are you sure": a change that removes something says what it
// did, with Undo for 10 s.
const snap = () => ({ job: structuredClone(job), section });
let undoTimer = 0;
function undoBar(msg, before) {
  let bar = $("#undo");
  if (!bar) { bar = document.createElement("div"); bar.id = "undo"; bar.setAttribute("role", "status"); document.body.appendChild(bar); }
  bar.innerHTML = `<span>${esc(msg)}</span>${before ? '<button type="button">Undo</button>' : ""}`;
  bar.hidden = false;
  if (before) bar.querySelector("button").onclick = () => {
    job = normalize(before.job); section = before.section; bar.hidden = true; clearTimeout(undoTimer);
    renderJob(); schedule();
  };
  clearTimeout(undoTimer); undoTimer = setTimeout(() => { bar.hidden = true; }, 10000);
}

const POSTSHORT = { grbl: "GRBL", fluidnc: "FluidNC", fluidnc_m6: "FluidNC M6", linuxcnc: "LinuxCNC" };

const SVG = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const OPICON = {
  "facing.zigzag": '<path d="M3 5h18v4.5H3V14h18v4.5H3"/>',
  "pocket.rect": '<rect x="3" y="5" width="18" height="14" rx="1.5"/><rect x="8" y="9.5" width="8" height="5" rx="1"/>',
  "pocket.circle": '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4"/>',
  "drill.points": '<circle cx="5.5" cy="12" r="2.2"/><circle cx="12" cy="12" r="2.2"/><circle cx="18.5" cy="12" r="2.2"/>',
  "profile.cut": '<circle cx="12" cy="12" r="9.5" stroke-dasharray="3.2 2.2"/><path d="M12 6.5l1.7 3.5 3.8.5-2.8 2.6.7 3.8L12 15l-3.4 1.9.7-3.8-2.8-2.6 3.8-.5z"/>',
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
  "relief.lastsupper": '<path d="M2 13h20v3H2zM5 16v4M19 16v4"/><circle cx="6" cy="9.5" r="1.6"/><circle cx="12" cy="8.3" r="1.9"/><circle cx="18" cy="9.5" r="1.6"/><path d="M9 11.5h0M15 11.5h0"/>',
  "vcarve.design": '<path d="M4 5l8 14 8-14"/><path d="M8.5 5L12 11.5 15.5 5" opacity=".5"/>',
  "text.lettering": '<path d="M3 17c2.5 0 3.5-3 4.5-6.5S9.8 4 11.5 4c1.4 0 1.9 1.4 1.2 3.2C11.8 9.6 9 11.3 6.2 11.6"/><path d="M12 17c1.2-2.6 2.6-4.7 4-4.7 1 0 1.2 1 .7 2.3-.5 1.4-.3 2.4.9 2.4 1.4 0 2.6-1.3 3.4-2.7"/><path d="M3 20.5h18" opacity=".5"/>',
  "vcarve.inlay": '<path d="M2 14h5l2.5 5h5L17 14h5"/><path d="M9.5 10L7 5h10l-2.5 5z"/><path d="M12 10v2" opacity=".5"/>',
  "box.speaker": '<rect x="5" y="2.5" width="14" height="19" rx="1.5"/><circle cx="12" cy="9" r="3.5"/><circle cx="12" cy="9" r="1"/><circle cx="12" cy="17" r="1.8"/>',
  "pocket.shape": '<path d="M12 2.5l2.8 5.8 6.3.8-4.6 4.4 1.2 6.3L12 16.7l-5.7 3.1 1.2-6.3-4.6-4.4 6.3-.8z"/><path d="M12 8l1.2 2.5 2.7.4-2 1.9.5 2.7L12 14.2l-2.4 1.3.5-2.7-2-1.9 2.7-.4z" opacity=".55"/>',
  "edge.profile": '<path d="M3 20V9a6 6 0 0 1 6-6h12"/><path d="M7 20v-9a4 4 0 0 1 4-4h10" opacity=".5"/>',
  "joint.cut": '<path d="M2 4h6v4h4V4h4v4h4v12H2z"/><path d="M2 14h20" opacity=".5"/>',
  "hang.keyhole": '<circle cx="12" cy="16" r="3.5"/><path d="M10.4 13V6a1.6 1.6 0 0 1 3.2 0v7"/>',
  "thread.mill": '<circle cx="12" cy="12" r="8.5"/><path d="M5 9l14-3M5 13l14-3M5 17l14-3" opacity=".6"/>',
  "project.tray": '<rect x="2.5" y="4.5" width="19" height="15" rx="2.5"/><rect x="5.5" y="7.5" width="5.5" height="4" rx="1"/><rect x="13" y="7.5" width="5.5" height="4" rx="1"/><rect x="5.5" y="13" width="13" height="3.5" rx="1"/>',
  "frame.scroll": '<rect x="2.5" y="4.5" width="19" height="15" rx="1"/><rect x="6.5" y="8.5" width="11" height="7"/><circle cx="4.5" cy="6.5" r="1"/><circle cx="19.5" cy="6.5" r="1"/><circle cx="4.5" cy="17.5" r="1"/><circle cx="19.5" cy="17.5" r="1"/>',
};
const opIcon = id => SVG(OPICON[id] || '<path d="M12 5v14M5 12h14"/>');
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

/* ---------- G-code scanner ---------- */
const SCAN_ONLY = false;   // the scanner-only page (tools/mk_scanner.py) sets this
const SCAN_KEY = "cheeseshop.scan.v1";
const SCAN_POSTS = [["grbl", "GRBL"], ["fluidnc", "FluidNC"], ["fluidnc_m6", "FluidNC M6"], ["linuxcnc", "LinuxCNC"]];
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
const scanPayload = () => JSON.stringify(Object.assign({}, scanOpts, { job_tools: SCAN_ONLY ? {} : job.tools }));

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
  renderJob(); renderOutput(); run();
}
function loadScan(name, text) {
  scanFile = { name, text, lines: text.split("\n").length };
  scanOpts.tools = {}; scanOpts.fs = {}; codeStart = 0; sim = null; view.userMoved = false;
  if (!scanOn) return setScan(true);
  renderJob(); run();
}
const scanName = () => { const n = scanFile?.name || "file.nc", m = n.match(/^(.*?)(\.[^.]+)?$/); return `${slugify(m[1])}-fix_${stamp()}${m[2] || ".nc"}`; };
function scanSave() { if (result?.ok && result.scan) download(scanName(), result.gcode, "text/plain"); }

function renderScan() {
  const o = scanOpts, num = (label, key, type, help, step) => field({ type, label, help, step }, "", o[key], "scan." + key);
  $("#pane-job").innerHTML = `
    <div class="scanhead">${SCAN_ONLY ? "" : `<button class="ib" data-act="scanback" title="Back to the job">${SVG('<path d="M15 6l-6 6 6 6"/>')}Job</button>`}
      <span class="h" style="margin:0">Scan G-code</span></div>
    <div class="desc help scanintro">Load a G-code file from any CAM program. The scanner finds what breaks bits or stops the
      controller: rapids through the stock, missing Z lifts, the spindle off, codes GRBL or FluidNC reject, arcs they refuse,
      bad feeds. It fixes what it can in a copy and checks each bit's feeds and speeds. Your file isn't changed.</div>
    <div class="filebox scanfile"><button class="ib solid" data-act="scanload">${SVG('<path d="M4 15v5h16v-5M12 4v11M7 9l5-5 5 5"/>')}Load G-code</button>
      <span class="fname">${scanFile ? `${esc(scanFile.name)} · ${scanFile.lines.toLocaleString()} lines` : "no file loaded"}</span>
      ${scanFile ? `<button class="ib del" data-act="scanclear" title="Clear: unload this file" aria-label="Clear the file">${SVG(IC.del)}</button>`
        : `<button class="ib" data-act="scansample" title="Load an example file with the usual mistakes, to see what the scanner does">Example</button>`}</div>
    <div id="scanres"></div>
    <details class="scanset" ${scanSetOpen ? "open" : ""}><summary>Machine and stock</summary>
      <div class="f wide" title="The controller that will run the file: what it accepts decides what is an error"><span class="l">Controller</span>${seg("scan.post", "text", SCAN_POSTS, o.post)}</div>
      <div class="f wide" title="Where Z0 was set: the checks measure everything from the stock top"><span class="l">Z0 is on the</span>${seg("scan.z0", "text", [["top", "Stock top"], ["bottom", "Spoilboard"]], o.z0)}</div>
      <div class="f wide" title="By hand: a router switched on by hand (no spindle checks)"><span class="l">Spindle</span>${seg("scan.spindle", "text", [["gcode", "Run by the G-code (M3/S)"], ["manual", "Switched by hand"]], o.spindle)}</div>
      <div class="grid">
        ${num("Stock thickness", "stock_t", "mmv", "for the spoilboard check, and needed when Z0 is on the spoilboard; 0 = not set")}
        ${num("Safe Z", "safe_z", "mmv", "the height the fixes lift to")}
        ${num("Clearance", "clear", "mmv", "above the stock top, where fixes start a plunge")}
        ${num("Top feed", "max_feed", "mmf", "the fastest your machine moves; caps the suggested feeds")}
        ${num("Spindle min", "rpm_min", "rpm", "lowest rpm the spindle runs")}
        ${num("Spindle max", "rpm_max", "rpm", "highest rpm the spindle runs")}
        ${num("Spin-up", "dwell", "time", "pause after M3 before cutting")}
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
        <label title="Flutes (cutting edges)">fl<input type="number" step="1" min="1" max="8" inputmode="numeric" data-path="${p}.flutes" data-type="int" value="${t.flutes}" aria-label="flutes"></label>
        ${seg(`${p}.type`, "text", [["flat", "Flat"], ["ball", "Ball"], ["vbit", "V"], ["drill", "Drill"]], t.type)}
        ${t.type === "vbit" ? `<label title="Included angle">∠<input type="number" step="any" min="1" max="179" data-path="${p}.angle" data-type="number" value="${t.angle}" aria-label="V angle"></label>` : ""}</div>
      <div class="fs-src">Size ${src}${t.label ? `: <span title="${esc(t.label)}">${esc(t.label.slice(0, 60))}</span>` : ""}</div>
      <div class="fstw"><table class="fst"><tr><th></th><th>rpm</th><th>feed</th><th>plunge</th><th>chip mm/tooth</th></tr>
        <tr><td>File</td><td>${Math.round(t.rpm)}${t.rpmSrc === "file" ? "" : "*"}</td><td>${t.cut ? Math.round(t.cut) : "–"}${t.cutMax > t.cut * 1.05 ? `<small> to ${Math.round(t.cutMax)}</small>` : ""}</td><td>${t.plunge ? Math.round(t.plunge) : "–"}</td><td class="${t.verdict[0]}">${t.chip ? t.chip.toFixed(3) : "–"}</td></tr>
        <tr><td>Suggested</td><td>${r.rpm}</td><td>${r.feed}</td><td>${r.plunge}</td><td>${r.chip[0].toFixed(3)} to ${r.chip[1].toFixed(3)}</td></tr></table></div>
      <div class="verdict ${t.verdict[0]}">Chip load ${esc(t.verdict[1])}.</div>
      ${t.rpmSrc !== "file" ? `<div class="help">* no S in the file: ${t.rpmSrc === "dial" ? "the router's dial setting" : "the rpm below"} is assumed. ${SCAN_ONLY ? "" : ""}</div>` : ""}
      ${r.doc ? `<div class="help">Depth per pass: ${t.docMax ? `up to ${t.docMax.toFixed(1)} mm in the file` : "no side cuts measured"}; about ${r.doc.toFixed(1)} mm for a full-width pass in ${esc(SCAN_MATERIALS.find(m => m[0] === scanOpts.material)?.[1].toLowerCase() || "")}.</div>` : ""}
      ${t.notes.map(n => `<div class="help">${esc(n)}</div>`).join("")}
      ${t.cut > 0 ? `<button class="ib wide-btn ${t.apply ? "on" : ""}" data-act="scanfs" data-k="${esc(t.key)}" aria-pressed="${t.apply}">${t.apply ? "Applied to the fixed file (click to undo)" : `Apply ${scanOpts.spindle === "gcode" ? r.rpm + " rpm and " : ""}these feeds to the fixed file`}</button>` : ""}
    </div>`;
  }).join("");
  el.innerHTML = sum + `<div class="h">Problems</div>` + (iss || `<div class="help">None found.</div>`) +
    `<div class="h">Feeds and speeds</div>
     <div class="f wide" title="The material the file cuts: sets the chip load and depth advice"><span class="l">Material</span>${seg("scan.material", "text", SCAN_MATERIALS, scanOpts.material)}</div>
     ${tools || `<div class="help">No cutting moves found.</div>`}
     <div class="help">Chip loads are the usual router figures for a rigid machine; the advice aims at the low end and stays under your top feed. Air-cut a new file first.</div>`;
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
    if (!op) return `<div class="step"><div class="step-h"><span class="n">${i + 1}</span><span class="name" style="color:var(--stop)">Unknown ${esc(s.op)}</span>${ib("del", i, "del", "Delete step", "del")}</div></div>`;
    const one = ([k, spec]) => spec.stock && +job.stock_t > 0
        ? field(Object.assign({}, spec, { label: spec.label + " (Stock)", help: "the job's stock thickness, shared with the Stock step and every operation that uses one" }), k, job.stock_t, "stock_t")
        : field(spec, k, s.params[k], `steps.${i}.params.${k}`);
    // the fields that shape the cut first; machining details and the Origin move under More settings
    const vis = Object.entries(op.params).filter(([, spec]) => shown(spec, s.params, op.params));
    const POS = new Set(["place", "place_x", "place_y"]), COPY = new Set(["copies_x", "copies_y", "copy_gap", "fill", "fill_mode"]);
    const basic = vis.filter(([k, sp]) => !sp.adv && !POS.has(k) && !COPY.has(k)), adv = vis.filter(([k, sp]) => sp.adv && !POS.has(k) && !COPY.has(k));
    const pos = vis.filter(([k]) => POS.has(k)), cps = vis.filter(([k]) => COPY.has(k));
    const changed = [...adv, ...pos, ...cps].filter(([k, sp]) => s.params[k] !== undefined && s.params[k] !== "" && String(s.params[k]) !== String(dflt(sp))).length;
    const fields = basic.map(one).join("") + `</div><details class="more" data-id="${s.id}"${moreOpen.has(s.id) ? " open" : ""}>
      <summary>More settings <span class="cnt">${adv.length + pos.length + cps.length} · ${changed ? changed + " changed" : "defaults"}</span></summary>
      <div class="grid">${adv.map(one).join("")}</div>
      ${pos.length ? `<div class="subh">Place by a point of the cut</div><div class="grid">${pos.map(one).join("")}</div>` : ""}
      ${cps.length ? `<div class="subh">Copies</div><div class="grid">${cps.map(one).join("")}</div>` : ""}</details><div>`;
    const fl = stepFlag(i);
    return `<div class="step ${isOpen ? "open" : ""} ${s.enabled ? "" : "off"}" data-id="${s.id}">
      <div class="step-h" data-act="toggle" data-i="${i}" title="${esc(op.name)}${op.blurb ? ": " + esc(op.blurb) : ""}${fl.tip ? " | " + esc(fl.tip) : ""}">
        <span class="n">${i + 1}</span><span class="si">${opIcon(s.op)}</span><span class="name">${esc(op.name)}</span>
        <span class="sum">${esc(stepSummary(s, op))}</span><span class="flag ${fl.cls}">${fl.mark}</span>
        ${toolSeg(i, s.tool)}
        <span class="acts">
          ${ib("en", i, s.enabled ? "eye" : "eyeoff", s.enabled ? "Skip this step" : "Include this step", s.enabled ? "" : "on")}
          ${ib("up", i, "up", "Move up")}${ib("down", i, "down", "Move down")}
          ${ib("dup", i, "dup", "Duplicate")}${ib("reset", i, "reset", "Reset to defaults")}
          ${ib("del", i, "del", "Delete", "del")}
        </span>
      </div>
      <div class="step-b">${s.fromMem ? `<div class="memnote">Using your last ${esc(op.name)} settings<button class="ib" data-act="reset" data-i="${i}">Defaults</button><button class="ib" data-act="memok" data-i="${i}">Keep</button></div>` : ""}<div class="bitline"><span class="l">Bit</span><span class="bitnow">${esc(toolText(s.tool))}</span>${bitPick(`data-step="${i}"`)}</div>${op.description ? `<details class="about"><summary>About this operation</summary><p>${esc(op.description)}</p></details>` : ""}<div class="grid">${fields}</div></div></div>`;
  }).join("").replace(/data-act="up" data-i="0"/, '$& disabled').replace(new RegExp(`data-act="down" data-i="${last}"`), '$& disabled');

  const tools = Object.keys(job.tools).sort((a, b) => a - b).map(n => {
    const t = job.tools[n];
    return `<div class="tool"><span class="tn">T${n}</span>
      <input data-path="tools.${n}.name" data-type="text" value="${esc(t.name)}" aria-label="T${n} name">
      <input type="number" step="any" min="0.01" inputmode="decimal" data-path="tools.${n}.diameter" data-type="number" value="${t.diameter}" aria-label="T${n} diameter" title="Diameter">
      <input type="number" step="100" min="0" inputmode="numeric" data-path="tools.${n}.rpm" data-type="number" value="${t.rpm}" aria-label="T${n} rpm" title="Spindle rpm">
      <button class="ib ${t.center_cut !== false ? "on" : ""}" data-act="pick" data-path="tools.${n}.center_cut" data-type="bool" data-v="${t.center_cut === false}" title="${t.center_cut !== false ? "Center-cutting: can plunge straight down. Click if it can't." : "Not center-cutting: operations on auto will ramp or helix in. Click if it can plunge."}" aria-label="T${n} can plunge">${SVG('<path d="M12 3v14M7 12l5 5 5-5M5 21h14"/>')}</button>
      <button class="ib del" data-act="deltool" data-n="${n}" title="Delete T${n}${stepsUsing(n).length ? ` (${stepList(stepsUsing(n))} move to another tool)` : ""}" aria-label="Delete T${n}">${SVG(IC.del)}</button></div>
      <div class="tool2"><span></span>${seg(`tools.${n}.type`, "text", [["flat", "Flat"], ["ball", "Ball"], ["vbit", "V-bit"], ["drill", "Drill"]], t.type || "flat")}
      ${(t.type || "flat") === "vbit" ? `<label title="Included angle">∠<input type="number" step="any" min="1" max="179" data-path="tools.${n}.angle" data-type="number" value="${t.angle || ""}" placeholder="60" aria-label="T${n} angle"></label>` : "<span></span>"}
      <span class="used">${stepsUsing(n).length ? "used by " + stepList(stepsUsing(n)) : "not used yet"}</span></div>
      <div class="tool3"><span></span>${bitPick(`data-tool="${n}"`)}
      <label title="Feed, used by operations whose feed is 0">F<input type="number" step="any" min="1" data-path="tools.${n}.feed" data-type="number" value="${t.feed ?? 1000}" aria-label="T${n} feed"></label>
      <label title="Plunge feed, used by operations whose plunge is 0">Fz<input type="number" step="any" min="1" data-path="tools.${n}.plunge" data-type="number" value="${t.plunge ?? 300}" aria-label="T${n} plunge"></label></div>`;
  }).join("");

  const stockSet = +job.stock_w > 0 && +job.stock_d > 0;
  const tabs = [["stock", "1 Stock", '<path d="M3 8l9-4 9 4-9 4zM3 8v8l9 4 9-4V8M12 12v8"/>'],
                ["tools", `2 Tools ${Object.keys(job.tools).length}`, '<path d="M9 3h6v4l-1 1v9l-2 4-2-4V8L9 7z"/>'],
                ["ops", `3 Operations ${job.steps.length}`, '<path d="M4 6h16M4 12h16M4 18h10"/>'],
                ["setup", "Machine", IC.gear]];
  const next = (k, lab) => `<button class="ib solid wide-btn" data-act="sec" data-v="${k}">${lab} →</button>`;
  const body = {
    stock: `
      <div class="desc help" style="margin:0 0 8px">The block you are cutting. Its size places the work zero, draws the
        stock in the preview and warns when a cut runs off it; its thickness fills every operation that asks for one.</div>
      <label class="f wide" title="Used in saved file names for this session; blank on every launch. Left empty, files are named for the first operation"><span class="l">Job name</span><input data-path="name" data-type="text" value="${esc(job.name === "Untitled job" ? "" : job.name || "")}" placeholder="e.g. oak sign (used in file names)"></label>
      <div class="grid" style="margin-top:6px">
        ${field({ type: "length", label: "Width (X)", help: "0 = not set" }, "", job.stock_w ?? 0, "stock_w")}
        ${field({ type: "length", label: "Depth (Y)", help: "0 = not set" }, "", job.stock_d ?? 0, "stock_d")}
        ${field({ type: "length", label: "Thickness", help: "used by every operation that asks for one; 0 = each sets its own" }, "", job.stock_t ?? 0, "stock_t")}
      </div>
      <div class="f wide" title="Where the machine's X0 Y0 is on the stock. Anything but front-left needs the width and depth."><span class="l">Work zero</span>${seg("zero", "text", [["front-left", "Front-left"], ["centre", "Centre"], ["back-left", "Back-left"], ["front-right", "Front-right"], ["back-right", "Back-right"]], job.zero || "front-left")}</div>
      <div class="help">Z0 = the top of the stock.</div>
      <div class="grid">${field({ type: "number", label: "Stock cost", help: "for the setup sheet's cost; 0 = leave out" }, "", job.stock_cost ?? 0, "stock_cost")}</div>
      <div class="f wide" title="Sets the feeds and rpm suggested for every bit"><span class="l">Material</span>${seg("material", "text", Object.entries(MATERIALS).map(([k, m]) => [k, m[0]]), job.material || "softwood")}<span class="fh">feeds and rpm of every bit follow it</span></div>
      ${next("tools", "Next: tools")}`,
    setup: `
      <div class="f wide"><span class="l">Machine</span>${seg("post", "text", POSTS.map(p => [p.name, POSTSHORT[p.name] || p.label]), job.post)}</div>
      <div class="f wide" title="Switching converts every size, depth and feed in the job (Undo puts them back)"><span class="l">Units</span>${seg("units", "text", [["mm", "Millimeters"], ["in", "Inches"]], job.units === "in" ? "in" : "mm")}</div>
      <div class="f wide" title="Default for every operation set to auto. Climb: better finish, needs a rigid machine with no backlash. Conventional: safer on belt-driven or loose machines."><span class="l">Cut direction</span>${seg("direction", "text", [["climb", "Climb"], ["conventional", "Conventional"]], job.direction || "climb")}</div>
      <div class="f wide" title="Arcs: runs of short straight moves that follow a curve are written as G2 / G3 arcs (within 0.01 mm): much smaller files and smoother motion. Lines only: every move a straight line, as older versions wrote."><span class="l">Curves as</span>${seg("arc_fit", "bool", [[true, "Arcs (G2 / G3)"], [false, "Lines only"]], !!job.arc_fit)}</div>
      <div class="grid" style="margin-top:6px">
        ${field({ type: "length", label: "Safe Z" }, "", job.safe_z, "safe_z")}
        ${field({ type: "length", label: "Clearance", help: "above stock top" }, "", job.clearance, "clearance")}
        ${field({ type: "feed", label: "Rapid", help: "for time estimates" }, "", job.rapid_rate, "rapid_rate")}
        ${field({ type: "feed", label: "Fastest feed", help: "the suggested feeds stay under it" }, "", job.max_feed ?? fromMm(3000, 1), "max_feed")}
        ${field({ type: "percent", label: "Full-width feed", help: "where the bit cuts its full width (slotting, a pocket's first ring) the feed eases to this % of the step's; 100 = off", min: 20, max: 100 }, "", job.slot_feed ?? 100, "slot_feed")}
        ${field({ type: "rpm", label: "Spindle min", help: "slowest rpm the spindle runs" }, "", job.rpm_min ?? 8000, "rpm_min")}
        ${field({ type: "rpm", label: "Spindle max", help: "fastest rpm" }, "", job.rpm_max ?? 24000, "rpm_max")}
      </div>
      <div class="subh">Tool changes and zeroing</div>
      <div class="f wide" title="Pause: the machine stops (M0) for you to change the bit and set Z. Probe Z: after the change it touches the bit off on a touch plate and sets Z itself."><span class="l">Tool change</span>${seg("tool_change", "text", [["pause", "Pause (M0)"], ["probe Z", "Pause, then probe Z on the plate"]], job.tool_change || "pause")}</div>
      <div class="f wide" title="Probe the first bit before cutting: Z on the touch plate, or X, Y and Z with a corner plate on the stock's front-left corner"><span class="l">Zero at start</span>${seg("probe_start", "text", [["none", "No probing"], ["Z", "Probe Z"], ["XYZ corner", "Probe X, Y, Z (corner plate)"]], job.probe_start || "none")}</div>
      ${job.tool_change === "probe Z" || (job.probe_start || "none") !== "none" ? `<div class="grid">
        ${field({ type: "length", label: "Plate thickness", help: "the touch plate's top above the stock" }, "", job.plate_t ?? fromMm(15), "plate_t")}
        ${job.probe_start === "XYZ corner" ? field({ type: "length", label: "Plate lip", help: "the corner plate's side walls: lip face to the stock edge" }, "", job.plate_lip ?? fromMm(10), "plate_lip") : ""}
        ${field({ type: "feed", label: "Probe feed", help: "the slow second touch goes at a quarter of it" }, "", job.probe_feed ?? fromMm(100, 1), "probe_feed")}
      </div>` : ""}
      <div class="f wide" title="Where the machine goes for a bit change (work coordinates)"><span class="l">Change bits at</span>${seg("tc_at", "bool", [[false, "Where it stops"], [true, "X / Y below"]], !!job.tc_at)}</div>
      ${job.tc_at ? `<div class="grid">${field({ type: "length", label: "Change X" }, "", job.tc_x ?? 0, "tc_x")}${field({ type: "length", label: "Change Y" }, "", job.tc_y ?? 0, "tc_y")}</div>` : ""}
      <div class="subh">Send to the machine</div>
      <label class="f wide" title="FluidNC's address on your network: Send puts the G-code on its SD card"><span class="l">FluidNC address</span><input data-path="fluid_host" data-type="text" value="${esc(job.fluid_host || "")}" placeholder="e.g. 192.168.1.50 or fluidnc.local"><span class="fh">Send (G-code pane) uploads to its SD card; run it from the machine</span></label>
      <div class="subh">Costs</div>
      <div class="grid">${field({ type: "number", label: "Shop rate", help: "per hour of machine time, for the setup sheet; 0 = leave out" }, "", job.shop_rate ?? 0, "shop_rate")}</div>`,
    tools: `
      <div class="tool-head"><span></span><span>Name</span><span>Ø ${UNIT("length")}</span><span>rpm</span><span title="Center-cutting (can plunge)">Plunge</span><span></span></div>
      <div class="tools">${tools}</div>
      <div class="toolbtns"><button class="ib wide-btn" data-act="addtool">${SVG(IC.plus)}Add tool</button>
      <button class="ib wide-btn" data-act="feeds" title="Feeds and rpm for every tool from the chip load for ${esc(MATERIALS[job.material || "softwood"][0].toLowerCase())} (Stock step), under the Fastest feed (Machine)">Suggest feeds</button></div>
      ${next("ops", "Next: operations")}`,
    ops: `
      ${stockSet ? "" : `<div class="help hint">No stock size yet: set it to see the block in the preview and catch cuts that run off it. <button class="ib" data-act="sec" data-v="stock">Stock</button></div>`}
      ${steps ? `<div class="steps">${steps}</div>` : ""}
      ${steps && !pickerOpen ? `<div class="addop"><button class="ib solid" data-act="addop">${SVG(IC.plus)}Add operation</button></div>` : opPicker(!steps)}
      ${tplBox()}`,
  };
  renderDro();
  $("#pane-job").innerHTML = `
    <div class="menu">${tabs.map(([k, lab, ic]) => `<button class="ib ${section === k ? "on" : ""}" data-act="sec" data-v="${k}" title="${k === "setup" ? "Machine: post-processor, units, cut direction, heights" : lab}">${SVG(ic)}${k === "setup" ? "" : lab}</button>`).join("")}</div>
    ${body[section]}`;
}

/* ---------- Operation picker ---------- */
// The ops in a few plain groups (from each op's category), most used first within a group.
// Ops marked hidden (replaced by another, kept so old jobs still open) are left out.
const GROUPS = [["cut", "Cut out", ["Profiles", "Slots"]], ["holes", "Pockets & holes", ["Pockets", "Holes"]], ["joinery", "Joinery", ["Joinery"]],
                ["carve", "Carve & engrave", ["Engraving"]], ["surface", "Surface", ["Facing", "Surfacing"]],
                ["projects", "Projects", ["Projects"]], ["boat", "Boat Shop", ["Boat Shop"]], ["test", "Test", ["Testing"]]];
const OP_ORDER = ["profile.cut", "edge.profile", "slot.line", "path.arc", "pocket.shape", "pocket.rect", "pocket.circle", "drill.points", "drill.grid",
  "drill.boltcircle", "drill.cabinet", "drill.grill", "pocket.counterbore", "thread.mill", "hang.keyhole", "joint.cut", "text.lettering", "vcarve.design", "vcarve.inlay", "frame.scroll",
  "engrave.ruler", "engrave.bezel", "facing.zigzag", "surface.flutes", "surface.texture", "surface.dome", "relief.image", "relief.lastsupper"];
const GROUP_KEY = "cheeseshop.groups.v1";
let groupOpen = (() => { try { return JSON.parse(localStorage.getItem(GROUP_KEY) || "null"); } catch (e) { return null; } })()
  || { cut: true, holes: true, joinery: true, carve: true, surface: true, projects: false, boat: true, test: false };
if (groupOpen.joinery === undefined) groupOpen.joinery = true;
if (groupOpen.boat === undefined) groupOpen.boat = true;
let pickerOpen = false, opQuery = "";
const moreOpen = new Set();   // steps whose More settings are open
function opGroups() {
  const rank = id => { const k = OP_ORDER.indexOf(id); return k < 0 ? 999 : k; };
  return GROUPS.map(([k, name, cats]) => [k, name, OPS.filter(o => !o.hidden && cats.includes(o.category))
    .sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name))]).filter(g => g[2].length);
}
function opPicker(first) {
  const q = opQuery.trim().toLowerCase();
  const hit = o => !q || (o.name + " " + (o.blurb || "") + " " + o.category).toLowerCase().includes(q);
  const groups = opGroups().map(([k, name, ops]) => {
    const rows = ops.map(o => `<button class="oprow" data-act="add" data-op="${o.id}" title="${esc(o.description || o.blurb || o.name)}"${hit(o) ? "" : " hidden"}>
      <span class="oi">${opIcon(o.id)}</span><span class="on">${esc(o.name)}</span><span class="ob">${esc(o.blurb || "")}</span></button>`).join("");
    const n = ops.filter(hit).length;
    return `<div class="pgrp${groupOpen[k] || q ? " open" : ""}" data-g="${k}"${n ? "" : " hidden"}>
      <button class="pgh" data-act="grp" data-g="${k}" aria-expanded="${!!(groupOpen[k] || q)}">${esc(name)} <span class="cnt">${n}</span><span class="chev">${SVG(IC.down)}</span></button>
      <div class="pgb">${rows}</div></div>`;
  }).join("");
  return `<div class="picker">
    <div class="picker-top"><input type="search" class="opq" placeholder="${first ? "Pick the first operation, or type to find one" : "Find an operation"}" value="${esc(opQuery)}" aria-label="Find an operation">
      ${first ? "" : `<button class="ib" data-act="addop" title="Close" aria-label="Close">${SVG(IC.del)}</button>`}</div>
    ${groups}<div class="none"${opGroups().some(g => g[2].some(hit)) ? " hidden" : ""}>No operation matches "${esc(opQuery)}".</div></div>`;
}
function filterOps(q) {   // narrow the open picker as you type, without redrawing (the box keeps focus)
  opQuery = q;
  const t = q.trim().toLowerCase(), pk = $(".picker");
  if (!pk) return;
  let any = false;
  pk.querySelectorAll(".pgrp").forEach(g => {
    let n = 0;
    g.querySelectorAll(".oprow").forEach(r => {
      const o = OPMAP[r.dataset.op], ok = !t || (o.name + " " + (o.blurb || "") + " " + o.category).toLowerCase().includes(t);
      r.hidden = !ok; n += ok;
    });
    g.hidden = !n; any ||= !!n;
    g.classList.toggle("open", !!(groupOpen[g.dataset.g] || t));
    g.querySelector(".cnt").textContent = n;
  });
  pk.querySelector(".none").hidden = any;
}

// a closed step's one line: its size or depth, and whether the last run warned about it
function stepSummary(s, op) {
  const v = k => s.params[k] ?? (op.params[k] && dflt(op.params[k])), u = UNIT("length");
  if (op.params.through && v("through")) return "through";
  if (op.params.depth && v("depth") !== undefined && v("depth") !== "") return `${+(+v("depth")).toFixed(3)} ${u} deep`;
  return "";
}
function stepFlag(i) {
  if (!result || !job.steps[i]?.enabled) return { cls: "", mark: "", tip: "" };
  const tag = `step ${i + 1} (`;
  if (!result.ok) return result.step === i + 1 || result.error?.startsWith(tag) ? { cls: "err", mark: "✕", tip: result.error } : { cls: "", mark: "", tip: "" };
  const se = (result.step_errors || []).find(e => e.step === i + 1);
  if (se) return { cls: "err", mark: "✕", tip: se.error + " (left out of the G-code)" };
  const w = (result.warnings || []).filter(x => x.startsWith(tag));
  return w.length ? { cls: "warn", mark: "!", tip: w.join(" | ") } : { cls: "ok", mark: "✓", tip: "" };
}

// the job at a glance (header), like a controller's readout; each part opens its step
function renderDro() {
  const el = $("#dro");
  if (!el || SCAN_ONLY) return;
  const u = job.units === "in" ? "in" : "mm", n = v => +(+v || 0).toFixed(2);
  const stock = +job.stock_w > 0 && +job.stock_d > 0 ? `${n(job.stock_w)}×${n(job.stock_d)}${+job.stock_t > 0 ? "×" + n(job.stock_t) : ""}` : "not set";
  const ok = result?.ok, nw = ok ? (result.warnings || []).length : 0, ne = ok ? (result.step_errors || []).length : 0;
  const parts = [["setup", "Machine", POSTSHORT[job.post] || job.post || "–"], ["setup", "Units", u],
    ["stock", "Stock " + u, stock, stock === "not set" ? "warn" : ""],
    ["tools", "Tools", Object.keys(job.tools).sort((a, b) => a - b).map(k => "T" + k).join(" ") || "none"],
    ["ops", "Steps", String(job.steps.filter(s => s.enabled).length)],
    ["ops", "Est. time", ok ? "~" + fmtTime(result.time_s) : "–"],
    ["ops", "Status", !job.steps.length ? "empty" : !result || (!ok && !result.error) ? "…" : !ok ? "error" : ne ? `${ne} left out` : nw ? `${nw} warning${nw > 1 ? "s" : ""}` : "ok",
     !job.steps.length || !result || (!ok && !result.error) ? "" : !ok || ne ? "err" : nw ? "warn" : "ok"]];
  el.innerHTML = parts.map(([sec, k, v, cls]) => `<button data-act="sec" data-v="${sec}" title="Open ${sec === "setup" ? "machine settings" : sec}"><span class="k">${esc(k)}</span><span class="v ${cls || ""}">${esc(v)}</span></button>`).join("");
}

// Saved files get a short name: one word for the job, then month-day and time, e.g. oval_1219-1432.nc.
// The word is the job name if one is set, otherwise the first step's shape or operation.
const slugify = (t, max = 16) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max).replace(/-+$/, "");
function stamp(d = new Date()) {
  const p = n => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
const WORD = { "path.arc": "arc", "engrave.bezel": "dial", "drill.boltcircle": "bolts", "box.panels": "box", "box.vmitre": "mitre",
  "pocket.counterbore": "cbore", "surface.dome": "dome", "drill.points": "drill", "drill.grid": "drill", "facing.zigzag": "facing",
  "drill.grill": "vent", "guitar.electric": "guitar", "text.lettering": "letters", "pocket.circle": "pocket", "pocket.rect": "pocket",
  "profile.rect": "rect", "profile.shape": "cutout", "relief.image": "relief", "relief.lastsupper": "supper", "marine.rudder_sensor": "rudder", "engrave.ruler": "ruler",
  "frame.scroll": "frame", "slot.line": "slot", "box.speaker": "speaker", "stand.landscape": "stand", "stand.phone": "stand",
  "test.grid": "test", "vcarve.design": "vcarve", "vcarve.inlay": "inlay", "pocket.shape": "pocket", "edge.profile": "edge",
  "joint.cut": "joint", "hang.keyhole": "keyhole", "thread.mill": "thread", "project.tray": "tray" };
function stepWord(s) {
  if (s.op === "profile.cut") {
    const sh = String(s.params?.shape ?? OPMAP[s.op]?.params?.shape?.default ?? "cutout");
    return sh.startsWith("drawing") ? "cutout" : sh === "lettering" ? "letters" : sh.startsWith("rounded") ? "rect" : slugify(sh.split(" ")[0], 10);
  }
  return WORD[s.op] || slugify(String(s.op).split(".").pop(), 10);
}
function fileName(ext) {
  const nm = String(job.name || "").trim();
  let what = nm && nm !== "Untitled job" ? slugify(nm) : "";
  if (!what) { const st = job.steps.find(s => s.enabled); what = st ? stepWord(st) : "job"; }
  return `${what || "job"}_${stamp()}.${ext}`;
}

const MEM_KEY = "cheeseshop.opmem.v1";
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
function setPath(path, raw, type, el) {
  const keys = path.split(".");
  let o = job;
  if (keys[0] === "scan") { keys.shift(); o = scanOpts; }
  for (let i = 0; i < keys.length - 1; i++) o = o[keys[i]] ??= {};
  let v = raw;
  if (type === "bool") v = el.checked;
  else if (type === "int") v = raw === "" ? "" : parseInt(raw, 10);
  else if (!["text", "longtext", "choice", "points", "font"].includes(type)) v = raw === "" ? "" : parseFloat(raw);
  o[keys.at(-1)] = v;
  if (keys[0] === "steps" && (keys[2] === "params" || keys[2] === "tool") && job.steps[+keys[1]]) { remember(job.steps[+keys[1]]); delete job.steps[+keys[1]].fromMem; }
}

$("#pane-job").addEventListener("input", e => {
  const el = e.target;
  if (el.matches(".opq")) return filterOps(el.value);
  if (el.matches(".tplpick")) { const k = el.value; el.value = ""; return k && tplAdd(k); }
  if (el.matches(".tplname")) return;
  if (el.matches(".bitpick")) return applyBit(el.value, el.dataset.tool, el.dataset.step === undefined ? undefined : +el.dataset.step);
  if (!el.dataset.path) return;
  if (el.type === "number" && el.value !== "") {   // out of range: marked, and the last good value kept until you leave
    const v = +el.value, bad = (el.min !== "" && v < +el.min) || (el.max !== "" && v > +el.max);
    el.closest(".in, label")?.classList.toggle("bad", bad);
    if (bad) return;
  }
  setPath(el.dataset.path, el.value, el.dataset.type, el);
  if (el.tagName === "SELECT") renderJob();   // other fields may show or hide with it
  if (/^stock_/.test(el.dataset.path)) { sim = null; if (!view.userMoved) fit(); draw(); }
  if (el.dataset.path.endsWith(".enabled")) el.closest(".step").classList.toggle("off", !el.checked);
  schedule();
});
function onAct(e) {
  const t = e.target.closest("[data-act]");
  if (!t || t.disabled || e.target.matches("select,input,textarea")) return;
  const i = +t.dataset.i, a = t.dataset.act, S = job.steps;
  const before = ["del", "reset", "deltool", "new", "clearfile", "add"].includes(a) ? snap() : null;
  let said = "";
  if (a === "toggle") { const id = S[i].id; open.has(id) ? open.delete(id) : open.add(id); t.parentElement.classList.toggle("open"); return; }
  if (a === "sec") { if (scanOn) setScan(false); section = t.dataset.v; renderJob(); showTab("job"); return; }
  if (a === "grp") {
    const g = t.dataset.g;
    groupOpen[g] = !t.closest(".pgrp").classList.contains("open");
    try { localStorage.setItem(GROUP_KEY, JSON.stringify(groupOpen)); } catch (e) {}
    t.closest(".pgrp").classList.toggle("open", groupOpen[g]); t.setAttribute("aria-expanded", groupOpen[g]);
    return;
  }
  if (a === "addop") {
    pickerOpen = !pickerOpen; opQuery = ""; renderJob();
    if (pickerOpen) { const q = $(".opq"); q?.focus(); q?.closest(".picker").scrollIntoView({ block: "nearest" }); }
    return;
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
  if (a === "pick" && t.dataset.path === "units" && t.dataset.v !== (IN() ? "in" : "mm")) {
    const before = snap();
    convertUnits(t.dataset.v); renderJob(); schedule();
    return undoBar(`Every size and feed is converted to ${t.dataset.v === "in" ? "inches" : "millimetres"}`, before);
  }
  if (a === "pick" && t.dataset.path === "material" && t.dataset.v !== (job.material || "softwood")) {
    const before = snap();
    job.material = t.dataset.v; Object.values(job.tools).forEach(suggestFeeds); renderJob(); schedule();
    return undoBar(`Feeds and rpm of ${toolNums().map(n => "T" + n).join(", ")} set for ${MATERIALS[t.dataset.v][0].toLowerCase()}`, before);
  }
  if (a === "feeds") {
    const before = snap();
    Object.values(job.tools).forEach(suggestFeeds); renderJob(); schedule();
    return undoBar(`Feeds and rpm of every tool set for ${MATERIALS[job.material || "softwood"][0].toLowerCase()}`, before);
  }
  if (a === "gostep") return openStep(i);
  if (a === "fix") return applyFix(i, JSON.parse(t.dataset.fix));
  if (a === "pick") {
    const v = t.dataset.type === "bool" ? t.dataset.v === "true" : t.dataset.v;
    setPath(t.dataset.path, v, t.dataset.type === "bool" ? "text" : t.dataset.type, t);
  }
  if (a === "pickfont") return FontPicker.open(t.dataset.path);
  if (a === "loadfile") { fileTarget = { path: t.dataset.path, type: t.dataset.type }; $("#paramfile").accept = t.dataset.accept || ""; $("#paramfile").click(); return; }
  if (a === "clearfile") { setPath(t.dataset.path, "", "text", t); said = "Removed the file"; }
  if (a === "en") S[i].enabled = !S[i].enabled;
  if (a === "add") {
    const m = recall(t.dataset.op);
    const at = autoTool(t.dataset.op, m.tool);
    const ns = { id: uid(), op: t.dataset.op, tool: at.tool, enabled: true, params: centreOnStock(t.dataset.op, m.params) };
    if (Object.keys(m.params).length) ns.fromMem = true;
    if (at.added) said = `Added ${at.added}, for ${OPMAP[t.dataset.op]?.name || t.dataset.op}`;
    S.push(ns); open.clear(); open.add(ns.id);
    pickerOpen = false; opQuery = "";
  }
  if (a === "del") { said = `Deleted step ${i + 1} (${OPMAP[S[i].op]?.name || S[i].op})`; S.splice(i, 1); }
  if (a === "up") [S[i - 1], S[i]] = [S[i], S[i - 1]];
  if (a === "down") [S[i + 1], S[i]] = [S[i], S[i + 1]];
  if (a === "dup") { const c = structuredClone(S[i]); c.id = uid(); S.splice(i + 1, 0, c); open.add(c.id); }
  if (a === "reset") { S[i].params = centreOnStock(S[i].op, {}); delete S[i].fromMem; delete opMem[S[i].op]; memSave(); said = `Step ${i + 1} is back to its defaults`; }
  if (a === "memok") delete S[i].fromMem;
  if (a === "addtool") { const n = nextTool(); job.tools[n] = newTool(n); }
  if (a === "deltool") {   // steps on it move to the nearest tool left; the last tool gives way to a fresh T1
    const n = +t.dataset.n, used = stepsUsing(n);
    delete job.tools[n];
    said = `Deleted T${n}`;
    if (!toolNums().length) { job.tools[1] = newTool(1); said += "; T1 is a new blank tool"; }
    if (used.length) {
      const to = toolNums().reduce((p, c) => Math.abs(c - n) < Math.abs(p - n) ? c : p);
      job.steps.forEach(s => { if (+s.tool === n) s.tool = to; });
      said += `; ${stepList(used)} now use${used.length > 1 ? "" : "s"} T${to}`;
    }
  }
  if (a === "tplsave") return tplSave();
  if (a === "tpldel") return tplDelete();
  if (a === "export") return exportJob();
  if (a === "import") return $("#importer").click();
  if (a === "new") {
    said = "Started a new job";
    job = normalize(blankJob(job.post || "grbl"));
    open.clear();
    section = "stock";
  }
  renderJob(); schedule();
  if (before && said) undoBar(said, before);
}
// clicking into a field highlights its contents so typing replaces them;
// a second click places the cursor for a partial edit
let justFocused = null;
$("#pane-job").addEventListener("focusin", e => {
  const el = e.target;
  if (!el.matches("input:not([type=checkbox]),textarea") || !el.dataset.path) return;
  el.dataset.prev = el.value; el.select(); justFocused = el;
});
$("#pane-job").addEventListener("mouseup", e => {
  if (e.target === justFocused) { e.preventDefault(); justFocused = null; }  // keep the highlight after the focusing click
});
$("#pane-job").addEventListener("focusout", e => {
  const el = e.target;
  if (el.type === "number" && el.value !== "" && el.dataset.path) {   // limit an out-of-range number to the nearest it can be
    const v = +el.value, lo = el.min !== "" ? +el.min : -Infinity, hi = el.max !== "" ? +el.max : Infinity;
    if (v < lo || v > hi) {
      const c = Math.min(hi, Math.max(lo, v)), lab = el.closest(".f")?.querySelector(".l")?.firstChild?.textContent?.trim() || "That field";
      el.value = c; el.closest(".in, label")?.classList.remove("bad");
      setPath(el.dataset.path, String(c), el.dataset.type, el); schedule();
      undoBar(`${lab} ${v < lo ? "can't be under" : "can't be over"} ${c}: set to ${c}`, null);
    }
  }
  if (el.dataset.prev === undefined) return;
  if (el.value === "") { el.value = el.dataset.prev; setPath(el.dataset.path, el.value, el.dataset.type, el); schedule(); }
  delete el.dataset.prev;
  if (justFocused === el) justFocused = null;
});
$("#pane-job").addEventListener("keydown", e => {
  const el = e.target;
  if (e.key === "Enter" && el.matches(".opq")) { $(".picker .oprow:not([hidden])")?.click(); return; }
  if (e.key === "Enter" && el.matches("input")) el.blur();
  if (e.key === "Escape" && el.dataset.prev !== undefined) {
    el.value = el.dataset.prev; setPath(el.dataset.path, el.value, el.dataset.type, el); schedule(); el.blur();
  }
});
$("#pane-job").addEventListener("click", onAct);
$("#pane-job").addEventListener("toggle", e => {
  if (e.target.matches?.(".scanset")) scanSetOpen = e.target.open;
  if (e.target.matches?.("details.more")) e.target.open ? moreOpen.add(e.target.dataset.id) : moreOpen.delete(e.target.dataset.id);
}, true);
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
$("#msgs").addEventListener("click", onAct);
$("#dro").addEventListener("click", onAct);

// Saves go into one folder picked on the first save and remembered after
// (Documents\Projects\Cheese Shop\output on the author's PC); browsers
// without folder access download instead.
function download(name, text, type) {
  return OutputFolder.saveAndTell("cheeseshop",
    "a folder for Cheese Shop's files (Documents\\Projects\\Cheese Shop\\output on this PC)", name, text, type);
}
function exportJob() { const { ...j } = job; download(fileName("json"), JSON.stringify({ ...j, steps: j.steps.map(({ id, ...s }) => s) }, null, 2), "application/json"); }
// file and picture fields: a file is kept in the job as text; a picture as greyscale, at most
// IMG_MAX px on its longer side (transparency on white), base64 - so jobs export whole
const IMG_MAX = 600;
let fileTarget = null;
async function readParamFile(f, type) {
  if (type === "image" && /\.stl$/i.test(f.name)) {   // an STL relief: its top, seen from above
    if (typeof CSEngine === "undefined" || !CSEngine.stlHeightmap)   // the reader, on the page
      (0, eval)(["csengine.js", "vcarve.js"].map(n => document.querySelector(`script[data-engine="${n}"]`).textContent).join("\n;\n"));
    return CSEngine.stlHeightmap(f.name, new Uint8Array(await f.arrayBuffer()));
  }
  if (type !== "image") {
    const text = await f.text(), out = { name: f.name, text };
    if (/\.svg$/i.test(f.name) || /<svg[\s>]/i.test(text.slice(0, 2000))) {
      if (typeof CSEngine === "undefined" || !CSEngine.importShapes)   // the V-carve importer, on the page
        (0, eval)(["csengine.js", "vcarve.js"].map(n => document.querySelector(`script[data-engine="${n}"]`).textContent).join("\n;\n"));
      out.shapes = CSEngine.importShapes(f.name, text);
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
  try { setPath(path, await readParamFile(f, type), "text"); renderJob(); schedule(); }
  catch (err) { OutputFolder.toast(`Couldn't read ${f.name}: ${err.message}`); }
});
$("#importer").addEventListener("change", async e => {
  const f = e.target.files[0]; if (!f) return;
  const before = snap();
  try { job = normalize(JSON.parse(await f.text())); open.clear(); section = job.steps.length ? "ops" : "stock"; renderJob(); schedule(); undoBar(`Opened ${f.name}`, before); }
  catch (err) { OutputFolder.toast("That file isn't a valid job: " + err.message); }
  e.target.value = "";
});

/* ---------- Output ---------- */
function fmtTime(s) { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), r = s % 60; return h ? `${h}h ${m}m` : m ? `${m}m ${r}s` : `${r}s`; }
function rng(b, i) { return b ? `${+b.min[i].toFixed(2)} to ${+b.max[i].toFixed(2)}` : "–"; }

function renderOutput() {
  renderOutput0(); renderDro();
  if (scanOn) renderScanRes();
  else document.querySelectorAll("#pane-job .step").forEach((el, i) => {   // the steps' ✓ / ! marks
    const f = stepFlag(i), m = el.querySelector(".step-h .flag");
    if (m) { m.className = "flag " + f.cls; m.textContent = f.mark; }
  });
}
// a message about a step: "Step 2 · Pocket: circle" opens it; a fix, when there is one, is a button
function msgRow(cls, text, step, fix) {
  text = String(text || "");
  const mt = /^step (\d+)\b/.exec(text);
  step = step || (mt ? +mt[1] : 0);
  const s = job.steps[step - 1], name = s && OPMAP[s.op]?.name;
  if (s && text.startsWith(`step ${step} (${name})`)) text = text.slice(`step ${step} (${name})`.length).replace(/^:?\s*/, "");
  else if (mt) text = text.slice(mt[0].length).replace(/^:?\s*/, "");
  const go = s ? `<button class="lnk" data-act="gostep" data-i="${step - 1}" title="Open step ${step}">Step ${step}${name ? " · " + esc(name) : ""}</button>` : "";
  const fx = s && fix ? `<button class="fixit" data-act="fix" data-i="${step - 1}" data-fix="${esc(JSON.stringify(fix))}">${esc(fixLabel(s, fix))}</button>` : "";
  return `<div class="${cls}">${go}${go ? " " : ""}${esc(text)}${fx}</div>`;
}
function fixLabel(s, fix) {
  if (fix.set) return Object.entries(fix.set).map(([k, v]) => `Set ${OPMAP[s.op]?.params[k]?.label || k} to ${+(+v).toFixed(4)}`).join(", ");
  if (fix.bit_under) return "Use a smaller bit";
  if (fix.bit) return `Use a ${BITS.find(b => b[0] === fix.bit)?.[1] || fix.bit}`;
  if (fix.goto) return `Open ${fix.goto === "stock" ? "Stock" : fix.goto}`;
  if (fix.tool) return `Use T${fix.tool}`;
  return "Fix";
}
function openStep(i, field) {   // show one step, open, scrolled into view and flashed
  const s = job.steps[i];
  if (!s) return;
  if (scanOn) setScan(false);
  section = "ops"; open.add(s.id); renderJob(); showTab("job");
  const el = $(`#pane-job .step[data-id="${s.id}"]`);
  if (!el) return;
  el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1200);
  hiStep = i + 1; draw(); clearTimeout(hiTimer); hiTimer = setTimeout(() => { hiStep = 0; draw(); }, 2000);
  if (field) el.querySelector(`[data-path="steps.${i}.params.${field}"]`)?.focus();
}
let hiStep = 0, hiTimer = 0;
function applyFix(i, fix) {
  const s = job.steps[i], before = snap();
  let msg = "";
  if (fix.set) { Object.assign(s.params, fix.set); msg = `Step ${i + 1}: ${fixLabel(s, fix).replace(/^Set/, "set")}`; open.add(s.id); }
  else if (fix.goto) { section = fix.goto; renderJob(); showTab("job"); $(`[data-path="stock_t"]`)?.focus(); return; }
  else if (fix.tool) { s.tool = fix.tool; msg = `Step ${i + 1} now uses T${fix.tool}`; }
  else if (fix.bit || fix.bit_under) {
    const cur = job.tools[s.tool], type = fix.bit ? BITS.find(b => b[0] === fix.bit)?.[3] : (cur?.type || "flat");
    const fits = n => (job.tools[n].type || "flat") === type && (fix.bit_under ? +job.tools[n].diameter < fix.bit_under - 1e-9 : true)
      && (!fix.bit || type !== "vbit" || +job.tools[n].angle > 0);
    const have = toolNums().filter(fits).sort((a, b) => job.tools[b].diameter - job.tools[a].diameter)[0];
    if (have) { s.tool = have; msg = `Step ${i + 1} now uses T${have}, a ${job.tools[have].name}`; }
    else {
      const lim = fix.bit_under && mmOf(fix.bit_under);
      const key = fix.bit || BITS.filter(b => b[3] === type && b[2] < lim - 1e-9).sort((a, b) => b[2] - a[2])[0]?.[0];
      if (key) return applyBit(key, undefined, i);
      const n = nextTool();   // smaller than any common bit: a bit of half the size, to edit in Tools
      job.tools[n] = suggestFeeds({ ...newTool(n), name: `${+fromMm(lim / 2)} ${UNIT("length")} ${type === "ball" ? "ball nose" : "flat end mill"}`, diameter: fromMm(lim / 2), type });
      s.tool = n; msg = `Step ${i + 1} now uses T${n}, a ${job.tools[n].name}`;
    }
  }
  renderJob(); schedule(); undoBar(msg, before);
}
function renderOutput0() {
  const m = $("#msgs"), st = $("#stats"), g = $("#gcode");
  if (!result.ok) {
    const empty = scanOn ? !scanFile || !result.error : !job.steps.some(s => s.enabled);
    m.innerHTML = empty ? `<div style="color:var(--muted)">${scanOn ? (scanFile ? "" : "Load a G-code file to scan it.") : "Add an operation to start."}</div>`
      : scanOn ? `<div class="err">${esc(result.error)}</div>` : msgRow("err", result.error, result.step, result.fix);
    if (empty) { st.innerHTML = ""; g.innerHTML = ""; draw(); }
    $("#cv").style.opacity = .35;
    return;
  }
  $("#cv").style.opacity = 1;
  m.innerHTML = (saveFailed ? `<div class="warn">This job is too big for the browser to keep (or storage is off) - use Export to save it.</div>` : "") +
    (scanOn ? "" : (result.step_errors || []).map(e => msgRow("err", e.error + " - left out of the G-code", e.step, e.fix)).join("")) +
    (result.notes || []).map(n => `<div class="note">${esc(n)}</div>`).join("") +
    result.warnings.map(w => scanOn ? `<div class="warn">${esc(w)}</div>` : msgRow("warn", w)).join("");
  const b = result.cut_bounds || result.bounds;
  st.innerHTML = [["Lines", result.lines], ["Cycle time", "~" + fmtTime(result.time_s)], ["X cut", rng(b, 0)], ["Y cut", rng(b, 1)], ["Z cut", rng(b, 2)]]
    .map(([k, v]) => `<div class="stat"><b>${esc(v)}</b><span>${k}</span></div>`).join("");
  showCode(result.gcode.split("\n"));
  if (!view.userMoved) fit();
  draw();
}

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
function incompleteList(r) { return (r?.incomplete || []).map(e => `• ${e.error}`); }
async function exportOk(what, text, incomplete) {
  if (scanOn) return true;   // the scanner page works on files made elsewhere
  const lines = incomplete ? incompleteList({ incomplete }) : incompleteList(result);
  const found = [];
  for (const t of [].concat(text ?? result?.gcode)) found.push(...((await checkGcode(t)) || []));   // each file on its own
  const where = i => i.n > 1 ? ` (${i.n} places${i.line ? `, first at line ${i.line}` : ""})` : i.line ? ` (line ${i.line})` : "";
  const scanned = found.map(i => `• ${i.title}${where(i)}`);
  if (!lines.length && !scanned.length) return true;
  const msg = (lines.length ? `This job is INCOMPLETE. These steps are NOT in the G-code:\n${lines.join("\n")}\n\n` : "") +
    (scanned.length ? `The G-code scanner found errors a machine would stop on:\n${scanned.join("\n")}\n\n` : "") +
    `${what} anyway? ${lines.length ? "The file is marked incomplete in its first lines and in its name." : ""}`;
  return confirm(msg);
}
const markIncomplete = (name, incomplete) => (incomplete ?? result?.incomplete)?.length ? name.replace(/(\.[A-Za-z0-9]+)$/, "_INCOMPLETE$1") : name;

$("#send").addEventListener("click", () => sendFluid());
$("#resume").addEventListener("click", () => resumeJob());
$("#perbit").addEventListener("click", () => perBit());
$("#sheet").addEventListener("click", () => setupSheet());
$("#dl").addEventListener("click", async () => {
  if (!result?.ok) return;
  if (scanOn) return scanSave();
  if (await exportOk("Save it")) download(markIncomplete(fileName("nc")), result.gcode, "text/plain");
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
  if (!result?.ok || !result.bounds) return;
  const r = cv.getBoundingClientRect(); if (!r.width) return;
  const a = view.mode !== "side" ? [0, 1] : [0, 2], sr = stockRect(), t = +(scanOn ? scanOpts.stock_t : job.stock_t) || 0;
  const b = { min: result.bounds.min.slice(), max: result.bounds.max.slice() };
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
  if (!result?.ok) return;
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
  if (view.mode === "sim" || view.mode === "load") return drawSim(r);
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
  const hb = !side && hiStep && (result?.step_boxes || []).find(b => b.step === hiStep);
  if (hb) {
    ctx.save(); ctx.setLineDash([6, 4]); ctx.lineWidth = 1.5; ctx.strokeStyle = "#f5c35a";
    ctx.strokeRect(X(hb.box[0]) - 4, Y(hb.box[3]) - 4, (hb.box[2] - hb.box[0]) * view.s + 8, (hb.box[3] - hb.box[1]) * view.s + 8);
    ctx.restore();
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
    [x0, x1] = xs; y0 = t > 0 ? -t : result.bounds.min[2]; y1 = 0;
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
  ctx.fillText(lab, X(x0) + 4, Y(y1) - 5);
}

// ---- simulated cut: every feed stamped into a heightmap with its tool's shape ----
let sim = null;
function simulate() {
  if (sim && sim.result === result) return sim;
  const b = result.cut_bounds;
  if (!b) return null;
  let rmax = 0;
  for (const sg of result.segments) if (sg.k === "f" && sg.t) rmax = Math.max(rmax, sg.t[0] / 2);
  // the block: the whole stock when it has a size (uncut wood shows), else the cut and a margin
  const sr = stockRect();
  let x0 = b.min[0] - rmax - 2, y0 = b.min[1] - rmax - 2, x1 = b.max[0] + rmax + 2, y1 = b.max[1] + rmax + 2;
  if (sr) { x0 = Math.min(x0, sr[0]); y0 = Math.min(y0, sr[1]); x1 = Math.max(x1, sr[2]); y1 = Math.max(y1, sr[3]); }
  const cell = Math.max(0.08, Math.max(x1 - x0, y1 - y0) / 800);
  const nx = Math.ceil((x1 - x0) / cell) + 1, ny = Math.ceil((y1 - y0) / cell) + 1, h = new Float32Array(nx * ny);
  const stamps = {}, gouges = new Map();
  // load on the bit: the share of its width in wood at each step along the cut, in 5 bands
  const LB = [0.3, 0.55, 0.75, 0.9, 1.01], load = LB.map(() => []), loadLen = LB.map(() => 0);
  let lx = null, ly = null, win = [];   // the last radius of travel: [wood cells, distance] per step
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
        if (z >= 0) { lx = null; win = []; continue; }
        let wood = 0;
        for (let q = 0; q < st.length; q += 3) {
          const i = ci + st[q], j = cj + st[q + 1];
          if (i < 0 || j < 0 || i >= nx || j >= ny) continue;
          const v = z + st[q + 2], idx = j * nx + i;
          if (v < h[idx]) { if (v < h[idx] - 0.05) wood++; h[idx] = v; }
        }
        if (lx !== null && s > 0) {
          // the load: wood taken per distance travelled over the bit's width, over the last radius of travel
          const L = Math.hypot(x - lx, y - ly), R = (sg.t || [3.175])[0] / 2;
          win.push(wood, L);
          let tc = 0, td = 0, k = win.length - 2;
          for (; k >= 0; k -= 2) { tc += win[k]; td += win[k + 1]; if (td >= R) break; }
          if (k > 0) win = win.slice(k);
          const e = td > 1e-9 ? Math.min(1, tc * cell * cell / (2 * R * td)) : 0;
          if (L > 1e-9) { const bnd = LB.findIndex(t => e < t); load[bnd].push(lx, ly, x, y); loadLen[bnd] += L; }
        }
        lx = x; ly = y;
      }
    }
  }
  let zmin = 0;
  for (let i = 0; i < h.length; i++) if (h[i] < zmin) zmin = h[i];
  // wood left standing where a pocket meant to clear: each step's area (even-odd) at its floor,
  // filled row by row, eased in a cell from its edges (a wall the bit just touches isn't "left")
  const aim = new Float32Array(nx * ny).fill(NaN), tol = job.units === "in" ? 0.002 : 0.05;
  for (const t of (result.targets || [])) {
    const edges = [];
    for (const poly of t.polys) for (let k = 0; k < poly.length; k++) edges.push(poly[k], poly[(k + 1) % poly.length]);
    for (let j = 0; j < ny; j++) {
      const y = y0 + j * cell, xs = [];
      for (let e = 0; e < edges.length; e += 2) {
        const a = edges[e], c = edges[e + 1];
        if ((a[1] > y) !== (c[1] > y)) xs.push(a[0] + (y - a[1]) * (c[0] - a[0]) / (c[1] - a[1]));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((xs[k] - x0) / cell)), i1 = Math.min(nx - 1, Math.floor((xs[k + 1] - x0) / cell));
        for (let i = i0; i <= i1; i++) { const o = j * nx + i; if (!(aim[o] <= t.z)) aim[o] = t.z; }
      }
    }
  }
  const left = new Uint8Array(nx * ny);
  let nLeft = 0;
  for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const o = j * nx + i, z = aim[o];
    if (z !== z || aim[o - 1] !== aim[o - 1] || aim[o + 1] !== aim[o + 1] || aim[o - nx] !== aim[o - nx] || aim[o + nx] !== aim[o + nx]) continue;
    if (h[o] > z + tol) { left[o] = 1; nLeft++; }
  }
  const inStock = (i, j) => !sr || (x0 + i * cell >= sr[0] - 1e-9 && x0 + i * cell <= sr[2] + 1e-9 && y0 + j * cell >= sr[1] - 1e-9 && y0 + j * cell <= sr[3] + 1e-9);
  const img = new ImageData(nx, ny), zr = Math.max(1e-6, -zmin);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const v = h[j * nx + i], d = -v / zr;
    const gx = (h[j * nx + Math.min(nx - 1, i + 1)] - h[j * nx + Math.max(0, i - 1)]) / (2 * cell);
    const gy = (h[Math.min(ny - 1, j + 1) * nx + i] - h[Math.max(0, j - 1) * nx + i]) / (2 * cell);
    const light = Math.max(0.35, Math.min(1.25, 0.9 - 0.45 * gx + 0.45 * gy));   // lit from the top left
    const k = (light * (1 - 0.55 * d));
    const o = ((ny - 1 - j) * nx + i) * 4;
    if (!inStock(i, j) && v >= 0) continue;   // off the stock and untouched: no wood there
    if (left[j * nx + i]) { img.data[o] = 70 * light; img.data[o + 1] = 180 * light; img.data[o + 2] = 235 * light; }
    else { img.data[o] = 214 * k; img.data[o + 1] = 170 * k; img.data[o + 2] = 106 * k; }
    img.data[o + 3] = 255;
  }
  const can = document.createElement("canvas");
  can.width = nx; can.height = ny; can.getContext("2d").putImageData(img, 0, 0);
  return (sim = { result, can, x0, y0, x1: x0 + (nx - 1) * cell, y1: y0 + (ny - 1) * cell, gouges: [...gouges.values()], zmin, load, loadLen,
    leftArea: nLeft * cell * cell, aims: (result.targets || []).length });
}
function drawSim(r) {
  const S = simulate();
  if (!S) return;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(S.can, X(S.x0), Y(S.y1), (S.x1 - S.x0) * view.s, (S.y1 - S.y0) * view.s);
  if (view.mode === "load") {
    // the cut dimmed, then the path coloured by the load on the bit
    ctx.fillStyle = "rgba(10,10,10,.55)"; ctx.fillRect(X(S.x0), Y(S.y1), (S.x1 - S.x0) * view.s, (S.y1 - S.y0) * view.s);
    const COL = ["#3fb950", "#a3d94a", "#e3c341", "#f0883e", "#e5484d"];
    ctx.lineWidth = 2; ctx.lineCap = "round";
    S.load.forEach((a, b) => {
      ctx.strokeStyle = COL[b]; ctx.beginPath();
      for (let k = 0; k < a.length; k += 4) { ctx.moveTo(X(a[k]), Y(a[k + 1])); ctx.lineTo(X(a[k + 2]), Y(a[k + 3])); }
      ctx.stroke();
    });
    const tot = S.loadLen.reduce((p, q) => p + q, 0) || 1, pc = b => Math.round(100 * S.loadLen[b] / tot);
    ctx.fillStyle = "rgba(230,230,230,.85)"; ctx.font = "12px JetBrains Mono, monospace";
    ctx.fillText(`load on the bit · full width (red) ${pc(4)}% · heavy (orange) ${pc(3)}% · half (yellow) ${pc(2)}% · light ${pc(0) + pc(1)}% of the cut`, 10, 18);
    return;
  }
  ctx.fillStyle = "#e5484d";
  S.gouges.forEach(([x, y]) => { ctx.beginPath(); ctx.arc(X(x), Y(y), 4, 0, 7); ctx.fill(); });
  ctx.fillStyle = "rgba(230,230,230,.85)"; ctx.font = "12px JetBrains Mono, monospace";
  const u = scanOn ? "mm" : job.units;
  ctx.fillText(`simulated cut · deepest ${(-S.zmin).toFixed(2)} ${u}` + (S.gouges.length ? ` · ${S.gouges.length} rapid gouges (red)` : " · no rapid gouges") +
    (S.aims ? (S.leftArea > 0 ? ` · uncut in pockets (blue) ${S.leftArea < 10 ? S.leftArea.toFixed(1) : Math.round(S.leftArea)} ${u}²` : " · pockets fully cleared") : ""), 10, 18);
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
let downAt = null;
cv.addEventListener("pointerdown", e => { downAt = ptrs.size === 1 ? [e.offsetX, e.offsetY, performance.now()] : null; });
const up = e => {
  ptrs.delete(e.pointerId); pinch0 = null;
  if (e.type !== "pointerup" || !downAt || ptrs.size) return;
  const [x0, y0, t0] = downAt; downAt = null;
  if (Math.hypot(e.offsetX - x0, e.offsetY - y0) > 5 || performance.now() - t0 > 600) return;   // a drag, not a click
  const i = stepAt(e.offsetX, e.offsetY);
  if (i >= 0) openStep(i);
};
function stepAt(px, py) {   // the step whose cut is under the screen point (the smallest one there), or -1
  if (scanOn || view.mode === "side" || !result?.ok) return -1;
  const wx = (px - view.ox) / view.s, wy = (view.oy - py) / view.s, pad = 4 / view.s;
  const hits = (result.step_boxes || []).filter(({ box: b }) => wx >= b[0] - pad && wx <= b[2] + pad && wy >= b[1] - pad && wy <= b[3] + pad)
    .sort((a, b) => (a.box[2] - a.box[0]) * (a.box[3] - a.box[1]) - (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]));
  return hits.length ? hits[0].step - 1 : -1;
}
cv.addEventListener("pointermove", e => {
  if (ptrs.size) return;
  const i = stepAt(e.offsetX, e.offsetY);
  cv.style.cursor = i >= 0 ? "pointer" : "";
  cv.title = i >= 0 ? `Step ${i + 1} · ${OPMAP[job.steps[i]?.op]?.name || ""}: click to open it` : "";
});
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
function showTab(tab) {   // narrow layouts: bring a pane to the front (wide ones show them all)
  const b = document.querySelector(`.nav button[data-tab="${tab}"]`);
  if (b && b.getAttribute("aria-selected") !== "true") b.click();
}



/* ---------- One file per bit (zip) ---------- */
// The job split where the bit changes: each run of steps on one bit is its own file, so a machine
// without tool changes (or a job you'd rather run in parts) gets one file to load per bit.
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zipFiles(files) {   // stored (no compression): [{name, data: Uint8Array}] -> Blob
  const enc = new TextEncoder(), parts = [], dir = [];
  let off = 0;
  const d = new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const f of files) {
    const nm = enc.encode(f.name), crc = crc32(f.data), n = f.data.length;
    const h = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0, 2], [8, 0, 2], [10, time, 2], [12, date, 2], [14, crc, 4], [18, n, 4], [22, n, 4], [26, nm.length, 2], [28, 0, 2]]
      .forEach(([o, v, z]) => z === 4 ? h.setUint32(o, v, true) : h.setUint16(o, v, true));
    parts.push(h.buffer, nm, f.data);
    const c = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0, 2], [10, 0, 2], [12, time, 2], [14, date, 2], [16, crc, 4], [20, n, 4], [24, n, 4], [28, nm.length, 2],
     [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, off, 4]].forEach(([o, v, z]) => z === 4 ? c.setUint32(o, v, true) : c.setUint16(o, v, true));
    dir.push(c.buffer, nm);
    off += 30 + nm.length + n;
  }
  const size = dir.reduce((a, b) => a + b.byteLength, 0), e = new DataView(new ArrayBuffer(22));
  [[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, files.length, 2], [10, files.length, 2], [12, size, 4], [16, off, 4], [20, 0, 2]]
    .forEach(([o, v, z]) => z === 4 ? e.setUint32(o, v, true) : e.setUint16(o, v, true));
  return new Blob([...parts, ...dir, e.buffer], { type: "application/zip" });
}
function perBit() {
  if (!api || !result?.ok || scanOn) return;
  worker.postMessage({ type: "split", job: JSON.stringify(job), post: job.post || "grbl" });
}
async function splitDone(r) {
  if (!r.ok) return OutputFolder.toast("Couldn't make the files: " + r.error);
  if (r.files.length < 2) return OutputFolder.toast("This job uses one bit: the .nc button saves it");
  const inc = r.files.flatMap(f => f.incomplete || []);
  if (!await exportOk("Save the files", r.files.map(f => f.gcode), inc)) return;
  const base = fileName("zip").replace(/\.zip$/, ""), enc = new TextEncoder();
  const files = r.files.map(f => ({ name: markIncomplete(`${base}_${f.part}-T${f.tool}-${slugify(f.tool_name, 14) || "bit"}.nc`, f.incomplete), data: enc.encode(f.gcode) }));
  download(markIncomplete(base + ".zip", inc), zipFiles(files), "application/zip");
}

/* ---------- Send to FluidNC ---------- */
// FluidNC takes files on its SD card at /upload (its web page does the same). The answer can't be
// read from another site's page, so the SD card's list is asked for afterwards to check.
async function sendFluid(over) {
  if (!over && !result?.ok) return;
  if (!over && !(await exportOk("Send it"))) return;
  const host = String(job.fluid_host || "").trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (!host) {
    if (scanOn) setScan(false);
    section = "setup"; renderJob(); showTab("job"); $('[data-path="fluid_host"]')?.focus();
    return OutputFolder.toast("Type the machine's address in Machine (FluidNC address), then Send");
  }
  const name = over ? over.name : scanOn ? scanName() : markIncomplete(fileName("nc")), text = over ? over.text : result.gcode;
  if (location.protocol === "https:") {   // an https page may not call a plain-http address on your network
    await download(name, text, "text/plain");
    window.open("http://" + host + "/", "_blank");
    return OutputFolder.toast(`This copy of the page is online (https), which can't reach the machine: ${name} is saved and FluidNC's page is open to upload it. Opened from the PC's file, Send goes straight to the machine.`);
  }
  const blob = new Blob([text], { type: "text/plain" }), fd = new FormData();
  fd.append("path", "/");
  fd.append(`/${name}S`, String(blob.size));
  fd.append("myfile[]", blob, `/${name}`);
  OutputFolder.toast(`Sending ${name} to ${host}…`);
  try {
    await fetch(`http://${host}/upload`, { method: "POST", body: fd, mode: "no-cors" });
  } catch (e) { return OutputFolder.toast(`Couldn't reach ${host} (${e.message}): is the machine on, and this computer on its network?`); }
  let seen = null;
  try {
    const l = await fetch(`http://${host}/upload?path=/`, { cache: "no-store" });
    seen = ((await l.json()).files || []).some(f => f.name === name);
  } catch (e) { /* the list can't be read from here: not confirmed */ }
  OutputFolder.toast(seen === false ? `Sent ${name}, but ${host}'s SD card doesn't list it: check the card is in`
    : `Sent ${name} to ${host}'s SD card${seen ? "" : " (the machine didn't confirm it; it should be in its file list)"}. Start it from the machine.`);
}

/* ---------- Resume after a stop ---------- */
// Asks where the job stopped, makes the resume file (resume.js), saves it, and sends it to
// FluidNC too when an address is set.
async function resumeJob() {
  const text = result?.ok && result.gcode ? result.gcode : scanOn ? scanFile?.text || "" : "";
  if (!text) return OutputFolder.toast("Nothing to resume: make the G-code first");
  if (!scanOn && !(await exportOk("Make the resume file"))) return;
  const spec = prompt("Resume from where it stopped:\n  a line number (1234)\n  a step (s3)\n  or FluidNC's progress (47.5%: from its screen or web page, backed up 20 lines)", "");
  if (spec == null || !spec.trim()) return;
  const w = Resume.where(text, spec);
  if (w.error) return OutputFolder.toast(w.error);
  const t = job.tools?.[String((job.steps.find(s => s.enabled) || {}).tool || 1)] || {};
  const base = (scanOn ? scanName() : fileName("nc")).replace(/\.(nc|gcode|ngc|tap|txt)$/i, "");
  const r = Resume.from(text, w.line, { name: job.name || base, plunge: scanOn ? 0 : +t.plunge || 0, spinup: +job.spinup || 3 });
  if (r.error) return OutputFolder.toast(r.error);
  const name = markIncomplete(`${base}_resume-L${r.line}.nc`);
  await download(name, r.text, "text/plain");
  const host = String(job.fluid_host || "").trim();
  if (host && location.protocol !== "https:") await sendFluid({ name, text: r.text });
  OutputFolder.toast(`Saved ${name}: ${r.info}. It pauses first: check the bit and zero, then resume.`);
}

/* ---------- Setup sheet ---------- */
// A page to print or keep by the machine: stock, zero, bits in order with their time, each step,
// the warnings, the cost, and the preview as it is now.
function setupSheet() {
  if (!result?.ok || scanOn) return;
  const u = UNIT("length"), times = result.step_times || [], tm = i => times.find(x => x.step === i)?.time_s || 0;
  const steps = job.steps.map((s, i) => ({ s, i: i + 1, op: OPMAP[s.op] })).filter(x => x.s.enabled && x.op);
  const order = [];
  steps.forEach(x => { const last = order[order.length - 1]; if (!last || last.tool !== +x.s.tool) order.push({ tool: +x.s.tool, steps: [x.i], t: tm(x.i) }); else { last.steps.push(x.i); last.t += tm(x.i); } });
  const total = result.time_s, rate = +job.shop_rate || 0, sc = +job.stock_cost || 0, cost = rate * total / 3600 + sc;
  const W = +job.stock_w, D = +job.stock_d, zero = job.zero || "front-left";
  const zx = zero === "centre" ? .5 : zero.endsWith("right") ? 1 : 0, zy = zero === "centre" ? .5 : zero.startsWith("back") ? 1 : 0;
  const k = W > 0 && D > 0 ? 160 / Math.max(W, D) : 0;
  const zsvg = k ? `<svg width="${W * k + 20}" height="${D * k + 20}" viewBox="-10 -10 ${W * k + 20} ${D * k + 20}"><rect width="${W * k}" height="${D * k}" fill="#f4e7c5" stroke="#555"/><circle cx="${zx * W * k}" cy="${(1 - zy) * D * k}" r="5" fill="#c00"/></svg>` : "";
  let img = ""; try { img = cv.toDataURL("image/png"); } catch (e) {}
  const nm = esc(job.name || stepWord(job.steps.find(s => s.enabled) || {}) || "job"), now = new Date().toLocaleString();
  const t = job.tools, row = n => t[n] ? `T${n} · ${esc(t[n].name)} · Ø${+(+t[n].diameter).toFixed(3)} ${u}${t[n].type === "vbit" ? " " + t[n].angle + "°" : ""} · ${t[n].rpm} rpm · F${t[n].feed}` : `T${n}`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Setup sheet: ${nm}</title><style>
body{font:14px system-ui,sans-serif;margin:24px;color:#111}h1{font-size:22px;margin:0 0 2px}h2{font-size:15px;margin:18px 0 6px;border-bottom:1px solid #999}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #bbb;padding:4px 6px;text-align:left;vertical-align:top}.r{text-align:right}
.muted{color:#666}.two{display:flex;gap:24px;align-items:flex-start;flex-wrap:wrap}img{max-width:420px;border:1px solid #bbb;background:#1a1a1a}
.warn{color:#8a5a00}@media print{button{display:none}}<\/style></head><body>
<button onclick="print()" style="float:right">Print</button><h1>${nm}</h1><div class="muted">Cheese Shop setup sheet · ${esc(now)} · ${esc(POSTSHORT[job.post] || job.post)} · ${u}</div>
<div class="two"><div><h2>Stock</h2><table>
<tr><th>Size</th><td>${W > 0 && D > 0 ? `${W} × ${D}${+job.stock_t > 0 ? " × " + job.stock_t : ""} ${u}` : "not set"}</td></tr>
<tr><th>Material</th><td>${esc(MATERIALS[job.material || "softwood"][0])}</td></tr>
<tr><th>Work zero</th><td>X0 Y0 at the ${esc(zero)} of the stock; Z0 on its top${job.probe_start && job.probe_start !== "none" ? ` (probed: ${esc(job.probe_start)})` : ""}</td></tr>
<tr><th>Tool changes</th><td>${job.tool_change === "probe Z" ? "pause, then probe Z on the touch plate" : "pause (M0): change the bit and set Z"}</td></tr>
</table>${zsvg ? `<div style="margin-top:8px">${zsvg}<div class="muted">red = work zero (front is at the bottom)</div></div>` : ""}</div>
${img ? `<div><h2>Preview</h2><img src="${img}" alt="toolpath preview"></div>` : ""}</div>
<h2>Bits, in the order they're used</h2><table><tr><th>#</th><th>Bit</th><th>Steps</th><th class="r">Time</th></tr>
${order.map((o, j) => `<tr><td>${j + 1}</td><td>${row(o.tool)}</td><td>${o.steps.join(", ")}</td><td class="r">${fmtTime(o.t)}</td></tr>`).join("")}</table>
<h2>Steps</h2><table><tr><th>#</th><th>Operation</th><th>Bit</th><th>Depth</th><th class="r">Time</th></tr>
${steps.map(x => `<tr><td>${x.i}</td><td>${esc(x.op.name)}</td><td>T${x.s.tool}</td><td>${esc(stepSummary(x.s, x.op))}</td><td class="r">${fmtTime(tm(x.i))}</td></tr>`).join("")}
<tr><th colspan="4">Total (with moves between steps)</th><th class="r">${fmtTime(total)}</th></tr></table>
${rate || sc ? `<h2>Cost</h2><table>${rate ? `<tr><th>Machine</th><td class="r">${(rate * total / 3600).toFixed(2)}</td><td class="muted">${fmtTime(total)} at ${rate}/hour</td></tr>` : ""}
${sc ? `<tr><th>Stock</th><td class="r">${sc.toFixed(2)}</td><td></td></tr>` : ""}<tr><th>Total</th><td class="r"><b>${cost.toFixed(2)}</b></td><td></td></tr></table>` : ""}
${(result.warnings || []).length || (result.step_errors || []).length ? `<h2>Check before cutting</h2><ul>${(result.step_errors || []).map(e => `<li class="warn">${esc(e.error)} (left out)</li>`).join("")}${result.warnings.map(w => `<li class="warn">${esc(w)}</li>`).join("")}</ul>` : ""}
${(result.notes || []).length ? `<h2>Notes</h2><ul>${result.notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
<p class="muted">Air-cut a new job first. Lines: ${result.lines}.</p></body></html>`;
  const w = window.open("", "_blank");
  if (w) { w.document.write(html); w.document.close(); }
  else download(fileName("html").replace(".html", "-sheet.html"), html, "text/html");
}

/* ---------- Templates ---------- */
// A list of steps to add in one go: a few built in, and your own (Save steps as template). Each
// step keeps the bit it was made with; adding it uses a tool of the job that matches, or adds one.
const TPL_KEY = "cheeseshop.templates.v1";
let myTpl = (() => { try { return JSON.parse(localStorage.getItem(TPL_KEY) || "{}") || {}; } catch (e) { return {}; } })();
const BUILT_TPL = {   // mm; bits from BITS
  "Cutting board (rounded, round-over edge)": [
    { op: "edge.profile", bit: "ball-1/4", params: { shape: "rounded rectangle", size_x: 300, size_y: 200, corner_r: 20, cx: 170, cy: 120, edge: "round-over", size: 6 } },
    { op: "profile.cut", bit: "flat-1/4", params: { shape: "rounded rectangle", size_x: 300, size_y: 200, corner_r: 20, cx: 170, cy: 120, through: true, tabs: 4 } }],
  "Coasters, 2 x 2 (recessed)": [
    { op: "pocket.shape", bit: "flat-1/4", params: { shape: "circle", diameter: 86, cx: 60, cy: 60, depth: 3, copies_x: 2, copies_y: 2, copy_gap: 30 } },
    { op: "profile.cut", bit: "flat-1/4", params: { shape: "circle", diameter: 100, cx: 60, cy: 60, through: true, tabs: 3, copies_x: 2, copies_y: 2, copy_gap: 16 } }],
  "Sign (recessed field, lettering, cut out)": [
    { op: "project.tray", bit: "flat-1/4", params: { kind: "sign blank", cx: 120, cy: 80, width: 220, height: 120, field_depth: 3, rim: 14 } },
    { op: "text.lettering", bit: "v60", params: { cx: 120, cy: 80 } }],
  "Box joint corner (board A + board B side by side)": [
    { op: "joint.cut", bit: "flat-1/4", params: { joint: "finger joint: board A", x: 20, y: 20, board_w: 100 } },
    { op: "joint.cut", bit: "flat-1/4", params: { joint: "finger joint: board B", x: 140, y: 20, board_w: 100 } }]};
function tplBox() {
  const mine = Object.keys(myTpl);
  return `<div class="tpl"><span class="l">Templates</span>
    <select class="tplpick" aria-label="Add a template's steps"><option value="">Add steps from a template…</option>
      <optgroup label="Built in">${Object.keys(BUILT_TPL).map(k => `<option value="b:${esc(k)}">${esc(k)}</option>`).join("")}</optgroup>
      ${mine.length ? `<optgroup label="Yours">${mine.map(k => `<option value="m:${esc(k)}">${esc(k)}</option>`).join("")}</optgroup>` : ""}</select>
    ${job.steps.length ? `<span class="tplrow"><input class="tplname" placeholder="name for these steps" aria-label="Template name"><button class="ib" data-act="tplsave" title="Keep this job's steps (and their bits) as a template">Save steps</button>
    ${mine.length ? `<button class="ib del" data-act="tpldel" title="Delete the template named in the box">Delete</button>` : ""}</span>` : ""}</div>`;
}
function tplTool(spec) {   // a tool of the job like this one, or a new one
  const close = (a, b) => Math.abs(a - b) < 1e-3 * Math.max(1, a);
  const have = toolNums().find(n => { const t = job.tools[n]; return (t.type || "flat") === (spec.type || "flat") && close(+t.diameter, +spec.diameter) && (spec.type !== "vbit" || +t.angle === +spec.angle); });
  if (have) return have;
  const n = nextTool();
  job.tools[n] = suggestFeeds({ ...newTool(n), ...spec });
  return n;
}
function tplAdd(key) {
  const before = snap(), built = key.startsWith("b:"), name = key.slice(2), list = built ? BUILT_TPL[name] : myTpl[name];
  if (!list) return;
  const k = IN() ? 1 / 25.4 : 1;
  for (const st of list) {
    if (!OPMAP[st.op]) continue;
    let spec = st.tool;
    if (st.bit) { const b = BITS.find(x => x[0] === st.bit); spec = { name: b[1], diameter: +(b[2] * k).toFixed(4), type: b[3], angle: b[4] || 0, center_cut: b[5] !== false }; }
    const params = structuredClone(st.params || {});
    if (built && IN()) convertParams(OPMAP[st.op], params, 1 / 25.4, 4);
    job.steps.push({ id: uid(), op: st.op, tool: tplTool(spec), enabled: true, params });
  }
  section = "ops"; pickerOpen = false; renderJob(); schedule();
  undoBar(`Added ${list.length} step${list.length > 1 ? "s" : ""} from "${name}"`, before);
}
function tplSave() {
  const name = ($(".tplname")?.value || "").trim() || `My steps ${Object.keys(myTpl).length + 1}`;
  myTpl[name] = job.steps.filter(s => OPMAP[s.op]).map(s => ({ op: s.op, params: structuredClone(s.params), tool: { ...(job.tools[s.tool] || {}) } }));
  try { localStorage.setItem(TPL_KEY, JSON.stringify(myTpl)); } catch (e) { return OutputFolder.toast("The browser wouldn't keep the template (storage full?)"); }
  renderJob(); OutputFolder.toast(`Saved "${name}": ${myTpl[name].length} steps (Templates list)`);
}
function tplDelete() {
  const name = ($(".tplname")?.value || "").trim();
  if (!myTpl[name]) return OutputFolder.toast(name ? `No template of yours is called "${name}"` : "Type the name of the template to delete in the box");
  const keep = myTpl[name]; delete myTpl[name];
  try { localStorage.setItem(TPL_KEY, JSON.stringify(myTpl)); } catch (e) {}
  renderJob(); undoBar(`Deleted the template "${name}"`, null);
  void keep;
}

boot();
