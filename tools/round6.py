# ---- round 6: stock is the first step of the flow; deleting a step needs no confirmation ----
# (exec'd by mk_html.py after round 5; `s` is the page, `rep` replaces exactly once)

# the ✕ on a step deletes it at once (Reset / Duplicate / New job are unchanged)
rep('''  if (a === "del" && !confirm(`Delete step ${i + 1}?`)) return;
''', '')

# Job pane flow: 1 Stock -> 2 Tools -> 3 Operations, machine settings behind the gear.
# A job with no steps opens on Stock; one with steps opens on Operations.
rep('''let section = "ops";''', '''let section = job.steps.length ? "ops" : "stock";''')
rep('''  const tabs = [["setup", "Setup", IC.gear], ["tools", `Tools ${Object.keys(job.tools).length}`, '<path d="M9 3h6v4l-1 1v9l-2 4-2-4V8L9 7z"/>'], ["ops", `Operations ${job.steps.length}`, '<path d="M4 6h16M4 12h16M4 18h10"/>']];''',
    '''  const stockSet = +job.stock_w > 0 && +job.stock_d > 0;
  const tabs = [["stock", "1 Stock", '<path d="M3 8l9-4 9 4-9 4zM3 8v8l9 4 9-4V8M12 12v8"/>'],
                ["tools", `2 Tools ${Object.keys(job.tools).length}`, '<path d="M9 3h6v4l-1 1v9l-2 4-2-4V8L9 7z"/>'],
                ["ops", `3 Operations ${job.steps.length}`, '<path d="M4 6h16M4 12h16M4 18h10"/>'],
                ["setup", "Machine", IC.gear]];
  const next = (k, lab) => `<button class="ib solid wide-btn" data-act="sec" data-v="${k}">${lab} →</button>`;''')
rep('''    setup: `
      <div class="f wide">Machine${seg("post", "text", POSTS.map(p => [p.name, POSTSHORT[p.name] || p.label]), job.post)}</div>''',
    '''    stock: `
      <div class="desc help" style="margin:0 0 8px">The block you are cutting. Its size places the work zero, draws the
        stock in the preview and warns when a cut runs off it; its thickness fills every operation that asks for one.</div>
      <label class="f wide">Job name<input data-path="name" data-type="text" value="${esc(job.name || "")}"></label>
      <div class="grid" style="margin-top:6px">
        ${field({ type: "length", label: "Width (X)", help: "0 = not set" }, "", job.stock_w ?? 0, "stock_w")}
        ${field({ type: "length", label: "Depth (Y)", help: "0 = not set" }, "", job.stock_d ?? 0, "stock_d")}
        ${field({ type: "length", label: "Thickness", help: "used by every operation that asks for one; 0 = each sets its own" }, "", job.stock_t ?? 0, "stock_t")}
      </div>
      <div class="f wide" title="Where the machine's X0 Y0 is on the stock. Anything but front-left needs the width and depth.">Work zero${seg("zero", "text", [["front-left", "Front-left"], ["centre", "Centre"], ["back-left", "Back-left"], ["front-right", "Front-right"], ["back-right", "Back-right"]], job.zero || "front-left")}</div>
      <div class="help">Z0 = the top of the stock.</div>
      ${next("tools", "Next: tools")}`,
    setup: `
      <div class="f wide">Machine${seg("post", "text", POSTS.map(p => [p.name, POSTSHORT[p.name] || p.label]), job.post)}</div>''')
rep('''      <label class="f wide">Job name<input data-path="name" data-type="text" value="${esc(job.name || "")}"></label>
      <div class="grid" style="margin-top:6px">
        ${field({ type: "length", label: "Safe Z" }, "", job.safe_z, "safe_z")}''', '''      <div class="grid" style="margin-top:6px">
        ${field({ type: "length", label: "Safe Z" }, "", job.safe_z, "safe_z")}''')
rep('''      </div>
      <div class="f wide" title="Where the machine's X0 Y0 is on the stock. Anything but front-left needs the stock size.">Work zero${seg("zero", "text", [["front-left", "Front-left"], ["centre", "Centre"], ["back-left", "Back-left"], ["front-right", "Front-right"], ["back-right", "Back-right"]], job.zero || "front-left")}</div>
      <div class="grid">
        ${field({ type: "length", label: "Stock width (X)", help: "for the work zero; 0 = not set" }, "", job.stock_w ?? 0, "stock_w")}
        ${field({ type: "length", label: "Stock depth (Y)" }, "", job.stock_d ?? 0, "stock_d")}
        ${field({ type: "length", label: "Stock thickness", help: "used by every operation that asks for one; 0 = each sets its own" }, "", job.stock_t ?? 0, "stock_t")}
      </div>`,''', '''      </div>`,''')
rep('''      <button class="ib wide-btn" data-act="addtool">${SVG(IC.plus)}Add tool</button>`,''',
    '''      <button class="ib wide-btn" data-act="addtool">${SVG(IC.plus)}Add tool</button>
      ${next("ops", "Next: operations")}`,''')
rep('''      <div class="steps">${steps || `<div class="empty">Tap an operation above.</div>`}</div>`,''',
    '''      ${stockSet ? "" : `<div class="help" style="display:flex;align-items:center;gap:8px;margin-bottom:6px">No stock size yet: set it to see the block in the preview and catch cuts that run off it. <button class="ib" data-act="sec" data-v="stock">Stock</button></div>`}
      <div class="steps">${steps || `<div class="empty">Tap an operation above.</div>`}</div>`,''')
rep('''    job = normalize(blankJob(job.post || "grbl"));
    open.clear();''', '''    job = normalize(blankJob(job.post || "grbl"));
    open.clear();
    section = "stock";''')
# an imported job opens where it makes sense too
rep('''  try { job = normalize(JSON.parse(await f.text())); open.clear(); renderJob(); schedule(); }''',
    '''  try { job = normalize(JSON.parse(await f.text())); open.clear(); section = job.steps.length ? "ops" : "stock"; renderJob(); schedule(); }''')
# an op's own stock-thickness field, when Stock sets it, says where the value comes from
rep('''field(Object.assign({}, spec, { label: spec.label + " (Setup)", help: "the job's stock thickness, shared with Setup and every operation that uses one" })''',
    '''field(Object.assign({}, spec, { label: spec.label + " (Stock)", help: "the job's stock thickness, shared with the Stock step and every operation that uses one" })''')
# units: inch jobs read every number, defaults included, as inches
rep('''<div class="f wide">Units${seg("units",''', '''<div class="f wide" title="inches: every number, including the defaults, is read as inches; check each field">Units${seg("units",''')

# four tabs: the gear (machine settings) is a small icon button after the three steps
rep('''.menu{display:grid;grid-template-columns:repeat(3,1fr);gap:4px;margin-bottom:10px}''',
    '''.menu{display:grid;grid-template-columns:repeat(3,1fr) 40px;gap:4px;margin-bottom:10px}''')
rep('''    <div class="menu">${tabs.map(([k, lab, ic]) => `<button class="ib ${section === k ? "on" : ""}" data-act="sec" data-v="${k}">${SVG(ic)}${lab}</button>`).join("")}</div>''',
    '''    <div class="menu">${tabs.map(([k, lab, ic]) => `<button class="ib ${section === k ? "on" : ""}" data-act="sec" data-v="${k}" title="${k === "setup" ? "Machine: post-processor, units, cut direction, heights" : lab}">${SVG(ic)}${k === "setup" ? "" : lab}</button>`).join("")}</div>''')

# the stock fields change the preview: redraw when they are edited
rep('''  if (el.tagName === "SELECT") renderJob();   // other fields may show or hide with it''',
    '''  if (el.tagName === "SELECT") renderJob();   // other fields may show or hide with it
  if (/^stock_/.test(el.dataset.path)) { sim = null; if (!view.userMoved) fit(); draw(); }''')

# ---- preview: the stock block, in machine coordinates (after the work-zero shift) ----
rep('''function fit() {
  if (!result?.ok || !result.bounds) return;
  const r = cv.getBoundingClientRect(); if (!r.width) return;
  const b = result.bounds, a = view.mode !== "side" ? [0, 1] : [0, 2];''', '''// the stock as [x0, y0, x1, y1] (machine X/Y after the work zero), or null when its size isn't set
function stockRect() {
  const w = +job.stock_w, d = +job.stock_d;
  if (!(w > 0 && d > 0)) return null;
  const z = job.zero || "front-left";
  const zx = z === "centre" ? w / 2 : z.endsWith("right") ? w : 0, zy = z === "centre" ? d / 2 : z.startsWith("back") ? d : 0;
  return [-zx, -zy, w - zx, d - zy];
}
function fit() {
  if (!result?.ok || !result.bounds) return;
  const r = cv.getBoundingClientRect(); if (!r.width) return;
  const a = view.mode !== "side" ? [0, 1] : [0, 2], sr = stockRect(), t = +job.stock_t || 0;
  const b = { min: result.bounds.min.slice(), max: result.bounds.max.slice() };
  if (sr) { b.min[0] = Math.min(b.min[0], sr[0]); b.max[0] = Math.max(b.max[0], sr[2]); b.min[1] = Math.min(b.min[1], sr[1]); b.max[1] = Math.max(b.max[1], sr[3]); }
  if (t > 0) b.min[2] = Math.min(b.min[2], -t);''')
rep('''  if (view.mode === "sim") return drawSim(r);''', '''  drawStock();
  if (view.mode === "sim") return drawSim(r);''')
rep('''// ---- simulated cut: every feed stamped into a heightmap with its tool's shape ----''',
    '''// the stock: its outline from above, or its thickness from the side
function drawStock() {
  const sr = stockRect(), t = +job.stock_t || 0;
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

// ---- simulated cut: every feed stamped into a heightmap with its tool's shape ----''')
