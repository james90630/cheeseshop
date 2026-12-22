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
  ok(tab() && tab().classList.contains("need"), "fresh visit: Machine tab lit");
  tab().click();
  ok(d.querySelectorAll('.opbar.mach [data-act="machmake"]').length === 12, "makes: " + d.querySelectorAll('.opbar.mach [data-act="machmake"]').length + " buttons (11 makes + Custom)");
  ok(!d.querySelector('.mach-cur') && !d.querySelector('[data-path="travel_x"]'), "nothing else shows before a pick");
  d.querySelector('[data-act="machmake"][data-v="Lunyee"]').click();
  const models = [...d.querySelectorAll('.opbar.sub.mach [data-act="machmodel"]')].map(b => b.textContent);
  ok(models.length === 2 && /3018 Pro Max/.test(models[0]), "Lunyee opens to its models: " + models.join(", "));
  d.querySelector('[data-act="machmodel"]').click();
  const j = JSON.parse(w.localStorage.getItem("cheeseshop.job.v1") || "{}");
  const cur = d.querySelector('.mach-cur');
  ok(cur && /Lunyee 3018 Pro Max/.test(cur.textContent) && /Change/.test(cur.textContent), "picked: one line " + (cur && cur.textContent.trim().replace(/\s+/g, " ")));
  ok(/300 × 180 × 80 mm travel/.test(d.querySelector(".mach-info")?.textContent || "") && /up to 12,000 rpm/.test(d.querySelector(".mach-info").textContent), "info: " + d.querySelector(".mach-info")?.textContent);
  ok(!d.querySelector('.opbar.mach') && !tab().classList.contains("need"), "picker folded, tab no longer lit");
  cur.click();
  ok(d.querySelector('.opbar.mach') && d.querySelector('.opbar.sub.mach') && /Keep/.test(d.querySelector('.mach-cur').textContent), "Change opens the picker at the current make, with Keep");
  d.querySelector('[data-act="machmake"][data-v="Generic"]').click();
  [...d.querySelectorAll('[data-act="machmodel"]')].find(b => /6040/.test(b.textContent)).click();
  ok(/Mach3\/4/.test(d.querySelector('.mach-cur').textContent), "6040 sets Mach3/4");
  d.querySelector('.mach-cur').click(); d.querySelector('[data-act="machmake"][data-v="Custom"]').click();
  ok(/Custom machine/.test(d.querySelector('.mach-cur').textContent) && d.querySelector('[data-path="travel_x"]')?.value === "600", "Custom keeps the 6040's numbers to start from: X " + d.querySelector('[data-path="travel_x"]')?.value);
  d.querySelector('[data-act="pick"][data-path="units"][data-v="in"]')?.click();
  ok(Math.abs(+d.querySelector('[data-path="travel_x"]').value - 23.622) < 0.01, "inches: travel converts to " + d.querySelector('[data-path="travel_x"]').value);
  console.log(errs.length ? "page errors: " + errs.slice(0, 3).join(" | ") : "no page errors");
  console.log(fails ? fails + " FAILED" : "all passed"); process.exit(fails ? 1 : 0);
}, 1500);
