# ---- round 4: autosave, tool types + feeds, job stock thickness, simulated-cut preview ----
# (exec'd by mk_html.py after the earlier rounds; `s` is the page, `rep` replaces exactly once)

# autosave: the job lives in this browser until you start a new one
rep('''// every page load starts with an empty job; use Export/Import to keep work
const blankJob = (post = "grbl") => ({ name: "Untitled job", units: "mm", post, direction: "climb", safe_z: 5, clearance: 1, rapid_rate: 3000,
  tools: { "1": { name: "1/4 flat end mill", diameter: 6.35, rpm: 18000, center_cut: true } }, steps: [] });''',
    '''// the job is kept in this browser (autosave) and comes back on the next visit; Export/Import
// moves it between browsers
const blankJob = (post = "grbl") => ({ name: "Untitled job", units: "mm", post, direction: "climb", safe_z: 5, clearance: 1, rapid_rate: 3000,
  tools: { "1": { name: "1/4 flat end mill", diameter: 6.35, rpm: 18000, center_cut: true, type: "flat", angle: 0, feed: 1000, plunge: 300 } }, steps: [] });
const SAVE_KEY = "cheeseshop.job.v1";
let saveFailed = false;
function restoreJob() {
  try { const j = JSON.parse(localStorage.getItem(SAVE_KEY) || "null"); return j && Array.isArray(j.steps) && j.tools ? j : null; }
  catch (e) { return null; }
}''')
rep('''let job = normalize(blankJob());''', '''let job = normalize(restoreJob() || blankJob());''')
rep('''function save() {}''', '''function save() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(job)); saveFailed = false; }
  catch (e) { saveFailed = true; }   // storage off or full (a big picture): shown in the output pane
}''')
rep('''  m.innerHTML = (result.notes || []).map(n => `<div class="note">${esc(n)}</div>`).join("") +''',
    '''  m.innerHTML = (saveFailed ? `<div class="warn">This job is too big for the browser to keep (or storage is off) - use Export to save it.</div>` : "") +
    (result.notes || []).map(n => `<div class="note">${esc(n)}</div>`).join("") +''')

# tools: type, V angle, feed, plunge (second row per tool)
rep('''      <button class="ib del" data-act="deltool" data-n="${n}" title="Delete T${n}" aria-label="Delete T${n}">${SVG(IC.del)}</button></div>`;
  }).join("");''', '''      <button class="ib del" data-act="deltool" data-n="${n}" title="Delete T${n}" aria-label="Delete T${n}">${SVG(IC.del)}</button></div>
      <div class="tool2"><span></span>${seg(`tools.${n}.type`, "text", [["flat", "Flat"], ["ball", "Ball"], ["vbit", "V-bit"], ["drill", "Drill"]], t.type || "flat")}
      ${(t.type || "flat") === "vbit" ? `<label title="Included angle">∠<input type="number" step="any" min="1" max="179" data-path="tools.${n}.angle" data-type="number" value="${t.angle || ""}" placeholder="60" aria-label="T${n} angle"></label>` : "<span></span>"}
      <label title="Feed, used by operations whose feed is 0">F<input type="number" step="any" min="1" data-path="tools.${n}.feed" data-type="number" value="${t.feed ?? 1000}" aria-label="T${n} feed"></label>
      <label title="Plunge feed, used by operations whose plunge is 0">Fz<input type="number" step="any" min="1" data-path="tools.${n}.plunge" data-type="number" value="${t.plunge ?? 300}" aria-label="T${n} plunge"></label></div>`;
  }).join("");''')
rep('''  if (a === "addtool") { const n = Math.max(0, ...Object.keys(job.tools).map(Number)) + 1; job.tools[n] = { name: `Tool ${n}`, diameter: 3.175, rpm: 18000 }; }''',
    '''  if (a === "addtool") { const n = Math.max(0, ...Object.keys(job.tools).map(Number)) + 1; job.tools[n] = { name: `Tool ${n}`, diameter: 3.175, rpm: 18000, type: "flat", angle: 0, feed: 1000, plunge: 300 }; }''')
rep('''.tool .tn{font:600 15px var(--label);color:var(--gold)}''', '''.tool .tn{font:600 15px var(--label);color:var(--gold)}
.tool2{display:grid;grid-template-columns:30px auto 64px 84px 84px;gap:4px;align-items:center;margin:-1px 0 6px;font-size:11px;color:var(--muted)}
.tool2 label{display:flex;align-items:center;gap:3px}
.tool2 .seg button{padding:2px 6px;font-size:11.5px}''')

# job-wide stock thickness: fills each op's own thickness (those fields then hide)
rep('''        ${field({ type: "length", label: "Stock depth (Y)" }, "", job.stock_d ?? 0, "stock_d")}''',
    '''        ${field({ type: "length", label: "Stock depth (Y)" }, "", job.stock_d ?? 0, "stock_d")}
        ${field({ type: "length", label: "Stock thickness", help: "used by every operation that asks for one; 0 = each sets its own" }, "", job.stock_t ?? 0, "stock_t")}''')
rep('''  return !spec.when || Object.entries(spec.when).every(([k, ok]) => {''', '''  if (spec.stock && +job.stock_t > 0) return false;   // Setup's stock thickness is used
  return !spec.when || Object.entries(spec.when).every(([k, ok]) => {''')

# simulated cut: a third preview mode
rep('''<button data-v="top" aria-pressed="true">Top</button><button data-v="side" aria-pressed="false">Side</button>''',
    '''<button data-v="top" aria-pressed="true">Top</button><button data-v="side" aria-pressed="false">Side</button><button data-v="sim" aria-pressed="false" title="Simulated cut: the toolpaths replayed on a block, each with its tool's shape; red = a rapid through uncut material">Sim</button>''')
s = s.replace('view.mode === "top"', 'view.mode !== "side"')   # Sim is a top view too
rep('''  const zmin = result.bounds.min[2], zr = Math.max(1e-6, 0 - zmin);''', '''  if (view.mode === "sim") return drawSim(r);
  const zmin = result.bounds.min[2], zr = Math.max(1e-6, 0 - zmin);''')
rep('''// pan / zoom: mouse wheel, drag, pinch''', '''// ---- simulated cut: every feed stamped into a heightmap with its tool's shape ----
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
    for (let k = 1; k < p.length; k++) {
      const a = p[k - 1], c = p[k];
      if (a[0] == null || c[0] == null) continue;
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
  ctx.fillText(`simulated cut · deepest ${(-S.zmin).toFixed(2)} ${job.units}` + (S.gouges.length ? ` · ${S.gouges.length} rapid gouges (red)` : " · no rapid gouges"), 10, 18);
}

// pan / zoom: mouse wheel, drag, pinch''')
