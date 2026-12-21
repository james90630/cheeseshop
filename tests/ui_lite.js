// Cheese Shop Lite in a headless page (jsdom): the plain-English flow from request to G-code.
//   node tests/ui_lite.js out/lite.html        (needs jsdom: set JSDOM to its folder, or have it installed)
// Set up a Shapeoko 4 XXL, make a box from the words, set the stock, drill holes in from the corners,
// check the scanner passes the G-code, and that an unclear request asks instead of guessing.
const fs = require('fs'), path = require('path');
const {JSDOM} = require(process.env.JSDOM || 'jsdom');
const file = path.resolve(process.argv[2] || 'out/lite.html');
let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'ok  ' : 'FAIL') + '  ' + msg); if (!ok) fails++; };
const errors = [];
const dom = new JSDOM(fs.readFileSync(file, 'utf8'), {
  url: 'https://lite.test/lite.html', runScripts: 'dangerously', pretendToBeVisual: true,
  beforeParse(w) {
    w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    w.HTMLDialogElement.prototype.close = function () { this.open = false; };
    w.HTMLElement.prototype.scrollIntoView = function () {};
    w.HTMLCanvasElement.prototype.getContext = function () { return null; };
    w.confirm = () => true;
    w.URL.createObjectURL = () => 'blob:x'; w.URL.revokeObjectURL = () => {};
    w.addEventListener('error', e => errors.push(String(e.error || e.message)));
  }
});
const w = dom.window, d = w.document, $ = s => d.querySelector(s);
const wait = ms => new Promise(r => setTimeout(r, ms));
const ask = async text => { $('#ask').value = text; $('#go').click(); await wait(30); };
const click = el => el.dispatchEvent(new w.MouseEvent('click', {bubbles: true}));
(async () => {
  await wait(200);
  check(errors.length === 0, 'the page starts with no script errors ' + errors.join(' | '));
  check(/Generic Sim/.test($('#machineBtn').textContent), 'a fresh page uses Generic Sim: ' + $('#machineBtn').textContent);

  await ask('Set up my Shapeoko 4 XXL');
  let card = $('#drafts [data-d]');
  check(card && /Shapeoko 4 XXL/.test(card.textContent), 'the request shows the Shapeoko 4 XXL profile');
  click(card.querySelector('[data-a=usem]')); await wait(150);
  check(/Shapeoko 4 XXL · in/.test($('#machineBtn').textContent), 'using it switches the job to the machine, in inches: ' + $('#machineBtn').textContent);

  await ask('Make a box 8 x 6 x 4 inch, 1/2 plywood');
  card = $('#drafts [data-d]');
  check(card && /Box panels/.test(card.textContent), 'the box request opens the Box panels form');
  const val = k => card.querySelector(`[data-k=${k}]`);
  check(val('boxL').value === '8' && val('boxW').value === '6' && val('boxH').value === '4', 'box size filled from the words: ' + ['boxL', 'boxW', 'boxH'].map(k => val(k).value));
  check(val('boxL').closest('.f').classList.contains('words') && !val('margin').closest('.f').classList.contains('words'), 'filled fields are marked, defaults are not');
  click(card.querySelector('[data-a=add]')); await wait(200);
  let job = w.CSLite.job();
  check(job.steps.length === 1 && job.stock_t === 0.5, 'Add to job: one step, stock 0.5 in thick');
  check(/no errors/.test($('#exportBox').textContent), 'the scanner passes the box G-code: ' + $('#exportBox .status').textContent);

  d.querySelector('[data-s=stock_w]').value = '24'; d.querySelector('[data-s=stock_w]').dispatchEvent(new w.Event('change', {bubbles: true}));
  d.querySelector('[data-s=stock_d]').value = '18'; d.querySelector('[data-s=stock_d]').dispatchEvent(new w.Event('change', {bubbles: true}));
  await ask('Drill 4 holes 1/4 inch through, 1 inch in from the corners');
  card = $('#drafts [data-d]');
  check(card && /Drill holes/.test(card.textContent), 'the drill request opens Drill holes');
  check(card.querySelector('[data-k=points]').value === '1,1; 23,1; 23,17; 1,17', 'holes 1 in from each corner of the 24 x 18 stock: ' + card.querySelector('[data-k=points]').value);
  check(/T2/.test(card.querySelector('[data-tool]').selectedOptions[0].textContent), 'a 1/4 in drill is added as T2');
  click(card.querySelector('[data-a=add]')); await wait(200);
  job = w.CSLite.job();
  check(job.steps.length === 2 && job.tools['2'] && job.tools['2'].type === 'drill', 'two steps, T2 a drill');
  check(/no errors/.test($('#exportBox').textContent), 'the scanner passes the whole job: ' + $('#exportBox .status').textContent);

  await ask('carve a dragon');
  card = [...d.querySelectorAll('#drafts [data-d]')].pop();
  check(card && /not sure/.test(card.textContent), 'an unclear request asks instead of guessing');

  const run = w.CSL.runJob(job, job.post);
  check(run.ok && /G20/.test(run.gcode) && /\(1: Box panels with T1\)/.test(run.gcode) && /\(2: Drill holes with T2\)/.test(run.gcode), 'the G-code is in inches and has both steps');
  click(d.querySelector('[data-x=new]')); await wait(20);
  check($('#askDlg').open && /new job/i.test($('#askDlg').textContent), 'New job asks in the page first');
  click($('#askDlg [data-yn=y]')); await wait(150);
  check(w.CSLite.job().steps.length === 0 && /Shapeoko 4 XXL/.test($('#machineBtn').textContent), 'yes clears the steps and keeps the machine');
  check(errors.length === 0, 'no script errors along the way ' + errors.join(' | '));
  console.log(fails ? `${fails} check(s) failed` : 'Lite page flow: all checks passed');
  process.exit(fails ? 1 : 0);
})();
