// Every operation, tapped from its button in the built page (happy-dom), with the library itself answering its runs:
// each one cuts as it stands on the stock, or says one plain thing with a button that puts it right.
//   node tests/ui_ops.js out/cheeseshop.html [part ...]     parts: none mm inch thin big flows (all of them side by side)
// Needs happy-dom (HAPPYDOM=path/to/happy-dom), the page's engines (out/engines) and, for lettering, harfbuzzjs in out/.
const HD = process.env.HAPPYDOM ? require("path").resolve(process.env.HAPPYDOM) : "happy-dom";
const { Window } = require(HD), fs = require("fs"), path = require("path"), { spawn, execFileSync } = require("child_process");
const REPO = path.join(__dirname, ".."), SRC = path.join(REPO, "src"), PY = process.env.PYTHON || "python3";
const HB = path.join(REPO, "out", "node_modules", "harfbuzzjs", "dist", "index.mjs"), HAS_HB = fs.existsSync(HB);
const ENV = { CHEESESHOP_ENGINES: path.join(REPO, "out", "engines"), CHEESESHOP_FONTS: path.join(__dirname, "fonts"), ...(HAS_HB ? { CHEESESHOP_HB: HB } : {}), PYTHONIOENCODING: "utf-8", ...process.env };
const META = execFileSync(PY, ["-c", "from cheeseshop import api; print(api.list_ops_json())"], { cwd: SRC, env: ENV, encoding: "utf8", maxBuffer: 1 << 26 });
let html = fs.readFileSync(process.argv[2], "utf8").replace(/<script type="text\/x-python"[\s\S]*?<\/script>/g, "").replace(/<script type="text\/x-engine"[\s\S]*?<\/script>/g, s => /data-engine="(csengine|vcarve)\.js"/.test(s.slice(0, 200)) ? s : "");   // those two read drawings on the page
const plain = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
const BODY = plain.map(m => m[1]).join("\n;\n") + "\n;window.onHost = onHost; window.__run = c => eval(c);";
for (const m of plain) html = html.replace(m[0], () => "");
// the library as the page's worker: one job a line in, one answer a line out (the outlines are left out: they are big)
const SERVER = "import sys, json\nfrom cheeseshop import api\nfor line in sys.stdin:\n    r = api.run_job(*json.loads(line))\n    r['segments'] = []\n    print(json.dumps(r), flush=True)";
// a test font stands in for the web fonts (there may be no internet here)
const FONT = { src: "google", n: "Pinyon Script", l: "o", f: "PinyonScript-|400" };
const DXF = (w, h, hole) => `0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n8\n0\n90\n4\n70\n1\n10\n0\n20\n0\n10\n${w}\n20\n0\n10\n${w}\n20\n${h}\n10\n0\n20\n${h}\n0\nCIRCLE\n8\n0\n10\n${w / 2}\n20\n${h / 2}\n40\n${hole}\n0\nENDSEC\n0\nEOF\n`;
let fails = 0;
const errs = [];

async function page(label, startUnits) {
  const w = new Window({ url: "https://example.test/cheeseshop.html", settings: { disableJavaScriptFileLoading: true, disableCSSFileLoading: true } });
  w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: () => () => ({}) });
  w.Path2D = globalThis.Path2D = class { moveTo() {} lineTo() {} arc() {} };
  w.structuredClone = structuredClone;
  w.confirm = () => true; w.alert = m => errs.push(label + " alert: " + m); w.fetch = () => Promise.reject(new Error("offline")); w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  const py = spawn(PY, ["-c", SERVER], { cwd: SRC, env: ENV, stdio: ["pipe", "pipe", "inherit"] });
  let buf = "", waits = [];
  py.stdout.setEncoding("utf8").on("data", d => { buf += d; let k; while ((k = buf.indexOf("\n")) >= 0) { waits.shift()(JSON.parse(buf.slice(0, k))); buf = buf.slice(k + 1); } });
  const ask = (job, post) => new Promise(r => { waits.push(r); py.stdin.write(JSON.stringify([job, post]) + "\n"); });
  w.Worker = class { constructor() {} terminate() {} postMessage(m) { if (m.type === "run") ask(JSON.parse(m.job), m.post).then(result => w.onHost({ type: "result", id: m.id, ms: 1, result })); } };
  w.addEventListener("error", e => errs.push(label + ": " + (e.message || e.error)));
  w.document.write(html);
  { const sc = w.document.createElement("script"); sc.textContent = BODY; w.document.body.appendChild(sc); }
  await new Promise(r => setTimeout(r, 700));
  const d = w.document, run = c => w.__run(c);
  run("worker = new Worker('')");   // the page has no Python in it here, so it started none
  w.onHost({ type: "ready", meta: META });
  const idle = async () => { run("clearTimeout(timer); save(); run()"); for (let k = 0; k < 6000; k++) { await new Promise(r => setTimeout(r, 10)); if (run("!busy && !queued && !!result?.ids")) return; } throw new Error(`${label}: the page never settled: ${run("JSON.stringify([busy, queued, runId, job.steps.map(s => s.op), result && result.error])")}`); };
  const P = {
    d, run, idle, q: s => d.querySelector(s), qa: s => [...d.querySelectorAll(s)], stop: () => py.stdin.end(), log: [],
    ok(c, m) { this.log.push((c ? "ok    " : "FAIL  ") + `${label}: ${m}`); if (!c) fails++; },
    async fresh(stock = {}, units = "mm") {
      run(`localStorage.clear(); opMem = {}; fresh = null; job = normalize(blankJob()); if (${JSON.stringify(units)} === "in") convertJob(job, "in"); Object.assign(job, ${JSON.stringify(stock)}); section = "ops"; opGroup = ""; open.clear(); result = null`);
      run("renderJob()");
    },
    async add(id) {
      run(`opGroup = isGroup(OPMAP["${id}"].category) ? OPMAP["${id}"].category : ""; renderJob()`);
      d.querySelector(`.opbar [data-act=add][data-op="${id}"]`).click();
      if (/lettering/.test(id)) run(`job.steps.at(-1).params.font = ${JSON.stringify(FONT)}`);
      await idle();
    },
    msgs: () => JSON.parse(run("JSON.stringify(runMsgs())")), res: k => run(`result.${k}`), job: () => JSON.parse(run("JSON.stringify(job)")),
    async load(i, name, text) {   // the step's Load button, then the file given to the file field
      d.querySelector(`.step[data-id="${run(`job.steps[${i}].id`)}"] [data-act="loadfile"][data-path$="file"]`).click();
      const el = d.querySelector("#paramfile");
      Object.defineProperty(el, "files", { value: [new w.File([text], name)], configurable: true });
      el.dispatchEvent(new w.Event("change"));
      for (let k = 0; k < 200 && run(`job.steps[${i}].params.file?.name`) !== name; k++) await new Promise(r => setTimeout(r, 5));
      await idle();
    },
    tapFix: async re => { const b = [...d.querySelectorAll("#pane-job .step-m .fixit")].find(x => re.test(x.textContent)); if (!b) return false; b.click(); await idle(); return true; },
  };
  await idle().catch(() => {});
  return P;
}

const OPS = JSON.parse(META).ops, LOADS = { "vcarve.design": 1, "vcarve.inlay": 1, "profile.shape": 1, "relief.image": 1 };
const PIC = { name: "p.png", w: 40, h: 30, data: Buffer.from(Uint8Array.from({ length: 1200 }, (_, i) => (i % 40) * 6)).toString("base64") };
// what may not cut as tapped, and what its button must then be: a project that needs more board than there is
const NEEDS = {
  none: {}, big: {},
  mm: { "box.speaker": /Set the stock/, "guitar.electric": /Set the stock/, "marine.dropboards": /Set the stock/, "marine.grate": /Set the stock/, "marine.ladder": /Set the stock/, "box.vmitre": /Set the stock/ },
};
NEEDS.inch = NEEDS.mm;
NEEDS.thin = { ...NEEDS.mm, "box.panels": /Set the stock/, "marine.rudder_sensor": /Set the stock/, "stand.phone": /Set the stock/, "stand.landscape": /Set the stock/ };
const STOCK = { none: [{}, "mm"], mm: [{ stock_w: 300, stock_d: 300, stock_t: 19 }, "mm"], inch: [{ stock_w: 12, stock_d: 12, stock_t: .75 }, "in"], thin: [{ stock_w: 80, stock_d: 60, stock_t: 6 }, "mm"], big: [{ stock_w: 2440, stock_d: 1220, stock_t: 44.45 }, "mm"] };

async function every(part) {   // every operation on this stock
  const P = await page(part), [stock, units] = STOCK[part], k = units === "in" ? 1 / 25.4 : 1;
  for (const op of OPS) {
    if (/lettering/.test(op.id) && !HAS_HB) continue;
    const t0 = Date.now();
    await P.fresh(stock, units); await P.add(op.id);
    if (LOADS[op.id]) {
      const m = P.msgs();
      P.ok(m.length === 1 && m[0].cls === "todo" && P.qa(".step-m .fixit, #msgs .fixit").length === 2 && /Load a (drawing|picture)/.test(P.q(".step-m .fixit").textContent) && !P.q(".step.bad"),
        `${op.id} asks for its ${op.id === "relief.image" ? "picture" : "drawing"}, with a Load button`);
      if (op.id === "relief.image") P.run(`job.steps[0].params.image = ${JSON.stringify(PIC)}`); else await P.load(0, "part.dxf", units === "in" ? DXF(16.5, 11.8, 2.4) : DXF(420, 300, 60));
      await P.idle();
    }
    const j = P.job(), s = j.steps[0], t = j.tools[s.tool], m = P.msgs(), need = NEEDS[part][op.id], bad = m.filter(x => x.cls !== "warn" || x.fix);
    const what = `${op.id} (T${s.tool} ${t.name})`;
    if (need) { P.ok(bad.length === 1 && need.test(P.q(".step-m .fixit")?.textContent || ""), `${what}: ${bad[0]?.text.replace(/\n/g, " ").slice(0, 110)} [${P.q(".step-m .fixit")?.textContent}]`); continue; }
    const b = P.res("ok") && P.res("step_bounds")[0], r = /flat|ball/.test(t.type) ? t.diameter / 2 : 0, tol = r + 1.5 * k + 1e-6;
    const on = !stock.stock_w || b && b.min[0] > -tol && b.min[1] > -tol && b.max[0] < stock.stock_w + tol && b.max[1] < stock.stock_d + tol;
    const deep = !stock.stock_t || b && -b.min[2] <= stock.stock_t + (/^(marine|guitar)/.test(op.id) ? 6.5 : .6) * k;
    const clear = stock.stock_w || op.id === "facing.zigzag" || b && b.min[0] >= -1e-6 && b.min[1] >= -1e-6;
    P.ok(P.res("ok") && !bad.length && on && deep && clear && op.bit.types.includes(t.type), `${what} cuts as tapped, ${((Date.now() - t0) / 1000).toFixed(1)} s${bad.length ? ": " + bad.map(x => x.text).join("; ").slice(0, 200) : b ? ` X ${b.min[0]} to ${b.max[0]}, Y ${b.min[1]} to ${b.max[1]}, Z ${b.min[2]}` : ""}`);
    if (j.tools["1"].name !== "1/4 flat end mill") P.ok(false, `${op.id}: T1 is left alone`);
  }
  P.stop(); return P.log;
}

async function flows() {
  const P = await page("flows"), S = { stock_w: 300, stock_d: 200, stock_t: 19 }, q = P.q;
  const set = (k, v, i = 0) => P.run(`setPath("steps.${i}.params.${k}", ${JSON.stringify(v)}, "${typeof v === "number" ? "number" : "text"}")`);
  const said = () => q("#undo:not([hidden]) span")?.textContent || "";
  // bits
  await P.fresh(S); await P.add("engrave.bezel");
  P.ok(P.job().steps[0].tool === 2 && /Added T2 for this step: 60° V-bit/.test(said()), "a step with no bit for it gets one, and the page says so: " + said());
  await P.add("engrave.ruler"); await P.add("frame.scroll");
  P.ok(Object.keys(P.job().tools).join() === "1,2" && P.job().steps.every(s => s.tool === 2), "later engraving steps use that V-bit");
  P.ok(P.job().steps[2].params.around === undefined && P.res("ok"), "a frame added after a carving goes round it");
  await P.add("pocket.rect"); P.ok(P.job().steps[3].tool === 1, "a pocket after them uses the flat T1");
  await P.fresh(S); await P.add("engrave.bezel"); q("#undo button").click(); await P.idle();
  P.ok(!P.job().steps.length && Object.keys(P.job().tools).join() === "1", "Undo takes the step and its bit away again");
  await P.fresh(S); P.run('job.tools[2] = { name: "Surfacing", diameter: 25.4, rpm: 16000, type: "flat", feed: 1000, plunge: 300 }; opMem["pocket.rect"] = { params: {}, tool: 2, u: "mm" }');
  await P.add("facing.zigzag"); await P.add("pocket.rect");
  P.ok(P.job().steps[0].tool === 2 && P.job().steps[1].tool === 1, "facing takes the widest flat bit; a pocket never does, whatever it had last time");
  await P.fresh(S); P.run('opMem["engrave.bezel"] = { params: { divisions: 12 }, tool: 1, u: "mm" }'); await P.add("engrave.bezel");
  P.ok(P.job().steps[0].tool === 2 && P.job().steps[0].params.divisions === 12, "settings are remembered, a wrong bit given in the past is not");
  // one tap
  await P.fresh(S); await P.add("pocket.circle"); set("diameter", 5); await P.idle();
  P.ok(/smaller than/.test(P.msgs()[0]?.text) && q(".step.bad") && q("#gcode").textContent === "" && q("#dl").disabled && q("#copy").disabled && q("#stats").textContent === "", "a pocket smaller than the bit: said in the step, and nothing old is left to save");
  P.ok(await P.tapFix(/Use Upcut 1\/8 in/) && P.res("ok") && P.job().steps[0].tool === 2 && P.job().tools["1"].diameter === 6.35 && !q(".step.bad") && !q("#dl").disabled, "its button puts a smaller bit in this step only, and it cuts: " + said());
  await P.fresh(S); await P.add("pocket.rect"); set("x", 280); await P.idle();
  P.ok(/off the 300 x 200 stock/.test(q(".step-m .warn")?.textContent || "") && await P.tapFix(/Move it onto the stock/) && !P.msgs().length, "a cut off the stock is moved back on with one tap");
  await P.fresh(S); await P.add("pocket.rect"); set("width", 900); await P.idle();
  P.ok(/more than the 300 x 200 stock/.test(q(".step-m .warn")?.textContent || "") && await P.tapFix(/Fit it to the stock/) && !P.msgs().length && P.job().steps[0].params.width < 300, "one bigger than the stock is fitted to it: " + said());
  await P.fresh(S); await P.add("drill.points"); set("depth", 40); await P.idle();
  const lab = q(".step-m .fixit")?.textContent;
  P.ok(await P.tapFix(/^Set .*depth 19 mm$/i) && !P.msgs().length, `a hole deep into the spoilboard is set to the board [${lab}]`);
  await P.fresh({}); await P.add("profile.rect"); set("through", true); await P.idle();
  P.ok(await P.tapFix(/Set the stock/) && P.run("section") === "stock", "Through with no thickness: the button opens the Stock tab");
  await P.fresh(S); await P.add("engrave.bezel"); P.run("job.tools[2].angle = 0"); await P.idle();
  P.ok(/included angle/.test(P.msgs()[0]?.text) && /Set T2 to 60°/.test(q("#msgs .fixit")?.textContent || ""), "a V-bit with no angle: the button sets it");
  q("#msgs .fixit").click(); await P.idle(); P.ok(P.res("ok") && P.job().tools["2"].angle === 60, "and it cuts");
  await P.fresh({ ...S, spindle_max: 10000, machine_id: "Custom" }); await P.add("pocket.rect");
  P.ok(/Set T1 to 10,000 rpm/.test(q("#pane-job .job-m .fixit")?.textContent || ""), "too many rpm for the spindle: the button sets the top it has");
  await P.add("engrave.bezel"); P.ok(P.job().tools["2"].rpm === 10000, "a bit the page adds stays inside the spindle's range");
  // a job from before 1.8 can have a touch plate and a place to change bits on, which this page has no settings for
  await P.fresh({ ...S, probe_start: "Z", tool_change: "probe Z", plate_t: 15, probe_feed: 100, tc_at: true, tc_x: 0, tc_y: -80 }); await P.add("pocket.rect"); await P.add("engrave.bezel");
  const older = () => P.msgs().filter(m => /older Cheese Shop/.test(m.text)).length, tap = async re => { const b = P.qa("#pane-job .job-m .fixit").find(x => re.test(x.textContent)); b?.click(); await P.idle(); return !!b; };
  P.ok(older() === 2 && /G38\.2 Z-25 F100\n/.test(P.res("gcode")) && /G10 L20 P0 Z15\n/.test(P.res("gcode")), "a job from before 1.8 with a touch plate: the page says what the machine will do");
  P.run('convertJob(job, "in"); renderJob()'); await P.idle();
  P.ok(/G38\.2 Z-0\.9843 F3\.937\n/.test(P.res("gcode")) && /G10 L20 P0 Z0\.5906\n/.test(P.res("gcode")) && /G0 X0 Y-3\.1496\n/.test(P.res("gcode")), "in inches it is the same plate, probe feed and place");
  P.ok(await tap(/Don't use a touch plate/) && older() === 1 && !/G38|G10/.test(P.res("gcode")), "a tap takes the plate out: " + said());
  P.ok(await tap(/Change bits wherever the machine stops/) && older() === 0 && !/Y-3\.1496/.test(P.res("gcode")) && !("tc_at" in P.job()), "and one the place: " + said());
  q("#undo button").click(); await P.idle(); P.ok(older() === 1 && P.job().tc_at === true, "and Undo brings it back");
  // sheets follow the stock
  await P.fresh({ stock_w: 300, stock_d: 300, stock_t: 12 }); await P.add("box.panels"); set("boxL", 300); await P.idle();
  P.ok(/don't all fit on the 300 x 300 sheet/.test(P.msgs()[0]?.text) && P.qa(".step-m .fixit").length === 2, "panels that don't fit: a size that does, or a bigger stock");
  P.run('stockSteps = new Set(job.steps.map(s => s.id)); setPath("stock_w", 1200, "number"); setPath("stock_d", 900, "number"); stockSteps = null'); await P.idle();
  P.ok(P.res("ok") && P.job().steps[0].params.stockW === 1200, "a bigger stock is a bigger sheet: they fit");
  // a drawing bigger than the stock; one that isn't
  await P.fresh(S); await P.add("profile.shape"); await P.load(0, "p.dxf", DXF(100, 60, 20));
  P.ok(P.res("ok") && P.job().steps[0].params.fitWidth === undefined, "a drawing that fits is left at its own size");
  await P.fresh({ stock_w: 12, stock_d: 12, stock_t: .75 }, "in"); await P.add("vcarve.design"); await P.load(0, "p.dxf", DXF(420, 300, 60));
  P.ok(P.res("ok") && P.job().steps[0].params.fitWidth === 10.8 && /Fit width 10.8 in/.test(said()), "one 35 ft wide (no units in the file, an inch job) is fitted before it is cut: " + said());
  q("#undo button").click(); await P.idle(); P.ok(!P.job().steps[0].params.file && P.job().steps[0].params.fitWidth === undefined, "and Undo takes the drawing and the fit away");
  await P.fresh({}); await P.add("vcarve.design"); await P.load(0, "p.dxf", DXF(9000, 300, 60));
  P.ok(P.res("ok") && P.job().steps[0].params.fitWidth === 200 && P.res("cut_bounds").min[0] >= 0, "one of 9 m with no stock set gets a size it can be cut at: " + said());
  // a step older than its drawing: the drawing is fitted, the rest is left as it was set
  await P.fresh(S); await P.add("vcarve.design"); await P.load(0, "a.dxf", DXF(100, 60, 20)); await P.add("pocket.rect"); set("cx", 140); await P.idle(); await P.load(0, "b.dxf", DXF(420, 300, 60));
  P.ok(P.res("ok") && P.job().steps[0].params.fitWidth === 252 && P.job().steps[0].params.cx === 140, `another drawing in an older step is fitted too, its place kept (Fit width ${P.job().steps[0].params.fitWidth})`);
  // Reset
  await P.fresh(S); await P.add("box.speaker"); P.run('job.stock_w = 1200; job.stock_d = 900; job.stock_t = 12'); q('[data-act="reset"]').click(); await P.idle();
  P.ok(P.res("ok") && !P.msgs().filter(m => m.fix).length && P.job().steps[0].params.sheetW === 1200 && !P.run('"box.speaker" in opMem'), "Reset is a new step again: right for the stock there is now");
  // units and a new job
  await P.fresh({ stock_w: 12, stock_d: 8, stock_t: .75, safe_z: .5, direction: "conventional" }, "in"); await P.add("engrave.ruler");
  P.ok(P.job().steps[0].params.spacing === .0625 && P.job().steps[0].params.major_every === 16, "an inch ruler has marks every 1/16");
  P.run('setPath("steps.0.params.depth", 0.02, "number")');
  P.run('section = "stock"; renderJob()'); q('#proj [data-act="new"]').click(); await P.idle();
  let j = P.job(); P.ok(j.units === "in" && j.tools["1"].diameter === .25 && j.safe_z === .5 && j.direction === "conventional" && !j.steps.length, "New keeps the units and the machine's settings");
  P.run('opMem["pocket.rect"] = { params: { depth: 0.5 }, tool: 1, u: "in" }; convertJob(job, "mm"); section = "ops"'); await P.add("pocket.rect");
  P.ok(Math.abs(P.job().steps[0].params.depth - 12.7) < .01, "settings remembered in inches come back in mm");
  await P.fresh({ stock_w: 60, stock_d: 60, stock_t: 19 }); await P.add("pocket.rect"); const w0 = P.job().steps[0].params.width;
  set("finish", .2); await P.fresh; P.run('const m = opMem["pocket.rect"].params; window.__m = JSON.stringify(m)');
  P.ok(w0 < 60 && P.run("window.__m") === '{"finish":0.2}', "what is remembered is what was typed, not where the page put it: " + P.run("window.__m"));
  // a dome's bit end goes with the bit
  await P.fresh(S); await P.add("surface.dome"); P.ok(P.job().steps[0].params.tip === "ball", "a dome on a ball nose is worked out for one");
  P.run('job.steps[0].tool = 1; renderJob()'); q('.step [data-path="steps.0.tool"][data-v="1"]').click(); await P.idle(); P.ok(P.job().steps[0].params.tip === "flat", "and on a flat bit for that");
  P.stop(); return P.log;
}

(async () => {
  const parts = process.argv.slice(3), all = parts.length ? parts : ["none", "mm", "inch", "thin", "big", "flows"];
  if (!HAS_HB) console.log("note: harfbuzzjs is not in out/node_modules, so lettering is not tapped (npm install --prefix out harfbuzzjs@1.6.4)");
  const logs = await Promise.all(all.map(p => (p === "flows" ? flows() : every(p)).catch(e => { fails++; return [`FAIL  ${p}: ${e.stack || e}`]; })));
  console.log(logs.flat().join("\n"));
  console.log(errs.length ? "page errors: " + errs.slice(0, 4).join(" | ") : "no page errors");
  console.log(fails ? fails + " FAILED" : "all passed"); process.exit(fails || errs.length ? 1 : 0);
})();
