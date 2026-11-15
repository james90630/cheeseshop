// Heightmap -> toolpaths -> G-code. Units are mm: +X right, +Y away from you, Z0 = top of
// the stock, negative into the wood. Grid point (i, j) sits at (i*res, j*res); j = 0 is the
// bottom edge of the picture.
var Carve = (function(){
  const MAX_CELLS = 2e6, {sqrt, min} = Math;

  // Target surface on a square grid. o: {width, depth, res}
  function model(hm, o){
    if (!(o.width > 0 && o.depth > 0 && o.res > 0)) throw new Error('width, depth and resolution must be above 0');
    const H0 = o.width*hm.h/hm.w;
    let res = Math.max(o.res, 0.02);
    if ((o.width/res+1)*(H0/res+1) > MAX_CELLS) res = Math.sqrt(o.width*H0/MAX_CELLS)*1.02;
    const nx = Math.max(2, Math.round(o.width/res)+1);
    res = o.width/(nx-1);
    const ny = Math.max(2, Math.round(H0/res)+1);
    const z = new Float32Array(nx*ny);
    for (let j=0; j<ny; j++){
      const v = (1 - j/(ny-1))*(hm.h-1), r0 = Math.floor(v), r1 = Math.min(hm.h-1, r0+1), fv = v - r0;
      for (let i=0; i<nx; i++){
        const u = i/(nx-1)*(hm.w-1), c0 = Math.floor(u), c1 = Math.min(hm.w-1, c0+1), fu = u - c0;
        const a = hm.d[r0*hm.w+c0]*(1-fu) + hm.d[r0*hm.w+c1]*fu;
        const b = hm.d[r1*hm.w+c0]*(1-fu) + hm.d[r1*hm.w+c1]*fu;
        z[j*nx+i] = (a*(1-fv) + b*fv - 1)*o.depth;
      }
    }
    return {nx, ny, res, W:(nx-1)*res, H:(ny-1)*res, depth:o.depth, z, capped: res > o.res + 1e-9};
  }

  // Height of the cutter's surface above its tip at distance r from its axis.
  // tool: {type:'flat'|'ball'|'vbit', dia, angle (vbit included angle, degrees)}
  function profile(tool){
    const R = tool.dia/2;
    if (tool.type === 'ball') return r => { r = min(r, R); return R - sqrt(R*R - r*r); };
    if (tool.type === 'vbit'){
      const t = Math.tan(tool.angle*Math.PI/360);
      return r => min(r, R)/t;
    }
    return () => 0;
  }

  // Grid offsets under the cutter, sorted by lift. The radius is padded by half a cell so a
  // cutter sliding between two grid points can't reach anything neither of them checked.
  function footprint(tool, res){
    const p = profile(tool), Rp = tool.dia/2 + res/2, n = Math.floor(Rp/res + 1e-9), off = [];
    for (let b=-n; b<=n; b++) for (let a=-n; a<=n; a++){
      const d = Math.hypot(a, b)*res;
      if (d <= Rp + 1e-9) off.push([a, b, p(d)]);
    }
    off.sort((x, y) => x[2] - y[2]);
    return {di:Int32Array.from(off, o => o[0]), dj:Int32Array.from(off, o => o[1]),
            lift:Float32Array.from(off, o => o[2])};
  }

  // out[i] = max(src[off+i-r .. off+i+r]), window clipped to the row (monotonic queue).
  let queue = new Int32Array(0);
  function slideMax(src, off, n, r, out){
    if (queue.length < n) queue = new Int32Array(n);
    let head = 0, tail = 0, next = 0;
    for (let i=0; i<n; i++){
      const last = Math.min(n-1, i+r);
      while (next <= last){
        const v = src[off+next];
        while (tail > head && src[off+queue[tail-1]] <= v) tail--;
        queue[tail++] = next++;
      }
      while (queue[head] < i-r) head++;
      out[i] = src[off+queue[head]];
    }
  }

  // Flat cutter: max over a disc = max over its rows of 1-D sliding maxima.
  function flatTip(m, R){
    const {nx, ny, z, res} = m, Rp = R + res/2, n = Math.floor(Rp/res + 1e-9);
    const out = new Float32Array(nx*ny).fill(-Infinity), row = new Float32Array(nx);
    for (let b=-n; b<=n; b++){
      const hw = Math.floor(Math.sqrt(Math.max(0, Rp*Rp - b*b*res*res))/res + 1e-9);
      for (let j=0; j<ny; j++){
        slideMax(z, Math.min(ny-1, Math.max(0, j+b))*nx, nx, hw, row);
        for (let i=0, k=j*nx; i<nx; i++, k++) if (row[i] > out[k]) out[k] = row[i];
      }
    }
    return out;
  }

  // Lowest tip Z at every grid point that keeps the whole cutter on or above the target
  // ("drop cutter"). Beyond the picture edge the edge row/column is assumed to continue.
  function tipSurface(m, tool){
    if (tool.type === 'flat') return flatTip(m, tool.dia/2);
    const {nx, ny, z} = m, f = footprint(tool, m.res), K = f.lift.length, out = new Float32Array(nx*ny);
    for (let j=0; j<ny; j++) for (let i=0; i<nx; i++){
      let best = -Infinity;
      for (let k=0; k<K; k++){
        if (-f.lift[k] <= best) break;     // z <= 0, so no remaining offset can beat best
        let a = i + f.di[k], b = j + f.dj[k];
        a = a < 0 ? 0 : a >= nx ? nx-1 : a;
        b = b < 0 ? 0 : b >= ny ? ny-1 : b;
        const v = z[b*nx+a] - f.lift[k];
        if (v > best) best = v;
      }
      out[j*nx+i] = best;
    }
    return out;
  }

  // Line indices 0, step, 2*step, ... always ending on the last one.
  function lineIdx(count, step){
    const a = [];
    for (let k=0; k<count; k+=step) a.push(k);
    if (a[a.length-1] !== count-1) a.push(count-1);
    return a;
  }

  // Merges points along a straight XY run while the single move stays between each skipped
  // point's Z and Z + tol - never below it, so simplifying can't gouge.
  function simplify(pts, tol){
    const n = pts.length;
    if (n < 3) return pts.slice();
    const out = [pts[0]];
    let a = pts[0], lo = -Infinity, hi = Infinity;
    for (let k=1; k<n; k++){
      const p = pts[k];
      let d = Math.hypot(p[0]-a[0], p[1]-a[1]);
      const s = (p[2]-a[2])/d;
      if (s < lo || s > hi){
        a = pts[k-1]; out.push(a); lo = -Infinity; hi = Infinity;
        d = Math.hypot(p[0]-a[0], p[1]-a[1]);
      }
      lo = Math.max(lo, (p[2]-a[2])/d);
      hi = Math.min(hi, (p[2]+tol-a[2])/d);
    }
    out.push(pts[n-1]);
    return out;
  }

  function append(path, pts){
    for (const p of pts){
      const q = path[path.length-1];
      if (!q || q[0] !== p[0] || q[1] !== p[1]) path.push(p);
    }
  }

  // One continuous zig-zag over tip surface T. dir 'x' cuts along X and steps in Y.
  function raster(m, T, dir, step, tol){
    const {nx, ny, res} = m;
    const along = dir === 'x' ? nx : ny, across = dir === 'x' ? ny : nx;
    const pt = (a, c) => dir === 'x' ? [a*res, c*res, T[c*nx+a]] : [c*res, a*res, T[a*nx+c]];
    const lines = lineIdx(across, step), path = [];
    lines.forEach((c, k) => {
      const fwd = k % 2 === 0, row = [];
      for (let s=0; s<along; s++) row.push(pt(fwd ? s : along-1-s, c));
      append(path, simplify(row, tol));
      if (k+1 < lines.length){
        const a = fwd ? along-1 : 0, link = [];
        for (let c2=c; c2<=lines[k+1]; c2++) link.push(pt(a, c2));
        append(path, simplify(link, tol));
      }
    });
    return path;
  }

  // o: {stepover, dir:'x'|'y'|'xy', tol} -> {polys:[{pts}], stepover (actual, grid-snapped)}
  function finishing(m, tool, o){
    if (!(o.stepover > 0 && tool.dia > 0)) throw new Error('finishing bit and stepover must be above 0');
    const T = tipSurface(m, tool), step = Math.max(1, Math.round(o.stepover/m.res)), polys = [];
    if (o.dir !== 'y') polys.push({pts: raster(m, T, 'x', step, o.tol)});
    if (o.dir !== 'x') polys.push({pts: raster(m, T, 'y', step, o.tol)});
    return {polys, stepover: step*m.res};
  }

  // Layered X raster with a flat cutter, leaving `allowance` above the target for finishing.
  // Each layer only cuts where the layer above couldn't go deep enough, so every plunge lands
  // in a spot the previous layer already cleared to its depth (polys carry that as rapidZ).
  // o: {stepover, stepdown, allowance, tol} -> {polys, layers, stepover}
  function roughing(m, tool, o){
    if (!(o.stepdown > 0 && o.stepover > 0 && tool.dia > 0)) throw new Error('roughing bit, stepover and stepdown must be above 0');
    const {nx, ny, res} = m, S = tipSurface(m, tool);
    let minS = Infinity;
    for (let k=0; k<S.length; k++){ S[k] += o.allowance; if (S[k] < minS) minS = S[k]; }
    const zs = [];
    for (let z = -o.stepdown; ; z -= o.stepdown){
      if (z <= minS + 1e-6){ zs.push(minS); break; }
      zs.push(z);
    }
    const step = Math.max(1, Math.round(o.stepover/res)), rows = lineIdx(ny, step), polys = [];
    const P = (i, j, z) => [i*res, j*res, Math.max(z, S[j*nx+i])];
    let zPrev = 0;
    for (const z of zs){
      const live = k => S[k] < zPrev - 0.01;
      let cur = null;   // {pts, rapidZ, endS, endRow}
      const flush = (run, j, r, startS, endS) => {
        let linked = false;
        if (cur && cur.endRow === r-1 && cur.endS === nx-1 && startS === 0){
          const i = run[0][0], j0 = rows[r-1];   // same physical column on both rows
          let ok = true;
          for (let jj=j0; jj<=j && ok; jj++) ok = live(jj*nx+i);
          if (ok){
            const link = [];
            for (let jj=j0; jj<=j; jj++) link.push(P(i, jj, z));
            append(cur.pts, simplify(link, o.tol));
            linked = true;
          }
        }
        const pts = simplify(run.map(([i, jj]) => P(i, jj, z)), o.tol);
        if (linked) append(cur.pts, pts);
        else { if (cur) polys.push(cur); cur = {pts, rapidZ: zPrev + 1}; }
        cur.endS = endS; cur.endRow = r;
      };
      rows.forEach((j, r) => {
        const fwd = r % 2 === 0;
        let run = null, startS = 0;
        for (let s=0; s<nx; s++){
          const i = fwd ? s : nx-1-s;
          if (live(j*nx+i)){
            if (!run){ run = []; startS = s; }
            run.push([i, j]);
          } else if (run){ flush(run, j, r, startS, s-1); run = null; }
        }
        if (run) flush(run, j, r, startS, nx-1);
      });
      if (cur) polys.push(cur);
      zPrev = z;
    }
    return {polys, layers: zs.length, stepover: step*res};
  }

  const num = v => String(Math.round(v*1000)/1000);

  // o: {title, op, notes[], spindle, feed, plunge, safeZ, ox, oy} - (ox, oy) is the model point
  // that becomes X0 Y0. Only changed words are written ("G1 X12.5 Z-1.2").
  function gcode(polys, o){
    const L = [`(${o.title})`];
    for (const n of o.notes || []) L.push(`(${n})`);
    L.push('G21 G90 G17', `M3 S${Math.round(o.spindle)}`);
    let X = null, Y = null, Z = null, F = null, G = null;
    function mv(g, x, y, z, f){
      const w = [];
      if (x != null && num(x - o.ox) !== X){ X = num(x - o.ox); w.push('X'+X); }
      if (y != null && num(y - o.oy) !== Y){ Y = num(y - o.oy); w.push('Y'+Y); }
      if (z != null && num(z) !== Z){ Z = num(z); w.push('Z'+Z); }
      if (!w.length) return;
      if (g === 1 && f !== F){ F = f; w.push('F'+Math.round(f)); }
      if (g !== G){ G = g; w.unshift('G'+g); }
      L.push(w.join(' '));
    }
    mv(0, null, null, o.safeZ);
    L.push(`(OP ${o.op})`);
    for (const p of polys){
      const a = p.pts[0];
      mv(0, a[0], a[1], null);
      if (p.rapidZ != null && p.rapidZ < o.safeZ) mv(0, null, null, p.rapidZ);
      mv(1, null, null, a[2], o.plunge);
      for (let k=1; k<p.pts.length; k++){ const q = p.pts[k]; mv(1, q[0], q[1], q[2], o.feed); }
      mv(0, null, null, o.safeZ);
    }
    mv(0, o.ox, o.oy, null);
    L.push('M5', 'M30');
    return L.join('\n') + '\n';
  }

  return {model, profile, footprint, tipSurface, simplify, finishing, roughing, gcode};
})();
