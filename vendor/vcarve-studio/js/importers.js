// SVG and DXF import -> { paths: [{pts, closed}], groove: bool } in millimetres, Y up.
var VC = (typeof VC !== 'undefined') ? VC : {};
(function (VC) {
  'use strict';
  var G = VC.geom;
  var I = VC.importers = {};
  var TOL = 0.01; // flattening tolerance, mm

  // ---------------------------------------------------------------- shared
  // join open polylines whose ends meet into longer chains / closed loops
  I.chain = function (paths, tol) {
    tol = tol || 0.02;
    var open = [], out = [];
    paths.forEach(function (p) {
      if (p.pts.length < 2) return;
      if (p.closed) { out.push(p); return; }
      var a = p.pts[0], b = p.pts[p.pts.length - 1];
      if (p.pts.length > 2 && Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol) out.push({ pts: p.pts.slice(0, -1), closed: true });
      else open.push(p.pts.slice());
    });
    var key = function (q) { return Math.round(q[0] / tol) + ',' + Math.round(q[1] / tol); };
    var near = function (q) { // candidate keys around a point (tolerance cell neighbours)
      var kx = Math.round(q[0] / tol), ky = Math.round(q[1] / tol), ks = [];
      for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) ks.push((kx + dx) + ',' + (ky + dy));
      return ks;
    };
    var ends = {}, used = new Uint8Array(open.length);
    open.forEach(function (p, i) {
      [key(p[0]), key(p[p.length - 1])].forEach(function (k) { (ends[k] || (ends[k] = [])).push(i); });
    });
    var take = function (q, self) {
      var ks = near(q);
      for (var a = 0; a < ks.length; a++) {
        var l = ends[ks[a]];
        if (!l) continue;
        for (var b = 0; b < l.length; b++) {
          var i = l[b];
          if (used[i] || i === self) continue;
          var p = open[i], s = p[0], e = p[p.length - 1];
          if (Math.hypot(s[0] - q[0], s[1] - q[1]) <= tol) { used[i] = 1; return p; }
          if (Math.hypot(e[0] - q[0], e[1] - q[1]) <= tol) { used[i] = 1; return p.slice().reverse(); }
        }
      }
      return null;
    };
    for (var i = 0; i < open.length; i++) {
      if (used[i]) continue;
      used[i] = 1;
      var c = open[i].slice(), nx;
      while ((nx = take(c[c.length - 1], i))) c = c.concat(nx.slice(1));
      while ((nx = take(c[0], i))) c = nx.slice(0, -1).concat(c);
      var a = c[0], z = c[c.length - 1];
      if (c.length > 2 && Math.hypot(a[0] - z[0], a[1] - z[1]) <= tol) out.push({ pts: c.slice(0, -1), closed: true });
      else out.push({ pts: c, closed: false });
    }
    return out;
  };

  // ---------------------------------------------------------------- SVG
  function parseTransform(str) {
    var m = [1, 0, 0, 1, 0, 0];
    if (!str) return m;
    var re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g, r;
    while ((r = re.exec(str))) {
      var a = (r[2].match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || []).map(Number), t;
      switch (r[1]) {
        case 'matrix': t = a.length === 6 ? a : [1, 0, 0, 1, 0, 0]; break;
        case 'translate': t = [1, 0, 0, 1, a[0] || 0, a[1] || 0]; break;
        case 'scale': t = [a[0], 0, 0, a.length > 1 ? a[1] : a[0], 0, 0]; break;
        case 'rotate':
          var rr = (a[0] || 0) * Math.PI / 180, c = Math.cos(rr), s = Math.sin(rr);
          t = [c, s, -s, c, 0, 0];
          if (a.length >= 3) t = G.matMul(G.matMul([1, 0, 0, 1, a[1], a[2]], t), [1, 0, 0, 1, -a[1], -a[2]]);
          break;
        case 'skewX': t = [1, 0, Math.tan(a[0] * Math.PI / 180), 1, 0, 0]; break;
        case 'skewY': t = [1, Math.tan(a[0] * Math.PI / 180), 0, 1, 0, 0]; break;
      }
      m = G.matMul(m, t);
    }
    return m;
  }

  // path data -> subpaths [{pts, closed}] in user units
  I.parsePathData = function (d, tol) {
    var toks = d.match(/[a-df-zA-DF-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
    var i = 0, cmd = '', out = [], cur = null, x = 0, y = 0, sx = 0, sy = 0, lcx = 0, lcy = 0, lq = null, prev = '';
    var isCmd = function (t) { return /^[a-zA-Z]$/.test(t); };
    var num = function () { return parseFloat(toks[i++]); };
    // arc flags may be packed ("011"): split numeric tokens if needed
    var flag = function () {
      var t = toks[i];
      if (t === '0' || t === '1') { i++; return +t; }
      toks[i] = t.slice(1);
      return +t[0];
    };
    var start = function () { cur = { pts: [[x, y]], closed: false }; out.push(cur); };
    while (i < toks.length) {
      if (isCmd(toks[i])) cmd = toks[i++];
      else if (!cmd) { i++; continue; }
      var rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
      var ox = rel ? x : 0, oy = rel ? y : 0;
      switch (C) {
        case 'M':
          x = ox + num(); y = oy + num(); sx = x; sy = y; start();
          cmd = rel ? 'l' : 'L';
          break;
        case 'L': x = ox + num(); y = oy + num(); if (!cur) start(); cur.pts.push([x, y]); break;
        case 'H': x = ox + num(); if (!cur) start(); cur.pts.push([x, y]); break;
        case 'V': y = oy + num(); if (!cur) start(); cur.pts.push([x, y]); break;
        case 'C': case 'S': {
          var x1, y1;
          if (C === 'C') { x1 = ox + num(); y1 = oy + num(); }
          else if (/[CcSs]/.test(prev)) { x1 = 2 * x - lcx; y1 = 2 * y - lcy; } else { x1 = x; y1 = y; }
          var x2 = ox + num(), y2 = oy + num(), x3 = ox + num(), y3 = oy + num();
          if (!cur) start();
          G.cubic(cur.pts, [x, y], [x1, y1], [x2, y2], [x3, y3], tol);
          lcx = x2; lcy = y2; x = x3; y = y3;
          break;
        }
        case 'Q': case 'T': {
          var qx, qy;
          if (C === 'Q') { qx = ox + num(); qy = oy + num(); }
          else if (/[QqTt]/.test(prev) && lq) { qx = 2 * x - lq[0]; qy = 2 * y - lq[1]; } else { qx = x; qy = y; }
          var ex = ox + num(), ey = oy + num();
          if (!cur) start();
          G.quad(cur.pts, [x, y], [qx, qy], [ex, ey], tol);
          lq = [qx, qy]; x = ex; y = ey;
          break;
        }
        case 'A': {
          var rx = num(), ry = num(), rotA = num(), fa = flag(), fs = flag(), ax = ox + num(), ay = oy + num();
          if (!cur) start();
          G.svgArc(cur.pts, x, y, rx, ry, rotA, fa, fs, ax, ay, tol);
          x = ax; y = ay;
          break;
        }
        case 'Z':
          if (cur) cur.closed = true;
          x = sx; y = sy; cur = null; cmd = '';
          break;
        default: i++;
      }
      prev = cmd;
    }
    return out.filter(function (p) { return p.pts.length > 1; });
  };

  var UNIT = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96, '': 25.4 / 96 };
  function len(v) {
    if (!v) return null;
    var m = /^\s*([-+]?[\d.eE+-]+)\s*([a-z%]*)\s*$/.exec(v);
    if (!m || m[2] === '%') return null;
    return parseFloat(m[1]) * (UNIT[m[2]] !== undefined ? UNIT[m[2]] : UNIT.px);
  }

  I.svg = function (text) {
    var doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    var root = doc.documentElement;
    if (!root || root.nodeName.toLowerCase() !== 'svg') throw new Error('Not an SVG file');
    var vb = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    var wmm = len(root.getAttribute('width')), hmm = len(root.getAttribute('height'));
    var sx = UNIT.px, sy = UNIT.px, vx = 0, vy = 0;
    if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
      vx = vb[0]; vy = vb[1];
      sx = wmm ? wmm / vb[2] : (hmm ? hmm / vb[3] : UNIT.px);
      sy = hmm ? hmm / vb[3] : sx;
      if (!hmm) sy = sx;
    }
    var base = [sx, 0, 0, -sy, -vx * sx, vy * sy]; // to mm, Y flipped
    var paths = [], filled = 0, stroked = 0;
    var ids = {};
    (function index(el) { for (var c = el.firstElementChild; c; c = c.nextElementSibling) { if (c.id) ids[c.id] = c; index(c); } })(root);

    function style(el, name) {
      var v = el.getAttribute(name);
      var st = el.getAttribute('style');
      if (st) { var m = new RegExp('(?:^|;)\\s*' + name + '\\s*:\\s*([^;]+)').exec(st); if (m) v = m[1].trim(); }
      return v;
    }
    function walk(el, m, inherited) {
      var tag = el.nodeName.toLowerCase().replace(/^svg:/, '');
      if (/^(defs|clippath|mask|symbol|marker|pattern|title|desc|metadata|style|text|image|lineargradient|radialgradient|filter)$/.test(tag)) return;
      if (style(el, 'display') === 'none' || style(el, 'visibility') === 'hidden') return;
      m = G.matMul(m, parseTransform(el.getAttribute('transform')));
      var fill = style(el, 'fill'), stroke = style(el, 'stroke');
      var inh = { fill: fill !== null ? fill : inherited.fill, stroke: stroke !== null ? stroke : inherited.stroke };
      var scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1, tol = TOL / scale;
      var a = function (n) { return parseFloat(el.getAttribute(n)) || 0; };
      var sub = [];
      switch (tag) {
        case 'svg': case 'g': case 'a': case 'switch':
          for (var c = el.firstElementChild; c; c = c.nextElementSibling) walk(c, m, inh);
          return;
        case 'use': {
          var href = el.getAttribute('href') || el.getAttribute('xlink:href') || '';
          var ref = ids[href.replace(/^#/, '')];
          if (ref) walk(ref, G.matMul(m, [1, 0, 0, 1, a('x'), a('y')]), inh);
          return;
        }
        case 'path': sub = I.parsePathData(el.getAttribute('d') || '', tol); break;
        case 'rect': {
          var x = a('x'), y = a('y'), w = a('width'), h = a('height'), rx = a('rx'), ry = a('ry');
          if (!rx) rx = ry; if (!ry) ry = rx;
          rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
          if (rx > 0) {
            var d = 'M' + (x + rx) + ',' + y + 'H' + (x + w - rx) + 'A' + rx + ',' + ry + ' 0 0 1 ' + (x + w) + ',' + (y + ry) +
              'V' + (y + h - ry) + 'A' + rx + ',' + ry + ' 0 0 1 ' + (x + w - rx) + ',' + (y + h) + 'H' + (x + rx) +
              'A' + rx + ',' + ry + ' 0 0 1 ' + x + ',' + (y + h - ry) + 'V' + (y + ry) + 'A' + rx + ',' + ry + ' 0 0 1 ' + (x + rx) + ',' + y + 'Z';
            sub = I.parsePathData(d, tol);
          } else sub = [{ pts: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], closed: true }];
          break;
        }
        case 'circle': case 'ellipse': {
          var cx = a('cx'), cy = a('cy'), erx = tag === 'circle' ? a('r') : a('rx'), ery = tag === 'circle' ? a('r') : a('ry');
          var n = Math.max(24, Math.ceil(2 * Math.PI / (2 * Math.acos(Math.max(-1, 1 - tol / Math.max(erx, ery, 1e-9))))));
          var pts = [];
          for (var k = 0; k < n; k++) pts.push([cx + erx * Math.cos(2 * Math.PI * k / n), cy + ery * Math.sin(2 * Math.PI * k / n)]);
          sub = [{ pts: pts, closed: true }];
          break;
        }
        case 'line': sub = [{ pts: [[a('x1'), a('y1')], [a('x2'), a('y2')]], closed: false }]; break;
        case 'polyline': case 'polygon': {
          var nums = (el.getAttribute('points') || '').match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [], pp = [];
          for (var q = 0; q + 1 < nums.length; q += 2) pp.push([+nums[q], +nums[q + 1]]);
          sub = [{ pts: pp, closed: tag === 'polygon' }];
          break;
        }
        default: return;
      }
      var mm = G.matMul(base, m);
      var isFilled = inh.fill === null || inh.fill === undefined || (inh.fill !== 'none' && inh.fill !== 'transparent');
      if (isFilled) filled++; else if (inh.stroke && inh.stroke !== 'none') stroked++;
      sub.forEach(function (s) { paths.push({ pts: s.pts.map(function (p) { return G.apply(mm, p); }), closed: s.closed }); });
    }
    walk(root, [1, 0, 0, 1, 0, 0], { fill: null, stroke: null });
    return { paths: I.chain(paths, 0.02), groove: stroked > 0 && filled === 0 };
  };

  // ---------------------------------------------------------------- DXF
  I.dxf = function (text) {
    var lines = text.split(/\r?\n/), pairs = [];
    for (var i = 0; i + 1 < lines.length; i += 2) pairs.push([parseInt(lines[i], 10), lines[i + 1].trim()]);
    var unit = 1, paths = [], blocks = {};
    // header units
    for (i = 0; i < pairs.length; i++) {
      if (pairs[i][0] === 9 && pairs[i][1] === '$INSUNITS') {
        var u = +pairs[i + 1][1];
        unit = { 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000 }[u] || 1;
      }
      if (pairs[i][0] === 0 && pairs[i][1] === 'ENTITIES') break;
    }
    // split into entities (group 0 starts each)
    function entities(from, to) {
      var ents = [], cur = null;
      for (var k = from; k < to; k++) {
        var p = pairs[k];
        if (p[0] === 0) { cur = { type: p[1], g: [] }; ents.push(cur); }
        else if (cur) cur.g.push(p);
      }
      return ents;
    }
    var secStart = -1, secName = '', all = [];
    for (i = 0; i < pairs.length; i++) {
      if (pairs[i][0] === 0 && pairs[i][1] === 'SECTION') { secName = pairs[i + 1] ? pairs[i + 1][1] : ''; secStart = i + 2; }
      else if (pairs[i][0] === 0 && pairs[i][1] === 'ENDSEC') {
        if (secName === 'ENTITIES') all = entities(secStart, i);
        if (secName === 'BLOCKS') {
          var be = entities(secStart, i), cb = null;
          be.forEach(function (e) {
            if (e.type === 'BLOCK') { cb = { name: val(e, 2), x: num(e, 10), y: num(e, 20), ents: [] }; blocks[cb.name] = cb; }
            else if (e.type === 'ENDBLK') cb = null;
            else if (cb) cb.ents.push(e);
          });
        }
      }
    }
    function val(e, code) { for (var k = 0; k < e.g.length; k++) if (e.g[k][0] === code) return e.g[k][1]; return null; }
    function num(e, code, d) { var v = val(e, code); return v === null ? (d || 0) : parseFloat(v); }
    function all_(e, code) { return e.g.filter(function (p) { return p[0] === code; }).map(function (p) { return parseFloat(p[1]); }); }

    function bulgeTo(out, p1, p2, b) {
      if (Math.abs(b) < 1e-9) { out.push(p2); return; }
      var dx = p2[0] - p1[0], dy = p2[1] - p1[1], d = Math.hypot(dx, dy);
      var f = (1 - b * b) / (4 * b);
      var cx = (p1[0] + p2[0]) / 2 - dy * f, cy = (p1[1] + p2[1]) / 2 + dx * f;
      var r = Math.hypot(p1[0] - cx, p1[1] - cy), a0 = Math.atan2(p1[1] - cy, p1[0] - cx);
      G.arc(out, cx, cy, r, a0, a0 + 4 * Math.atan(b), TOL / unit);
    }
    function bspline(deg, knots, ctrl, wts) {
      var n = ctrl.length, out = [];
      if (n < 2) return ctrl.slice();
      if (knots.length !== n + deg + 1) { // fall back to a clamped uniform knot vector
        knots = [];
        for (var k = 0; k <= n + deg; k++) knots.push(Math.min(Math.max(k - deg, 0), n - deg));
      }
      var t0 = knots[deg], t1 = knots[n], steps = Math.max(16, n * 24);
      for (var s = 0; s <= steps; s++) {
        var t = t0 + (t1 - t0) * s / steps, span = deg;
        while (span < n - 1 && t >= knots[span + 1]) span++;
        var dpts = [];
        for (var j = 0; j <= deg; j++) {
          var cp = ctrl[span - deg + j], w = wts ? wts[span - deg + j] : 1;
          dpts.push([cp[0] * w, cp[1] * w, w]);
        }
        for (var r = 1; r <= deg; r++) {
          for (j = deg; j >= r; j--) {
            var ii = span - deg + j, den = knots[ii + deg - r + 1] - knots[ii], al = den ? (t - knots[ii]) / den : 0;
            for (var c = 0; c < 3; c++) dpts[j][c] = (1 - al) * dpts[j - 1][c] + al * dpts[j][c];
          }
        }
        var D = dpts[deg];
        out.push([D[0] / D[2], D[1] / D[2]]);
      }
      return out;
    }

    function emit(ents, m) {
      var poly = null;
      var push = function (pts, closed) { paths.push({ pts: pts.map(function (p) { return G.apply(m, p); }), closed: closed }); };
      ents.forEach(function (e) {
        var t = e.type, pts, k;
        if (t === 'LINE') push([[num(e, 10), num(e, 20)], [num(e, 11), num(e, 21)]], false);
        else if (t === 'CIRCLE') push(G.circle(num(e, 10), num(e, 20), num(e, 40), TOL / unit), true);
        else if (t === 'ARC') {
          var a0 = num(e, 50) * Math.PI / 180, a1 = num(e, 51) * Math.PI / 180, cx = num(e, 10), cy = num(e, 20), r = num(e, 40);
          if (a1 <= a0) a1 += 2 * Math.PI;
          pts = [[cx + r * Math.cos(a0), cy + r * Math.sin(a0)]];
          G.arc(pts, cx, cy, r, a0, a1, TOL / unit);
          push(pts, false);
        } else if (t === 'ELLIPSE') {
          var ecx = num(e, 10), ecy = num(e, 20), mx = num(e, 11), my = num(e, 21), ratio = num(e, 40, 1);
          var p0 = num(e, 41, 0), p1 = num(e, 42, 2 * Math.PI);
          if (p1 <= p0) p1 += 2 * Math.PI;
          var n = Math.max(24, Math.ceil((p1 - p0) / (2 * Math.PI) * 180));
          pts = [];
          for (k = 0; k <= n; k++) {
            var th = p0 + (p1 - p0) * k / n, c = Math.cos(th), s = Math.sin(th) * ratio;
            pts.push([ecx + mx * c - my * s, ecy + my * c + mx * s]);
          }
          var full = Math.abs(p1 - p0 - 2 * Math.PI) < 1e-6;
          if (full) pts.pop();
          push(pts, full);
        } else if (t === 'LWPOLYLINE') {
          var flags = num(e, 70), vs = [], cur = null;
          e.g.forEach(function (p) {
            if (p[0] === 10) { cur = [parseFloat(p[1]), 0, 0]; vs.push(cur); }
            else if (p[0] === 20 && cur) cur[1] = parseFloat(p[1]);
            else if (p[0] === 42 && cur) cur[2] = parseFloat(p[1]);
          });
          pts = vs.length ? [[vs[0][0], vs[0][1]]] : [];
          var closed = !!(flags & 1), last = closed ? vs.length : vs.length - 1;
          for (k = 0; k < last; k++) bulgeTo(pts, [vs[k][0], vs[k][1]], [vs[(k + 1) % vs.length][0], vs[(k + 1) % vs.length][1]], vs[k][2]);
          if (closed) pts.pop();
          if (pts.length > 1) push(pts, closed);
        } else if (t === 'POLYLINE') { poly = { flags: num(e, 70), vs: [] }; }
        else if (t === 'VERTEX' && poly) poly.vs.push([num(e, 10), num(e, 20), num(e, 42)]);
        else if (t === 'SEQEND' && poly) {
          var vv = poly.vs, pc = !!(poly.flags & 1);
          pts = vv.length ? [[vv[0][0], vv[0][1]]] : [];
          for (k = 0; k < (pc ? vv.length : vv.length - 1); k++) bulgeTo(pts, [vv[k][0], vv[k][1]], [vv[(k + 1) % vv.length][0], vv[(k + 1) % vv.length][1]], vv[k][2]);
          if (pc) pts.pop();
          if (pts.length > 1) push(pts, pc);
          poly = null;
        } else if (t === 'SPLINE') {
          var deg = num(e, 71, 3), knots = all_(e, 40), xs = all_(e, 10), ys = all_(e, 20), ws = all_(e, 41);
          var ctrl = xs.map(function (x, q) { return [x, ys[q]]; });
          if (ctrl.length >= 2) pts = bspline(deg, knots, ctrl, ws.length === ctrl.length ? ws : null);
          else { var fx = all_(e, 11), fy = all_(e, 21); pts = fx.map(function (x, q) { return [x, fy[q]]; }); }
          var sc = !!(num(e, 70) & 1);
          if (pts.length > 1) push(pts, sc);
        } else if (t === 'INSERT') {
          var blk = blocks[val(e, 2)];
          if (blk) {
            var im = G.matMul(G.matMul(m, G.mat(num(e, 10), num(e, 20), num(e, 41, 1), num(e, 42, 1), num(e, 50))), [1, 0, 0, 1, -blk.x, -blk.y]);
            emit(blk.ents, im);
          }
        }
      });
    }
    emit(all, [unit, 0, 0, unit, 0, 0]);
    return { paths: I.chain(paths, 0.02), groove: false };
  };

  I.load = function (name, text) {
    if (/\.dxf$/i.test(name)) return I.dxf(text);
    if (/\.svg$/i.test(name) || /<svg[\s>]/i.test(text.slice(0, 2000))) return I.svg(text);
    throw new Error('Unsupported file type (use .svg or .dxf)');
  };
})(VC);
if (typeof module !== 'undefined') module.exports = VC;
