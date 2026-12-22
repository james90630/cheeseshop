// The Machine picker in the built page (jsdom; no Python: the op list comes from the library directly).
//   node tests/ui_machine.js out/cheeseshop.html      (JSDOM=path/to/jsdom if it isn't installed globally)
const { JSDOM, VirtualConsole } = require(process.env.JSDOM ? require("path").resolve(process.env.JSDOM) : "jsdom");
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const META = execFileSync(process.env.PYTHON || "python3", ["-c", "from cheeseshop import api; print(api.list_ops_json())"],
  { cwd: path.join(__dirname, "..", "src"), encoding: "utf8", maxBuffer: 1 << 26 });
const html = fs.readFileSync(process.argv[2], "utf8");
const vc = new VirtualConsole(); const errs = [];
vc.on("jsdomError", e => errs.push(String(e.message || e).slice(0, 200)));
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, url: "https://example.test/cheeseshop.html", virtualConsole: vc,
  beforeParse(w) { w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: () => () => ({}) }); w.confirm = () => true; w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }; w.alert = () => {}; } });
const w = dom.window, d = w.document; let fails = 0;
const ok = (c, m) => { console.log((c ? "ok  " : "FAIL") + "  " + m); if (!c) fails++; };
setTimeout(() => { try { w.onHost({ type: "ready", meta: META }); } catch (e) { console.log("ready:", e.message); }
  console.log("menu:", !!d.querySelector(".menu"), "errs:", errs.slice(0,4).join(" || "));
  const tab = () => d.querySelector('.menu [data-v="setup"]');
  const q = s => d.querySelector(s), qa = s => [...d.querySelectorAll(s)];
  const saved = () => JSON.parse(w.localStorage.getItem("cheeseshop.job.v1") || "{}");
  const sec = () => qa(".menu .ib.on").map(b => b.dataset.v)[0];
  ok(tab() && tab().classList.contains("need"), "fresh visit: Machine tab lit");
  tab().click();
  ok(qa('.opbar.mach [data-act="machmake"]').length === 12, "makes: " + qa('.opbar.mach [data-act="machmake"]').length + " buttons (11 makes + Custom)");
  ok(!q('[data-act="machsave"]') && !q('[data-act="machcancel"]') && !q('[data-path="units"]'), "before a choice: no Save, no Cancel, the rest of the tab hidden");
  q('[data-act="machmake"][data-v="Lunyee"]').click();
  const models = qa('.opbar.sub.mach [data-act="machmodel"]').map(b => b.textContent);
  ok(models.length === 2 && /3018 Pro Max/.test(models[0]), "Lunyee opens to its models: " + models.join(", "));
  q('[data-act="machmodel"]').click();
  ok(/Lunyee 3018 Pro Max/.test(q(".mach-pick")?.textContent || "") && /300 × 180 × 80 mm travel/.test(q(".mach-pick").textContent) && q('[data-act="machsave"]'),
    "a model shows what it sets, with Save machine: " + (q(".mach-pick")?.textContent || ""));
  ok(tab().classList.contains("need") && !saved().machine_id, "nothing stored until Save");
  q('[data-act="machsave"]').click();
  ok(saved().machine_id === "Lunyee 3018 Pro Max" && saved().post === "grbl" && saved().travel_x === 300, "Save stores the machine");
  ok(sec() === "stock" && !tab().classList.contains("need"), "Save goes back to the Stock tab; Machine tab no longer lit");
  tab().click();
  ok(/Lunyee 3018 Pro Max/.test(q(".mach-cur")?.textContent || "") && /up to 12,000 rpm/.test(q(".mach-info").textContent) && q('[data-path="units"]'),
    "Machine tab: one line, its numbers, then the other settings: " + q(".mach-info").textContent);
  q(".mach-cur").click();
  ok(q('.opbar.sub.mach [data-act="machmodel"].on') && q('[data-act="machcancel"]') && !q('[data-path="units"]'), "Change opens at the current model, with Cancel; the rest hides");
  q('[data-act="machmake"][data-v="Generic"]').click();
  qa('[data-act="machmodel"]').find(b => /6040/.test(b.textContent)).click();
  q('[data-act="machcancel"]').click();
  ok(saved().machine_id === "Lunyee 3018 Pro Max" && /Lunyee/.test(q(".mach-cur").textContent) && sec() === "setup", "Cancel keeps the saved machine and stays on the tab");
  q(".mach-cur").click(); q('[data-act="machmake"][data-v="Generic"]').click();
  qa('[data-act="machmodel"]').find(b => /6040/.test(b.textContent)).click();
  q('.menu [data-v="tools"]').click(); tab().click();
  ok(saved().machine_id === "Lunyee 3018 Pro Max" && q(".mach-cur"), "leaving the tab drops an unsaved pick");
  q(".mach-cur").click(); q('[data-act="machmake"][data-v="Generic"]').click();
  qa('[data-act="machmodel"]').find(b => /6040/.test(b.textContent)).click();
  q('[data-act="machmake"][data-v="Custom"]').click();
  ok(q('[data-path="mdraft.travel_x"]')?.value === "600" && q('[data-act="machsave"]'), "Custom starts from the last model's numbers: X " + q('[data-path="mdraft.travel_x"]')?.value);
  const tx = q('[data-path="mdraft.travel_x"]'); tx.value = "500"; tx.dispatchEvent(new w.Event("input", { bubbles: true }));
  ok(!saved().travel_x || saved().travel_x === 300, "typing in Custom changes nothing until Save");
  q('[data-act="machsave"]').click();
  ok(saved().machine_id === "Custom" && saved().travel_x === 500 && saved().post === "mach" && sec() === "tools", "Custom saved (X 500, Mach3/4), back to the tab you came from (Tools)");
  tab().click();
  q('[data-act="pick"][data-path="units"][data-v="in"]')?.click();
  ok(/19\.69 × 15\.75/.test(q(".mach-info").textContent), "inches: travel converts: " + q(".mach-info").textContent);
  console.log(errs.length ? "page errors: " + errs.slice(0, 3).join(" | ") : "no page errors");
  console.log(fails ? fails + " FAILED" : "all passed"); process.exit(fails ? 1 : 0);
}, 1500);
