# ---- round 7: the G-code scanner (adapters/gscan.js) in the page ----
# (exec'd by mk_html.py after round 6; `s` is the page, `rep` replaces exactly once)
# The header's scan button swaps the Job pane for the scanner: load any G-code file, see its
# problems and their fixes, check each bit's feeds and speeds. The Preview and G-code panes show
# the corrected file (changed lines highlighted). The scanner is JavaScript and runs in the same
# worker as the Python library, so it works before (or without) Python. tools/mk_scanner.py
# builds the scanner-only page from this one (SCAN_ONLY).

SCAN_ICON = '<svg viewBox="0 0 24 24"><path d="M4 6h9M4 10h6M4 14h4"/><circle cx="15.5" cy="14.5" r="4"/><path d="M18.5 17.5L22 21"/></svg>'

# header: the scan button; the file input
rep('''      <button class="ib" data-act="new" title="New job" aria-label="New job">''',
    f'''      <button class="ib" data-act="scan" id="scanbtn" title="Scan a G-code file: find and fix mistakes, check feeds and speeds" aria-label="Scan G-code">{SCAN_ICON}Scan</button>
      <button class="ib" data-act="new" title="New job" aria-label="New job">''')
rep('''<input type="file" id="paramfile" hidden>''', '''<input type="file" id="paramfile" hidden>
<input type="file" id="scanfile" accept=".nc,.gcode,.ngc,.tap,.cnc,.nc1,.txt,text/plain" hidden>''')

# the worker answers scan requests (no Python needed)
rep('''    } else if (m.type === "run") {''', '''    } else if (m.type === "scan") {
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
    } else if (m.type === "run") {''')
rep('''    if (queued) { queued = false; run(); } else setStatus("ready", "Ready");''',
    '''    if (queued) { queued = false; run(); } else setStatus(api || SCAN_ONLY ? "ready" : "loading", api || SCAN_ONLY ? "Ready" : "Loading Python");''')

# run(): the scanner while it is open
rep('''function run() {   // one run at a time; edits made meanwhile are run once it's back
  if (!api) return;
  if (busy) { queued = true; return; }''', '''function run() {   // one run at a time; edits made meanwhile are run once it's back
  if (scanOn) return runScan();
  if (!api) return;
  if (busy) { queued = true; return; }''')

# scanner state, the scan pane, its actions
rep('''let section = job.steps.length ? "ops" : "stock";''', '''let section = job.steps.length ? "ops" : "stock";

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
  scanFile = { name, text, lines: text.split("\\n").length };
  scanOpts.tools = {}; scanOpts.fs = {}; codeStart = 0; sim = null; view.userMoved = false;
  if (!scanOn) return setScan(true);
  renderJob(); run();
}
const scanName = () => (scanFile?.name || "file.nc").replace(/(\\.[^.]+)?$/, m => "-fixed" + (m || ".nc"));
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
      <div class="f wide" title="The controller that will run the file: what it accepts decides what is an error">Controller${seg("scan.post", "text", SCAN_POSTS, o.post)}</div>
      <div class="f wide" title="Where Z0 was set: the checks measure everything from the stock top">Z0 is on the${seg("scan.z0", "text", [["top", "Stock top"], ["bottom", "Spoilboard"]], o.z0)}</div>
      <div class="f wide" title="By hand: a router switched on by hand (no spindle checks)">Spindle${seg("scan.spindle", "text", [["gcode", "Run by the G-code (M3/S)"], ["manual", "Switched by hand"]], o.spindle)}</div>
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
     <div class="f wide" title="The material the file cuts: sets the chip load and depth advice">Material${seg("scan.material", "text", SCAN_MATERIALS, scanOpts.material)}</div>
     ${tools || `<div class="help">No cutting moves found.</div>`}
     <div class="help">Chip loads are the usual router figures for a rigid machine; the advice aims at the low end and stays under your top feed. Air-cut a new file first.</div>`;
}

// jump to a line of the corrected file in the G-code pane
function scanJump(n) {
  if (!result?.ok) return;
  const lines = result.gcode.split("\\n");
  if (n - 1 < codeStart || n - 1 >= codeStart + 6000) { codeStart = Math.max(0, n - 1000); showCode(lines); }
  const nav = $(".nav");
  if (nav && getComputedStyle(nav).display !== "none") nav.querySelector('button[data-tab="code"]')?.click();
  const el = $(`#gcode [data-l="${n}"]`);
  if (!el) return;
  el.scrollIntoView({ block: "center" });
  el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1600);
}''')

rep('''function renderJob() {
  const last = job.steps.length - 1;''', '''function renderJob() {
  if (scanOn) return renderScan();
  const last = job.steps.length - 1;''')

# scan.* paths edit the scanner's settings, not the job
rep('''function setPath(path, raw, type, el) {
  const keys = path.split(".");
  let o = job;''', '''function setPath(path, raw, type, el) {
  const keys = path.split(".");
  let o = job;
  if (keys[0] === "scan") { keys.shift(); o = scanOpts; }''')
rep('''function save() {
  try {''', '''function save() {
  try { localStorage.setItem(SCAN_KEY, JSON.stringify(Object.assign({}, scanOpts, { tools: {}, fs: {} }))); } catch (e) {}
  try {''')
rep('''const UNIT = t => ({ length:''', '''const UNIT = t => ({ mmv: "mm", mmf: "mm/min", length:''')

rep('''  if (a === "sec") { section = t.dataset.v; renderJob(); return; }''', '''  if (a === "sec") { section = t.dataset.v; renderJob(); return; }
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
  }''')
rep('''$("#pane-job").addEventListener("click", onAct);''', '''$("#pane-job").addEventListener("click", onAct);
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
  if (!f || /\\.(json|svg|dxf|png|jpe?g|gif|webp)$/i.test(f.name)) return;
  e.preventDefault();
  loadScan(f.name, await f.text());
});''')

# output pane: scan messages, changed lines highlighted, a window of the file around a jump
rep('''function renderOutput() {
  const m = $("#msgs"), st = $("#stats"), g = $("#gcode");''', '''function renderOutput() { renderOutput0(); if (scanOn) renderScanRes(); }
function renderOutput0() {
  const m = $("#msgs"), st = $("#stats"), g = $("#gcode");''')
rep('''    const empty = !job.steps.some(s => s.enabled);
    m.innerHTML = empty ? `<div style="color:var(--muted)">Add an operation to start.</div>` : `<div class="err">${esc(result.error)}</div>`;''',
    '''    const empty = scanOn ? !scanFile || !result.error : !job.steps.some(s => s.enabled);
    m.innerHTML = empty ? `<div style="color:var(--muted)">${scanOn ? (scanFile ? "" : "Load a G-code file to scan it.") : "Add an operation to start."}</div>` : `<div class="err">${esc(result.error)}</div>`;''')
rep('''  const lines = result.gcode.split("\\n");
  const shown = lines.length > 6000 ? lines.slice(0, 6000).concat([`(… ${lines.length - 6000} more lines in the download)`]) : lines;
  g.innerHTML = shown.map(l => l.startsWith("(") || l === "%" ? `<span class="c">${esc(l)}</span>` : l.startsWith("M0") ? `<span class="w">${esc(l)}</span>` : esc(l)).join("\\n");''',
    '''  showCode(result.gcode.split("\\n"));''')
rep('''$("#dl").addEventListener("click", () => result?.ok && download(slug() + ".nc", result.gcode, "text/plain"));''',
    '''// the G-code pane shows 6000 lines at a time (from codeStart); scanned files mark the lines the fixes changed
function showCode(lines) {
  const g = $("#gcode"), N = 6000, chg = scanOn && result.scan ? new Set(result.scan.changed) : null;
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  const a = lines.length > N ? Math.min(codeStart, lines.length - N) : 0, b = Math.min(lines.length, a + N);
  const fmt = l => l.startsWith("(") || l === "%" ? `<span class="c">${esc(l)}</span>` : l.startsWith("M0") ? `<span class="w">${esc(l)}</span>` : esc(l);
  const out = a > 0 ? [`<span class="c">(… ${a} lines above)</span>`] : [];
  for (let k = a; k < b; k++) out.push(chg ? `<span data-l="${k + 1}"${chg.has(k) ? ' class="chg"' : ""}>${fmt(lines[k])}</span>` : fmt(lines[k]));
  if (b < lines.length) out.push(`<span class="c">(… ${lines.length - b} more lines in the download)</span>`);
  g.innerHTML = out.join("\\n");
}
$("#dl").addEventListener("click", () => result?.ok && (scanOn ? scanSave() : download(slug() + ".nc", result.gcode, "text/plain")));''')

# preview: the scanner works in mm; no stock outline (the file's XY zero isn't known), its thickness only
s = s.replace('ctx.fillText(`grid ${+st.toPrecision(3)} ${job.units}`', 'ctx.fillText(`grid ${+st.toPrecision(3)} ${scanOn ? "mm" : job.units}`')
s = s.replace('deepest ${(-S.zmin).toFixed(2)} ${job.units}`', 'deepest ${(-S.zmin).toFixed(2)} ${scanOn ? "mm" : job.units}`')
rep('''function stockRect() {
  const w = +job.stock_w, d = +job.stock_d;''', '''function stockRect() {
  if (scanOn) return null;
  const w = +job.stock_w, d = +job.stock_d;''')
rep('''  const a = view.mode !== "side" ? [0, 1] : [0, 2], sr = stockRect(), t = +job.stock_t || 0;''',
    '''  const a = view.mode !== "side" ? [0, 1] : [0, 2], sr = stockRect(), t = +(scanOn ? scanOpts.stock_t : job.stock_t) || 0;''')
rep('''  const sr = stockRect(), t = +job.stock_t || 0;''', '''  const sr = stockRect(), t = +(scanOn ? scanOpts.stock_t : job.stock_t) || 0;''')

# the scanner-only page boots without Python
rep('''async function boot() {
  const files = pyFiles();''', '''function bootScanOnly() {
  try {
    const src = "postMessage({ type: 'alive' });\\n" + engineCode() + "\\n" + cheeseHost.toString() +
      "\\nconst host = cheeseHost((m, t) => postMessage(m, t || []));\\nself.onmessage = e => host(e.data);";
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
  const files = pyFiles();''')

rep('''.filebox .fname{''', '''.scanhead{display:flex;align-items:center;gap:8px;margin-bottom:8px}
.scanintro{margin:0 0 8px}
.scanfile{margin:0 0 8px}
.scansum{border:1px solid var(--line);border-radius:6px;padding:8px 10px;margin:4px 0 10px;display:grid;gap:4px;font-size:13px}
.scansum .big{font:600 19px/1.1 var(--label);letter-spacing:.02em}
.scansum.e{border-color:rgba(229,72,77,.55)} .scansum.e .big{color:var(--stop)}
.scansum.w .big{color:var(--gold)}
.scansum.ok{border-color:rgba(46,204,143,.5)} .scansum.ok .big{color:var(--run)}
.scansum .acts{flex-wrap:wrap;margin-top:2px}
.iss{border-left:3px solid #333;padding:3px 0 6px 8px;margin:3px 0 7px}
.iss.error{border-color:var(--stop)} .iss.warn{border-color:var(--gold)} .iss.info{border-color:#444}
.iss.done .t{color:var(--muted)}
.iss-h{display:flex;align-items:center;gap:6px;min-width:0}
.iss-h .sev{font:600 11px var(--label);letter-spacing:.06em;text-transform:uppercase;color:var(--muted);min-width:52px}
.iss.error .sev{color:var(--stop)} .iss.warn .sev{color:var(--gold)}
.iss-h .t{flex:1;min-width:0;font-weight:500;font-size:13.5px}
.iss-h .cnt{color:var(--muted);font:12px var(--mono)}
.iss-h .fixb{height:24px}
.iss-b{font-size:12.5px;color:var(--muted);margin-top:2px}
.iss-b .x{color:#b5b5b5}
.ln{display:flex;flex-wrap:wrap;gap:3px;margin-top:4px}
.lnk{background:none;border:1px solid #262626;border-radius:3px;color:var(--gold);font:11.5px/1.5 var(--mono);padding:0 5px;cursor:pointer}
.lnk:hover{border-color:var(--line-strong);color:var(--gold-hi)}
.fx{margin-top:3px} .fx b{color:var(--stop);font-weight:500}
.fs{border:1px solid var(--line);border-radius:6px;padding:8px;margin:6px 0 8px}
.fs-h{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.fs-h .tn{font:600 16px var(--label);color:var(--gold);min-width:26px}
.fs-h label{display:flex;align-items:center;gap:3px;font-size:11.5px;color:var(--muted)}
.fs-h input{width:62px}
.fs-h .seg.pick{flex:1;margin:0;min-width:150px}
.fs-src{font-size:11.5px;color:var(--muted);margin:4px 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fstw{overflow-x:auto}
.fst{border-collapse:collapse;width:100%;font:12px var(--mono);font-variant-numeric:tabular-nums}
.fst th{font:600 11px var(--label);color:var(--muted);text-align:right;padding:2px 5px;letter-spacing:.03em}
.fst td{text-align:right;padding:3px 5px;border-top:1px solid #1c1c1c;white-space:nowrap}
.fst td:first-child,.fst th:first-child{text-align:left;font-family:var(--ui);color:var(--muted)}
.fst td.warn{color:var(--stop)} .fst td.ok{color:var(--run)}
.fst small{color:var(--muted)}
.verdict{font-size:12.5px;margin:5px 0 3px} .verdict.warn{color:var(--stop)} .verdict.ok{color:var(--run)} .verdict.info{color:var(--muted)}
.scanset{margin-top:14px;border-top:1px solid var(--line);padding-top:8px}
.scanset summary{cursor:pointer;font:600 14px var(--label);letter-spacing:.04em;text-transform:uppercase;color:var(--gold);margin-bottom:6px}
#scanbtn.on{color:var(--gold-hi);border-color:var(--line-strong);background:rgba(214,170,74,.15)}
pre.g .chg{background:rgba(214,170,74,.13);color:var(--gold-hi)}
pre.g .flash{outline:1px solid var(--gold-hi);background:rgba(214,170,74,.3)}
.filebox .fname{''')
