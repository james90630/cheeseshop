// ---- Cheese Shop Lite: the everyday operations (ports of src/cheeseshop/ops/*.py) ----
(function (C) {
  "use strict";
  var T = C.Toolpath, ParamError = C.ParamError, pyG = C.pyG, rad = C.radians;

  // ------------------------------------------------------------ shared fields (ops/_common.py, _through.py)
  function depth(d) { return {depth: {type: "length", label: "Depth", "default": d, min: 0.001},
                              stepdown: {type: "length", label: "Max stepdown", "default": 1.5, min: 0.01}}; }
  function feeds(f, p) { return {feed: {type: "feed", label: "Feed", "default": f, min: 1},
                                 plunge: {type: "feed", label: "Plunge feed", "default": p, min: 1}}; }
  function stepover(d, mx) { return {stepover: {type: "percent", label: "Stepover", "default": d, min: 5, max: mx === undefined ? 90 : mx, help: "% of tool diameter"}}; }
  var DIRECTION = {direction: {type: "choice", label: "Cut direction", "default": "auto", options: ["auto", "climb", "conventional"], help: "auto = the Machine setting"}};
  var RAMP = {ramp_angle: {type: "angle", label: "Ramp angle", "default": 3, min: 0, max: 30, help: "slope for ramp and helix entries"}};
  var FINISH = {finish: {type: "length", label: "Finish allowance", "default": 0, min: 0, help: "0 = off. Roughs this far from the wall, then one light wall pass"}};
  function entry() { return {entry: {type: "choice", label: "Entry", "default": "auto", options: ["auto"].concat([].slice.call(arguments)),
                                     help: "auto = plunge only if the tool is center-cutting"}}; }
  var THRU = {
    through: {type: "bool", label: "Through stock", "default": false, help: "depth = the stock thickness + breakthrough"},
    breakthrough: {type: "length", label: "Breakthrough", "default": 0.5, min: 0, when: {through: [true]}, help: "how far past the stock bottom (into the spoilboard)"}
  };
  function hiddenWhenThrough(spec) { return Object.assign({}, spec, {when: {through: [false]}}); }
  function thruNote(p, ctx) { if (p.through) ctx.note("through stock: " + pyG(p.depth) + " deep (" + pyG(p.breakthrough) + " past the bottom)"); }
  function climb(p, ctx) { var d = p.direction === undefined ? "auto" : p.direction; return (d === "auto" ? ctx.direction : d) === "climb"; }
  function pickEntry(p, ctx, prefer, safe) {
    var e = p.entry === undefined ? "auto" : p.entry;
    if (e === "auto") e = prefer === "plunge" && !ctx.tool.center_cut ? safe : prefer;
    if (e === "plunge" && !ctx.tool.center_cut) ctx.warn("plunge entry with a tool marked not center-cutting");
    return e;
  }
  function M() { return Object.assign.apply(null, [{}].concat([].slice.call(arguments))); }
  function copysign(a, b) { a = Math.abs(a); return (b < 0 || (b === 0 && 1 / b < 0)) ? -a : a; }

  // ------------------------------------------------------------ Facing
  C.register({
    META: {id: "facing.zigzag", name: "Facing", category: "Facing", blurb: "Flatten the stock top over a rectangle",
           description: "Surface a rectangular area, starting and ending off the stock. Zig-zag cuts both ways (fastest). One-way cuts every row in the chosen direction and lifts to return (better finish)."},
    PARAMS: M({x: {type: "length", label: "Corner X", "default": 0}, y: {type: "length", label: "Corner Y", "default": 0},
               width: {type: "length", label: "Width (X)", "default": 100, min: 0.01}, length: {type: "length", label: "Length (Y)", "default": 60, min: 0}},
              depth(0.5), {pattern: {type: "choice", label: "Pattern", "default": "zigzag", options: ["zigzag", "one-way"]}},
              DIRECTION, stepover(60), feeds(1500, 400)),
    generate: function (p, ctx) {
      var tp = new T(), r = ctx.tool.radius, s = ctx.tool.diameter * p.stepover / 100;
      var xa = p.x - r - 1, xb = p.x + p.width + r + 1, L = p.length, n = L > 0 ? Math.ceil(L / s) + 1 : 1, ys = [];
      for (var k = 0; k < n; k++) ys.push(p.y + (n > 1 ? L * k / (n - 1) : 0));
      var oneWay = p.pattern === "one-way", xf = xa, xt = xb;
      if (oneWay && climb(p, ctx)) { xf = xb; xt = xa; }
      var lift = ctx.top + ctx.clearance;
      C.zLevels(ctx.top, p.depth, p.stepdown).forEach(function (z) {
        C.approach(tp, ctx, xf, ys[0], p.plunge);
        tp.feed(null, null, z, p.plunge);
        var left = true;
        ys.forEach(function (y, k) {
          if (oneWay) {
            if (k) { tp.rapid(null, null, lift); tp.rapid(xf, y); tp.feed(null, null, z, p.plunge); }
            tp.feed(xt, null, null, p.feed);
          } else {
            if (k) tp.feed(null, y, null, p.feed);
            tp.feed(left ? xt : xf, null, null, p.feed);
            left = !left;
          }
        });
      });
      return tp;
    }
  });

  // ------------------------------------------------------------ Drill holes
  var DRILL = M({points: {type: "points", label: "Hole locations", "default": "10,10; 50,10; 90,10", help: "x,y pairs separated by ; or new lines"}},
    THRU,
    {depth: hiddenWhenThrough({type: "length", label: "Total depth", "default": 10, min: 0.001, help: "full hole depth below the stock top; Peck depth is each bite"}),
     peck: {type: "length", label: "Peck depth", "default": 0, min: 0, help: "0 = no pecking"},
     retract: {type: "length", label: "Retract height", "default": 2, min: 0.1, help: "above stock top, between pecks"},
     dwell: {type: "time", label: "Dwell at bottom", "default": 0, min: 0},
     feed: {type: "feed", label: "Plunge feed", "default": 150, min: 1},
     travel: {type: "choice", label: "Travel between holes", "default": "safe Z", options: ["safe Z", "retract height"],
              help: "retract height is quicker - only if no clamps or screws stand above the work"},
     order: {type: "choice", label: "Drill order", "default": "shortest path", options: ["shortest path", "as listed"]}});
  function shortest(pts) {
    pts = pts.slice();
    if (pts.length < 3) return pts;
    var d = C.dist, left = pts.slice(), O = [0, 0];
    var minBy = function (arr, f) { var b = arr[0], bv = f(b); for (var i = 1; i < arr.length; i++) { var v = f(arr[i]); if (v < bv) { b = arr[i]; bv = v; } } return b; };
    var removeEq = function (arr, q) { for (var i = 0; i < arr.length; i++) if (arr[i][0] === q[0] && arr[i][1] === q[1]) { arr.splice(i, 1); return; } };
    var cur = minBy(left, function (q) { return d(q, O); }), tour = [cur];
    removeEq(left, cur);
    while (left.length) {
      var c0 = cur;
      cur = minBy(left, function (q) { return d(q, c0); });
      tour.push(cur); removeEq(left, cur);
    }
    if (tour.length <= 400) {
      var better = true;
      while (better) {
        better = false;
        for (var i = 1; i < tour.length - 1; i++) for (var j = i + 1; j < tour.length; j++) {
          var a = tour[i - 1], b = tour[i], c = tour[j], e = j + 1 < tour.length ? tour[j + 1] : null;
          var before = d(a, b) + (e ? d(c, e) : 0), after = d(a, c) + (e ? d(b, e) : 0);
          if (after < before - 1e-9) {
            var seg = tour.slice(i, j + 1).reverse();
            Array.prototype.splice.apply(tour, [i, j + 1 - i].concat(seg));
            better = true;
          }
        }
      }
    }
    return tour;
  }
  function drillAt(p, ctx, points) {
    thruNote(p, ctx);
    var tp = new T(), top = ctx.top, bottom = ctx.top - p.depth, rz = top + p.retract, low = p.travel === "retract height";
    tp.rapid(null, null, ctx.safe_z);
    points.forEach(function (pt, k) {
      tp.rapid(null, null, low && k ? rz : ctx.safe_z);
      tp.rapid(pt[0], pt[1]);
      tp.rapid(null, null, Math.min(rz, top + ctx.clearance));
      if (p.peck <= 0) tp.feed(null, null, bottom, p.feed);
      else {
        var cur = top;
        while (cur > bottom + 1e-9) {
          var tgt = Math.max(bottom, cur - p.peck);
          if (cur < top) tp.rapid(null, null, Math.min(rz, cur + 0.5));
          tp.feed(null, null, tgt, p.feed);
          cur = tgt;
          if (cur > bottom + 1e-9) tp.rapid(null, null, rz);
        }
      }
      tp.dwell(p.dwell);
      tp.rapid(null, null, rz);
    });
    tp.rapid(null, null, ctx.safe_z);
    return tp;
  }
  C.register({
    META: {id: "drill.points", name: "Drill holes", category: "Holes", blurb: "Drill at a list of points",
           description: "Straight or peck drilling at a list of points. Cycles are expanded into G0/G1, so it runs on GRBL too."},
    PARAMS: DRILL,
    generate: function (p, ctx) { return drillAt(p, ctx, p.order === "as listed" ? p.points : shortest(p.points)); }
  });

  // ------------------------------------------------------------ Drill grid
  function without(o, keys) { var r = {}; Object.keys(o).forEach(function (k) { if (keys.indexOf(k) < 0) r[k] = o[k]; }); return r; }
  function axis(lo, span, margin, step, centred) {
    var usable = span - 2 * margin;
    if (usable < -1e-9) throw ParamError("the margins are larger than the area");
    var n = Math.trunc(usable / step + 1e-9), start = lo + margin + (centred ? (usable - n * step) / 2 : 0), out = [];
    for (var k = 0; k <= n; k++) out.push(start + step * k);
    return out;
  }
  function serpentine(outer, inner) {
    var out = [];
    outer.forEach(function (a, k) { (k % 2 ? inner.slice().reverse() : inner).forEach(function (b) { out.push([a, b]); }); });
    return out;
  }
  C.register({
    META: {id: "drill.grid", name: "Drill grid", category: "Holes", blurb: "Holes in rows and columns",
           description: "Holes on a rectangular grid inside an area, drilled row by row (or column by column) in a serpentine so the tool never travels back across the work."},
    PARAMS: M({x: {type: "length", label: "Area corner X", "default": 0}, y: {type: "length", label: "Area corner Y", "default": 0},
               width: {type: "length", label: "Area width (X)", "default": 100, min: 0.01}, length: {type: "length", label: "Area length (Y)", "default": 100, min: 0.01},
               spacing_x: {type: "length", label: "Spacing X", "default": 20, min: 0.01}, spacing_y: {type: "length", label: "Spacing Y", "default": 20, min: 0.01},
               margin: {type: "length", label: "Edge margin", "default": 10, min: 0, help: "no hole centre closer than this to the area edge"},
               align: {type: "choice", label: "Grid", "default": "centred", options: ["centred", "from corner"], help: "centred spreads the leftover evenly on both sides"}},
              without(DRILL, ["points", "order"]),
              {route: {type: "choice", label: "Drill order", "default": "rows", options: ["rows", "columns", "shortest path"], help: "rows / columns = serpentine along X / along Y"}}),
    generate: function (p, ctx) {
      var c = p.align === "centred", xs = axis(p.x, p.width, p.margin, p.spacing_x, c), ys = axis(p.y, p.length, p.margin, p.spacing_y, c), pts;
      if (p.route === "columns") pts = serpentine(xs, ys);
      else {
        pts = serpentine(ys, xs).map(function (q) { return [q[1], q[0]]; });
        if (p.route === "shortest path") pts = shortest(pts);
      }
      return drillAt(p, ctx, pts);
    }
  });

  // ------------------------------------------------------------ Bolt circle
  C.register({
    META: {id: "drill.boltcircle", name: "Bolt circle", category: "Holes", blurb: "Evenly spaced holes on a circle",
           description: "Evenly spaced holes on a circle. First hole at the start angle (0 = +X, counterclockwise)."},
    PARAMS: M({cx: {type: "length", label: "Center X", "default": 50}, cy: {type: "length", label: "Center Y", "default": 50},
               circle: {type: "length", label: "Circle dia", "default": 60, min: 0.01},
               count: {type: "int", label: "Holes", "default": 6, min: 1, max: 360},
               start: {type: "angle", label: "Start angle", "default": 0},
               span: {type: "angle", label: "Span", "default": 360, min: 0.01, max: 360, help: "360 = full circle; less = holes from start to start+span"}},
              without(DRILL, ["points"])),
    generate: function (p, ctx) {
      var n = p.count, span = p.span, full = span >= 360 - 1e-9, steps = [];
      if (n === 1) steps = [0];
      else { var d = full ? span / n : span / (n - 1); for (var k = 0; k < n; k++) steps.push(d * k); }
      var R = p.circle / 2;
      var pts = steps.map(function (s) { return [p.cx + R * Math.cos(rad(p.start + s)), p.cy + R * Math.sin(rad(p.start + s))]; });
      return drillAt(p, ctx, p.order === "as listed" ? pts : shortest(pts));
    }
  });

  // ------------------------------------------------------------ Pocket: circle
  var PC = {
    META: {id: "pocket.circle", name: "Pocket: circle / bore", category: "Pockets", blurb: "Clear a round recess, or bore a hole",
           description: "Enters at the center, then clears out to the wall. Rings: separate circles. Spiral: one smooth continuous path. Works as a helical bore when the hole is close to tool size."},
    PARAMS: M({cx: {type: "length", label: "Center X", "default": 0}, cy: {type: "length", label: "Center Y", "default": 0},
               diameter: {type: "length", label: "Hole diameter", "default": 20, min: 0.01}},
              depth(5), {pattern: {type: "choice", label: "Pattern", "default": "spiral", options: ["rings", "spiral"]}},
              stepover(40, 90), feeds(800, 300), DIRECTION, entry("plunge", "helix"), RAMP, FINISH),
    generate: function (p, ctx) {
      var tp = new T(), r = ctx.tool.radius, Rw = p.diameter / 2 - r;
      if (Rw < -1e-9) throw ParamError("hole is smaller than the " + pyG(ctx.tool.diameter) + " tool", {bit_under: p.diameter});
      Rw = Math.max(Rw, 0);
      var fa = p.finish;
      if (fa >= Rw - 1e-9 && fa > 0) { ctx.warn(pyG(p.diameter) + " hole is too close to tool size for the finish allowance; cut in one pass"); fa = 0; }
      var R = Rw - fa, s = ctx.tool.diameter * p.stepover / 100, cw = !climb(p, ctx), cx = p.cx, cy = p.cy, f = p.feed, sweep = cw ? -360 : 360;
      var ent = pickEntry(p, ctx, "helix", "helix"), r0 = Math.min(R, r * 0.5);
      if (R < 1e-6) { if (ent !== "plunge") ctx.warn("hole equals tool size; plunging straight down"); ent = "plunge"; r0 = 0; }
      else if ((p.entry === undefined ? "auto" : p.entry) === "auto" && ent === "helix" && R < 0.25 * r) {
        if (ctx.tool.center_cut) ent = "plunge"; else ctx.warn("hole is close to tool size: slow helix (the tool can't plunge)");
      }
      if (ent === "plunge" && r0 > 0) r0 = Math.min(R, s / 2);
      C.approach(tp, ctx, cx + r0, cy, p.plunge);
      var zPrev = ctx.top;
      C.zLevels(ctx.top, p.depth, p.stepdown).forEach(function (z) {
        if (zPrev < ctx.top) C.relocate(tp, ctx, cx + r0, cy, zPrev, p.plunge);
        tp.feed(cx + r0, cy, null, f);
        if (ent === "helix") C.helixDown(tp, cx, cy, r0, zPrev, z, p.ramp_angle, cw, f);
        else { tp.feed(null, null, z, p.plunge); if (r0 > 0) C.fullCircle(tp, cx, cy, r0, cw, f); }
        if (R > r0 + 1e-9) {
          if (p.pattern === "rings") {
            var ri = r0;
            while (ri < R - 1e-9) { ri = Math.min(R, ri + s); tp.feed(cx + ri, cy, null, f); C.fullCircle(tp, cx, cy, ri, cw, f); }
          } else {
            var rc = r0, side = 1;
            while (rc < R - 1e-9) {
              var rn = Math.min(R, rc + s / 2);
              tp.arc(cx - side * rn, cy, -side * (rc + rn) / 2, 0, cw, f);
              rc = rn; side = -side;
            }
            C.arcByAngle(tp, cx, cy, R, side > 0 ? 0 : 180, sweep, f);
          }
        }
        zPrev = z;
      });
      if (fa > 0) {
        tp.rapid(null, null, ctx.top + ctx.clearance);
        tp.rapid(cx + Rw, cy);
        C.zLevels(ctx.top, p.depth, p.stepdown).forEach(function (z) { tp.feed(null, null, z, p.plunge); C.fullCircle(tp, cx, cy, Rw, cw, f); });
      }
      return tp;
    }
  };
  var PC_PATTERN = PC.PARAMS.pattern;
  C.register(PC);

  // ------------------------------------------------------------ Counterbore
  C.register({
    META: {id: "pocket.counterbore", name: "Counterbore", category: "Holes", blurb: "Screw-head recess plus through hole",
           description: "Counterbore plus through hole at each point, with one end mill. Defaults fit an M6 socket head cap screw. Both diameters must be larger than the tool."},
    PARAMS: M({points: {type: "points", label: "Hole centers", "default": "20,20; 60,20", help: "x,y pairs separated by ;"},
               cb_dia: {type: "length", label: "Counterbore dia", "default": 11, min: 0.01},
               cb_depth: {type: "length", label: "Counterbore depth", "default": 6.5, min: 0.001},
               hole_dia: {type: "length", label: "Hole dia", "default": 6.6, min: 0.01},
               hole_depth: {type: "length", label: "Total depth", "default": 15, min: 0.001, help: "from stock top"},
               stepdown: {type: "length", label: "Max stepdown", "default": 1.5, min: 0.01},
               pattern: PC_PATTERN},
              stepover(40, 90), feeds(600, 200), DIRECTION, entry("plunge", "helix"), RAMP, FINISH),
    generate: function (p, ctx) {
      if (p.hole_dia >= p.cb_dia) throw ParamError("hole must be smaller than the counterbore");
      if (p.hole_depth <= p.cb_depth) throw ParamError("total depth must be deeper than the counterbore");
      var common = {};
      ["stepdown", "pattern", "stepover", "feed", "plunge", "direction", "entry", "ramp_angle", "finish"].forEach(function (k) { common[k] = p[k]; });
      var tp = new T(), floor = ctx.with({top: ctx.top - p.cb_depth});
      p.points.forEach(function (pt) {
        tp.extend(PC.generate(M(common, {cx: pt[0], cy: pt[1], diameter: p.cb_dia, depth: p.cb_depth}), ctx));
        tp.extend(PC.generate(M(common, {cx: pt[0], cy: pt[1], diameter: p.hole_dia, depth: p.hole_depth - p.cb_depth}), floor));
        tp.rapid(null, null, ctx.safe_z);
      });
      return tp;
    }
  });

  // ------------------------------------------------------------ Pocket: rectangle
  var DOGBONE = {dogbone: {type: "choice", label: "Corners", "default": "round", options: ["round", "dogbone", "T-bone"],
                           help: "round = the bit's radius stays in inside corners; dogbone / T-bone = the bit runs into each corner so a square part fits"}};
  function bones(pts, wall, pocket, style, r) {
    if (style === "round") return pts;
    var across = (pocket[2] - pocket[0]) >= (pocket[3] - pocket[1]), out = [];
    var pairs = [[[wall[0], wall[1]], [pocket[0], pocket[1]]], [[wall[2], wall[1]], [pocket[2], pocket[1]]],
                 [[wall[2], wall[3]], [pocket[2], pocket[3]]], [[wall[0], wall[3]], [pocket[0], pocket[3]]]];
    pts.forEach(function (pt) {
      var x = pt[0], y = pt[1];
      out.push([x, y]);
      pairs.forEach(function (pr) {
        var vx = pr[0][0], vy = pr[0][1], cx = pr[1][0], cy = pr[1][1];
        var seen = out.slice(0, -1).some(function (q) { return q[0] === x && q[1] === y; });
        if (Math.abs(x - vx) < 1e-9 && Math.abs(y - vy) < 1e-9 && !seen) {
          var to;
          if (style === "dogbone") { var k = r / Math.sqrt(2); to = [cx + copysign(k, vx - cx), cy + copysign(k, vy - cy)]; }
          else if (across) to = [cx, vy];
          else to = [vx, cy];
          out.push(to, [x, y]);
        }
      });
    });
    return out;
  }
  C.register({
    META: {id: "pocket.rect", name: "Pocket: rectangle", category: "Pockets", blurb: "Clear a rectangular recess to a depth",
           description: "Clears a rectangle. Offset: closed loops from the center out. Spiral: one continuous path out. Zig-zag: back-and-forth rows, then a wall pass. Corners keep the tool radius."},
    PARAMS: M({x: {type: "length", label: "Corner X", "default": 0}, y: {type: "length", label: "Corner Y", "default": 0},
               width: {type: "length", label: "Width (X)", "default": 60, min: 0.01}, length: {type: "length", label: "Length (Y)", "default": 40, min: 0.01}},
              depth(5), {pattern: {type: "choice", label: "Pattern", "default": "offset", options: ["offset", "spiral", "zigzag"]}},
              stepover(45, 70), feeds(1000, 300), DIRECTION, entry("plunge", "ramp", "helix"), RAMP, FINISH, DOGBONE),
    generate: function (p, ctx) {
      var tp = new T(), r = ctx.tool.radius, s = ctx.tool.diameter * p.stepover / 100, fa = p.finish;
      var wx0 = p.x + r, wy0 = p.y + r, wx1 = p.x + p.width - r, wy1 = p.y + p.length - r;
      if (wx0 > wx1 + 1e-9 || wy0 > wy1 + 1e-9)
        throw ParamError("pocket is smaller than the " + pyG(ctx.tool.diameter) + " tool", {bit_under: Math.min(p.width, p.length)});
      var box = [p.x, p.y, p.x + p.width, p.y + p.length], wall = [wx0, wy0, wx1, wy1];
      var cx0 = wx0 + fa, cy0 = wy0 + fa, cx1 = wx1 - fa, cy1 = wy1 - fa;
      if (cx0 > cx1 + 1e-9 || cy0 > cy1 + 1e-9) throw ParamError("finish allowance is too big for this pocket", {set: {finish: 0}});
      var loops = [], k = 0;
      while (true) {
        var x0 = cx0 + k * s, y0 = cy0 + k * s, x1 = cx1 - k * s, y1 = cy1 - k * s;
        if (x0 > x1 + 1e-9 || y0 > y1 + 1e-9) break;
        loops.push([x0, y0, Math.max(x0, x1), Math.max(y0, y1)]);
        k++;
      }
      loops.reverse();
      var L0 = loops[0], a, b;
      if (L0[2] - L0[0] >= L0[3] - L0[1]) { var my = (L0[1] + L0[3]) / 2; a = [L0[0], my]; b = [L0[2], my]; }
      else { var mx = (L0[0] + L0[2]) / 2; a = [mx, L0[1]]; b = [mx, L0[3]]; }
      var ccw = climb(p, ctx), ent = pickEntry(p, ctx, "ramp", "ramp");
      var hc = [(cx0 + cx1) / 2, (cy0 + cy1) / 2], rh = Math.min(r * 0.5, (cx1 - cx0) / 2, (cy1 - cy0) / 2);
      if (ent === "helix" && rh < 0.1 * r) { ctx.warn("no room for a helix; ramping instead"); ent = "ramp"; }
      var start = ent === "helix" ? [hc[0] + rh, hc[1]] : a;
      C.approach(tp, ctx, start[0], start[1], p.plunge);
      var zPrev = ctx.top;
      var run = function (pts) { pts.forEach(function (q) { tp.feed(q[0], q[1], null, p.feed); }); };
      C.zLevels(ctx.top, p.depth, p.stepdown).forEach(function (z) {
        if (zPrev < ctx.top) C.relocate(tp, ctx, start[0], start[1], zPrev, p.plunge);
        if (ent === "helix") { tp.feed(start[0], start[1], null, p.feed); C.helixDown(tp, hc[0], hc[1], rh, zPrev, z, p.ramp_angle, !ccw, p.feed); }
        else if (ent === "ramp") { tp.feed(a[0], a[1], null, p.feed); C.rampEntry(tp, a, b, zPrev, z, p.ramp_angle, p.feed, p.plunge, ctx); tp.feed(b[0], b[1], null, p.feed); }
        else { tp.feed(a[0], a[1], null, p.feed); tp.feed(null, null, z, p.plunge); tp.feed(b[0], b[1], null, p.feed); }
        if (p.pattern === "zigzag") {
          var n = Math.max(1, Math.ceil((cy1 - cy0) / s - 1e-9)), fwd = true;
          for (var i = 0; i <= n; i++) {
            var y = cy0 + (cy1 - cy0) * i / n;
            tp.feed(fwd ? cx0 : cx1, y, null, p.feed); tp.feed(fwd ? cx1 : cx0, y, null, p.feed);
            fwd = !fwd;
          }
          var last = loops[loops.length - 1], wpts = C.rectCorners(last[0], last[1], last[2], last[3], ccw);
          if (fa <= 0) wpts = bones(wpts, wall, box, p.dogbone, r);
          run(wpts);
        } else {
          var lastI = loops.length - 1;
          loops.forEach(function (lp, i) {
            var pts = C.rectCorners(lp[0], lp[1], lp[2], lp[3], ccw);
            if (p.pattern === "spiral" && i < lastI) pts = pts.slice(0, -1);
            if (i === lastI && fa <= 0) pts = bones(pts, wall, box, p.dogbone, r);
            run(pts);
          });
        }
        zPrev = z;
      });
      if (fa > 0) {
        tp.rapid(null, null, ctx.top + ctx.clearance);
        tp.rapid(wx0, wy0);
        C.zLevels(ctx.top, p.depth, p.stepdown).forEach(function (z) {
          tp.feed(null, null, z, p.plunge);
          run(bones(C.rectCorners(wx0, wy0, wx1, wy1, ccw), wall, box, p.dogbone, r));
        });
      }
      return tp;
    }
  });

  // ------------------------------------------------------------ Rectangle cut-out (profile.rect)
  function tabSpans(E, n, half) {
    var spans = [];
    for (var i = 0; i < n; i++) {
      var t = E * (i + 1) / (n + 1), u = Math.max(0, t - half), v = Math.min(E, t + half);
      if (spans.length && u <= spans[spans.length - 1][1]) spans[spans.length - 1] = [spans[spans.length - 1][0], v];
      else spans.push([u, v]);
    }
    return spans;
  }
  C.register({
    META: {id: "profile.rect", name: "Rectangle profile (old)", title: "Rectangle cut-out", category: "Profiles", blurb: "Cut out (or around) a rectangle",
           description: "Cut around a rectangle: outside (part), inside (hole) or on the line. Optional holding tabs on the last passes, and a finishing pass."},
    PARAMS: M({x: {type: "length", label: "Corner X", "default": 0}, y: {type: "length", label: "Corner Y", "default": 0},
               width: {type: "length", label: "Width (X)", "default": 80, min: 0.01}, length: {type: "length", label: "Length (Y)", "default": 50, min: 0.01},
               side: {type: "choice", label: "Tool side", "default": "outside", options: ["outside", "inside", "on"]}},
              THRU, {depth: hiddenWhenThrough(depth(6).depth), stepdown: depth(6).stepdown},
              feeds(1000, 300), DIRECTION, entry("plunge", "ramp"),
              {ramp_angle: M(RAMP.ramp_angle, {"default": 5})}, FINISH,
              {tabs_per_side: {type: "int", label: "Tabs per side", "default": 0, min: 0, max: 10},
               tab_width: {type: "length", label: "Tab width", "default": 8, min: 0.1},
               tab_height: {type: "length", label: "Tab height", "default": 2, min: 0.1}}),
    generate: function (p, ctx) {
      thruNote(p, ctx);
      var tp = new T(), r = ctx.tool.radius, side = p.side, fa = p.finish;
      if (fa > 0 && side === "on") { ctx.warn("finish allowance needs an outside or inside profile; ignored"); fa = 0; }
      var sgn = {outside: 1, inside: -1, on: 0}[side], cl = climb(p, ctx), ccw = (side === "inside") === cl;
      var ent = pickEntry(p, ctx, "ramp", "ramp"), angle = ent === "ramp" ? p.ramp_angle : 0;
      var bottom = ctx.top - p.depth, tabZ = bottom + p.tab_height, tabs = p.tabs_per_side;
      if (tabs && p.tab_height >= p.depth) { ctx.warn("tab height is not less than depth; tabs ignored"); tabs = 0; }
      var half = p.tab_width / 2 + r, levels = C.zLevels(ctx.top, p.depth, p.stepdown);
      function at(a, b, E, d) { return [a[0] + (b[0] - a[0]) * d / E, a[1] + (b[1] - a[1]) * d / E]; }
      function contour(off, angle, first) {
        var x0 = p.x - off, y0 = p.y - off, x1 = p.x + p.width + off, y1 = p.y + p.length + off;
        if (x0 > x1 || y0 > y1) throw ParamError("opening is smaller than the " + pyG(ctx.tool.diameter) + " tool" + (fa ? " plus finish allowance" : ""));
        var pts = C.rectCorners(x0, y0, x1, y1, ccw), edges = [];
        for (var q = 0; q + 1 < pts.length; q++) {
          var a = pts[q], b = pts[q + 1], E = C.hypot(b[0] - a[0], b[1] - a[1]);
          edges.push([a, b, E, tabs && E > 0 ? tabSpans(E, tabs, half) : []]);
        }
        var e0 = edges[0], a0 = e0[0], b0 = e0[1], E0 = e0[2], spans0 = e0[3];
        if (first) C.approach(tp, ctx, a0[0], a0[1], p.plunge);
        else { tp.rapid(null, null, ctx.top + ctx.clearance); tp.rapid(a0[0], a0[1]); tp.feed(null, null, ctx.top, p.plunge); }
        var zPrev = ctx.top;
        levels.forEach(function (z) {
          var tabbed = tabs && z < tabZ - 1e-9, rampTo = b0;
          if (tabbed && spans0.length) rampTo = at(a0, b0, E0, spans0[0][0]);
          C.rampEntry(tp, a0, rampTo, zPrev, z, angle, p.feed, p.plunge, angle ? ctx : null);
          edges.forEach(function (ed) {
            var a = ed[0], b = ed[1], E = ed[2];
            if (tabbed) ed[3].forEach(function (sp) {
              var pu = at(a, b, E, sp[0]), pv = at(a, b, E, sp[1]);
              tp.feed(pu[0], pu[1], z, p.feed); tp.feed(null, null, tabZ, p.plunge);
              tp.feed(pv[0], pv[1], null, p.feed); tp.feed(null, null, z, p.plunge);
            });
            tp.feed(b[0], b[1], z, p.feed);
          });
          zPrev = z;
        });
      }
      var o = sgn * r;
      contour(o + sgn * fa, angle, true);
      if (fa > 0) contour(o, 0, false);
      return tp;
    }
  });

  // ------------------------------------------------------------ Slot
  C.register({
    META: {id: "slot.line", name: "Slot: straight", category: "Slots", blurb: "A tool-width slot from one point to another",
           description: "Tool center runs from start to end, back and forth for each depth pass. Slot width = tool diameter."},
    PARAMS: M({x0: {type: "length", label: "Start X", "default": 0}, y0: {type: "length", label: "Start Y", "default": 0},
               x1: {type: "length", label: "End X", "default": 50}, y1: {type: "length", label: "End Y", "default": 0}},
              depth(3), feeds(800, 250), entry("plunge", "ramp"), RAMP),
    generate: function (p, ctx) {
      var tp = new T(), cur = [p.x0, p.y0], other = [p.x1, p.y1], ent = pickEntry(p, ctx, "plunge", "ramp");
      C.approach(tp, ctx, cur[0], cur[1], p.plunge);
      var zPrev = ctx.top;
      C.zLevels(ctx.top, p.depth, p.stepdown).forEach(function (z) {
        if (ent === "ramp") C.rampEntry(tp, cur, other, zPrev, z, p.ramp_angle, p.feed, p.plunge, ctx);
        else tp.feed(null, null, z, p.plunge);
        tp.feed(other[0], other[1], null, p.feed);
        var t = cur; cur = other; other = t;
        zPrev = z;
      });
      return tp;
    }
  });

  // ------------------------------------------------------------ Groove: arc / circle
  C.register({
    META: {id: "path.arc", name: "Groove: arc / circle", category: "Slots", blurb: "The tool runs along an arc or full circle",
           description: "Tool center follows an arc. Angles: 0 = +X, positive sweep = counterclockwise. Sweep 360 cuts a full ring."},
    PARAMS: M({cx: {type: "length", label: "Center X", "default": 50}, cy: {type: "length", label: "Center Y", "default": 50},
               diameter: {type: "length", label: "Arc dia", "default": 40, min: 0.01, help: "of the tool center path"},
               start: {type: "angle", label: "Start angle", "default": 0},
               sweep: {type: "angle", label: "Sweep", "default": 90, min: -360, max: 360}},
              depth(2), feeds(800, 250), entry("plunge", "ramp")),
    generate: function (p, ctx) {
      var tp = new T(), R = p.diameter / 2, a0 = p.start, sw = p.sweep;
      if (Math.abs(sw) < 1e-9) return tp;
      var full = Math.abs(sw) >= 360 - 1e-9, ent = pickEntry(p, ctx, "plunge", "ramp");
      C.approach(tp, ctx, p.cx + R * Math.cos(rad(a0)), p.cy + R * Math.sin(rad(a0)), p.plunge);
      var cx = p.cx, cy = p.cy, f = p.feed, atStart = true;
      C.zLevels(ctx.top, p.depth, p.stepdown).forEach(function (z) {
        var here = atStart ? a0 : a0 + sw, sweep = atStart ? sw : -sw;
        if (ent === "ramp") {
          C.arcByAngle(tp, cx, cy, R, here, sweep, f, z);
          if (full) C.arcByAngle(tp, cx, cy, R, here, sweep, f);
          else { C.arcByAngle(tp, cx, cy, R, here + sweep, -sweep, f); return; }
        } else {
          tp.feed(null, null, z, p.plunge);
          C.arcByAngle(tp, cx, cy, R, here, sweep, f);
        }
        atStart = full || !atStart;
      });
      return tp;
    }
  });

  // ------------------------------------------------------------ Box panels (the 2-bit box generator, run in place)
  var WORD = /([A-Z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g;
  function engineCall(name, params) {
    if (typeof CSEngine === "undefined") throw ParamError("the " + name + " generator is not in this page");
    var r = JSON.parse(CSEngine.run(name, JSON.stringify(params)));
    if (!r.ok) throw ParamError(r.errors.join("; ") || name + " engine failed");
    return r;
  }
  function pick(r, key) {
    var files = r.files;
    if (key == null) { if (files.length !== 1) throw ParamError("expected one file, the generator made " + files.length); return files[0]; }
    for (var i = 0; i < files.length; i++) if (files[i].name.indexOf(key) >= 0) return files[i];
    throw ParamError("the generator made no '" + key + "' file with these settings (it made: " + (files.map(function (f) { return f.name; }).join(", ") || "nothing") + ")");
  }
  function toToolpath(text, ctx, dx, dy, safeAbove, scale) {
    var tp = new T(), g = 0, f = null, x = null, y = null, z = null, k = scale || 1;
    tp.rapid(null, null, ctx.safe_z);
    text.split(/\r\n|[\n\r]/).forEach(function (raw) {
      var line = raw.replace(/\(.*?\)|;.*$/g, "").trim().toUpperCase();
      if (!line) return;
      var w = {}, gs = [], m;
      WORD.lastIndex = 0;
      while ((m = WORD.exec(line))) { if (m[1] === "G") gs.push(parseFloat(m[2])); else w[m[1]] = parseFloat(m[2]); }
      gs.forEach(function (gv) {
        if (gv === 0 || gv === 1 || gv === 2 || gv === 3) g = gv;
        else if (gv === 20) throw ParamError("the generator wrote inches (G20); Cheese Shop expects mm from it");
      });
      var zRaw = w.Z;
      if (k !== 1) ["X", "Y", "Z", "I", "J", "F"].forEach(function (a) { if (a in w) w[a] = C.pyRound(w[a] * k, 6); });
      if ("F" in w) f = w.F;
      if (!("X" in w || "Y" in w || "Z" in w)) return;
      var nx = "X" in w ? w.X + dx : x, ny = "Y" in w ? w.Y + dy : y, nz = "Z" in w ? w.Z + ctx.top : z;
      if (g === 0) {
        if (safeAbove != null && "Z" in w && zRaw >= safeAbove - 1e-9) nz = ctx.safe_z;
        tp.rapid(nx, ny, nz);
      } else if (g === 1) tp.feed(nx, ny, nz, f || 100);
      else {
        if (!("I" in w) && !("J" in w)) throw ParamError("arc without I/J in generated G-code");
        tp.arc(nx, ny, "I" in w ? w.I : 0, "J" in w ? w.J : 0, g === 2, f || 100, nz);
      }
      x = nx; y = ny; z = nz;
    });
    tp.rapid(null, null, ctx.safe_z);
    return tp;
  }
  function engineFinish(r, ctx, file, dx, dy, safeAbove, scale) {
    (r.warnings || []).forEach(function (w) { ctx.warn(w); });
    var tp = toToolpath(file.text, ctx, dx, dy, safeAbove, scale);
    if (r.notes) {
      var t = r.notes.replace(/[()\n]+/g, " ").trim();
      tp.moves.unshift({kind: "comment", text: t.slice(0, 240)});
      ctx.note(t.slice(0, 400));
    }
    return tp;
  }
  function reverseLoops(tp, plunge, top) {
    var out = [], pos = [null, null, null], lap = [], p0 = null, travel = 0;
    function flush() { lap.forEach(function (e) { out.push(e[2]); }); }
    tp.moves.forEach(function (m) {
      if (m.kind !== "rapid" && m.kind !== "feed") {
        flush(); lap = []; p0 = null; travel = 0; out.push(m);
        if (m.kind === "arc") pos = [m.x, m.y, m.z != null ? m.z : pos[2]];
        return;
      }
      var a = pos.slice(), b = [m.x == null ? pos[0] : m.x, m.y == null ? pos[1] : m.y, m.z == null ? pos[2] : m.z];
      pos = b.slice();
      var anyNull = a[0] === null || a[1] === null || a[2] === null;
      var movedXY = !anyNull && (Math.abs(a[0] - b[0]) > 1e-9 || Math.abs(a[1] - b[1]) > 1e-9);
      if (anyNull || (m.kind === "rapid" && (b[2] > top + 1e-6 || (movedXY && travel === 0)))) {
        flush(); out.push(m); lap = []; p0 = null; travel = 0; return;
      }
      if (p0 === null || (travel === 0 && !movedXY)) { flush(); out.push(m); lap = []; p0 = b; travel = 0; return; }
      lap.push([a, b, m]);
      travel += C.hypot(b[0] - a[0], b[1] - a[1]);
      if (travel > 1e-6 && Math.abs(b[0] - p0[0]) < 1e-6 && Math.abs(b[1] - p0[1]) < 1e-6 && Math.abs(b[2] - p0[2]) < 1e-6) {
        for (var i = lap.length - 1; i >= 0; i--) {
          var a2 = lap[i][0], b2 = lap[i][1], m2 = lap[i][2];
          if (m2.kind === "rapid" && a2[2] < b2[2] - 1e-9) out.push(C.Feed(a2[0], a2[1], a2[2], plunge));
          else if (m2.kind === "rapid") out.push(C.Rapid(a2[0], a2[1], a2[2]));
          else out.push(C.Feed(a2[0], a2[1], a2[2], m2.f));
        }
        lap = []; p0 = b; travel = 0;
      }
    });
    flush();
    tp.moves = out;
    return tp;
  }
  var PANELS = ["top", "bottom", "front", "back", "left", "right"];
  var BOX = {
    x: {type: "length", label: "Sheet corner X", "default": 0}, y: {type: "length", label: "Sheet corner Y", "default": 0},
    cut: {type: "choice", label: "This step cuts", "default": "everything", options: ["everything", "rabbets (bit 1)", "profiles (bit 2)"],
          help: "everything = this step's bit does rabbets and profiles"},
    stockW: {type: "length", label: "Sheet width (X)", "default": 700, min: 1}, stockH: {type: "length", label: "Sheet depth (Y)", "default": 600, min: 1},
    stockT: {type: "length", label: "Sheet thickness", "default": 12, min: 0.5, stock: true},
    boxL: {type: "length", label: "Box length", "default": 300, min: 1, help: "outside"},
    boxW: {type: "length", label: "Box width", "default": 200, min: 1}, boxH: {type: "length", label: "Box height", "default": 150, min: 1}
  };
  PANELS.forEach(function (k) { BOX["chk_" + k] = {type: "bool", label: "Cut " + k, "default": true}; });
  Object.assign(BOX, {
    margin: {type: "length", label: "Edge margin", "default": 5, min: 0}, gap: {type: "length", label: "Part spacing", "default": 6, min: 2},
    rotateOn: {type: "bool", label: "Allow rotation", "default": true}, rabbetOn: {type: "bool", label: "Rabbet joints", "default": true, help: "off = butt joints"},
    rabbetWidth: {type: "length", label: "Rabbet width", "default": 12, min: 0.1, help: "at least the sheet thickness"},
    rbStepover: {type: "percent", label: "Rabbet stepover", "default": 55, min: 10, max: 90},
    finOn: {type: "bool", label: "Shoulder finish pass", "default": true}, finAllow: {type: "length", label: "Finish allowance", "default": 0.3, min: 0.05},
    finPass: {type: "length", label: "Finish depth per pass", "default": 3, min: 0.05},
    tabsOn: {type: "bool", label: "Holding tabs", "default": true}, tabWidth: {type: "length", label: "Tab length", "default": 6, min: 0.1},
    tabHeight: {type: "length", label: "Tab height", "default": 1.5, min: 0.1},
    profileBit: {type: "length", label: "Profile bit Ø", "default": 3.175, min: 0.1, help: "planned for by a rabbets step; a profiles step uses its own tool"},
    rabbetBit: {type: "length", label: "Rabbet bit Ø", "default": 6.35, min: 0.1, help: "planned for by a profiles step; a rabbets step uses its own tool"},
    passDepth: {type: "length", label: "Profile depth per pass", "default": 1, min: 0.05},
    rbPassDepth: {type: "length", label: "Rabbet depth per pass", "default": 1, min: 0.05},
    cutThrough: {type: "length", label: "Cut-through", "default": 0.2, min: 0, max: 2}
  }, DIRECTION, {
    feed: {type: "feed", label: "Profile feed", "default": 600, min: 1}, plunge: {type: "feed", label: "Profile plunge", "default": 200, min: 1},
    rbFeed: {type: "feed", label: "Rabbet feed", "default": 800, min: 1}, rbPlunge: {type: "feed", label: "Rabbet plunge", "default": 200, min: 1}
  });
  var RB = {rabbetOn: [true]};
  var WHEN = {rabbetWidth: RB, rbStepover: RB, finOn: RB, finAllow: {finOn: [true]}, finPass: {finOn: [true]}, rbPassDepth: RB, rbFeed: RB, rbPlunge: RB,
              tabWidth: {tabsOn: [true]}, tabHeight: {tabsOn: [true]}, profileBit: {cut: ["rabbets (bit 1)"]}, rabbetBit: {cut: ["profiles (bit 2)"]}};
  Object.keys(WHEN).forEach(function (k) { BOX[k].when = WHEN[k]; });
  var BOXMOD = {
    META: {id: "box.panels", name: "Box panels", category: "Projects", blurb: "Six box panels nested on one sheet",
           description: "The six panels of a box (outside size), nested on a sheet: rabbet or butt joints, holding tabs, profile cut to the exact finished size."},
    THICKNESS: "stockT",
    PARAMS: BOX,
    generate: function (p, ctx) {
      var d = ctx.tool.diameter, q = {}, skip = ["x", "y", "cut", "profileBit", "rabbetBit", "plunge", "direction", "place", "place_x", "place_y"];
      Object.keys(BOXMOD.PARAMS).forEach(function (k) { if (skip.indexOf(k) < 0) q[k] = p[k]; });
      Object.assign(q, {plungeFeed: p.plunge, spindle: ctx.tool.rpm, rbSpindle: ctx.tool.rpm});
      var cut = p.cut, key;
      if (cut !== "everything" && !p.rabbetOn) throw ParamError("rabbets are off, so there is one file only: set 'This step cuts' to everything");
      if (cut === "everything") { Object.assign(q, {toolDia: d, rbToolOn: false, rbToolDia: d}); key = null; }
      else if (cut.indexOf("rabbets") === 0) { Object.assign(q, {toolDia: p.profileBit, rbToolOn: true, rbToolDia: d}); key = "_1_rabbets"; }
      else { Object.assign(q, {toolDia: d, rbToolOn: true, rbToolDia: p.rabbetBit}); key = "_2_profile"; }
      // The box generator works in mm. The Python op hands it inch numbers as they are, so an inch
      // box fails there; Lite turns them into mm for the generator and the result back into inches.
      var inch = ctx.units === "in";
      if (inch) Object.keys(q).forEach(function (k2) {
        var t = (BOX[k2] || {}).type;
        if (t === "length" || t === "feed" || ["plungeFeed", "toolDia", "rbToolDia"].indexOf(k2) >= 0) q[k2] = C.pyRound(q[k2] * 25.4, 4);
      });
      var r = engineCall("boxpanels", q);
      if (key && r.files.length === 1) {
        if (key === "_1_rabbets") throw ParamError("none of the panels picked has a rabbet - this step has nothing to cut");
        key = null;
      }
      var tp = engineFinish(r, ctx, pick(r, key), p.x, p.y, 5, inch ? 1 / 25.4 : 1);
      return climb(p, ctx) ? tp : reverseLoops(tp, p.plunge, ctx.top);
    }
  };
  C.register(BOXMOD);
})(CSL);
