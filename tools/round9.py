# ---- round 9: fonts for the Lettering op ----
# (exec'd by mk_html.py after round 8; `s` is the page, `rep` replaces exactly once)
# A font field (schema type "font") opens a picker: about 2,000 open-licensed families from
# github.com/google/fonts (the list is fonts/catalog.json, embedded here; the font files are
# fetched the first time a job uses one), the single-line engraving fonts (Hershey, EMS), and
# fonts you load yourself (TTF, OTF, WOFF). Fetched and loaded fonts are kept in this browser
# (IndexedDB), so a font used once keeps working offline. Before each run the page hands the
# worker the font files the job needs, and asks it to load HarfBuzz (the shaping library, from
# the CDN like Pyodide) when an outline font is used.
import json as _json

_cat = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "fonts", "catalog.json"), encoding="utf-8").read().strip()
_json.loads(_cat)   # it must be good JSON
_cat = _cat.replace("</", "<\\/")

FONT_ICON = '<path d="M3 19L8.5 5h1L15 19M5.2 14h7.6"/><path d="M15.5 12.5c1-1.4 2.4-2 3.7-1.6 1.2.4 1.5 1.6 1.3 3.1L20 19M20.4 15.2c-2.4-.4-4.6.2-4.7 2-.1 1.4 1.4 2.1 2.8 1.6 1.2-.4 1.8-1.4 1.9-2.7"/>'

# the catalogue, beside the page's other data
rep('''<input type="file" id="paramfile" hidden>''', f'''<input type="file" id="paramfile" hidden>
<input type="file" id="fontfile" accept=".ttf,.otf,.woff,.woff2,.ttc,font/ttf,font/otf,font/woff,font/woff2" hidden>
<script type="application/json" id="fontcat">{_cat}</script>''')

# the op's icon
rep('''  "vcarve.inlay": '<path d="M2 14h5''', '''  "text.lettering": '<path d="M3 17c2.5 0 3.5-3 4.5-6.5S9.8 4 11.5 4c1.4 0 1.9 1.4 1.2 3.2C11.8 9.6 9 11.3 6.2 11.6"/><path d="M12 17c1.2-2.6 2.6-4.7 4-4.7 1 0 1.2 1 .7 2.3-.5 1.4-.3 2.4.9 2.4 1.4 0 2.6-1.3 3.4-2.7"/><path d="M3 20.5h18" opacity=".5"/>',
  "vcarve.inlay": '<path d="M2 14h5''')

# styles
rep('''.filebox .fname{''', '''.fontname{font-size:17px!important;color:var(--text)!important;line-height:1.2}
.fp-back{position:fixed;inset:0;z-index:50;background:rgba(0,0,0,.62);display:flex;align-items:center;justify-content:center;padding:16px}
.fp-back[hidden]{display:none}
.fp{background:var(--panel);border:1px solid var(--line-strong);border-radius:8px;width:min(760px,100%);height:min(88vh,900px);display:flex;flex-direction:column;min-height:0}
.fp-head{display:flex;gap:8px;align-items:center;padding:10px 10px 6px}
.fp-head input{flex:1;min-width:0;height:32px}
.fp-tabs{display:flex;gap:6px;padding:0 10px 6px;flex-wrap:wrap}
.fp-filt{display:flex;gap:6px;padding:0 10px 8px;flex-wrap:wrap;align-items:center;border-bottom:1px solid var(--line)}
.fp-filt select,.fp-filt input{height:28px;font-size:13px}
.fp-filt input{flex:1;min-width:120px}
.fp-list{flex:1;overflow:auto;padding:4px 6px;min-height:0}
.fp-row{display:grid;grid-template-columns:1fr auto;gap:0 10px;width:100%;text-align:left;background:none;border:1px solid transparent;border-radius:6px;color:var(--text);padding:6px 8px;cursor:pointer;content-visibility:auto;contain-intrinsic-size:auto 76px}
.fp-row:hover{border-color:var(--line-strong);background:rgba(214,170,74,.06)}
.fp-row.cur{border-color:var(--gold)}
.fp-row .n{font:600 13px var(--label);letter-spacing:.03em;color:var(--gold)}
.fp-row .m{font-size:11.5px;color:var(--muted);text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fp-row .pv{grid-column:1/3;font-size:34px;line-height:1.35;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-height:46px}
.fp-row .pv svg{height:40px;width:auto;max-width:100%;stroke:currentColor;fill:none;stroke-width:1.4;vector-effect:non-scaling-stroke;overflow:visible}
.fp-row .x{grid-column:2;grid-row:1}
.fp-foot{border-top:1px solid var(--line);padding:6px 10px;font-size:11.5px;color:var(--muted);display:flex;gap:10px;align-items:center;justify-content:space-between}
.fp-empty{color:var(--muted);padding:20px 10px;font-size:13px}
@container (max-width:599px){ .fp-back{padding:0} .fp{height:100%;border-radius:0} .fp-row .pv{font-size:28px} }
.filebox .fname{''')

# the font field: a button with the font's name, shown in that font where the browser can
rep('''    case "points": return `<label class="f wide" ${tip}>${lab}<textarea ${d} rows="2"''',
    f'''    case "font": {{
      const f = fontValue(val);
      return `<div class="f wide" ${{tip}}>${{lab}}<span class="filebox"><button type="button" class="ib" data-act="pickfont" data-path="${{path}}">${{SVG('{FONT_ICON}')}}Choose</button><span class="fname fontname" style="${{fontCss(f, fontLabel(f))}}">${{esc(fontLabel(f))}}</span></span></div>`;
    }}
    case "points": return `<label class="f wide" ${{tip}}>${{lab}}<textarea ${{d}} rows="2"''')

# a picked font is stored as it is (an object), not parsed as a number
rep('''  else if (!["text", "longtext", "choice", "points"].includes(type)) v = raw === "" ? "" : parseFloat(raw);''',
    '''  else if (!["text", "longtext", "choice", "points", "font"].includes(type)) v = raw === "" ? "" : parseFloat(raw);''')

# the Choose button
rep('''  if (a === "loadfile") { fileTarget''', '''  if (a === "pickfont") return FontPicker.open(t.dataset.path);
  if (a === "loadfile") { fileTarget''')

# the worker takes the fonts a run needs (and HarfBuzz) before it runs the job
rep('''      try { r = JSON.parse(api.run_job_json(m.job, m.post)); }''',
    '''      if (typeof CSFonts !== "undefined") {
        for (const [k, b] of m.fonts || []) CSFonts.put(k, b);
        if (m.hb && !CSFonts.hbReady()) try { await CSFonts.loadHB(); } catch (e) { /* the op says it isn't loaded */ }
      }
      try { r = JSON.parse(api.run_job_json(m.job, m.post)); }''')

# run(): fetch the job's fonts first, then send them with the job
rep('''  setStatus("loading", "Working…");
  worker.postMessage({ type: "run", id: runId, job: JSON.stringify(job), post: job.post || "grbl" });''',
    '''  setStatus("loading", "Working…");
  const id = runId, text = JSON.stringify(job), post = job.post || "grbl";
  jobFonts(job).catch(() => ({})).then(extra => worker.postMessage({ type: "run", id, job: text, post, ...extra }));''')

# the font library on the page
rep('''let timer = 0;
// rerun once typing pauses''', r'''/* ---------- Fonts (Lettering) ---------- */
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
// rerun once typing pauses''')
