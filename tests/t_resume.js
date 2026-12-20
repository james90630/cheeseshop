// Resume after a stop (src/page/resume.js) on the sample G-code files:
//   node tests/t_resume.js <samples folder>
// For each file, resumed at a few lines: the tail is the original from that line on, the tool
// comes back to where it was (simulated), the spindle and feed are as they were, probing and
// zero-setting are not repeated, and it starts with a pause.
const fs = require("fs"), path = require("path");
const Resume = require(path.join(__dirname, "..", "src", "page", "resume.js"));
const dir = process.argv[2];
let fails = 0, n = 0;
const check = (ok, msg) => { n++; if (!ok) { fails++; console.log("FAIL  " + msg); } };

function sim(lines) {   // where the tool is after the lines (absolute moves only, probing skipped)
  let abs = true, x = null, y = null, z = null, s = null, sp = null, f = null;
  for (const raw of lines) {
    const c = raw.replace(/\(.*?\)|;.*$/g, "").toUpperCase();
    const w = [...c.matchAll(/([A-Z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g)].map(m => [m[1], +m[2]]);
    if (w.some(([k, v]) => k === "G" && [38.2, 10].includes(v))) continue;
    for (const [k, v] of w) {
      if (k === "G" && v === 90) abs = true;
      if (k === "G" && v === 91) abs = false;
      if (k === "M" && (v === 3 || v === 4)) sp = v;
      if (k === "M" && v === 5) sp = null;
      if (k === "S") s = v;
      if (k === "F") f = v;
    }
    if (abs) for (const [k, v] of w) { if (k === "X") x = v; if (k === "Y") y = v; if (k === "Z") z = v; }
  }
  return { x, y, z, s, sp, f };
}

const files = fs.readdirSync(dir).filter(f => /\.nc$/i.test(f)).sort();
for (const f of files) {
  const text = fs.readFileSync(path.join(dir, f), "utf8"), lines = text.split(/\r?\n/);
  const cuts = lines.map((l, i) => [l, i + 1]).filter(([l]) => /^G[123]\b.*[XY]/.test(l.trim())).map(([, i]) => i);
  if (cuts.length < 10) continue;
  for (const at of [cuts[Math.floor(cuts.length * 0.3)], cuts[Math.floor(cuts.length * 0.77)]]) {
    const r = Resume.from(text, at, { name: f });
    if (r.error) { check(false, `${f} at ${at}: ${r.error}`); continue; }
    const out = r.text.split("\n");
    const k = out.length - (lines.length - at + 1);
    check(out.slice(k + 1).join("\n") === lines.slice(at).join("\n"), `${f} at ${at}: the rest of the file follows unchanged`);
    check(out[k].endsWith(lines[at - 1].trim()), `${f} at ${at}: the stopped line is carried on (${out[k]} vs ${lines[at - 1]})`);
    const want = sim(lines.slice(0, at - 1)), got = sim(out.slice(0, k));
    check(Math.abs(want.x - got.x) < 1e-3 && Math.abs(want.y - got.y) < 1e-3 && Math.abs(want.z - got.z) < 1e-3,
          `${f} at ${at}: back where the tool was (${JSON.stringify(want)} vs ${JSON.stringify(got)})`);
    check(want.sp === got.sp && want.s === got.s && want.f === got.f, `${f} at ${at}: spindle and feed as they were (${JSON.stringify(want)} vs ${JSON.stringify(got)})`);
    const pre = out.slice(0, k);
    check(!pre.some(l => /G38|G10/.test(l)) && pre.includes("M0"), `${f} at ${at}: no probing again, a pause to check first`);
    const zi = pre.findIndex(l => /^G0 Z/.test(l)), xi = pre.findIndex(l => /^G0 X/.test(l));
    check(zi >= 0 && xi > zi, `${f} at ${at}: up to safe Z before moving over`);
    const down = pre.slice(xi).filter(l => /Z/.test(l));
    check(!down.some(l => /^G0/.test(l) && +l.match(/Z([-\d.]+)/)[1] < want.z - 1e-9) &&
          (want.z >= +(pre[zi].match(/Z([-\d.]+)/)[1]) || down.some(l => /^G1 Z/.test(l))),
          `${f} at ${at}: comes down into the cut at the plunge feed, not a rapid (${down.join(" | ")})`);
  }
}
// where(): the ways to say where it stopped
const T = "G21\n(1: Pocket with T1)\nG0 X0 Y0\nG1 Z-1 F300\n(2: Drill with T1)\nG1 X5 F1000\nG1 X10\n";
check(Resume.where(T, "4").line === 4 && Resume.where(T, "line 4").line === 4, "where: a line number");
check(Resume.where(T, "s2").line === 5 && Resume.where(T, "step 2").line === 5 && Resume.where(T, "s9").error, "where: a step");
check(Resume.where(T, "100%").line >= 1 && Resume.where(T, "0%").line === 1, "where: FluidNC's percentage, backed up");
check(Resume.where(T, "99").error && Resume.where(T, "soon").error, "where: nonsense is refused with a hint");
const rel = Resume.from("G21\nG91\nG1 X1 F100\nG1 X1\n", 4);
check(!!rel.error, "from: refuses a line inside relative (G91) moves");
console.log(fails ? `resume: ${fails} of ${n} FAILED` : `resume: all ${n} passed`);
process.exit(fails ? 1 : 0);
