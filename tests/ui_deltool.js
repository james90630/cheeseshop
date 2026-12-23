// Deleting tools in the built page, also tools that steps use (happy-dom).
//   node tests/ui_deltool.js out/cheeseshop.html     (HAPPYDOM=path/to/happy-dom if it isn't installed globally)
const { Window } = require(process.env.HAPPYDOM ? require("path").resolve(process.env.HAPPYDOM) : "happy-dom");
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const REPO = path.join(__dirname, "..");
const META = execFileSync(process.env.PYTHON || "python3", ["-c", "from cheeseshop import api; print(api.list_ops_json())"], { cwd: path.join(REPO, "src"), encoding: "utf8", maxBuffer: 1 << 26 });
let html = fs.readFileSync(process.argv[2], "utf8");
html = html.replace(/<script type="text\/x-python"[\s\S]*?<\/script>/g, "").replace(/<script type="text\/x-engine"[\s\S]*?<\/script>/g, "");
// happy-dom runs each script in its own scope: join the page's plain scripts into one, and hand out onHost
{ const plain = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const body = plain.map(m => m[1]).join("\n;\n") + "\n;window.onHost = onHost; window.__run = c => eval(c);";
  for (const m of plain) html = html.replace(m[0], () => "");
  globalThis.__body = body; }
const w = new Window({ url: "https://example.test/cheeseshop.html", settings: { disableJavaScriptFileLoading: true, disableCSSFileLoading: true } });
w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: () => () => ({}) });
w.confirm = () => true; w.alert = () => {}; w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
w.Worker = class { constructor() {} postMessage() {} terminate() {} };
const errs = []; w.addEventListener("error", e => errs.push(String(e.message || e.error)));
w.document.write(html);
{ const sc = w.document.createElement("script"); sc.textContent = globalThis.__body; w.document.body.appendChild(sc); }
const d = w.document; let fails = 0;
const ok = (c, m) => { console.log((c ? "ok  " : "FAIL") + "  " + m); if (!c) fails++; };
const q = s => d.querySelector(s), qa = s => [...d.querySelectorAll(s)];
const saved = () => JSON.parse(w.localStorage.getItem("cheeseshop.job.v1") || "{}");
const typeIn = (el, v) => { el.dispatchEvent(new w.Event("focusin", { bubbles: true })); el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); el.dispatchEvent(new w.Event("focusout", { bubbles: true })); };
const run = code => w.__run(code);
setTimeout(() => {
  try { w.onHost({ type: "ready", meta: META }); } catch (e) { console.log("ready:", e.message); }
  const tdiv = () => qa("#undo span").map(x => x.textContent).filter(t => /^Deleted T/.test(t));
  q('.menu [data-v="ops"]').click();
  q('[data-act="grp"][data-v="Pockets"]').click();   // pockets sit under one button
  q('[data-act="add"][data-op="pocket.rect"]').click();
  q('[data-act="add"][data-op="pocket.rect"]').click();
  q('.menu [data-v="tools"]').click();
  q('[data-act="addtool"]').click();
  q('[data-act="addtool"]').click();
  ok(Object.keys(saved().tools).join() === "1,2,3", "three tools");
  run("job.steps[0].tool = 3; job.steps[1].tool = 3; renderJob(); schedule()");
  const rows = qa(".tool-used").map(e => e.textContent);
  ok(rows.join("|") === "not used yet|not used yet|used by steps 1, 2", "each tool row says which steps use it: " + rows.join(" | "));
  ok(/steps 1, 2 move to another tool/.test(q('[data-act="deltool"][data-n="3"]').title), "the delete button says the steps move");
  let alerted = 0; w.alert = () => alerted++;
  q('[data-act="deltool"][data-n="3"]').click();
  let j = saved();
  ok(Object.keys(j.tools).join() === "1,2" && j.steps.every(s => s.tool === 2) && !alerted, "deleting T3 while steps 1 and 2 use it works: they move to T2, the nearest, no dialog");
  ok(tdiv().some(t => t === "Deleted T3; steps 1, 2 now use T2"), "a short notice says what happened: " + tdiv().join(" | "));
  ok(q(".tool-used") && /used by steps 1, 2/.test(qa(".tool-used")[1].textContent), "T2's row now says steps 1, 2");
  q('[data-act="deltool"][data-n="1"]').click();
  q('[data-act="deltool"][data-n="2"]').click();
  j = saved();
  ok(Object.keys(j.tools).join() === "1" && j.steps.every(s => s.tool === 1) && j.tools["1"].name === "Tool 1" && !alerted, "deleting the last tool leaves a fresh blank T1 with the steps on it");
  ok(tdiv().some(t => /^Deleted T2; T1 is a new blank tool; steps 1, 2 now use T1$/.test(t)), "and says so");
  // Change bit and Undo
  const change = (sel, v) => { const el = q(sel); el.value = String(v); el.dispatchEvent(new w.Event("change", { bubbles: true })); };
  const bit = run("CSFeeds.BITS.findIndex(b => b.name === 'Upcut 1/4 in')");
  change('select[data-bit-tool="1"]', bit);
  ok(saved().tools["1"].name === "Upcut 1/4 in" && saved().tools["1"].diameter === 6.35, "Change bit on a tool sets its name and size");
  q("#undo button").click();
  ok(saved().tools["1"].name === "Tool 1", "Undo puts the bit back");
  q('.menu [data-v="ops"]').click();
  q(".step-h").click();
  if (!q('select[data-bit-step="0"]')) q(".step-h").click();
  change('select[data-bit-step="0"]', bit);
  j = saved();
  ok(j.steps[0].tool === 2 && j.steps[1].tool === 1 && j.tools["2"].name === "Upcut 1/4 in" && j.tools["1"].name === "Tool 1", "a step sharing its tool gets a new one; the other step keeps T1");
  q('[data-act="del"][data-i="0"]').click();
  ok(saved().steps.length === 1, "step deleted");
  q("#undo button").click();
  ok(saved().steps.length === 2, "Undo brings the step back");
  q('[data-act="del"][data-i="0"]').click();
  q('.menu [data-v="ops"]').click();
  run("job.steps.push(Object.assign(JSON.parse(JSON.stringify(job.steps[0])), { id: 'x2' })); job.tools = { 1: job.tools[1] }; job.steps.forEach(s => s.tool = 1); renderJob(); schedule()");
  q('.menu [data-v="tools"]').click();
  // with Auto feeds on, moved steps get feeds for their new tool
  q('[data-act="addtool"]').click();
  run("job.tools[2].diameter = 6.35; job.steps[0].tool = 2; renderJob(); schedule()");
  q('[data-act="autofeeds"]').click();
  q('[data-act="autogrp"][data-v="Hardwood"]').click();
  q('[data-act="automat"][data-v="Red oak"]').click();
  const sdBefore = saved().steps[0].params.stepdown;
  run("job.tools[1].diameter = 1.5; renderJob()");
  q('[data-act="autodone"]').click();
  q('.menu [data-v="tools"]').click();
  q('[data-act="deltool"][data-n="2"]').click();
  j = saved();
  ok(j.steps[0].tool === 1 && j.steps[0].params.stepdown !== sdBefore, `Auto feeds on: the moved step's depth follows its new bit (${sdBefore} to ${j.steps[0].params.stepdown})`);
  console.log(errs.length ? "page errors: " + errs.slice(0, 3).join(" | ") : "no page errors");
  console.log(fails ? fails + " FAILED" : "all passed"); process.exit(fails || errs.length ? 1 : 0);
}, 800);
