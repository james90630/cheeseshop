// Cheese Shop Lite in a headless page (jsdom): no dead ends. Every problem has a way out on screen.
//   node tests/ui_lite_guide.js out/lite.html        (needs jsdom: set JSDOM to its folder)
// A fresh page says what to do first; a bad setting keeps its card open with the setting marked and a
// fix; a step that can't be cut gets a fix button (a smaller bit, the stock size); an unclear request
// lists every job Lite does; Open in full away from the GitHub site hands the job over as a file.
const fs = require('fs'), path = require('path');
const {JSDOM} = require(process.env.JSDOM || 'jsdom');
const file = path.resolve(process.argv[2] || 'out/lite.html');
let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'ok  ' : 'FAIL') + '  ' + msg); if (!ok) fails++; };
const errors = [];
const dom = new JSDOM(fs.readFileSync(file, 'utf8'), {
  url: 'https://viewer.test/lite.html', runScripts: 'dangerously', pretendToBeVisual: true,
  beforeParse(w) {
    w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    w.HTMLDialogElement.prototype.close = function () { this.open = false; };
    w.HTMLElement.prototype.scrollIntoView = function () {};
    w.HTMLCanvasElement.prototype.getContext = function () { return null; };
    w.URL.createObjectURL = () => 'blob:x'; w.URL.revokeObjectURL = () => {};
    w.addEventListener('error', e => errors.push(String(e.error || e.message)));
  }
});
const w = dom.window, d = w.document, $ = s => d.querySelector(s), $$ = s => [...d.querySelectorAll(s)];
const wait = ms => new Promise(r => setTimeout(r, ms));
const click = el => el.dispatchEvent(new w.MouseEvent('click', {bubbles: true}));
const ask = async text => { $('#ask').value = text; $('#go').click(); await wait(30); };
const btn = (root, re) => [...(root || d).querySelectorAll('button,a')].find(b => re.test(b.textContent));
const card = () => $$('#drafts [data-d]').pop();
const setStock = async (k, v) => { const el = d.querySelector('[data-s=' + k + ']'); el.value = v; el.dispatchEvent(new w.Event('change', {bubbles: true})); await wait(150); };
(async () => {
  await wait(200);
  check(!$('#guide').hidden && /Step 1 of 3/.test($('#guide').textContent), 'a fresh page says what to do first: ' + $('#guide').textContent.slice(0, 60));
  click(btn($('#guide'), /Just try it/)); await wait(150);
  check(/Step 2 of 3/.test($('#guide').textContent), 'then the stock: ' + $('#guide').textContent.slice(0, 50));
  await setStock('stock_w', '300'); await setStock('stock_d', '200'); await setStock('stock_t', '18');
  check(/Step 3 of 3/.test($('#guide').textContent), 'then what to make');

  // a bad value in a card: the card stays, the setting is marked, a fix puts it right
  await ask('pocket 60 x 40 x 5 mm');
  let c = card(); c.querySelector('[data-k=depth]').value = '-5';
  click(c.querySelector('[data-a=add]')); await wait(50);
  c = card();
  check(c && w.CSLite.job().steps.length === 0, 'a bad setting is not added: the card stays open');
  check(c.querySelector('.problem') && c.querySelector('.f.bad [data-k=depth]'), 'the problem is shown and the depth field is marked');
  const fx = btn(c.querySelector('.problem'), /^Use |default/);
  check(!!fx, 'the card offers a fix: ' + (fx && fx.textContent));
  click(fx); await wait(30); c = card();
  check(+c.querySelector('[data-k=depth]').value > 0 && !c.querySelector('.problem'), 'the fix puts in a good value and clears the problem: ' + c.querySelector('[data-k=depth]').value);
  click(c.querySelector('[data-a=add]')); await wait(200);
  check(w.CSLite.job().steps.length === 1 && /no errors/.test($('#exportBox').textContent), 'then it adds and the G-code is ready');

  // a step that can't be cut: a 3 mm pocket with the 6.35 mm bit
  await ask('pocket a 3 mm circle 5 deep');
  click(card().querySelector('[data-a=add]')); await wait(250);
  let job = w.CSLite.job();
  check(job.steps.length === 2, 'the small pocket is added as step 2');
  c = card();
  check(c && /smaller than/.test(c.textContent), 'its card opens again with the reason');
  const prob = $$('#msgs .problem').find(p => /Step 2/.test(p.textContent));
  check(!!prob, 'under the preview: step 2 left out, with buttons');
  const small = prob && btn(prob, /Use a .* bit/);
  check(!!small, 'one of them is a smaller bit: ' + (small && small.textContent));
  click(small); await wait(250);
  job = w.CSLite.job();
  check(job.steps[1].tool === 2 && job.tools['2'] && job.tools['2'].diameter < 3, 'step 2 now uses T2, ' + (job.tools['2'] && job.tools['2'].diameter) + ' mm');
  check(!$('#msgs .problem') && /no errors/.test($('#exportBox').textContent), 'nothing is left out and the scanner passes');
  check(!card(), 'the card opened for that problem closes itself once the step is cut');
  check(/Ready/.test($('#guide').textContent), 'the guide says it is ready: ' + $('#guide').textContent.slice(0, 40));

  // through holes with no stock thickness: the fix is the stock
  await setStock('stock_t', '');
  await ask('drill holes through at 20,20');
  click(card().querySelector('[data-a=add]')); await wait(250);
  const sp = $$('#msgs .problem').find(p => /Step 3/.test(p.textContent));
  check(sp && btn(sp, /stock size/), 'a through hole with no stock thickness offers "Set the stock size"');
  const dc2 = card(); if (dc2) click(dc2.querySelector('[data-a=drop]'));
  await setStock('stock_t', '18');
  check(!$('#msgs .problem'), 'with the thickness back, the step is cut');

  // an unclear request lists every job, and can be typed again
  await ask('carve a dragon');
  c = card();
  check(c.querySelectorAll('[data-a=pick]').length === 11 && btn(c, /another way/), 'an unclear request lists all 11 jobs and "Say it another way"');
  click(btn(c, /another way/)); await wait(20);
  check($('#ask').value === 'carve a dragon' && !card(), 'Say it another way puts the words back in the box');

  // Open in full away from the GitHub site: a dialog with the job file and the link
  click($('[data-x=full]')); await wait(20);
  const a = $('#askDlg a');
  check($('#askDlg').open && a && /james90630\.github\.io\/cheeseshop\/cheeseshop\.html/.test(a.href) && btn($('#askDlg'), /Save the job/), 'Open in full gives a job file and a link, not a missing page');
  check(errors.length === 0, 'no script errors along the way ' + errors.join(' | '));
  console.log(fails ? fails + ' check(s) failed' : 'Lite guided errors: all checks passed');
  process.exit(fails ? 1 : 0);
})();
