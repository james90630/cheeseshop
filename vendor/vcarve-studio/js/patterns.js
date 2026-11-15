// Procedural Victorian ornament generators. Each returns closed rings (mm, Y up),
// unioned and centred on the origin, ready to V-carve.
var VC = (typeof VC !== 'undefined') ? VC : {};
(function (VC) {
  'use strict';
  var G = VC.geom;
  var P = VC.patterns = {};
  var PI = Math.PI;

  // ---------------------------------------------------------------- primitives
  function bez(p0, p1, p2, p3, n) {
    var out = [];
    for (var i = 0; i <= n; i++) {
      var t = i / n, u = 1 - t;
      out.push([u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
        u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]]);
    }
    return out;
  }
  function add(a, b, k) { return [a[0] + b[0] * (k === undefined ? 1 : k), a[1] + b[1] * (k === undefined ? 1 : k)]; }
  function norm(v) { var l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; }
  function dirv(a) { return [Math.cos(a), Math.sin(a)]; }

  // log-spiral volute, outer start -> inner end. q = radius ratio per turn, dir +1 CCW / -1 CW
  function volute(c, R0, turns, q, dir, phase) {
    var n = Math.max(24, Math.ceil(turns * 200)), pts = [], rad = [];
    for (var i = 0; i <= n; i++) {
      var th = turns * 2 * PI * i / n, r = R0 * Math.pow(q, th / (2 * PI)), a = phase + dir * th;
      pts.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]);
      rad.push(r);
    }
    var lq = Math.log(q) / (2 * PI);
    // unit tangent of inward travel at the outer start
    var t0 = norm([lq * Math.cos(phase) - dir * Math.sin(phase), lq * Math.sin(phase) + dir * Math.cos(phase)]);
    return { pts: pts, r: rad, start: pts[0], tan: t0, end: pts[n], rEnd: rad[n] };
  }

  // closed outline of a variable-width stroke along a centreline
  function stroke(pts, w) {
    var n = pts.length, L = [], R = [];
    for (var i = 0; i < n; i++) {
      var a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      var t = norm([b[0] - a[0], b[1] - a[1]]), h = w[i] / 2;
      L.push([pts[i][0] - t[1] * h, pts[i][1] + t[0] * h]);
      R.push([pts[i][0] + t[1] * h, pts[i][1] - t[0] * h]);
    }
    var poly = L.concat(R.reverse());
    var out = [poly];
    if (w[0] > 1e-3) out.push(G.circle(pts[0][0], pts[0][1], w[0] / 2, 0.002));
    if (w[n - 1] > 1e-3) out.push(G.circle(pts[n - 1][0], pts[n - 1][1], w[n - 1] / 2, 0.002));
    return out.map(pos);
  }
  function pos(p) { return G.area(p) < 0 ? p.slice().reverse() : p; }

  // limit width to the local radius of curvature so offsets never fold over
  function clampCurv(pts, w, f) {
    for (var i = 1; i < pts.length - 1; i++) {
      var a = pts[i - 1], b = pts[i], c = pts[i + 1];
      var ab = Math.hypot(b[0] - a[0], b[1] - a[1]), bc = Math.hypot(c[0] - b[0], c[1] - b[1]), ac = Math.hypot(c[0] - a[0], c[1] - a[1]);
      var cr = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
      if (cr > 1e-12) { var R = ab * bc * ac / (2 * cr); if (w[i] > f * 2 * R) w[i] = f * 2 * R; }
    }
    return w;
  }
  function cumLen(pts) {
    var s = [0];
    for (var i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return s;
  }
  function smooth(t) { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); }

  // A scroll: tapered stem from `start` (leaving along startTan) into a volute ending in a ball "eye".
  // o: {start, startTan, stemLen, vol:{c,R0,turns,q,dir,phase}, wMax, wTail, eye}
  function scroll(o) {
    var v = volute(o.vol.c, o.vol.R0, o.vol.turns, o.vol.q, o.vol.dir, o.vol.phase);
    var d = Math.hypot(v.start[0] - o.start[0], v.start[1] - o.start[1]);
    var k1 = (o.k1 !== undefined ? o.k1 : 0.4) * d, k2 = (o.k2 !== undefined ? o.k2 : 0.45) * d;
    var stem = bez(o.start, add(o.start, norm(o.startTan), k1), add(v.start, v.tan, -k2), v.start, 140);
    var pts = stem.concat(v.pts.slice(1));
    var s = cumLen(stem), S = s[s.length - 1], w = [];
    var c = o.wMax / o.vol.R0;
    for (var i = 0; i < stem.length; i++) {
      var u = s[i] / S;
      w.push(o.wTail + (o.wMax - o.wTail) * smooth(u / (o.rise || 0.55)));
    }
    for (var j = 1; j < v.pts.length; j++) w.push(c * v.r[j]);
    clampCurv(pts, w, 0.85);
    var polys = stroke(pts, w);
    if (o.eye !== false) polys.push(G.circle(v.end[0], v.end[1], Math.max(c * v.rEnd * 0.5, (o.eye || 0.7) * v.rEnd), 0.002));
    return polys;
  }

  // two volutes joined by a stem (C or S scroll)
  function doubleScroll(vA, vB, wMax, bulge, k) {
    var a = volute(vA.c, vA.R0, vA.turns, vA.q, vA.dir, vA.phase);
    var b = volute(vB.c, vB.R0, vB.turns, vB.q, vB.dir, vB.phase);
    var d = Math.hypot(b.start[0] - a.start[0], b.start[1] - a.start[1]) * (k || 0.5);
    var stem = bez(a.start, add(a.start, a.tan, -d), add(b.start, b.tan, -d), b.start, 160);
    var pts = a.pts.slice().reverse().concat(stem.slice(1), b.pts.slice(1));
    var w = [], ca = wMax / vA.R0, cb = wMax / vB.R0, i;
    for (i = a.pts.length - 1; i >= 0; i--) w.push(ca * a.r[i]);
    var s = cumLen(stem), S = s[s.length - 1];
    for (i = 1; i < stem.length; i++) w.push(wMax * (1 + bulge * Math.sin(PI * s[i] / S)));
    for (i = 1; i < b.pts.length; i++) w.push(cb * b.r[i]);
    clampCurv(pts, w, 0.85);
    var polys = stroke(pts, w);
    polys.push(G.circle(a.end[0], a.end[1], 0.7 * a.rEnd, 0.002));
    polys.push(G.circle(b.end[0], b.end[1], 0.7 * b.rEnd, 0.002));
    return polys;
  }

  // leaf / petal outline along a (possibly bent) centreline; lobes = 0 for a plain petal
  function leaf(o) {
    var n = 160, len = o.len, W = o.width, lobes = o.lobes || 0, depth = o.lobeDepth || 0.35;
    var cen = [], nrm = [];
    for (var i = 0; i <= n; i++) {
      var u = i / n;
      cen.push([o.bend * len * u * u, len * u]);
    }
    for (i = 0; i <= n; i++) {
      var a = cen[Math.max(0, i - 1)], b = cen[Math.min(n, i + 1)], t = norm([b[0] - a[0], b[1] - a[1]]);
      nrm.push([-t[1], t[0]]);
    }
    var Ls = [], Rs = [];
    for (i = 0; i <= n; i++) {
      u = i / n;
      var h = W / 2 * Math.pow(Math.sin(PI * Math.pow(u, o.skew || 0.7)), o.full || 0.8) + (o.baseW || 0) * (1 - u);
      var hl = h, hr = h;
      if (lobes) {
        var f = (u * lobes + 0.15) % 1, lob = 1 - depth * Math.pow(1 - f, 2.2);
        var f2 = (u * lobes + 0.55) % 1, lob2 = 1 - depth * Math.pow(1 - f2, 2.2);
        hl *= lob; hr *= lob2;
      }
      Ls.push(add(cen[i], nrm[i], hl)); Rs.push(add(cen[i], nrm[i], -hr));
    }
    var outline = pos(Ls.concat(Rs.slice(1, n).reverse()));
    var cuts = [];
    if (o.vein) {
      var vn = Math.round(n * 0.82), vpts = cen.slice(Math.round(n * 0.04), vn), vw = [];
      for (i = 0; i < vpts.length; i++) vw.push(o.vein * W * (1 - i / vpts.length));
      cuts = cuts.concat(stroke(vpts, vw));
      if (lobes && o.sideVeins) {
        for (var k = 1; k < lobes; k++) {
          var uk = (k - 0.15) / lobes;
          if (uk > 0.8) break;
          var ci = Math.round(uk * n);
          [1, -1].forEach(function (sd) {
            var p0 = cen[ci], tip = add(cen[Math.min(n, ci + Math.round(n / lobes * 0.5))], nrm[Math.min(n, ci + Math.round(n / lobes * 0.5))], sd * W * 0.32);
            var sp = bez(p0, add(p0, nrm[ci], sd * W * 0.12), tip, tip, 20), sw = [];
            for (var q = 0; q < sp.length; q++) sw.push(o.vein * W * 0.7 * (1 - q / sp.length));
            cuts = cuts.concat(stroke(sp, sw));
          });
        }
      }
    }
    return cuts.length ? G.difference([outline], G.union(cuts, 'nonzero')) : [outline];
  }

  // ---------------------------------------------------------------- transforms
  function tf(polys, m) {
    var flip = (m[0] * m[3] - m[1] * m[2]) < 0;
    return polys.map(function (p) {
      var q = p.map(function (pt) { return G.apply(m, pt); });
      return flip ? q.reverse() : q;
    });
  }
  function mirrorX(polys) { return tf(polys, [-1, 0, 0, 1, 0, 0]); }
  function rot(polys, deg, x, y) { return tf(polys, G.mat(x || 0, y || 0, 1, 1, deg)); }
  function place(polys, x, y, s, deg) { return tf(polys, G.mat(x, y, s, s, deg || 0)); }
  function finish(polys, size) {
    var u = G.union(polys, 'nonzero');
    var b = G.bbox(u), w = b.x1 - b.x0, h = b.y1 - b.y0, s = size / Math.max(w, h);
    var cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    return u.map(function (p) { return p.map(function (q) { return [(q[0] - cx) * s, (q[1] - cy) * s]; }); });
  }

  // ---------------------------------------------------------------- element builders (unit size)
  function cScroll(curl, weight) {
    return doubleScroll(
      { c: [-0.36, 0], R0: 0.2, turns: 1.3 * curl, q: 0.42, dir: 1, phase: PI },
      { c: [0.36, 0], R0: 0.2, turns: 1.3 * curl, q: 0.42, dir: -1, phase: 0 },
      0.075 * weight, 0.35, 0.65);
  }
  function sScroll(curl, weight) {
    return doubleScroll(
      { c: [-0.42, -0.1], R0: 0.2, turns: 1.3 * curl, q: 0.42, dir: 1, phase: PI / 2 },
      { c: [0.42, 0.1], R0: 0.2, turns: 1.3 * curl, q: 0.42, dir: 1, phase: -PI / 2 },
      0.075 * weight, 0.45, 0.55);
  }
  function voluteScroll(curl, weight) {
    return scroll({
      start: [-0.7, -0.05], startTan: [1, -0.6], vol: { c: [0.3, 0.12], R0: 0.3, turns: 1.6 * curl, q: 0.42, dir: 1, phase: -PI / 2 },
      wMax: 0.11 * weight, wTail: 0.004, k1: 0.5, k2: 0.5
    });
  }
  function acanthus(curl, weight, lobes) {
    var l = leaf({ len: 1, width: 0.42 * Math.sqrt(weight), lobes: lobes || 5, lobeDepth: 0.38, bend: 0.12, vein: 0.06, sideVeins: true, skew: 0.6, full: 0.75 });
    // curled tip
    var tip = scroll({
      start: [0.1, 0.9], startTan: [0.5, 1], vol: { c: [0.2, 1.06], R0: 0.09, turns: 1.1 * curl, q: 0.45, dir: -1, phase: PI },
      wMax: 0.045 * weight, wTail: 0.03, k1: 0.3, k2: 0.3
    });
    return l.concat(tip);
  }

  // ---------------------------------------------------------------- catalogue
  var common = [
    { key: 'size', label: 'Size (mm)', min: 10, max: 1000, step: 1, def: 100 },
    { key: 'weight', label: 'Stroke weight', min: 0.4, max: 2.5, step: 0.05, def: 1 },
    { key: 'curl', label: 'Curl', min: 0.5, max: 1.6, step: 0.05, def: 1 }
  ];
  function withCommon(extra) { return common.concat(extra || []); }

  P.list = [
    {
      id: 'volute', name: 'Volute scroll', params: withCommon(),
      build: function (p) { return finish(voluteScroll(p.curl, p.weight), p.size); }
    },
    {
      id: 'cscroll', name: 'C-scroll', params: withCommon(),
      build: function (p) { return finish(cScroll(p.curl, p.weight), p.size); }
    },
    {
      id: 'sscroll', name: 'S-scroll', params: withCommon(),
      build: function (p) { return finish(sScroll(p.curl, p.weight), p.size); }
    },
    {
      id: 'acanthus', name: 'Acanthus leaf', params: withCommon([{ key: 'lobes', label: 'Lobes', min: 2, max: 9, step: 1, def: 5 }]),
      build: function (p) { return finish(acanthus(p.curl, p.weight, p.lobes), p.size); }
    },
    {
      id: 'heart', name: 'Heart scroll', params: withCommon(),
      build: function (p) {
        var half = scroll({
          start: [0, -0.62], startTan: [-0.6, 0.8], vol: { c: [-0.3, 0.3], R0: 0.24, turns: 1.4 * p.curl, q: 0.42, dir: -1, phase: PI },
          wMax: 0.085 * p.weight, wTail: 0.02, k1: 0.45, k2: 0.55
        });
        var drop = leaf({ len: 0.3, width: 0.12 * p.weight, bend: 0, vein: 0, skew: 0.5 });
        return finish(half.concat(mirrorX(half), place(drop, 0, -0.65, 1, 180)), p.size);
      }
    },
    {
      id: 'corner', name: 'Corner flourish', params: withCommon(),
      build: function (p) {
        var w = p.weight;
        var arm = scroll({
          start: [0.07, 0.035], startTan: [1, -0.08], vol: { c: [0.82, 0.19], R0: 0.17, turns: 1.4 * p.curl, q: 0.42, dir: 1, phase: -PI / 2 },
          wMax: 0.07 * w, wTail: 0.05 * w, k1: 0.45, k2: 0.4, rise: 0.3
        });
        var sub = scroll({
          start: [0.38, 0.02], startTan: [0.6, 1], vol: { c: [0.47, 0.33], R0: 0.08, turns: 1.2 * p.curl, q: 0.45, dir: 1, phase: 0 },
          wMax: 0.045 * w, wTail: 0.035 * w, k1: 0.35, k2: 0.4
        });
        var half = arm.concat(sub);
        var diag = tf(half, [0, 1, 1, 0, 0, 0]); // mirror about y = x
        var lf = place(acanthus(p.curl, w, 4), 0.06, 0.06, 0.42, -45);
        return finish(half.concat(diag, lf, [pos(G.circle(0.05, 0.05, 0.06 * w, 0.002))]), p.size);
      }
    },
    {
      id: 'fleur', name: 'Fleur-de-lis', params: withCommon(),
      build: function (p) {
        var w = p.weight;
        var center = place(leaf({ len: 0.95, width: 0.3 * w, bend: 0, vein: 0.05, skew: 0.55, full: 0.7 }), 0, 0.12, 1);
        var side = scroll({
          start: [-0.06, 0.18], startTan: [-0.35, 1], vol: { c: [-0.36, 0.52], R0: 0.17, turns: 1.3 * p.curl, q: 0.42, dir: 1, phase: 0 },
          wMax: 0.08 * w, wTail: 0.03, k1: 0.5, k2: 0.6
        });
        var low = scroll({
          start: [-0.04, 0.1], startTan: [-0.4, -1], vol: { c: [-0.2, -0.16], R0: 0.09, turns: 1.2 * p.curl, q: 0.45, dir: -1, phase: 0 },
          wMax: 0.05 * w, wTail: 0.03, k1: 0.4, k2: 0.5
        });
        var band = [pos([[-0.24, 0.07], [0.24, 0.07], [0.24, 0.15], [-0.24, 0.15]])];
        var tail = place(leaf({ len: 0.3, width: 0.1 * w, bend: 0, skew: 0.5 }), 0, 0.08, 1, 180);
        return finish([].concat(center, side, mirrorX(side), low, mirrorX(low), band, tail), p.size);
      }
    },
    {
      id: 'rosette', name: 'Rosette', params: withCommon([{ key: 'petals', label: 'Petals', min: 3, max: 16, step: 1, def: 8 }]),
      build: function (p) {
        var out = [], n = p.petals | 0;
        var petal = leaf({ len: 0.62, width: Math.min(0.34, 2.6 / n) * p.weight, bend: 0, vein: 0.07, skew: 0.55, full: 0.65 });
        for (var i = 0; i < n; i++) out = out.concat(rot(place(petal, 0, 0.3, 1), 360 * i / n));
        var ringO = pos(G.circle(0, 0, 0.25, 0.002)), ringI = G.circle(0, 0, 0.19, 0.002).reverse();
        out.push(ringO, ringI, pos(G.circle(0, 0, 0.11, 0.002)));
        return finish(out, p.size);
      }
    },
    {
      id: 'border', name: 'Scroll border', params: withCommon([{ key: 'repeats', label: 'Repeats', min: 1, max: 20, step: 1, def: 4 }]),
      build: function (p) {
        var n = p.repeats | 0, lam = 1, A = 0.12, w = 0.045 * p.weight, out = [];
        var stem = [], sw = [], N = 80 * n;
        for (var i = 0; i <= N; i++) {
          var x = n * lam * i / N;
          stem.push([x, A * Math.sin(2 * PI * x / lam)]);
          sw.push(w * (0.35 + 0.65 * smooth(Math.min(i, N - i) / 40)));
        }
        out = out.concat(stroke(stem, sw));
        for (var k = 0; k < 2 * n; k++) {
          var up = k % 2 === 0, xc = lam * (k / 2 + 0.25), sg = up ? 1 : -1;
          var x0 = xc - 0.12, y0 = A * Math.sin(2 * PI * x0 / lam);
          var t = scroll({
            start: [x0, y0], startTan: [1, sg * 1.1], vol: { c: [xc + 0.16, sg * 0.3], R0: 0.13, turns: 1.4 * p.curl, q: 0.45, dir: sg, phase: -sg * PI / 2 },
            wMax: w * 0.9, wTail: w * 0.6, k1: 0.35, k2: 0.5
          });
          out = out.concat(t);
          var lf = leaf({ len: 0.22, width: 0.09 * p.weight, bend: 0.1, vein: 0.08 });
          out = out.concat(place(lf, xc + 0.18, -sg * 0.05 + A * Math.sin(2 * PI * (xc + 0.18) / lam), 1, up ? -140 : -40));
        }
        return finish(out, p.size * n / 2);
      }
    },
    {
      id: 'frame', name: 'Ornate frame', params: [
        { key: 'width', label: 'Width (mm)', min: 40, max: 2000, step: 1, def: 250 },
        { key: 'height', label: 'Height (mm)', min: 40, max: 2000, step: 1, def: 180 },
        { key: 'corner', label: 'Corner size (mm)', min: 10, max: 400, step: 1, def: 60 },
        { key: 'band', label: 'Band width (mm)', min: 0.5, max: 20, step: 0.5, def: 3 },
        { key: 'weight', label: 'Stroke weight', min: 0.4, max: 2.5, step: 0.05, def: 1 },
        { key: 'curl', label: 'Curl', min: 0.5, max: 1.6, step: 0.05, def: 1 }
      ],
      build: function (p) {
        var W = p.width / 2, H = p.height / 2, c = p.corner, b = p.band, gap = b * 1.2;
        var corner = P.byId('corner').build({ size: c, weight: p.weight, curl: p.curl });
        var cb = G.bbox(corner);
        var cr = tf(corner, [1, 0, 0, 1, -cb.x0, -cb.y0]); // corner tip at origin, extends +x/+y
        var inset = b + gap * 2;
        var out = [];
        [[1, 1], [-1, 1], [1, -1], [-1, -1]].forEach(function (s) {
          out = out.concat(tf(cr, [s[0], 0, 0, s[1], -s[0] * (W - inset), -s[1] * (H - inset)]));
        });
        var o = [[-W, -H], [W, -H], [W, H], [-W, H]], i = [[-W + b, -H + b], [W - b, -H + b], [W - b, H - b], [-W + b, H - b]].reverse();
        out.push(o, i);
        return G.union(out, 'nonzero');
      }
    }
  ];
  P.byId = function (id) { for (var i = 0; i < P.list.length; i++) if (P.list[i].id === id) return P.list[i]; return null; };
  P.defaults = function (id) { var o = {}; P.byId(id).params.forEach(function (q) { o[q.key] = q.def; }); return o; };
})(VC);
if (typeof module !== 'undefined') module.exports = VC;
