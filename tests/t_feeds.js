// Checks of the shared feeds table (adapters/feeds.js), run with Node:   node tests/t_feeds.js
// Every material, bit, operation, machine build and level must give sane numbers inside the
// machine's limits, and the G-code scanner must judge what Auto feeds sets as a proper chip.
"use strict";
const path = require("path");
const CSFeeds = global.CSFeeds = require(path.join(__dirname, "..", "adapters", "feeds.js"));
const G = require(path.join(__dirname, "..", "adapters", "gscan.js"));
let fails = 0, n = 0;
const check = (ok, msg) => { if (!ok) { console.log("FAIL  " + msg); fails++; } };
const say = (ok, msg) => { console.log((ok ? "ok  " : "FAIL") + "  " + msg); if (!ok) fails++; };
const MACH = [["light", 0, 10000, 1000, ""], ["hobby", 12000, 30000, 5000, "carbide"], ["hobby", 10000, 30000, 4000, "makita"],
              ["rigid", 7500, 24000, 10000, ""], ["hobby", 0, 0, 0, ""]];
const OPS = Object.keys(CSFeeds.KIND);
const KEYS = ["stepdown", "stepDown", "stepover", "finish_stepover", "adaptive_stepover", "adaptive_stepdown", "troch_step", "ramp_angle", "peck", "feed"];
for (const [g, mats] of CSFeeds.MATERIALS) for (const [mat] of mats) for (const [cls, lo, hi, top, dial] of MACH) for (const level of Object.keys(CSFeeds.LEVELS))
  for (const b of CSFeeds.BITS) {
    const c = { material: mat, level, mclass: cls, rpm_min: lo, rpm_max: hi, top, dial }, cap = top || 3000;
    const r = CSFeeds.tool(b, c); n++;
    const where = `${mat} ${cls} ${level} ${b.name}`;
    check([r.rpm, r.feed, r.plunge].every(v => Number.isFinite(v) && v > 0), `${where}: numbers ${r.rpm} ${r.feed} ${r.plunge}`);
    check(r.feed <= cap + 1 && r.plunge <= r.feed + 1, `${where}: feed ${r.feed} over the top ${cap}, or plunge ${r.plunge} over the feed`);
    check(!hi || (r.rpm >= lo - 50 && r.rpm <= hi + 50), `${where}: rpm ${r.rpm} outside ${lo} to ${hi}`);
    for (const op of OPS) {
      const s = CSFeeds.step(op, KEYS, b, c);
      for (const [k, v] of Object.entries(s)) check(Number.isFinite(v) && v >= 0, `${where} ${op}: ${k} = ${v}`);
      if (s.stepover !== undefined) check(s.stepover >= 5 && s.stepover <= 100, `${where} ${op}: stepover ${s.stepover}`);
      if (s.stepdown !== undefined) check(s.stepdown > 0 && s.stepdown <= b.d * 3, `${where} ${op}: depth ${s.stepdown} for a ${b.d} mm bit`);
      const f = CSFeeds.fit(b, CSFeeds.famOf(mat), op);
      check(!f || (f[0] >= 0 && f[0] <= 3 && f[1].length > 5), `${where} ${op}: fit ${f}`);
    }
  }
say(!fails, `${n} bit settings and ${n * OPS.length} step settings: finite, inside the machine's limits`);

// the bits the operations ask for by key (BIT_FOR in core/job.py, and the fixes that go with their messages)
const fs = require("fs"), PKG = path.join(__dirname, "..", "src", "cheeseshop"), asked = {};
for (const f of ["core/job.py", ...fs.readdirSync(path.join(PKG, "ops")).filter(x => x.endsWith(".py")).map(x => "ops/" + x)])
  for (const m of fs.readFileSync(path.join(PKG, f), "utf8").matchAll(/"(?:bit|add)":\s*"([^"]+)"(?:\s+if [^:}]*? else "([^"]+)")?/g)) for (const k of [m[1], m[2]]) if (k) (asked[k] ||= []).push(f);
const lost = Object.keys(asked).filter(k => !CSFeeds.bitByKey(k)), odd = Object.keys(asked).filter(k => !lost.includes(k) && !k.startsWith({ vbit: "v" }[CSFeeds.bitByKey(k).type] || CSFeeds.bitByKey(k).type));
say(Object.keys(asked).length >= 6 && !lost.length && !odd.length, `every bit an operation asks for is in the list: ${Object.keys(asked).sort().join(", ")}` + (lost.length || odd.length ? ` - not: ${lost} ${odd}` : ""));

// spot checks against the sources
const c = { material: "Red oak", level: "standard", mclass: "hobby", rpm_min: 10000, rpm_max: 30000, top: 4000 };
const r14 = CSFeeds.tool({ d: 6.35, type: "flat", cut: "up", flutes: 2 }, c);
say(Math.abs(r14.chip - 0.0914) < 0.002, `1/4 in 2-flute in red oak, hobby machine: ${r14.chip.toFixed(4)} mm per tooth (Sienci runs about 0.09 in hardwood)`);
const s14 = CSFeeds.step("pocket.rect", ["stepdown", "stepover"], { d: 6.35, type: "flat" }, c);
say(Math.abs(s14.stepdown - 4.19) < 0.05, `pocket depth per pass ${s14.stepdown} mm (Sienci: 4.2 mm in hardwood)`);
const alu = CSFeeds.tool({ d: 3.175, type: "flat", cut: "alu", flutes: 1 }, { material: "Aluminium", mclass: "light", rpm_min: 0, rpm_max: 10000, top: 1000 });
say(alu.feed > 150 && alu.feed < 400, `1/8 in single flute in aluminium on a 3018: ${alu.rpm} rpm, ${alu.feed} mm/min`);
const dial = CSFeeds.tool({ d: 6.35, type: "flat" }, { material: "Pine", mclass: "hobby", rpm_min: 10000, rpm_max: 30000, top: 4000, dial: "makita" });
say(dial.dial && CSFeeds.DIALS.makita.some(d => d[1] === dial.rpm), `a router gets a dial setting: dial ${dial.dial}, ${dial.rpm} rpm`);
say(CSFeeds.fit({ type: "flat", cut: "down" }, "acr", "pocket.rect")[0] === 0, "downcut in acrylic: avoid");
say(CSFeeds.rank("acr", ["pocket.rect"])[0].bit.cut === "oflute", "acrylic pocket: an O-flute bit ranks first");
say(CSFeeds.rank("ply", ["profile.rect"])[0].bit.cut === "comp", "plywood through cut: compression ranks first");

// the scanner judges what Auto feeds makes as a proper chip (never rubbing or heavy)
const MAP = { soft: "softwood", hard: "hardwood", ply: "plywood", mdf: "mdf", acr: "acrylic", hdpe: "hdpe", alu: "aluminium" };
let judged = 0, bad = [];
for (const [fam, scanMat] of Object.entries(MAP)) for (const cls of ["light", "hobby", "rigid"]) for (const d of [3.175, 6.35]) {
  const mat = Object.keys(CSFeeds.BY_NAME).find(k => CSFeeds.BY_NAME[k].fam === fam);
  const t = { d, type: "flat", cut: "up", flutes: 2 };
  const r = CSFeeds.tool(t, { material: mat, mclass: cls, rpm_min: 8000, rpm_max: 24000, top: 20000 });
  if (r.thin) continue;
  const g = `(T1 D=${d} flat end mill 2 flute)\nG21 G90\nT1\nM3 S${r.rpm}\nG4 P3\nG0 Z5\nG0 X0 Y0\nG1 Z-1 F${r.plunge}\nG1 X40 F${r.feed}\nY40\nG0 Z5\nM30\n`;
  const out = G.scan(g, { post: "grbl", material: scanMat, mclass: cls, rpm_min: 8000, rpm_max: 24000, max_feed: 20000 });
  const tv = out.scan.tools && (out.scan.tools[0] || Object.values(out.scan.tools)[0]);
  judged++;
  if (!tv || !/good|light/.test(tv.verdict[1])) bad.push(`${mat} ${cls} ${d}: ${tv && tv.verdict[1]}`);
}
say(judged > 30 && !bad.length, `the scanner calls ${judged} Auto settings good or light` + (bad.length ? ": " + bad.slice(0, 3).join(" | ") : ""));
console.log(fails ? fails + " FAILED" : "all passed"); process.exit(fails ? 1 : 0);
