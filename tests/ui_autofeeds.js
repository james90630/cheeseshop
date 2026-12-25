// Auto feeds in the built page (happy-dom; no Python: the op list comes from the library directly).
//   node tests/ui_autofeeds.js out/cheeseshop.html     (HAPPYDOM=path/to/happy-dom if it isn't installed globally)
const { Window } = require(process.env.HAPPYDOM ? require("path").resolve(process.env.HAPPYDOM) : "happy-dom");
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const REPO = path.join(__dirname, "..");
const META = execFileSync(process.env.PYTHON || "python3", ["-c", "from cheeseshop import api; print(api.list_ops_json())"], { cwd: path.join(REPO, "src"), encoding: "utf8", maxBuffer: 1 << 26 });
let html = fs.readFileSync(process.argv[2], "utf8");
html = html.replace(/<script type="text\/x-python"[\s\S]*?<\/script>/g, "").replace(/<script type="text\/x-engine"[\s\S]*?<\/script>/g, "");
// happy-dom runs each script in its own scope: join the page's plain scripts into one, and hand out onHost
{ const plain = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const body = plain.map(m => m[1]).join("\n;\n") + "\n;window.onHost = onHost;";
  for (const m of plain) html = html.replace(m[0], () => "");
  globalThis.__body = body; }
const errs = [];
function open(job) {   // the page in a window of its own, with this job saved from last time
  const w = new Window({ url: "https://example.test/cheeseshop.html", settings: { disableJavaScriptFileLoading: true, disableCSSFileLoading: true } });
  w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: () => () => ({}) });
  w.confirm = () => true; w.alert = () => {}; w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.Worker = class { constructor() {} postMessage() {} terminate() {} };
  w.addEventListener("error", e => errs.push(String(e.message || e.error)));
  if (job) w.localStorage.setItem("cheeseshop.job.v1", JSON.stringify(job));
  w.document.write(html);
  const sc = w.document.createElement("script"); sc.textContent = globalThis.__body; w.document.body.appendChild(sc);
  return w;
}
const w = open();
const d = w.document; let fails = 0;
const ok = (c, m) => { console.log((c ? "ok  " : "FAIL") + "  " + m); if (!c) fails++; };
const q = s => d.querySelector(s), qa = s => [...d.querySelectorAll(s)];
const saved = () => JSON.parse(w.localStorage.getItem("cheeseshop.job.v1") || "{}");
const typeIn = (el, v) => { el.dispatchEvent(new w.Event("focusin", { bubbles: true })); el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); el.dispatchEvent(new w.Event("focusout", { bubbles: true })); };
setTimeout(() => {
  try { w.onHost({ type: "ready", meta: META }); } catch (e) { console.log("ready:", e.message); }
  // machine: Shapeoko 4 (hobby, 5000, Carbide dial)
  q('.menu [data-v="setup"]').click();
  q('[data-act="machmake"][data-v="Carbide 3D"]').click();
  qa('[data-act="machmodel"]').find(b => /Shapeoko 4 Standard/.test(b.textContent)).click();
  ok(/hobby machine, cuts up to 5,000 mm\/min/.test(q(".mach-pick")?.textContent || ""), "model shows its build and top feed: " + (q(".mach-pick")?.textContent || "").replace(/\s+/g, " "));
  q('[data-act="machsave"]').click();
  ok(saved().mclass === "hobby" && saved().cut_max === 5000 && saved().dial === "carbide", "Save stores class, top feed and dial");
  const menu = qa(".menu .ib").map(b => b.dataset.v || b.dataset.act);
  ok(menu.join(",") === "stock,tools,autofeeds,ops,setup", "Auto sits beside Tools: " + menu.join(","));
  const before = JSON.stringify(saved().tools);
  q('[data-act="autofeeds"]').click();
  ok(q(".autop") && !saved().feeds && JSON.stringify(saved().tools) === before, "Auto opens; nothing changes until a material is picked");
  q('[data-act="autogrp"][data-v="Hardwood"]').click();
  ok(qa('[data-act="automat"]').length === 13, "Hardwood opens to its 13 species");
  q('[data-act="automat"][data-v="Red oak"]').click();
  let t1 = saved().tools["1"];
  ok(saved().feeds?.mat === "Red oak" && saved().feeds.level === "standard", "material picked: Auto feeds on, Standard");
  ok(t1.rpm === 18000 && t1.feed > 1100 && t1.feed < 1800 && t1.plunge > 250 && t1.plunge < 450, `T1 1/4 flat in red oak on a Shapeoko 4: ${t1.rpm} rpm, F${t1.feed}, Fz${t1.plunge}`);
  ok(/dial 3/.test(q(".bitrow")?.textContent || ""), "bit row shows the router dial: " + q(".bitrow").textContent.replace(/\s+/g, " "));
  // add a pocket and a drill step
  q('[data-act="autodone"]').click();
  ok(!q(".autop"), "Done folds the panel");
  q('.menu [data-v="ops"]').click();
  q('[data-act="grp"][data-v="Pockets"]').click();   // pockets sit under one button
  q('[data-act="add"][data-op="pocket.rect"]').click();
  let s0 = saved().steps[0];
  ok(s0.params.stepdown > 2 && s0.params.stepdown < 3.2 && s0.params.stepover === 40 && s0.params.ramp_angle === 3, `pocket gets depth ${s0.params.stepdown}, stepover ${s0.params.stepover}%, ramp ${s0.params.ramp_angle}°`);
  ok(q('label.f.auto [data-path="steps.0.params.stepdown"]'), "its depth per pass is marked auto");
  typeIn(q('[data-path="steps.0.params.stepdown"]'), "2");
  ok(saved().steps[0].mine?.stepdown === true && q('label.f.mine [data-path="steps.0.params.stepdown"]'), "typing over it makes it yours (gold)");
  q('[data-act="autofeeds"]').click();
  q('[data-act="autolevel"][data-v="gentle"]').click();
  s0 = saved().steps[0]; t1 = saved().tools["1"];
  ok(s0.params.stepdown === 2 && s0.params.stepover === 40 && t1.feed > 800 && t1.feed < 1100, `Gentle: your 2 mm stays, feed drops to ${t1.feed}`);
  q('[data-act="autoback"][data-path="steps.0.params.stepdown"]').click();
  ok(!saved().steps[0].mine.stepdown && saved().steps[0].params.stepdown < 2, "↺ auto puts it back: " + saved().steps[0].params.stepdown);
  // bit picker: swap T1 for an O-flute after switching to acrylic
  q('[data-act="autogrp"][data-v="Plastic"]').click();
  q('[data-act="automat"][data-v="Cast acrylic"]').click();
  q('[data-act="autotool"][data-n="1"]').click();
  const first = q(".bitpick .bdg")?.textContent, firstName = q(".bitpick .bn")?.textContent;
  ok(first === "Best" && /O-flute/.test(firstName), `bit list for acrylic pocketing ranks ${firstName} first (${first})`);
  qa(".bitpick").find(b => /O-flute 1\/4/.test(b.textContent)).click();
  t1 = saved().tools["1"];
  ok(t1.cut === "oflute" && t1.flutes === 1 && t1.diameter === 6.35 && t1.rpm <= 18000, `T1 swapped: ${t1.name}, ${t1.flutes} flute, ${t1.rpm} rpm, F${t1.feed}`);
  // typed tool feed stays through a material change
  q('.menu [data-v="tools"]').click();
  typeIn(q('[data-path="tools.1.feed"]'), "1234");
  q('[data-act="autogrp"][data-v="Metal"]').click(); q('[data-act="automat"][data-v="Aluminium"]').click();
  t1 = saved().tools["1"];
  ok(t1.feed === 1234 && t1.mine.feed && t1.plunge < 600, `your tool feed stays (F${t1.feed}); the rest follow aluminium (Fz${t1.plunge})`);
  ok(/air blast/.test(q(".autop").textContent), "aluminium carries its note");
  // inches
  q('.menu [data-v="setup"]').click();
  q('[data-act="pick"][data-path="units"][data-v="in"]').click();
  t1 = saved().tools["1"];
  ok(saved().units === "in" && t1.diameter === 0.25 && t1.plunge < 25, `inches: T1 ${t1.diameter} in, Fz ${t1.plunge} in/min`);
  // off
  q('[data-act="autooff"]').click();
  const keep = JSON.stringify(saved().tools);
  ok(!saved().feeds && !q(".amk"), "Turn off: no Auto marks");
  ok(JSON.stringify(saved().tools).length > 10 && keep === JSON.stringify(saved().tools), "numbers stay as they were");
  // a job saved by 1.11.0 with Auto on (feeds twice too hard) opens with today's numbers; typed ones stay
  const old = { units: "mm", post: "grbl", stock_w: 300, stock_d: 200, stock_t: 19, mclass: "hobby", cut_max: 4000, spindle_min: 10000, spindle_max: 30000, feeds: { mat: "Pine", level: "standard" },
    tools: { 1: { name: "1/4 flat", diameter: 6.35, type: "flat", angle: 0, cut: "up", flutes: 2, rpm: 18000, feed: 3703, plunge: 900, center_cut: true, mine: { plunge: true } } },
    steps: [{ id: "s1", op: "pocket.rect", tool: 1, enabled: true, mine: {}, params: { stepdown: 9.08, stepover: 45, ramp_angle: 4 } }] };
  for (const [what, job] of [["Auto on", old], ["Auto off", { ...old, feeds: undefined }]]) {
    const w2 = open(job), now = () => JSON.parse(w2.localStorage.getItem("cheeseshop.job.v1")), bar = () => w2.document.querySelector("#undo:not([hidden])");
    w2.onHost({ type: "ready", meta: META });
    const f = [...w2.document.querySelectorAll('[data-path="tools.1.feed"]')].map(e => +e.value), said = bar()?.textContent || "";
    w2.document.querySelector('.menu [data-v="tools"]').click();
    const t = +w2.document.querySelector('[data-path="tools.1.feed"]').value, pl = +w2.document.querySelector('[data-path="tools.1.plunge"]').value;
    if (what === "Auto on") {
      ok(t > 1700 && t < 1950 && pl === 900 && /Auto feeds updated/.test(said), `an old job with Auto on: feed 3703 is now ${t}, your plunge of 900 stays, and it says so: ${said}`);
      w2.document.querySelector('.menu [data-v="ops"]').click();
      const deep = () => +(w2.document.querySelector('[data-path="steps.0.params.stepdown"]') || w2.document.querySelector('[data-act="toggle"]')?.click() || w2.document.querySelector('[data-path="steps.0.params.stepdown"]'))?.value;
      ok(deep() > 3 && deep() < 4, `its pocket goes ${deep()} mm a pass, not 9.08`);
      bar().querySelector("button").click();
      ok(deep() === 9.08, "Undo gives the old numbers back");
    } else ok(t === 3703 && !said, "with Auto off a job opens as it was saved");
  }
  console.log(errs.length ? "page errors: " + errs.slice(0, 3).join(" | ") : "no page errors");
  console.log(fails ? fails + " FAILED" : "all passed"); process.exit(fails ? 1 : 0);
}, 800);
