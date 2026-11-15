
  // ================================================================ scroll frame
  // A border band round a rectangle (the carving): classical motifs along the sides, an
  // ornament in each corner block, optional fillet lines. Every side gets a whole number of
  // repeats, stretched to fit, so the motif never stops half-way. Strokes are thickened into
  // outlines and unioned, then V-carved (deep in wide parts) or engraved on the centre lines.
  //
  // Side motifs work in strip coordinates: u along the side (0..L), v across the band from its
  // inner edge (0) out to its outer edge (W), the usable motif height being a..b. Each side's
  // strip runs anticlockwise round the frame with v pointing outward, so the motif reads the
  // same way on all four sides.
  var TAU = 2 * Math.PI;
  function ccw(r){ return G.area(r) < 0 ? r.slice().reverse() : r; }   // simple shapes: wind anticlockwise
  function seg(a, b, n){ var o = []; for (var i = 0; i <= n; i++) o.push([a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]); return o; }
  function ellipse(cx, cy, rx, ry){
    var n = Math.max(24, Math.ceil(TAU * Math.max(rx, ry) / 0.25)), o = [];
    for (var i = 0; i < n; i++){ var t = TAU * i / n; o.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]); }
    return o;
  }
  // log spiral from angle t0 (outer radius r0) turning `turns` times (dir +1 = anticlockwise) to r1
  function spiral(cx, cy, r0, r1, t0, turns, dir){
    var n = Math.max(30, Math.ceil(turns * 80)), o = [];
    for (var i = 0; i <= n; i++){
      var f = i / n, r = r0 * Math.pow(r1 / r0, f), t = t0 + dir * turns * TAU * f;
      o.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
    }
    return o;
  }
  // a pointed leaf / strand shape from p to q, widest (w) in the middle, bowed sideways by bow
  function lens(p, q, w, bow){
    var dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L, n = 24, a = [], b = [];
    for (var i = 0; i <= n; i++){
      var t = i / n, s = Math.sin(Math.PI * t), c = (bow || 0) * s;
      var x = p[0] + dx * t + nx * c * L, y = p[1] + dy * t + ny * c * L;
      a.push([x + nx * w / 2 * s, y + ny * w / 2 * s]); b.push([x - nx * w / 2 * s, y - ny * w / 2 * s]);
    }
    return a.concat(b.reverse().slice(1, -1));
  }

  // Each motif: natural repeat as a multiple of the band height h, and a builder returning
  // {lines (centre lines, thickened by the stroke weight), fills (closed shapes)}.
  var MOTIFS = {
    'greek key': {ratio: 4 / 3, build: function(L, n, a, b){
      // one continuous running key: 4 x 3 grid per repeat, baseline joining the repeats
      var p = L / n, gx = p / 4, gy = (b - a) / 3, K = [[0, 0], [0, 3], [3, 3], [3, 1], [2, 1], [2, 2], [1, 2], [1, 0]], pts = [];
      for (var k = 0; k < n; k++) K.forEach(function(q){ pts.push([k * p + q[0] * gx, a + q[1] * gy]); });
      pts.push([L, a]);
      return {lines: [pts], fills: [], maxW: 0.45 * Math.min(gx, gy)};
    }},
    'guilloche': {ratio: 1.8, build: function(L, n, a, b, w){
      // two interlaced strands with an over-under gap at every crossing, a dot in every eye
      var p = L / n, mid = (a + b) / 2, A = (b - a) / 2, lines = [], fills = [], gap = 1.3 * w + 0.4;
      [1, -1].forEach(function(s, si){
        var cur = [], N = Math.ceil(L / 0.2);
        for (var i = 0; i <= N; i++){
          var u = L * i / N, k = Math.round((u / p - 0.25) * 2), cu = (k / 2 + 0.25) * p;
          var under = (k + si) % 2 === 0 && cu > 0 && cu < L && Math.abs(u - cu) < gap;
          if (under){ if (cur.length > 1) lines.push(cur); cur = []; continue; }
          cur.push([u, mid + s * A * Math.cos(TAU * u / p)]);
        }
        if (cur.length > 1) lines.push(cur);
      });
      for (var k = 0; k <= 2 * n; k++){ var r = 0.22 * A; if (k > 0 && k < 2 * n) fills.push(ellipse(k * p / 2, mid, r, r)); }
      return {lines: lines, fills: fills, maxW: 0.3 * A, inset: 0};
    }},
    'running dog': {ratio: 1.5, build: function(L, n, a, b){
      // the Vitruvian wave: from the baseline each wave rises up its back, breaks forward over
      // its crest and curls clockwise into a spiral; the baseline runs on under the curl
      var p = L / n, h = b - a, R0 = Math.min(0.4 * h, 0.34 * p), lines = [seg([0, a], [L, a], 4)];
      for (var k = 0; k < n; k++){
        var u = k * p, cx = u + 0.58 * p, cy = a + 0.52 * h, back = [];
        for (var i = 0; i <= 16; i++){   // cubic: foot on the baseline -> rising to the spiral's back
          var t = i / 16, q = 1 - t, P0 = [u, a], P1 = [u + 0.22 * p, a], P2 = [cx - R0, cy - 0.55 * R0], P3 = [cx - R0, cy];
          back.push([q*q*q*P0[0] + 3*q*q*t*P1[0] + 3*q*t*t*P2[0] + t*t*t*P3[0], q*q*q*P0[1] + 3*q*q*t*P1[1] + 3*q*t*t*P2[1] + t*t*t*P3[1]]);
        }
        lines.push(back.concat(spiral(cx, cy, R0, 0.2 * R0, Math.PI, 1.55, -1).slice(1)));
      }
      return {lines: lines, fills: [], maxW: 0.2 * R0};
    }},
    'vine': {ratio: 2, build: function(L, n, a, b, w){
      // a wavy stem with a leaf and a tendril curl in every half repeat, alternating sides
      var p = L / n, h = b - a, mid = (a + b) / 2, A = 0.2 * h, stem = [], N = Math.ceil(L / 0.25), lines = [], fills = [];
      var y = function(u){ return mid + A * Math.sin(TAU * u / p); };
      for (var i = 0; i <= N; i++){ var u = L * i / N; stem.push([u, y(u)]); }
      lines.push(stem);
      for (var k = 0; k < 2 * n; k++){
        // tendril: leaves the stem at a crest, tangent to it, and curls forward towards the edge
        var s = k % 2 ? -1 : 1, uc = (k + 0.5) * p / 2, R = 0.17 * h;
        lines.push(spiral(uc, y(uc) + s * R, R, 0.3 * R, -s * Math.PI / 2, 1.05, s));
        // leaf: from the stem where it crosses the middle, pointing back and to the other side
        if (k > 0){
          var u0 = k * p / 2, S0 = [u0, y(u0)], ang = 0.75, len = 0.4 * h;
          fills.push(lens(S0, [u0 - len * Math.cos(ang), S0[1] - s * len * Math.sin(ang)], 0.19 * h, 0.1 * s));
        }
      }
      return {lines: lines, fills: fills, maxW: 0.06 * h};
    }},
    'egg and dart': {ratio: 1, build: function(L, n, a, b, w){
      var p = L / n, h = b - a, lines = [], fills = [];
      for (var k = 0; k < n; k++){
        var cx = k * p + p / 2, cy = a + 0.52 * h, rx = 0.27 * p, ry = 0.36 * h, g = 0.06 * p + w;
        fills.push(ellipse(cx, cy, rx, ry));
        var sh = [[cx + rx + g, b]];   // the shell: a U round the egg, open to the outer edge
        for (var i = 0; i <= 24; i++){ var t = -Math.PI * i / 24; sh.push([cx + (rx + g) * Math.cos(t), cy + (ry + g) * Math.sin(t)]); }
        sh.push([cx - rx - g, b]);
        lines.push(sh);
        if (k > 0){ var u = k * p, dw = 0.07 * p;
          fills.push([[u, a + 0.06 * h], [u + dw, a + 0.5 * h], [u + dw / 2, b], [u - dw / 2, b], [u - dw, a + 0.5 * h]]); }
      }
      return {lines: lines, fills: fills, maxW: 0.05 * p};
    }},
    'bead and reel': {ratio: 1.25, build: function(L, n, a, b){
      var p = L / n, h = b - a, mid = (a + b) / 2, fills = [];
      for (var k = 0; k < n; k++){
        fills.push(ellipse(k * p + p / 2, mid, 0.3 * p, 0.42 * h));
        if (k > 0){ fills.push(ellipse(k * p - 0.07 * p, mid, 0.035 * p, 0.25 * h)); fills.push(ellipse(k * p + 0.07 * p, mid, 0.035 * p, 0.25 * h)); }
      }
      return {lines: [], fills: fills};
    }},
    'rope': {ratio: 0.4, build: function(L, n, a, b){
      // twisted strands slanting across the band (ends trimmed to the side)
      var p = L / n, h = b - a, s = 0.9 * h, fills = [], gapN = p * h / Math.hypot(h, s);
      // each strand a slanted oval with rounded, tucked-in ends, a thin groove between strands
      var ang = Math.atan2(h, s), major = 0.5 * Math.hypot(h, s) * 0.96, minor = 0.27 * gapN, ca = Math.cos(ang), sa = Math.sin(ang);
      for (var k = -2; k <= n + 1; k++){
        var cx = k * p + s / 2, cy = (a + b) / 2;
        fills.push(ellipse(0, 0, major, minor).map(function(q){ return [cx + q[0] * ca - q[1] * sa, cy + q[0] * sa + q[1] * ca]; }));
      }
      return {lines: [], fills: fills, clip: true};
    }},
    'S-scroll chain': {ratio: 2.2, build: function(L, n, a, b, w, weight, curl){
      var p = L / n, h = b - a, rings = P.byId('sscroll').build({size: 1, weight: weight, curl: curl}), bb = G.bbox(rings);
      var k0 = Math.min(0.96 * p / (bb.x1 - bb.x0), 0.94 * h / (bb.y1 - bb.y0)), fills = [];
      for (var k = 0; k < n; k++){
        var sx = k % 2 ? -k0 : k0, cx = k * p + p / 2, cy = (a + b) / 2, ox = (bb.x0 + bb.x1) / 2, oy = (bb.y0 + bb.y1) / 2;
        G.union(rings.map(function(r){ return r.map(function(q){ return [cx + (q[0] - ox) * sx, cy + (q[1] - oy) * k0]; }); }), 'evenodd')
          .forEach(function(r){ fills.push(r); });
      }
      return {lines: [], fills: fills};
    }},
    'lines only': {ratio: 1, build: function(){ return {lines: [], fills: []}; }},
  };

  function corner(kind, C, weight, curl){
    // an ornament in the unit corner block, built for the bottom-left corner: the frame's
    // outer corner at (0, 0), the block reaching +x +y; returned in mm
    var fit = function(rings, size, cx, cy, rot){
      var bb = G.bbox(rings), k = size / Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0), ox = (bb.x0 + bb.x1) / 2, oy = (bb.y0 + bb.y1) / 2;
      var c = Math.cos(rot || 0), s = Math.sin(rot || 0);
      return rings.map(function(r){ return r.map(function(q){ var x = (q[0] - ox) * k, y = (q[1] - oy) * k; return [cx + x * c - y * s, cy + x * s + y * c]; }); });
    };
    if (kind === 'flourish'){
      var r = P.byId('corner').build({size: 1, weight: weight, curl: curl}), bb = G.bbox(r), k = C / Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0);
      return r.map(function(q){ return q.map(function(t){ return [(t[0] - bb.x0) * k, (t[1] - bb.y0) * k]; }); });
    }
    if (kind === 'rosette') return fit(P.byId('rosette').build({size: 1, weight: weight, curl: curl, petals: 8}), 0.86 * C, C / 2, C / 2);
    if (kind === 'fleur') return fit(P.byId('fleur').build({size: 1, weight: weight, curl: curl}), 0.9 * C, C / 2, C / 2, Math.PI / 4 + Math.PI / 2);
    if (kind === 'block'){
      var t = Math.max(0.06 * C, 0.4), sq = [[0, 0], [C, 0], [C, C], [0, C]], inner = [[t, t], [t, C - t], [C - t, C - t], [C - t, t]];
      return [sq, inner].concat(fit(P.byId('rosette').build({size: 1, weight: weight, curl: curl, petals: 8}), 0.62 * C, C / 2, C / 2));
    }
    return [];
  }

  CSEngine.add('scrollframe', function(I){
    var R = {x0: I.x0 - I.margin, y0: I.y0 - I.margin, x1: I.x1 + I.margin, y1: I.y1 + I.margin}, W = I.band;
    var motif = MOTIFS[I.motif];
    if (!motif) throw new Error('unknown border pattern ' + I.motif);
    if (!(W > 0)) throw new Error('frame width must be above 0');
    var C = Math.max(0.3, I.cornerSize / 100) * W;            // corner ornament size
    var lt = I.lines === 'none' ? 0 : Math.max(0.4, I.lineWeight > 0 ? I.lineWeight : 0.06 * W);
    var inL = I.lines === 'inner' || I.lines === 'both', outL = I.lines === 'outer' || I.lines === 'both';
    var gap = Math.max(lt, 0.06 * W);
    var a = inL ? lt + gap : 0.06 * W, b = W - (outL ? lt + gap : 0.06 * W);
    if (b - a < 2) throw new Error('the frame is too narrow for its lines - widen it or turn lines off');
    var h = b - a, wAuto = I.weight > 0 ? I.weight : Math.max(0.5, 0.07 * h);
    var curl = 1, oweight = Math.max(0.5, Math.min(2, I.ornWeight / 100 || 1));
    var warnings = [], lines = [], fills = [];
    // side strips, anticlockwise: start corner, direction along the side, outward normal
    var sides = [
      {o: [R.x0, R.y0], d: [1, 0], n: [0, -1], L: R.x1 - R.x0},
      {o: [R.x1, R.y0], d: [0, 1], n: [1, 0], L: R.y1 - R.y0},
      {o: [R.x1, R.y1], d: [-1, 0], n: [0, 1], L: R.x1 - R.x0},
      {o: [R.x0, R.y1], d: [0, -1], n: [-1, 0], L: R.y1 - R.y0},
    ];
    var shrink = Math.max(0, C - W);                          // big corners eat into the sides
    var reps = [];
    sides.forEach(function(sd){
      var L = sd.L - 2 * shrink;
      if (L < h * 0.5) return;
      var n = Math.max(1, Math.round(L / (motif.ratio * h * I.scale / 100)));
      reps.push(n);
      var m = motif.build(L, n, a, b, wAuto, oweight, curl);
      var w = m.maxW ? Math.min(wAuto, m.maxW) : wAuto;
      if (m.maxW && I.weight > m.maxW + 1e-6 && warnings.indexOf('w') < 0) warnings.push('w');
      var map = function(q){ var u = q[0] + shrink, v = q[1]; return [sd.o[0] + sd.d[0] * u + sd.n[0] * v, sd.o[1] + sd.d[1] * u + sd.n[1] * v]; };
      var strip = [[0, a - w], [L, a - w], [L, b + w], [0, b + w]];
      var f = m.fills.slice();
      if (I.cut === 'engrave'){
        m.lines.forEach(function(l){ lines.push(l.map(map)); });
        (m.clip ? G.intersect(f, [strip]) : f).forEach(function(r){ var c = r.map(map); c.push(c[0]); lines.push(c); });
        return;
      }
      var thick = m.lines.length ? G.thickenOpen(m.lines, w, 0.01) : [];
      var all = G.union(thick.concat(f.map(ccw)), 'nonzero');
      all = G.intersect(all, [strip]);   // nothing pokes into the corner blocks
      // the strip-to-frame map is a mirror (v points outward): turn each ring back round
      all.forEach(function(r){ fills.push(r.map(map).reverse()); });
    });
    // corners: build for bottom-left, then mirror into place
    var cr = corner(I.corner, C, oweight, curl);
    [[R.x0, R.y0, -1, -1], [R.x1, R.y0, 1, -1], [R.x1, R.y1, 1, 1], [R.x0, R.y1, -1, 1]].forEach(function(q){
      var Ox = q[0] + q[2] * W, Oy = q[1] + q[3] * W;            // the frame's outer corner
      var set = cr.map(function(r){ return r.map(function(p){ return [Ox - q[2] * p[0], Oy - q[3] * p[1]]; }); });
      if (I.cut === 'engrave') set.forEach(function(t){ t.push(t[0]); lines.push(t); });
      else G.union(set, 'evenodd').forEach(function(t){ fills.push(t); });   // even-odd: orientation-proof
    });
    // fillet lines all the way round
    var rect = function(d){ return [[R.x0 - d, R.y0 - d], [R.x1 + d, R.y0 - d], [R.x1 + d, R.y1 + d], [R.x0 - d, R.y1 + d]]; };
    // an edge line is one groove down its middle: as a filled band the V-carve would trace it
    // twice (once from each edge); in V-carve mode the groove is as deep as the line is wide
    var vgrooves = [], lineDepth = Math.min(I.maxDepth, (lt / 2) / Math.tan(I.angle * Math.PI / 360));
    var band = function(d0, d1){
      var r = rect((d0 + d1) / 2); r.push(r[0]);
      if (I.cut === 'engrave') lines.push(r);
      else vgrooves.push({pts: r, closed: true, depth: lineDepth});
    };
    if (inL) band(0, lt);
    if (outL) band(W - lt, W);

    var es = {angle: I.angle, tipDia: I.tipDia, maxDepth: I.maxDepth, passDepth: I.passDepth, feed: I.feed, plunge: I.plunge,
              rpm: 0, safeZ: I.safeZ, res: I.res, flatClear: false, clearStepover: 0.1, simplifyTol: 0.004,
              units: 'mm', origin: 'bottom-left', matW: 0, matH: 0, spinup: 0};
    var job = I.cut === 'engrave'
      ? {region: [], grooves: lines.map(function(l){ return {pts: l, closed: false, depth: I.grooveDepth}; })}
      : {region: G.union(fills, 'nonzero'), grooves: vgrooves};
    var res = E.compute(job, es);
    if (!res.ops.length) throw new Error('nothing to cut - the frame may be too small');
    if (warnings.length) warnings = ['line weight capped so the ' + I.motif + ' strokes stay apart'];
    return {files: [{name: 'frame.nc', text: E.gcode(res.ops, es)}], warnings: warnings,
            notes: 'Scroll frame ' + I.motif + ' / ' + I.corner + ' corners, outside ' + (R.x1 - R.x0 + 2 * W).toFixed(1) + ' x ' +
                   (R.y1 - R.y0 + 2 * W).toFixed(1) + ' mm, repeats per side ' + reps.join('/')};
  });
  CSEngine.meta.scrollframe = {motifs: Object.keys(MOTIFS), corners: ['flourish', 'fleur', 'rosette', 'block', 'none']};
