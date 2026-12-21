// Runs jobs through Cheese Shop Lite's JavaScript engine (for tests/t_lite.py).
//   node tests/lite_run.js <engines folder> <lite folder> <jobs.json> <out.json>
const fs = require('fs'), path = require('path'), vm = require('vm');
const [eng, lite, inp, outp] = process.argv.slice(2);
// Math libraries round sin / cos / tan (and pow) differently in the last binary digit (CPython uses the
// system's, V8 and Pyodide fdlibm). Harmless, but it can flip a tie (two holes exactly as far away)
// or a last written digit, so the test hands the JavaScript side CPython's own values: LITE_TRIG is a
// table of them, and every input it lacks is written to LITE_TRIG_MISS for the next round.
if (process.env.LITE_TRIG) {
  const table = JSON.parse(fs.readFileSync(process.env.LITE_TRIG, 'utf8')), miss = new Set(), b = Buffer.alloc(8);
  const key = x => { b.writeDoubleLE(x); return b.toString('hex'); };
  for (const fn of ['sin', 'cos', 'tan']) {
    const native = Math[fn], t = table[fn] || {};
    Math[fn] = x => { const k = key(x); if (k in t) return t[k]; miss.add(fn + ' ' + k); return native(x); };
  }
  // x ** 0.5 (cut_box) is pow in both, and pow libraries differ the same way
  const npow = Math.pow, tp = table.sqrt || {};
  Math.pow = (x, y) => { if (y !== 0.5) return npow(x, y); const k = key(x); if (k in tp) return tp[k]; miss.add('sqrt ' + k); return npow(x, y); };
  process.on('exit', () => fs.writeFileSync(process.env.LITE_TRIG_MISS, JSON.stringify([...miss])));
}
for (const f of [path.join(eng, 'csengine.js'), path.join(eng, 'boxpanels.js'),
                 path.join(lite, 'core.js'), path.join(lite, 'job.js'), path.join(lite, 'ops.js')])
  vm.runInThisContext(fs.readFileSync(f, 'utf8'), {filename: f});
const jobs = JSON.parse(fs.readFileSync(inp, 'utf8'));
const out = jobs.map(({job, post}) => {
  const r = CSL.runJob(job, post);
  return r.ok ? {ok: true, gcode: r.gcode} : {ok: false, error: r.error};
});
fs.writeFileSync(outp, JSON.stringify(out));
