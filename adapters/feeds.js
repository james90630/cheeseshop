// ---- Cheese Shop feeds: materials, bits, and the rules that turn them into cut settings ----
// One table for the page (Auto feeds) and the G-code scanner, so the two always agree.
//
// Chip loads are the bit makers' published figures (inch per tooth at 1/8, 1/4, 3/8 and 1/2 inch
// cutting width): Onsrud and the usual router charts for wood, sheet goods and two-flute plastic
// cutting; Amana's single O-flute charts for plastic and aluminium; Amana's V-groove chart for
// V-bits. Those charts assume industrial routers, so a machine class scales them: "hobby" is set so
// 1/4 in figures land on Sienci's tested LongMill numbers. Depth per pass for a full-width slot
// follows Sienci's table (pockets take 2.2 times that). Brass follows Woodsmith's figures for 360
// brass. Rows marked "starting point" are inferred, not straight from a chart.
// Everything here is in millimetres and mm/min; the page converts for inch jobs.
var CSFeeds = (function () {
  "use strict";
  var IN = 25.4, ANCH = [3.175, 6.35, 9.525, 12.7];
  var ROW = {
    soft: [[.003, .005], [.009, .011], [.015, .018], [.019, .021]],
    hard: [[.002, .004], [.008, .010], [.013, .015], [.016, .018]],
    ply: [[.003, .006], [.010, .012], [.015, .017], [.019, .021]],
    mdf: [[.004, .007], [.013, .016], [.020, .023], [.024, .027]],
    acr: [[.002, .004], [.006, .008], [.008, .010], [.010, .012]],
    hdpe: [[.003, .006], [.007, .010], [.010, .012], [.012, .016]],
    plastO: [[.004, .006], [.008, .012], [.011, .016], [.015, .020]],   // Amana plastic O-flute
    aluO: [[.002, .004], [.003, .006], [.004, .008], [.008, .012]]      // Amana aluminium O-flute
  };
  function mix(a, b, k) { return a.map(function (r, i) { return r.map(function (v, j) { return v * (1 - k) + b[i][j] * k; }); }); }
  function scale(a, k) { return a.map(function (r) { return r.map(function (v) { return v * k; }); }); }

  // families: chip row (two flutes or more), single-flute row, full-width slot depth x diameter,
  // plunge share of the feed, ramp angle, pocket stepover, adaptive stepover, finish scallop (mm),
  // spindle speed wanted, group, V-bit factor, inferred
  function F(row, o, doc, sh, ramp, so, ad, h, rpm, g, vc, inf) {
    return { row: row, o: o, doc: doc, sh: sh, ramp: ramp, so: so, ad: ad, h: h, rpm: rpm, g: g, vc: vc, inferred: !!inf };
  }
  var FAM = {
    soft: F(ROW.soft, null, .65, .33, 4, .45, .15, .05, 18000, "wood", 1),
    mid: F(mix(ROW.soft, ROW.hard, .5), null, .45, .3, 3, .42, .13, .05, 18000, "wood", .9, true),
    hard: F(ROW.hard, null, .3, .25, 3, .40, .12, .04, 18000, "wood", .85),
    xhard: F(scale(ROW.hard, .85), null, .22, .25, 2, .35, .10, .04, 18000, "wood", .75, true),
    ply: F(ROW.ply, null, .5, .33, 4, .45, .15, .05, 18000, "sheet", 1),
    bb: F(ROW.ply, null, .4, .3, 4, .42, .13, .05, 18000, "sheet", .9, true),
    mdf: F(ROW.mdf, null, .65, .33, 5, .45, .15, .05, 18000, "sheet", 1),
    mel: F(ROW.mdf, null, .5, .33, 5, .45, .15, .05, 18000, "sheet", .9),
    acr: F(ROW.acr, ROW.plastO, .15, .25, 2, .35, .10, .02, 16000, "plastic", .9),
    acrx: F(scale(ROW.acr, 1.1), scale(ROW.plastO, 1.1), .15, .25, 2, .35, .10, .02, 14000, "plastic", .9, true),
    pc: F(ROW.acr, ROW.plastO, .15, .25, 2, .35, .10, .02, 16000, "plastic", .9),
    hdpe: F(ROW.hdpe, ROW.plastO, .2, .33, 3, .40, .12, .03, 16000, "plastic", 1),
    pom: F(scale(ROW.hdpe, .9), ROW.plastO, .15, .3, 2, .38, .10, .02, 16000, "plastic", .9, true),
    pvc: F(ROW.hdpe, ROW.plastO, .15, .3, 2, .38, .10, .03, 14000, "plastic", .9, true),
    alu: F(ROW.aluO, ROW.aluO, .05, .2, 1.5, .25, .08, .01, 18000, "metal", .5),
    brass: F(scale(ROW.aluO, .8), scale(ROW.aluO, .8), .1, .2, 1.5, .20, .06, .01, 19000, "metal", .5, true)
  };
  // what you pick: group, then name; the small number is Janka hardness (lbf), which set the band
  var MATERIALS = [
    ["Softwood", [["Pine", "soft", 380], ["Cedar", "soft", 350], ["Basswood", "soft", 410], ["Poplar", "soft", 540],
                  ["Alder", "soft", 590], ["Yellow pine", "mid", 870]]],
    ["Hardwood", [["Mahogany", "mid", 900], ["Cherry", "mid", 950], ["Walnut", "mid", 1010], ["Teak", "mid", 1070],
                  ["Red oak", "hard", 1220], ["Birch", "hard", 1260], ["Ash", "hard", 1320], ["White oak", "hard", 1350],
                  ["Sapele", "hard", 1360], ["Hard maple", "hard", 1450], ["Hickory", "xhard", 1880], ["Purpleheart", "xhard", 2520],
                  ["Ipe", "xhard", 3490]]],
    ["Sheet", [["Plywood", "ply"], ["Baltic birch", "bb"], ["MDF", "mdf"], ["Melamine", "mel"]]],
    ["Plastic", [["Cast acrylic", "acr"], ["Extruded acrylic", "acrx"], ["Polycarbonate", "pc"], ["HDPE", "hdpe"],
                 ["UHMW", "hdpe"], ["Delrin", "pom"], ["PVC", "pvc"]]],
    ["Metal", [["Aluminium", "alu"], ["Brass", "brass"]]]
  ];
  var BY_NAME = {};
  MATERIALS.forEach(function (g) { g[1].forEach(function (m) { BY_NAME[m[0]] = { name: m[0], fam: m[1], janka: m[2] || 0, group: g[0] }; }); });

  // machine class: share of the makers' low-end chip, V-bit share, depth multiplier
  var CLASSES = {
    light: { label: "Light", c: { wood: .3, sheet: .3, plastic: .6, metal: .5 }, v: .5, d: .6, help: "3018-size, small belt or lead-screw machines" },
    hobby: { label: "Hobby", c: { wood: .45, sheet: .45, plastic: .85, metal: .85 }, v: .75, d: 1, help: "Shapeoko 4, LongMill, most desktop routers" },
    rigid: { label: "Rigid", c: { wood: .75, sheet: .75, plastic: 1, metal: 1 }, v: 1, d: 1.5, help: "ball screws or heavy frames: Shapeoko 5 Pro, AltMill" }
  };
  var LEVELS = {
    gentle: { label: "Gentle", c: .75, d: .6, help: "first cuts, small bits" },
    standard: { label: "Standard", c: 1, d: 1, help: "tested numbers" },
    push: { label: "Push", c: 1.2, d: 1.35, help: "a machine you know" }
  };
  // router speed dials (dial number, rpm): Carbide 3D's chart for its Compact Router, Makita RT0701C's
  var DIALS = {
    carbide: [[1, 10000], [2, 14000], [3, 18000], [4, 23000], [5, 27000], [6, 32000]],
    makita: [[1, 10000], [2, 12000], [3, 17000], [4, 22000], [5, 27000], [6, 30000]]
  };
  // bit cut types (flat and ball bits)
  var CUTS = [["up", "Upcut"], ["down", "Downcut"], ["comp", "Compression"], ["oflute", "O-flute"], ["alu", "Aluminium"], ["straight", "Straight"]];

  // a bit list to pick from: name, type, cut, diameter mm, flutes, V angle
  var BITS = [
    ["Upcut 1/16 in", "flat", "up", 1.5875, 2], ["Upcut 1/8 in", "flat", "up", 3.175, 2], ["Upcut 1/4 in", "flat", "up", 6.35, 2],
    ["Upcut 3 mm", "flat", "up", 3, 2], ["Upcut 6 mm", "flat", "up", 6, 2],
    ["Downcut 1/8 in", "flat", "down", 3.175, 2], ["Downcut 1/4 in", "flat", "down", 6.35, 2],
    ["Compression 1/4 in", "flat", "comp", 6.35, 2],
    ["O-flute 1/8 in (plastic)", "flat", "oflute", 3.175, 1], ["O-flute 1/4 in (plastic)", "flat", "oflute", 6.35, 1],
    ["Single-flute aluminium 1/8 in", "flat", "alu", 3.175, 1], ["Single-flute aluminium 1/4 in", "flat", "alu", 6.35, 1],
    ["Ball nose 1/8 in", "ball", "up", 3.175, 2], ["Ball nose 1/4 in", "ball", "up", 6.35, 2],
    ["30° engraving V-bit", "vbit", "", 3.175, 1, 30], ["60° V-bit 1/2 in", "vbit", "", 12.7, 2, 60],
    ["90° V-bit 1/2 in", "vbit", "", 12.7, 2, 90],
    ["Surfacing bit 1 in", "flat", "up", 25.4, 2], ["Drill 1/8 in", "drill", "", 3.175, 2], ["Drill 1/4 in", "drill", "", 6.35, 2]
  ].map(function (b) { return { name: b[0], type: b[1], cut: b[2], d: b[3], flutes: b[4], angle: b[5] || 0 }; });
  // the bits an operation can ask for (BIT_FOR in core/job.py, and the fixes its errors offer)
  var KEYS = {
    "flat-1/4": "Upcut 1/4 in", "flat-1/8": "Upcut 1/8 in", "ball-1/4": "Ball nose 1/4 in", "ball-1/8": "Ball nose 1/8 in",
    v60: "60° V-bit 1/2 in", v90: "90° V-bit 1/2 in", v30: "30° engraving V-bit", "drill-1/8": "Drill 1/8 in"
  };
  function bitByKey(k) { return BITS.filter(function (b) { return b.name === KEYS[k]; })[0] || null; }

  // what each operation does with a bit
  var KIND = {
    "pocket.rect": "pocket", "pocket.circle": "pocket", "pocket.counterbore": "pocket", "facing.zigzag": "facing",
    "profile.rect": "profile", "profile.shape": "profile", "box.panels": "profile", "box.speaker": "profile",
    "stand.phone": "profile", "stand.landscape": "profile", "guitar.electric": "profile", "marine.rudder_sensor": "profile",
    "marine.dropboards": "profile", "marine.grate": "profile", "marine.ladder": "profile", "test.grid": "profile",
    "slot.line": "slot", "path.arc": "slot",
    "drill.points": "drill", "drill.grid": "drill", "drill.boltcircle": "drill", "drill.grill": "drill",
    "vcarve.design": "vcarve", "vcarve.inlay": "vcarve", "text.lettering": "vcarve", "engrave.bezel": "vcarve",
    "engrave.ruler": "vcarve", "frame.scroll": "vcarve", "box.vmitre": "vcarve",
    "surface.dome": "surface", "relief.image": "surface"
  };
  function kindOf(op, tool) {
    var k = KIND[op] || "profile";
    if (k === "vcarve" && tool.type !== "vbit") k = "slot";
    if (k === "drill" && tool.type !== "drill" && tool.type !== "flat") k = "slot";
    return k;
  }

  function famOf(name) { return (BY_NAME[name] || BY_NAME["Pine"]).fam; }
  function chipAt(row, d) {   // [lo, hi] mm per tooth at a cutting width d mm
    var lo, hi;
    d = Math.max(0.2, d);
    if (d <= ANCH[0]) { lo = row[0][0] * d / ANCH[0]; hi = row[0][1] * d / ANCH[0]; }
    else if (d >= ANCH[3]) { lo = row[3][0]; hi = row[3][1]; }
    else for (var a = 0; a < 3; a++) if (d <= ANCH[a + 1]) {
      var k = (d - ANCH[a]) / (ANCH[a + 1] - ANCH[a]);
      lo = row[a][0] + (row[a + 1][0] - row[a][0]) * k; hi = row[a][1] + (row[a + 1][1] - row[a][1]) * k;
      break;
    }
    return [lo * IN, hi * IN];
  }
  function flutesOf(t) { return Math.max(1, Math.round(+t.flutes || (t.d < 1.6 || (t.type === "vbit" && t.angle && t.angle <= 30) ? 1 : 2))); }
  function cutWidth(t, depth) {   // a V-bit or ball cuts with less than its diameter at a usual depth
    if (t.type === "vbit" && t.angle > 0) return Math.max(0.3, Math.min(t.d, 2 * (depth || 1.5) * Math.tan(t.angle * Math.PI / 360)));
    if (t.type === "ball") return t.d * 0.87;
    return t.d;
  }
  // the makers' chip range for this bit in this material (mm per tooth), before any scaling
  function chipRange(fam, t) {
    var f = FAM[fam] || FAM.soft, z = flutesOf(t);
    return chipAt(z === 1 && f.o ? f.o : f.row, cutWidth(t));
  }
  function ctxOf(c) {
    c = c || {};
    var lo = +c.rpm_min > 0 ? +c.rpm_min : 0, hi = +c.rpm_max > 0 ? +c.rpm_max : 24000;
    return { fam: c.fam || famOf(c.material), F: FAM[c.fam || famOf(c.material)] || FAM.soft,
             cls: CLASSES[c.mclass] || CLASSES.hobby, mclass: CLASSES[c.mclass] ? c.mclass : "hobby",
             lvl: LEVELS[c.level] || LEVELS.standard, rmin: lo, rmax: Math.max(lo, hi),
             top: +c.top > 0 ? +c.top : 3000, ztop: +c.ztop > 0 ? +c.ztop : 0,
             dial: (DIALS[c.dial] || []).filter(function (d) { return d[1] >= lo && d[1] <= Math.max(lo, hi); }) };
  }
  // the chip this bit should take (mm per tooth) for a kind of cut, and why
  function chipFor(t, k, x, why) {
    var F = x.F, z = flutesOf(t), r = chipRange(x.fam, t), chip;
    if (t.type === "vbit") {
      chip = .003 * IN * F.vc * x.cls.v * x.lvl.c;
      why.push("V-bit chip from Amana's V-groove chart (.003 in per tooth), scaled for this material and machine.");
    } else {
      chip = r[0] * x.cls.c[F.g] * x.lvl.c;
      why.push("Chip from the bit makers' " + (z === 1 && F.o ? "single-flute " : "") + "chart at " + cutWidth(t).toFixed(1) +
               " mm cutting width, x" + x.cls.c[F.g] + " for a " + x.mclass + " machine" + (x.lvl.c !== 1 ? ", x" + x.lvl.c + " for " + x.lvl.label : "") + ".");
      if (t.cut === "down") chip *= .9;
      if (t.type === "drill" || k === "drill") { chip *= .5; why.push("Drilling: half the side-cutting chip."); }
    }
    return { chip: Math.min(chip, r[1] * 1.15), range: r, z: z };
  }
  // spindle and feeds for a bit: {rpm, feed, plunge, dial, chip, range, thin, why}
  function tool(t, c, kind) {
    var x = ctxOf(c), F = x.F, why = [], k = kind || (t.type === "drill" ? "drill" : t.type === "vbit" ? "vcarve" : "profile");
    var q = chipFor(t, k, x, why), chip = q.chip, z = q.z;
    var rpm = Math.min(Math.max(F.rpm, x.rmin), x.rmax), feed = rpm * z * chip, dial = null;
    if (feed > x.top) { rpm = Math.max(x.rmin, Math.min(x.rmax, x.top / (z * chip))); feed = Math.min(x.top, rpm * z * chip); }
    if (x.dial.length) {   // a router: the nearest dial setting in its range, then the feed for it
      var best = x.dial[0];
      x.dial.forEach(function (d) { if (Math.abs(d[1] - rpm) < Math.abs(best[1] - rpm)) best = d; });
      dial = best[0]; rpm = best[1]; feed = Math.min(x.top, rpm * z * chip);
    }
    if (feed >= x.top - 1) why.push("Feed held at the machine's top cutting feed.");
    var real = feed / (rpm * z), thin = real < chip * 0.6;
    if (thin) why.push(F.g === "plastic" ? "The machine can't feed fast enough for a proper chip: plastic may melt. A single-flute bit helps."
      : F.g === "metal" ? "The machine can't feed fast enough for a proper chip: the bit rubs. A single-flute bit helps."
      : "The machine can't feed fast enough for a proper chip: wood may burn. A single-flute or smaller bit helps.");
    var drill = t.type === "drill" || k === "drill";
    var plunge = drill ? feed : Math.min(feed * F.sh, x.top / 3);
    if (x.ztop) plunge = Math.min(plunge, x.ztop);
    return { rpm: Math.round(rpm / 100) * 100, feed: Math.max(10, Math.round(feed)), plunge: Math.max(10, Math.round(plunge)),
             dial: dial, chip: real, range: q.range, thin: thin, why: why, inferred: F.inferred };
  }
  // depth per pass for a kind of cut (mm)
  function depth(t, k, x) {
    var F = x.F, m = x.cls.d * x.lvl.d, slot = t.d * F.doc * m;
    if (k === "pocket" || k === "surface") return slot * 2.2;
    if (k === "facing") return (F.g === "metal" ? .2 : F.g === "plastic" ? .5 : 1) * x.lvl.d;
    if (k === "vcarve") return (F.g === "metal" ? .3 : F.g === "plastic" ? .8 : 1.5) * x.lvl.d;
    return slot;
  }
  // a step's settings: {param key: value} for the keys the op has (lengths in mm, percents, degrees)
  function step(op, keys, t, c) {
    var x = ctxOf(c), F = x.F, k = kindOf(op, t), out = {}, has = {};
    (keys || []).forEach(function (key) { has[key] = true; });
    var d = depth(t, k, x);
    var put = function (key, v) { if (has[key] && isFinite(v) && v > 0) out[key] = v; };
    put("stepdown", +d.toFixed(3)); put("stepDown", +d.toFixed(3));
    put("adaptive_stepdown", +Math.min(t.d * (F.g === "metal" ? 1 : 2) * x.cls.d * x.lvl.d, t.d * 3).toFixed(3));
    var so = k === "facing" ? (t.d >= 19 ? 40 : 45) : Math.round(F.so * 100);
    put("stepover", so);
    if (has.finish_stepover) {   // 3D finish: the stepover that leaves this scallop height
      var r = t.d / 2, h = F.h;
      put("finish_stepover", t.type === "ball" ? Math.max(3, Math.round(200 * Math.sqrt(h * (2 * r - h)) / t.d)) : Math.round(F.so * 50));
    }
    put("adaptive_stepover", Math.round(F.ad * 100)); put("troch_step", Math.round(F.ad * 100));
    put("ramp_angle", F.ramp);
    if (k === "drill") {
      put("peck", +(t.d * (F.g === "metal" ? .3 : F.g === "plastic" ? .5 : 1)).toFixed(3));
      if (t.type !== "drill") put("feed", tool(t, c, "drill").feed);   // a flat bit drilling: its plunge rate
    }
    return out;
  }
  // how well a bit suits a material and an operation: null (fine) or [0 avoid | 1 works | 2 good | 3 best, why]
  function fit(t, fam, op) {
    var g = (FAM[fam] || FAM.soft).g, k = KIND[op] || "profile", cut = t.cut || "up";
    if (k === "vcarve" && t.type !== "vbit" && op !== "vcarve.inlay") return [1, "Works, but a V-bit carves sharp corners."];
    if (k === "drill") return t.type === "drill" ? [3, "A true drill: clean, straight holes."] : t.type === "flat" ? [1, "Plunges or spirals each hole; slower than a drill."] : [0, "A ball or V-bit can't drill a proper hole."];
    if (k === "surface") return t.type === "ball" ? [3, "Smooth curved surface."] : [1, "A flat bit leaves steps on curves; finish with a ball nose."];
    if (t.type === "vbit") {
      if (g === "metal" && flutesOf(t) > 1) return [0, "Two-flute carbide-tipped V-bits aren't for aluminium (Amana): use a single-flute engraver."];
      return k === "vcarve" ? [3, "The right bit for V-carving."] : [1, "Works for a light engraving pass."];
    }
    if (t.type === "drill") return [0, "A drill can't cut sideways."];
    if (k === "facing") return t.d >= 19 ? [3, "Flattens wide areas fast."] : [2, "Works; a surfacing bit is faster."];
    if (t.type === "ball") return [1, "Rounded bottom; a flat bit cuts square floors and walls."];
    var T = {
      up: { wood: [2, "Clears chips well; the top edge may fuzz."], sheet: k === "profile" ? [1, "Tears the top veneer; compression gives clean faces."] : [2, "Fine for pockets; the top may fuzz."], plastic: [1, "Two flutes can melt plastic: an O-flute bit is better."], metal: [1, "Works with light passes; a single-flute bit clears better."] },
      down: { wood: k === "profile" ? [1, "Packs chips in a deep through cut: an upcut or compression bit clears better."] : [2, "Clean top edge; keep passes shallow."], sheet: k === "pocket" ? [3, "Clean veneer, no lifting."] : [2, "Clean top face."], plastic: [0, "Re-cuts chips and melts plastic: use an O-flute bit."], metal: [0, "Packs chips; aluminium welds to the bit: use a single-flute aluminium bit."] },
      comp: { wood: [2, "Clean top and bottom faces."], sheet: k === "profile" ? [3, "Clean faces on both sides of a through cut."] : [1, "Shallow passes stay in its upcut tip and fuzz the top."], plastic: [0, "Packs chips and melts plastic: use an O-flute bit."], metal: [0, "Packs chips: use a single-flute aluminium bit."] },
      oflute: { wood: [1, "Works; a slower feed."], sheet: [1, "Works; a slower feed."], plastic: [3, "Polished edge; big chips carry the heat away."], metal: [2, "Good in aluminium too."] },
      alu: { wood: [1, "Works; a slower feed."], sheet: [1, "Works; a slower feed."], plastic: [2, "Good chip clearing."], metal: [3, "Made for aluminium and brass."] },
      straight: { wood: [1, "Fine for shallow work; chips don't lift out."], sheet: [2, "Clean veneer on shallow cuts."], plastic: [1, "Chips don't lift out: watch for melting."], metal: [0, "Packs chips: use a single-flute aluminium bit."] }
    };
    return (T[cut] || T.up)[g];
  }
  // the bit list ranked for a material and the operations a bit is used by (best first)
  function rank(fam, ops) {
    ops = ops && ops.length ? ops : ["profile.rect"];
    return BITS.map(function (b) {
      var s = ops.map(function (o) { return fit(b, fam, o); });
      var worst = s.reduce(function (a, v) { return !a || v[0] < a[0] ? v : a; }, null);
      return { bit: b, score: worst[0], why: worst[1] };
    }).sort(function (a, b) { return b.score - a.score; });
  }
  // notes a material always carries
  function notes(fam) {
    var n = [];
    if (FAM[fam] && FAM[fam].g === "metal") n.push("Air blast or a drop of WD-40, short stick-out, no AlTiN-coated bits.");
    if (fam === "pvc") n.push("PVC gives off harmful fumes if it overheats: dust collection on, keep the chip up.");
    if (fam === "acrx") n.push("Extruded acrylic melts more easily than cast: a single O-flute bit is best.");
    if (FAM[fam] && FAM[fam].inferred) n.push("Starting point: inferred, not straight from a chart. Air-cut first.");
    return n;
  }
  return { FAM: FAM, MATERIALS: MATERIALS, BY_NAME: BY_NAME, CLASSES: CLASSES, LEVELS: LEVELS, DIALS: DIALS, CUTS: CUTS, BITS: BITS, KEYS: KEYS, bitByKey: bitByKey,
           KIND: KIND, famOf: famOf, chipAt: chipAt, chipRange: chipRange, cutWidth: cutWidth, flutesOf: flutesOf, tool: tool, step: step,
           fit: fit, rank: rank, notes: notes };
})();
if (typeof module !== "undefined") module.exports = CSFeeds;
