// Resume after a stop: a new G-code file that picks the job up again part-way. The machine
// state at that point (units, work offset, bit, spindle, feed, where the tool was) is read from
// the lines before it; the file starts with a pause to check the bit and zero, goes up to a safe
// height, over to where the tool was, starts the spindle, comes down at the plunge feed and
// carries on from there. Works on any G-code (a loaded file too), not only Cheese Shop's.
//   Resume.where(text, spec): spec = a line number ("1234"), a step ("s3" or "step 3": where
//     that step's comment is), or FluidNC's SD progress ("47.5%": the share of the file's bytes,
//     backed up 20 lines so nothing is skipped). -> {line} or {error}
//   Resume.from(text, line, opt): opt {name, plunge, spinup}. -> {text, line, info} or {error}
const Resume = (() => {
  const strip = l => l.replace(/\(.*?\)|;.*$/g, "").trim().toUpperCase();
  const words = l => { const o = []; l.replace(/([A-Z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g, (_, k, v) => { o.push([k, +v]); return ""; }); return o; };

  function where(text, spec) {
    const lines = text.split(/\r?\n/), s = String(spec || "").trim().toLowerCase();
    let m;
    if ((m = s.match(/^([\d.]+)\s*%$/))) {
      const want = Math.max(0, Math.min(100, +m[1])) / 100 * text.length;
      let pos = 0, i = 0;
      for (; i < lines.length; i++) { pos += lines[i].length + 1; if (pos > want) break; }
      return { line: Math.max(1, i + 1 - 20) };
    }
    if ((m = s.match(/^s(?:tep)?\s*(\d+)$/))) {
      const re = new RegExp("^\\(" + m[1] + ": ");
      const i = lines.findIndex(l => re.test(l.trim()));
      return i < 0 ? { error: `no step ${m[1]} in this G-code` } : { line: i + 1 };
    }
    if ((m = s.match(/^(?:line\s*)?(\d+)$/))) {
      const n = +m[1];
      return n >= 1 && n <= lines.length ? { line: n } : { error: `line ${n} is past the end (${lines.length} lines)` };
    }
    return { error: "type a line number (1234), a step (s3) or FluidNC's progress (47.5%)" };
  }

  function from(text, line, opt = {}) {
    const lines = text.split(/\r?\n/);
    if (!(line >= 1 && line <= lines.length)) return { error: `line ${line} is not in the file` };
    const st = { units: null, abs: true, wcs: null, plane: "G17", motion: 0, f: null, x: null, y: null, z: null,
                 spindle: null, s: null, tool: null, toolNote: null, maxZ: null, cut: false };
    for (let i = 0; i < line - 1; i++) {
      const raw = lines[i], c = strip(raw);
      const note = raw.match(/\((?:Load tool|Change to) (T\d+[^)]*?)(?:, then resume)?\)/i);
      if (note) st.toolNote = note[1];
      if (!c) continue;
      const w = words(c);
      if (w.some(([k, v]) => k === "G" && (v === 38.2 || v === 38.3 || v === 38.4 || v === 38.5 || v === 10 || v === 92))) {
        if (w.some(([k, v]) => k === "G" && v === 91)) st.abs = false;   // probing runs relative, then G90 again
        continue;   // probing and zero-setting: done already, the zero stands
      }
      let motion = null;
      for (const [k, v] of w) {
        if (k === "G") {
          if (v === 20 || v === 21) st.units = "G" + v;
          else if (v === 90) st.abs = true;
          else if (v === 91) st.abs = false;
          else if (v >= 54 && v <= 59.3) st.wcs = "G" + v;
          else if (v === 17 || v === 18 || v === 19) st.plane = "G" + v;
          else if (v === 0 || v === 1 || v === 2 || v === 3) motion = v;
        } else if (k === "M") {
          if (v === 3 || v === 4) st.spindle = "M" + v;
          else if (v === 5) st.spindle = null;
          else if (v === 6) st.tool = st.pendingT ?? st.tool;
        } else if (k === "T") st.pendingT = v;
        else if (k === "S") st.s = v;
        else if (k === "F") st.f = v;
      }
      if (motion !== null) st.motion = motion;
      if (st.abs) {
        for (const [k, v] of w) {
          if (k === "X") st.x = v;
          else if (k === "Y") st.y = v;
          else if (k === "Z") { st.z = v; st.maxZ = Math.max(st.maxZ ?? v, v); }
        }
      }
      if (st.z !== null && st.z < 0 && st.motion !== 0) st.cut = true;
    }
    if (!st.abs) return { error: "the G-code is in relative mode (G91) at that line: pick a line a little later" };
    if (st.x === null || st.y === null || st.z === null) return { error: "the tool's position isn't known yet at that line: resume from a later line (or just run the file from the start)" };
    const mm = st.units !== "G20", u = v => +(+v).toFixed(mm ? 3 : 4);
    const safe = u(Math.max(st.maxZ ?? 0, mm ? 5 : 0.2)), clear = mm ? 1 : 0.04;
    const plunge = u(opt.plunge || (st.f ? st.f / 3 : mm ? 300 : 12));
    const tool = st.toolNote || (st.tool !== null ? "T" + st.tool : "the bit this part uses");
    const out = [
      `(${opt.name || "job"}: resumed from line ${line})`,
      `(Check ${tool.replace(/[()]/g, "")} is in the spindle and Z is still zeroed on the same spot, then resume)`,
      [st.units || "G21", "G90", "G94", st.plane, st.wcs].filter(Boolean).join(" "),
      "M5", `G0 Z${safe}`, "M0",
      `G0 X${u(st.x)} Y${u(st.y)}`,
    ];
    if (st.spindle) out.push(`${st.spindle}${st.s !== null ? " S" + u(st.s) : ""}`, `G4 P${opt.spinup ?? 3}`);
    if (st.z < safe) {
      const above = u(Math.max(st.z, 0) + clear);
      if (above < safe) out.push(`G0 Z${above}`);
      out.push(`G1 Z${u(st.z)} F${plunge}`);
    }
    if (st.f !== null) out.push(`F${u(st.f)}`);
    // the first line carried on: its motion mode written out if it leans on the one before
    let first = lines[line - 1];
    const fc = strip(first);
    if (fc && /[XYZ]/.test(fc) && !words(fc).some(([k, v]) => k === "G" && [0, 1, 2, 3].includes(v))) first = `G${st.motion} ${first.trim()}`;
    out.push(first, ...lines.slice(line));
    const info = `resumes at line ${line} with ${tool}: X${u(st.x)} Y${u(st.y)} Z${u(st.z)}` +
                 (st.spindle ? `, spindle ${st.spindle}${st.s !== null ? " S" + u(st.s) : ""}` : ", spindle off") +
                 (st.f !== null ? `, F${u(st.f)}` : "") + (st.cut ? "" : " (nothing was cut before it)");
    return { text: out.join("\n"), line, info };
  }
  return { where, from };
})();
if (typeof module !== "undefined") module.exports = Resume;
