// ---- Cheese Shop Lite: jobs (core/job.py, ops/__init__.py, api.run_job) ----
(function (C) {
  "use strict";
  var pyFixed = C.pyFixed, pyG = C.pyG, ParamError = C.ParamError, JobError = C.JobError, Toolpath = C.Toolpath;

  // -------------------------------------------------------------- every op gets Origin and copies
  var ANCHORS = ["as set", "centre", "bottom-left", "bottom-right", "top-left", "top-right",
                 "bottom-centre", "top-centre", "left-centre", "right-centre"];
  var PLACED = {when: {place: ANCHORS.slice(1)}};
  var PLACE = {
    place: {type: "choice", label: "Origin", "default": "as set", options: ANCHORS,
            help: "as set = where the fields below put it; otherwise that point of the cut's outline goes to Place X/Y"},
    place_x: Object.assign({type: "length", label: "Place X", "default": 0}, PLACED),
    place_y: Object.assign({type: "length", label: "Place Y", "default": 0}, PLACED)
  };
  var COPIES = {
    copies_x: {type: "int", label: "Copies across (X)", "default": 1, min: 1, max: 100, help: "the step repeated side by side"},
    copies_y: {type: "int", label: "Copies up (Y)", "default": 1, min: 1, max: 100},
    copy_gap: {type: "length", label: "Gap between copies", "default": 5, min: 0, help: "between the cuts of neighbouring copies (bit width included)"},
    fill: {type: "bool", label: "Fill the stock", "default": false,
           help: "as many copies as fit on the stock from where this one is; put it in a corner with Origin"},
    fill_mode: {type: "choice", label: "Fill with", "default": "boxes", when: {fill: [true]},
                options: ["boxes", "tight", "tight, may turn 90°"],
                help: "boxes: a plain grid (tight packing is in the full Cheese Shop)"}
  };
  var ADVANCED = ("feed plunge direction stepdown stepover entry ramp_angle breakthrough finish pattern peck retract dwell travel " +
                  "order route tab_width tab_height tabWidth tabHeight passDepth gap rotateOn").split(" ");
  function advanced(key, spec) {
    if ("adv" in spec) return spec;
    if (PLACE[key] || COPIES[key] || (ADVANCED.indexOf(key) >= 0 && (key !== "direction" || spec.label === "Cut direction")))
      return Object.assign({}, spec, {adv: true});
    return spec;
  }
  function toolFeed(key, spec) {
    if (spec.type === "feed" && (key === "feed" || key === "plunge"))
      return Object.assign({}, spec, {"default": 0, min: 0, tool_feed: true, help: (spec.help ? spec.help + "; " : "") + "0 = the tool's"});
    return spec;
  }
  function register(mod) {   // as ops/__init__.py: Origin first, the op's own (tool feeds), then copies
    var P = {}, k;
    for (k in PLACE) P[k] = PLACE[k];
    for (k in mod.PARAMS) P[k] = toolFeed(k, mod.PARAMS[k]);
    for (k in COPIES) P[k] = COPIES[k];
    for (k in P) P[k] = advanced(k, P[k]);
    mod.PARAMS = P;
    C.ops[mod.META.id] = mod;
  }
  function getOp(id) {
    if (!C.ops[id]) throw new Error("unknown operation '" + id + "'");
    return C.ops[id];
  }

  var BIT_TYPES = ["flat", "ball", "vbit", "drill"];
  var BITS = {"path.arc": ["flat", "ball", "vbit"], "slot.line": ["flat", "ball", "vbit"],
              "drill.points": ["flat", "drill"], "drill.grid": ["flat", "drill"], "drill.boltcircle": ["flat", "drill"]};
  var BIT_NAME = {flat: "flat end mill", ball: "ball nose", vbit: "V-bit", drill: "drill"};

  function toolsFrom(job) {
    var tools = {}, src = job.tools || {}, keys = Object.keys(src);
    keys.forEach(function (k) {
      var t = src[k], n = parseInt(k, 10), kind = String(t.type === undefined ? "flat" : t.type);
      if (BIT_TYPES.indexOf(kind) < 0) throw JobError("tool T" + n + ": type '" + kind + "' must be one of " + BIT_TYPES.join(", "));
      var cc = t.center_cut === undefined ? true : t.center_cut;
      var tool = {number: n, name: String(t.name === undefined ? "T" + n : t.name),
                  diameter: C.pyFloat(t.diameter === undefined ? 6 : t.diameter), rpm: C.pyFloat(t.rpm === undefined ? 18000 : t.rpm),
                  center_cut: [false, "false", 0, "0"].indexOf(cc) < 0, kind: kind, angle: C.pyFloat(t.angle || 0),
                  feed: C.pyFloat(t.feed || 1000), plunge: C.pyFloat(t.plunge || 300)};
      tool.radius = tool.diameter / 2;
      if (tool.diameter <= 0) throw JobError("tool T" + n + ": diameter must be greater than 0");
      if (kind === "vbit" && !(0 < tool.angle && tool.angle < 180)) throw JobError("tool T" + n + ": a V-bit needs its included angle (e.g. 60 or 90)");
      tools[n] = tool;
    });
    if (!keys.length) throw JobError("the job has no tools");
    return tools;
  }

  function anchor(box, where) {
    var fx = where.indexOf("left") >= 0 ? 0 : where.indexOf("right") >= 0 ? 1 : 0.5;
    var fy = where.indexOf("bottom") >= 0 ? 0 : where.indexOf("top") >= 0 ? 1 : 0.5;
    return [box[0] + (box[2] - box[0]) * fx, box[1] + (box[3] - box[1]) * fy];
  }
  function shift(tp, dx, dy) {
    if (Math.abs(dx) < 1e-12 && Math.abs(dy) < 1e-12) return;
    tp.moves = tp.moves.map(function (m) {
      if (m.kind !== "rapid" && m.kind !== "feed" && m.kind !== "arc") return m;
      var c = Object.assign({}, m);
      c.x = m.x == null ? null : m.x + dx; c.y = m.y == null ? null : m.y + dy;
      return c;
    });
    if (tp.x !== null) { tp.x += dx; tp.y += dy; }
  }
  function replicate(sub, nx, ny, px, py, safeZ) {
    var out = new Toolpath();
    for (var j = 0; j < ny; j++) {
      for (var q = 0; q < nx; q++) {
        var i = j % 2 === 0 ? q : nx - 1 - q, c = new Toolpath();
        c.moves = sub.moves.slice(); c.x = sub.x; c.y = sub.y; c.z = sub.z;
        shift(c, i * px, j * py);
        if (out.moves.length) out.rapid(null, null, safeZ);
        out.extend(c);
      }
    }
    return out;
  }

  var CELL = 2.0, MAX_DILATE = 3;
  function pmod(a, m) { return ((a % m) + m) % m; }
  function arcSamples(x, y, m, step) {
    var cx = x + m.i, cy = y + m.j, r = C.hypot(m.i, m.j), a0 = Math.atan2(y - cy, x - cx), a1 = Math.atan2(m.y - cy, m.x - cx);
    var sweep = m.cw ? -pmod(a0 - a1, 2 * Math.PI) : pmod(a1 - a0, 2 * Math.PI);
    if (Math.abs(sweep) < 1e-9) sweep = m.cw ? -2 * Math.PI : 2 * Math.PI;
    var n = Math.max(2, Math.ceil(Math.abs(sweep) * r / step)), out = [];
    for (var k = 0; k <= n; k++) out.push([cx + r * Math.cos(a0 + sweep * k / n), cy + r * Math.sin(a0 + sweep * k / n)]);
    return out;
  }
  function cutCells(tp, top, radius, cell) {
    var centres = new Set(), x = null, y = null, z = null, tol = 0.05 * cell / CELL;
    var add = function (px, py) { centres.add(Math.floor(px / cell) + "," + Math.floor(py / cell)); };
    tp.moves.forEach(function (m) {
      if (m.kind !== "rapid" && m.kind !== "feed" && m.kind !== "arc") return;
      var nx = m.x == null ? x : m.x, ny = m.y == null ? y : m.y, nz = m.z == null ? z : m.z;
      if (m.kind !== "rapid" && x !== null && y !== null && nx !== null && ny !== null && nz !== null && Math.min(z !== null ? z : nz, nz) < top - tol) {
        if (m.kind === "arc") arcSamples(x, y, m, cell * 0.5).forEach(function (p) { add(p[0], p[1]); });
        else {
          var n = Math.max(1, Math.trunc(Math.max(Math.abs(nx - x), Math.abs(ny - y)) / cell));
          for (var k = 0; k <= n; k++) add(x + (nx - x) * k / n, y + (ny - y) * k / n);
        }
      }
      x = nx; y = ny; z = nz;
    });
    var rc = radius > 0 ? Math.min(MAX_DILATE, radius / cell) : 0;
    if (rc < 0.5) return centres;
    var R = Math.trunc(rc), out = new Set();
    centres.forEach(function (s) {
      var p = s.split(","), cx = +p[0], cy = +p[1];
      for (var i = -R; i <= R; i++) for (var j = -R; j <= R; j++) if (i * i + j * j <= rc * rc) out.add((cx + i) + "," + (cy + j));
    });
    return out;
  }
  function cutBox(tp, r) {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, x = null, y = null;
    tp.moves.forEach(function (m) {
      var k = m.kind;
      if (k !== "rapid" && k !== "feed" && k !== "arc") return;
      var nx = m.x == null ? x : m.x, ny = m.y == null ? y : m.y;
      if (k !== "rapid" && x !== null && y !== null && nx !== null && ny !== null) {
        if (k === "arc") {
          var cx = x + m.i, cy = y + m.j, rr = Math.pow(m.i * m.i + m.j * m.j, 0.5);
          x0 = Math.min(x0, cx - rr); x1 = Math.max(x1, cx + rr); y0 = Math.min(y0, cy - rr); y1 = Math.max(y1, cy + rr);
        }
        [[x, y], [nx, ny]].forEach(function (p) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); });
      }
      x = nx; y = ny;
    });
    return x0 === Infinity ? null : [x0 - r, y0 - r, x1 + r, y1 + r];
  }

  function num(v, d) { return v === undefined || v === null ? d : C.pyFloat(v); }
  function orNum(v, d) { return v ? C.pyFloat(v) : d; }   // float(job.get(k) or d)

  function build(job) {
    try { C.checkJob(job); } catch (e) { throw JobError(e.message); }
    var units = job.units || "mm", safeZ = num(job.safe_z, 5), clearance = num(job.clearance, 1), spinup = num(job.spinup, 2);
    var direction = job.direction || "climb";
    if (direction !== "climb" && direction !== "conventional") throw JobError("cut direction '" + direction + "' must be climb or conventional");
    var tools = toolsFrom(job), warnings = [];
    if (job.arc_fit || (job.slot_feed && C.pyFloat(job.slot_feed) < 100))
      warnings.push("arc fitting and full-width feed easing are in the full Cheese Shop only; left off here");
    var tp = new Toolpath();
    tp.rapid(null, null, safeZ);
    var S = {cur: null, areas: [], notes: [], occupied: [], spans: [], warnings: warnings, tp: tp, tools: tools, units: units,
             safeZ: safeZ, clearance: clearance, direction: direction, spinup: spinup,
             stockT: orNum(job.stock_t, 0), stockWD: [orNum(job.stock_w, 0), orNum(job.stock_d, 0)]};
    var all = job.steps || [], steps = all.filter(function (s) { return s.enabled === undefined ? true : s.enabled; });
    if (!steps.length) throw JobError("add an operation to generate G-code");
    var errors = [];
    all.forEach(function (step, n) {
      var idx = n + 1;
      if (!(step.enabled === undefined ? true : step.enabled)) return;
      var mod;
      try { mod = getOp(step.op); } catch (e) {
        errors.push({step: idx, name: String(step.op), error: "step " + idx + ": " + e.message, fix: null});
        return;
      }
      var label = "step " + idx + " (" + mod.META.name + ")";
      try { S.cur = doStep(mod, step, idx, label, S); }
      catch (e) {
        if (e.name === "JobError" || !(e instanceof Error)) throw e;
        errors.push({step: idx, name: mod.META.name, error: label + ": " + e.message, fix: e.fix || null});
        tp.comment(idx + ": " + mod.META.name + " LEFT OUT - " + e.message);
      }
    });
    if (errors.length === steps.length) throw JobError(errors[0].error, errors[0].fix, errors[0].step);
    finish(job, tp, S, errors);
    return {tp: tp, warnings: warnings};
  }

  function doStep(mod, step, idx, label, S) {
    var tools = S.tools, tp = S.tp, tn = parseInt(step.tool === undefined ? 1 : step.tool, 10);
    if (!tools[tn]) throw ParamError("tool T" + tn + " is not in the tool table", {tool: Math.min.apply(null, Object.keys(tools).map(Number))});
    var tool = tools[tn], params = C.validate(mod.PARAMS, step.params, S.units);
    Object.keys(mod.PARAMS).forEach(function (k) {
      var spec = mod.PARAMS[k];
      if (spec.type === "feed" && spec.tool_feed && params[k] === 0)
        params[k] = (spec.label || "").toLowerCase().indexOf("plunge") >= 0 ? tool.plunge : tool.feed;
    });
    if (S.stockT > 0 && mod.THICKNESS) params[mod.THICKNESS] = S.stockT;
    if (params.through) {
      if (S.stockT <= 0) throw ParamError("Through stock needs the stock thickness: set it in the Stock step", {"goto": "stock"});
      params.depth = S.stockT + params.breakthrough;
    }
    var ctx = new C.Ctx({tool: tool, units: S.units, safe_z: S.safeZ, clearance: S.clearance, direction: S.direction, prev: S.areas.slice()});
    var sub = mod.generate(params, ctx);
    var mx = 0, my = 0;
    if ((params.place || "as set") !== "as set") {
      var b0 = cutBox(sub, tool.radius);
      if (b0) {
        var a = anchor(b0, params.place);
        mx = params.place_x - a[0]; my = params.place_y - a[1];
        shift(sub, mx, my);
      }
    }
    var nx = params.copies_x === undefined ? 1 : params.copies_x, ny = params.copies_y === undefined ? 1 : params.copies_y;
    if (params.fill || nx * ny > 1) {
      var box = cutBox(sub, tool.radius);
      if (box) {
        var gap = params.copy_gap || 0, bw = box[2] - box[0] + gap, bh = box[3] - box[1] + gap;
        if (params.fill) {
          var sw = S.stockWD[0], sd = S.stockWD[1];
          if (!(sw > 0 && sd > 0)) throw ParamError("Fill the stock needs the stock width and depth: set them in the Stock step", {"goto": "stock"});
          if ((params.fill_mode || "boxes") !== "boxes") throw ParamError("tight filling is in the full Cheese Shop: set Fill with to boxes, or open the job there");
          nx = Math.max(1, Math.trunc(Math.floor((sw - box[0] + gap + 1e-6) / bw)));
          ny = Math.max(1, Math.trunc(Math.floor((sd - box[1] + gap + 1e-6) / bh)));
        }
        if (nx * ny > 1) {
          sub = replicate(sub, nx, ny, bw, bh, S.safeZ);
          ctx.note(nx * ny + " copies (" + nx + " x " + ny + "), " + pyG(bw) + " x " + pyG(bh) + " apart");
        }
      }
    }
    var problems = C.validateMoves(sub.moves, S.units === "mm" ? 1 : 25.4);
    if (problems.length) {
      var more = problems.length > 1 ? " (and " + (problems.length - 1) + " more)" : "";
      throw ParamError("the toolpath it made can't be cut safely: " + problems[0].msg + more);
    }
    var cells = cutCells(sub, ctx.top, tool.radius, S.units === "mm" ? CELL : CELL / 25.4), cbox = cutBox(sub, tool.radius);
    var cur = S.cur;
    if (tn !== cur) {
      if (cur !== null) tp.spindle(0);
      tp.rapid(null, null, S.safeZ);
      tp.tool_change(tool.number, tool.name, tool.diameter, cur === null, tool.kind, tool.angle);
      tp.spindle(tool.rpm);
      tp.dwell(S.spinup);
      cur = tn;
    }
    var i0 = tp.moves.length;
    tp.comment(idx + ": " + mod.META.name + " with T" + tn);
    var ok = BITS[mod.META.id] || ["flat"];
    if (ok.indexOf(tool.kind) < 0)
      S.warnings.push(label + ": T" + tn + " is a " + BIT_NAME[tool.kind] + "; this operation expects a " +
                      ok.slice().sort().map(function (b) { return BIT_NAME[b]; }).join(" or "));
    S.occupied.forEach(function (o) {
      if (o[0] === mod.META.id) return;
      var both = 0; cells.forEach(function (c) { if (o[2].has(c)) both++; });
      var small = Math.min(cells.size, o[2].size);
      if ((both > 20 && both > 0.02 * small) || (both >= 3 && both >= 0.5 * small))
        S.warnings.push(label + " cuts where " + o[1] + " already cut (about " + pyFixed(both * CELL * CELL, 0) + " mm²) - check the positions if that isn't meant");
    });
    S.occupied.push([mod.META.id, label, cells]);
    tp.extend(sub);
    tp.rapid(null, null, S.safeZ);
    S.spans.push({step: idx, i0: i0, i1: tp.moves.length});
    if (cbox) S.areas.push({step: idx, name: mod.META.name, box: cbox});
    ctx.warnings.forEach(function (w) { S.warnings.push(label + ": " + w); });
    ctx.notes.forEach(function (n) { S.notes.push(idx + ": " + n); });
    return cur;
  }

  function finish(job, tp, S, errors) {
    tp.spindle(0);
    var problems = C.validateMoves(tp.moves, (job.units || "mm") === "mm" ? 1 : 25.4, true);
    if (problems.length) throw JobError("internal check failed: " + problems[0].msg);
    var zero = job.zero || "front-left", sw = orNum(job.stock_w, 0), sd = orNum(job.stock_d, 0), zx = 0, zy = 0;
    if (zero !== "front-left") {
      if (!(sw > 0 && sd > 0)) throw JobError("work zero '" + zero + "' needs the stock width and depth (Stock step)", {"goto": "stock"});
      var a = anchor([0, 0, sw, sd], {centre: "centre", "back-left": "top-left", "front-right": "bottom-right", "back-right": "top-right"}[zero]);
      zx = a[0]; zy = a[1];
      shift(tp, -zx, -zy);
    }
    tp.step_errors = errors;
    tp.step_boxes = S.areas.map(function (a) { return {step: a.step, box: [a.box[0] - zx, a.box[1] - zy, a.box[2] - zx, a.box[3] - zy]}; });
    tp.notes = S.notes;
    tp.spans = S.spans;
  }

  // -------------------------------------------------------------- api.run_job
  function corner(job) {
    var sw = orNum(job.stock_w, 0), sd = orNum(job.stock_d, 0), zero = job.zero || "front-left";
    var zx = zero === "centre" ? sw / 2 : /right$/.test(zero) ? sw : 0, zy = zero === "centre" ? sd / 2 : /^back/.test(zero) ? sd : 0;
    return [-zx, -zy];
  }
  function analyze(tp, rapidRate) {   // bounds, cut bounds and time (the preview's numbers)
    var x = null, y = null, z = null, t = 0, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    var clo = [Infinity, Infinity, Infinity], chi = [-Infinity, -Infinity, -Infinity], stepT = {}, mark = {}, cur = null, end = -1;
    (tp.spans || []).forEach(function (s) { mark[s.i0] = s; });
    tp.moves.forEach(function (m, i) {
      if (mark[i]) { cur = mark[i].step; end = mark[i].i1; stepT[cur] = 0; }
      var dt = 0;
      if (m.kind === "rapid" || m.kind === "feed" || m.kind === "arc") {
        var nx = m.x == null ? x : m.x, ny = m.y == null ? y : m.y, nz = m.z == null ? z : m.z;
        if (x !== null && y !== null && z !== null && nx !== null && ny !== null && nz !== null) {
          var d = Math.sqrt((nx - x) * (nx - x) + (ny - y) * (ny - y) + (nz - z) * (nz - z));
          if (m.kind === "arc") d = Math.max(d, Math.sqrt(m.i * m.i + m.j * m.j) * 1.5);
          dt = d / (m.kind === "rapid" ? rapidRate : m.f);
          var pts = [[x, y, z], [nx, ny, nz]];
          if (m.kind === "arc") { var cx = x + m.i, cy = y + m.j, r = C.hypot(m.i, m.j); pts.push([cx - r, cy - r, nz], [cx + r, cy + r, nz]); }
          pts.forEach(function (p) {
            for (var a = 0; a < 3; a++) {
              lo[a] = Math.min(lo[a], p[a]); hi[a] = Math.max(hi[a], p[a]);
              if (m.kind !== "rapid") { clo[a] = Math.min(clo[a], p[a]); chi[a] = Math.max(chi[a], p[a]); }
            }
          });
        }
        x = nx; y = ny; z = nz;
      } else if (m.kind === "dwell") dt = m.seconds / 60;
      t += dt;
      if (cur !== null) { stepT[cur] += dt; if (i === end - 1) cur = null; }
    });
    var ok = lo[0] !== Infinity, cok = clo[0] !== Infinity;
    return {time_s: Math.round(t * 60), bounds: ok ? {min: lo, max: hi} : null, cut_bounds: cok ? {min: clo, max: chi} : null,
            step_times: Object.keys(stepT).map(function (k) { return {step: +k, time_s: Math.round(stepT[k] * 600) / 10}; })};
  }
  function stockWarnings(job, cb) {
    var out = [];
    if (!cb) return out;
    var tol = Math.max.apply(null, [0].concat(Object.keys(job.tools || {}).map(function (k) { return orNum(job.tools[k].diameter, 0) / 2; }))) + 1.5;
    var sw = orNum(job.stock_w, 0), sd = orNum(job.stock_d, 0), st = orNum(job.stock_t, 0), c = corner(job);
    if (sw > 0 && sd > 0) {
      var x0 = c[0], y0 = c[1], x1 = sw + c[0], y1 = sd + c[1];
      var over = Math.max(x0 - cb.min[0], cb.max[0] - x1, y0 - cb.min[1], cb.max[1] - y1);
      if (over > tol) out.push("cuts run up to " + pyFixed(over, 1) + " off the " + pyG(sw) + " x " + pyG(sd) + " stock (X " + pyG(cb.min[0]) + " to " +
                               pyG(cb.max[0]) + ", Y " + pyG(cb.min[1]) + " to " + pyG(cb.max[1]) + ") - check the positions or the stock size");
    }
    if (st > 0 && -cb.min[2] > st + 2 + 1e-6)
      out.push("cuts reach Z" + pyG(cb.min[2]) + ", " + pyFixed(-cb.min[2] - st, 1) + " below the " + pyG(st) + " stock - into the spoilboard");
    return out;
  }
  function incompleteNotice(om) {
    var n = om.length;
    return n + " step" + (n !== 1 ? "s" : "") + " could not be made and " + (n !== 1 ? "are" : "is") + " NOT in this G-code: " +
           om.map(function (e) { return e.error; }).join("; ");
  }
  function runJob(job, postName) {
    try {
      var b = build(job), tp = b.tp, warnings = b.warnings;
      var P = new C.Post(postName || "grbl", job.units || "mm", num(job.safe_z, 5)).configure(job, corner(job));
      var omitted = (tp.step_errors || []).map(function (e) { return {step: e.step, name: e.name || "", error: e.error}; });
      var banner = omitted.length ? ["INCOMPLETE JOB - NOT EVERYTHING WAS MADE. DO NOT RUN THIS FILE AS THE FINISHED PART."]
                                    .concat(omitted.map(function (e) { return "left out: " + e.error; })) : [];
      var gcode = P.emit(tp, job.name || "cheeseshop job", banner);
      var a = analyze(tp, num(job.rapid_rate, 3000)), mx = job.machine;
      if (mx && a.bounds) "XYZ".split("").forEach(function (ax, i) {
        var lim = mx[ax.toLowerCase()];
        if (lim && (a.bounds.min[i] < lim[0] || a.bounds.max[i] > lim[1]))
          warnings.push(ax + " travel " + pyG(a.bounds.min[i]) + " to " + pyG(a.bounds.max[i]) + " is outside the machine (" + pyG(lim[0]) + " to " + pyG(lim[1]) + ")");
      });
      warnings = warnings.concat(stockWarnings(job, a.cut_bounds));
      return {ok: true, gcode: gcode, lines: gcode.split("\n").length - 1, warnings: warnings, notes: tp.notes || [],
              step_errors: tp.step_errors || [], incomplete: omitted, export_notice: omitted.length ? incompleteNotice(omitted) : "",
              step_boxes: tp.step_boxes || [], time_s: a.time_s, bounds: a.bounds, cut_bounds: a.cut_bounds, step_times: a.step_times,
              moves: tp.moves};
    } catch (e) {
      return {ok: false, error: e.message, fix: e.fix || null, step: e.step == null ? null : e.step};
    }
  }

  C.register = register; C.getOp = getOp; C.build = build; C.runJob = runJob; C.cutBox = cutBox; C.shift = shift;
  C.anchor = anchor; C.incompleteNotice = incompleteNotice; C.BIT_NAME = BIT_NAME; C.BITS = BITS;
})(CSL);
