// Injected after the page's own script: waits for Python, runs scenarios, writes <pre id="probe">.
(async function () {
  const out = [], log = s => out.push(s), errs = [];
  addEventListener('error', e => errs.push(e.message));
  const t0 = performance.now();
  while (!api && performance.now() - t0 < 240000) {
    if ($('#status').dataset.state === 'error') break;
    await new Promise(r => setTimeout(r, 250));
  }
  log('boot ' + $('#status').textContent + ' ' + Math.round(performance.now() - t0) + ' ms, ops ' + OPS.length);
  const mk = (op, params, dia) => normalize({name: 't', units: 'mm', post: 'grbl', safe_z: 6, clearance: 1, rapid_rate: 3000,
    tools: {'1': Object.assign({name: 't', diameter: dia, rpm: 18000, center_cut: true}, {'vcarve.design': {type: 'vbit', angle: 60}, 'frame.scroll': {type: 'vbit', angle: 60}, 'box.vmitre': {type: 'vbit', angle: 90}}[op] || {})}, steps: [{op, tool: 1, params}]});
  // results come back from the worker: run and wait for this run's answer
  const runWait = () => new Promise(res => { const id0 = runId; run(); const iv = setInterval(() => {
    if (!busy && runId > id0) { clearInterval(iv); res(result); } }, 10); });
  const go = async (label, op, params, dia) => {
    job = mk(op, params, dia);
    const t = performance.now();
    await runWait();
    const r = result;
    log(`${r.ok ? 'ok  ' : 'FAIL'} ${label}: ${r.ok ? r.lines + ' lines, cut Z ' + r.cut_bounds.min[2] + ', ' + r.warnings.length + ' warnings' : r.error.slice(0, 160)} (${Math.round(performance.now() - t)} ms)`);
    return r;
  };
  // the form for every new op renders (drop-down, long text, file fields)
  for (const id of ['stand.phone', 'box.panels', 'box.vmitre', 'relief.image', 'vcarve.design', 'frame.scroll', 'drill.grid']) {
    job = mk(id, {}, 6.35); open.add(job.steps[0].id); section = 'ops';
    try { renderJob(); log(`form ${id}: ${$('#pane-job').querySelectorAll('[data-path^="steps.0.params"]').length} fields` +
      ($('#pane-job select[data-path]') ? ', drop-down ' + $('#pane-job select[data-path]').options.length : '') +
      ($('#pane-job [data-act=loadfile]') ? ', file field' : '')); }
    catch (e) { log('FAIL form ' + id + ': ' + e.message); }
  }
  await go('old op pocket.rect', 'pocket.rect', {}, 6.35);
  await go('old op surface.dome', 'surface.dome', {}, 6.35);
  await go('drill grid', 'drill.grid', {}, 3);
  await go('phone stand Pixel 8a horn + straight cable', 'stand.phone', {phone: 'Pixel 8a', cable: 'straight', tBot: 19}, 3.175);
  await go('phone stand landscape no horn', 'stand.phone', {orient: 'landscape', style: 'no horn'}, 3.175);
  await go('box panels everything', 'box.panels', {}, 3.175);
  await go('box panels rabbets', 'box.panels', {cut: 'rabbets (bit 1)'}, 6.35);
  await go('V-bit mitre box', 'box.vmitre', {}, 25.4);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="80mm" height="40mm" viewBox="0 0 80 40"><text x="0" y="0"></text><path d="M5 5 H75 V35 H5 Z M20 12 C30 2 50 2 60 12 L60 28 L20 28 Z"/><path d="M5 38 L75 38" fill="none" stroke="#000"/></svg>';
  await go('V-carve SVG', 'vcarve.design', {source: 'file', file: await readParamFile(new File([svg], 'a.svg', {type: 'image/svg+xml'}), 'file'), cx: 60, cy: 40, flatClear: true}, 12);
  await go('V-carve acanthus', 'vcarve.design', {source: 'acanthus', size: 60, count: 7}, 12);
  // a picture through the page's own loader
  const c = document.createElement('canvas'); c.width = 300; c.height = 200;
  const g = c.getContext('2d'); g.fillStyle = '#333'; g.fillRect(0, 0, 300, 200);
  g.fillStyle = '#eee'; g.beginPath(); g.arc(150, 100, 70, 0, 7); g.fill(); g.fillStyle = '#888'; g.fillRect(40, 30, 60, 140);
  const blob = await new Promise(r => c.toBlob(r, 'image/png'));
  const img = await readParamFile(new File([blob], 'disc.png', {type: 'image/png'}), 'image');
  log(`picture loaded ${img.w} x ${img.h}, ${img.data.length} b64 chars`);
  await go('image relief roughing', 'relief.image', {image: img, width: 90, depth: 5, res: 0.3, pass: 'roughing'}, 6.35);
  await go('image relief finishing', 'relief.image', {image: img, width: 90, depth: 5, res: 0.3, pass: 'finishing', fStep: 15}, 3.175);
  // conditional fields: rectangle fields only in rectangle mode
  job = mk('frame.scroll', {}, 6.35); open.add(job.steps[0].id); renderJob();
  const nA = $('#pane-job').querySelectorAll('[data-path^="steps.0.params"]').length, hasX = !!$('#pane-job [data-path="steps.0.params.width"]');
  job.steps[0].params.around = 'rectangle'; renderJob();
  const nB = $('#pane-job').querySelectorAll('[data-path^="steps.0.params"]').length, hasX2 = !!$('#pane-job [data-path="steps.0.params.width"]');
  log(`${!hasX && hasX2 ? 'ok  ' : 'FAIL'} frame form: ${nA} fields (no rectangle) -> ${nB} with rectangle`);
  // frame round an image relief, two tools
  job = normalize({name: 'framed relief', units: 'mm', post: 'grbl', safe_z: 6, clearance: 1, rapid_rate: 3000,
    tools: {'1': {name: '1/8 ball', diameter: 3.175, rpm: 18000, center_cut: true, type: 'ball'}, '2': {name: '60° V-bit', diameter: 12, rpm: 18000, center_cut: true, type: 'vbit', angle: 60}},
    steps: [{op: 'relief.image', tool: 1, params: {image: img, width: 120, depth: 4, res: 0.3, fStep: 15}},
            {op: 'frame.scroll', tool: 2, params: {motif: 'vine', corner: 'flourish', band: 22}}]});
  let t = performance.now(); let r = await runWait();
  log(`${r.ok ? 'ok  ' : 'FAIL'} framed relief: ${r.ok ? r.lines + ' lines, X ' + r.cut_bounds.min[0] + '..' + r.cut_bounds.max[0] + ', Y ' + r.cut_bounds.min[1] + '..' + r.cut_bounds.max[1] : r.error}`);
  t = performance.now(); await runWait(); log('rerun unchanged: ' + Math.round(performance.now() - t) + ' ms');
  job.steps[1].params.band = 24; t = performance.now(); await runWait();
  log('edit the frame (step 2) only: ' + Math.round(performance.now() - t) + ' ms, ' + result.lines + ' lines');
  open.clear(); open.add(job.steps[1].id); renderJob(); renderOutput();
  // speaker enclosure: notes shown, origin + work zero fields present
  await go('speaker box (6.5 woofer, ported)', 'box.speaker', {}, 6.35);
  log('speaker notes: ' + (result.notes || []).length + ' -> ' + (result.notes || [])[0]);
  job = mk('box.speaker', {size: location.hash === '#front' ? '6.5" round' : '6x9" oval', type: location.hash === '#front' ? 'woofer' : 'full-range', rebate: 4, panels: location.hash === '#front' ? 'front only' : 'all six'}, 6.35); open.clear(); open.add(job.steps[0].id);
  section = 'ops'; renderJob(); await runWait();
  log('notes on screen: ' + $('#msgs').querySelectorAll('.note').length + ', origin field: ' + !!$('#pane-job [data-path="steps.0.params.place"]') +
      ', rebate drop-down options: ' + ($('#pane-job select[data-path="steps.0.params.size"]') || {options: []}).options.length);
  section = 'setup'; renderJob(); log('work zero buttons: ' + $('#pane-job').querySelectorAll('[data-path="zero"]').length); section = 'ops'; renderJob();
  // autosave, tools rows, stock thickness, simulated cut
  save(); const saved = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
  log(`${saved && saved.steps.length === job.steps.length ? 'ok  ' : 'FAIL'} autosave holds the job (${saved ? saved.steps.length : 0} steps)`);
  section = 'tools'; job.tools['2'] = {name: 'V', diameter: 12, rpm: 18000, type: 'vbit', angle: 60, feed: 1500, plunge: 400}; renderJob();
  log(`tools: ${$('#pane-job').querySelectorAll('.tool2').length} type rows, V angle field ${!!$('#pane-job [data-path="tools.2.angle"]')}`);
  section = 'setup'; renderJob(); log('stock thickness field: ' + !!$('#pane-job [data-path="stock_t"]')); section = 'ops';
  job = normalize({name: 'framed relief', units: 'mm', post: 'grbl', safe_z: 6, clearance: 1, rapid_rate: 3000,
    tools: {'1': {name: '1/8 ball', diameter: 3.175, rpm: 18000, type: 'ball', feed: 2000, plunge: 500},
            '2': {name: '60 V', diameter: 12, rpm: 18000, type: 'vbit', angle: 60, feed: 1500, plunge: 400}},
    steps: [{op: 'relief.image', tool: 1, params: {image: img, width: 120, depth: 4, res: 0.3, fStep: 15}},
            {op: 'frame.scroll', tool: 2, params: {motif: 'guilloche', corner: 'rosette', band: 22}}]});
  await runWait(); view.mode = 'sim'; const t0s = performance.now(); fit(); draw();
  log(`${sim && sim.result === result ? 'ok  ' : 'FAIL'} sim view: deepest ${sim ? (-sim.zmin).toFixed(2) : '?'}, ${sim ? sim.gouges.length : '?'} gouges, warnings ${result.warnings.length}`);
  if (location.hash !== '#sim') view.mode = 'top';
  else { document.querySelectorAll('#viewmode button').forEach(x => x.setAttribute('aria-pressed', x.dataset.v === 'sim')); open.clear(); renderJob(); renderOutput(); }
  // timing (real clock when run without --virtual-time-budget): draw cost on the framed relief
  view.mode = 'top'; fit();
  let td = performance.now(); for (let k = 0; k < 5; k++) draw(); td = (performance.now() - td) / 5;
  let segsN = 0; for (const sg of result.segments) segsN += sg.p.length / 3;
  const tOld = performance.now();   // the old way: one stroke per segment
  for (const sg of result.segments) if (sg.k === 'f') for (let i = 3; i < sg.p.length; i += 3) { ctx.beginPath(); ctx.moveTo(X(sg.p[i - 3]), Y(sg.p[i - 2])); ctx.lineTo(X(sg.p[i]), Y(sg.p[i + 1])); ctx.stroke(); }
  log(`draw ${td.toFixed(1)} ms batched vs ${(performance.now() - tOld).toFixed(1)} ms one stroke per segment (${segsN} points); last run ${Math.round(lastRunMs)} ms in the worker; worker: ${!!(worker && worker.terminate)}`);
  // preview draw of the last result
  try { draw(); log('preview drawn'); } catch (e) { log('FAIL preview: ' + e.message); }
  log('page errors: ' + JSON.stringify(errs));
  const pre = document.createElement('pre'); pre.id = 'probe'; pre.textContent = out.join('\n');
  if (['#shot', '#front', '#sim'].includes(location.hash)) pre.style.display = 'none';
  document.body.prepend(pre);
})();
