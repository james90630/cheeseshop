// Checks of the shared feeds table (adapters/feeds.js), run with Node:   node tests/t_feeds.js
// Every material, bit, operation, machine build and level must give sane numbers inside the
// machine's limits and on the figures published for hobby routers, and the G-code scanner must judge what Auto
// feeds sets as a proper chip.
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

// ---- against the tables published for hobby routers (named in adapters/feeds.js), hobby machine, Standard.
// Chip in inch per tooth and depth of a pass as a share of the diameter, by source; [low, high] where it gives a range.
const PUBLISHED = [
  ["Pine", "Upcut 1/8 in", { IDC: .00114, "CNC Dad": .00139, "Two Trees": .0020 }, { IDC: 1, "CNC Dad": .48, "Two Trees": .4 }],
  ["Pine", "Upcut 1/4 in", { IDC: [.00184, .0021], "CNC Dad": .00188, "Two Trees": .0030 }, { IDC: 1, "CNC Dad": .5, "Two Trees": .4 }],
  ["Red oak", "Upcut 1/8 in", { IDC: .00114, "CNC Dad": .00083, "Two Trees": .0020, Easel: .00098 }, { "CNC Dad": .32, "Two Trees": .32 }],
  ["Red oak", "Upcut 1/4 in", { IDC: [.00184, .0021], "CNC Dad": .00125, "Two Trees": .0025, "Carbide 3D": [.0011, .0014] }, { "CNC Dad": .32, "Two Trees": .3, "Carbide 3D": [.16, .24] }],
  ["Plywood", "Upcut 1/8 in", { "CNC Dad": .00139 }, { "CNC Dad": .48 }],
  ["Plywood", "Upcut 1/4 in", { "CNC Dad": .00188 }, { "CNC Dad": .4 }],
  ["MDF", "Upcut 1/4 in", { "CNC Dad": .00188, "Carbide 3D": .00157 }, { "CNC Dad": .4, "Carbide 3D": 1.2 }],
  ["Cast acrylic", "Upcut 1/8 in", { "CNC Dad": .00097, "Carbide 3D": .0022 }, { "CNC Dad": .32 }],
  ["Cast acrylic", "Upcut 1/4 in", { "CNC Dad": .00156, "Carbide 3D": .00135 }, { "CNC Dad": .24, "Carbide 3D": .24 }],
  ["Cast acrylic", "O-flute 1/8 in (plastic)", { IDC: .0035, "Two Trees": .0025 }, { IDC: 1, "Two Trees": .24 }],
  ["Cast acrylic", "O-flute 1/4 in (plastic)", { IDC: .0035, "Two Trees": .0035 }, { IDC: 1, "Two Trees": .2 }],
  ["HDPE", "O-flute 1/8 in (plastic)", { Handbook: [.002, .005] }, { Handbook: [.1, .5], "Shapeoko owner": .8 }],
  ["Aluminium", "Single-flute aluminium 1/8 in", { "Carbide 3D": .0010, "Two Trees": .0015 }, { "Two Trees": .08, Handbook: [.05, .10] }],
  ["Aluminium", "Single-flute aluminium 1/4 in", { "Carbide 3D": .0010, "Two Trees": .0020 }, { "Two Trees": .08, Handbook: [.05, .10] }],
  ["Brass", "Upcut 1/8 in", { "Shapeoko owner": .0010, "Two Trees": .0015 }, { "Two Trees": .12 }],
  ["Brass", "Upcut 1/4 in", { Woodsmith: .0013, "Two Trees": .0020 }, { "Two Trees": .1 }],
];
const SHAPEOKO = { mclass: "hobby", level: "standard", rpm_min: 10000, rpm_max: 30000, top: 4000 };
const bitOf = name => CSFeeds.BITS.find(b => b.name === name), mid = v => [].concat(v).reduce((a, b) => a + b) / [].concat(v).length;
const median = a => { a = a.slice().sort((x, y) => x - y); const h = a.length >> 1; return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2; };
const depthOf = (op, b, c) => CSFeeds.step(op, ["stepdown"], b, c).stepdown;
{
  const off = [], rows = [];
  for (const [material, name, chips, depths] of PUBLISHED) {
    const b = bitOf(name), c = { material, ...SHAPEOKO }, chip = CSFeeds.tool(b, c).chip / 25.4, m = median(Object.values(chips).map(mid)), range = Object.values(chips).flat();
    const all = Object.values(depths).flat(), slot = depthOf("slot.line", b, c) / b.d, pocket = depthOf("pocket.rect", b, c) / b.d;
    rows.push(`${material}, ${name}: ${chip.toFixed(4)} (published ${m.toFixed(4)}), ${slot.toFixed(2)} D`);
    if (Math.abs(chip / m - 1) > .25 || chip < Math.min(...range) * .93 || chip > Math.max(...range) * 1.001) off.push(`${material}, ${name}: ${chip.toFixed(5)} in per tooth, published ${m.toFixed(5)}`);
    if (slot > Math.max(...all) + .001 || slot < Math.min(...all) * .6) off.push(`${material}, ${name}: slot ${slot.toFixed(2)} D, published ${all}`);
    if (pocket > Math.max(...all) * 1.25 + .001) off.push(`${material}, ${name}: pocket ${pocket.toFixed(2)} D, published ${all}`);
  }
  console.log("      " + rows.join("\n      "));
  say(!off.length, `${PUBLISHED.length} bits and materials: chip and depth inside the published hobby figures, the chip within 25% of their middle` + (off.length ? ": " + off.join(" | ") : ""));
}
const ipm = (material, name, more) => CSFeeds.tool(bitOf(name), { material, ...SHAPEOKO, ...more }).feed / 25.4;
{
  const v60 = ipm("Pine", "60° V-bit 1/2 in"), v90 = ipm("Pine", "90° V-bit 1/2 in"), v60d = depthOf("engrave.ruler", bitOf("60° V-bit 1/2 in"), { material: "Pine", ...SHAPEOKO });
  say(v60 >= 40 && v60 <= 60 && v90 >= 45 && v90 <= 60 && v60d <= 1.28, `V-bits in pine: ${v60.toFixed(0)} and ${v90.toFixed(0)} in/min (IDC 40 to 60, the handbook 30 to 60), ${v60d} mm a pass at 60° (IDC .05 in)`);
  const wide = ipm("Pine", "Surfacing bit 1 in"), wideD = depthOf("facing.zigzag", bitOf("Surfacing bit 1 in"), { material: "Pine", ...SHAPEOKO });
  say(wide >= 80 && wide <= 100 && wideD <= 1.27, `1 in surfacing bit in pine: ${wide.toFixed(0)} in/min, ${wideD} mm deep (the handbook: 80 to 100, up to .05 in)`);
  const r = CSFeeds.tool(bitOf("Upcut 1/4 in"), { material: "Pine", ...SHAPEOKO }), share = r.plunge / r.feed;
  say(share >= .3 && share <= .4, `plunge in pine: ${Math.round(share * 100)}% of the feed (the handbook: 30 to 40)`);
}
// a light machine gets IDC's 20% off the feed and shallower passes; a rigid one stays under the bit makers' charts (Amana)
for (const [mat, name, maker] of [["Pine", "Upcut 1/4 in", .005], ["Pine", "Upcut 1/8 in", .004], ["Plywood", "Upcut 1/4 in", .005], ["MDF", "Upcut 1/4 in", .006]]) {
  const at = mclass => { const c = { material: mat, ...SHAPEOKO, rpm_min: 8000, top: 10000, mclass }, b = bitOf(name); return [CSFeeds.tool(b, c).chip / 25.4, depthOf("slot.line", b, c) / b.d]; };
  const [L, H, R] = ["light", "hobby", "rigid"].map(at);
  say(Math.abs(L[0] / H[0] - .8) < .01 && L[1] < H[1] && R[0] > H[0] && R[0] < maker && R[1] > H[1] && R[1] <= 1,
      `${mat}, ${name}: ${[L, H, R].map(v => v[0].toFixed(4) + " in at " + v[1].toFixed(2) + " D").join(", ")} (light, hobby, rigid; Amana ${maker})`);
}
say(CSFeeds.BITS.every(b => Object.keys(CSFeeds.BY_NAME).every(material => ["light", "hobby", "rigid"].every(mclass => Object.keys(CSFeeds.LEVELS).every(level =>
      ["slot.line", "pocket.rect", "profile.rect", "facing.zigzag", "surface.dome"].every(op => depthOf(op, b, { material, mclass, level }) <= b.d + 1e-6))))),
    "no pass is deeper than the bit is wide");

const dial = CSFeeds.tool({ d: 6.35, type: "flat" }, { material: "Pine", mclass: "hobby", rpm_min: 10000, rpm_max: 30000, top: 4000, dial: "makita" });
say(dial.dial && CSFeeds.DIALS.makita.some(d => d[1] === dial.rpm), `a router gets a dial setting: dial ${dial.dial}, ${dial.rpm} rpm`);
say(CSFeeds.fit({ type: "flat", cut: "down" }, "acr", "pocket.rect")[0] === 0, "downcut in acrylic: avoid");
say(CSFeeds.rank("acr", ["pocket.rect"])[0].bit.cut === "oflute", "acrylic pocket: an O-flute bit ranks first");
say(CSFeeds.rank("ply", ["profile.rect"])[0].bit.cut === "comp", "plywood through cut: compression ranks first");

// the scanner calls what Auto feeds makes a good chip, at a depth it has nothing to say about
let judged = 0, bad = [];
for (const [scanMat, [, fam]] of Object.entries(G.MATERIALS)) for (const mclass of ["light", "hobby", "rigid"]) for (const level of ["gentle", "standard", "push"]) for (const b of CSFeeds.BITS) {
  const g0 = CSFeeds.FAM[fam].g, f = CSFeeds.fit(b, fam, b.type === "vbit" ? "vcarve.design" : b.type === "ball" ? "surface.dome" : "pocket.rect");
  if (b.type === "drill" || f && !f[0]) continue;   // a drill doesn't cut sideways; "Avoid" bits aren't asked for
  const material = Object.keys(CSFeeds.BY_NAME).find(k => CSFeeds.BY_NAME[k].fam === fam), c = { material, mclass, level, rpm_min: 8000, rpm_max: 24000, top: 20000 };
  const r = CSFeeds.tool(b, c), deep = depthOf(b.type === "vbit" ? "engrave.ruler" : "pocket.rect", b, c), cut = `G1 Z-${deep.toFixed(3)} F${r.plunge}\nG1 X40 F${r.feed}\nY40\nX0\n`;
  const out = G.scan(`G21 G90\nT1\nM3 S${r.rpm}\nG4 P3\nG0 Z5\nG0 X0 Y0\n${cut}G0 Z5\nM30\n`,
    { post: "grbl", material: scanMat, mclass, rpm_min: 8000, rpm_max: 24000, max_feed: 20000, tools: { 1: { d: b.d, type: b.type, angle: b.angle, flutes: b.flutes } } });
  const tv = Object.values(out.scan.tools)[0], word = tv.verdict[1], want = level === "gentle" ? /^good|^light/ : /^good/;
  judged++;
  if (!want.test(word) || tv.notes.length || out.scan.issues.some(x => x.sev !== "info")) bad.push(`${material} ${mclass} ${level} ${b.name}: ${word} ${tv.notes} ${out.scan.issues.map(x => x.id)}`);
}
say(judged > 500 && !bad.length, `the scanner has nothing against ${judged} Auto settings (chip good, depth and plunge fine)` + (bad.length ? `; ${bad.length} it does: ` + bad.slice(0, 6).join(" | ") : ""));
console.log(fails ? fails + " FAILED" : "all passed"); process.exit(fails ? 1 : 0);
