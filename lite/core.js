// ---- Cheese Shop Lite: the CAM core in plain JavaScript ----
// A line-for-line port of src/cheeseshop/core (ir, numeric, schema, paths, job) and post/, so a
// job gives the same G-code here as in the full Cheese Shop's Python engine. tests/t_lite.py runs
// both on the same jobs and compares the files byte for byte.
// Number formatting copies Python's exactly (round half to even on the exact binary value).
var CSL = (function () {
  "use strict";
  var VERSION = "0.17.0";   // the Python engine this core matches

  // ------------------------------------------------------------------ Python-style numbers
  function incDigits(s) {   // "0999" -> "1000"
    var a = s.split(""), i = a.length - 1;
    while (i >= 0) {
      if (a[i] === "9") { a[i] = "0"; i--; } else { a[i] = String(+a[i] + 1); return a.join(""); }
    }
    return "1" + a.join("");
  }
  function exactDigits(x) {   // |x| as [integer digits, fraction digits], exact for doubles >= 2^-60
    var s = x.toFixed(100), k = s.indexOf(".");
    return [s.slice(0, k), s.slice(k + 1)];
  }
  function roundUp(rest, last) {   // rest = the digits after the cut; last = the last digit kept
    var c = rest.charAt(0);
    if (c > "5") return true;
    if (c < "5") return false;
    if (/[1-9]/.test(rest.slice(1))) return true;
    return (+last) % 2 === 1;   // an exact tie: to even
  }
  function pyFixed(v, d) {   // f"{v:.{d}f}"
    if (v !== v) return "nan";
    if (v === Infinity) return "inf";
    if (v === -Infinity) return "-inf";
    var neg = v < 0 || (v === 0 && 1 / v < 0);
    var p = exactDigits(Math.abs(v)), ip = p[0], fp = p[1];
    var keep = fp.slice(0, d), digits = ip + keep;
    if (roundUp(fp.slice(d), digits.charAt(digits.length - 1))) digits = incDigits(digits);
    var il = digits.length - d;
    var out = d > 0 ? digits.slice(0, il) + "." + digits.slice(il) : digits;
    return (neg ? "-" : "") + out;
  }
  function pyRound(x, nd) {   // round(x) (nd undefined) or round(x, nd)
    if (nd === undefined) {
      var f = Math.floor(x), r = x - f;
      if (r > 0.5) return f + 1;
      if (r < 0.5) return f;
      return f % 2 === 0 ? f : f + 1;
    }
    return parseFloat(pyFixed(x, nd));
  }
  function pyG(v, prec) {   // f"{v:g}"
    prec = prec || 6;
    if (v !== v) return "nan";
    if (!isFinite(v)) return v > 0 ? "inf" : "-inf";
    var neg = v < 0 || (v === 0 && 1 / v < 0), a = Math.abs(v);
    if (a === 0) return neg ? "-0" : "0";
    var p = exactDigits(a), all = (p[0] + p[1]).replace(/^0+/, ""), lead = p[0].replace(/^0+/, "");
    var X = lead.length ? lead.length - 1 : -(p[1].length - p[1].replace(/^0+/, "").length) - 1;
    var sig = all.slice(0, prec), rest = all.slice(prec);
    while (sig.length < prec) sig += "0";
    if (roundUp(rest, sig.charAt(sig.length - 1))) { sig = incDigits(sig); if (sig.length > prec) { sig = sig.slice(0, prec); X += 1; } }
    var s;
    if (X >= -4 && X < prec) {
      var ds = X >= 0 ? sig.slice(0, X + 1) + "." + sig.slice(X + 1) : "0." + "0".repeat(-X - 1) + sig;
      s = ds.indexOf(".") >= 0 ? ds.replace(/0+$/, "").replace(/\.$/, "") : ds;
    } else {
      var m = (sig.charAt(0) + "." + sig.slice(1)).replace(/0+$/, "").replace(/\.$/, "");
      s = m + "e" + (X < 0 ? "-" : "+") + (Math.abs(X) < 10 ? "0" : "") + Math.abs(X);
    }
    return (neg ? "-" : "") + s;
  }
  function pyRepr(v) {   // repr(float) / str(value) as Python writes it
    if (typeof v === "boolean") return v ? "True" : "False";
    if (v === null || v === undefined) return "None";
    if (typeof v !== "number") return String(v);
    if (v !== v) return "nan";
    if (!isFinite(v)) return v > 0 ? "inf" : "-inf";
    var a = Math.abs(v);
    if (a !== 0 && (a < 1e-4 || a >= 1e16)) {
      var e = v.toExponential(), m = /e([+-])(\d+)$/.exec(e);
      return e.replace(/e[+-]\d+$/, "e" + m[1] + (m[2].length < 2 ? "0" : "") + m[2]);
    }
    if (Number.isInteger(v)) return (v === 0 && 1 / v < 0 ? "-0" : String(v)) + ".0";
    return String(v);
  }
  function pyList(xs) { return "[" + xs.map(function (x) { return typeof x === "string" ? "'" + x + "'" : pyRepr(x); }).join(", ") + "]"; }

  // hypot as Python works it out (correctly rounded): double-double sum of squares, one correction
  var SPLIT = 134217729;
  function twoProd(a, b) {
    var p = a * b, t = SPLIT * a, ah = t - (t - a), al = a - ah;
    t = SPLIT * b; var bh = t - (t - b), bl = b - bh;
    return [p, ((ah * bh - p) + ah * bl + al * bh) + al * bl];
  }
  function hypot(a, b) {
    a = Math.abs(a); b = Math.abs(b);
    if (a !== a || b !== b) return (a === Infinity || b === Infinity) ? Infinity : NaN;
    if (a === Infinity || b === Infinity) return Infinity;
    if (a < b) { var t = a; a = b; b = t; }
    if (b === 0) return a;
    var sc = 1;
    if (a > 1e150) { sc = Math.pow(2, 600); } else if (a < 1e-150) { sc = Math.pow(2, -600); }
    a /= sc; b /= sc;
    var A = twoProd(a, a), B = twoProd(b, b);
    var s = A[0] + B[0], bb = s - A[0], err = (A[0] - (s - bb)) + (B[0] - bb) + A[1] + B[1];
    var h = Math.sqrt(s + err), H = twoProd(h, h);
    var d = ((s - H[0]) + err - H[1]) / (2 * h);
    return (h + d) * sc;
  }
  function dist(p, q) { return hypot(p[0] - q[0], p[1] - q[1]); }
  function radians(d) { return d * (Math.PI / 180); }
  function ceil(x) { return Math.ceil(x); }

  // ------------------------------------------------------------------ errors
  function ParamError(msg, fix) { var e = new Error(msg); e.name = "ParamError"; e.fix = fix || null; return e; }
  function JobError(msg, fix, step) { var e = new Error(msg); e.name = "JobError"; e.fix = fix || null; e.step = step == null ? null : step; return e; }

  // ------------------------------------------------------------------ numeric (core/numeric.py)
  function walk(obj, path, out) {
    if (typeof obj === "boolean" || obj === null || obj === undefined) return;
    if (typeof obj === "number") { if (!isFinite(obj)) out.push([path, obj]); return; }
    if (typeof obj === "string") {
      var s = obj.trim().toLowerCase().replace(/^[+-]+/, "");
      if (s === "nan" || s === "inf" || s === "infinity") out.push([path, obj]);
      return;
    }
    if (Array.isArray(obj)) { obj.forEach(function (v, i) { walk(v, path + "[" + i + "]", out); }); return; }
    if (typeof obj === "object") {
      Object.keys(obj).forEach(function (k) { if (k !== "data" && k !== "text") walk(obj[k], path + "." + k, out); });
    }
  }
  function checkJob(job) {
    var bad = []; walk(job, "job", bad);
    if (bad.length) {
      var p = bad[0][0], v = bad[0][1];
      throw JobError(typeof v === "string" ? p + ": '" + v + "' is not a finite number (NaN and infinity are not allowed)"
                                           : p + ": " + pyRepr(v) + " is not a finite number (NaN and infinity are not allowed)");
    }
  }

  // ------------------------------------------------------------------ moves (core/ir.py)
  function Rapid(x, y, z) { return {kind: "rapid", x: x, y: y, z: z}; }
  function Feed(x, y, z, f) { return {kind: "feed", x: x, y: y, z: z, f: f}; }
  function Toolpath() { this.moves = []; this.x = this.y = this.z = null; this._before = null; }
  Toolpath.prototype._resolve = function (x, y, z) {
    return [x == null ? this.x : +x, y == null ? this.y : +y, z == null ? this.z : +z];
  };
  Toolpath.prototype._set = function (x, y, z) { this.x = x; this.y = y; this.z = z; };
  Toolpath.prototype.rapid = function (x, y, z) {
    var n = this._resolve(x, y, z);
    if (n[0] === this.x && n[1] === this.y && n[2] === this.z) return this;
    var b = this._before, ms = this.moves;
    if (b !== null && ms.length && ms[ms.length - 1].kind === "rapid" && n[0] === this.x && n[1] === this.y
        && b[0] === this.x && b[1] === this.y) {
      ms.pop();
      this._set(b[0], b[1], b[2]);
      this._before = null;
      if (n[2] === b[2]) return this;
    }
    var before = [this.x, this.y, this.z];
    ms.push(Rapid(n[0], n[1], n[2]));
    this._set(n[0], n[1], n[2]);
    this._before = before;
    return this;
  };
  Toolpath.prototype.feed = function (x, y, z, f) {
    this._before = null;
    if (f == null || !(f > 0) || !isFinite(f)) throw new Error("feed move needs a positive, finite feed rate");
    var n = this._resolve(x, y, z);
    if (n[0] === this.x && n[1] === this.y && n[2] === this.z) return this;
    this.moves.push(Feed(n[0], n[1], n[2], +f));
    this._set(n[0], n[1], n[2]);
    return this;
  };
  Toolpath.prototype.arc = function (x, y, i, j, cw, f, z) {
    this._before = null;
    if (this.x === null || this.y === null) throw new Error("arc needs a known start position");
    var nz = z == null ? this.z : +z;
    this.moves.push({kind: "arc", x: +x, y: +y, z: nz, i: +i, j: +j, cw: !!cw, f: +f});
    this._set(+x, +y, nz);
    return this;
  };
  Toolpath.prototype.dwell = function (s) { this._before = null; if (s > 0) this.moves.push({kind: "dwell", seconds: +s}); return this; };
  Toolpath.prototype.comment = function (t) { this._before = null; this.moves.push({kind: "comment", text: String(t)}); return this; };
  Toolpath.prototype.tool_change = function (number, name, diameter, first, shape, angle) {
    this._before = null;
    this.moves.push({kind: "tool", number: number | 0, name: String(name), diameter: +diameter, first: !!first,
                     shape: shape || "flat", angle: +(angle || 0)});
    return this;
  };
  Toolpath.prototype.spindle = function (rpm) { this._before = null; this.moves.push({kind: "spindle", rpm: +rpm}); return this; };
  Toolpath.prototype.extend = function (o) {
    this._before = null;
    for (var k = 0; k < o.moves.length; k++) {
      var m = o.moves[k];
      this.moves.push(m);
      if (m.kind === "rapid" || m.kind === "feed" || m.kind === "arc")
        this._set(m.x == null ? this.x : m.x, m.y == null ? this.y : m.y, m.z == null ? this.z : m.z);
    }
    return this;
  };

  var ARC_ABS_MM = 0.005, ARC_MAX_MM = 0.5, ARC_REL = 0.001;
  function arcRadiusError(r0, r1, unit) {
    var d = Math.abs(r1 - r0) * unit;
    if (d <= ARC_ABS_MM) return false;
    return d > ARC_MAX_MM || d > ARC_REL * r0 * unit;
  }
  function validateMoves(moves, unit, checkState, limit) {
    unit = unit || 1; limit = limit || 20;
    var out = [], x = null, y = null, z = null, toolLoaded = false, spin = "none";
    function bad(i, msg) { out.push({index: i, msg: msg}); return out.length >= limit; }
    function fin(v) { return v === null || v === undefined || isFinite(v); }
    for (var i = 0; i < moves.length; i++) {
      var m = moves[i], k = m.kind;
      if (k === "rapid" || k === "feed") {
        if (!(fin(m.x) && fin(m.y) && fin(m.z))) { if (bad(i, k + " move " + (i + 1) + ": a coordinate is not a finite number")) return out; continue; }
        if (k === "feed") {
          if (!(isFinite(m.f) && m.f > 0)) { if (bad(i, "feed move " + (i + 1) + ": the feed rate must be a positive number (it is " + pyRepr(m.f) + ")")) return out; }
          if (checkState && !(toolLoaded && (spin === "on" || spin === "manual")))
            if (bad(i, "feed move " + (i + 1) + ": cutting with " + (!toolLoaded ? "no tool loaded" : "the spindle stopped"))) return out;
        }
        x = m.x == null ? x : m.x; y = m.y == null ? y : m.y; z = m.z == null ? z : m.z;
      } else if (k === "arc") {
        if (!(fin(m.x) && fin(m.y) && fin(m.z) && fin(m.i) && fin(m.j))) { if (bad(i, "arc " + (i + 1) + ": a coordinate or centre is not a finite number")) return out; continue; }
        if (!(isFinite(m.f) && m.f > 0)) { if (bad(i, "arc " + (i + 1) + ": the feed rate must be a positive number (it is " + pyRepr(m.f) + ")")) return out; }
        if (x === null || y === null) {
          if (bad(i, "arc " + (i + 1) + ": starts from an unknown position")) return out;
        } else {
          var r0 = hypot(m.i, m.j), r1 = hypot(m.x - (x + m.i), m.y - (y + m.j));
          if (r0 < 1e-9) { if (bad(i, "arc " + (i + 1) + ": its centre is on its start point (radius 0)")) return out; }
          else if (arcRadiusError(r0, r1, unit)) {
            if (bad(i, "arc " + (i + 1) + ": ends " + pyFixed(Math.abs(r1 - r0) * unit, 4) + " mm further from its centre than it starts (radius "
                    + pyFixed(r0 * unit, 3) + " mm); the controller refuses arcs that are off by more than 0.005 mm and 0.1 % of the radius")) return out;
          }
        }
        if (checkState && !(toolLoaded && (spin === "on" || spin === "manual")))
          if (bad(i, "arc " + (i + 1) + ": cutting with " + (!toolLoaded ? "no tool loaded" : "the spindle stopped"))) return out;
        x = m.x; y = m.y; z = m.z == null ? z : m.z;
      } else if (k === "dwell") {
        if (!(isFinite(m.seconds) && m.seconds >= 0)) if (bad(i, "dwell " + (i + 1) + ": the time must be a number of seconds, 0 or more (it is " + pyRepr(m.seconds) + ")")) return out;
      } else if (k === "spindle") {
        if (!isFinite(m.rpm)) { if (bad(i, "spindle " + (i + 1) + ": the speed is not a finite number")) return out; }
        else if (m.rpm > 0) spin = "on";
        else spin = spin === "pending" ? "manual" : "off";
      } else if (k === "tool") {
        if (!(isFinite(m.diameter) && m.diameter > 0)) if (bad(i, "tool change " + (i + 1) + ": the diameter must be a positive number (it is " + pyRepr(m.diameter) + ")")) return out;
        toolLoaded = true; spin = "pending";
      }
    }
    return out;
  }

  // ------------------------------------------------------------------ settings (core/schema.py)
  var NUMERIC = {length: 1, feed: 1, rpm: 1, number: 1, percent: 1, angle: 1, time: 1};
  var INCH = 25.4, SCALED = {length: 1, feed: 1};
  function inUnits(spec, units) {
    if (units !== "in" || !SCALED[spec.type] || spec.mm_only) return spec;
    var out = Object.assign({}, spec);
    ["default", "min", "max"].forEach(function (k) { if (typeof out[k] === "number") out[k] = pyRound(out[k] / INCH, 4); });
    return out;
  }
  function pyFloat(v) {   // float(v): numbers, or text that reads as one (Python's rules, near enough)
    if (typeof v === "number") return v;
    if (typeof v === "boolean") return v ? 1 : 0;
    if (typeof v !== "string") throw new TypeError("not a number");
    var s = v.trim().replace(/_/g, "");
    if (/^[+-]?(\d+\.?\d*(e[+-]?\d+)?|\.\d+(e[+-]?\d+)?)$/i.test(s)) return parseFloat(s);
    if (/^[+-]?(nan|inf|infinity)$/i.test(s)) return /nan/i.test(s) ? NaN : (s.charAt(0) === "-" ? -Infinity : Infinity);
    throw new TypeError("not a number");
  }
  function parsePoints(v) {
    var pts = [];
    if (Array.isArray(v)) pts = v.map(function (p) { return [pyFloat(p[0]), pyFloat(p[1])]; });
    else {
      String(v).replace(/\n/g, ";").split(";").forEach(function (chunk) {
        chunk = chunk.trim();
        if (!chunk) return;
        var parts = chunk.replace(/ /g, ",").split(",").filter(function (s) { return s; });
        if (parts.length !== 2) throw ParamError("bad point '" + chunk + "' (use x,y; x,y)");
        pts.push([pyFloat(parts[0]), pyFloat(parts[1])]);
      });
    }
    if (!pts.length) throw ParamError("at least one point is required");
    if (!pts.every(function (p) { return isFinite(p[0]) && isFinite(p[1]); }))
      throw ParamError("a point is not a finite number (NaN and infinity are not allowed)");
    return pts;
  }
  function coerce(name, spec, v) {
    var t = spec.type, label = spec.label || name, orig = v;
    try {
      if (NUMERIC[t]) {
        v = pyFloat(v);
        if (!isFinite(v)) throw ParamError(label + ": '" + pyRepr(v) + "' is not a finite number (NaN and infinity are not allowed)");
      } else if (t === "int") {
        var f = pyFloat(v);
        if (!isFinite(f)) throw ParamError(label + ": '" + (typeof orig === "number" ? pyRepr(orig) : orig) + "' is not a finite number (NaN and infinity are not allowed)");
        v = Math.trunc(f);
      } else if (t === "bool") {
        v = v === true || v === 1 || ["1", "true", "True", "on", "yes"].indexOf(v) >= 0;
      } else if (t === "choice") {
        v = String(v);
        if (spec.options.indexOf(v) < 0) throw ParamError(label + ": '" + v + "' is not one of " + pyList(spec.options));
      } else if (t === "points") {
        v = parsePoints(v);
      } else if (t === "text" || t === "longtext") {
        v = String(v);
      } else {
        throw ParamError(label + ": this setting needs the full Cheese Shop");
      }
    } catch (e) {
      if (e.name === "ParamError") throw e;
      throw ParamError(label + ": '" + (typeof orig === "number" ? pyRepr(orig) : String(orig)) + "' is not a valid " + t);
    }
    if (NUMERIC[t] || t === "int") {
      var lo = spec.min, hi = spec.max, d = spec["default"];
      var okD = typeof d === "number" && (lo == null || d >= lo) && (hi == null || d <= hi);
      if (lo != null && v < lo) throw ParamError(label + " must be at least " + pyG(lo), {set: kv(name, okD ? d : lo)});
      if (hi != null && v > hi) throw ParamError(label + " must be at most " + pyG(hi), {set: kv(name, hi)});
    }
    return v;
  }
  function kv(k, v) { var o = {}; o[k] = v; return o; }
  function validate(schema, raw, units) {
    raw = raw || {};
    var out = {};
    Object.keys(schema).forEach(function (name) {
      var spec = inUnits(schema[name], units || "mm"), v = raw[name];
      if (v === undefined || v === null || v === "") {
        if (!("default" in spec)) throw ParamError((spec.label || name) + " is required");
        v = spec["default"];
      }
      out[name] = coerce(name, spec, v);
    });
    return out;
  }

  // ------------------------------------------------------------------ building blocks (core/paths.py)
  function zLevels(top, depth, stepdown) {
    if (depth <= 0) throw ParamError("depth must be greater than 0");
    var sd = stepdown > 0 ? stepdown : depth, n = Math.max(1, Math.ceil(depth / sd - 1e-9)), out = [];
    for (var k = 0; k < n; k++) out.push(top - depth * (k + 1) / n);
    return out;
  }
  function approach(tp, ctx, x, y, plunge) {
    tp.rapid(null, null, ctx.safe_z);
    tp.rapid(x, y, null);
    tp.rapid(null, null, ctx.top + ctx.clearance);
    tp.feed(null, null, ctx.top, plunge);
  }
  function rampEntry(tp, a, b, zFrom, zTo, angle, feed, plunge, ctx) {
    var L = hypot(b[0] - a[0], b[1] - a[1]);
    if (angle <= 0 || L < 1e-6) {
      if (ctx && angle > 0) ctx.warn("no room to ramp; plunging (needs a center-cutting end mill)");
      tp.feed(a[0], a[1], zTo, plunge);
      return;
    }
    var drop = L * Math.tan(radians(angle)), legs = 2 * Math.max(1, Math.ceil((zFrom - zTo) / (2 * drop) - 1e-9));
    for (var k = 1; k <= legs; k++) {
      var t = k % 2 ? b : a;
      tp.feed(t[0], t[1], zFrom + (zTo - zFrom) * k / legs, feed);
    }
  }
  function relocate(tp, ctx, x, y, floor, plunge, lift) {
    lift = lift == null ? 0.5 : lift;
    if (tp.x !== null && Math.abs(tp.x - x) < 1e-9 && Math.abs(tp.y - y) < 1e-9) return;
    tp.rapid(null, null, Math.min(floor + lift, ctx.top + ctx.clearance));
    tp.rapid(x, y, null);
    tp.feed(null, null, floor, plunge);
  }
  function rectCorners(x0, y0, x1, y1, ccw) {
    return ccw ? [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]] : [[x0, y0], [x0, y1], [x1, y1], [x1, y0], [x0, y0]];
  }
  function fullCircle(tp, cx, cy, r, cw, f, zEnd) {
    var z0 = tp.z, zm = zEnd == null ? null : z0 + (zEnd - z0) / 2;
    tp.arc(cx - r, cy, -r, 0, cw, f, zm);
    tp.arc(cx + r, cy, r, 0, cw, f, zEnd == null ? null : zEnd);
  }
  function arcByAngle(tp, cx, cy, r, a0, sweep, f, zEnd) {
    var n = Math.max(1, Math.ceil(Math.abs(sweep) / 180 - 1e-9)), z0 = tp.z;
    for (var k = 1; k <= n; k++) {
      var a = radians(a0 + sweep * k / n), x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
      var z = zEnd == null ? null : z0 + (zEnd - z0) * k / n;
      tp.arc(x, y, cx - tp.x, cy - tp.y, sweep < 0, f, z);
    }
  }
  function helixDown(tp, cx, cy, rh, zFrom, zTo, angle, cw, f) {
    var pitch = Math.max(1e-3, 2 * Math.PI * rh * Math.tan(radians(Math.max(angle, 0.5))));
    var turns = Math.max(1, Math.ceil((zFrom - zTo) / pitch - 1e-9));
    for (var t = 0; t < turns; t++) fullCircle(tp, cx, cy, rh, cw, f, zFrom + (zTo - zFrom) * (t + 1) / turns);
    fullCircle(tp, cx, cy, rh, cw, f);
  }

  // ------------------------------------------------------------------ the context (core/context.py)
  function Ctx(o) {
    this.tool = o.tool; this.units = o.units || "mm"; this.safe_z = o.safe_z == null ? 5 : o.safe_z;
    this.clearance = o.clearance == null ? 1 : o.clearance; this.top = o.top || 0;
    this.direction = o.direction || "climb";
    this.warnings = o.warnings || []; this.notes = o.notes || []; this.prev = o.prev || [];
  }
  Ctx.prototype.warn = function (m) { if (this.warnings.indexOf(m) < 0) this.warnings.push(m); };
  Ctx.prototype.note = function (m) { this.notes.push(m); };
  Ctx.prototype.with = function (o) {   // dataclasses.replace: the same lists, other values
    var c = new Ctx(this);
    c.warnings = this.warnings; c.notes = this.notes;
    Object.keys(o).forEach(function (k) { c[k] = o[k]; });
    return c;
  };

  // ------------------------------------------------------------------ G-code (post/)
  var ARC_SAFE_MM = 0.002;
  var POSTS = {
    grbl: {label: "GRBL 1.1"}, fluidnc: {label: "FluidNC"},
    fluidnc_m6: {label: "FluidNC (M6 tool change)", m6: "fluidnc"},
    linuxcnc: {label: "LinuxCNC", m6: "linuxcnc", end: "M30"}
  };
  function Post(name, units, safeZ) {
    if (!POSTS[name]) throw new Error("unknown post '" + name + "'. Options: " + Object.keys(POSTS).join(", "));
    this.name = name; this.def = POSTS[name]; this.label = this.def.label;
    this.units = units || "mm"; this.safe_z = safeZ == null ? 5 : safeZ;
    this.dec = this.units === "mm" ? 3 : 4; this._num = new Map();
    this.configure({});
  }
  Post.prototype.configure = function (job, corner) {
    var k = this.units === "mm" ? 1 : 1 / 25.4;
    var num = function (key, d) { var v = job[key]; return v !== undefined && v !== null && v !== "" ? pyFloat(v) : d * k; };
    this.probe_start = job.probe_start || "none";
    this.probe_change = (job.tool_change || "pause") === "probe Z";
    this.plate_t = num("plate_t", 15); this.plate_lip = num("plate_lip", 10); this.probe_f = num("probe_feed", 100);
    this.probe_dist = 25 * k; this.back = 2 * k;
    var tx = job.tc_x, ty = job.tc_y;
    this.tc_xy = job.tc_at && tx !== undefined && tx !== null && tx !== "" && ty !== undefined && ty !== null && ty !== "" ? [pyFloat(tx), pyFloat(ty)] : null;
    this.corner = corner || [0, 0];
    return this;
  };
  Post.prototype.n = function (v) {
    var s = this._num.get(v);
    if (s === undefined) {
      s = pyFixed(v, this.dec);
      if (s.indexOf(".") >= 0) s = s.replace(/0+$/, "").replace(/\.$/, "");
      if (s === "-0" || s === "") s = "0";
      if (this._num.size < 200000) this._num.set(v, s);
    }
    return s;
  };
  Post.prototype.comment = function (t) { return "(" + String(t).replace(/\(/g, "[").replace(/\)/g, "]") + ")"; };
  Post.prototype._probeZ = function () {
    var n = this.n.bind(this), b = this.back;
    return ["G91", "G38.2 Z-" + n(this.probe_dist) + " F" + n(this.probe_f), "G0 Z" + n(b),
            "G38.2 Z-" + n(2 * b) + " F" + n(this.probe_f / 4), "G90", "G10 L20 P0 Z" + n(this.plate_t),
            "G0 Z" + n(Math.max(this.safe_z, this.plate_t + 5 * this.back / 2))];
  };
  Post.prototype.probeLines = function (m, start) {
    var mode = start ? this.probe_start : (this.probe_change ? "Z" : "none");
    if (mode === "none") return [];
    var n = this.n.bind(this), b = this.back, r = m.diameter / 2, self = this;
    if (mode !== "XYZ corner")
      return [this.comment("Touch plate on the stock under the bit, clip on, then resume"), "M0"].concat(this._probeZ(),
             [this.comment("Take the touch plate and clip away, then resume"), "M0"]);
    var up = 5 * b / 2, drop = this.plate_t + b, travel = this.probe_dist, cx = this.corner[0], cy = this.corner[1];
    var out = [this.comment("Corner touch plate on the front-left corner of the stock, the bit over the plate, clip on, then resume"),
               "M0"].concat(this._probeZ().slice(0, -1), ["G91", "G0 Z" + n(up)]);
    [["X", null, cx], ["Y", "X", cy]].forEach(function (t) {
      var ax = t[0], other = t[1], at = t[2];
      if (other) out.push("G90", "G0 " + other + n(cx + 2 * self.plate_lip), "G91");
      out.push("G0 " + ax + "-" + n(travel), "G0 Z-" + n(up + drop), "G38.2 " + ax + n(travel) + " F" + n(self.probe_f),
               "G0 " + ax + "-" + n(b), "G38.2 " + ax + n(2 * b) + " F" + n(self.probe_f / 4), "G90",
               "G10 L20 P0 " + ax + n(at - self.plate_lip - r), "G91", "G0 " + ax + "-" + n(b), "G0 Z" + n(up + drop));
    });
    out.push("G90", "G0 Z" + n(Math.max(this.safe_z, this.plate_t + up)), this.comment("Take the touch plate and clip away, then resume"), "M0");
    return out;
  };
  Post.prototype.header = function (title) {
    var h = [this.comment(title), this.comment("post: " + this.label + ", units: " + this.units), "G90 G94 G17", this.units === "mm" ? "G21" : "G20"];
    return this.def.end === "M30" ? ["%"].concat(h, ["G40 G49 G80"]) : h;
  };
  Post.prototype.footer = function () {
    var f = ["M5", "G0 Z" + this.n(this.safe_z), this.def.end || "M2"];
    return this.def.end === "M30" ? f.concat(["%"]) : f;
  };
  Post.prototype.toolChange = function (m) {
    var desc = "T" + m.number + " " + m.name + " D" + this.n(m.diameter);
    if (this.def.m6 === "fluidnc") return [this.comment(desc), "T" + m.number + " M6"];
    if (this.def.m6 === "linuxcnc") return [this.comment(desc), "T" + m.number + " M6", "G43 H" + m.number];
    if (m.first) return [this.comment("Load tool " + desc)];
    var xy = this.tc_xy ? ["G0 X" + this.n(this.tc_xy[0]) + " Y" + this.n(this.tc_xy[1])] : [];
    return ["M5", "G0 Z" + this.n(this.safe_z)].concat(xy, [this.comment("Change to " + desc + ", then resume"), "M0"]);
  };
  Post.prototype._centre = function (sx, sy, m) {
    var i = this.n(m.i), j = this.n(m.j);
    if (sx === null || sy === null) return [i, j];
    var unit = this.units === "mm" ? 1 : 25.4;
    var sxr = +this.n(sx), syr = +this.n(sy), exr = +this.n(m.x), eyr = +this.n(m.y);
    var err = function (ii, jj) { return Math.abs(hypot(ii, jj) - hypot(exr - (sxr + ii), eyr - (syr + jj))); };
    if (err(+i, +j) * unit <= ARC_SAFE_MM) return [i, j];
    var step = this.dec === 3 ? 1e-3 : 1e-4, i0 = (sx + m.i) - sxr, j0 = (sy + m.j) - syr;
    var bi = pyRound(i0 / step), bj = pyRound(j0 / step), best = null;
    for (var a = -1; a <= 1; a++) for (var b = -1; b <= 1; b++) {
      var ii = (bi + a) * step, jj = (bj + b) * step, k0 = pyRound(err(ii, jj) * unit, 9), k1 = hypot(ii - i0, jj - j0);
      if (best === null || k0 < best[0] || (k0 === best[0] && k1 < best[1])) best = [k0, k1, ii, jj];
    }
    return [this.n(best[2]), this.n(best[3])];
  };
  Post.prototype._moves = function (moves, out) {
    var pos = [null, null, null], lastF = null;
    for (var q = 0; q < moves.length; q++) {
      var m = moves[q], k = m.kind;
      if (k === "rapid" || k === "feed") {
        var words = [k === "rapid" ? "G0" : "G1"], v3 = [m.x, m.y, m.z], ax = "XYZ";
        for (var i = 0; i < 3; i++) {
          var v = v3[i];
          if (v !== null && v !== undefined && (pos[i] === null || Math.abs(v - pos[i]) > 1e-9)) { words.push(ax[i] + this.n(v)); pos[i] = v; }
        }
        if (words.length === 1) continue;
        if (k === "feed" && m.f !== lastF) { words.push("F" + this.n(m.f)); lastF = m.f; }
        out.push(words.join(" "));
      } else if (k === "arc") {
        var w = [m.cw ? "G2" : "G3", "X" + this.n(m.x), "Y" + this.n(m.y)];
        if (m.z !== null && m.z !== undefined && (pos[2] === null || Math.abs(m.z - pos[2]) > 1e-9)) { w.push("Z" + this.n(m.z)); pos[2] = m.z; }
        var ij = this._centre(pos[0], pos[1], m);
        w.push("I" + ij[0], "J" + ij[1]);
        if (m.f !== lastF) { w.push("F" + this.n(m.f)); lastF = m.f; }
        pos[0] = m.x; pos[1] = m.y;
        out.push(w.join(" "));
      } else if (k === "dwell") out.push("G4 P" + this.n(m.seconds));
      else if (k === "tool") { Array.prototype.push.apply(out, this.toolChange(m).concat(this.probeLines(m, m.first))); if (!m.first) pos[2] = null; }
      else if (k === "spindle") out.push(m.rpm <= 0 ? "M5" : "M3 S" + this.n(m.rpm));
      else if (k === "comment") out.push(this.comment(m.text));
    }
  };
  Post.prototype.emit = function (tp, title, banner) {
    var self = this, out = (banner || []).map(function (b) { return self.comment(String(b).split(/\s+/).filter(Boolean).join(" ").slice(0, 200)); });
    out = out.concat(this.header(title || "cheeseshop"));
    var i = 0;
    (tp.spans || []).forEach(function (s) {   // each step from a fresh modal state, as the full Cheese Shop writes it
      self._moves(tp.moves.slice(i, s.i0), out);
      self._moves(tp.moves.slice(s.i0, s.i1), out);
      i = s.i1;
    });
    this._moves(tp.moves.slice(i), out);
    out = out.concat(this.footer());
    return out.join("\n") + "\n";
  };

  return {VERSION: VERSION, pyFixed: pyFixed, pyRound: pyRound, pyG: pyG, pyRepr: pyRepr, pyList: pyList, pyFloat: pyFloat,
          hypot: hypot, dist: dist, radians: radians, ceil: ceil,
          ParamError: ParamError, JobError: JobError, checkJob: checkJob,
          Toolpath: Toolpath, Rapid: Rapid, Feed: Feed, validateMoves: validateMoves,
          inUnits: inUnits, validate: validate, parsePoints: parsePoints,
          zLevels: zLevels, approach: approach, rampEntry: rampEntry, relocate: relocate, rectCorners: rectCorners,
          fullCircle: fullCircle, arcByAngle: arcByAngle, helixDown: helixDown,
          Ctx: Ctx, Post: Post, POSTS: POSTS, ops: {}};
})();
if (typeof module !== "undefined") module.exports = CSL;
