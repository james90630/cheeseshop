"""Build the new cheeseshop.html from the backup: new/changed Python modules, the bundled JS
engines, and the form support they need (long text, file and picture fields, long choice
lists as a drop-down, file loading, op icons). Re-runnable: always starts from the backup."""
import json
import os
import re
import sys

src, dst, py, eng = sys.argv[1:5]
s = open(src, encoding="utf-8").read()


def rep(a, b, count=1):
    global s
    assert s.count(a) == count, (a[:90], s.count(a))
    s = s.replace(a, b)


def pyblock(path, code):
    return f'<script type="text/x-python" data-path="cheeseshop/{path}">\n{code}</script>\n'


def set_py(path, code):
    """Replace an existing module's block, or add it before post/__init__.py."""
    global s
    m = re.search(r'<script type="text/x-python" data-path="cheeseshop/' + re.escape(path) + r'">\n.*?</script>\n', s, re.S)
    if m:
        s = s[:m.start()] + pyblock(path, code) + s[m.end():]
    else:
        anchor = '<script type="text/x-python" data-path="cheeseshop/post/__init__.py">'
        rep(anchor, pyblock(path, code) + anchor)


def read(*p):
    return open(os.path.join(*p), encoding="utf-8").read()


rep('__version__ = "0.1.0"', '__version__ = "0.8.0"')   # keep in step with CHANGELOG.md
# every module under src/cheeseshop replaces (or adds to) the base page's package
root = os.path.join(py, "cheeseshop")
for dirpath, _, names in sorted(os.walk(root)):
    for n in sorted(names):
        if n.endswith(".py"):
            rel = os.path.relpath(os.path.join(dirpath, n), root).replace(os.sep, "/")
            set_py(rel, read(dirpath, n))

# ---- engines, before Pyodide (ops read engine lists while the library loads) ----
blocks = []
for f in json.load(open(os.path.join(eng, "order.json"))):
    code = read(eng, f)
    assert "</script" not in code.lower(), f
    # inert text in the page (type text/x-engine): the worker runs it, the main thread doesn't
    blocks.append(f'<script type="text/x-engine" data-engine="{f}">\n{code}</script>\n')
rep('<script src="https://cdn.jsdelivr.net/npm/pyodide@0.29.5/pyodide.js"></script>',
    "".join(blocks) + '<script src="https://cdn.jsdelivr.net/npm/pyodide@0.29.5/pyodide.js"></script>')

# ---- form: long text, file / picture fields, long choice lists as a drop-down ----
rep('''    case "choice": return `<div class="f wide" ${tip}>${lab}${seg(path, "choice", spec.options.map(o => [o, o]), val)}</div>`;''',
    '''    case "choice":
      // a long list (phones, patterns) would be a wall of buttons: a drop-down instead
      if (spec.options.length > 8) return `<label class="f wide" ${tip}>${lab}<select ${d}>${spec.options.map(o => `<option${String(o) === String(val) ? " selected" : ""}>${esc(o)}</option>`).join("")}</select></label>`;
      return `<div class="f wide" ${tip}>${lab}${seg(path, "choice", spec.options.map(o => [o, o]), val)}</div>`;
    case "longtext": return `<label class="f wide" ${tip}>${lab}<textarea ${d} rows="5" spellcheck="false">${esc(val)}</textarea></label>`;
    case "file": case "image": {
      const has = val && typeof val === "object" && (val.text || val.data);
      const info = !has ? "none loaded" : spec.type === "image" ? `${esc(val.name || "picture")} · ${val.w} × ${val.h} px` : `${esc(val.name || "file")} · ${(val.text.length / 1024).toFixed(1)} KB`;
      return `<div class="f wide" ${tip}>${lab}<span class="filebox"><button type="button" class="ib" data-act="loadfile" data-path="${path}" data-type="${spec.type}" data-accept="${esc(spec.accept || (spec.type === "image" ? "image/*" : ""))}">${SVG('<path d="M4 15v5h16v-5M12 4v11M7 9l5-5 5 5"/>')}Load</button><span class="fname">${info}</span>${has ? `<button type="button" class="ib del" data-act="clearfile" data-path="${path}" title="Remove" aria-label="Remove">${SVG(IC.del)}</button>` : ""}</span></div>`;
    }''')
rep('''  else if (type !== "text" && type !== "choice" && type !== "points") v = raw === "" ? "" : parseFloat(raw);''',
    '''  else if (!["text", "longtext", "choice", "points"].includes(type)) v = raw === "" ? "" : parseFloat(raw);''')
rep('''  if (a === "en") S[i].enabled = !S[i].enabled;''',
    '''  if (a === "loadfile") { fileTarget = { path: t.dataset.path, type: t.dataset.type }; $("#paramfile").accept = t.dataset.accept || ""; $("#paramfile").click(); return; }
  if (a === "clearfile") setPath(t.dataset.path, "", "text", t);
  if (a === "en") S[i].enabled = !S[i].enabled;''')
rep('''$("#importer").addEventListener("change", async e => {''',
    '''// file and picture fields: a file is kept in the job as text; a picture as greyscale, at most
// IMG_MAX px on its longer side (transparency on white), base64 - so jobs export whole
const IMG_MAX = 600;
let fileTarget = null;
async function readParamFile(f, type) {
  if (type !== "image") return { name: f.name, text: await f.text() };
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
  catch (err) { alert(`Couldn't read ${f.name}: ${err.message}`); }
});
$("#importer").addEventListener("change", async e => {''')
rep('''<input type="file" id="importer" accept=".json,application/json" hidden>''',
    '''<input type="file" id="importer" accept=".json,application/json" hidden>
<input type="file" id="paramfile" hidden>''')
rep('''textarea{font:13px/1.4 var(--mono);resize:vertical;min-height:58px}''',
    '''textarea{font:13px/1.4 var(--mono);resize:vertical;min-height:58px}
.filebox{display:flex;align-items:center;gap:8px;min-width:0}
.filebox .fname{color:var(--muted);font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}''')
rep('''  "test.grid": '<path d="M4 4h16v16H4zM4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16"/>',
};''', '''  "test.grid": '<path d="M4 4h16v16H4zM4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16"/>',
  "drill.grid": '<circle cx="6" cy="6" r="1.8"/><circle cx="12" cy="6" r="1.8"/><circle cx="18" cy="6" r="1.8"/><circle cx="6" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="18" cy="12" r="1.8"/><circle cx="6" cy="18" r="1.8"/><circle cx="12" cy="18" r="1.8"/><circle cx="18" cy="18" r="1.8"/>',
  "stand.phone": '<rect x="8" y="2.5" width="8" height="14" rx="1.5" transform="rotate(12 12 10)"/><path d="M3 21h18M5 21l1.5-4h11l1.5 4"/>',
  "stand.landscape": '<rect x="2" y="6" width="7" height="13" rx="1"/><path d="M5 10v5"/><rect x="9" y="9" width="13" height="7" rx="1.5" transform="rotate(-8 9 16)"/><path d="M1 21h22"/>',
  "box.panels": '<path d="M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8"/>',
  "box.vmitre": '<path d="M3 7h18v10H3zM3 7l4 4h10l4-4M3 17l4-4h10l4 4M7 11v2M17 11v2"/>',
  "profile.shape": '<path d="M12 2.5l2.8 5.8 6.3.8-4.6 4.4 1.2 6.3L12 16.7l-5.7 3.1 1.2-6.3-4.6-4.4 6.3-.8z"/><circle cx="12" cy="12" r="1.8"/>',
  "marine.rudder_sensor": '<rect x="2.5" y="12" width="12" height="9" rx="1.5"/><circle cx="8.5" cy="9" r="2.2"/><path d="M8.5 9L20 5"/><circle cx="20" cy="5" r="1.4"/><path d="M5 21v-2M12 21v-2"/>',
  "relief.image": '<rect x="3" y="4" width="18" height="16" rx="1.5"/><path d="M3 17l5-5 4 4 3-3 6 6"/><circle cx="15.5" cy="9" r="1.6"/>',
  "vcarve.design": '<path d="M4 5l8 14 8-14"/><path d="M8.5 5L12 11.5 15.5 5" opacity=".5"/>',
  "vcarve.inlay": '<path d="M2 14h5l2.5 5h5L17 14h5"/><path d="M9.5 10L7 5h10l-2.5 5z"/><path d="M12 10v2" opacity=".5"/>',
  "frame.scroll": '<rect x="2.5" y="4.5" width="19" height="15" rx="1"/><rect x="6.5" y="8.5" width="11" height="7"/><circle cx="4.5" cy="6.5" r="1"/><circle cx="19.5" cy="6.5" r="1"/><circle cx="4.5" cy="17.5" r="1"/><circle cx="19.5" cy="17.5" r="1"/>',
};''')
# ---- round 2: conditional fields, re-render on drop-down change, adaptive rerun delay ----
rep('''    const fields = Object.entries(op.params).map(([k, spec]) => field(spec, k, s.params[k], `steps.${i}.params.${k}`)).join("");''',
    '''    const fields = Object.entries(op.params).filter(([, spec]) => shown(spec, s.params, op.params))
      .map(([k, spec]) => field(spec, k, s.params[k], `steps.${i}.params.${k}`)).join("");''')
rep('''// a row of buttons that sets job[path]; replaces every <select>''',
    '''// a field with "when": {other: [values]} only shows while each other field has one of those values
function shown(spec, vals, all) {
  return !spec.when || Object.entries(spec.when).every(([k, ok]) => {
    const v = vals[k] ?? all[k]?.default;
    return ok.some(o => String(o) === String(v));
  });
}

// a row of buttons that sets job[path]; replaces every <select>''')
rep('''  setPath(el.dataset.path, el.value, el.dataset.type, el);
  if (el.dataset.path.endsWith(".enabled"))''', '''  setPath(el.dataset.path, el.value, el.dataset.type, el);
  if (el.tagName === "SELECT") renderJob();   // other fields may show or hide with it
  if (el.dataset.path.endsWith(".enabled"))''')
rep('''function schedule() { save(); clearTimeout(timer); timer = setTimeout(run, 200); }
function run() {
  if (!api) return;
  try { result = JSON.parse(api.run_job_json(JSON.stringify(job), job.post || "grbl")); }
  catch (e) { result = { ok: false, error: String(e.message || e) }; }
  renderOutput();
}''', '''// rerun once typing pauses; after a slow run (a big relief or V-carve) wait longer, so the
// form stays responsive while you type
let lastRunMs = 0;
function schedule() { save(); clearTimeout(timer); timer = setTimeout(run, Math.min(1500, Math.max(200, 1.5 * lastRunMs))); }
function run() {
  if (!api) return;
  const t0 = performance.now();
  try { result = JSON.parse(api.run_job_json(JSON.stringify(job), job.post || "grbl")); }
  catch (e) { result = { ok: false, error: String(e.message || e) }; }
  lastRunMs = performance.now() - t0;
  renderOutput();
}''')

# ---- round 3: notes, work zero + stock size, speaker icon ----
rep("""  m.innerHTML = result.warnings.map(w => `<div class="warn">${esc(w)}</div>`).join("");""",
    """  m.innerHTML = (result.notes || []).map(n => `<div class="note">${esc(n)}</div>`).join("") +
    result.warnings.map(w => `<div class="warn">${esc(w)}</div>`).join("");""")
rep(""".msgs .warn{color:var(--gold)}""", """.msgs .warn{color:var(--gold)}
.msgs .note{color:var(--muted)}""")
rep("""        ${field({ type: "feed", label: "Rapid", help: "for time estimates" }, "", job.rapid_rate, "rapid_rate")}
      </div>`,""", """        ${field({ type: "feed", label: "Rapid", help: "for time estimates" }, "", job.rapid_rate, "rapid_rate")}
      </div>
      <div class="f wide" title="Where the machine's X0 Y0 is on the stock. Anything but front-left needs the stock size.">Work zero${seg("zero", "text", [["front-left", "Front-left"], ["centre", "Centre"], ["back-left", "Back-left"], ["front-right", "Front-right"], ["back-right", "Back-right"]], job.zero || "front-left")}</div>
      <div class="grid">
        ${field({ type: "length", label: "Stock width (X)", help: "for the work zero; 0 = not set" }, "", job.stock_w ?? 0, "stock_w")}
        ${field({ type: "length", label: "Stock depth (Y)" }, "", job.stock_d ?? 0, "stock_d")}
      </div>`,""")
rep("""  "frame.scroll": '""", """  "box.speaker": '<rect x="5" y="2.5" width="14" height="19" rx="1.5"/><circle cx="12" cy="9" r="3.5"/><circle cx="12" cy="9" r="1"/><circle cx="12" cy="17" r="1.8"/>',
  "frame.scroll": '""")

# ---- preview: fine curves no longer vanish when zoomed out ----
rep("""    for (let i = 1; i < sg.p.length; i++) {
      const p0 = sg.p[i - 1], p1 = sg.p[i], d = Math.min(1, Math.max(0, -Math.min(p0[2], p1[2]) / zr));
      ctx.strokeStyle = `rgba(${Math.round(156 + 90 * d)},${Math.round(114 + 110 * d)},${Math.round(36 + 102 * d)},${.45 + .55 * d})`;
      const [a0, b0] = proj(p0), [a1, b1] = proj(p1);
      if (Math.abs(a1 - a0) * view.s < .5 && Math.abs(b1 - b0) * view.s < .5) {
        if (view.mode === "top" && p0[2] >= -1e-6 && p1[2] < -1e-6) { ctx.beginPath(); ctx.arc(X(a1), Y(b1), 3, 0, 7); ctx.stroke(); }  // plunge from stock top: drill hole
        continue;
      }
      ctx.beginPath(); ctx.moveTo(X(a0), Y(b0)); ctx.lineTo(X(a1), Y(b1)); ctx.stroke();
    }""", """    // tiny segments (fine curves zoomed out) add up: draw from the last point drawn once the
    // path has moved half a pixel, instead of dropping every segment shorter than that
    let last = sg.p[0];
    for (let i = 1; i < sg.p.length; i++) {
      const p0 = last, p1 = sg.p[i], d = Math.min(1, Math.max(0, -Math.min(p0[2], p1[2]) / zr));
      const [a0, b0] = proj(p0), [a1, b1] = proj(p1);
      if (Math.abs(a1 - a0) * view.s < .5 && Math.abs(b1 - b0) * view.s < .5) {
        if (view.mode === "top" && sg.p[i - 1][2] >= -1e-6 && p1[2] < -1e-6) {  // plunge from stock top: drill hole
          ctx.strokeStyle = `rgba(${Math.round(156 + 90 * d)},${Math.round(114 + 110 * d)},${Math.round(36 + 102 * d)},${.45 + .55 * d})`;
          ctx.beginPath(); ctx.arc(X(a1), Y(b1), 3, 0, 7); ctx.stroke();
        }
        continue;
      }
      ctx.strokeStyle = `rgba(${Math.round(156 + 90 * d)},${Math.round(114 + 110 * d)},${Math.round(36 + 102 * d)},${.45 + .55 * d})`;
      ctx.beginPath(); ctx.moveTo(X(a0), Y(b0)); ctx.lineTo(X(a1), Y(b1)); ctx.stroke();
      last = p1;
    }""")
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "round4.py"), encoding="utf-8").read())
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "round5.py"), encoding="utf-8").read())
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "round6.py"), encoding="utf-8").read())
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "round7.py"), encoding="utf-8").read())
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "round8.py"), encoding="utf-8").read())
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "round9.py"), encoding="utf-8").read())
open(dst, "w", encoding="utf-8", newline="").write(s)
print("wrote", dst, len(s))
