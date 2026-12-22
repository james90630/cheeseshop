// ---- Cheese Shop Lite: plain English to a filled-in form ----
// Works on the device, with no internet. It only picks an operation (or a machine) and fills in the
// settings the words give; everything else keeps its default. Nothing here makes G-code: the result
// goes into the normal form, which the person checks before the engine runs.
(function (C) {
  "use strict";
  var IN = 25.4;
  var WORDNUM = {zero: 0, one: 1, a: 1, an: 1, single: 1, two: 2, pair: 2, couple: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
                 eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, sixteen: 16, twenty: 20, dozen: 12};
  var UNIT = "(mm|millimet(?:er|re)s?|cm|centimet(?:er|re)s?|in|inch|inches|\"|''|ft|foot|feet|')";

  // ------------------------------------------------------------ the words, cleaned up
  function clean(t) {
    t = " " + String(t).toLowerCase()
      .replace(/[\u2018\u2019\u2032]/g, "'").replace(/[\u201c\u201d\u2033]/g, '"').replace(/\u00d7/g, " x ").replace(/\u00bd/g, " 1/2")
      .replace(/\u00bc/g, " 1/4").replace(/\u00be/g, " 3/4").replace(/\u00f8|\u2300/g, " dia ") + " ";
    t = t.replace(/(\d)\s*-\s*(\d+\/\d+)/g, "$1 $2");                         // 1-1/2
    t = t.replace(/(^|[^,\d.\s]\s*|[^,\d.]\s)(\d+)\s+(\d+)\/(\d+)/g, function (_, pre, w, a, b) { return pre + " " + (+w + a / b) + " "; });   // 1 1/2 (not "4,2 3/8")
    t = t.replace(/(\d*\.?\d+)\/(\d+)/g, function (_, a, b) { return " " + (+a / +b) + " "; });          // 3/4
    t = t.replace(/\b(a |one )?half (an? )?(inch|in)\b/g, " 0.5 inch ").replace(/\b(a |one )?quarter (inch|in)\b/g, " 0.25 inch ");
    t = t.replace(/\b(three|3) quarters? (of an )?(inch|in)\b/g, " 0.75 inch ");
    t = t.replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|sixteen|twenty|dozen)\b/g,
                  function (w) { return " " + WORDNUM[w] + " "; });
    t = t.replace(/(\d)\s*(x|by|\*)\s*(?=[\d.])/g, "$1 x ");                     // 8x6 / 8 by 6
    t = t.replace(/(\d)(mm|cm|in|inch|inches|ft|"|')(?=[^a-z]|$)/g, "$1 $2");     // 12mm -> 12 mm
    return t.replace(/\s+/g, " ");
  }
  function unitMM(u) {
    if (!u) return null;
    if (/^(mm|millimet)/.test(u)) return 1;
    if (/^(cm|centimet)/.test(u)) return 10;
    if (/^(ft|foot|feet|')$/.test(u)) return 12 * IN;
    return IN;
  }

  // ------------------------------------------------------------ numbers with their meaning
  function lengths(t) {   // every length in the text: {v (mm or null = no unit), raw, i}
    var out = [], re = new RegExp("(-?\\d*\\.?\\d+)\\s*" + UNIT + "?(?![a-z0-9])", "g"), m;
    while ((m = re.exec(t))) {
      var u = unitMM(m[2]);
      out.push({n: parseFloat(m[1]), u: u, i: m.index, end: m.index + m[0].length});
    }
    return out;
  }
  function dimsIn(t) {   // "8 x 6 x 4 in": [{vals:[8,6,4], u, i, end}]
    var out = [], re = new RegExp("(\\d*\\.?\\d+)\\s*" + UNIT + "?\\s*x\\s*(\\d*\\.?\\d+)\\s*" + UNIT + "?(?:\\s*x\\s*(\\d*\\.?\\d+)\\s*" + UNIT + "?)?", "g"), m;
    while ((m = re.exec(t))) {
      var u = unitMM(m[6] || m[4] || m[2]), vals = [parseFloat(m[1]), parseFloat(m[3])];
      if (m[5] !== undefined) vals.push(parseFloat(m[5]));
      out.push({vals: vals, u: u, i: m.index, end: m.index + m[0].length});
    }
    return out;
  }
  // a length right before or after one of the words ("1/2 inch deep", "depth 6 mm", "6 mm deep")
  function near(t, words, allowBefore) {
    var ls = lengths(t), best = null;
    words.forEach(function (w) {
      var re = new RegExp("\\b" + w + "\\b", "g"), m;
      while ((m = re.exec(t))) {
        var wi = m.index, we = wi + m[0].length;
        ls.forEach(function (l) {
          var after = l.i >= we && l.i - we <= 12 && !/[a-z]{4,}/.test(t.slice(we, l.i).replace(/\b(of|is|at|to|about|around|by)\b/g, ""));
          var before = allowBefore !== false && l.end <= wi && wi - l.end <= 3;
          if ((after || before) && (!best || Math.abs((after ? l.i - we : wi - l.end)) < best.d)) best = {l: l, d: after ? l.i - we : wi - l.end};
        });
      }
    });
    return best && best.l;
  }
  function count(t, nouns) {   // "4 holes", "four screws"
    var m = new RegExp("(\\d+)\\s+(?:[a-z/]+\\s+){0,3}?(" + nouns + ")\\b").exec(t);
    return m ? parseInt(m[1], 10) : null;
  }
  function has(t, re) { return re.test(t); }

  // ------------------------------------------------------------ which operation
  var OPS = [
    {id: "box.panels", re: [[/box(es)?\b|\bcrate\b|\bchest\b|\bcaddy\b/, 5]]},
    {id: "facing.zigzag", re: [[/\bflatten|\bsurfac(e|ing)\b|\bfac(e|ing)\b(?! (up|down))|\blevel (the|my|it)|\bspoilboard\b|\bskim\b|\bplane (the|it|down)/, 5]]},
    {id: "drill.boltcircle", re: [[/bolt circle|\bpcd\b|(holes?|drill).{0,30}\b(in|on|around) an? (\S+ ){0,3}(circle|ring)|circle of (\d+ )?holes|evenly (spaced )?around/, 7]]},
    {id: "drill.grid", re: [[/\bgrid\b|\brows? (and|of) (columns?|holes)|\bpeg ?board\b|\bholes every\b|\bshelf pin/, 6]]},
    {id: "pocket.counterbore", re: [[/counter ?bore|counter ?sunk|screw head|cap screw|socket head|recess for (a |the )?(\S+ )?(screw|bolt)|\bm[3-8]\b.{0,20}(screw|bolt)/, 7]]},
    {id: "drill.points", re: [[/\bdrill\b|\bholes?\b|\bbore holes?\b|\bpilot/, 3]]},
    {id: "pocket.circle", re: [[/(round|circular|circle) (pocket|recess|hole|cavity)|pocket .{0,20}(round|circle|diameter)|\bbore (a|an|the|out)\b|coaster|cup holder/, 6]]},
    {id: "pocket.rect", re: [[/\bpocket\b|\brecess\b|\bcavity\b|\bhollow (out)?\b|\bclear out\b|\bmortise\b|\btray\b|\bnotch\b/, 4]]},
    {id: "profile.rect", re: [[/cut ?out|\bcut (a|the|out|around)\b.{0,30}(rectangle|square|panel|board|piece|part|shape)|\bprofile\b|\bcut around\b|\boutline\b|\btrim\b.{0,20}(edge|size)|\bcut to size\b|\bsign blank|\bplaque\b/, 5]]},
    {id: "slot.line", re: [[/\bslot\b|\bdado\b|\bgroove\b(?!.{0,20}(arc|circle|ring|round))|\bchannel\b|\bline\b.{0,15}(cut|groove)/, 5]]},
    {id: "path.arc", re: [[/\barc\b|(groove|channel|cut|engrave|line).{0,20}\b(circle|ring|round)\b|\bring groove\b|\bcircular groove\b|\bhalf circle\b/, 6]]}
  ];
  var MACHINE_RE = /\bset ?up\b|\bmy (machine|cnc|router)\b|\bmachine\b|\bprofile for\b|\buse (my|the)\b.{0,20}(cnc|machine|shapeoko|router)|\bi (have|own|run|use) an?\b/;

  function scoreOps(t) {
    var s = {};
    OPS.forEach(function (o) { o.re.forEach(function (r) { if (r[0].test(t)) s[o.id] = (s[o.id] || 0) + r[1]; }); });
    // tie-breakers that read the whole phrase
    if (s["pocket.circle"] && /\bholes?\b/.test(t) && !/pocket|recess|bore (a|an|the|out)/.test(t)) s["pocket.circle"] -= 3;
    if (s["drill.points"] && (s["drill.boltcircle"] || s["drill.grid"] || s["pocket.counterbore"])) s["drill.points"] -= 2;
    if (s["pocket.rect"] && s["box.panels"]) s["pocket.rect"] -= 2;
    if (s["profile.rect"] && s["box.panels"]) s["profile.rect"] -= 3;
    if (s["pocket.rect"] && /\b(round|circle|circular|diameter|dia)\b/.test(t) && !/\b(x|by)\b/.test(t)) { s["pocket.circle"] = (s["pocket.circle"] || 0) + 4; }
    if (s["slot.line"] && s["path.arc"]) s["slot.line"] -= 3;
    if (s["drill.points"] && s["pocket.rect"] && /\bholes?\b/.test(t) && !/pocket|recess|cavity/.test(t)) s["pocket.rect"] -= 3;
    return Object.keys(s).map(function (k) { return {id: k, s: s[k]}; }).filter(function (o) { return o.s > 0; })
      .sort(function (a, b) { return b.s - a.s; });
  }

  // ------------------------------------------------------------ settings from the words
  function Filler(t, units, job) {
    this.t = t; this.units = units; this.job = job || {}; this.p = {}; this.from = []; this.notes = []; this.tool = null; this.stock = {};
    var us = lengths(t).filter(function (l) { return l.u; });
    this.wordUnit = us.length && us.every(function (l) { return l.u === us[0].u; }) ? us[0].u : null;
  }
  Filler.prototype.L = function (l) {   // a length in the job's units (no unit given: the one the words use, else the job's)
    if (!l) return null;
    var u = l.u || this.wordUnit;
    var mm = u ? l.n * u : (this.units === "mm" ? l.n : l.n * IN);
    return this.units === "mm" ? Math.round(mm * 1000) / 1000 : Math.round(mm / IN * 10000) / 10000;
  };
  Filler.prototype.D = function (d, k) { return this.L({n: d.vals[k], u: d.u}); };
  Filler.prototype.set = function (k, v, how) { if (v === null || v === undefined || v !== v) return; this.p[k] = v; if (this.from.indexOf(k) < 0) this.from.push(k); if (how) this.notes.push(how); };
  Filler.prototype.stockFrom = function () {   // "on a 12 x 8 board", "3/4 plywood", "1/2 inch thick"
    var t = this.t, self = this;
    var ds = dimsIn(t).filter(function (d) { return /^\s*(?:[a-z]+\s+){0,2}?(board|sheet|stock|blank|plank|slab|ply|plywood|mdf|material)\b/.test(t.slice(d.end, d.end + 30)) ||
                                                    /\b(on|from|in|of) (a|an|the|my)?\s*$/.test(t.slice(Math.max(0, d.i - 12), d.i)); });
    var thick = near(t, ["thick", "thickness", "ply", "plywood", "mdf", "board", "stock", "hardwood", "pine", "oak", "maple", "walnut", "material"], true);
    if (thick && /\b(deep|depth)\b/.test(t.slice(thick.end, thick.end + 8))) thick = null;
    if (ds.length) {
      var d = ds[ds.length - 1];
      this.stock.w = this.D(d, 0); this.stock.d = this.D(d, 1);
      if (d.vals.length > 2) this.stock.t = this.D(d, 2);
    }
    if (thick && !(ds.length && ds[ds.length - 1].vals.length > 2)) {
      var w = t.slice(thick.end, thick.end + 14);
      if (/^\s*(thick|ply|plywood|mdf|board|stock|hardwood|pine|oak|maple|walnut|material)/.test(w) || /thick(ness)?\s*$/.test(t.slice(Math.max(0, thick.i - 12), thick.i)))
        self.stock.t = this.L(thick);
    }
    return this.stock;
  };
  Filler.prototype.depth = function (key) {
    var t = this.t;
    if (/\bthrough\b|\ball the way\b|\bthru\b/.test(t)) { this.set("through", true, "through the stock"); return; }
    var l = near(t, ["deep", "depth", "down"], true);
    if (l) this.set(key || "depth", this.L(l));
  };
  Filler.prototype.at = function (kx, ky) {   // "at 20, 30" / "at x 20 y 30" / "centred"
    var t = this.t, m = /\bat\s*(?:x\s*)?(-?\d*\.?\d+)\s*(?:mm|in|inch|")?\s*(?:,|and|y)\s*(?:y\s*)?(-?\d*\.?\d+)/.exec(t);
    if (m) { this.set(kx, this.L({n: +m[1], u: null})); this.set(ky, this.L({n: +m[2], u: null})); return true; }
    return false;
  };
  Filler.prototype.centred = function () {   // in the middle of the stock, when the stock is known
    var s = this.job;
    if ((s.stock_w > 0 && s.stock_d > 0) || (this.stock.w && this.stock.d)) {
      var w = this.stock.w || s.stock_w, d = this.stock.d || s.stock_d;
      this.set("place", "centre"); this.set("place_x", w / 2); this.set("place_y", d / 2);
      this.notes.push("centred on the stock");
      return true;
    }
    return false;
  };
  Filler.prototype.holeSize = function () {   // a hole's size: the bit that drills it
    var t = this.t, l = near(t, ["holes?", "hole", "drill", "dia", "diameter", "bit"], true);
    var after = l ? t.slice(l.end, l.end + 14) : "";
    var ok = l && l.n > 0 && (l.u ? !/^\s*(apart|deep|in\b|from|spac|long|circle|bolt)/.test(after) : /^\s*(dia|diameter|drill|bit)\b/.test(after));
    if (!ok) {   // "4 holes 1/4 inch through": the length with a unit right after the word holes
      var h = !/\b(circle|bolt|pcd)/.test(t) && /\bholes?\s+(?:of\s+|at\s+)?/.exec(t);
      l = h && lengths(t).filter(function (x) { return x.u && x.i === h.index + h[0].length && !/^\s*(apart|deep|in\b|from|spac|long)/.test(t.slice(x.end, x.end + 14)); })[0];
      ok = !!(l && l.n > 0);
    }
    if (ok) {
      var d = this.L(l);
      if (d > 0) { this.tool = {type: "drill", diameter: d}; this.notes.push("a " + d + (this.units === "mm" ? " mm" : " in") + " drill bit"); }
    }
  };

  var SCREWS = {m3: [6.5, 3.4, 3.3], m4: [8, 4.5, 4.4], m5: [10, 5.5, 5.4], m6: [11, 6.6, 6.4], m8: [15, 9, 8.4],   // [head bore, clearance, head height]
                "#6": [7.5, 3.8, 3], "#8": [9, 4.5, 3.5], "#10": [10.5, 5.1, 4], "1/4": [11.5, 6.9, 6.4]};

  var FILL = {
    "box.panels": function (f, t) {
      var ds = dimsIn(t), d = ds.filter(function (x) { return x.vals.length === 3; })[0] || ds[0];
      if (d) {
        f.set("boxL", f.D(d, 0)); f.set("boxW", f.D(d, 1));
        if (d.vals.length > 2) f.set("boxH", f.D(d, 2));
      }
      var h = near(t, ["tall", "high", "height", "deep"], true);
      if (h && !(d && d.vals.length > 2)) f.set("boxH", f.L(h));
      var sheet = ds.filter(function (x) { return x !== d && x.vals.length === 2; })[0];
      if (sheet) { f.set("stockW", f.D(sheet, 0)); f.set("stockH", f.D(sheet, 1)); }
      if (f.stock.t) { f.set("stockT", f.stock.t); f.set("rabbetWidth", f.stock.t, "rabbets as wide as the board is thick"); }
      if (/\bbutt\b|\bno rabbets?\b|\bwithout rabbets?\b/.test(t)) f.set("rabbetOn", false);
      if (/\bno tabs\b|\bwithout tabs\b/.test(t)) f.set("tabsOn", false);
      if (/\bno lid\b|\bopen top\b|\bwithout (a )?lid\b|\bopen box\b|\btray\b/.test(t)) f.set("chk_top", false, "no lid");
      if (/\bno bottom\b|\bbottomless\b/.test(t)) f.set("chk_bottom", false);
    },
    "facing.zigzag": function (f, t) {
      var d = dimsIn(t)[0];
      if (d && !(f.stock.w && f.stock.w === f.D(d, 0))) { f.set("width", f.D(d, 0)); f.set("length", f.D(d, 1)); }
      else if (f.stock.w || f.job.stock_w) { f.set("width", f.stock.w || f.job.stock_w); f.set("length", f.stock.d || f.job.stock_d, "the whole stock"); }
      var l = near(t, ["deep", "depth", "off", "down", "take", "remove", "skim"], true);
      if (!l) {   // "surface the stock 1 mm": a lone length that isn't a size
        var dd = dimsIn(t);
        l = lengths(t).filter(function (x) { return x.u && !dd.some(function (d) { return x.i >= d.i && x.i < d.end; }); }).pop();
      }
      if (l) f.set("depth", f.L(l));
    },
    "drill.points": function (f, t) {
      f.holeSize();
      f.depth();
      var n = count(t, "holes?|screws?|pins?|points?") || (/\bholes\b/.test(t) ? null : 1);
      var list = [], re = /(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)/g, m;
      while ((m = re.exec(t))) list.push([f.L({n: +m[1], u: null}), f.L({n: +m[2], u: null})]);
      if (list.length) { f.set("points", list.map(function (p) { return p[0] + "," + p[1]; }).join("; ")); return; }
      var w = f.stock.w || f.job.stock_w, dd = f.stock.d || f.job.stock_d;
      var inset = near(t, ["in from", "from the (edges?|corners?|sides?)", "inset", "from each corner", "in"], true);
      if (/\bcorners?\b/.test(t) && w && dd) {
        var k = inset ? f.L(inset) : (f.units === "mm" ? 20 : 0.75);
        f.set("points", [[k, k], [w - k, k], [w - k, dd - k], [k, dd - k]].map(function (p) { return p[0] + "," + p[1]; }).join("; "),
              "a hole " + k + (f.units === "mm" ? " mm" : " in") + " in from each corner");
        return;
      }
      var gap = near(t, ["apart", "spaced", "spacing", "every", "centers", "centres"], true);
      if (n && n > 1 && gap) {
        var g = f.L(gap), y = dd ? dd / 2 : (f.units === "mm" ? 20 : 1), x0 = w ? (w - g * (n - 1)) / 2 : (f.units === "mm" ? 20 : 1), pts = [];
        for (var i = 0; i < n; i++) pts.push((Math.round((x0 + g * i) * 1e4) / 1e4) + "," + y);
        f.set("points", pts.join("; "), n + " holes in a row, " + g + (f.units === "mm" ? " mm" : " in") + " apart" + (w ? ", centred" : ""));
      } else if (n && n > 1) f.notes.push("say where the " + n + " holes go (\"at 20,20 and 60,20\", or \"in from the corners\")");
    },
    "drill.grid": function (f, t) {
      f.holeSize(); f.depth();
      var gap = near(t, ["apart", "spaced", "spacing", "every", "pitch", "centers", "centres"], true);
      if (gap) { f.set("spacing_x", f.L(gap)); f.set("spacing_y", f.L(gap)); }
      var d = dimsIn(t).filter(function (x) { return !/\b(board|sheet|stock|ply|plywood|mdf)\b/.test(t.slice(x.end, x.end + 20)); })[0];
      if (d) { f.set("width", f.D(d, 0)); f.set("length", f.D(d, 1)); }
      else if (f.stock.w || f.job.stock_w) { f.set("width", f.stock.w || f.job.stock_w); f.set("length", f.stock.d || f.job.stock_d, "the whole stock"); }
      var mg = near(t, ["margin", "from the edges?", "in from", "border"], true);
      if (mg) f.set("margin", f.L(mg));
    },
    "drill.boltcircle": function (f, t) {
      f.holeSize(); f.depth();
      var n = count(t, "holes?|bolts?|screws?|lugs?");
      if (n) f.set("count", n);
      var notCount = function (l) { return l && (l.u || !/^\s*(holes?|bolts?|screws?|lugs?)\b/.test(t.slice(l.end, l.end + 8))); };
      var c = near(t, ["circle", "ring", "pcd", "diameter", "dia", "bolt circle", "across"], true);
      if (!notCount(c)) c = lengths(t).filter(function (l) { return l.u && notCount(l) && !/^\s*(deep|depth|holes?|drill|bit)/.test(t.slice(l.end, l.end + 8)); })[0];
      if (c && notCount(c) && (!f.tool || f.L(c) !== f.tool.diameter)) f.set("circle", f.L(c));
      if (!f.at("cx", "cy")) f.centred();
      var st = /\bstart(ing)? (at )?(-?\d+)\s*(deg|degrees|°)?/.exec(t);
      if (st) f.set("start", +st[3]);
    },
    "pocket.counterbore": function (f, t) {
      var s = /(?:^|\s)(m[3-8]|#(?:6|8|10)|0\.25)(?![\d.])/.exec(t), key = s && (s[1] === "0.25" ? "1/4" : s[1]);
      if (key && SCREWS[key]) {
        var mm = SCREWS[key], conv = function (v) { return f.units === "mm" ? v : Math.round(v / IN * 10000) / 10000; };
        f.set("cb_dia", conv(mm[0])); f.set("hole_dia", conv(mm[1])); f.set("cb_depth", conv(mm[2] + 0.2), "sized for " + key.toUpperCase() + " screws");
      }
      var tt = f.stock.t || f.job.stock_t;
      if (tt) f.set("hole_depth", Math.round((tt + (f.units === "mm" ? 0.5 : 0.02)) * 1e4) / 1e4, "through the stock");
      var list = [], re = /(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)/g, m;
      while ((m = re.exec(t))) list.push(f.L({n: +m[1], u: null}) + "," + f.L({n: +m[2], u: null}));
      if (list.length) f.set("points", list.join("; "));
    },
    "pocket.circle": function (f, t) {
      var c = near(t, ["diameter", "dia", "round", "circle", "circular", "across", "wide", "hole", "pocket", "bore"], true);
      if (c) f.set("diameter", f.L(c));
      f.depth();
      if (!f.at("cx", "cy")) f.centred();
    },
    "pocket.rect": function (f, t) {
      var d = dimsIn(t).filter(function (x) { return !/\b(board|sheet|stock|ply|plywood|mdf|blank)\b/.test(t.slice(x.end, x.end + 20)); })[0];
      if (d) { f.set("width", f.D(d, 0)); f.set("length", f.D(d, 1)); if (d.vals.length > 2 && !/\bdeep|depth\b/.test(t)) f.set("depth", f.D(d, 2)); }
      f.depth();
      if (/\bsquare corners?\b|\bdog ?bones?\b/.test(t)) f.set("dogbone", "dogbone");
      if (/\bt-?bones?\b/.test(t)) f.set("dogbone", "T-bone");
      if (!f.at("x", "y")) f.centred();
    },
    "profile.rect": function (f, t) {
      var d = dimsIn(t).filter(function (x) { return !/\b(board|sheet|stock|ply|plywood|mdf|blank)\b/.test(t.slice(x.end, x.end + 20)); })[0];
      if (d) { f.set("width", f.D(d, 0)); f.set("length", f.D(d, 1)); }
      if (/\b(hole|opening|window|inside|cut ?out a hole|frame)\b/.test(t) && !/\bpart\b/.test(t)) f.set("side", "inside");
      if (/\bon the line\b/.test(t)) f.set("side", "on");
      f.depth();
      if (!f.p.through && !f.p.depth && (f.stock.t || f.job.stock_t)) f.set("through", true, "cut right through the stock");
      if (/\bwith (holding )?tabs\b|\btabs\b/.test(t) && !/\bno tabs\b/.test(t)) {
        var n = count(t, "tabs?") || 2;
        f.set("tabs_per_side", /\bper side|each side\b/.test(t) ? n : Math.max(1, Math.round(n / 4)) || 1);
      }
      if (!f.at("x", "y")) f.centred();
    },
    "slot.line": function (f, t) {
      var m = /from\s*(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)\s*to\s*(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)/.exec(t);
      if (m) { f.set("x0", f.L({n: +m[1]})); f.set("y0", f.L({n: +m[2]})); f.set("x1", f.L({n: +m[3]})); f.set("y1", f.L({n: +m[4]})); }
      else {
        var l = near(t, ["long", "length", "slot", "groove", "dado", "channel"], true);
        if (l && !/\b(deep|depth|wide)\b/.test(t.slice(l.end, l.end + 8))) {
          var len = f.L(l), across = /\b(across|along y|vertical|front to back)\b/.test(t);
          f.set("x0", 0); f.set("y0", 0); f.set(across ? "x1" : "x1", across ? 0 : len); f.set("y1", across ? len : 0);
        }
      }
      f.depth();
    },
    "path.arc": function (f, t) {
      var c = near(t, ["diameter", "dia", "circle", "ring", "round", "across", "arc"], true);
      if (c) f.set("diameter", f.L(c));
      if (/\b(full|whole|ring|circle|circular|round)\b/.test(t) && !/\b(half|quarter|arc)\b/.test(t)) f.set("sweep", 360);
      else if (/\bhalf\b/.test(t)) f.set("sweep", 180);
      else if (/\bquarter\b/.test(t)) f.set("sweep", 90);
      var sw = /(\d+)\s*(deg|degrees|°)/.exec(t);
      if (sw) f.set("sweep", +sw[1]);
      f.depth();
      if (!f.at("cx", "cy")) f.centred();
    }
  };

  // ------------------------------------------------------------ one request
  function machineFill(t, units) {
    var m = C.machines.match(t), p = {}, from = [], notes = [];
    var area = dimsIn(t).filter(function (d) { return d.vals.length >= 2; })[0];
    if (area) {
      var k = area.u || (/\b(inch|in|")\b/.test(t) ? IN : 1);
      p.area = [area.vals[0] * k, area.vals[1] * k, area.vals[2] ? area.vals[2] * k : null]; from.push("area");
    }
    if (/\bfluid ?nc\b/.test(t)) { p.post = "fluidnc"; from.push("post"); }
    else if (/\bgrbl\b/.test(t)) { p.post = "grbl"; from.push("post"); }
    else if (/\blinux ?cnc\b/.test(t)) { p.post = "linuxcnc"; from.push("post"); }
    if (/\b(inch|inches|imperial)\b/.test(t) && !area) { p.units = "in"; from.push("units"); }
    if (/\b(metric|millimet|mm)\b/.test(t) && !area) { p.units = "mm"; from.push("units"); }
    var rpm = /(\d{4,5})\s*(rpm)/.exec(t);
    if (rpm) { p.rpm = [0, +rpm[1]]; from.push("rpm"); }
    if (/\bvfd\b|\bspindle\b/.test(t)) { p.spindle = /\bvfd\b/.test(t) ? "vfd" : "pwm"; from.push("spindle"); }
    if (/\b(trim )?router\b|\bmakita\b|\bdewalt\b/.test(t) && !/\b(cnc|my) router\b/.test(t)) { p.spindle = "router"; from.push("spindle"); }
    if (/\b(touch ?plate|bitzero|bit zero|probe)\b/.test(t)) { p.probe = /\b(xyz|corner|bitzero|bit zero)\b/.test(t) ? "XYZ corner" : "Z"; from.push("probe"); }
    if (!m) {
      m = C.machines.byId(p.post === "fluidnc" ? "fluidnc" : p.post === "grbl" || p.area ? "grbl" : "sim");
      notes.push("I don't know that machine, so this starts from " + m.name);
    }
    return {kind: "machine", machine: m.id, name: m.name, params: p, from: from, notes: notes};
  }

  function parseOne(t, job) {
    var units = (job && job.units) || "mm";
    var ops = scoreOps(t), mach = C.machines.match(t);
    if (mach || (MACHINE_RE.test(t) && !ops.length) || (/\bset ?up\b/.test(t) && !(ops.length && ops[0].s >= 5)))
      return machineFill(t, units);
    if (!ops.length) return {kind: "unsure", choices: ["box.panels", "drill.points", "pocket.rect"], notes: []};
    var top = ops[0], close = ops.filter(function (o) { return o.s >= top.s - 1; });
    var f = new Filler(t, units, job);
    var stock = f.stockFrom();
    FILL[top.id](f, t);
    return {kind: "op", op: top.id, params: f.p, from: f.from, notes: f.notes, tool: f.tool, stock: stock,
            choices: close.length > 1 ? close.slice(0, 3).map(function (o) { return o.id; }) : [],
            sure: close.length === 1 && top.s >= 4};
  }

  // a whole request: split into steps ("make a box then drill 4 holes in the lid")
  function parse(text, job) {
    var t = clean(text);
    var parts = t.split(/\s*(?:\.\s+|;(?!\s*-?\d)|\bthen\b|\band then\b|\bafter that\b|\bnext\b|\balso\b)\s*/).map(function (s) { return " " + s.trim() + " "; })
      .filter(function (s) { return s.trim().length > 1; });
    if (!parts.length) return [];
    var out = [], ctx = Object.assign({}, job || {});
    parts.forEach(function (p) {
      var r = parseOne(p, ctx);
      r.text = p.trim();
      if (r.kind === "op" && r.stock) {   // a stock named in one step stays for the next
        if (r.stock.w) ctx.stock_w = r.stock.w;
        if (r.stock.d) ctx.stock_d = r.stock.d;
        if (r.stock.t) ctx.stock_t = r.stock.t;
      }
      out.push(r);
    });
    return out;
  }

  C.say = {parse: parse, clean: clean, dims: dimsIn, lengths: lengths, scoreOps: scoreOps, SCREWS: SCREWS};
})(CSL);
