// How much of a V-carve retraces earlier cuts (same XY within tol, same depth), by run length.
const fs = require('fs'), path = require('path'), vm = require('vm');
const dir = process.argv[2];
for (const f of JSON.parse(fs.readFileSync(path.join(dir, 'order.json')))) vm.runInThisContext(fs.readFileSync(path.join(dir, f), 'utf8'), {filename: f});
function measure(text, tol = 0.06){
  const pts = []; let x = 0, y = 0, z = 5, g = 0, runs = [];
  const segs = []; // cut segments so far
  const cell = 1, grid = new Map(), key = (i, j) => i + ',' + j;
  const add = s => { const i0 = Math.floor(Math.min(s[0], s[3]) / cell), i1 = Math.floor(Math.max(s[0], s[3]) / cell), j0 = Math.floor(Math.min(s[1], s[4]) / cell), j1 = Math.floor(Math.max(s[1], s[4]) / cell);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++){ const k = key(i, j); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(s); } };
  const covered = (px, py, pz, self) => { const i = Math.floor(px / cell), j = Math.floor(py / cell);
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++){ const L = grid.get(key(i + di, j + dj)); if (!L) continue;
      for (const s of L){ if (s[6] >= self) continue; const dx = s[3] - s[0], dy = s[4] - s[1], l2 = dx * dx + dy * dy; let t = l2 ? ((px - s[0]) * dx + (py - s[1]) * dy) / l2 : 0; t = Math.max(0, Math.min(1, t));
        if (Math.hypot(s[0] + t * dx - px, s[1] + t * dy - py) < tol && Math.abs(s[2] + t * (s[5] - s[2]) - pz) < 0.05) return true; } }
    return false; };
  let total = 0, dup = 0, run = 0, path = 0; const lens = [];
  for (const line of text.split('\n')){
    const w = {}; for (const m of line.matchAll(/([GXYZ])([-\d.]+)/g)) w[m[1]] = +m[2];
    if ('G' in w) g = w.G;
    const nx = 'X' in w ? w.X : x, ny = 'Y' in w ? w.Y : y, nz = 'Z' in w ? w.Z : z;
    if (g === 0 && (nx !== x || ny !== y)) { path++; if (run) lens.push(run); run = 0; }
    if (g === 1 && nz < 0 && (nx !== x || ny !== y)){
      const L = Math.hypot(nx - x, ny - y); total += L;
      if (covered((x + nx) / 2, (y + ny) / 2, (z + nz) / 2, path) && covered(nx, ny, nz, path)) { dup += L; run += L; } else { if (run) lens.push(run); run = 0; }
      add([x, y, z, nx, ny, nz, path]);
    }
    x = nx; y = ny; z = nz;
  }
  if (run) lens.push(run);
  const big = lens.filter(l => l > 25).reduce((a, b) => a + b, 0);
  return `cut ${total.toFixed(0)} mm, retraced ${dup.toFixed(0)} mm (${(100 * dup / total).toFixed(1)}%), runs >25 mm: ${big.toFixed(0)} mm, longest ${Math.max(0, ...lens).toFixed(0)} mm`;
}
const base = {x0: 0, y0: 0, x1: 160, y1: 100, margin: 6, band: 22, cornerSize: 100, lines: 'both', lineWeight: 0, weight: 0, ornWeight: 100,
  scale: 100, cut: 'vcarve', angle: 60, tipDia: 0, maxDepth: 3, passDepth: 0, grooveDepth: 0.6, feed: 1500, plunge: 500, safeZ: 5, res: 0.1};
for (const m of ['greek key', 'guilloche', 'vine', 'bead and reel', 'lines only']){
  const r = CSEngine.call('scrollframe', Object.assign({}, base, {motif: m, corner: 'rosette'}));
  console.log('frame', m.padEnd(14), measure(r.files[0].text));
}
const vc = {source: 'rosette', file: {}, cx: 100, cy: 100, fitWidth: 0, rotate: 0, mirror: false, size: 80, weight: 1, curl: 1, count: 0, mode: 'auto', angle: 60, tipDia: 0, maxDepth: 5,
  passDepth: 0, grooveDepth: 1, flatClear: false, clearStepover: 10, res: 0.1, feed: 1500, plunge: 500, safeZ: 5, toolDia: 12};
for (const s of ['rosette', 'acanthus', 'volute']) console.log('vcarve', s.padEnd(13), measure(CSEngine.call('vcarve', Object.assign({}, vc, {source: s})).files[0].text));
