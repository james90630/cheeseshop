// V-carve toolpath engine.
// Closed regions: for every boundary sample the largest inscribed circle tangent there is found;
// the circle centre is the tool position and its radius sets the depth (depth = r / tan(angle/2)).
// The tool therefore follows the medial axis, rising to the surface in sharp corners.
var VC = (typeof VC !== 'undefined') ? VC : {};
(function (VC) {
  'use strict';
  var G = VC.geom;
  var E = VC.engine = {};

  // ---------------------------------------------------------------- segment index
  function SegIndex(rings, cell) {
    var n = 0, r, i;
    for (r = 0; r < rings.length; r++) n += rings[r].length;
    this.n = n;
    this.ax = new Float64Array(n); this.ay = new Float64Array(n);
    this.bx = new Float64Array(n); this.by = new Float64Array(n);
    this.mx = new Float64Array(n); this.my = new Float64Array(n); // inward (left) unit normal
    this.len = new Float64Array(n);
    this.ringStart = []; this.ringLen = [];
    var k = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (r = 0; r < rings.length; r++) {
      var p = rings[r];
      this.ringStart.push(k); this.ringLen.push(p.length);
      for (i = 0; i < p.length; i++, k++) {
        var a = p[i], b = p[(i + 1) % p.length];
        this.ax[k] = a[0]; this.ay[k] = a[1]; this.bx[k] = b[0]; this.by[k] = b[1];
        var dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1e-12;
        this.len[k] = L; this.mx[k] = -dy / L; this.my[k] = dx / L;
        if (a[0] < x0) x0 = a[0]; if (a[0] > x1) x1 = a[0];
        if (a[1] < y0) y0 = a[1]; if (a[1] > y1) y1 = a[1];
      }
    }
    var span = Math.max(x1 - x0, y1 - y0, 1);
    cell = Math.max(cell, span / 512);
    this.cell = cell; this.gx0 = x0 - cell; this.gy0 = y0 - cell;
    this.nx = Math.ceil((x1 - x0) / cell) + 3; this.ny = Math.ceil((y1 - y0) / cell) + 3;
    var cells = this.cells = new Array(this.nx * this.ny);
    for (k = 0; k < n; k++) {
      var cx0 = this.cx(Math.min(this.ax[k], this.bx[k])), cx1 = this.cx(Math.max(this.ax[k], this.bx[k]));
      var cy0 = this.cy(Math.min(this.ay[k], this.by[k])), cy1 = this.cy(Math.max(this.ay[k], this.by[k]));
      for (var yy = cy0; yy <= cy1; yy++) for (var xx = cx0; xx <= cx1; xx++) {
        var id = yy * this.nx + xx;
        (cells[id] || (cells[id] = [])).push(k);
      }
    }
    this.stamp = new Int32Array(n); this.qid = 0;
    this.buf = new Int32Array(n); // candidate buffer
  }
  SegIndex.prototype.cx = function (x) { return Math.max(0, Math.min(this.nx - 1, Math.floor((x - this.gx0) / this.cell))); };
  SegIndex.prototype.cy = function (y) { return Math.max(0, Math.min(this.ny - 1, Math.floor((y - this.gy0) / this.cell))); };
  // fills this.buf with segment ids touching the box; returns count
  SegIndex.prototype.query = function (x0, y0, x1, y1) {
    var q = ++this.qid, c = 0, buf = this.buf, st = this.stamp;
    var cx0 = this.cx(x0), cx1 = this.cx(x1), cy0 = this.cy(y0), cy1 = this.cy(y1);
    for (var yy = cy0; yy <= cy1; yy++) for (var xx = cx0; xx <= cx1; xx++) {
      var list = this.cells[yy * this.nx + xx];
      if (!list) continue;
      for (var i = 0; i < list.length; i++) {
        var s = list[i];
        if (st[s] !== q) { st[s] = q; buf[c++] = s; }
      }
    }
    return c;
  };
  // radius of the largest circle tangent at P with inward normal (nx,ny), clipped to rmax
  SegIndex.prototype.inscribed = function (px, py, nx, ny, ex1, ex2, rmax) {
    var R = 2 * rmax, cnt = this.query(px - R, py - R, px + R, py + R), buf = this.buf;
    var r = rmax;
    for (var i = 0; i < cnt; i++) {
      var s = buf[i];
      if (s === ex1 || s === ex2) continue;
      var ax = this.ax[s], ay = this.ay[s];
      // circle touching the segment's start vertex
      var wx = ax - px, wy = ay - py, wn = wx * nx + wy * ny;
      if (wn > 1e-12) {
        var re = (wx * wx + wy * wy) / (2 * wn);
        if (re < r) r = re;
      }
      // circle tangent to the segment's interior
      var mx = this.mx[s], my = this.my[s], den = 1 - (nx * mx + ny * my);
      if (den > 1e-9) {
        var rl = ((px - ax) * mx + (py - ay) * my) / den;
        if (rl >= 0 && rl < r) {
          var cx = px + rl * nx - ax, cy = py + rl * ny - ay;
          var dx = this.bx[s] - ax, dy = this.by[s] - ay;
          var t = (cx * dx + cy * dy) / (dx * dx + dy * dy);
          if (t >= 0 && t <= 1) r = rl;
        }
      }
    }
    return r;
  };
  // distance from point to nearest boundary segment, searching up to `lim`
  SegIndex.prototype.nearest = function (px, py, lim) {
    var cnt = this.query(px - lim, py - lim, px + lim, py + lim), buf = this.buf, best = lim * lim;
    for (var i = 0; i < cnt; i++) {
      var s = buf[i], ax = this.ax[s], ay = this.ay[s], dx = this.bx[s] - ax, dy = this.by[s] - ay;
      var t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy);
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      var ex = ax + t * dx - px, ey = ay + t * dy - py, d2 = ex * ex + ey * ey;
      if (d2 < best) best = d2;
    }
    return Math.sqrt(best);
  };

  // ---------------------------------------------------------------- tool helpers
  E.toolGeom = function (s) {
    var tanH = Math.tan(s.angle / 2 * Math.PI / 180), tipR = (s.tipDia || 0) / 2;
    return {
      tanH: tanH, tipR: tipR,
      depthAt: function (r) { return r <= tipR ? 0 : -(r - tipR) / tanH; },
      radiusAt: function (z) { return tipR + Math.max(0, -z) * tanH; },
      rmax: tipR + s.maxDepth * tanH
    };
  };

  // Normalise closed contours into a clean oriented region (outer CCW, holes CW).
  E.prepareRegion = function (closedSets) {
    // closedSets: array of arrays of rings; each set is resolved even-odd, then all sets unioned
    var all = [];
    for (var i = 0; i < closedSets.length; i++) {
      if (!closedSets[i].length) continue;
      var u = G.union(closedSets[i], 'evenodd');
      for (var k = 0; k < u.length; k++) all.push(u[k]);
    }
    return all.length ? G.union(all, 'nonzero') : [];
  };

  // trace the medial-axis path for every ring of a region
  function vcarveRegion(rings, tool, s, onProgress) {
    var rmax = tool.rmax, res = s.res;
    var idx = new SegIndex(rings, Math.max(rmax, res * 4));
    var paths = [];
    var tol = function (r) { return 0.01 + 0.03 * r; };
    for (var ri = 0; ri < rings.length; ri++) {
      var st = idx.ringStart[ri], nseg = idx.ringLen[ri], pts = [];
      for (var j = 0; j < nseg; j++) {
        var sI = st + j, sP = st + (j + nseg - 1) % nseg;
        var dx = idx.bx[sI] - idx.ax[sI], dy = idx.by[sI] - idx.ay[sI], L = idx.len[sI];
        var nx = idx.mx[sI], ny = idx.my[sI];
        // reflex vertex: sweep the normal around the corner
        var pdx = idx.bx[sP] - idx.ax[sP], pdy = idx.by[sP] - idx.ay[sP];
        var cross = pdx * dy - pdy * dx, dot = pdx * dx + pdy * dy;
        if (cross < 0) {
          var phi = Math.atan2(-cross, dot);
          var m = Math.max(1, Math.min(90, Math.ceil(phi * rmax / res)));
          var pnx = idx.mx[sP], pny = idx.my[sP];
          for (var q = 1; q < m; q++) {
            var a = -phi * q / m, c = Math.cos(a), sn = Math.sin(a);
            var vx = pnx * c - pny * sn, vy = pnx * sn + pny * c;
            var rr = idx.inscribed(idx.ax[sI], idx.ay[sI], vx, vy, sI, sP, rmax);
            pts.push([idx.ax[sI] + rr * vx, idx.ay[sI] + rr * vy, rr]);
          }
        }
        var ns = Math.max(1, Math.ceil(L / res));
        for (var k = 0; k < ns; k++) {
          var t = k === 0 ? Math.min(0.5 / ns, 1e-4 / L) : k / ns;
          var px = idx.ax[sI] + dx * t, py = idx.ay[sI] + dy * t;
          var r = idx.inscribed(px, py, nx, ny, sI, -1, rmax);
          pts.push([px + r * nx, py + r * ny, r]);
        }
      }
      // split where a straight move between centres would cut outside the region
      var pieces = [], cur = [pts[0]], broken = false;
      for (var i = 1; i <= pts.length; i++) {
        var A = pts[i - 1], B = pts[i % pts.length];
        var d = Math.hypot(B[0] - A[0], B[1] - A[1]), ok = true;
        if (d > res * 1.5) {
          var steps = Math.ceil(d / (res * 0.75));
          for (var w = 1; w < steps && ok; w++) {
            var f = w / steps, mx = A[0] + (B[0] - A[0]) * f, my = A[1] + (B[1] - A[1]) * f, rm = A[2] + (B[2] - A[2]) * f;
            if (idx.nearest(mx, my, rm + 1) < rm - tol(rm)) ok = false;
          }
        }
        if (i === pts.length) {
          if (ok && !broken) cur.push(B);
          else if (ok && pieces.length) { cur = cur.concat(pieces.shift()); }
          pieces.push(cur);
        } else if (ok) cur.push(B);
        else { pieces.push(cur); cur = [B]; broken = true; }
      }
      for (var pc = 0; pc < pieces.length; pc++) {
        var xyz = pieces[pc].map(function (p) { return [p[0], p[1], tool.depthAt(p[2]), p[2]]; });
        if (xyz.length < 2) continue;
        paths.push(xyz);
      }
      if (onProgress) onProgress((ri + 1) / rings.length);
    }
    return paths;
  }

  function dedupe(pts) {
    var out = [pts[0]];
    for (var i = 1; i < pts.length; i++) {
      var p = out[out.length - 1], q = pts[i];
      if (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) > 1e-4) out.push(q);
    }
    return out;
  }

  // ---------------------------------------------------------------- main entry
  // job: { region: [rings], grooves: [{pts, closed, depth}] }
  // returns { ops: [{kind, pts:[[x,y,z]...]}], stats }
  E.compute = function (job, s, onProgress) {
    var tool = E.toolGeom(s);
    var cuts = []; // each: {kind, pts (xyz), closed}
    if (job.region.length) {
      var vpaths = vcarveRegion(job.region, tool, s, function (f) { if (onProgress) onProgress(f * 0.85); });
      vpaths.forEach(function (p) {
        var pts = dedupe(p.map(function (q) { return [q[0], q[1], q[2]]; }));
        var closed = Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-3;
        cuts.push({ kind: 'vcarve', pts: G.simplify(pts, s.simplifyTol || 0.005), closed: closed });
      });
      if (s.flatClear) {
        var stepR = Math.max(0.05, s.clearStepover * 2 * tool.rmax);
        var z = -s.maxDepth;
        for (var k = 1; k < 2000; k++) {
          var loops = G.offset(job.region, -(tool.rmax + k * stepR), 0.01);
          if (!loops.length) break;
          loops.forEach(function (l) {
            var pts = l.map(function (p) { return [p[0], p[1], z]; });
            pts.push(pts[0].slice());
            cuts.push({ kind: 'clear', pts: G.simplify(pts, s.simplifyTol || 0.005), closed: true });
          });
        }
      }
    }
    job.grooves.forEach(function (g) {
      var pts = g.pts.map(function (p) { return [p[0], p[1], -g.depth]; });
      if (g.closed) pts.push(pts[0].slice());
      cuts.push({ kind: 'groove', pts: G.simplify(pts, s.simplifyTol || 0.005), closed: g.closed });
    });

    // order cuts (greedy nearest neighbour; open cuts may be reversed)
    var ordered = [], used = new Uint8Array(cuts.length), cx = 0, cy = 0;
    for (var n = 0; n < cuts.length; n++) {
      var best = -1, bd = Infinity, rev = false;
      for (var i = 0; i < cuts.length; i++) {
        if (used[i]) continue;
        var p = cuts[i].pts, a = p[0], b = p[p.length - 1];
        var da = (a[0] - cx) * (a[0] - cx) + (a[1] - cy) * (a[1] - cy);
        if (da < bd) { bd = da; best = i; rev = false; }
        if (!cuts[i].closed) {
          var db = (b[0] - cx) * (b[0] - cx) + (b[1] - cy) * (b[1] - cy);
          if (db < bd) { bd = db; best = i; rev = true; }
        }
      }
      used[best] = 1;
      var c = cuts[best];
      if (rev) c.pts = c.pts.slice().reverse();
      ordered.push(c);
      var e = c.pts[c.pts.length - 1]; cx = e[0]; cy = e[1];
    }

    // expand depth passes: each cut is finished in successive passes before moving on
    var ops = [], passDepth = s.passDepth > 0 ? s.passDepth : 1e9;
    ordered.forEach(function (c) {
      var deepest = 0;
      c.pts.forEach(function (p) { if (p[2] < deepest) deepest = p[2]; });
      var np = Math.max(1, Math.ceil(-deepest / passDepth - 1e-6));
      var pts = c.pts;
      for (var k = 1; k <= np; k++) {
        var floor = k === np ? -Infinity : -k * passDepth;
        var pp = pts.map(function (p) { return [p[0], p[1], Math.max(p[2], floor)]; });
        if (k < np) pp = G.simplify(pp, s.simplifyTol || 0.005);
        ops.push({ kind: c.kind, pts: pp, closed: c.closed, pass: k, passes: np });
        if (!c.closed) pts = pts.slice().reverse();
      }
    });

    if (onProgress) onProgress(1);
    return { ops: ops, stats: E.stats(ops, s) };
  };

  E.stats = function (ops, s) {
    var cut = 0, travel = 0, cx = 0, cy = 0, deepest = 0, pts = 0;
    ops.forEach(function (o) {
      var p = o.pts;
      travel += Math.hypot(p[0][0] - cx, p[0][1] - cy);
      for (var i = 1; i < p.length; i++) {
        cut += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1], p[i][2] - p[i - 1][2]);
        if (p[i][2] < deepest) deepest = p[i][2];
      }
      pts += p.length;
      cx = p[p.length - 1][0]; cy = p[p.length - 1][1];
    });
    var rapid = s.rapidRate || 3000;
    var mins = cut / Math.max(1, s.feed) + travel / rapid + ops.length * (2 * s.safeZ) / Math.max(1, s.plunge);
    return { cutLength: cut, travel: travel, minutes: mins, deepest: -deepest, ops: ops.length, points: pts };
  };

  // ---------------------------------------------------------------- G-code
  E.gcode = function (ops, s) {
    var inch = s.units === 'in', k = inch ? 1 / 25.4 : 1, dp = inch ? 4 : 3;
    var ox = 0, oy = 0;
    if (s.origin === 'center') { ox = s.matW / 2; oy = s.matH / 2; }
    else if (s.origin === 'top-left') { oy = s.matH; }
    else if (s.origin === 'top-right') { ox = s.matW; oy = s.matH; }
    else if (s.origin === 'bottom-right') { ox = s.matW; }
    var f = function (v) { var t = v.toFixed(dp); return t.indexOf('.') >= 0 ? t.replace(/0+$/, '').replace(/\.$/, '') : t; };
    var X = function (x) { return f((x - ox) * k); }, Y = function (y) { return f((y - oy) * k); }, Z = function (z) { return f(z * k); };
    var feed = f(s.feed * k), plunge = f(s.plunge * k), safe = Z(s.safeZ);
    var L = [];
    L.push('(V-Carve Studio - ' + new Date().toISOString().slice(0, 16).replace('T', ' ') + ')');
    L.push('(Tool: ' + s.angle + ' deg V-bit, tip ' + s.tipDia + ' mm)');
    L.push('(Material: ' + s.matW + ' x ' + s.matH + ' mm, origin ' + s.origin + ', Z0 = top surface)');
    L.push('(Max depth ' + s.maxDepth + ' mm, pass depth ' + (s.passDepth || 'single') + ')');
    L.push(inch ? 'G20' : 'G21');
    L.push('G90 G17 G94');
    L.push('G0 Z' + safe);
    L.push('M3 S' + Math.round(s.rpm));
    L.push('G4 P' + (s.spinup || 3));
    var cx = null, cy = null, cz = null, mode = '', curF = null;
    var move = function (g, x, y, z, fr) {
      var parts = [];
      var sx = x !== null ? X(x) : null, sy = y !== null ? Y(y) : null, sz = z !== null ? Z(z) : null;
      if (sx !== null && sx !== cx) { parts.push('X' + sx); cx = sx; }
      if (sy !== null && sy !== cy) { parts.push('Y' + sy); cy = sy; }
      if (sz !== null && sz !== cz) { parts.push('Z' + sz); cz = sz; }
      if (!parts.length) return;
      if (g !== mode) { parts.unshift(g); mode = g; }
      if (g === 'G1' && fr !== curF) { parts.push('F' + fr); curF = fr; }
      L.push(parts.join(' '));
    };
    var atX = null, atY = null, down = false;
    ops.forEach(function (o) {
      var p = o.pts, a = p[0];
      var cont = down && Math.hypot(a[0] - atX, a[1] - atY) < 0.01;
      if (!cont) {
        if (down) move('G0', null, null, s.safeZ);
        move('G0', a[0], a[1], null);
        move('G0', null, null, Math.min(s.safeZ, 1));
      }
      move('G1', null, null, a[2], plunge);
      down = true;
      for (var i = 1; i < p.length; i++) {
        var q = p[i], pr = p[i - 1];
        var dxy = Math.hypot(q[0] - pr[0], q[1] - pr[1]), dz = pr[2] - q[2];
        move('G1', q[0], q[1], q[2], (dz > 0 && dz > dxy) ? plunge : feed);
      }
      var e = p[p.length - 1]; atX = e[0]; atY = e[1];
    });
    move('G0', null, null, s.safeZ);
    L.push('M5');
    L.push('G0 X' + f(0) + ' Y' + f(0));
    L.push('M30');
    return L.join('\n') + '\n';
  };

  // ---------------------------------------------------------------- simulated carve (heightmap)
  E.heightmap = function (ops, s, b, maxPx) {
    var tool = E.toolGeom(s);
    var w = b.x1 - b.x0, h = b.y1 - b.y0;
    var res = Math.max(w, h) / maxPx;
    var W = Math.max(2, Math.ceil(w / res)), H = Math.max(2, Math.ceil(h / res));
    var hm = new Float32Array(W * H);
    var invTan = 1 / tool.tanH, tipR = tool.tipR;
    // sweep each segment: cell height = z at the closest point + cone rise over the distance
    // (exact for level moves, a close approximation when z changes along the segment)
    function sweep(a, c) {
      var R = tool.radiusAt(Math.min(a[2], c[2]));
      if (R <= 0) return;
      var dx = c[0] - a[0], dy = c[1] - a[1], dz = c[2] - a[2], l2 = dx * dx + dy * dy;
      var i0 = Math.max(0, Math.floor((Math.min(a[0], c[0]) - R - b.x0) / res)), i1 = Math.min(W - 1, Math.ceil((Math.max(a[0], c[0]) + R - b.x0) / res));
      var j0 = Math.max(0, Math.floor((Math.min(a[1], c[1]) - R - b.y0) / res)), j1 = Math.min(H - 1, Math.ceil((Math.max(a[1], c[1]) + R - b.y0) / res));
      for (var j = j0; j <= j1; j++) {
        var py = b.y0 + (j + 0.5) * res - a[1], row = j * W;
        for (var i = i0; i <= i1; i++) {
          var px = b.x0 + (i + 0.5) * res - a[0];
          var t = l2 > 0 ? (px * dx + py * dy) / l2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          var ex = px - t * dx, ey = py - t * dy, d = Math.sqrt(ex * ex + ey * ey);
          var hz = a[2] + t * dz + (d > tipR ? (d - tipR) * invTan : 0);
          if (hz < hm[row + i]) hm[row + i] = hz;
        }
      }
    }
    ops.forEach(function (o) {
      var p = o.pts;
      for (var i = 1; i < p.length; i++) sweep(p[i - 1], p[i]);
    });
    return { w: W, h: H, res: res, x0: b.x0, y0: b.y0, data: hm };
  };
})(VC);
if (typeof module !== 'undefined') module.exports = VC;
