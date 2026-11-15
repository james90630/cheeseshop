  // Landscape stand horn: a D-section channel (half an ellipse: half-width a in the face, depth d)
  // carved into one face along a centre line. params: chains [[[x, y, a, d], ...]] in sheet mm,
  // tool {type, dia, angle}, res, mode 'rough' | 'finish', rough {stepover, stepdown, allowance},
  // finish {stepover, dir 'x'|'y'|'xy'}, feed, plunge, safeZ, hop (Z for hops over the face).
  // Roughing clears only the channel (Carve's layered raster); finishing rasters only where the
  // cutter goes below the face.
  function hornModel(chains, pad, res0){
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, deep = 0;
    chains.forEach(function(S){ S.forEach(function(q){
      x0 = Math.min(x0, q[0] - q[2]); x1 = Math.max(x1, q[0] + q[2]);
      y0 = Math.min(y0, q[1] - q[2]); y1 = Math.max(y1, q[1] + q[2]);
      deep = Math.max(deep, q[3]);
    }); });
    x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
    var res = Math.max(res0, 0.05);
    if ((x1 - x0)/res*(y1 - y0)/res > 3e6) res = Math.sqrt((x1 - x0)*(y1 - y0)/3e6)*1.02;
    var nx = Math.max(2, Math.ceil((x1 - x0)/res) + 1), ny = Math.max(2, Math.ceil((y1 - y0)/res) + 1);
    var z = new Float32Array(nx*ny);
    chains.forEach(function(S){
      for (var k = 0; k + 1 < S.length; k++){
        var A = S[k], B = S[k+1], am = Math.max(A[2], B[2]);
        var ex = B[0] - A[0], ey = B[1] - A[1], L2 = ex*ex + ey*ey;
        var i0 = Math.max(0, Math.floor((Math.min(A[0], B[0]) - am - x0)/res)), i1 = Math.min(nx - 1, Math.ceil((Math.max(A[0], B[0]) + am - x0)/res));
        var j0 = Math.max(0, Math.floor((Math.min(A[1], B[1]) - am - y0)/res)), j1 = Math.min(ny - 1, Math.ceil((Math.max(A[1], B[1]) + am - y0)/res));
        for (var j = j0; j <= j1; j++){
          var py = y0 + j*res;
          for (var i = i0; i <= i1; i++){
            var px = x0 + i*res;
            var t = L2 < 1e-12 ? 0 : ((px - A[0])*ex + (py - A[1])*ey)/L2;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            var a = A[2] + (B[2] - A[2])*t;
            if (a < 0.02) continue;
            var dx = px - A[0] - ex*t, dy = py - A[1] - ey*t, r2 = (dx*dx + dy*dy)/(a*a);
            if (r2 >= 1) continue;
            var v = -(A[3] + (B[3] - A[3])*t)*Math.sqrt(1 - r2);
            if (v < z[j*nx + i]) z[j*nx + i] = v;
          }
        }
      }
    });
    return {nx: nx, ny: ny, res: res, W: (nx - 1)*res, H: (ny - 1)*res, depth: deep, z: z, x0: x0, y0: y0};
  }

  // zig-zag raster over the tip surface, only where the cutter is below the face
  function hornRaster(m, T, dir, step, tol){
    var nx = m.nx, ny = m.ny, res = m.res, polys = [], k = 0;
    var along = dir === 'x' ? nx : ny, across = dir === 'x' ? ny : nx;
    var at = function(s, c){ return dir === 'x' ? c*nx + s : s*nx + c; };
    var pt = function(s, c){ var q = at(s, c); return dir === 'x' ? [s*res, c*res, T[q]] : [c*res, s*res, T[q]]; };
    var lines = [];
    for (var c = 0; c < across; c += step) lines.push(c);
    if (lines[lines.length - 1] !== across - 1) lines.push(across - 1);
    lines.forEach(function(c){
      var runs = [], s0 = -1;
      for (var s = 0; s <= along; s++){
        var live = s < along && T[at(s, c)] < -0.03;
        if (live && s0 < 0) s0 = s;
        if (!live && s0 >= 0){ runs.push([Math.max(0, s0 - 1), Math.min(along - 1, s)]); s0 = -1; }
      }
      if (k % 2) runs.reverse();
      runs.forEach(function(r){
        var pts = [];
        for (var s = r[0]; s <= r[1]; s++) pts.push(pt(s, c));
        if (k % 2) pts.reverse();
        polys.push({pts: Carve.simplify(pts, tol)});
      });
      if (runs.length) k++;
    });
    return polys;
  }

  CSEngine.add('horncarve', function(I){
    var num = function(v){ return String(Math.round(v*1000)/1000); };
    var L = ['(LANDSCAPE STAND HORN - ' + (I.mode === 'rough' ? 'ROUGHING' : 'FINISHING') + ')', 'G21 G90 G17'];
    var X = null, Y = null, Z = null, F = null, G = null, cut = 0;
    function mv(g, x, y, z, f){
      var w = [];
      if (x != null && num(x) !== X){ X = num(x); w.push('X' + X); }
      if (y != null && num(y) !== Y){ Y = num(y); w.push('Y' + Y); }
      if (z != null && num(z) !== Z){ Z = num(z); w.push('Z' + Z); }
      if (!w.length) return;
      if (g === 1 && f !== F){ F = f; w.push('F' + Math.round(f)); }
      if (g !== G){ G = g; w.unshift('G' + g); }
      L.push(w.join(' '));
    }
    var chains = (I.chains || []).filter(function(S){ return S && S.length > 1; });
    if (!chains.length) return {files: [{name: 'horn.nc', text: L.concat(['M30']).join('\n') + '\n'}], warnings: [], notes: 'no horn'};
    var tool = {type: I.tool.type === 'ball' ? 'ball' : I.tool.type === 'vbit' ? 'vbit' : 'flat', dia: I.tool.dia, angle: I.tool.angle || 90};
    var m = hornModel(chains, tool.dia/2 + 1.5, I.res), polys;
    if (I.mode === 'rough'){
      polys = Carve.roughing(m, {type: 'flat', dia: tool.dia}, {stepover: I.rough.stepover, stepdown: I.rough.stepdown,
                                                               allowance: I.rough.allowance, tol: 0.01}).polys;
    } else {
      var T = Carve.tipSurface(m, tool), step = Math.max(1, Math.round(I.finish.stepover/m.res));
      polys = [];
      if (I.finish.dir !== 'y') polys = polys.concat(hornRaster(m, T, 'x', step, 0.01));
      if (I.finish.dir !== 'x') polys = polys.concat(hornRaster(m, T, 'y', step, 0.01));
    }
    mv(0, null, null, I.safeZ);
    polys.forEach(function(p){
      var a = p.pts[0];
      if (Z === null || +Z < I.hop) mv(0, null, null, I.hop);
      mv(0, a[0] + m.x0, a[1] + m.y0, null);
      if (+Z > I.hop) mv(0, null, null, I.hop);
      if (p.rapidZ != null && p.rapidZ < I.hop) mv(0, null, null, p.rapidZ);
      mv(1, null, null, a[2], I.plunge);
      for (var k = 1; k < p.pts.length; k++){
        var q = p.pts[k], b = p.pts[k-1];
        cut += Math.hypot(q[0] - b[0], q[1] - b[1]);
        mv(1, q[0] + m.x0, q[1] + m.y0, q[2], I.feed);
      }
      mv(0, null, null, I.hop);
    });
    mv(0, null, null, I.safeZ);
    L.push('M30');
    return {files: [{name: 'horn.nc', text: L.join('\n') + '\n'}], warnings: [],
            notes: 'horn ' + (I.mode === 'rough' ? 'roughing' : 'finishing') + ', ' + Math.round(cut) + ' mm of cut'};
  });
