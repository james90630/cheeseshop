// The built page on a phone, in a real browser (Edge or Chrome, driven by playwright-core), 384 px wide with touch:
// every op group and operation, the machine picker, and the other panels. Nothing may run off the screen, be cut off,
// sit on top of something else or be too small for a finger, and everything has to work by tapping.
//   node tests/ui_phone.js out/cheeseshop.html [part ...] [width=384] [height=832] [shots=folder] [fonts] [desk]
// parts: ops1 ops2 ops3 machine tabs views help (all of them side by side). fonts: with the web fonts (else as offline).
// desk: the same screens with a mouse, 1400 px wide unless told otherwise (sizes for a finger aren't asked for).
// Needs playwright-core (PLAYWRIGHT=path/to/it, or in out/node_modules) and Edge or Chrome on this computer.
const fs = require("fs"), path = require("path"), { spawn, execFileSync } = require("child_process");
const REPO = path.join(__dirname, ".."), SRC = path.join(REPO, "src"), PY = process.env.PYTHON || "python3";
const { chromium } = require(path.resolve(process.env.PLAYWRIGHT || path.join(REPO, "out", "node_modules", "playwright-core")));
const args = process.argv.slice(3), opt = k => (args.find(a => a.startsWith(k + "=")) || "").slice(k.length + 1);
const DESK = args.includes("desk"), WIDTH = +opt("width") || (DESK ? 1400 : 384), TALL = +opt("height") || (DESK ? 1000 : 832), SHOTS = opt("shots"), ONLINE = args.includes("fonts");
global.CSFeeds = require("../adapters/feeds.js");   // the scanner, as the page's worker has it
const GScan = require("../adapters/gscan.js");
const HB = path.join(REPO, "out", "node_modules", "harfbuzzjs", "dist", "index.mjs"), HAS_HB = fs.existsSync(HB);
const ENV = { CHEESESHOP_ENGINES: path.join(REPO, "out", "engines"), CHEESESHOP_FONTS: path.join(__dirname, "fonts"), ...(HAS_HB ? { CHEESESHOP_HB: HB } : {}), PYTHONIOENCODING: "utf-8", ...process.env };
const META = execFileSync(PY, ["-c", "from cheeseshop import api; print(api.list_ops_json())"], { cwd: SRC, env: ENV, encoding: "utf8", maxBuffer: 1 << 26 });
const OPS = JSON.parse(META).ops;
const HTML = fs.readFileSync(process.argv[2], "utf8").replace(/<script type="text\/x-python"[\s\S]*?<\/script>/g, "").replace(/<script type="text\/x-engine"[\s\S]*?<\/script>/g, s => /data-engine="(csengine|vcarve|fontlib)\.js"/.test(s.slice(0, 200)) ? s : "");
const SCANNER = path.join(path.dirname(process.argv[2]), "gscan.html");   // the scanner-only page, built beside it
// the library as the page's worker: one job a line in, one answer a line out
const SERVER = "import sys, json\nfrom cheeseshop import api\nfor line in sys.stdin:\n    print(json.dumps(api.run_job(*json.loads(line))), flush=True)";
const FONT = { src: "google", n: "Pinyon Script", l: "o", f: "PinyonScript-|400" };
const DXF = `0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n8\n0\n90\n4\n70\n1\n10\n0\n20\n0\n10\n420\n20\n0\n10\n420\n20\n300\n10\n0\n20\n300\n0\nCIRCLE\n8\n0\n10\n210\n20\n150\n40\n60\n0\nENDSEC\n0\nEOF\n`;
const FILE = `G21 G90\n(T1 D=6.35 flat end mill)\nT1\nM3 S18000\nG0 Z5\nG0 X0 Y0\nG1 Z-3 F2500\nG1 X40 F1500\nG0 X80\nG1 Y40\nG0 Z5\nG0 X20 Y10\nG1 Z-1 F200\nG1 X60 F6000\nM30\n`;
let fails = 0;
const seen = new Map();   // what is wrong -> where it was seen

// what a finger or an eye would trip over on the screen as it stands
function AUDIT([MIN, W]) {   // W: the screen's own width (a phone's innerWidth grows with a page that is too wide)
  const out = [], put = (what, el, more = "") => out.push(`${what}: ${label(el)}${more && " " + more}`);
  const label = el => {
    const own = (el.getAttribute?.("aria-label") || el.dataset?.path || el.title || el.textContent || el.id || el.tagName).replace(/\s+/g, " ").replace(/\b(steps|tools)\.\w+/g, "$1.n").trim().slice(0, 46);
    const cls = typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : "";
    return `${el.tagName.toLowerCase()}${cls} "${own}"`;
  };
  const top = document.querySelector(".fp-back:not([hidden]), dialog[open], .of-back:not([hidden])") || document.body;   // what is in front
  const styles = new Map(), css = el => styles.get(el) || (styles.set(el, getComputedStyle(el)), styles.get(el));
  const scrolls = el => /(auto|scroll)/.test(css(el).overflowX) && el.scrollWidth > el.clientWidth + 1;
  const parents = el => { const a = []; for (let p = el.parentElement; p; p = p.parentElement) a.push(p); return a; };
  const shown = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && css(el).visibility !== "hidden" && ![el, ...parents(el)].some(p => css(p).opacity === "0") && r; };
  const seenPart = el => {   // the part of it that shows inside the boxes that clip or scroll it (the job pane's own scrolling aside)
    let { left, top, right, bottom } = el.getBoundingClientRect();
    for (const p of parents(el)) if (p.id !== "pane-job" && p !== document.body && p !== document.documentElement && css(p).overflowX !== "visible") {
      const q = p.getBoundingClientRect(); left = Math.max(left, q.left); top = Math.max(top, q.top); right = Math.min(right, q.right); bottom = Math.min(bottom, q.bottom);
    }
    return { left, top, right, bottom };
  };
  if (document.documentElement.scrollWidth > W + 1) out.push(`the page is ${document.documentElement.scrollWidth} px wide on a ${W} px screen`);
  for (const id of ["pane-job", "pane-view", "pane-code"]) { const p = document.getElementById(id); if (p && p.clientWidth && p.scrollWidth > p.clientWidth + 1) out.push(`#${id} scrolls sideways: ${p.scrollWidth} px in ${p.clientWidth}`); }
  const controls = [];
  for (const el of top.querySelectorAll("button, input, select, textarea, summary, a[href]")) {
    const r = shown(el), ps = r && parents(el);
    if (!r || ps.some(p => p !== document.body && p.id !== "pane-job" && scrolls(p))) continue;
    if (r.left < -.5 || r.right > W + .5) put("runs off the screen", el, `(${Math.round(r.left)} to ${Math.round(r.right)})`);
    const box = el.type === "checkbox" ? (el.closest("label") || el).getBoundingClientRect() : r;
    if (MIN && (box.height < MIN - .5 || box.width < 28)) put("small for a finger", el, `(${Math.round(box.width)} x ${Math.round(box.height)})`);
    controls.push([el, seenPart(el)]);
    if (el.tagName === "INPUT" && /^(text|number|search|)$/.test(el.type) && el.value && el.scrollWidth > el.clientWidth + 1) put("value cut off", el, JSON.stringify(el.value));
    if (el.tagName === "SELECT") {
      const c = AUDIT.c ||= document.createElement("canvas").getContext("2d"), s = css(el); c.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
      const t = el.selectedOptions[0]?.text || "", need = c.measureText(t).width + parseFloat(s.paddingLeft) + parseFloat(s.paddingRight) + 18;
      if (need > el.clientWidth + 1) put("choice cut off", el, JSON.stringify(t));
    }
  }
  for (let i = 0; i < controls.length; i++) for (let j = i + 1; j < controls.length; j++) {   // two controls on one spot
    const [a, r] = controls[i], [b, q] = controls[j];
    if (!a.closest("#pane-job") !== !b.closest("#pane-job")) continue;   // the job scrolls under the header and the tabs
    if (Math.min(r.right, q.right) - Math.max(r.left, q.left) > 2 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 2 && !a.contains(b) && !b.contains(a) &&
        !a.closest(".nav, #undo") && !b.closest(".nav, #undo")) put("on top of each other", a, "and " + label(b));
  }
  const walk = document.createTreeWalker(top, NodeFilter.SHOW_TEXT), range = document.createRange();
  for (let n; (n = walk.nextNode());) {   // words cut off by their box or the screen
    const el = n.parentElement;
    if (!n.data.trim() || /^(SCRIPT|STYLE|TEXTAREA|OPTION|SELECT|TITLE)$/.test(el.tagName) || !shown(el)) continue;
    range.selectNodeContents(n);
    const r = range.getBoundingClientRect(), chain = [el, ...parents(el)];
    if (!r.width || chain.some(p => p.id !== "pane-job" && p !== document.body && p !== document.documentElement && scrolls(p))) continue;
    if (r.right > W + 1 || r.left < -1) { put("words run off the screen", el); continue; }
    const cut = chain.find(p => /(hidden|clip)/.test(css(p).overflowX + css(p).overflowY) && (p.getBoundingClientRect().right < r.right - 1.5 || p.getBoundingClientRect().left > r.left + 1.5));
    if (cut) put("words cut off", el, JSON.stringify(n.data.trim().slice(0, 60)));
  }
  return [...new Set(out)];
}

async function phone(browser, part) {
  const c = await browser.newContext({ viewport: { width: WIDTH, height: TALL }, hasTouch: !DESK, isMobile: !DESK, deviceScaleFactor: SHOTS ? 2 : 1, acceptDownloads: true });
  const p = await c.newPage(), log = [], errs = [];
  p.on("pageerror", e => errs.push(String(e)));
  p.on("dialog", d => d.accept());
  await p.route("**/*", r => r.request().url().startsWith("https://phone.test/") ? r.fulfill({ body: r.request().url().endsWith("/gscan.html") ? fs.readFileSync(SCANNER, "utf8") : HTML, contentType: "text/html; charset=utf-8" }) : ONLINE && /fonts\.(googleapis|gstatic)\.com/.test(r.request().url()) ? r.continue() : r.abort());
  const py = spawn(PY, ["-c", SERVER], { cwd: SRC, env: ENV, stdio: ["pipe", "pipe", "inherit"] });
  let buf = []; const waits = [];
  py.stdout.setEncoding("utf8").on("data", d => { let k; while ((k = d.indexOf("\n")) >= 0) { buf.push(d.slice(0, k)); waits.shift()(buf.join("")); buf = []; d = d.slice(k + 1); } if (d) buf.push(d); });
  await p.exposeFunction("__engine", (job, post) => new Promise(r => { waits.push(r); py.stdin.write(JSON.stringify([JSON.parse(job), post]) + "\n"); }));
  await p.exposeFunction("__scan", (text, opts) => GScan.scan(text, JSON.parse(opts)));
  await p.addInitScript(() => { window.Worker = class { constructor() { setTimeout(() => onHost({ type: "alive" })); } terminate() {} postMessage(m) { if (m.type === "run") window.__engine(m.job, m.post).then(t => onHost({ type: "result", id: m.id, ms: 1, result: JSON.parse(t) })); else if (m.type === "scan") window.__scan(m.text, m.opts).then(r => onHost({ type: "result", id: m.id, ms: 1, result: r })); else if (m.type === "check") window.__scan(m.text, m.opts).then(r => onHost({ type: "checked", id: m.id, issues: (r.scan?.issues || []).filter(i => i.sev === "error" && i.n > 0).map(i => ({ id: i.id, title: i.title, n: i.n, line: i.lines?.[0]?.[0] || null })) })); } }; });
  await p.goto("https://phone.test/cheeseshop.html");
  await p.waitForTimeout(300);
  await p.evaluate(m => { worker = new Worker(""); onHost({ type: "ready", meta: m }); }, META);
  let shot = 0;
  const P = {
    p, errs, log, W: WIDTH,
    ok(good, m) { log.push((good ? "ok    " : "FAIL  ") + `${part}: ${m}`); if (!good) fails++; },
    idle: async () => { await p.evaluate(() => { clearTimeout(timer); save(); run(); }); await p.waitForFunction(() => !busy && !queued && !!result?.ids, null, { timeout: 90000 }); await p.waitForTimeout(40); },
    tap: s => typeof s === "string" ? P.tap(p.locator(s).first()) : DESK ? s.click({ timeout: 20000 }) : s.tap({ timeout: 20000 }),
    tab: k => P.tap(`.menu [data-act=sec][data-v="${k}"]`),
    pane: async k => { if (WIDTH < 900) await P.tap(`.nav [data-tab="${k}"]`); await p.waitForTimeout(60); },
    count: s => p.locator(s).count(),
    text: async s => (await p.locator(s).first().textContent().catch(() => "")).replace(/\s+/g, " ").trim(),
    look: async (where, min = DESK ? 0 : 36) => {   // the screen as it stands, all the way down
      for (const what of await p.evaluate(AUDIT, [min, WIDTH])) { if (!seen.has(what)) seen.set(what, []); if (!seen.get(what).includes(where)) seen.get(what).push(where); }
      if (SHOTS) {
        const h = await p.evaluate(() => { const j = document.querySelector(".pane.active"), box = document.querySelector(".fp-back:not([hidden])"); return box ? 0 : Math.max(0, j.scrollHeight - j.clientHeight); });
        await p.setViewportSize({ width: WIDTH, height: Math.min(4000, TALL + h) }); await p.waitForTimeout(80);
        await p.screenshot({ path: path.join(SHOTS, `${part}-${String(++shot).padStart(2, "0")}-${where.replace(/[^\w.]+/g, "_")}.png`) });
        await p.setViewportSize({ width: WIDTH, height: TALL });
      }
    },
    fresh: async (more = {}, mach = true) => {
      await p.evaluate(([more, mach]) => {
        localStorage.clear(); opMem = {}; fresh = null; autoOpen = false; autoGrp = ""; autoTool = ""; job = normalize(blankJob()); Object.assign(job, { stock_w: 300, stock_d: 300, stock_t: 19 }, more);
        machinePicked = mach; machOpen = false; mdraft = null; machMake = ""; section = "ops"; opGroup = ""; open.clear(); result = null; document.querySelector("#undo")?.remove(); if (job.feeds) applyAuto(); renderJob();
      }, [more, mach]);
    },
    room: async what => {   // the picture keeps most of its tab, whatever the messages under it say
      const [w, h] = await p.evaluate(() => { const c = document.querySelector("#cv").getBoundingClientRect(); return [c.width, c.height].map(Math.round); });
      if (w < 300 || h < (WIDTH >= 900 ? 200 : TALL * .36)) P.ok(false, `${what}: the preview is only ${w} x ${h} px`);
    },
    done: async () => { py.stdin.end(); await c.close(); },
  };
  return P;
}

const GROUPS = [...new Set(OPS.map(o => o.category))];
async function ops(P, list) {   // each operation from its group's button: it is there, it cuts, and its step reads and works on a phone
  const { p } = P;
  for (const op of list) {
    if (/lettering/.test(op.id) && !HAS_HB) continue;
    await P.fresh();
    const grouped = await p.evaluate(c => !!isGroup(c), op.category);
    if (grouped) { await P.tap(`.opbar [data-act=grp][data-v="${op.category}"]`); if (OPS.find(o => o.category === op.category) === op) await P.look("group " + op.category); }
    await P.tap(`.opbar [data-act=add][data-op="${op.id}"]`);
    if (/lettering/.test(op.id)) await p.evaluate(f => { job.steps.at(-1).params.font = f; }, FONT);
    await P.idle();
    const st = () => p.evaluate(() => ({ ok: !!result.ok, open: !!document.querySelector(".step.open"), msgs: runMsgs().map(m => m.cls + ": " + m.text), fix: [...document.querySelectorAll("#pane-job .fixit")].map(b => b.textContent) }));
    let r = await st();
    const load = r.fix.find(t => /^Load a/.test(t));
    if (load) {
      await P.look(op.id + " asking for a file");
      const [fc] = await Promise.all([p.waitForEvent("filechooser", { timeout: 20000 }), P.tap(".step-m .fixit")]);
      await fc.setFiles(/picture/.test(load) ? { name: "flower with a long name.png", mimeType: "image/png", buffer: PNG } : { name: "part drawing rev 3.dxf", mimeType: "image/vnd.dxf", buffer: Buffer.from(DXF) });
      await p.waitForFunction(() => Object.values(job.steps.at(-1).params).some(v => v?.name), null, { timeout: 20000 }); await P.idle(); r = await st();
    }
    P.ok(r.open && (r.ok || r.msgs.length === 1 && r.fix.length === 1 && !(load && /^Load a/.test(r.fix[0]))), `${op.id}: ${r.ok ? "cuts" : r.msgs.join(" | ") + " [" + r.fix + "]"}${load ? " (after its file)" : ""}`);
    await P.look(op.id);
    await P.pane("view"); await P.look(op.id + " preview"); await P.room(op.id); await P.pane("job");
  }
}
let PNG;   // a picture for the relief, drawn by the browser itself

async function machine(P) {   // the machine picker: every make and model, Custom, Save and Cancel
  const { p } = P;
  await P.fresh({}, false);
  await P.look("before a machine is picked");
  await P.tab("setup"); await P.look("machine picker");
  const makes = await p.$$eval("[data-act=machmake]", b => b.map(x => x.dataset.v));
  for (const mk of makes) {
    await P.tap(`[data-act=machmake][data-v="${mk}"]`); await P.look("make " + mk);
    if (mk === "Custom") { P.ok(await P.count('[data-path="mdraft.travel_x"]') === 1 && await P.count("[data-act=machsave]") === 1, "Custom opens its fields and Save"); continue; }
    const n = await P.count("[data-act=machmodel]");
    for (let i = 0; i < n; i++) {
      const b = p.locator("[data-act=machmodel]").nth(i), name = await b.evaluate(x => x.firstChild.textContent);
      await P.tap(b); const said = await P.text(".mach-pick");
      if (!said.includes(name) || !await P.count("[data-act=machsave]")) P.ok(false, `${mk} ${name}: ${said}`);
      await P.look(`model ${mk} ${name}`);
    }
    P.ok(n > 0, `${mk}: ${n} model${n > 1 ? "s" : ""}, each says its travel and offers Save`);
  }
  await P.tap('[data-act=machmake][data-v="Carbide 3D"]'); await P.tap(p.locator("[data-act=machmodel]").first()); await P.tap("[data-act=machsave]");
  const back = await p.evaluate(() => [section, job.machine_id, machinePicked]);
  P.ok(back[1] === "Carbide 3D Shapeoko 4 Standard" && back[2], `Save keeps ${back[1]} and goes back (${back[0]})`);
  await P.tab("setup"); await P.look("machine tab");
  await P.tap("[data-act=machopen]"); await P.tap('[data-act=machmake][data-v="Custom"]'); await P.look("custom machine, with Cancel");
  await P.tap("[data-act=machcancel]");
  P.ok(await p.evaluate(() => job.machine_id) === "Carbide 3D Shapeoko 4 Standard", "Cancel keeps the machine there was");
  await P.tap("[data-act=machopen]"); await P.tap('[data-act=machmake][data-v="Custom"]');
  await p.fill('[data-path="mdraft.travel_x"]', "610"); await p.fill('[data-path="mdraft.travel_y"]', "610"); await P.tap("[data-act=machsave]");
  P.ok(await p.evaluate(() => job.travel_x === 610 && job.travel_y === 610), "a custom machine keeps the travel typed in");
  await P.tab("setup");
  await P.tap('[data-act=pick][data-path="units"][data-v="in"]'); await P.look("machine tab, inches");
}

async function threeSteps(P) {
  for (const g of ["Pockets", "Profiles"]) { await P.tap(`.opbar [data-act=grp][data-v="${g}"]`); await P.tap(P.p.locator(".opbar.sub [data-act=add]").first()); await P.idle(); }
  await P.tap('.opbar [data-act=grp][data-v="Engraving"]'); await P.tap('[data-act=add][data-op="engrave.ruler"]');
}
async function tabs(P) {   // the job's own tabs, with a job of a few steps
  const { p } = P;
  await P.fresh();
  await P.tab("stock"); await P.look("stock tab");
  await P.tab("ops"); await P.look("operations tab, empty");
  await threeSteps(P);
  await p.waitForTimeout(30); await P.look("a new step's notice"); await P.idle();
  await P.look("three steps");
  const at = i => `.step:nth-child(${i})`;
  await P.tap(`${at(3)} [data-act=up]`); P.ok(await p.evaluate(() => job.steps[1].op) === "engrave.ruler", "a step moves up by tapping");
  await P.tap(`${at(2)} [data-act=dup]`); P.ok(await p.evaluate(() => job.steps.length) === 4, "Duplicate works by tapping");
  await P.tap(`${at(2)} [data-act=del]`); P.ok(await p.evaluate(() => job.steps.length) === 3, "Delete works by tapping");
  await P.look("deleted, with Undo"); await P.tap("#undo button"); P.ok(await p.evaluate(() => job.steps.length) === 4, "Undo works by tapping");
  await P.tap(`${at(1)} .step-h .name`); await P.look("a step folded");
  await P.tab("tools"); await P.look("tools tab"); await P.tap("[data-act=addtool]"); await P.look("tools tab, one more");
  await p.selectOption(".tool-bit select >> nth=0", { index: 3 }); await P.look("bit changed"); await P.idle();
  await p.evaluate(() => document.querySelector("#undo")?.remove());
  await P.tap("[data-act=autofeeds]"); await P.look("Auto feeds, no material");
  for (const g of await p.$$eval("[data-act=autogrp]", b => b.map(x => x.dataset.v))) { await P.tap(`[data-act=autogrp][data-v="${g}"]`); await P.look("Auto feeds " + g); }
  await P.tap('[data-act=autogrp][data-v="Plastic"]'); await P.tap('[data-act=automat][data-v="Cast acrylic"]'); await P.look("Auto feeds, cast acrylic");
  await P.tap(p.locator("[data-act=autotool]").first()); await P.look("Auto feeds, a bit open");
  await P.tap("[data-act=autodone]"); await P.tab("ops"); await p.evaluate(() => { job.steps.forEach(s => open.add(s.id)); renderJob(); }); await P.look("steps with Auto numbers");
  await P.tap('.step.open [data-path$="params.stepdown"]'); await p.keyboard.type("1"); await p.evaluate(() => document.activeElement.blur()); await p.waitForTimeout(50); await P.look("a number of your own");
  await P.idle();
  await P.fresh({ probe_start: "XYZ corner", tool_change: "probe Z", tc_at: true, tc_x: 0, tc_y: -80 }); await threeSteps(P); await P.idle();
  await p.evaluate(() => document.querySelector("#undo")?.remove()); await P.look("an older job's touch plate");
  const out = p.locator(".job-m .fixit:visible, #msgs .fixit:visible"), n = await out.count();
  for (let i = 0; i < n; i++) { await P.tap(out.first()); await P.idle(); }
  P.ok(n === 2 && await p.evaluate(() => !/G38|Y-80/.test(result.gcode)), "an older job's touch plate and bit-change place go with a tap each");
}

async function help(P) {   // tap help (1.11.3): an "i" opens its line under the field or op, a second tap or a tap elsewhere closes it
  const { p } = P;
  const openLine = () => p.evaluate(() => { const h = [...document.querySelectorAll(".hl")].filter(e => !e.hidden); return h.length === 1 ? h[0].textContent.trim() : h.length ? h.length + " open" : ""; });
  // a finger's 36 px round the "i" lands on it, without making its row taller
  const reach = sel => p.evaluate(s => { const b = document.querySelector(s), r = b.getBoundingClientRect(), x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2, d = matchMedia("(pointer:coarse)").matches ? 17 : 13;
    const miss = [[x - d, y], [x + d, y], [x, y - d], [x, y + d]].map(([a, c]) => document.elementFromPoint(a, c)).filter(e => e?.closest(".hi") !== b);
    return miss.length ? "covered by " + miss.map(e => e ? e.tagName.toLowerCase() + (e.className ? "." + e.className : "") : "nothing").join(", ") : ""; }, sel);
  await P.fresh(); await P.tab("stock");
  P.ok(await P.count("#pane-job .hi") >= 4, `the Stock tab has an "i" on each field with help (${await P.count("#pane-job .hi")})`);
  const r1 = await reach('#pane-job .hi[data-h="help-stock_w"]'); P.ok(!r1, "the Width (X) \"i\" is big enough for a finger " + r1);
  await P.tap('.hi[data-h="help-stock_w"]');
  P.ok(/Leave 0/.test(await openLine()), "a tap opens its help: " + await openLine());
  P.ok(await p.evaluate(() => !document.activeElement?.matches("input,select,textarea")), "and doesn't open the keyboard on the field's box");
  await P.look("stock tab, help open");
  await P.tap('.hi[data-h="help-stock_w"]'); P.ok(await openLine() === "", "a second tap closes it");
  await P.tap('.hi[data-h="help-stock_t"]'); P.ok(/thickness/.test(await openLine()), "another field's help opens");
  await P.tap('.hi[data-h="help-zero"]'); P.ok(/X0 Y0/.test(await openLine()), "and moves to the one tapped last: " + await openLine());
  await P.tap('[data-path="name"]'); P.ok(await openLine() === "", "a tap anywhere else closes it");
  await P.tab("ops");
  await P.tap('.opbar > .hi'); const rows = await p.locator(".oph .hl:visible .hr").count();
  P.ok(rows >= 8, `the op row's "i" lists its buttons (${rows} lines)`); await P.look("op row help");
  await P.tap('.opbar [data-act=grp][data-v="Holes"]'); await P.tap('.opbar.sub > .hi');
  P.ok(/Bolt circle/.test(await openLine()), "a group's \"i\" lists its operations"); await P.look("Holes help");
  await P.tap('[data-act=add][data-op="drill.boltcircle"]'); await P.idle();
  const was = await p.evaluate(() => open.has(job.steps[0].id));
  await P.tap(".step .step-h .hi"); P.ok(/circle/.test(await openLine()) && await p.evaluate(() => open.has(job.steps[0].id)) === was, "a step's \"i\" shows what it does, and doesn't fold the step");
  await P.look("step help open");
  await p.evaluate(() => { open.add(job.steps[0].id); renderJob(); });
  const fh = await p.evaluate(() => document.querySelector(".step .grid .hi")?.dataset.h);
  await P.tap(`.step .grid .hi[data-h="${fh}"]`); P.ok(!!await openLine(), "a step's field help opens: " + await openLine());
  await P.idle(); P.ok(!!await openLine(), "and stays open when the job is worked out again"); await P.look("step field help open");
  await P.tab("setup"); await P.tap('.hi[data-h="help-safe_z"]'); P.ok(/clamps/.test(await openLine()), "the Machine tab's fields have help too"); await P.look("machine help");
}

const meets = (a, b) => a && b && Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top);
async function views(P) {   // the preview, the G-code, the font list and the scanner
  const { p } = P;
  await P.fresh(); await threeSteps(P); await P.idle();
  await P.pane("view"); await P.look("preview");
  for (const v of ["side", "sim", "top"]) { await P.tap(`#viewmode [data-v="${v}"]`); await p.waitForTimeout(150); await P.look("preview " + v); }
  await P.room("three steps");
  if (!DESK) {   // one finger moves the picture, two zoom it
    const touch = await p.context().newCDPSession(p), at = () => p.evaluate(() => [view.ox, view.oy, view.s]), was = await at();
    const [cx, cy] = await p.evaluate(() => { const c = document.querySelector("#cv").getBoundingClientRect(); return [c.left + c.width / 2, c.top + c.height / 2]; });
    const send = (type, ...pts) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], id) => ({ x: cx + x, y: cy + y, id })) });
    await send("touchStart", [0, 0]); await send("touchMove", [20, 10]); await send("touchMove", [40, 20]); await send("touchEnd"); const moved = await at();
    P.ok(Math.abs(moved[0] - was[0] - 40) < 2 && Math.abs(moved[1] - was[1] - 20) < 2 && moved[2] === was[2], "a finger moves the preview");
    await send("touchStart", [-30, 0], [30, 0]); await send("touchMove", [-40, 0], [40, 0]); await send("touchMove", [-60, 0], [60, 0]); await send("touchEnd"); const zoomed = await at();
    P.ok(zoomed[2] > 1.4 * was[2], `two fingers zoom it (${(zoomed[2] / was[2]).toFixed(2)} x)`);
    await p.waitForTimeout(300);   // as a person would: a tap within 100 ms of lifting two fingers is sometimes not a click (Edge drops it)
    await P.tap("#fit"); P.ok(Math.abs((await at())[2] - was[2]) < 1e-6, "Fit brings the whole job back");
  }
  await p.evaluate(() => { job.steps[0].params.depth = 60; }); await P.idle(); await P.look("preview with a message"); await p.evaluate(() => { job.steps[0].params.depth = 5; }); await P.idle();
  await P.pane("code"); await P.look("G-code");
  P.ok((await P.text("#gcode")).length > 200, "the G-code tab shows the program");
  await P.tap("#resume"); await p.waitForTimeout(200); await P.look("resume"); await p.keyboard.press("Escape"); await p.waitForTimeout(50);
  await p.evaluate(() => { for (const b of document.querySelectorAll("dialog[open]")) b.close(); });
  await P.pane("job"); await P.tap(".step:nth-child(1) [data-act=dup]"); await P.tap(".step:nth-child(2) [data-act=del]"); await P.idle(); await P.pane("code");
  await p.evaluate(() => { delete window.showDirectoryPicker; }); await P.tap("#dl"); await p.waitForFunction(() => [...document.querySelectorAll("body > div")].some(d => d.style.zIndex === "99999"), null, { timeout: 20000 });
  const [toast, undo, nav] = await p.evaluate(() => ["body > div[style*='z-index:99999'], body > div[style*='z-index: 99999']", "#undo", ".nav"].map(q => { const e = document.querySelector(q), r = e?.getBoundingClientRect(); return r && r.width ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null; }));
  P.ok(toast && undo && !meets(toast, undo) && !meets(toast, nav) && !meets(undo, nav) && toast.right <= WIDTH && toast.left >= 0, "Save .nc says where the file went, clear of the tabs and of Undo");
  await P.look("saving the G-code");
  await P.pane("job"); await P.fresh(); await P.tap('.opbar [data-act=grp][data-v="Projects"]'); await P.tap('[data-act=add][data-op="box.panels"]'); await P.idle();
  await P.pane("code"); await P.look("G-code with long lines"); await P.pane("view"); await P.look("preview with long notes"); await P.room("box panels");
  await P.pane("job");
  if (HAS_HB) {
    await P.fresh(); await P.tap('.opbar [data-act=grp][data-v="Engraving"]'); await P.tap('[data-act=add][data-op="text.lettering"]'); await p.waitForTimeout(80);
    await P.tap("[data-act=pickfont]"); await p.waitForSelector(".fp-row", { timeout: 20000 }); await p.waitForTimeout(ONLINE ? 600 : 50); await P.look("font list"); await p.keyboard.press("Escape"); await p.evaluate(() => { const b = document.querySelector(".fp-back"); if (b) b.hidden = true; });
  }
  await P.fresh(); await P.pane("code"); await P.tap("#scanbtn"); await p.waitForTimeout(100); await P.look("scanner, no file");
  P.ok(await p.evaluate(() => document.querySelector("#pane-job").clientWidth > 0), "Scan opens the scanner from any tab");
  await p.setInputFiles("#scanfile", { name: "bracket from fusion.nc", mimeType: "text/plain", buffer: Buffer.from(FILE) }); await p.waitForSelector(".scansum", { timeout: 20000 });
  P.ok(/error|warning/.test(await P.text(".scansum")), "the scanner reads a file: " + (await P.text(".scansum .big")));
  await P.look("scanner, a file"); await p.evaluate(() => document.querySelectorAll("#pane-job details").forEach(d => { d.open = true; })); await P.look("scanner, settings open");
  if (fs.existsSync(SCANNER)) {
    await p.goto("https://phone.test/gscan.html"); await p.waitForTimeout(200); await P.look("scanner-only page");
    await p.setInputFiles("#scanfile", { name: "bracket from fusion.nc", mimeType: "text/plain", buffer: Buffer.from(FILE) }); await p.waitForSelector(".scansum", { timeout: 20000 });
    P.ok(/error|warning/.test(await P.text(".scansum")), "the scanner-only page reads a file"); await P.look("scanner-only page, a file");
    await P.pane("code"); await P.look("scanner-only page, G-code");
  }
}

(async () => {
  let browser;
  for (const channel of ["msedge", "chrome"]) { try { browser = await chromium.launch({ channel, headless: true }); break; } catch (e) { /* the next one */ } }
  if (!browser) { console.log("neither Edge nor Chrome is on this computer"); process.exit(1); }
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  { const p = await browser.newPage(); PNG = Buffer.from(await p.evaluate(() => { const c = document.createElement("canvas"); c.width = 160; c.height = 120; const g = c.getContext("2d"), f = g.createRadialGradient(80, 60, 5, 80, 60, 70); f.addColorStop(0, "#fff"); f.addColorStop(1, "#000"); g.fillStyle = f; g.fillRect(0, 0, 160, 120); return c.toDataURL("image/png").split(",")[1]; }), "base64"); await p.close(); }
  const third = Math.ceil(OPS.length / 3), PARTS = { ops1: P => ops(P, OPS.slice(0, third)), ops2: P => ops(P, OPS.slice(third, 2 * third)), ops3: P => ops(P, OPS.slice(2 * third)), machine, tabs, views, help };
  const want = args.filter(a => PARTS[a]), logs = await Promise.all((want.length ? want : Object.keys(PARTS)).map(async part => {
    const P = await phone(browser, part);
    try { await PARTS[part](P); } catch (e) { P.ok(false, "stopped: " + String(e.stack || e).slice(0, 700)); if (SHOTS) await P.p.screenshot({ path: path.join(SHOTS, `${part}-stopped.png`) }); }
    P.ok(!P.errs.length, P.errs.length ? "page errors: " + [...new Set(P.errs)].slice(0, 4).join(" | ") : "no page errors");
    await P.done(); return P.log;
  }));
  console.log(logs.flat().join("\n"));
  for (const [what, where] of seen) { fails++; console.log(`FAIL  ${what}   [${where.length > 3 ? where.length + " screens, first: " + where[0] : where.join("; ")}]`); }
  if (!seen.size) console.log(`ok    nothing cut off, off the screen, overlapping or too small on any screen (${WIDTH} px wide${DESK ? ", with a mouse" : ""})`);
  await browser.close();
  console.log(fails ? fails + " FAILED" : "all passed"); process.exit(fails ? 1 : 0);
})().catch(e => { console.log("FAILED", e); process.exit(1); });
