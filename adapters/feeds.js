// ---- Cheese Shop feeds: materials, bits, and the rules that turn them into cut settings ----
// One table for the page (Auto feeds) and the G-code scanner, so the two always agree.
//
// The figures are for a hobby router (Shapeoko 4, LongMill and the like) and come from tables published for
// such machines, not from the bit makers' charts, which are for industrial routers and run 2 to 5 times higher:
//   IDC        bit chart for benchtop CNC routers (2023-08): idcwoodcraft.com/pages/bit-table
//   CNC Dad    for Shapeoko, LongMill, X-Carve, Onefinity: cnc-dad.pages.dev/blog/feeds-and-speeds-for-beginners
//   Two Trees  chip load tables (2026-06): twotrees3d.com/blogs/knowledge/cnc-router-physics-spindle-rpm-feed-optimization-and-chip-load
//   Handbook   Shapeoko CNC A to Z: shapeokoenthusiasts.gitbook.io/shapeoko-cnc-a-to-z/feeds-and-speeds-basics
//   Carbide 3D its own settings, compared: community.carbide3d.com/t/feeds-speeds-carbide-create-vs-materialmondays-vs-wiki/30858
//   Easel      the 3018: easel.com/partners/machines/sainsmart-3018-prover
//   Woodsmith  aluminium and brass on a home-shop router: woodsmith.com/article/episode-004-working-with-brass
// Inch per tooth, two flutes, with what this table uses:
//               softwood              ply, MDF         hardwood              acrylic, 1 flute  aluminium
//               1/8 in     1/4 in     1/8 in  1/4 in   1/8 in     1/4 in     1/8 in  1/4 in    1/8 in     1/4 in
//   IDC         .0011      .0018-21                    .0011      .0018-21   .0035   .0035
//   CNC Dad     .0014      .0019      .0014   .0019    .0008      .0013
//   Two Trees   .0020      .0030                       .0020      .0025      .0025   .0035     .0015      .0020
//   Handbook    .001-.0025 .001-.005                   .0005-.001 .001-.002                    .0005-.001 .001-.002
//   Carbide 3D                                .0016    .0010      .0011-14                     .0010      .0010
//   used here   .0014      .0020      .0013   .0018    .0010      .0015      .0028   .0035     .0010      .0015
// Depth of a full-width pass, as a share of the diameter: softwood .4 to .5 (Two Trees, CNC Dad), hardwood .3,
// ply and MDF .4, acrylic .2 to .24, aluminium .05 to .1; IDC goes to 1. tests/t_feeds.js holds the
// figures and checks this table against them. Families marked inferred are worked out from these.
// Everything here is in millimetres and mm/min; the page converts for inch jobs.
var CSFeeds = (function () {
  "use strict";
  var IN = 25.4, ANCH = [3.175, 6.35, 9.525, 12.7];
  // inch per tooth at 1/8, 1/4, 3/8 and 1/2 in cutting width: [what to aim at, the most that is usual]
  var ROW = {
    soft: [[.0014, .0025], [.0020, .0050], [.0023, .0060], [.0026, .0070]],
    sheet: [[.0013, .0025], [.0018, .0050], [.0021, .0060], [.0024, .0070]],    // plywood, MDF
    hard: [[.0010, .0025], [.0015, .0030], [.0018, .0035], [.0021, .0040]],
    acr: [[.0012, .0025], [.0015, .0050], [.0018, .0055], [.0020, .0060]],      // hard plastic, two flutes
    hdpe: [[.0020, .0050], [.0030, .0100], [.0036, .0110], [.0042, .0120]],     // soft plastic, two flutes
    plastO: [[.0028, .0050], [.0035, .0080], [.0040, .0100], [.0045, .0120]],   // one flute (O-flute) in plastic
    aluO: [[.0010, .0020], [.0015, .0028], [.0018, .0036], [.0020, .0045]]
  };
  var VCHIP = [.0014, .0030];   // V-bits: 50 in/min with two flutes at 18,000 rpm (IDC 40-60, the handbook 30-60)
  function mix(a, b, k) { return a.map(function (r, i) { return r.map(function (v, j) { return v * (1 - k) + b[i][j] * k; }); }); }
  function scale(a, k) { return a.map(function (r) { return r.map(function (v) { return v * k; }); }); }

  // families: chip row (two flutes or more), single-flute row, full-width slot depth x diameter,
  // plunge share of the feed, ramp angle, pocket stepover, adaptive stepover, finish scallop (mm),
  // spindle speed wanted, group, V-bit factor, inferred
  function F(row, o, doc, sh, ramp, so, ad, h, rpm, g, vc, inf) {
    return { row: row, o: o, doc: doc, sh: sh, ramp: ramp, so: so, ad: ad, h: h, rpm: rpm, g: g, vc: vc, inferred: !!inf };
  }
  var FAM = {
    soft: F(ROW.soft, null, .45, .33, 4, .45, .15, .05, 18000, "wood", 1),
    mid: F(mix(ROW.soft, ROW.hard, .5), null, .38, .3, 3, .42, .13, .05, 18000, "wood", .9, true),
    hard: F(ROW.hard, null, .3, .25, 3, .40, .12, .04, 18000, "wood", .85),
    xhard: F(scale(ROW.hard, .85), null, .22, .25, 2, .35, .10, .04, 18000, "wood", .75, true),
    ply: F(ROW.sheet, null, .4, .33, 4, .45, .15, .05, 18000, "sheet", 1),
    bb: F(mix(ROW.sheet, ROW.hard, .5), null, .35, .3, 4, .42, .13, .05, 18000, "sheet", .9, true),
    mdf: F(ROW.sheet, null, .45, .33, 5, .45, .15, .05, 18000, "sheet", 1),
    mel: F(ROW.sheet, null, .4, .33, 5, .45, .15, .05, 18000, "sheet", .9),
    acr: F(ROW.acr, ROW.plastO, .2, .25, 2, .35, .10, .02, 16000, "plastic", .9),
    acrx: F(scale(ROW.acr, 1.1), scale(ROW.plastO, 1.1), .16, .25, 2, .35, .10, .02, 14000, "plastic", .9, true),
    pc: F(ROW.acr, ROW.plastO, .2, .25, 2, .35, .10, .02, 16000, "plastic", .9),
    hdpe: F(ROW.hdpe, scale(ROW.plastO, 1.2), .3, .33, 3, .40, .12, .03, 16000, "plastic", 1),
    pom: F(scale(ROW.hdpe, .9), ROW.plastO, .2, .3, 2, .38, .10, .02, 16000, "plastic", .9, true),
    pvc: F(ROW.hdpe, ROW.plastO, .2, .3, 2, .38, .10, .03, 14000, "plastic", .9, true),
    alu: F(ROW.aluO, null, .07, .2, 1.5, .25, .08, .01, 18000, "metal", .5),
    brass: F(ROW.aluO, null, .1, .2, 1.5, .20, .06, .01, 19000, "metal", .5)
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

  // machine class, against the hobby figures above: chip by material group, V-bit chip, depth. Light: 20% off the
  // feed for a machine that flexes (IDC), and half the depth ("reduce the depth, not the feed": Easel on the 3018).
  // Rigid: part of the way to the bit makers' charts (Amana: .005 in at 1/4 in in wood, one diameter deep).
  var CLASSES = {
    light: { label: "Light", c: { wood: .8, sheet: .8, plastic: .8, metal: .8 }, v: .8, d: .5, help: "3018-size, small belt or lead-screw machines" },
    hobby: { label: "Hobby", c: { wood: 1, sheet: 1, plastic: 1, metal: 1 }, v: 1, d: 1, help: "Shapeoko 4, LongMill, most desktop routers" },
    rigid: { label: "Rigid", c: { wood: 1.6, sheet: 1.6, plastic: 1.25, metal: 1.25 }, v: 1.35, d: 1.5, help: "ball screws or heavy frames: Shapeoko 5 Pro, AltMill" }
  };
  var LEVELS = {
    gentle: { label: "Gentle", c: .75, d: .6, help: "first cuts, small bits" },
    standard: { label: "Standard", c: 1, d: 1, help: "normal speeds" },
    push: { label: "Push", c: 1.2, d: 1.35, help: "faster, once you trust your machine" }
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
  function cutWidth(t) { return t.type === "ball" ? t.d * 0.87 : t.d; }   // a ball cuts with less than its diameter
  // the usual chip for a bit in a material on a machine class (mm per tooth): [what to aim at, the most]
  function chipRange(fam, t, mclass) {
    var f = FAM[fam] || FAM.soft, c = CLASSES[mclass] || CLASSES.hobby;
    if (t.type === "vbit") return VCHIP.map(function (v) { return v * IN * f.vc * c.v; });
    return chipAt(flutesOf(t) === 1 && f.o ? f.o : f.row, cutWidth(t)).map(function (v) { return v * c.c[f.g]; });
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
    var F = x.F, z = flutesOf(t), r = chipRange(x.fam, t, x.mclass), chip = r[0] * x.lvl.c, m = t.type === "vbit" ? x.cls.v : x.cls.c[F.g];
    var adj = [m !== 1 ? "your " + x.mclass + " machine" : "", x.lvl.c !== 1 ? x.lvl.label + " push" : ""].filter(Boolean);
    why.push("From hobby-router charts for " + (t.type === "vbit" ? "a V-bit" : z === 1 && F.o ? "a single-flute bit" : "a bit") + " this size" +
             (adj.length ? ", adjusted for " + adj.join(" and ") : "") + ".");
    if (t.cut === "down" && t.type !== "vbit") chip *= .9;
    if (t.type === "drill" || k === "drill" && t.type !== "vbit") { chip *= .5; why.push("Drilling: fed at half the side-cut rate."); }
    return { chip: chip, range: r, z: z };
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
    if (feed >= x.top - 1) why.push("Capped at your machine's top cutting speed.");
    var real = feed / (rpm * z), thin = real < chip * 0.6;
    if (thin) why.push(F.g === "plastic" ? "Your machine can't move fast enough for this bit, so the plastic may melt. A 1-flute bit helps."
      : F.g === "metal" ? "Your machine can't move fast enough for this bit, so it rubs instead of cutting. A 1-flute bit helps."
      : "Your machine can't move fast enough for this bit, so the wood may burn. A 1-flute or smaller bit helps.");
    var drill = t.type === "drill" || k === "drill";
    var plunge = drill ? feed : Math.min(feed * F.sh, x.top / 3);
    if (x.ztop) plunge = Math.min(plunge, x.ztop);
    return { rpm: Math.round(rpm / 100) * 100, feed: Math.max(10, Math.round(feed)), plunge: Math.max(10, Math.round(plunge)),
             dial: dial, chip: real, range: q.range, thin: thin, why: why, inferred: F.inferred };
  }
  // how deep a full-width pass goes (mm): the material's share of the diameter, times m for the machine and level.
  // Under 1/8 in it falls faster than the bit does (IDC: half the share at 1/16 in); over 1/2 in it comes back down,
  // so a wide bit isn't asked for more wood than a 1/2 in one (IDC: 1/8 in deep with a 1 in surfacing bit).
  function small(d) { return d < ANCH[0] ? Math.max(.5, d / ANCH[0]) : 1; }
  function slotDepth(fam, t, m) {
    var F = FAM[fam] || FAM.soft, d = cutWidth(t);
    if (t.type === "vbit")   // IDC: .025 in at 30 degrees, .05 in at 60; no more than 1.5 mm
      return Math.min(1.5, 1.27 * (t.angle || 60) / 60) * (F.g === "metal" ? .2 : F.g === "plastic" ? .6 : F.vc) * m;
    return Math.min(t.d, F.doc * m * (d > ANCH[3] ? ANCH[3] * ANCH[3] / d : d * small(d)));
  }
  // depth per pass for a kind of cut (mm)
  function depth(t, k, x) {
    var g = x.F.g, slot = slotDepth(x.fam, t, x.cls.d * x.lvl.d), pocket = t.type === "vbit" ? slot : Math.min(t.d, slot * 1.25);
    if (k === "pocket") return pocket;
    if (k === "facing") return Math.min(pocket, (g === "metal" ? .2 : g === "plastic" ? .5 : 1) * x.lvl.d);
    return slot;
  }
  // a step's settings: {param key: value} for the keys the op has (lengths in mm, percents, degrees)
  function step(op, keys, t, c) {
    var x = ctxOf(c), F = x.F, k = kindOf(op, t), out = {}, has = {};
    (keys || []).forEach(function (key) { has[key] = true; });
    var d = depth(t, k, x);
    var put = function (key, v) { if (has[key] && isFinite(v) && v > 0) out[key] = v; };
    put("stepdown", +d.toFixed(3)); put("stepDown", +d.toFixed(3));
    put("adaptive_stepdown", +Math.min(t.d * (F.g === "metal" ? 1 : 2) * small(t.d) * x.cls.d * x.lvl.d, t.d * 3).toFixed(3));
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
      if (g === "metal" && flutesOf(t) > 1) return [0, "Two-flute V-bits aren't made for aluminum: use a single-flute engraver."];
      return k === "vcarve" ? [3, "The right bit for V-carving."] : [1, "Works for a light engraving pass."];
    }
    if (t.type === "drill") return [0, "A drill can't cut sideways."];
    if (k === "facing") return t.d >= 19 ? [3, "Flattens wide areas fast."] : [2, "Works; a surfacing bit is faster."];
    if (t.type === "ball") return [1, "Rounded bottom; a flat bit cuts square floors and walls."];
    var T = {
      up: { wood: [2, "Clears chips well; the top edge may fuzz."], sheet: k === "profile" ? [1, "Tears the top veneer; compression gives clean faces."] : [2, "Fine for pockets; the top may fuzz."], plastic: [1, "Two flutes can melt plastic: an O-flute bit is better."], metal: [1, "Works with light passes; a single-flute bit clears better."] },
      down: { wood: k === "profile" ? [1, "Packs chips in a deep through cut: an upcut or compression bit clears better."] : [2, "Clean top edge; keep passes shallow."], sheet: k === "pocket" ? [3, "Clean veneer, no lifting."] : [2, "Clean top face."], plastic: [0, "Re-cuts chips and melts plastic: use an O-flute bit."], metal: [0, "Packs chips; aluminium welds to the bit: use a single-flute aluminium bit."] },
      comp: { wood: [2, "Clean top and bottom faces."], sheet: k === "profile" ? [3, "Clean faces on both sides of a through cut."] : [1, "Shallow passes stay in its upcut tip and fuzz the top."], plastic: [0, "Packs chips and melts plastic: use an O-flute bit."], metal: [0, "Packs chips: use a single-flute aluminium bit."] },
      oflute: { wood: [1, "Works; a slower feed."], sheet: [1, "Works; a slower feed."], plastic: [3, "Polished edge; big chips carry the heat away."], metal: [2, "Good in aluminum too."] },
      alu: { wood: [1, "Works; a slower feed."], sheet: [1, "Works; a slower feed."], plastic: [2, "Good chip clearing."], metal: [3, "Made for aluminum and brass."] },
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
    if (FAM[fam] && FAM[fam].g === "metal") n.push("Use an air blast or a drop of WD-40, keep the bit short in the collet, and don't use AlTiN-coated bits.");
    if (fam === "pvc") n.push("PVC gives off harmful fumes if it overheats: dust collection on, keep the chip up.");
    if (fam === "acrx") n.push("Extruded acrylic melts more easily than cast: a single O-flute bit is best.");
    if (FAM[fam] && FAM[fam].inferred) n.push("No chart for this material, so these are estimates. Do a test run in the air first.");
    return n;
  }
  return { FAM: FAM, MATERIALS: MATERIALS, BY_NAME: BY_NAME, CLASSES: CLASSES, LEVELS: LEVELS, DIALS: DIALS, CUTS: CUTS, BITS: BITS, KEYS: KEYS, bitByKey: bitByKey,
           KIND: KIND, famOf: famOf, chipRange: chipRange, slotDepth: slotDepth, flutesOf: flutesOf, tool: tool, step: step,
           fit: fit, rank: rank, notes: notes };
})();
if (typeof module !== "undefined") module.exports = CSFeeds;
