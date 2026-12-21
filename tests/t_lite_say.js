// Cheese Shop Lite's plain-English parser against a list of requests people make.
//   node tests/t_lite_say.js            (from the repo folder)
// Each case: the words, what it should pick (an op id, "machine:<profile id>" or "unsure"), the
// settings it must fill (a subset), and the job it starts from (units, stock). The parser has to get
// at least 90% right, and it must never fill a setting with a wrong value: a missing value is
// allowed (the default stays, and the person sees it), a wrong one is not.
const fs = require('fs'), path = require('path'), vm = require('vm');
const L = path.join(__dirname, '..', 'lite');
for (const f of ['core.js', 'job.js', 'ops.js', 'machines.js', 'say.js']) vm.runInThisContext(fs.readFileSync(path.join(L, f), 'utf8'), {filename: f});

const MM = {units: 'mm'}, IN = {units: 'in'};
const STOCK_IN = {units: 'in', stock_w: 12, stock_d: 8, stock_t: 0.75};
const STOCK_MM = {units: 'mm', stock_w: 300, stock_d: 200, stock_t: 18};
const C = [
  // ---- machines
  ['set up my shapeoko 4 xxl', 'machine:so4xxl'], ['Set up my Shapeoko 4 XXL', 'machine:so4xxl'], ['setup shapeoko xxl', 'machine:so4xxl'],
  ['I have a Shapeoko 4', 'machine:so4'], ['my machine is a shapeoko 4 XL', 'machine:so4xl'], ['shapeoko 5 pro 4x4', 'machine:so5_4x4'],
  ['set up a Shapeoko 5 Pro 4 x 2', 'machine:so5_4x2'], ['Shapeoko HDM please', 'machine:hdm'], ['use the generic sim', 'machine:sim'],
  ['set up a simulator', 'machine:sim'], ['generic sim machine', 'machine:sim'], ['set up my 3018', 'machine:g3018'],
  ['genmitsu 4040 pro', 'machine:g4040'], ['set up my longmill', 'machine:longmill'], ['onefinity woodworker', 'machine:onefinity'],
  ['set up my x-carve', 'machine:xcarve'], ['set up my tinybee', 'machine:tinybee'], ['set up my fluidnc machine', 'machine:fluidnc'],
  ['set up my machine, it runs grbl', 'machine:grbl'], ['set up my fluidnc router 600 x 400 mm', 'machine:fluidnc', {area: [600, 400, null], post: 'fluidnc'}],
  ['my machine is grbl, 24 x 24 inch', 'machine:grbl', {area: [609.6, 609.6, null]}], ['set up my 4x4 fluidnc cnc with a vfd spindle 24000 rpm', 'machine:fluidnc', {spindle: 'vfd', rpm: [0, 24000]}],
  ['set up my shapeoko 4 xxl with a bitzero', 'machine:so4xxl', {probe: 'XYZ corner'}], ['shapeoko 4 with a touch plate', 'machine:so4', {probe: 'Z'}],
  ['set up my machine', 'machine:sim'],
  // ---- boxes
  ['make a box', 'box.panels'], ['Make a box 8 x 6 x 4 inch, 1/2 plywood', 'box.panels', {boxL: 203.2, boxW: 152.4, boxH: 101.6, stockT: 12.7}],
  ['make a box 8 x 6 x 4 inch, 1/2 plywood', 'box.panels', {boxL: 8, boxW: 6, boxH: 4, stockT: 0.5, rabbetWidth: 0.5}, IN],
  ['box 300 x 200 x 150 mm in 12 mm ply', 'box.panels', {boxL: 300, boxW: 200, boxH: 150, stockT: 12}],
  ['I want a box 10x8x5 from 3/4 inch plywood', 'box.panels', {boxL: 10, boxW: 8, boxH: 5, stockT: 0.75}, IN],
  ['make an open box 200 by 150 by 80', 'box.panels', {boxL: 200, boxW: 150, boxH: 80, chk_top: false}],
  ['box with no lid 6 x 4 x 3', 'box.panels', {boxL: 6, boxW: 4, boxH: 3, chk_top: false}, IN],
  ['make a box with butt joints 250 x 150 x 100', 'box.panels', {boxL: 250, boxW: 150, boxH: 100, rabbetOn: false}],
  ['box 12 x 9 x 6 inches without tabs', 'box.panels', {boxL: 12, boxW: 9, boxH: 6, tabsOn: false}, IN],
  ['a small crate 400 x 300 x 250 mm', 'box.panels', {boxL: 400, boxW: 300, boxH: 250}],
  ['make a box 8x6, 4 inches tall', 'box.panels', {boxL: 8, boxW: 6, boxH: 4}, IN],
  ['make a box 220 x 160 x 90 on a 600 x 500 sheet', 'box.panels', {boxL: 220, boxW: 160, boxH: 90, stockW: 600, stockH: 500}],
  ['box 8 x 6 x 4 in', 'box.panels', {boxL: 203.2, boxW: 152.4, boxH: 101.6}],
  ['make me a keepsake box 7 x 5 x 3 inch', 'box.panels', {boxL: 7, boxW: 5, boxH: 3}, IN],
  ['make a box, 6 by 6 by 6', 'box.panels', {boxL: 6, boxW: 6, boxH: 6}, IN],
  ['toolbox 16 x 8 x 6 inches in 1/2 ply', 'box.panels', {boxL: 16, boxW: 8, boxH: 6, stockT: 0.5}, IN],
  ['make a box 300x200x150', 'box.panels', {boxL: 300, boxW: 200, boxH: 150}],
  ['make a bottomless box 100 x 100 x 50', 'box.panels', {chk_bottom: false}],
  // ---- drilling
  ['drill holes', 'drill.points'], ['drill 4 holes', 'drill.points'],
  ['Drill 4 holes 1/4 inch through, 1 inch in from the corners', 'drill.points', {through: true, points: '1,1; 11,1; 11,7; 1,7'}, STOCK_IN],
  ['drill 4 holes 6 mm through, 20 mm in from the corners', 'drill.points', {through: true, points: '20,20; 280,20; 280,180; 20,180'}, STOCK_MM],
  ['drill a hole at 50, 30 10 mm deep', 'drill.points', {points: '50,30', depth: 10}], ['drill holes at 10,10 and 50,10 and 90,10', 'drill.points', {points: '10,10; 50,10; 90,10'}],
  ['drill 3 holes 32 mm apart', 'drill.points', {points: '118,100; 150,100; 182,100'}, STOCK_MM],
  ['five holes 2 inches apart 1/2 deep', 'drill.points', {depth: 0.5}, STOCK_IN],
  ['pilot holes at 20,20; 80,20', 'drill.points', {points: '20,20; 80,20'}],
  ['drill a 3 mm hole 12 mm deep at 40,40', 'drill.points', {depth: 12, points: '40,40'}],
  ['drill holes through the board at 1,1 and 11,7', 'drill.points', {through: true, points: '1,1; 11,7'}, STOCK_IN],
  ['make 2 holes at 25,25 and 75,25, 5 mm deep', 'drill.points', {points: '25,25; 75,25', depth: 5}],
  ['drill 4 screw holes in from the corners', 'drill.points', {points: '20,20; 280,20; 280,180; 20,180'}, STOCK_MM],
  ['drill a hole in each corner 15 mm in', 'drill.points', {points: '15,15; 285,15; 285,185; 15,185'}, STOCK_MM],
  ['holes at 2,2 and 4,2 3/8 deep', 'drill.points', {points: '2,2; 4,2', depth: 0.375}, IN],
  // ---- grids
  ['drill a grid of holes 20 mm apart', 'drill.grid', {spacing_x: 20, spacing_y: 20}], ['pegboard holes every 1 inch', 'drill.grid', {spacing_x: 1, spacing_y: 1}, IN],
  ['shelf pin holes 32 mm apart 10 mm deep', 'drill.grid', {spacing_x: 32, depth: 10}], ['grid of holes 25 mm spacing in a 200 x 100 area', 'drill.grid', {spacing_x: 25, width: 200, length: 100}],
  ['drill a grid 1/2 inch apart, 1 inch from the edges', 'drill.grid', {spacing_x: 0.5, margin: 1}, STOCK_IN],
  ['rows of holes every 30 mm through', 'drill.grid', {spacing_x: 30, through: true}, STOCK_MM],
  ['hole grid 40 mm apart over the whole board', 'drill.grid', {spacing_x: 40, width: 300, length: 200}, STOCK_MM],
  // ---- bolt circles
  ['6 holes on a 60 mm bolt circle', 'drill.boltcircle', {count: 6, circle: 60}], ['bolt circle 8 holes 100 mm', 'drill.boltcircle', {count: 8, circle: 100}],
  ['drill 5 holes in a circle 3 inches across', 'drill.boltcircle', {count: 5, circle: 3}, IN], ['4 holes around a 50 mm circle at 60,60', 'drill.boltcircle', {count: 4, circle: 50, cx: 60, cy: 60}],
  ['pcd 80 mm, 6 holes', 'drill.boltcircle', {count: 6, circle: 80}], ['circle of 12 holes 200 mm diameter', 'drill.boltcircle', {count: 12, circle: 200}],
  ['3 holes evenly around a 2 inch circle', 'drill.boltcircle', {count: 3, circle: 2}, IN], ['bolt circle of 4 holes, 1 inch circle, centred', 'drill.boltcircle', {count: 4, circle: 1, place: 'centre', place_x: 6, place_y: 4}, STOCK_IN],
  // ---- counterbores
  ['counterbore for m6 screws at 20,20 and 60,20', 'pocket.counterbore', {cb_dia: 11, hole_dia: 6.6, points: '20,20; 60,20'}],
  ['m4 counterbores', 'pocket.counterbore', {cb_dia: 8, hole_dia: 4.5}], ['counterbore an m8 cap screw', 'pocket.counterbore', {cb_dia: 15, hole_dia: 9}],
  ['recess for a #8 screw at 1,1', 'pocket.counterbore', {cb_dia: 0.3543, points: '1,1'}, IN], ['socket head m5 at 30,30', 'pocket.counterbore', {cb_dia: 10, points: '30,30'}],
  ['counterbored holes for m6 bolts through 18 mm ply', 'pocket.counterbore', {cb_dia: 11, hole_depth: 18.5}, {units: 'mm', stock_t: 18}],
  // ---- pockets
  ['pocket 60 x 40 x 5 mm', 'pocket.rect', {width: 60, length: 40, depth: 5}], ['cut a pocket 2 x 3 inch 1/4 deep', 'pocket.rect', {width: 2, length: 3, depth: 0.25}, IN],
  ['rectangular recess 100 by 50, 6 mm deep', 'pocket.rect', {width: 100, length: 50, depth: 6}], ['pocket 4 x 2 inches half inch deep centred', 'pocket.rect', {width: 4, length: 2, depth: 0.5, place: 'centre'}, STOCK_IN],
  ['hollow out 200 x 120 x 10 mm', 'pocket.rect', {width: 200, length: 120, depth: 10}], ['pocket 50 x 30 at 10,10 3 mm deep', 'pocket.rect', {width: 50, length: 30, x: 10, y: 10, depth: 3}],
  ['mortise 40 x 10 x 20 mm deep', 'pocket.rect', {width: 40, length: 10, depth: 20}], ['pocket with square corners 3 x 2 x 0.5', 'pocket.rect', {width: 3, length: 2, dogbone: 'dogbone'}, IN],
  ['tray pocket 250 x 150 x 12 mm', 'pocket.rect', {width: 250, length: 150, depth: 12}], ['recess 1 x 1 inch, 1/8 deep', 'pocket.rect', {width: 1, length: 1, depth: 0.125}, IN],
  ['cavity 80 x 60, 15 deep', 'pocket.rect', {width: 80, length: 60, depth: 15}], ['clear out a 5 x 3 area 0.25 deep', 'pocket.rect', {width: 5, length: 3, depth: 0.25}, IN],
  ['pocket 90 x 55 x 4 with t-bones', 'pocket.rect', {dogbone: 'T-bone'}],
  // ---- round pockets
  ['round pocket 50 mm 5 mm deep', 'pocket.circle', {diameter: 50, depth: 5}], ['circular pocket 3 inch diameter 1/4 deep', 'pocket.circle', {diameter: 3, depth: 0.25}, IN],
  ['bore a 35 mm hole 12 mm deep for a hinge cup', 'pocket.circle', {diameter: 35, depth: 12}], ['coaster recess 95 mm round 3 mm deep', 'pocket.circle', {diameter: 95, depth: 3}],
  ['pocket a 40 mm circle 8 deep at 60,60', 'pocket.circle', {diameter: 40, depth: 8, cx: 60, cy: 60}], ['cup holder 3.5 inch diameter 1 inch deep', 'pocket.circle', {diameter: 3.5, depth: 1}, IN],
  ['round recess 2 inch across, half inch deep, centred', 'pocket.circle', {diameter: 2, depth: 0.5, place: 'centre'}, STOCK_IN],
  ['circle pocket 20 mm diameter 4 mm deep', 'pocket.circle', {diameter: 20, depth: 4}],
  // ---- cut outs
  ['cut out a rectangle 100 x 60', 'profile.rect', {width: 100, length: 60}], ['cut out a 6 x 4 inch panel with tabs', 'profile.rect', {width: 6, length: 4, tabs_per_side: 1}, STOCK_IN],
  ['cut a square 50 x 50 mm through', 'profile.rect', {width: 50, length: 50, through: true}, STOCK_MM], ['profile 120 x 80, 10 mm deep', 'profile.rect', {width: 120, length: 80, depth: 10}],
  ['cut out a 3 x 2 inch hole', 'profile.rect', {width: 3, length: 2, side: 'inside'}, STOCK_IN], ['cut out a sign blank 12 x 6', 'profile.rect', {width: 12, length: 6}, IN],
  ['cut to size 280 x 190', 'profile.rect', {width: 280, length: 190}, STOCK_MM], ['cutout 4x4 with 2 tabs per side', 'profile.rect', {width: 4, length: 4, tabs_per_side: 2}, STOCK_IN],
  ['cut around a 150 x 100 part, 12 mm deep', 'profile.rect', {width: 150, length: 100, depth: 12}], ['cut out a window 5 x 3 inch', 'profile.rect', {side: 'inside'}, STOCK_IN],
  ['cut out a plaque 200 x 100 mm', 'profile.rect', {width: 200, length: 100, through: true}, STOCK_MM],
  // ---- flattening
  ['flatten the board', 'facing.zigzag'], ['flatten my spoilboard', 'facing.zigzag'], ['surface the stock 1 mm', 'facing.zigzag', {depth: 1, width: 300, length: 200}, STOCK_MM],
  ['face 0.5 mm off a 200 x 150 area', 'facing.zigzag', {depth: 0.5, width: 200, length: 150}], ['skim 1/32 off the top', 'facing.zigzag', {depth: 0.0313}, STOCK_IN],
  ['level the slab, take 2 mm', 'facing.zigzag', {depth: 2}], ['flatten a 24 x 18 inch area 1/16 deep', 'facing.zigzag', {width: 24, length: 18, depth: 0.0625}, IN],
  ['surfacing 300 x 300 0.3 mm', 'facing.zigzag', {width: 300, length: 300}],
  // ---- slots
  ['cut a slot 100 mm long 5 mm deep', 'slot.line', {x1: 100, depth: 5}], ['dado 12 inches long 1/4 deep', 'slot.line', {x1: 12, depth: 0.25}, IN],
  ['slot from 10,10 to 90,10 3 mm deep', 'slot.line', {x0: 10, y0: 10, x1: 90, y1: 10, depth: 3}], ['groove 200 mm long 4 deep', 'slot.line', {x1: 200, depth: 4}],
  ['channel 150 mm long 6 mm deep', 'slot.line', {x1: 150, depth: 6}], ['cut a straight groove 8 inch long', 'slot.line', {x1: 8}, IN],
  // ---- arcs
  ['circular groove 80 mm diameter 2 mm deep', 'path.arc', {diameter: 80, depth: 2, sweep: 360}], ['cut a ring 100 mm across 3 deep', 'path.arc', {diameter: 100, sweep: 360}],
  ['arc 60 mm diameter 90 degrees', 'path.arc', {diameter: 60, sweep: 90}], ['half circle groove 4 inch diameter', 'path.arc', {diameter: 4, sweep: 180}, IN],
  ['engrave a circle 50 mm 1 mm deep', 'path.arc', {diameter: 50, depth: 1, sweep: 360}], ['groove a 3 inch circle, centred', 'path.arc', {diameter: 3, sweep: 360, place: 'centre'}, STOCK_IN],
  // ---- more wording (written after the parser, to check it isn't fitted to the list above)
  ['could you set up a shapeoko 5 pro 4x4 for me', 'machine:so5_4x4'], ['i run a genmitsu 3018', 'machine:g3018'],
  ['I need a box that is 9 by 7 by 3 inches out of half inch ply', 'box.panels', {boxL: 9, boxW: 7, boxH: 3, stockT: 0.5}, IN],
  ['please make a small box, 120 x 80 x 60 mm, no lid', 'box.panels', {boxL: 120, boxW: 80, boxH: 60, chk_top: false}],
  ['put 2 holes at 30,40 and 70,40 all the way through', 'drill.points', {points: '30,40; 70,40', through: true}, STOCK_MM],
  ['drill a single hole at 6,4 1/2 inch deep', 'drill.points', {points: '6,4', depth: 0.5}, IN],
  ['i want 8 holes evenly around a 4 inch circle', 'drill.boltcircle', {count: 8, circle: 4}, IN],
  ['shelf pins every 32 mm, 12 deep', 'drill.grid', {spacing_x: 32, depth: 12}],
  ['make a pocket 3 x 5 inches, 3/8 deep', 'pocket.rect', {width: 3, length: 5, depth: 0.375}, IN],
  ['round pocket for a 1.5 inch coin, 1/8 deep', 'pocket.circle', {depth: 0.125}, IN],
  ['cut out a 10 x 4 inch board with tabs', 'profile.rect', {width: 10, length: 4}, STOCK_IN],
  ['flatten 1 mm off the whole thing', 'facing.zigzag', {depth: 1, width: 300}, STOCK_MM],
  ['cut a dado 250 mm long and 6 mm deep', 'slot.line', {x1: 250, depth: 6}],
  ['counterbore 4 holes for m6 screws', 'pocket.counterbore', {cb_dia: 11}],
  ['groove a full circle 120 mm across, 2 mm deep', 'path.arc', {diameter: 120, depth: 2, sweep: 360}],
  // ---- not sure
  ['hello', 'unsure'], ['what can you do', 'unsure'], ['make something nice', 'unsure'], ['carve a dragon', 'unsure']
];

let ok = 0, wrong = 0, fails = [];
const near = (a, b) => typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-3 : JSON.stringify(a) === JSON.stringify(b);
for (const [text, want, fill = {}, job = MM] of C) {
  const r = CSL.say.parse(text, job)[0];
  const got = r.kind === 'machine' ? 'machine:' + r.machine : r.kind === 'op' ? r.op : 'unsure';
  let good = got === want, bad = [];
  if (good) {
    const params = r.kind === 'machine' ? r.params : r.params;
    for (const [k, v] of Object.entries(fill)) {
      if (!(k in params)) { good = false; bad.push(k + ' missing (want ' + JSON.stringify(v) + ')'); }
      else if (!near(params[k], v) && !(Array.isArray(v) && v.every((x, i) => x === null ? params[k][i] == null : near(params[k][i], x)))) {
        good = false; bad.push(k + ' = ' + JSON.stringify(params[k]) + ', want ' + JSON.stringify(v)); wrong++;
      }
    }
  }
  if (good) ok++; else fails.push(`"${text}" -> ${got}${bad.length ? ' (' + bad.join('; ') + ')' : ''}, want ${want}`);
}
// a request with two steps keeps them apart, and a later step sees the stock the first one named
const two = CSL.say.parse('make a box 8 x 6 x 4 inch, 1/2 plywood, then drill 4 holes in the lid', IN);
const twoOk = two.length === 2 && two[0].op === 'box.panels' && two[1].op === 'drill.points';
if (!twoOk) fails.push('two steps: ' + JSON.stringify(two.map(s => s.op || s.kind)));
// a profile fills the job's machine settings
const job = CSL.machines.apply({}, CSL.machines.byId('so4xxl'));
const profOk = job.units === 'in' && job.post === 'grbl' && Math.abs(job.safe_z - 0.25) < 1e-9;
if (!profOk) fails.push('profile apply: ' + JSON.stringify(job));
fails.forEach(f => console.log('FAIL ' + f));
const pct = 100 * ok / C.length;
console.log(`plain English: ${ok} of ${C.length} requests right (${pct.toFixed(0)}%), ${wrong} wrong values filled; two-step ${twoOk ? 'ok' : 'FAIL'}, profiles ${profOk ? 'ok' : 'FAIL'}`);
process.exit(pct >= 90 && wrong === 0 && twoOk && profOk ? 0 : 1);
