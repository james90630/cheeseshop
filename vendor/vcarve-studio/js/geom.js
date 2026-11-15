// Geometry core: polygons, transforms, curve flattening, Clipper wrappers.
// All coordinates are millimetres, Y axis up (machine convention).
var VC = (typeof VC !== 'undefined') ? VC : {};
(function (VC) {
  'use strict';
  var CL = (typeof ClipperLib !== 'undefined') ? ClipperLib : null;
  var CS = 1000; // clipper integer scale: 1 unit = 1 micron

  var G = VC.geom = {};

  G.area = function (pts) {
    var a = 0;
    for (var i = 0, n = pts.length, j = n - 1; i < n; j = i++) {
      a += (pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1]);
    }
    return a / 2;
  };

  G.bbox = function (paths) {
    var b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (var i = 0; i < paths.length; i++) {
      var p = paths[i].pts || paths[i];
      for (var k = 0; k < p.length; k++) {
        var x = p[k][0], y = p[k][1];
        if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x;
        if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y;
      }
    }
    if (b.x0 === Infinity) b = { x0: 0, y0: 0, x1: 0, y1: 0 };
    return b;
  };

  // ---- affine matrices [a,b,c,d,e,f]: x' = a x + c y + e, y' = b x + d y + f
  G.mat = function (tx, ty, sx, sy, rotDeg) {
    var r = rotDeg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
    return [c * sx, s * sx, -s * sy, c * sy, tx, ty];
  };
  G.matMul = function (m, n) { // m * n (apply n first)
    return [
      m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
      m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
      m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]
    ];
  };
  G.matInv = function (m) {
    var det = m[0] * m[3] - m[1] * m[2];
    if (Math.abs(det) < 1e-15) return [1, 0, 0, 1, 0, 0];
    var a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
    return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
  };
  G.apply = function (m, p) { return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]]; };
  G.applyPaths = function (m, paths) {
    return paths.map(function (p) {
      return { pts: p.pts.map(function (q) { return G.apply(m, q); }), closed: p.closed };
    });
  };

  // ---- curve flattening (tolerance in the units of the input)
  G.cubic = function (out, p0, p1, p2, p3, tol) {
    var d = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) + Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) + Math.hypot(p3[0] - p2[0], p3[1] - p2[1]);
    var n = Math.max(2, Math.min(400, Math.ceil(Math.sqrt(d / tol) * 1.2)));
    for (var i = 1; i <= n; i++) {
      var t = i / n, u = 1 - t;
      out.push([
        u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
        u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]
      ]);
    }
  };
  G.quad = function (out, p0, p1, p2, tol) {
    G.cubic(out, p0,
      [p0[0] + 2 / 3 * (p1[0] - p0[0]), p0[1] + 2 / 3 * (p1[1] - p0[1])],
      [p2[0] + 2 / 3 * (p1[0] - p2[0]), p2[1] + 2 / 3 * (p1[1] - p2[1])], p2, tol);
  };
  // circular arc by center, radius, angles (radians); appends points after the start
  G.arc = function (out, cx, cy, r, a0, a1, tol) {
    var sweep = a1 - a0;
    var step = 2 * Math.acos(Math.max(-1, 1 - tol / Math.max(r, 1e-9)));
    var n = Math.max(2, Math.min(720, Math.ceil(Math.abs(sweep) / Math.max(step, 1e-3))));
    for (var i = 1; i <= n; i++) {
      var a = a0 + sweep * i / n;
      out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  };
  G.circle = function (cx, cy, r, tol) {
    var out = [[cx + r, cy]];
    G.arc(out, cx, cy, r, 0, Math.PI * 2, tol || 0.01);
    out.pop();
    return out;
  };
  // SVG elliptical arc (endpoint parameterisation) -> points
  G.svgArc = function (out, x1, y1, rx, ry, phiDeg, fa, fs, x2, y2, tol) {
    if (rx === 0 || ry === 0) { out.push([x2, y2]); return; }
    var phi = phiDeg * Math.PI / 180, cp = Math.cos(phi), sp = Math.sin(phi);
    var dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
    var x1p = cp * dx + sp * dy, y1p = -sp * dx + cp * dy;
    rx = Math.abs(rx); ry = Math.abs(ry);
    var lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lam > 1) { var sl = Math.sqrt(lam); rx *= sl; ry *= sl; }
    var num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    var den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
    var co = Math.sqrt(Math.max(0, num / den)) * (fa === fs ? -1 : 1);
    var cxp = co * rx * y1p / ry, cyp = -co * ry * x1p / rx;
    var cx = cp * cxp - sp * cyp + (x1 + x2) / 2, cy = sp * cxp + cp * cyp + (y1 + y2) / 2;
    var ang = function (ux, uy, vx, vy) {
      var a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
      return a;
    };
    var t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    var dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if (!fs && dt > 0) dt -= 2 * Math.PI; else if (fs && dt < 0) dt += 2 * Math.PI;
    var r = Math.max(rx, ry);
    var step = 2 * Math.acos(Math.max(-1, 1 - tol / r));
    var n = Math.max(2, Math.min(720, Math.ceil(Math.abs(dt) / Math.max(step, 1e-3))));
    for (var i = 1; i <= n; i++) {
      var t = t1 + dt * i / n, ex = rx * Math.cos(t), ey = ry * Math.sin(t);
      out.push([cp * ex - sp * ey + cx, sp * ex + cp * ey + cy]);
    }
  };

  // ---- simplification
  function dpRec(pts, i0, i1, tol2, keep, dist2) {
    var maxD = -1, idx = -1;
    for (var i = i0 + 1; i < i1; i++) {
      var d = dist2(pts[i], pts[i0], pts[i1]);
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > tol2) {
      keep[idx] = 1;
      dpRec(pts, i0, idx, tol2, keep, dist2);
      dpRec(pts, idx, i1, tol2, keep, dist2);
    }
  }
  function segDist2(p, a, b) {
    var dim = p.length, ab2 = 0, apab = 0, k;
    for (k = 0; k < dim; k++) { var e = b[k] - a[k]; ab2 += e * e; apab += (p[k] - a[k]) * e; }
    var t = ab2 > 0 ? Math.max(0, Math.min(1, apab / ab2)) : 0, d2 = 0;
    for (k = 0; k < dim; k++) { var q = p[k] - (a[k] + t * (b[k] - a[k])); d2 += q * q; }
    return d2;
  }
  // Douglas-Peucker for 2D or 3D point arrays (open polyline)
  G.simplify = function (pts, tol) {
    if (pts.length < 3) return pts.slice();
    var keep = new Uint8Array(pts.length);
    keep[0] = keep[pts.length - 1] = 1;
    dpRec(pts, 0, pts.length - 1, tol * tol, keep, segDist2);
    var out = [];
    for (var i = 0; i < pts.length; i++) if (keep[i]) out.push(pts[i]);
    return out;
  };
  G.segDist2 = segDist2;

  G.pathLength = function (pts, closed) {
    var L = 0;
    for (var i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (closed && pts.length > 1) L += Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]);
    return L;
  };

  // ---- Clipper wrappers. Input/output: arrays of point arrays [[x,y],...]
  function toC(polys) {
    return polys.map(function (p) {
      return p.map(function (q) { return { X: Math.round(q[0] * CS), Y: Math.round(q[1] * CS) }; });
    });
  }
  function fromC(polys) {
    return polys.map(function (p) {
      return p.map(function (q) { return [q.X / CS, q.Y / CS]; });
    }).filter(function (p) { return p.length >= 3; });
  }
  G.hasClipper = function () { return !!CL; };

  function fillType(rule) { return rule === 'evenodd' ? CL.PolyFillType.pftEvenOdd : CL.PolyFillType.pftNonZero; }

  G.union = function (polys, rule) {
    if (!polys.length) return [];
    var c = new CL.Clipper(), sol = [];
    c.AddPaths(toC(polys), CL.PolyType.ptSubject, true);
    c.Execute(CL.ClipType.ctUnion, sol, fillType(rule), fillType(rule));
    return fromC(CL.Clipper.CleanPolygons(sol, 2));
  };
  G.difference = function (a, b) {
    var c = new CL.Clipper(), sol = [];
    c.AddPaths(toC(a), CL.PolyType.ptSubject, true);
    c.AddPaths(toC(b), CL.PolyType.ptClip, true);
    c.Execute(CL.ClipType.ctDifference, sol, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero);
    return fromC(sol);
  };
  G.intersect = function (a, b) {
    var c = new CL.Clipper(), sol = [];
    c.AddPaths(toC(a), CL.PolyType.ptSubject, true);
    c.AddPaths(toC(b), CL.PolyType.ptClip, true);
    c.Execute(CL.ClipType.ctIntersection, sol, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero);
    return fromC(sol);
  };
  // offset closed polygons (positive = grow). arcTol in mm.
  G.offset = function (polys, delta, arcTol) {
    if (!polys.length) return [];
    var co = new CL.ClipperOffset(2, (arcTol || 0.01) * CS), sol = [];
    co.AddPaths(toC(polys), CL.JoinType.jtRound, CL.EndType.etClosedPolygon);
    co.Execute(sol, delta * CS);
    return fromC(sol);
  };
  // thicken open polylines into closed outlines of the given total width
  G.thickenOpen = function (lines, width, arcTol) {
    if (!lines.length) return [];
    var co = new CL.ClipperOffset(2, (arcTol || 0.01) * CS), sol = [];
    co.AddPaths(toC(lines), CL.JoinType.jtRound, CL.EndType.etOpenRound);
    co.Execute(sol, width / 2 * CS);
    return fromC(sol);
  };

  // even-odd point-in-polygon over many rings
  G.inside = function (rings, x, y) {
    var c = false;
    for (var r = 0; r < rings.length; r++) {
      var p = rings[r];
      for (var i = 0, n = p.length, j = n - 1; i < n; j = i++) {
        if (((p[i][1] > y) !== (p[j][1] > y)) && (x < (p[j][0] - p[i][0]) * (y - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0])) c = !c;
      }
    }
    return c;
  };
})(VC);
if (typeof module !== 'undefined') module.exports = VC;
