// Checks of the G-code scanner (adapters/gscan.js), run with Node:
//     node tests/t_scan.js [folder of .nc files that must scan clean]
// Each case is a small file with one kind of mistake: the scanner must find it, the fix must
// remove it (the corrected copy is scanned again inside GScan.scan), and the corrected copy must
// still go to the same places. A clean file must come back unchanged.
"use strict";
const fs = require("fs"), path = require("path");
global.CSFeeds = require(path.join(__dirname, "..", "adapters", "feeds.js"));   // the scanner uses the shared feeds table, as on the page
const G = require(path.join(__dirname, "..", "adapters", "gscan.js"));

let fails = 0;
function check(ok, msg) { console.log((ok ? "ok  " : "FAIL") + "  " + msg); if (!ok) fails++; }
const ids = r => Object.fromEntries(r.scan.issues.map(i => [i.id, i]));
const run = (text, o) => G.scan(text, Object.assign({ post: "grbl" }, o || {}));

// where a file's feed moves end, from the preview points (machine path, mm)
function feedEnds(r) {
  const out = [];
  for (const s of r.segments) if (s.k === "f") for (let i = 3; i < s.p.length; i += 3) out.push(s.p.slice(i, i + 3).map(v => Math.round(v * 1000) / 1000).join(","));
  return out;
}

// 1. clean file: nothing to do, the text is returned as it is
const clean = `(clean)\nG90 G94 G17\nG21\nT1\nS18000 M3\nG4 P3\nG0 Z5\nG0 X0 Y0\nG1 Z-1 F300\nG1 X20 F1000\nG2 X30 Y10 I0 J10\nG0 Z5\nM5\nM30\n`;
let r = run(clean);
check(r.ok && r.scan.errors === 0 && r.scan.warnings === 0, `clean file: no errors or warnings (${r.scan.issues.map(i => i.id)})`);
check(r.gcode === clean, "clean file comes back unchanged");

// 2. rapid through the stock -> lift, move, feed back down; the cut still ends at the same places
const thru = `G90 G21\nM3 S18000\nG4 P3\nG0 Z5\nG0 X0 Y0\nG1 Z-2 F300\nG1 X10 F1000\nG0 X20\nG1 X30\nG0 Z5\nM30\n`;
r = run(thru);
let I = ids(r);
check(I.rapid_cut && I.rapid_cut.fixed === 1 && I.rapid_cut.left === 0, "rapid at Z-2 through uncut stock: found and fixed");
check(/G0 Z5\nG0 X20\nG0 Z1\nG1 Z-2 F\d+\nG1 X30 F1000/.test(r.gcode), "fix: lift, move, rapid to clearance, plunge, then the feed restored on the next cut");

// 3. a rapid inside an already-cut slot is only a note
const inside = `G90 G21\nM3 S18000\nG4 P3\nG0 Z5\nG0 X0 Y0\nG1 Z-2 F300\nG1 X20 F1000\nG0 X5\nG0 Z5\nM30\n`;
I = ids(run(inside));
check(!I.rapid_cut && I.rapid_cleared, "rapid back along its own slot: a note, not an error");

// 4. rapid plunge into fresh stock
I = ids(r = run(`G90 G21\nM3 S18000\nG4 P3\nG0 Z5\nG0 X0 Y0\nG0 Z-3\nG1 X10 F800\nG0 Z5\nM30\n`));
check(I.rapid_plunge && I.rapid_plunge.left === 0 && /G0 Z1\nG1 Z-3 F\d+\nG1 X10 F800/.test(r.gcode), "G0 Z-3 into the stock becomes rapid to clearance + feed down");

// 5. modal feed kept after inserted lines (the line after the fix has no F of its own)
r = run(`G90 G21\nM3 S18000\nG4 P3\nG0 Z5\nG0 X0 Y0\nG0 Z-1\nG1 X10 F777\nX20\nY10\nG0 Z5\nM30\n`);
check(feedEnds(r).join(" ").includes("20,10,-1"), "modal G1 lines after a fix still feed to the same points");
check(/F777\nX20\nY10/.test(r.gcode), "later modal lines untouched");

// 6. relative (G91) file: inserted lines are absolute and G91 is restored
r = run(`G21 G90\nM3 S18000\nG4 P3\nG0 Z5\nG0 X0 Y0\nG91\nG1 Z-7 F200\nG1 X10 F900\nG0 X10\nG1 X5\nG90\nG0 Z5\nM30\n`);
I = ids(r);
check(I.rapid_cut && I.rapid_cut.left === 0, "G91 file: rapid through the stock fixed");
check(/G90 G0 Z5\nG91 G0 X10\nG90 G0 Z1\nG1 Z-2 F\d+\nG91 G1 X5/.test(r.gcode), "G91 file: lift written absolute, the move relative, G91 restored for the next line");
check(feedEnds(r).includes("25,0,-2"), "G91 file: the last cut still ends at X25 Z-2");

// 7. inch file
r = run(`G20 G90\nM3 S18000\nG4 P3\nG0 Z0.2\nG0 X0 Y0\nG1 Z-0.1 F10\nG1 X2 F40\nG0 X3\nG0 Z0.2\nM30\n`);
I = ids(r);
check(I.rapid_cut && /G0 Z0\.1969\nG0 X3\nG0 Z0\.0394\nG1 Z-0\.1 F/.test(r.gcode), "inch file: the lift is written in inches (safe Z 5 mm = 0.1969)");

// 8. Z0 on the spoilboard
r = run(`G21 G90\nM3 S18000\nG4 P3\nG0 Z25\nG0 X0 Y0\nG1 Z17 F300\nG1 X10 F1000\nG0 X20\nG0 Z25\nM30\n`, { z0: "bottom", stock_t: 19 });
I = ids(r);
check(I.rapid_cut && /G0 Z24\nG0 X20\nG0 Z20\nG1 Z17/.test(r.gcode), "Z0 on the spoilboard, 19 mm stock: Z17 is in the stock, lift to Z24, back to Z20");
I = ids(run(`G21 G90\nM3 S18000\nG4 P3\nG0 Z5\nG0 X0 Y0\nG1 Z1 F300\nG1 X10 F1000\nG0 Z5\nM30\n`));
check(!!I.nocut, "nothing below Z0: 'nothing cuts' warning");

// 9. spindle
r = run(`G21 G90\nG0 Z5\nG0 X0 Y0\nG1 Z-1 F300\nG1 X10 F900\nG0 Z5\nM30\n`);
I = ids(r);
check(I.spindle_off && I.spindle_off.left === 0 && /M3 S\d+\nG4 P3\nG1 Z-1/.test(r.gcode), "cutting with no M3: spindle started, with a spin-up pause");
I = ids(run(`G21 G90\nG0 Z5\nG0 X0 Y0\nG1 Z-1 F300\nG1 X10 F900\nG0 Z5\nM30\n`, { spindle: "manual" }));
check(!I.spindle_off, "spindle switched by hand: no spindle checks");
r = run(`G21 G90\nM4 S18000\nG0 Z5\nG0 X0 Y0\nG1 Z-1 F300\nG1 X10 F900\nG0 Z5\nM30\n`);
I = ids(r);
check(I.m4 && I.spinup && /M3 S18000\nG4 P3/.test(r.gcode), "M4 becomes M3; a spin-up pause follows");

// 10. no feed rate
r = run(`G21 G90\nM3 S18000\nG4 P3\nG0 Z5\nG0 X0 Y0\nG1 Z-1\nG1 X10\nG0 Z5\nM30\n`);
I = ids(r);
check(I.no_feed && I.no_feed.left === 0 && /G1 Z-1 F\d+/.test(r.gcode), "G1 before any F: a feed is added");

// 11. arcs
r = run(`G21 G90\nM3 S18000\nG4 P3\nG0 Z5\nG0 X0 Y0\nG1 Z-1 F300\nG2 X10 Y10 I10 J0.03 F900\nG0 Z5\nM30\n`);
I = ids(r);
check(I.arc_radius && I.arc_radius.left === 0, "arc radius off by 0.03 mm: centre recomputed");
r = run(`G21 G90\nM3 S18000\nG4 P3\nG0 Z5\nG0 X0 Y0\nG1 Z-1 F300\nG2 X10 Y0 R4.999 F900\nG0 Z5\nM30\n`);
I = ids(r);
check(I.arc_r && I.arc_r.left === 0 && /R5\.0001/.test(r.gcode), "R arc 0.001 too small for its chord: radius set to fit");
check(!!ids(run(`G21 G90\nG0 Z5\nG0 X0 Y0\nM3 S18000\nG4 P3\nG1 Z-1 F300\nG2 X0 Y0 R5 F900\nM30\n`)).arc_full_r, "full circle with R: error");
r = run(`G21 G90 G18\nM3 S18000\nG4 P3\nG0 Z5\nG0 X0 Y0\nG1 Z-1 F300\nG2 X10 Z-1 I5 K0 F900\nG0 Z5\nM30\n`);
check(r.ok && r.scan.errors === 0, "G18 arc reads without errors");

// 12. drilling cycles: written out on GRBL, kept on LinuxCNC
const drill = `G21 G90\nM3 S18000\nG4 P3\nG0 Z10\nG98 G83 X5 Y5 Z-6 R1 Q2 F200\nX15\nG80\nG0 Z10\nM30\n`;
r = run(drill);
I = ids(r);
check(I.canned && I.canned.fixed === 2 && !/G8[0-9] |G98/.test(r.gcode.replace("G80", "")), "G83 peck cycle written out for GRBL");
check((r.gcode.match(/G1 Z-3\n/g) || []).length === 2 && (r.gcode.match(/G1 Z-1 F200/g) || []).length === 2, "pecks of 2 mm from R1 (Z-1, -3, -5, -6) at both holes");
r = run(drill, { post: "linuxcnc" });
check(!ids(r).canned && r.gcode === drill, "LinuxCNC runs drilling cycles: left alone");

// 13. tool change
r = run(`G21 G90\nT1 M6\nM3 S18000\nG4 P3\nG0 Z5\nG0 X0 Y0\nG1 Z-1 F300\nG1 X10 F900\nT2 M6\nM3 S18000\nG4 P3\nG0 X5 Y5\nG0 Z5\nG1 Z-1 F300\nM30\n`);
I = ids(r);
check(I.m6 && I.m6.fixed === 2 && !/M6/.test(r.gcode), "M6 on GRBL becomes M5 / lift / M0");
check(I.start_xy && /M0\nM3 S18000\nG4 P3\nG0 Z5\nG0 X5 Y5/.test(r.gcode), "XY move straight after a tool change: lift first");
I = ids(run(`G21 G90\nT1 M6\nM3 S18000\nG4 P3\nG0 Z5\nG0 X0 Y0\nG1 Z-1 F300\nT2 M6\nG0 Z5\nM30\n`, { post: "fluidnc_m6" }));
check(!I.m6 && I.tc_low && I.tc_low.left === 0, "FluidNC with M6: M6 kept, lift added before it");

// 14. words and codes the controller rejects
r = run(`%\nO1001\nG21 G90 G64 G17\nG40 G49 G80\nM3 S18000\nG4 P3\nG0 Z5\nG0 X0 Y0\nG43 Z5 H1\nG1 Z-1 F300\nG41 D1 X10\nG0 Z5\nM30\n%\n`);
I = ids(r);
check(I.words && I.unsupported && I.unsupported.left === 0, "O word, G64 and G43 H removed");
check(I.comp && I.comp.left === 1, "G41 cutter compensation: error, not fixable");
check(/^%\n/.test(r.gcode) && /%\n$/.test(r.gcode), "% lines kept");

// 15. comments and characters
r = run(`(Adaptive – roughing (T1))\nG21 G90\nM3 S18000\nG4 P3\nG0 Z5 (unclosed\nM30\n`);
I = ids(r);
check(I.nonascii && I.nonascii.left === 0 && I.comment && I.comment.left === 0, "non-ASCII dash replaced; nested and unclosed comments repaired");
check(r.gcode.startsWith("(Adaptive - roughing [T1])\n") && /G0 Z5 \(unclosed\)/.test(r.gcode), "comment repair keeps the text");

// 16. units / G90 missing, no end
r = run(`M3 S18000\nG4 P3\nG0 Z5\nG0 X0 Y0\nG1 Z-1 F300\nG1 X50 F900\n`);
I = ids(r);
check(I.units_missing && I.dist_missing && I.no_end, "no G21, no G90, no M30: all found");
check(/^G90\nG21\nM3/.test(r.gcode) && /M5\nG0 Z5\nM30\n$/.test(r.gcode), "G90 and G21 added at the top; spindle off, lift and M30 at the end");
I = ids(run(`M3 S18000\nG4 P3\nG0 Z0.2\nG0 X0 Y0\nG1 Z-0.1 F10\nG1 X2 F40\nG0 Z0.2\nM30\n`));
check(I.units_guess && I.units_missing.fixed === 0, "an inch-sized file without G20: no G21 added, a units warning instead");

// 17. plunging at the cutting feed, and feeds-and-speeds advice applied
r = run(`(T1 D=6.35 flat end mill 2 flute)\nG21 G90\nT1\nM3 S18000\nG4 P3\nG0 Z5\nG0 X0 Y0\nG1 Z-3 F1500\nG1 X40\nY40\nG0 Z5\nM30\n`, { max_feed: 2500 });
I = ids(r);
check(I.plunge_fast && I.plunge_fast.left === 0 && /G1 Z-3 F\d+\nG1 X40 F1500/.test(r.gcode), "plunge at F1500 slowed; cutting feed restored after it");
const t = r.scan.tools[0];
check(t && t.d === 6.35 && t.src === "file" && t.verdict[0] === "ok", `T1 read from the comment (D ${t && t.d}); 1500 mm/min at 18000 rpm: ${t && t.verdict[1]}`);
for (const [f, word, sev] of [[700, "rubbing", "warn"], [1829, "good", "ok"], [6000, "heavy", "warn"]]) {   // 1/4 in, two flutes, softwood: hobby tables say about 1800
  const v = run(`(T1 D=6.35 flat end mill 2 flute)\nG21 G90\nT1\nM3 S18000\nG4 P3\nG0 Z5\nG0 X0 Y0\nG1 Z-2 F300\nG1 X40 F${f}\nG0 Z5\nM30\n`, { max_feed: 8000 }).scan.tools[0].verdict;
  check(v[0] === sev && v[1].startsWith(word), `${f} mm/min at 18000 rpm: ${v[1]}`);
}
r = run(`(T1 D=6.35 flat end mill)\nG21 G90\nT1\nM3 S18000\nG4 P3\nG0 Z5\nG0 X0 Y0\nG1 Z-3 F300\nG1 X40 F1500\nY40 F1200\nG0 Z5\nM30\n`, { max_feed: 2500, fs: { 1: true } });
const t2 = r.scan.tools[0];
check(t2.applied && new RegExp(`M3 S${t2.rec.rpm}`).test(r.gcode), `advice applied: spindle at ${t2.rec.rpm} rpm`);
const fs1 = +(/G1 X40 F(\d+)/.exec(r.gcode) || [])[1], fs2 = +(/Y40 F(\d+)/.exec(r.gcode) || [])[1];
check(fs1 <= 2500 && fs1 > 1500 && Math.abs(fs2 / fs1 - 1200 / 1500) < 0.02, `feeds scaled together (${fs1}, ${fs2}), capped at the top feed`);

// 18. G1 in the air / slow retract (off by default), G92, long dwell
const air = `G21 G90\nM3 S18000\nG4 P3\nG0 Z5\nG0 X0 Y0\nG1 X50 Y50 F500\nG1 Z-1 F200\nG1 X60 F800\nG1 Z5 F200\nM30\n`;
I = ids(r = run(air));
check(I.air_feed && I.slow_retract && r.gcode === air, "air feeds and slow retracts: noted, file untouched by default");
r = run(air, { fix: { air_feed: true, slow_retract: true } });
check(/G0 X50 Y50 F500\nG1 Z-1 F200/.test(r.gcode) && /G0 Z5 F200\nM30/.test(r.gcode), "turned on: they become rapids, the next feed keeps its G1");
I = ids(run(`G21 G90\nG92 X0 Y0\nM3 S18000\nG4 P1000\nG0 Z5\nM30\n`));
check(I.g92 && I.dwell_long, "G92 and G4 P1000 noted");

// 19. Cheese Shop's own output and any files given: must scan clean
const dir = process.argv[2], [share, of] = (process.argv[3] || "1/1").split("/").map(Number);   // "2/3": the 2nd third of the samples
if (dir && fs.existsSync(dir)) for (const f of fs.readdirSync(dir).filter(f => /\.(nc|gcode|tap|ngc)$/i.test(f)).filter((f, i) => i % of === share - 1)) {
  const text = fs.readFileSync(path.join(dir, f), "utf8"), t0 = Date.now();
  const post = /fluidnc/i.test(f) ? "fluidnc" : /linuxcnc/i.test(f) ? "linuxcnc" : /-mach\./i.test(f) ? "mach" : "grbl";
  r = run(text, { post });
  // Cheese Shop's posts leave the spin-up wait to the controller (FluidNC's spinup_ms), so
  // its files get the spin-up warning; everything else must be clean
  const bad = r.scan.issues.filter(i => i.sev !== "info" && i.id !== "spinup").map(i => `${i.id}@${i.lines.map(l => l[0]).slice(0, 3)}${i.extra ? " (" + i.extra + ")" : ""}`);
  check(r.ok && !bad.length, `${f}: ${r.scan.linesIn} lines in ${Date.now() - t0} ms, ${bad.length ? bad.join("; ") : "clean"}`);
}

console.log("\n" + (fails ? `${fails} FAILED` : "all passed"));
process.exit(fails ? 1 : 0);
