// Cheese Shop Lite: the Claude helper with a stand-in for Anthropic (no network, no key used).
//   node tests/t_lite_ask.js out/engines lite
// Checks the request (model, headers, JSON-only prompt) and that the answer is checked like a form:
// unknown ops and settings are dropped, bad values are dropped with the reason, good ones are kept.
const fs = require('fs'), path = require('path'), vm = require('vm');
const eng = process.argv[2] || 'out/engines', lite = process.argv[3] || 'lite';
const store = {};
global.localStorage = {getItem: k => store[k] || null, setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; }};
let sent = null, answer = null;
global.fetch = (url, opt) => { sent = {url, opt}; return Promise.resolve({ok: true, status: 200, json: () => Promise.resolve({content: [{type: 'text', text: answer}]})}); };
for (const f of [eng + '/csengine.js', eng + '/boxpanels.js', lite + '/core.js', lite + '/job.js', lite + '/ops.js', lite + '/machines.js', lite + '/ask.js'])
  vm.runInThisContext(fs.readFileSync(f, 'utf8'), {filename: f});
let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'ok  ' : 'FAIL') + '  ' + msg); if (!ok) fails++; };
const job = {units: 'mm', stock_w: 300, stock_d: 200, stock_t: 18, tools: {}, steps: []};
(async () => {
  check(!CSL.ask.ready(), 'no key: Claude is off');
  await CSL.ask.ask('x', job).then(() => check(false, 'asking with no key fails'), e => check(/API key/.test(e.message), 'asking with no key says to add one'));
  CSL.ask.setKey(' sk-test ');
  check(CSL.ask.ready() && CSL.ask.getKey() === 'sk-test', 'the key is kept, trimmed');
  answer = 'Here you go: {"steps": [' +
    '{"op": "pocket.rect", "params": {"width": 80, "length": 40, "depth": 6, "colour": "red"}, "note": "centred"},' +
    '{"op": "drill.points", "params": {"points": "20,20; 280,20", "depth": -5}},' +
    '{"op": "gcode.raw", "params": {"text": "G1 X0"}},' +
    '{"machine": "so4xxl", "note": "Shapeoko"}]}';
  const rs = await CSL.ask.ask('a pocket 80 by 40, 6 deep, and two holes', job);
  const b = JSON.parse(sent.opt.body), h = sent.opt.headers;
  check(sent.url === 'https://api.anthropic.com/v1/messages' && b.model === 'claude-haiku-5-5', 'the request goes to Anthropic with Haiku 5.5');
  check(h['x-api-key'] === 'sk-test' && h['anthropic-version'] && h['anthropic-dangerous-direct-browser-access'] === 'true', 'key and browser headers set');
  check(/never write G-code/.test(b.system) && /pocket\.rect/.test(b.system) && /so4xxl/.test(b.system), 'the prompt lists ops and machines and rules out G-code');
  check(rs.length === 3, 'unknown op dropped, three steps kept: ' + rs.length);
  check(rs[0].op === 'pocket.rect' && rs[0].params.width === 80 && rs[0].params.depth === 6 && !('colour' in rs[0].params), 'good settings kept, unknown setting dropped');
  check(rs[0].notes.some(n => /colour/.test(n)), 'the dropped setting is shown');
  check(rs[1].op === 'drill.points' && rs[1].params.points && !('depth' in rs[1].params) && rs[1].notes.some(n => /depth/.test(n)), 'a bad value is dropped with the reason');
  check(rs[2].kind === 'machine' && rs[2].machine === 'so4xxl', 'a machine answer is kept');
  answer = 'sorry, no';
  await CSL.ask.ask('hi', job).then(() => check(false, 'an answer with no JSON fails'), e => check(/no settings/.test(e.message), 'an answer with no JSON says so'));
  console.log(fails ? `${fails} check(s) failed` : 'Lite Claude helper: all checks passed');
  process.exit(fails ? 1 : 0);
})();
