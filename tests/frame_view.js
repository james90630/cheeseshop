// Renders scroll frames as SVG: each cutting move drawn as wide as the V-bit cuts at its depth.
const fs = require('fs'), path = require('path'), vm = require('vm');
const dir = process.argv[2], outHtml = process.argv[3];
for (const f of JSON.parse(fs.readFileSync(path.join(dir, 'order.json')))) vm.runInThisContext(fs.readFileSync(path.join(dir, f), 'utf8'), {filename: f});
const meta = JSON.parse(CSEngine.run('__meta__', '{"of":"scrollframe"}'));
const base = {x0: 0, y0: 0, x1: 160, y1: 100, margin: 6, band: 22, cornerSize: 100, lines: 'both', lineWeight: 0, weight: 0, ornWeight: 100,
  scale: 100, cut: 'vcarve', angle: 60, tipDia: 0, maxDepth: 3, passDepth: 0, grooveDepth: 0.6, feed: 1500, plunge: 500, safeZ: 5, res: 0.1};
function svg(text, ang, label, ms){
  let x = 0, y = 0, z = 5, g = 0, segs = [];
  for (const line of text.split('\n')){
    const w = {}; for (const m of line.matchAll(/([GXYZ])([-\d.]+)/g)) w[m[1]] = +m[2];
    if ('G' in w) g = w.G;
    const nx = 'X' in w ? w.X : x, ny = 'Y' in w ? w.Y : y, nz = 'Z' in w ? w.Z : z;
    if (g === 1 && nz < 0 && z < 0.01 && (nx !== x || ny !== y)) segs.push([x, y, nx, ny, Math.max(0.15, -2 * Math.min(z, nz) * Math.tan(ang * Math.PI / 360))]);
    x = nx; y = ny; z = nz;
  }
  const W = 160 + 2 * 28, H = 100 + 2 * 28;
  return `<figure><svg viewBox="${-28} ${-28} ${W} ${H}" width="430"><rect x="-28" y="-28" width="${W}" height="${H}" fill="#d9b37c"/>` +
    `<g transform="translate(0,100) scale(1,-1)" stroke="#5a3a17" stroke-linecap="round" fill="none">` +
    segs.map(s => `<line x1="${s[0]}" y1="${s[1]}" x2="${s[2]}" y2="${s[3]}" stroke-width="${s[4].toFixed(2)}"/>`).join('') +
    `</g></svg><figcaption>${label} · ${ms} ms</figcaption></figure>`;
}
const cells = [];
const cases = (process.argv[4] ? process.argv[4].split(',') : meta.motifs).map((m, i) => ({motif: m, corner: meta.corners[i % meta.corners.length]}))
  .concat([{motif: 'greek key', corner: 'block', cut: 'engrave'}, {motif: 'vine', corner: 'flourish', cornerSize: 160, lines: 'outer'},
           {motif: 'guilloche', corner: 'rosette', scale: 70}]);
for (const c of cases){
  const p = Object.assign({}, base, c), t0 = Date.now(), r = CSEngine.call('scrollframe', p);
  const label = `${c.motif} / ${c.corner}${c.cut ? ' / ' + c.cut : ''}${c.cornerSize ? ' / corner ' + c.cornerSize + '%' : ''}${c.scale ? ' / scale ' + c.scale + '%' : ''}`;
  if (!r.ok){ cells.push(`<figure><b>FAIL ${label}: ${r.errors}</b></figure>`); console.log('FAIL', label, r.errors); continue; }
  console.log('ok', label, r.files[0].text.split('\n').length, 'lines,', Date.now() - t0, 'ms', r.warnings.join(' | '), '|', r.notes);
  cells.push(svg(r.files[0].text, p.angle, label, Date.now() - t0));
}
fs.writeFileSync(outHtml, `<!doctype html><meta charset=utf-8><style>body{margin:8px;background:#222;color:#ddd;font:12px sans-serif;display:flex;flex-wrap:wrap;gap:6px}figure{margin:0}</style>${cells.join('')}`);
