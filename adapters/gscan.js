// ---- GScan: the G-code scanner ----
// Reads a G-code file from any CAM, finds the mistakes that break bits or stop the controller
// (rapids through the stock, missing Z lifts, spindle off, codes GRBL/FluidNC reject, arcs they
// refuse, bad feeds), writes a corrected copy, and checks the feeds and speeds of each bit.
//
//   GScan.scan(text, opts) -> {ok, gcode, lines, notes, warnings, segments, bounds, cut_bounds,
//                              time_s, feed_distance, scan: {issues, tools, changed, ...}}
//
// The result has the same preview fields as a Cheese Shop job (segments of rapid "r" / feed "f"
// points, each with its tool [diameter, shape, angle]), so the page's Top/Side/Sim views show it.
// Internally every length is in mm and Z is measured from the stock top (a file zeroed on the
// spoilboard is shifted by the stock thickness); text written into the file is converted back to
// the file's own units, offsets and distance mode.
//
// How fixes work: the file is read once and every problem found may queue an edit (lines inserted
// before/after a line, a line replaced, words of a line changed, or a new feed for a line). The
// writer then copies the file with the edits, keeping the modal state the original relied on
// (motion mode, feed, G90/G91) intact around inserted lines. The corrected copy is read again to
// report what is left and to draw the preview.
var GScan = (function () {
  "use strict";

  // ---------------------------------------------------------------- feeds and speeds
  // Chip loads: the usual published router figures, inch per tooth at 1/8, 1/4, 3/8, 1/2 inch.
  // They assume a rigid machine; a hobby router flexes, so the advice aims at the low end and
  // never above the machine's top feed. Depth limits are rules of thumb for a full-width slot.
  var ANCH = [3.175, 6.35, 9.525, 12.7];
  var MATERIALS = {   // id: [label, chip ranges, max depth per pass x diameter, plunge share of the feed]
    softwood: ["Softwood", [[.003, .005], [.009, .011], [.015, .018], [.019, .021]], 1.0, .33],
    hardwood: ["Hardwood", [[.002, .004], [.008, .010], [.013, .015], [.016, .018]], 0.5, .25],
    plywood: ["Plywood", [[.003, .006], [.010, .012], [.015, .017], [.019, .021]], 0.75, .33],
    mdf: ["MDF", [[.004, .007], [.013, .016], [.020, .023], [.024, .027]], 1.0, .33],
    acrylic: ["Acrylic", [[.002, .004], [.006, .008], [.008, .010], [.010, .012]], 0.5, .25],
    hdpe: ["HDPE / soft plastic", [[.003, .006], [.007, .010], [.010, .012], [.012, .016]], 0.75, .33],
    aluminium: ["Aluminium", [[.0005, .001], [.001, .002], [.002, .003], [.003, .004]], 0.2, .2],
  };

  // With the shared feeds table (adapters/feeds.js) on the page, its figures are used, scaled for the
  // machine class (o.mclass: light, hobby, rigid), so the scanner judges files the way Auto feeds makes them.
  var FMAP = { softwood: "soft", hardwood: "hard", plywood: "ply", mdf: "mdf", acrylic: "acr", hdpe: "hdpe", aluminium: "alu" };
  function shared(mat) { return typeof CSFeeds !== "undefined" && CSFeeds.FAM[FMAP[mat] || "soft"]; }
  var CHART = { c: { wood: 1, sheet: 1, plastic: 1, metal: 1 }, d: 1 };   // the makers' figures unscaled
  function classOf(o) { return typeof CSFeeds !== "undefined" && (o && o.mclass === "chart" ? CHART : CSFeeds.CLASSES[o && o.mclass] || CSFeeds.CLASSES.hobby); }
  function chipRange(mat, d, o, flutes) {   // [lo, hi] mm per tooth for a cutting diameter d mm
    var f = shared(mat);
    if (f) {
      var r = CSFeeds.chipAt(flutes === 1 && f.o ? f.o : f.row, d), k = classOf(o).c[f.g];
      return [r[0] * k, r[1] * k];
    }
    var t = (MATERIALS[mat] || MATERIALS.softwood)[1], lo, hi;
    d = Math.max(0.2, d);
    if (d <= ANCH[0]) { lo = t[0][0] * d / ANCH[0]; hi = t[0][1] * d / ANCH[0]; }
    else if (d >= ANCH[3]) { lo = t[3][0]; hi = t[3][1]; }
    else for (var a = 0; a < 3; a++) if (d <= ANCH[a + 1]) {
      var k = (d - ANCH[a]) / (ANCH[a + 1] - ANCH[a]);
      lo = t[a][0] + (t[a + 1][0] - t[a][0]) * k; hi = t[a][1] + (t[a + 1][1] - t[a][1]) * k;
      break;
    }
    return [lo * 25.4, hi * 25.4];
  }

  function cuttingDiameter(tool, depth) {   // a V-bit or ball cuts with less than its diameter when shallow
    var d = tool.d;
    depth = Math.max(0, depth || 0);
    if (tool.type === "vbit" && tool.angle > 0) return Math.max(0.3, Math.min(d, 2 * depth * Math.tan(tool.angle * Math.PI / 360)));
    if (tool.type === "ball" && depth < d / 2) { var r = d / 2; return Math.max(0.3, 2 * Math.sqrt(Math.max(0, r * r - (r - depth) * (r - depth)))); }
    return d;
  }

  function recommend(tool, rpm, o, depth) {
    var m = MATERIALS[o.material] || MATERIALS.softwood;
    var z = Math.max(1, Math.round(tool.flutes || 2));
    var deff = cuttingDiameter(tool, depth == null ? tool.d : depth), cr = chipRange(o.material, deff, o, z);
    var r = Math.min(Math.max(rpm || tool.rpm || 18000, o.rpm_min), o.rpm_max);
    var f = r * z * cr[0], capped = false;
    if (f > o.max_feed) {   // the machine can't feed that fast: slow the spindle to keep the chip
      r = Math.min(Math.max(o.max_feed / (z * cr[0]), o.rpm_min), o.rpm_max);
      f = Math.min(o.max_feed, r * z * cr[0]);
      capped = true;
    }
    var sf = shared(o.material), dx = sf ? sf.doc * classOf(o).d : m[2];
    var doc = tool.type === "flat" || tool.type === "drill" ? tool.d * dx * (tool.d < 3 ? 0.5 : 1) : null;
    return { rpm: Math.round(r / 100) * 100, feed: Math.round(f), plunge: Math.max(20, Math.round(Math.min(f * m[3], o.max_feed / 3))),
             chip: cr, deff: deff, doc: doc, capped: capped, flutes: z };
  }

  function verdict(chip, cr) {
    if (!(chip > 0)) return ["info", "no cutting moves found"];
    if (chip < 0.5 * cr[0]) return ["warn", "rubbing: the bit scrapes instead of cutting, dulls fast and can burn the wood"];
    if (chip < cr[0]) return ["ok", "light: fine on a light machine; feed faster if you see burning"];
    if (chip <= cr[1] * 1.15) return ["ok", "good"];
    return ["warn", "heavy: over the usual maximum; the bit can break or the machine skip steps"];
  }

  // ---------------------------------------------------------------- the checks
  // id: [severity, title, what it means, fix label (null: no automatic fix), fix on by default]
  var CHECKS = {
    rapid_cut: ["error", "Rapids through the stock", "G0 moves sideways below the stock top through wood that hasn't been cut. At rapid speed that snaps bits and drags the work.", "Lift to safe Z, move, feed back down", true],
    rapid_plunge: ["error", "Rapid plunges into the stock", "G0 goes down below the stock top into uncut wood instead of feeding in.", "Plunge at the plunge feed", true],
    start_xy: ["warn", "XY moves with the Z height unknown", "The first sideways move (or the first after a tool change) comes before any Z move, so the bit travels at whatever height it was left, maybe touching the stock or clamps.", "Lift to safe Z first", true],
    rapid_skim: ["warn", "Rapids skimming the stock top", "G0 moves sideways less than 0.5 mm above the stock. A high spot, a chip or a warped board and the bit drags.", "Lift to the clearance height", true],
    low_travel: ["info", "Travel moves below safe Z", "Sideways rapids lower than your safe Z. Fine over flat stock; not over clamps.", "Raise them to safe Z", false],
    rapid_cleared: ["info", "Rapids at depth inside cut areas", "G0 moves below the stock top, but only through space this file has already cut. Usually fine.", null, false],
    rapid_into_cut: ["info", "Rapids down into cut areas", "G0 goes below the stock top into a pocket this file already cut (to just above the last pass). Usually fine.", null, false],
    spindle_off: ["error", "Cutting with the spindle off", "Feed moves go into the stock before any M3, after an M5, or with S0.", "Start the spindle (M3) first", true],
    spinup: ["warn", "No spin-up pause after M3", "The bit reaches the stock moments after the spindle is switched on, before it is up to speed.", "Pause after M3 (G4)", true],
    m4: ["warn", "Spindle reversed (M4)", "M4 runs the spindle counter-clockwise. Router bits cut clockwise: in reverse they rub, burn and can snap.", "Use M3", true],
    rpm_range: ["warn", "Spindle speed outside its range", "S asks for more or less than the spindle's rpm range in the settings.", "Clamp to the range", false],
    no_feed: ["error", "Feed moves with no feed rate", "G1/G2/G3 before any F word: GRBL stops with error 22 (undefined feed rate).", "Add the recommended feed", true],
    plunge_fast: ["warn", "Plunging at the cutting feed", "Straight-down feed moves into the stock at much more than this bit's plunge rate. A bit plunges far worse than it cuts sideways.", "Plunge at the plunge feed", true],
    feed_max: ["info", "Feeds over the machine's top speed", "The controller caps them at the axis limits, so the job runs slower than written.", "Cap at the top feed", false],
    air_feed: ["info", "Feed moves in the air", "G1 moves entirely above the stock: slow travel that could be a rapid.", "Rapid instead", false],
    slow_retract: ["info", "Slow straight retracts", "G1 moves straight up, at the cutting feed, out of the cut. A rapid up the bit's own hole is safe and quicker.", "Rapid instead", false],
    arc_radius: ["error", "Arcs the controller rejects", "The arc's end is not the same distance from its centre as its start (rounding in the CAM). GRBL and FluidNC stop with error 33.", "Recompute the centres", true],
    arc_r: ["error", "R arcs too small for their ends", "The radius is less than half the distance between the arc's ends: no such arc exists.", "Use the smallest radius that fits", true],
    arc_full_r: ["error", "Full circles written with R", "A circle that starts and ends at the same point can't be given by a radius; the controller rejects it.", null, false],
    canned: ["error", "Drilling cycles (G81-G89)", "GRBL and FluidNC have no canned drilling cycles; they stop with error 20.", "Write them out as moves", true],
    m6: ["error", "M6 tool change", "GRBL rejects M6 (error 20). FluidNC only stops on M6 when a tool-change routine is set up in its config.", "Pause with M0 instead", true],
    tc_low: ["warn", "Tool change with the bit low", "The program stops for a tool change without lifting the bit first.", "Lift to safe Z first", true],
    pause_low: ["warn", "Pause with the bit in the stock", "M0/M1 stops the program while the bit is below the stock top.", "Lift during the pause", true],
    end_low: ["warn", "Program ends with the bit low", "M2/M30 ends the job with the bit near or in the stock.", "Lift to safe Z at the end", true],
    no_end: ["info", "No program end", "The file stops without M2/M30, so the spindle can be left running.", "Add spindle off, lift and M30", true],
    unsupported: ["error", "Codes the controller doesn't know", "Commands this controller rejects (error 20). Some are harmless settings from other machines and can be removed.", "Remove the harmless ones", true],
    comp: ["error", "Cutter compensation (G41/G42)", "GRBL and FluidNC don't offset the path by the bit radius. Post the file again with compensation done in the computer (CAM).", null, false],
    words: ["error", "Letters the controller doesn't know", "Words like O (program number), H (length offset) or D (radius offset) that GRBL rejects.", "Remove them", true],
    rotary: ["warn", "Rotary axis words (A/B/C)", "The file moves a 4th axis. A 3-axis machine rejects these.", null, false],
    syntax: ["error", "Lines the controller can't read", "Malformed numbers, a letter twice on one line, two motion commands on one line, or expressions.", null, false],
    comment: ["error", "Broken comments", "Nested or unclosed parentheses: the controller reads the rest of the comment as code.", "Repair them", true],
    nonascii: ["error", "Non-ASCII characters", "Letters like – ’ ° Ø in comments. GRBL and FluidNC read bytes above 127 as real-time commands (feed and spindle overrides, safety door) when streamed.", "Replace with plain text", true],
    units_missing: ["warn", "No units (G20/G21)", "The file doesn't say mm or inches, so it runs in whatever the last job left set.", "Add G21 (mm) at the top", true],
    dist_missing: ["warn", "No G90 at the start", "The file doesn't set absolute positioning, so a G91 left from before would make every move relative.", "Add G90 at the top", true],
    units_guess: ["warn", "Sizes look like the wrong units", "The numbers fit inches better than mm (or the other way round).", null, false],
    deep: ["warn", "Cuts into the spoilboard", "Cuts go deeper than the stock thickness in the settings.", null, false],
    nocut: ["warn", "Nothing cuts below Z0", "No feed move goes below Z0. If Z0 is the spoilboard, set Z0 to bottom in the settings; otherwise this is an air cut.", null, false],
    g92: ["warn", "G92 offsets", "G92 offsets stay in force after the program ends and shift the next job.", "Clear them at the end (G92.1)", false],
    g28: ["warn", "G28/G30 with positions", "G28 X.. Y.. Z.. first rapids to that point in work coordinates (often down to Z0), then to the stored position.", null, false],
    g53: ["info", "Machine-coordinate moves (G53)", "These go to machine positions; they need a homed machine.", null, false],
    wcs: ["info", "Work offsets", "The file changes or sets work offsets (G54-G59, G10); the preview draws everything in one.", null, false],
    dwell_long: ["warn", "Very long pauses (G4)", "G4 P is in seconds on GRBL, FluidNC and LinuxCNC. Values like P1000 look like milliseconds.", "Read them as milliseconds", false],
  };
  var SEVRANK = { error: 0, warn: 1, info: 2 };

  // ---------------------------------------------------------------- text helpers
  var TOK = /[A-Z][-+]?(?:\d+\.?\d*|\.\d+)/g;
  var LINE_OK = /^(?:[A-Z][-+]?(?:\d+\.?\d*|\.\d+))*$/;

  function splitComments(s) {   // [code, comment segments, problem]
    if (s.indexOf("(") < 0 && s.indexOf(";") < 0 && s.indexOf(")") < 0) return [s, null, null];
    var code = "", coms = [], prob = null, i = 0, n = s.length;
    while (i < n) {
      var c = s[i];
      if (c === "(") {
        var d = 0, j = i;
        for (; j < n; j++) {
          if (s[j] === "(") { if (++d > 1) prob = prob || "nested"; }
          else if (s[j] === ")" && --d === 0) break;
        }
        if (j >= n) { coms.push(s.slice(i)); prob = "unclosed"; break; }
        coms.push(s.slice(i, j + 1)); i = j + 1; continue;
      }
      if (c === ";") { coms.push(s.slice(i)); break; }
      if (c === ")") { prob = prob || "stray"; i++; continue; }
      code += c; i++;
    }
    return [code, coms, prob];
  }

  function repairComments(s) {
    var p = splitComments(s), code = p[0].trim();
    var coms = (p[1] || []).map(function (c) {
      if (c[0] === ";") return c;
      var inner = c.slice(1, c.endsWith(")") && p[2] !== "unclosed" ? -1 : undefined);
      return "(" + inner.replace(/\(/g, "[").replace(/\)/g, "]") + ")";
    });
    return code + (code && coms.length ? " " : "") + coms.join(" ");
  }

  var ASCII = { "–": "-", "—": "-", "‒": "-", "−": "-", "‐": "-", "‘": "'", "’": "'", "′": "'", "“": '"', "”": '"', "″": '"',
                "°": "deg", "º": "deg", "×": "x", "Ø": "D", "ø": "D", "⌀": "D", "µ": "u", "μ": "u", "…": "...", "½": "1/2",
                "¼": "1/4", "¾": "3/4", "²": "2", "³": "3", "±": "+/-", " ": " ", "﻿": "", "​": "" };
  function toAscii(s) {
    var out = "";
    for (var k = 0; k < s.length; k++) {
      var c = s[k];
      if (c.charCodeAt(0) < 128) { out += c; continue; }
      if (ASCII[c] !== undefined) { out += ASCII[c]; continue; }
      var n = c.normalize ? c.normalize("NFKD").replace(/[^\x00-\x7f]/g, "") : "";
      out += n || "?";
    }
    return out;
  }
  // bytes GRBL / FluidNC treat as real-time commands when they arrive over the serial line
  var REALTIME = { 0x84: "safety door", 0x85: "jog cancel", 0x90: "feed 100%", 0x91: "feed +10%", 0x92: "feed -10%",
                   0x93: "feed +1%", 0x94: "feed -1%", 0x95: "rapid 100%", 0x96: "rapid 50%", 0x97: "rapid 25%",
                   0x99: "spindle 100%", 0x9A: "spindle +10%", 0x9B: "spindle -10%", 0x9C: "spindle +1%",
                   0x9D: "spindle -1%", 0x9E: "spindle stop", 0xA0: "coolant toggle", 0xA1: "mist toggle" };
  function realtimeHits(s) {
    var hits = [];
    var b = typeof TextEncoder !== "undefined" ? new TextEncoder().encode(s) : [];
    for (var k = 0; k < b.length; k++) if (REALTIME[b[k]] && hits.indexOf(REALTIME[b[k]]) < 0) hits.push(REALTIME[b[k]]);
    return hits;
  }

  function num(v, dec) {
    var s = v.toFixed(dec);
    if (s.indexOf(".") >= 0) s = s.replace(/0+$/, "").replace(/\.$/, "");
    return s === "-0" ? "0" : s;
  }
  function gword(c) { return c % 10 ? "G" + (c / 10).toFixed(1) : "G" + c / 10; }
  function canon(t) {   // "G01" -> "G1", "M06" -> "M6", "X1.50" -> "X1.50"
    var L = t[0];
    return L === "G" || L === "M" ? L + String(parseFloat(t.slice(1))) : t;
  }
  function tokens(code) { return code.toUpperCase().replace(/\s+/g, "").match(TOK) || []; }

  // a line rewritten from its words: e = {pre: [], post: [], del: ["H", "M6", "G43"], set: {F: "300"}, swap: {M4: "M3"}}
  function rebuild(raw, e) {
    var p = splitComments(raw), t = tokens(p[0]);
    if (e.del) t = t.filter(function (w) { var c = canon(w); return e.del.indexOf(w[0]) < 0 && e.del.indexOf(c) < 0; });
    if (e.swap) t = t.map(function (w) { return e.swap[canon(w)] || w; });
    var post = (e.post || []).slice();
    if (e.set) Object.keys(e.set).forEach(function (L) {
      var k = t.findIndex(function (w) { return w[0] === L; });
      if (k >= 0) t[k] = L + e.set[L]; else post.push(L + e.set[L]);
    });
    var lead = t.length && t[0][0] === "N" ? [t.shift()] : [];
    t = lead.concat(e.pre || [], t, post);
    var com = p[1] && p[1].length ? p[1].join(" ") : "";
    return t.join(" ") + (t.length && com ? " " : "") + com;
  }

  // the state a written line leaves behind: motion mode, distance mode and feed
  function light(st, text) {
    var t = tokens(splitComments(text)[0]);
    for (var k = 0; k < t.length; k++) {
      var w = t[k], v = parseFloat(w.slice(1));
      if (w[0] === "G") {
        var g = Math.round(v * 10);
        if (MOTION[g]) st.mot = g;
        else if (g === 900) st.abs = 1;
        else if (g === 910) st.abs = 0;
      } else if (w[0] === "F") st.f = v;
    }
  }

  // ---------------------------------------------------------------- controller tables
  var MOTION = {}; [0, 10, 20, 30, 382, 383, 384, 385, 800, 730, 810, 820, 830, 840, 850, 860, 870, 880, 890].forEach(function (g) { MOTION[g] = 1; });
  var CANNED = { 730: 1, 810: 1, 820: 1, 830: 1, 850: 1, 890: 1 };       // ones that can be written out
  var CANNED_OTHER = { 840: 1, 860: 1, 870: 1, 880: 1 };                  // tapping / boring: can't
  var set = function (a) { var o = {}; a.forEach(function (x) { o[x] = 1; }); return o; };
  var GRBL_G = set([0, 10, 20, 30, 40, 100, 170, 180, 190, 200, 210, 280, 281, 300, 301, 382, 383, 384, 385, 400, 431, 490,
                    530, 540, 550, 560, 570, 580, 590, 610, 800, 900, 910, 911, 920, 921, 930, 940]);
  var REMOVABLE_G = set([640, 641, 611, 150, 970, 980, 990, 430, 491, 50]);
  var GRBL_M = set([0, 1, 2, 30, 3, 4, 5, 8, 9, 56]);
  var FLUID_M = set([0, 1, 2, 30, 3, 4, 5, 6, 7, 8, 9, 56, 62, 63, 64, 65, 66, 67, 68]);
  var REMOVABLE_M = set([7, 48, 49, 50, 51, 52, 53]);

  var DEFAULTS = { post: "grbl", z0: "top", stock_t: 0, safe_z: 5, clear: 1, spindle: "gcode", dwell: 3,
                   rpm_min: 8000, rpm_max: 24000, max_feed: 3000, material: "softwood", mclass: "hobby", tools: {}, fix: {}, fs: {}, job_tools: {} };
  function options(o) {
    var r = {};
    Object.keys(DEFAULTS).forEach(function (k) { r[k] = o && o[k] !== undefined && o[k] !== "" ? o[k] : DEFAULTS[k]; });
    ["stock_t", "safe_z", "clear", "dwell", "rpm_min", "rpm_max", "max_feed"].forEach(function (k) { r[k] = +r[k] || 0; });
    r.safe_z = Math.max(r.safe_z, 0.5); r.clear = Math.max(0.2, Math.min(r.clear, r.safe_z));
    r.max_feed = r.max_feed > 0 ? r.max_feed : 3000; r.rpm_max = Math.max(r.rpm_max, r.rpm_min + 1);
    r.grblLike = r.post !== "linuxcnc" && r.post !== "mach";   // Mach3 / Mach4 read the full G-code set too
    r.manualTc = r.post === "grbl" || r.post === "fluidnc" || r.post === "mach";   // tool changes by hand: Z is re-zeroed
    return r;
  }
  function fixOn(o, id) { var c = CHECKS[id]; return !!(c && c[3] && (o.fix[id] !== undefined ? o.fix[id] : c[4])); }

  // ---------------------------------------------------------------- one read of a file
  var F_EXPMOT = 1, F_EXPF = 2, F_EXPDIST = 4, F_AXES = 8, F_NEEDMOT = 16, F_FEED = 32;

  function Pass(text, o, fixing, known, preview) {
    var src = text.replace(/\r\n?/g, "\n").split("\n");
    if (src.length && src[src.length - 1] === "") src.pop();
    this.src = src; this.o = o; this.fixing = fixing; this.preview = preview;
    var n = src.length;
    this.lMot = new Int16Array(n); this.lF = new Float64Array(n); this.lAbs = new Uint8Array(n); this.lFl = new Uint8Array(n);
    this.before = new Map(); this.after = new Map(); this.repl = new Map(); this.wed = new Map(); this.fover = new Map();
    this.rawFix = new Map(); this.tail = []; this.found = {};
    // modal state
    this.unit = 1; this.inch = false; this.unitsSet = false; this.distSet = false; this.unitsAtMotion = null;
    this.abs = 1; this.arcAbs = false; this.plane = 170; this.mot = 0; this.fRaw = 0; this.inverse = false;
    this.spin = 0; this.rpm = 0; this.spinFlagged = false; this.spunUp = true; this.m3Line = -1; this.sinceM3 = 1e9;
    this.tSel = null; this.tool = "0"; this.cyc = null; this.retract = 980;
    this.zshift = o.z0 === "bottom" && o.stock_t > 0 ? o.stock_t : 0;
    this.off = [0, 0, -this.zshift];
    this.x = null; this.y = null; this.z = null; this.zmax = o.safe_z;
    this.ended = false; this.firstCode = -1; this.firstMotion = -1; this.cutAny = false; this.feedAny = false;
    this.lastTc = -99; this.lastTcT = null; this.afterTc = false; this.wcsUsed = {};
    this.time = 0; this.dist = 0; this.zminCut = 0;
    this.map = new Map(); this.fmap = new Map(); this.stamps = {};
    this.tools = {};    // per tool key: stats
    this.tinfo = known ? JSON.parse(JSON.stringify(known)) : {};   // tool details found in comments
    this.recCache = {};
    this.fsLines = []; this.sLines = [];
    var t = text;
    this.tcMode = /^[^(;\n]*?M0*6(?![\d.])/im.test(t) ? "m6" : /^[^(;\n]*?T\d/im.test(t) ? "t" : "comment";
    // preview
    this.segs = []; this.seg = null; this.bmin = [Infinity, Infinity, Infinity]; this.bmax = [-Infinity, -Infinity, -Infinity];
    this.cmin = [Infinity, Infinity, Infinity]; this.cmax = [-Infinity, -Infinity, -Infinity];
  }
  var P = Pass.prototype;

  P.issue = function (id, i, fixed, extra) {
    var f = this.found[id] || (this.found[id] = { n: 0, fixed: 0, lines: [], sev: null, extra: null });
    f.n++;
    if (fixed) f.fixed++;
    if (f.lines.length < 12 && (!f.lines.length || f.lines[f.lines.length - 1] !== i)) f.lines.push(i);
    if (extra && !f.extra) f.extra = extra;
  };
  P.can = function (id) { return this.fixing && fixOn(this.o, id); };
  P.ins = function (map, i, lines) { var a = map.get(i); if (a) a.push.apply(a, lines); else map.set(i, lines.slice()); };
  P.replace = function (i, lines) { if (this.repl.has(i)) return false; this.repl.set(i, lines); return true; };
  P.edit = function (i, e) {
    var w = this.wed.get(i);
    if (!w) { this.wed.set(i, e); return; }
    ["pre", "post", "del"].forEach(function (k) { if (e[k]) w[k] = (w[k] || []).concat(e[k]); });
    ["set", "swap"].forEach(function (k) { if (e[k]) w[k] = Object.assign(w[k] || {}, e[k]); });
  };
  // internal -> file text
  P.fz = function (z) { return num((z - this.off[2]) / this.unit, this.inch ? 4 : 3); };
  P.fxy = function (a, v) { return num((v - this.off[a]) / this.unit, this.inch ? 4 : 3); };
  P.ff = function (f) { return num(f / this.unit, this.inch ? 2 : 0) || "1"; };
  P.raw = function (i) { return this.rawFix.has(i) ? this.rawFix.get(i) : this.src[i]; };

  P.toolOf = function (key) {   // the bit: your settings, then the file's comments, then the Cheese Shop job, then a 1/4" flat
    var u = this.o.tools[key] || {}, c = this.tinfo[key] || {}, j = this.o.job_tools[key] || {};
    var unitK = this.unitsAtMotion === "in" ? 25.4 : 1;
    var cd = c.d != null ? (c.dUnit === "file" ? c.d * unitK : c.d) : null;
    var t = {
      d: +u.d > 0 ? +u.d : cd > 0 ? cd : +j.diameter > 0 ? +j.diameter : 6.35,
      flutes: +u.flutes > 0 ? +u.flutes : c.flutes > 0 ? c.flutes : 2,
      type: u.type || c.type || j.type || "flat",
      angle: +u.angle > 0 ? +u.angle : c.angle > 0 ? c.angle : +j.angle > 0 ? +j.angle : 0,
      rpm: +u.rpm > 0 ? +u.rpm : +j.rpm > 0 ? +j.rpm : 0,
    };
    if (t.type === "vbit" && !t.angle) t.angle = 60;
    t.src = +u.d > 0 ? "yours" : cd > 0 ? "file" : +j.diameter > 0 ? "job" : "default";
    return t;
  };
  P.rec = function () {
    var r = this.rpm > 0 ? this.rpm : 0, k = this.tool + "|" + r;
    if (!this.recCache[k]) { var t = this.toolOf(this.tool); this.recCache[k] = recommend(t, r || t.rpm, this.o); }
    return this.recCache[k];
  };
  P.recChart = function () {
    var r = this.rpm > 0 ? this.rpm : 0, k = this.tool + "|" + r;
    if (!this.recCache["chart " + k]) { var t = this.toolOf(this.tool); this.recCache["chart " + k] = recommend(t, r || t.rpm, Object.assign({}, this.o, { mclass: "chart" })); }
    return this.recCache["chart " + k];
  };
  P.stats = function () {
    var k = this.tool;
    return this.tools[k] || (this.tools[k] = { cutT: 0, fh: new Map(), rh: new Map(), ph: new Map(), pT: 0, doc: new Map(), zmin: 0, first: -1, fmax: 0 });
  };

  // ---- two cut maps in 1 mm cells (0 = untouched stock top): `map` holds the deepest Z the bit
  // centre reached (for depth per pass), `fmap` the deepest Z the whole bit cut, with its shape
  // (for "does this rapid pass through wood or through air")
  var CELL = 1;
  function key(x, y) { return Math.floor(x / CELL) * 65536 + Math.floor(y / CELL); }
  P.depth = function (x, y) { var v = this.fmap.get(key(x, y)); return v === undefined ? 0 : v; };
  P.stamp = function () {   // cells a little inside the bit's edge, and how far above the tip each is
    var t = this.toolOf(this.tool), k = this.tool + "|" + t.d + t.type + t.angle;
    if (this.stamps[k]) return this.stamps[k];
    var R = t.d / 2 * 0.9, n = Math.ceil(R / CELL), out = [];
    for (var j = -n; j <= n; j++) for (var i = -n; i <= n; i++) {
      var r = Math.hypot(i, j) * CELL;
      if (r > R) continue;
      var dz = t.type === "ball" ? t.d / 2 - Math.sqrt(t.d * t.d / 4 - r * r) : t.type === "vbit" && t.angle > 0 ? r / Math.tan(t.angle * Math.PI / 360) : 0;
      out.push(i * 65536 + j, dz);
    }
    return (this.stamps[k] = out);
  };
  P.cleared = function (x0, y0, z0, x1, y1, z1) {   // does this rapid stay in space already cut?
    var L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.ceil(L / (CELL / 2)));
    for (var s = 0; s <= n; s++) {
      var t = s / n, z = z0 + (z1 - z0) * t;
      if (z < -1e-6 && this.depth(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t) > z + 0.05) return false;
    }
    return true;
  };
  P.mark = function (x0, y0, z0, x1, y1, z1, st) {
    var L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.ceil(L / (CELL / 2))), M = this.map, side = L > 1e-6;
    for (var s = 0; s <= n; s++) {
      var t = s / n, z = z0 + (z1 - z0) * t;
      if (z >= 0) continue;
      var x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t, k = key(x, y), v = M.get(k);
      if (side && s > 0) {   // depth of this pass: below the deepest cut so far here or right next to it
        var prev = v === undefined ? 0 : v;
        [k + 1, k - 1, k + 65536, k - 65536].forEach(function (q) { var w = M.get(q); if (w !== undefined && w < prev) prev = w; });
        if (z < prev - 0.01) { var d = Math.round((prev - z) * 10) / 10; st.doc.set(d, (st.doc.get(d) || 0) + 1); }
      }
      if (v === undefined || z < v) M.set(k, z);
      if (k !== this.lastStampK || z < this.lastStampZ - 0.05) {   // stamp the bit when it reaches a new cell or goes deeper
        var S = this.stamp(), F = this.fmap;
        for (var q = 0; q < S.length; q += 2) { var kk = k + S[q], vv = z + S[q + 1], cv = F.get(kk); if (cv === undefined || vv < cv) F.set(kk, vv); }
        this.lastStampK = k; this.lastStampZ = z;
      }
    }
  };

  // ---- preview segments
  P.pt = function (kind, x, y, z) {
    var t = this.curTool || (this.curTool = this.toolShape());
    if (!this.preview) {}
    else if (!this.seg || this.seg.k !== kind || this.seg.tk !== t) {
      this.seg = { k: kind, t: t, tk: t, p: [] };
      var lx = this.px, ly = this.py, lz = this.pz;
      this.seg.p.push(lx == null ? NaN : lx, ly == null ? NaN : ly, lz == null ? NaN : lz);
      this.segs.push(this.seg);
    }
    if (this.preview) this.seg.p.push(x == null ? NaN : x, y == null ? NaN : y, z == null ? NaN : z);
    this.px = x; this.py = y; this.pz = z;
    if (x != null && y != null && z != null) {
      var b0 = this.bmin, b1 = this.bmax;
      if (x < b0[0]) b0[0] = x; if (y < b0[1]) b0[1] = y; if (z < b0[2]) b0[2] = z;
      if (x > b1[0]) b1[0] = x; if (y > b1[1]) b1[1] = y; if (z > b1[2]) b1[2] = z;
      if (kind === "f") {
        var c0 = this.cmin, c1 = this.cmax;
        if (x < c0[0]) c0[0] = x; if (y < c0[1]) c0[1] = y; if (z < c0[2]) c0[2] = z;
        if (x > c1[0]) c1[0] = x; if (y > c1[1]) c1[1] = y; if (z > c1[2]) c1[2] = z;
      }
    }
  };
  P.toolShape = function () { var t = this.toolOf(this.tool); return [t.d, t.type === "drill" ? "flat" : t.type, t.angle]; };

  P.switchTool = function (k) { k = String(k); if (k !== this.tool) { this.tool = k; this.curTool = null; } };

  // ---------------------------------------------------------------- moves
  P.rapid = function (i, x1, y1, z1, nofix) {
    var o = this.o, x0 = this.x, y0 = this.y, z0 = this.z;
    var xyMoved = differ(x0, x1) || differ(y0, y1);
    if (xyMoved) {
      if (z0 == null && (z1 == null || z1 < o.safe_z - 1e-6)) {
        var fx = !nofix && this.can("start_xy");
        if (fx) this.ins(this.before, i, [(this.abs ? "" : "G90 ") + "G0 Z" + this.fz(o.safe_z)]);
        this.issue("start_xy", i, fx);
        if (this.afterTc && !o.manualTc && this.found.start_xy.n === 1) this.found.start_xy.sev = "info";
      } else if (z0 != null && z1 != null && x0 != null && y0 != null && x1 != null && y1 != null) {
        var zmin = Math.min(z0, z1);
        if (zmin < -1e-6) {
          if (this.cleared(x0, y0, z0, x1, y1, z1)) this.issue("rapid_cleared", i);
          else this.issue("rapid_cut", i, !nofix && this.can("rapid_cut") && this.liftReplace(i, o.safe_z, z1));
        } else if (zmin < 0.5 - 1e-6) {
          if (!this.cleared(x0, y0, zmin - 0.5, x1, y1, zmin - 0.5)) this.issue("rapid_skim", i, !nofix && this.can("rapid_skim") && this.liftReplace(i, o.clear, z1));
        }
        else if (zmin < o.safe_z - 1e-6 && !nofix) this.issue("low_travel", i, !nofix && this.can("low_travel") && this.liftReplace(i, o.safe_z, z1));
      }
    } else if (z1 != null && (z0 == null ? z1 < -1e-6 : z1 < z0 - 1e-6) && z1 < -1e-6 && x1 != null && y1 != null) {
      if (z0 == null) z0 = this.zmax;   // from an unknown height: it comes from above
      if (this.depth(x1, y1) <= z1 + 0.05) { if (!nofix) this.issue("rapid_into_cut", i); }
      else {
        var ok = false;
        if (!nofix && this.can("rapid_plunge")) {
          var L = [], rest = rebuild(this.raw(i), { del: ["Z", "G0", "G90", "G91"] });
          if (rest && /[A-Z]\d/i.test(splitComments(rest)[0])) L.push(rest);
          var pf = this.abs ? "" : "G90 ";
          if (z0 > o.clear + 1e-6) L.push(pf + "G0 Z" + this.fz(o.clear)), pf = "";
          L.push(pf + "G1 Z" + this.fz(z1) + " F" + this.ff(this.plungeFeed()));
          ok = this.replace(i, L);
        }
        this.issue("rapid_plunge", i, ok);
      }
    }
    if (z1 != null && z1 > this.zmax) this.zmax = z1;
    var d = x0 != null && y0 != null && z0 != null && x1 != null && y1 != null && z1 != null ? Math.hypot(x1 - x0, y1 - y0, z1 - z0) : 0;
    this.time += d / o.max_feed * 60; this.sinceM3 += d / o.max_feed * 60;
    this.pt("r", x1, y1, z1);
    this.x = x1; this.y = y1; this.z = z1;
    if (z1 != null) this.afterTc = false;
  };
  function differ(a, b) { return a == null ? b != null : b == null ? false : Math.abs(a - b) > 1e-6; }

  P.plungeFeed = function () {   // for fixes: this bit's plunge rate, never faster than the file's own feed
    var r = this.rec().plunge, f = this.fRaw * this.unit;
    return f > 0 ? Math.min(r, f) : r;
  };

  // replace a sideways rapid (line i) with: lift, the same move, back down to where it ended
  P.liftReplace = function (i, lift, z1) {
    var o = this.o, rel = !this.abs, L = [];
    L.push((rel ? "G90 " : "") + "G0 Z" + this.fz(lift));
    L.push(rebuild(this.raw(i), { del: ["Z", "G0", "G1", "G90", "G91"], pre: rel ? ["G91", "G0"] : ["G0"] }));
    var pf = rel ? "G90 " : "";
    if (z1 >= -1e-6) { if (z1 < lift - 1e-6) L.push(pf + "G0 Z" + this.fz(z1)); }
    else {
      if (o.clear < lift - 1e-6) L.push(pf + "G0 Z" + this.fz(o.clear)), pf = "";
      L.push(pf + "G1 Z" + this.fz(z1) + " F" + this.ff(this.plungeFeed()));
    }
    return this.replace(i, L);
  };

  P.feed = function (i, x1, y1, z1, f, how) {   // how: {arc, nofix, len (inverse time)}
    var o = this.o, x0 = this.x, y0 = this.y, z0 = this.z;
    this.feedAny = true;
    if (x0 == null || y0 == null || z0 == null || x1 == null || y1 == null || z1 == null) {
      this.pt("f", x1, y1, z1); this.x = x1; this.y = y1; this.z = z1;
      return;
    }
    var L = Math.hypot(x1 - x0, y1 - y0), D = Math.hypot(L, z1 - z0);
    if (!(f > 0)) {
      var rr = this.rec(), nf = L > 1e-6 ? rr.feed : rr.plunge;
      if (!this.noFeedFlag) {
        var fx = !how.nofix && this.can("no_feed");
        if (fx) { var fs = this.ff(nf); this.fover.set(i, fs); this.fRaw = +fs; }   // later lines then carry this feed, as the copy does
        this.issue("no_feed", i, fx);
        this.noFeedFlag = true;
      }
      f = nf;
    }
    if (f > o.max_feed * 1.02 && !how.arcSub) {
      var fm = !how.nofix && this.can("feed_max");
      if (fm) this.fover.set(i, this.ff(Math.min(o.max_feed, +this.fover.get(i) * this.unit || 1e9)));
      this.issue("feed_max", i, fm);
    }
    var zmin = Math.min(z0, z1), st = this.stats(), t = D / f * 60;
    if (st.first < 0) st.first = i;
    if (this.rpm > 0) st.lastRpm = this.rpm;
    if (L < 1e-6 && z1 > z0 + 1e-6) {   // straight up
      if (!how.nofix && !how.arc && z0 < 0.5) {
        var rf = this.can("slow_retract") && this.replace(i, [rebuild(this.raw(i), { del: ["G1", "G01"], pre: ["G0"] })]);
        this.issue("slow_retract", i, rf);
      }
    } else if (zmin < -1e-6) {
      this.cutAny = true;
      if (zmin < this.zminCut) this.zminCut = zmin;
      if (zmin < st.zmin) st.zmin = zmin;
      if (o.spindle === "gcode") {
        if (!this.spin || this.rpm <= 0) {
          if (!this.spinFlagged) {
            var sf = this.can("spindle_off");
            if (sf) {
              var tr = this.toolOf(this.tool), rpm = Math.round(this.rpm > 0 ? this.rpm : tr.rpm || this.rec().rpm);
              this.ins(this.before, i, ["M3 S" + rpm, "G4 P" + num(o.dwell, 1)]);
            }
            this.issue("spindle_off", i, sf);
            this.spinFlagged = true;
          }
        } else if (!this.spunUp) {
          if (this.sinceM3 < o.dwell - 0.05) {
            var sp = this.can("spinup") && this.m3Line >= 0;
            if (sp) this.ins(this.after, this.m3Line, ["G4 P" + num(o.dwell, 1)]);
            this.issue("spinup", this.m3Line >= 0 ? this.m3Line : i, sp);
          }
          this.spunUp = true;
        }
      }
      if (L < 1e-6 && z1 < z0) {   // straight down into the stock
        st.pT += t; st.ph.set(f, (st.ph.get(f) || 0) + t);
        var pr = this.recChart().plunge;   // judged on the makers' figures: a plunge at the cutting feed, not a light machine's
        if (f > pr * 1.25 + 1 && this.depth(x1, y1) > z1 + 0.05 && !how.arcSub) {
          var pfx = !how.nofix && this.can("plunge_fast");
          if (pfx) { var cur = this.fover.get(i); this.fover.set(i, this.ff(Math.min(pr, cur ? +cur * this.unit : 1e9))); }
          this.issue("plunge_fast", i, pfx);
        }
        if (this.fixing && !how.nofix) this.fsLines.push([i, this.tool, "p", this.fRaw, this.unit]);
      } else if (L >= 1e-6) {
        st.cutT += t; st.fh.set(f, (st.fh.get(f) || 0) + t);
        var rk = this.rpm > 0 ? this.rpm : 0; st.rh.set(rk, (st.rh.get(rk) || 0) + t);
        if (f > st.fmax) st.fmax = f;
        if (this.fixing && !how.nofix && !how.arcSub) this.fsLines.push([i, this.tool, "c", this.fRaw, this.unit]);
      }
      this.mark(x0, y0, z0, x1, y1, z1, st);
      if (o.stock_t > 0 && zmin < -o.stock_t - 0.5) this.issue("deep", i, false, num(-zmin - o.stock_t, 1) + " mm below the stock");
    } else if (!how.nofix && !how.arc) {
      if (L >= 1e-6 && zmin >= o.clear - 1e-6 && D > 0.5) {
        var af = this.can("air_feed") && this.replace(i, [rebuild(this.raw(i), { del: ["G1", "G01"], pre: ["G0"] })]);
        this.issue("air_feed", i, af);
      }
    }
    this.time += t; this.sinceM3 += t; this.dist += D;
    this.pt("f", x1, y1, z1);
    this.x = x1; this.y = y1; this.z = z1;
    this.afterTc = false;
  };

  // ---------------------------------------------------------------- arcs
  P.arcMove = function (i, cw, w, tg, fl) {
    var o = this.o, s = [this.x, this.y, this.z], e = tg, u = this.unit;
    if (s[0] == null || s[1] == null || s[2] == null || e[0] == null || e[1] == null || e[2] == null) return this.feed(i, e[0], e[1], e[2], this.feedMM(0), { arc: true });
    var ax = this.plane === 170 ? [0, 1, 2] : this.plane === 180 ? [2, 0, 1] : [1, 2, 0], a = ax[0], b = ax[1], c = ax[2];
    var OL = ["I", "J", "K"], ca, cb, inch = this.inch;
    if (w.R !== undefined) {
      var r = w.R * u, da = e[a] - s[a], db = e[b] - s[b], d = Math.hypot(da, db);
      if (d < 1e-9) { this.issue("arc_full_r", i); return this.feed(i, e[0], e[1], e[2], this.feedMM(0), { arc: true }); }
      var h2 = 4 * r * r - d * d;
      if (h2 < 0) {
        var fixable = Math.abs(r) >= d / 2 * 0.98 || d / 2 - Math.abs(r) < 0.02;
        var fx = fixable && this.can("arc_r");
        if (fx) { var sgn = r < 0 ? -1 : 1, need = Math.ceil(d / 2 / u * (inch ? 1e5 : 1e4) + 1) / (inch ? 1e5 : 1e4); this.edit(i, { set: { R: num(sgn * need, inch ? 5 : 4) } }); }
        this.issue("arc_r", i, fx);
        h2 = 0;
      }
      var hd = -Math.sqrt(h2) / d;   // the centre as GRBL finds it
      if (!cw) hd = -hd;
      if (r < 0) hd = -hd;
      ca = s[a] + 0.5 * (da - db * hd); cb = s[b] + 0.5 * (db + da * hd);
    } else {
      var hasA = w[OL[a]] !== undefined, hasB = w[OL[b]] !== undefined;
      if (!hasA && !hasB) { this.issue("syntax", i, false, "arc with no centre (I/J/K) or radius (R)"); return this.feed(i, e[0], e[1], e[2], this.feedMM(0), { arc: true }); }
      var oa = (w[OL[a]] || 0) * u, ob = (w[OL[b]] || 0) * u;
      if (this.arcAbs) { ca = oa + this.off[a]; cb = ob + this.off[b]; } else { ca = s[a] + oa; cb = s[b] + ob; }
      var r0 = Math.hypot(s[a] - ca, s[b] - cb), r1 = Math.hypot(e[a] - ca, e[b] - cb), dr = Math.abs(r1 - r0);
      var bad = dr > 0.005 && (dr > 0.5 || dr > 0.001 * r0);   // GRBL's rule; LinuxCNC's default is about as loose
      if (bad) {
        var ma = (s[a] + e[a]) / 2, mb = (s[b] + e[b]) / 2, ea = e[a] - s[a], eb = e[b] - s[b], el = Math.hypot(ea, eb);
        var fx2 = el > 1e-9 && this.can("arc_radius");
        if (fx2) {   // move the centre to the nearest point that is equally far from both ends
          var ua = -eb / el, ub = ea / el, tt = (ca - ma) * ua + (cb - mb) * ub;
          ca = ma + tt * ua; cb = mb + tt * ub;
          var dec = inch ? 5 : 4, S = {};
          S[OL[a]] = num(((this.arcAbs ? ca - this.off[a] : ca - s[a])) / u, dec);
          S[OL[b]] = num(((this.arcAbs ? cb - this.off[b] : cb - s[b])) / u, dec);
          this.edit(i, { set: S });
        }
        this.issue("arc_radius", i, fx2, num(dr, 3) + " mm");
      }
    }
    var rr = Math.hypot(s[a] - ca, s[b] - cb), a0 = Math.atan2(s[b] - cb, s[a] - ca), a1 = Math.atan2(e[b] - cb, e[a] - ca);
    var sw = a1 - a0;
    if (cw) { while (sw >= -1e-12) sw -= 2 * Math.PI; } else { while (sw <= 1e-12) sw += 2 * Math.PI; }
    var turns = Math.max(1, Math.round(w.P || 1));
    if (turns > 1) sw += (cw ? -1 : 1) * 2 * Math.PI * (turns - 1);
    var n = Math.max(2, Math.ceil(Math.abs(sw) * 180 / Math.PI / 6)), len = Math.abs(sw) * rr, f = this.feedMM(Math.hypot(len, e[c] - s[c]));
    for (var k = 1; k <= n; k++) {
      var q = [0, 0, 0];
      if (k === n) q = e.slice();
      else {
        var an = a0 + sw * k / n;
        q[a] = ca + rr * Math.cos(an); q[b] = cb + rr * Math.sin(an); q[c] = s[c] + (e[c] - s[c]) * k / n;
      }
      this.feed(i, q[0], q[1], q[2], f, { arc: true, arcSub: k > 1 });
    }
  };
  P.feedMM = function (len) { return this.inverse ? (len > 0 && this.fRaw > 0 ? len * this.fRaw : 0) : this.fRaw * this.unit; };

  // ---------------------------------------------------------------- drilling cycles
  P.canned = function (i, g, w, entering) {
    var o = this.o, u = this.unit, cy = this.cyc;
    if (this.z == null) this.z = this.zmax;   // Z unknown (after a tool change): a cycle comes down from above
    if (entering || !cy) cy = this.cyc = { init: this.z, r: null, zb: null, q: null, p: null };
    if (w.R !== undefined) cy.r = w.R; if (w.Z !== undefined) cy.zb = w.Z; if (w.Q !== undefined) cy.q = w.Q; if (w.P !== undefined) cy.p = w.P;
    if (cy.r == null || cy.zb == null || this.z == null) { this.issue("syntax", i, false, "drilling cycle without R or Z"); return; }
    var x = this.x, y = this.y;
    if (this.abs) { if (w.X !== undefined) x = w.X * u + this.off[0]; if (w.Y !== undefined) y = w.Y * u + this.off[1]; }
    else { if (w.X !== undefined) x = (x || 0) + w.X * u; if (w.Y !== undefined) y = (y || 0) + w.Y * u; }
    var R = this.abs ? cy.r * u + this.off[2] : (cy.init != null ? cy.init : this.z) + cy.r * u;
    var Zb = this.abs ? cy.zb * u + this.off[2] : R + cy.zb * u;
    var top = this.retract === 980 && cy.init != null ? Math.max(cy.init, R) : R;
    var q = cy.q ? Math.abs(cy.q) * u : 0, f = this.fRaw * u, moves = [];
    if (this.z < R) moves.push(["r", this.x, this.y, R]);
    moves.push(["r", x, y, Math.max(this.z, R)]);
    if (Math.max(this.z, R) > R) moves.push(["r", x, y, R]);
    if ((g === 830 || g === 730) && q > 0) {
      var dd = R;
      while (dd > Zb + 1e-6) {
        var nd = Math.max(Zb, dd - q);
        moves.push(["f", x, y, nd]);
        if (nd > Zb + 1e-6) {
          if (g === 830) { moves.push(["r", x, y, R]); moves.push(["r", x, y, nd + 0.25]); }
          else moves.push(["r", x, y, nd + 0.25]);
        }
        dd = nd;
      }
    } else moves.push(["f", x, y, Zb]);
    if (g === 820 || g === 890) moves.push(["d", cy.p || 0]);
    if (g === 850 || g === 890) moves.push(["f", x, y, R]);
    moves.push(["r", x, y, top]);
    var exp = CANNED[g] && o.grblLike;
    if (exp) {
      var fx = this.can("canned"), Lines = [], first = true, wroteF = false, me = this;
      var pre = function () { var p = first && !me.abs ? "G90 " : ""; first = false; return p; };
      moves.forEach(function (m) {
        if (m[0] === "d") { if (m[1] > 0) Lines.push("G4 P" + num(m[1] > 100 ? m[1] / 1000 : m[1], 3)); return; }
        var words = [];
        if (m[1] != null && m[2] != null && (differ(me._ex, m[1]) || differ(me._ey, m[2]))) words.push("X" + me.fxy(0, m[1]), "Y" + me.fxy(1, m[2]));
        words.push("Z" + me.fz(m[3]));
        me._ex = m[1]; me._ey = m[2];
        if (m[0] === "f" && !wroteF) { words.push("F" + me.ff(f || me.rec().plunge)); wroteF = true; }
        Lines.push(pre() + (m[0] === "r" ? "G0 " : "G1 ") + words.join(" "));
      });
      this._ex = undefined;
      var keep = rebuild(this.raw(i), { del: ["G73", "G81", "G82", "G83", "G85", "G89", "G98", "G99", "X", "Y", "Z", "R", "Q", "P", "L", "F", "G90", "G91"] });
      if (keep && /[A-Z]\d/.test(splitComments(keep)[0])) Lines.unshift(keep);
      var ok = fx && this.replace(i, Lines);
      this.issue("canned", i, ok);
    } else if (CANNED_OTHER[g] && o.grblLike) this.issue("unsupported", i, false, gword(g));
    var me2 = this;
    moves.forEach(function (m) {
      if (m[0] === "d") { me2.time += m[1]; return; }
      if (m[0] === "r") me2.rapid(i, m[1], m[2], m[3], true); else me2.feed(i, m[1], m[2], m[3], f, { nofix: true });
    });
  };

  // ---------------------------------------------------------------- comments: tool details
  P.comment = function (i, coms) {
    var c = coms.join(" "), m, n = null;
    if ((m = /\bT\s*(\d+)\b/i.exec(c))) n = m[1];
    var tc = /\b(tool|change|bit|cutter|swap|load)\b/i.test(c);
    if (tc) { this.lastTc = i; this.lastTcT = n; }
    if (this.tcMode === "comment" && tc && n != null && !/\bD\s*=/i.test(c) && this.firstMotion >= 0) this.switchTool(n);
    if (n == null && i - this.lastTcLine <= 3) n = this.tool;
    if (n == null) return;
    var info = this.tinfo[n] || (this.tinfo[n] = {}), d = null, du = "mm";
    if ((m = /\bD\s*=\s*([\d.]+)/i.exec(c))) { d = +m[1]; du = "file"; }
    else if ((m = /(?:Ø|⌀|\bDIA(?:METER)?\b[:=\s]*)\s*([\d.]+)\s*(mm|in\b|")?/i.exec(c))) { d = +m[1]; du = m[2] && m[2] !== "mm" ? "in" : m[2] ? "mm" : "file"; }
    else if ((m = /(\d+)\s*\/\s*(\d+)\s*(?:"|in\b|inch)/i.exec(c))) { d = m[1] / m[2]; du = "in"; }
    else if ((m = /([\d.]+)\s*mm\b/i.exec(c))) { d = +m[1]; du = "mm"; }
    else if ((m = /\bD([\d.]+)\b/.exec(c))) { d = +m[1]; du = "file"; }
    else if ((m = /\b([\d.]+)\s*(?:"|in\b|inch)/i.exec(c))) { d = +m[1]; du = "in"; }
    if (d > 0 && info.d == null) { info.d = du === "in" ? d * 25.4 : d; info.dUnit = du === "file" ? "file" : "mm"; }
    var type = /ball/i.test(c) ? "ball" : /v[- ]?bit|vbit|chamfer|engrav|v[- ]?groove|\bV\d{2,3}\b|countersink/i.test(c) ? "vbit" : /drill/i.test(c) ? "drill"
      : /flat|end ?mill|square|up ?cut|down ?cut|compression|spiral|bull/i.test(c) ? "flat" : null;
    if (type && !info.type) info.type = type;
    var ang = null;
    if ((m = /TAPER\s*=\s*([\d.]+)/i.exec(c))) ang = 2 * m[1];
    else if ((m = /(\d+(?:\.\d+)?)\s*(?:deg\b|°|º)/i.exec(c))) ang = +m[1];
    else if ((m = /\bV(\d{2,3})\b/.exec(c))) ang = +m[1];
    if (ang > 0 && ang < 180 && !info.angle) info.angle = ang;
    if ((m = /(\d)\s*-?\s*(?:flutes?|fl\b)/i.exec(c)) && !info.flutes) info.flutes = +m[1];
    if (!info.label) info.label = c.replace(/^[(;\s]+|[)\s]+$/g, "").slice(0, 80);
  };

  // ---------------------------------------------------------------- one line
  P.line = function (i) {
    var o = this.o, s = this.src[i];
    this.lMot[i] = this.mot; this.lF[i] = this.fRaw; this.lAbs[i] = this.abs;
    if (s.length && !/^[\x00-\x7f]*$/.test(s)) {
      var hits = o.grblLike ? realtimeHits(s) : [];
      var fx = this.can("nonascii");
      if (fx) this.rawFix.set(i, toAscii(s));
      this.issue("nonascii", i, fx, hits.length ? "here they would act as: " + hits.join(", ") : null);
      if (!o.grblLike && this.found.nonascii.n === 1) this.found.nonascii.sev = "info";
    }
    var sp = splitComments(s), code = sp[0];
    if (sp[1]) this.comment(i, sp[1]);
    if (sp[2]) {
      var cf = this.can("comment");
      if (cf) this.rawFix.set(i, repairComments(this.raw(i)));
      this.issue("comment", i, cf);
    }
    var up = code.toUpperCase().replace(/\s+/g, "");
    if (!up || up === "%") return;
    if (up[0] === "/") up = up.slice(1);
    if (this.firstCode < 0) this.firstCode = i;
    if (/[#\[\]=<>]/.test(up)) { this.issue("syntax", i, false, o.grblLike ? "expressions or parameters (#, [ ])" : null); if (!o.grblLike && this.found.syntax.n === 1) this.found.syntax.sev = "info"; return; }
    if (!LINE_OK.test(up)) { this.issue("syntax", i, false, "can't read: " + up.slice(0, 40)); return; }
    var toks = up.match(TOK) || [], gs = [], ms = [], w = {}, bad = null, dropL = [];
    for (var k = 0; k < toks.length; k++) {
      var L = toks[k][0], v = parseFloat(toks[k].slice(1));
      if (L === "G") gs.push(Math.round(v * 10));
      else if (L === "M") ms.push(Math.round(v));
      else if (L === "N") continue;
      else { if (w[L] !== undefined) bad = L + " twice"; w[L] = v; }
    }
    var nm = gs.filter(function (g) { return MOTION[g]; });
    if (nm.length > 1) bad = "two motion commands (" + nm.map(gword).join(" ") + ")";
    if (bad) { this.issue("syntax", i, false, bad); return; }
    var fl = 0;
    if (o.grblLike) {   // letters and codes the controller doesn't know
      var hasG43 = gs.indexOf(430) >= 0, hasComp = gs.indexOf(410) >= 0 || gs.indexOf(420) >= 0;
      for (var L2 in w) {
        if ("XYZIJKRFSTPLN".indexOf(L2) >= 0) continue;
        if (L2 === "Q" && (nm.length ? CANNED[nm[0]] || CANNED_OTHER[nm[0]] : CANNED[this.mot] || CANNED_OTHER[this.mot])) continue;
        if (L2 === "A" || L2 === "B" || L2 === "C") { this.issue("rotary", i); continue; }
        if (L2 === "D" && hasComp) continue;
        if (L2 === "H" && hasG43) continue;
        dropL.push(L2);
      }
      if (dropL.length) { var wf = this.can("words"); if (wf) this.edit(i, { del: dropL }); this.issue("words", i, wf, dropL.join(" ")); }
      var badG = [], remG = [], badM = [], remM = [], mset = o.post === "grbl" ? GRBL_M : FLUID_M;
      gs.forEach(function (g) {
        if (GRBL_G[g] || CANNED[g] || CANNED_OTHER[g]) return;
        if (g === 410 || g === 420) return;
        (REMOVABLE_G[g] ? remG : badG).push(g);
      });
      ms.forEach(function (m) { if (!mset[m] && m !== 6) (REMOVABLE_M[m] ? remM : badM).push(m); });
      if (hasComp) this.issue("comp", i);
      if (badG.length || remG.length || badM.length || remM.length) {
        var all = badG.concat(remG).map(gword).concat(badM.concat(remM).map(function (m) { return "M" + m; }));
        var uf = !badG.length && !badM.length && this.can("unsupported");
        if (uf) this.edit(i, { del: remG.map(gword).concat(remM.map(function (m) { return "M" + m; }), hasG43 ? ["H"] : []) });
        this.issue("unsupported", i, uf, all.join(" "));
      }
    }
    // ---- modal state, in the order a controller applies it
    if (gs.indexOf(930) >= 0) this.inverse = true;
    if (gs.indexOf(940) >= 0) this.inverse = false;
    for (var gi = 0; gi < gs.length; gi++) {
      var g = gs[gi];
      if (g === 200 || g === 210) { this.inch = g === 200; this.unit = this.inch ? 25.4 : 1; this.unitsSet = true; }
    }
    if (w.F !== undefined) { this.fRaw = w.F; fl |= F_EXPF; this.noFeedFlag = false; }
    if (w.S !== undefined) {
      this.rpm = w.S;
      if (w.S > 0 && (w.S < o.rpm_min * 0.98 || w.S > o.rpm_max * 1.02)) {
        var rf = this.can("rpm_range");
        if (rf) this.edit(i, { set: { S: String(Math.round(Math.min(Math.max(w.S, o.rpm_min), o.rpm_max))) } });
        this.issue("rpm_range", i, rf, "S" + w.S);
      }
      if (this.fixing) this.sLines.push([i, this.tool]);
    }
    if (w.T !== undefined) { this.tSel = String(Math.round(w.T)); if (this.tcMode === "t") this.switchTool(this.tSel); }
    if (ms.indexOf(6) >= 0) this.toolChange(i, ms, w);
    if (ms.indexOf(3) >= 0 || ms.indexOf(4) >= 0) {
      if (ms.indexOf(4) >= 0) { var m4 = this.can("m4"); if (m4) this.edit(i, { swap: { M4: "M3" } }); this.issue("m4", i, m4); }
      this.spin = 1; this.spinFlagged = false; this.spunUp = false; this.m3Line = i; this.sinceM3 = 0;
      if (this.fixing) this.sLines.push([i, this.tool, "m3"]);
    }
    if (ms.indexOf(5) >= 0) { this.spin = 0; this.spinFlagged = false; this.spunUp = true; }
    if (gs.indexOf(40) >= 0) {   // dwell
      var p = w.P || 0;
      if (p > 60) {
        var df = this.can("dwell_long");
        if (df) this.edit(i, { set: { P: num(p / 1000, 3) } });
        this.issue("dwell_long", i, df, "P" + p);
        if (df) p = p / 1000;
      }
      this.time += p; this.sinceM3 += p;
    }
    for (gi = 0; gi < gs.length; gi++) {
      g = gs[gi];
      if (g === 170 || g === 180 || g === 190) this.plane = g;
      else if (g >= 540 && g <= 590 && g % 10 === 0) { this.wcsUsed[g] = 1; if (Object.keys(this.wcsUsed).length === 2) this.issue("wcs", i, false, "more than one of G54-G59"); }
      else if (g === 900 || g === 910) { this.abs = g === 900 ? 1 : 0; this.distSet = true; fl |= F_EXPDIST; }
      else if (g === 901) this.arcAbs = true;
      else if (g === 911) this.arcAbs = false;
      else if (g === 980 || g === 990) this.retract = g;
    }
    if (nm.length) { this.mot = nm[0]; fl |= F_EXPMOT; if (nm[0] === 800) this.cyc = null; }
    var hasAx = w.X !== undefined || w.Y !== undefined || w.Z !== undefined;
    if (hasAx) fl |= F_AXES;
    var nonmodal = gs.indexOf(920) >= 0 ? 920 : gs.indexOf(921) >= 0 ? 921 : gs.indexOf(100) >= 0 ? 100 : gs.indexOf(280) >= 0 ? 280 : gs.indexOf(300) >= 0 ? 300
      : gs.indexOf(281) >= 0 || gs.indexOf(301) >= 0 ? 281 : 0;
    var u = this.unit, cur = [this.x, this.y, this.z], AX = ["X", "Y", "Z"], me = this;
    if (nonmodal === 920 || (nonmodal === 100 && w.L === 20)) {   // G92 / G10 L20: the current point gets these coordinates
      AX.forEach(function (A, a) {
        if (w[A] === undefined) return;
        if (cur[a] != null) me.off[a] = cur[a] - w[A] * u;
        else { if (a === 2) me.z = w[A] * u + me.off[2]; else if (a === 0) me.x = w[A] * u + me.off[0]; else me.y = w[A] * u + me.off[1]; }
      });
      if (nonmodal === 920) {
        this.issue("g92", i);
        if (!this.g92Fixed && this.can("g92")) { this.g92Fixed = true; this.found.g92.fixed++; this.g92Tail = true; }
      } else this.issue("wcs", i, false, "G10 L20 sets a work offset");
    } else if (nonmodal === 921) this.off = [0, 0, -this.zshift];
    else if (nonmodal === 100) this.issue("wcs", i, false, "G10 sets a work offset");
    else if (nonmodal === 280 || nonmodal === 300) {
      if (hasAx && this.abs) this.issue("g28", i);
      if (hasAx) {   // the intermediate point first
        var tg = this.target(w);
        this.rapid(i, tg[0], tg[1], tg[2], true);
      }
      var zh = this.zmax;
      if (!hasAx || w.Z !== undefined) this.rapid(i, this.x, this.y, zh, true);
      if (!hasAx || w.X !== undefined || w.Y !== undefined) { this.x = null; this.y = null; this.seg = null; }
    } else if (hasAx && gs.indexOf(530) >= 0) {   // G53: machine coordinates, assumed to be up and away
      this.issue("g53", i);
      if (w.Z !== undefined) this.rapid(i, this.x, this.y, this.zmax, true);
      if (w.X !== undefined || w.Y !== undefined) { this.x = null; this.y = null; this.seg = null; }
    } else if (hasAx || (nm.length && (CANNED[this.mot] || CANNED_OTHER[this.mot]))) {
      if (!nm.length) fl |= F_NEEDMOT;
      var mt = this.mot;
      if (this.firstMotion < 0) this.firstMotion = i, this.unitsAtMotion = this.inch ? "in" : "mm", this.firstMotionChecks(i);
      if (mt === 0 || mt === 10) {
        var t = this.target(w);
        if (mt === 0) this.rapid(i, t[0], t[1], t[2], false);
        else { fl |= F_FEED; var dd = this.x != null && t[0] != null ? Math.hypot(t[0] - this.x, t[1] - this.y, t[2] - this.z) : 0; this.feed(i, t[0], t[1], t[2], this.feedMM(dd), {}); }
      } else if (mt === 20 || mt === 30) { fl |= F_FEED; this.arcMove(i, mt === 20, w, this.target(w), fl); }
      else if (CANNED[mt] || CANNED_OTHER[mt]) { fl |= F_FEED; this.canned(i, mt, w, nm.length > 0); }
      else if (mt >= 382 && mt <= 385) { var tp = this.target(w); this.feed(i, tp[0], tp[1], tp[2], this.feedMM(0), { nofix: true }); if (w.Z !== undefined) this.z = null; if (w.X !== undefined) this.x = null; if (w.Y !== undefined) this.y = null; }
      else this.issue("syntax", i, false, "axis words with no motion mode (after G80)");
    }
    if (ms.indexOf(0) >= 0 || ms.indexOf(1) >= 0) this.pause(i);
    if (ms.indexOf(2) >= 0 || ms.indexOf(30) >= 0) {
      if (this.z != null && this.z < o.safe_z - 1e-6) {
        var ef = this.can("end_low");
        if (ef) this.ins(this.before, i, [(this.abs ? "" : "G90 ") + "G0 Z" + this.fz(o.safe_z)]);
        this.issue("end_low", i, ef);
        if (ef) this.z = o.safe_z;
      }
      this.ended = true; this.endLine = i;
    }
    this.lMot[i] = this.mot; this.lF[i] = this.fRaw; this.lAbs[i] = this.abs; this.lFl[i] = fl;
  };

  P.target = function (w) {
    var u = this.unit, t = [this.x, this.y, this.z], AX = ["X", "Y", "Z"];
    for (var a = 0; a < 3; a++) {
      var v = w[AX[a]];
      if (v === undefined) continue;
      t[a] = this.abs ? v * u + this.off[a] : t[a] == null ? null : t[a] + v * u;
    }
    return t;
  };

  P.firstMotionChecks = function (i) {
    if (!this.unitsSet) this.issue("units_missing", i, this.can("units_missing"));
    if (!this.distSet) {
      var df = this.can("dist_missing");
      if (df) this.ins(this.before, this.firstCode, ["G90"]);
      this.issue("dist_missing", i, df);
    }
  };

  P.toolChange = function (i, ms, w) {
    var o = this.o, n = this.tSel != null ? this.tSel : w.T !== undefined ? String(w.T) : this.tool;
    if (o.manualTc) {
      var fx = this.can("m6");
      if (fx) {
        var t = this.toolOf(n), L = [], rest = rebuild(this.raw(i), { del: ["M6"] });
        if (rest && /[A-Z]\d/.test(splitComments(rest)[0])) L.push(rest);
        if (o.spindle === "gcode") L.push("M5");
        L.push((this.abs ? "" : "G90 ") + "G0 Z" + this.fz(o.safe_z));
        L.push("(Change to T" + n + " D" + num(t.d, 3) + " " + t.type + "; zero Z, then resume)");
        L.push("M0");
        fx = this.replace(i, L);
      }
      this.issue("m6", i, fx);
      if (o.post === "fluidnc" && this.found.m6.n === 1) this.found.m6.sev = "warn";
      if (!fx && this.z != null && this.z < o.safe_z - 1e-6) this.tcLow(i);
      if (fx) this.spin = 0;
    } else if (this.z != null && this.z < o.safe_z - 1e-6) this.tcLow(i);
    this.switchTool(n);
    this.z = null; this.afterTc = true; this.lastTcLine = i;
  };
  P.tcLow = function (i) {
    var f = this.can("tc_low");
    if (f) this.ins(this.before, i, [(this.abs ? "" : "G90 ") + "G0 Z" + this.fz(this.o.safe_z)]);
    this.issue("tc_low", i, f);
  };
  P.pause = function (i) {
    var o = this.o, tc = i - this.lastTc <= 4;
    if (this.z != null && this.z < -1e-6) {
      var f = this.can("pause_low");
      if (f) {
        var pf = this.abs ? "" : "G90 ";
        this.ins(this.before, i, [pf + "G0 Z" + this.fz(o.safe_z)]);
        this.ins(this.after, i, [pf + "G0 Z" + this.fz(o.clear), "G1 Z" + this.fz(this.z) + " F" + this.ff(this.plungeFeed())]);
      }
      this.issue("pause_low", i, f);
    }
    if (tc) {   // a pause for a tool change: the bit (and Z zero) can change
      if (this.tcMode !== "m6" && this.lastTcT != null) this.switchTool(this.lastTcT);
      this.z = null; this.afterTc = true; this.lastTcLine = i;
    }
  };

  P.finish = function () {
    var o = this.o, n = this.src.length;
    if (!this.ended && this.firstMotion >= 0) {
      var f = this.can("no_end");
      if (f) {
        var L = [];
        if (this.spin && o.spindle === "gcode") L.push("M5");
        if (this.z == null || this.z < o.safe_z - 1e-6) L.push((this.abs ? "" : "G90 ") + "G0 Z" + this.fz(o.safe_z));
        L.push("M30");
        var last = n - 1;
        while (last >= 0 && !this.src[last].trim()) last--;
        if (last >= 0 && this.src[last].trim() === "%") this.ins(this.before, last, L); else this.tail = this.tail.concat(L);
      }
      this.issue("no_end", n - 1, f);
    }
    if (this.g92Tail) { if (this.ended) this.ins(this.before, this.endLine, ["G92.1"]); else this.tail.push("G92.1"); }
    // units: G21 only when the sizes don't look like inches
    var bx = this.cmax[0] - this.cmin[0], by = this.cmax[1] - this.cmin[1], ext = Math.max(bx, by), fmax = 0;
    for (var k in this.tools) fmax = Math.max(fmax, this.tools[k].fmax);
    var looksInch = isFinite(ext) && ext > 0 && ext < 30 && fmax > 0 && fmax < 150;
    var looksMM = this.inch && isFinite(ext) && ext > 100 * 25.4;
    var um = this.found.units_missing;
    if (um) {
      if (um.fixed && !looksInch) this.ins(this.before, this.firstCode, ["G21"]);
      else um.fixed = 0;
    }
    if ((looksInch && !this.inch) || looksMM) this.issue("units_guess", this.firstMotion, false, looksMM ? "the file says inches; the moves span " + num(ext / 25.4, 0) + " inches" : "the moves span only " + num(ext, 1) + " mm with feeds up to " + num(fmax, 0) + " mm/min");
    if (this.feedAny && !this.cutAny) this.issue("nocut", this.firstMotion >= 0 ? this.firstMotion : 0);
  };

  P.read = function () {
    for (var i = 0; i < this.src.length; i++) this.line(i);
    this.finish();
    return this;
  };

  // ---------------------------------------------------------------- feeds-and-speeds report
  function weightedMedian(h) {
    var a = [], tot = 0;
    h.forEach(function (t, f) { a.push([f, t]); tot += t; });
    if (!tot) return 0;
    a.sort(function (p, q) { return p[0] - q[0]; });
    var acc = 0;
    for (var k = 0; k < a.length; k++) { acc += a[k][1]; if (acc >= tot / 2) return a[k][0]; }
    return a[a.length - 1][0];
  }
  function topKey(h) { var best = null, bt = -1; h.forEach(function (t, k) { if (t > bt) { bt = t; best = k; } }); return best; }

  P.toolReport = function () {
    var o = this.o, me = this, out = [];
    Object.keys(this.tools).sort(function (a, b) { return a - b; }).forEach(function (k) {
      var st = me.tools[k], t = me.toolOf(k);
      var fileRpm = topKey(st.rh) || st.lastRpm, rpm = fileRpm > 0 ? fileRpm : t.rpm || 18000;
      var rpmSrc = fileRpm > 0 ? "file" : o.spindle === "manual" ? "dial" : t.rpm ? "tool" : "assumed";
      var depth = -st.zmin, rec = recommend(t, rpm, o, t.type === "vbit" || t.type === "ball" ? depth : null);
      var cut = weightedMedian(st.fh), plunge = weightedMedian(st.ph);
      var drills = !(cut > 0) && plunge > 0;   // a drill (or a bit that only plunges): its chip comes from the plunge feed
      if (drills) {   // drilling takes about half the side-cutting chip
        rec.chip = [rec.chip[0] / 2, rec.chip[1] / 2];
        rec.plunge = rec.feed = Math.round(Math.min(rpm * rec.flutes * rec.chip[0], o.max_feed / 3));
      }
      var chip = (drills ? plunge : cut) / (rpm * rec.flutes) || 0, v = verdict(chip, rec.chip);
      var docs = [], cnt = 0, docMax = 0;
      st.doc.forEach(function (c, d) { docs.push([d, c]); });
      docs.sort(function (a, b) { return b[0] - a[0]; });
      for (var j = 0; j < docs.length; j++) { cnt += docs[j][1]; if (cnt >= 6) { docMax = docs[j][0]; break; } }
      var notes = [];
      if (rec.capped) notes.push("Your top feed (" + o.max_feed + " mm/min) is the limit for this bit: run the spindle at about " + rec.rpm + " rpm to keep a proper chip.");
      if (rec.doc && docMax > rec.doc * 1.3) notes.push("Passes up to " + num(docMax, 1) + " mm deep. For this bit in " + MATERIALS[o.material][0].toLowerCase() + " keep a full-width pass to about " + num(rec.doc, 1) + " mm.");
      if (drills) notes.push("This bit only plunges: its chip load is worked out from the plunge feed (half the side-cutting chip suits drilling).");
      else if (plunge > rec.plunge * 1.25) notes.push("Plunges at " + num(plunge, 0) + " mm/min; about " + rec.plunge + " suits this bit.");
      if (t.type === "vbit" || t.type === "ball") notes.push("Chip load worked out for the " + num(rec.deff, 2) + " mm this bit cuts with at " + num(depth, 2) + " mm deep.");
      if (rpm < o.rpm_min || rpm > o.rpm_max) notes.push("The file runs the spindle at " + rpm + " rpm, outside its " + o.rpm_min + "-" + o.rpm_max + " range.");
      out.push({ key: k, d: t.d, flutes: rec.flutes, type: t.type, angle: t.angle, src: t.src, label: (me.tinfo[k] || {}).label || "",
                 rpm: rpm, rpmSrc: rpmSrc, cut: cut, cutMax: st.fmax, plunge: plunge, cutTime: st.cutT, chip: chip,
                 verdict: v, rec: rec, docMax: docMax, zmin: st.zmin, notes: notes, apply: !!o.fs[k] });
    });
    return out;
  };

  // changes asked for in the feeds-and-speeds cards: new rpm, feeds scaled to the advice
  P.applyFeeds = function (rep) {
    var me = this, o = this.o, byKey = {};
    rep.forEach(function (r) { if (r.apply && r.cut > 0) byKey[r.key] = r; });
    if (!Object.keys(byKey).length) return;
    this.fsLines.forEach(function (e) {
      var r = byKey[e[1]];
      if (!r) return;
      var k = Math.min(r.rec.feed / r.cut, o.max_feed / Math.max(r.cut, r.cutMax)), fmm = e[3] * e[4] * k;
      if (e[2] === "p") fmm = Math.min(fmm, r.rec.plunge);
      fmm = Math.max(1, Math.min(o.max_feed, fmm));
      var cur = me.fover.get(e[0]), v = fmm / e[4];
      if (cur != null) v = Math.min(v, +cur);
      me.fover.set(e[0], num(v, e[4] > 1 ? 2 : 0));
    });
    if (o.spindle === "gcode") this.sLines.forEach(function (e) {
      var r = byKey[e[1]];
      if (r) me.edit(e[0], { set: { S: String(r.rec.rpm) } });
    });
    rep.forEach(function (r) { if (byKey[r.key]) r.applied = true; });
  };

  // ---------------------------------------------------------------- the corrected copy
  P.write = function () {
    var n = this.src.length, out = [], changed = [], omap = new Int32Array(n), st = { mot: 0, f: 0, abs: 1 };
    var lMot = this.lMot, lF = this.lF, lAbs = this.lAbs, lFl = this.lFl;
    var put = function (t) { changed.push(out.length); out.push(t); light(st, t); };
    for (var i = 0; i < n; i++) {
      var b = this.before.get(i);
      if (b) b.forEach(put);
      omap[i] = out.length;
      var r = this.repl.get(i);
      if (r) r.forEach(put);
      else {
        var fl = lFl[i], e = this.wed.get(i), fo = this.fover.get(i), raw = this.raw(i), mod = this.rawFix.has(i) || !!e;
        var pre = [], post = [], setF = null;
        if (fl & F_NEEDMOT && st.mot !== lMot[i]) pre.push(gword(lMot[i]));
        if (fl & F_AXES && !(fl & F_EXPDIST) && st.abs !== lAbs[i]) pre.push(lAbs[i] ? "G90" : "G91");
        if (fl & F_FEED) {
          var want = fo != null ? +fo : lF[i];
          if (fl & F_EXPF) { if (fo != null && Math.abs(want - lF[i]) > 1e-9) setF = fo; }
          else if (Math.abs(st.f - want) > 1e-9) post.push("F" + (fo != null ? fo : num(want, 4)));
        }
        if (pre.length || post.length || setF != null) {
          e = Object.assign({}, e || {});
          e.pre = pre.concat(e.pre || []); e.post = (e.post || []).concat(post);
          if (setF != null) e.set = Object.assign({}, e.set || {}, { F: setF });
          mod = true;
        }
        var text = e ? rebuild(raw, e) : raw;
        if (mod) { if (text.trim()) { changed.push(out.length); out.push(text); } }
        else out.push(text);
        if (fl & F_EXPMOT || pre.length && pre[0][0] === "G" && MOTION[Math.round(parseFloat(pre[0].slice(1)) * 10)]) st.mot = lMot[i];
        if (fl & F_EXPDIST || pre.indexOf("G90") >= 0 || pre.indexOf("G91") >= 0) st.abs = lAbs[i];
        if (fl & F_EXPF) st.f = setF != null ? +setF : lF[i];
        else if (post.length) st.f = +post[0].slice(1);
        if (e && e.set && e.set.F && !(fl & F_EXPF)) st.f = +e.set.F;
      }
      var a = this.after.get(i);
      if (a) a.forEach(put);
    }
    this.tail.forEach(put);
    return { text: out.join("\n") + "\n", lines: out.length, changed: changed, omap: omap };
  };

  // ---------------------------------------------------------------- the whole scan
  function issueList(pass, after, omap, o) {
    var list = [];
    Object.keys(pass.found).forEach(function (id) {
      var f = pass.found[id], c = CHECKS[id], left = after ? (after.found[id] ? after.found[id].n : 0) : f.n - f.fixed;
      list.push({ id: id, sev: f.sev || c[0], title: c[1], why: c[2], fix: c[3], on: fixOn(o, id), n: f.n, fixed: f.fixed,
                  left: left, extra: f.extra, lines: f.lines.map(function (l) { return [l + 1, omap ? omap[l] + 1 : l + 1]; }) });
    });
    if (after) Object.keys(after.found).forEach(function (id) {   // problems the fixes themselves left (should be none)
      if (pass.found[id]) return;
      var f = after.found[id], c = CHECKS[id];
      if ((f.sev || c[0]) === "info") return;
      list.push({ id: id, sev: f.sev || c[0], title: c[1], why: c[2], fix: null, on: false, n: 0, fixed: 0, left: f.n, extra: "after the fixes",
                  lines: f.lines.map(function (l) { return [null, l + 1]; }) });
    });
    list.sort(function (a, b) { return SEVRANK[a.sev] - SEVRANK[b.sev] || (a.lines[0] ? a.lines[0][1] : 0) - (b.lines[0] ? b.lines[0][1] : 0); });
    return list;
  }
  function bounds(mn, mx) {
    if (!isFinite(mn[0])) return null;
    var r = function (v) { return Math.round(v * 1e4) / 1e4; };
    return { min: mn.map(r), max: mx.map(r) };
  }

  function scan(text, opts) {
    var o = options(opts || {});
    if (!text || !text.trim()) return { ok: false, error: "The file is empty." };
    var p1 = new Pass(text, o, true, null, false).read();
    var rep = p1.toolReport();
    p1.applyFeeds(rep);
    var edits = p1.before.size + p1.after.size + p1.repl.size + p1.wed.size + p1.fover.size + p1.rawFix.size + p1.tail.length;
    var w = edits ? p1.write() : { text: text.replace(/\r\n?/g, "\n").replace(/\n?$/, "\n"), lines: p1.src.length, changed: [], omap: null };
    var p2 = new Pass(w.text, o, false, p1.tinfo, true).read();   // the corrected copy, read again: what's left, and the preview
    if (!edits) p2.found = p1.found;
    var issues = issueList(p1, edits ? p2 : null, w.omap, o);
    var count = function (sev, key) { return issues.filter(function (x) { return x.sev === sev; }).reduce(function (s, x) { return s + (key === "left" ? (x.left > 0 ? 1 : 0) : 1); }, 0); };
    var segs = p2.segs.map(function (sg) { return { k: sg.k, t: sg.t, p: sg.p }; });
    var notes = [];
    var e0 = count("error"), w0 = count("warn"), e1 = count("error", "left"), w1 = count("warn", "left");
    notes.push(e0 + w0 ? `${e0} error${e0 === 1 ? "" : "s"} and ${w0} warning${w0 === 1 ? "" : "s"} found; after the fixes ${e1} error${e1 === 1 ? "" : "s"} and ${w1} warning${w1 === 1 ? "" : "s"} are left.` : "No errors or warnings found.");
    if (w.changed.length) notes.push(`${w.changed.length} line${w.changed.length === 1 ? "" : "s"} added or changed (highlighted in the G-code).`);
    if (o.z0 === "bottom" && p1.zshift) notes.push(`Z0 is on the spoilboard: the preview measures Z from the stock top (${o.stock_t} mm up).`);
    return {
      ok: true, gcode: w.text, lines: w.lines, warnings: [], notes: notes,
      segments: segs, bounds: bounds(p2.bmin, p2.bmax), cut_bounds: bounds(p2.cmin, p2.cmax),
      time_s: Math.round(p2.time * 10) / 10, feed_distance: Math.round(p2.dist * 100) / 100,
      scan: { linesIn: p1.src.length, units: p1.unitsAtMotion || (p1.inch ? "in" : "mm"), issues: issues, tools: rep,
              changed: w.changed.slice(0, 50000), timeBefore: Math.round(p1.time), timeAfter: Math.round(p2.time),
              errors: e0, warnings: w0, errorsLeft: e1, warningsLeft: w1, material: o.material },
    };
  }

  return { scan: scan, CHECKS: CHECKS, MATERIALS: MATERIALS, DEFAULTS: DEFAULTS, recommend: recommend, chipRange: chipRange };
})();
if (typeof module !== "undefined" && module.exports) module.exports = GScan;
