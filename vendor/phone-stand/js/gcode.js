// Reads back the G-code this tool writes (G0/G1 only) for the preview, time estimate and tests.
var Gcode = (function(){
  // -> [{g, x0,y0,z0, x1,y1,z1, f, op}], one per motion line. `op` comes from (OP name) markers.
  function parse(text){
    const moves = [];
    let x = 0, y = 0, z = null, f = 0, g = 0, op = '';
    // Plain split on spaces: this tool writes one word per token ("G1 X12.5 Y3 F800")
    for (const raw of text.split('\n')){
      const line = raw.trim();
      if (!line) continue;
      if (line[0] === '('){
        if (line.startsWith('(OP ')) op = line.slice(4, -1);
        continue;
      }
      let nx = x, ny = y, nz = z, move = false, isMotion = false;
      for (const w of line.split(' ')){
        const k = w[0], n = +w.slice(1);
        if (k === 'G'){ if (n === 0 || n === 1){ g = n; isMotion = true; } }
        else if (k === 'X'){ nx = n; move = true; }
        else if (k === 'Y'){ ny = n; move = true; }
        else if (k === 'Z'){ nz = n; move = true; }
        else if (k === 'F') f = n;
      }
      if (!move) continue;
      moves.push({g, x0:x, y0:y, z0:z === null ? nz : z, x1:nx, y1:ny, z1:nz, f, op, motion:isMotion});
      x = nx; y = ny; z = nz;
    }
    return moves;
  }

  // Minutes, assuming `rapid` mm/min for G0 (machine-dependent - a rough figure).
  function minutes(moves, rapid){
    let t = 0;
    for (const m of moves){
      const L = Math.hypot(m.x1-m.x0, m.y1-m.y0, (m.z1 ?? 0)-(m.z0 ?? 0));
      t += L / (m.g === 0 ? rapid : Math.max(m.f, 1));
    }
    return t;
  }

  return {parse, minutes};
})();

// Flat end mill replayed over a heightmap (0 = stock top, negative = cut). Used for the
// preview's depth image and by the tests to measure what the file really cuts.
var Sim = (function(){
  function grid(x0, y0, x1, y1, cell){
    const nx = Math.ceil((x1-x0)/cell), ny = Math.ceil((y1-y0)/cell);
    return {x0, y0, cell, nx, ny, h:new Float32Array(nx*ny)};
  }

  // Cells within R of segment a-b lowered to z. Returns how many cells it actually cut.
  function sweep(gr, ax, ay, bx, by, z, R){
    const {x0, y0, cell, nx, ny, h} = gr;
    const i0 = Math.max(0, Math.floor((Math.min(ax,bx)-R-x0)/cell));
    const i1 = Math.min(nx-1, Math.floor((Math.max(ax,bx)+R-x0)/cell));
    const j0 = Math.max(0, Math.floor((Math.min(ay,by)-R-y0)/cell));
    const j1 = Math.min(ny-1, Math.floor((Math.max(ay,by)+R-y0)/cell));
    const dx = bx-ax, dy = by-ay, L2 = dx*dx + dy*dy, R2 = R*R;
    let cut = 0;
    for (let j=j0; j<=j1; j++){
      const cy = y0 + (j+0.5)*cell;
      for (let i=i0; i<=i1; i++){
        const cx = x0 + (i+0.5)*cell;
        let t = L2 > 0 ? ((cx-ax)*dx + (cy-ay)*dy)/L2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = ax + t*dx - cx, ey = ay + t*dy - cy;
        if (ex*ex + ey*ey > R2) continue;
        const k = j*nx + i;
        if (h[k] > z + 1e-4){ h[k] = z; cut++; }
      }
    }
    return cut;
  }

  // Replays moves; G0 moves that remove material are reported as gouges.
  function run(gr, moves, R){
    const gouges = [];
    for (const m of moves){
      if (m.z0 == null || m.z1 == null || Math.min(m.z0, m.z1) >= 0) continue;
      const dz = m.z1 - m.z0;
      const n = Math.abs(dz) < 1e-9 ? 1 : Math.max(1, Math.ceil(Math.hypot(m.x1-m.x0, m.y1-m.y0)/gr.cell));
      for (let k=0; k<n; k++){
        const t0 = k/n, t1 = (k+1)/n;
        const z = Math.min(m.z0 + dz*t0, m.z0 + dz*t1);
        if (z >= 0) continue;
        const cut = sweep(gr, m.x0 + (m.x1-m.x0)*t0, m.y0 + (m.y1-m.y0)*t0,
                              m.x0 + (m.x1-m.x0)*t1, m.y0 + (m.y1-m.y0)*t1, z, R);
        if (cut && m.g === 0) gouges.push({x:m.x1, y:m.y1, z, cells:cut});
      }
    }
    return gouges;
  }

  // Height at a point (nearest cell).
  function at(gr, x, y){
    const i = Math.floor((x-gr.x0)/gr.cell), j = Math.floor((y-gr.y0)/gr.cell);
    if (i < 0 || j < 0 || i >= gr.nx || j >= gr.ny) return NaN;
    return gr.h[j*gr.nx + i];
  }

  return {grid, sweep, run, at};
})();
