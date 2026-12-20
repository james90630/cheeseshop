
  // ================================================================ pocket (any shape), offsets
  // Pocket: clear the inside of every closed shape (shapes inside shapes are islands, left
  // standing), as rings of tool-centre paths. This side works out the rings with Clipper and
  // puts them in cutting order; the Python op (_pocket.py) does the depths, ramps and links.
  //   params: the shapes as for profilecut (file / lettering / shapes handed over, cx, cy,
  //   fitWidth, fitHeight, rotate, mirror), toolDia, stepover (a length), finish (allowance),
  //   restDia (0 = clear everything; else only what a bit this size couldn't reach), dogbone
  //   ('none' | 'dogbone' | 'T-bone'), dogboneIn ([x0, y0, x1, y1]: only corners inside it),
  //   climb (true: walls on the right of travel), adaptive (split the rings into pilot + light),
  //   trochoid + loopDia (loop centrelines instead of rings: troch = chains of centreline points,
  //   lap = the walls, pilot = plain rings in slots narrower than the loop; rt = the loop radius).
  //   Returns pocket.json: {comps: [{seq: [{pts, link, k}], pilot: [...], wall: [[pts]...], troch, lap}], rt}.
  // Offsets: the shapes grown (+) or shrunk (-) by each of a list of distances, for edge passes.
  (function(){
    var ARC = 0.02;
    function r4(v){ return Math.round(v * 10000) / 10000; }
    function rp(q){ return q.map(function(v){ return [r4(v[0]), r4(v[1])]; }); }
    function d2(a, b){ var dx = a[0] - b[0], dy = a[1] - b[1]; return dx * dx + dy * dy; }

    // the step's closed shapes, placed (centred on cx, cy, fitted, mirrored, rotated)
    function placedShapes(I, missing){
      var r = sourceShapes(I, missing), name = r.name;
      if (r.single) throw new Error(name + ' is a single-line font: its letters are lines, not outlines, so they ' +
                                    'can be engraved (Lettering op) but not pocketed or cut out. Pick an outline font');
      var closed = r.paths.filter(function(p){ return p.closed && p.pts.length >= 3 && Math.abs(G.area(p.pts)) > 1e-6; });
      var open = r.paths.length - closed.length;
      if (!closed.length)
        throw new Error(open ? 'no closed shapes in ' + name + ': it has only open lines, and this needs closed outlines'
                             : 'no usable shapes in ' + name);
      var warnings = (r.warnings || []).slice();
      if (open) warnings.push(open + (open === 1 ? ' open line' : ' open lines') + ' in ' + name +
                              ' skipped: this needs closed outlines (join the ends in your drawing program)');
      var b = G.bbox(closed), w = b.x1 - b.x0, h = b.y1 - b.y0, k = 1;
      if (I.fitWidth > 0 && I.fitHeight > 0 && w > 0 && h > 0) k = Math.min(I.fitWidth / w, I.fitHeight / h);
      else if (I.fitWidth > 0 && w > 0) k = I.fitWidth / w;
      else if (I.fitHeight > 0 && h > 0) k = I.fitHeight / h;
      var T = G.mat(-(b.x0 + b.x1) / 2, -(b.y0 + b.y1) / 2, 1, 1, 0);
      T = G.matMul(G.mat(0, 0, I.mirror ? -k : k, k, 0), T);
      T = G.matMul(G.mat(I.cx || 0, I.cy || 0, 1, 1, I.rotate || 0), T);
      var world = G.applyPaths(r.placed ? IDENT : T, closed).map(function(p){ return p.pts; });
      return {name: name, world: world, warnings: warnings, notes: r.notes || ''};
    }

    // polygons with holes: [{outer, holes: [...]}] from a flat list of rings (outer anticlockwise)
    function nest(rings){
      var outers = rings.filter(function(q){ return G.area(q) > 0; }), holes = rings.filter(function(q){ return G.area(q) < 0; });
      var polys = outers.map(function(o){ return {outer: o, holes: [], a: G.area(o)}; });
      polys.sort(function(a, b){ return a.a - b.a; });   // smallest first: a hole belongs to the smallest outer round it
      holes.forEach(function(hl){
        for (var i = 0; i < polys.length; i++) if (G.inside([polys[i].outer], hl[0][0], hl[0][1])) { polys[i].holes.push(hl); return; }
      });
      return polys;
    }
    function inPoly(P, x, y){
      if (!G.inside([P.outer], x, y)) return false;
      for (var i = 0; i < P.holes.length; i++) if (G.inside([P.holes[i]], x, y)) return false;
      return true;
    }
    // the same ring starting at its point nearest q
    function startNear(pts, q){
      var best = 0, bd = Infinity;
      for (var i = 0; i < pts.length; i++){ var d = d2(pts[i], q); if (d < bd){ bd = d; best = i; } }
      return {pts: pts.slice(best).concat(pts.slice(0, best)), d: Math.sqrt(bd)};
    }

    // dogbones: at each corner of the region the round bit can't reach (an inside corner of the
    // pocket), the wall pass runs out to touch the corner and back. T-bone: out along the longer side.
    function corners(region, rad, style, box){
      var out = [];
      region.forEach(function(ring){
        var n = ring.length;
        for (var i = 0; i < n; i++){
          var a = ring[(i + n - 1) % n], p = ring[i], c = ring[(i + 1) % n];
          var ex = p[0] - a[0], ey = p[1] - a[1], fx = c[0] - p[0], fy = c[1] - p[1];
          var le = Math.hypot(ex, ey), lf = Math.hypot(fx, fy);
          if (le < 1e-6 || lf < 1e-6) continue;
          ex /= le; ey /= le; fx /= lf; fy /= lf;
          var cr = ex * fy - ey * fx, dot = ex * fx + ey * fy;
          var turn = Math.atan2(cr, dot);              // > 0: a left turn = a corner the bit can't fill (region on the left)
          if (turn < 0.17) continue;                   // straighter than ~170 deg, or the other way round
          if (box && !(p[0] > box[0] + 1e-6 && p[0] < box[2] - 1e-6 && p[1] > box[1] + 1e-6 && p[1] < box[3] - 1e-6)) continue;
          var bx = fx - ex, by = fy - ey, bl = Math.hypot(bx, by);
          bx /= bl; by /= bl;                          // into the region, halving the corner
          var half = (Math.PI - turn) / 2;             // half the inside angle
          var v = [p[0] + bx * rad / Math.sin(half), p[1] + by * rad / Math.sin(half)];   // where the wall pass turns
          var to = [p[0] + bx * rad, p[1] + by * rad];                                      // touches the corner
          if (style === 'T-bone' && half >= Math.PI / 4 - 1e-3){
            // along the longer side: keep the bit tangent to it and run on until it touches the corner
            var nx, ny;
            if (le >= lf){ nx = -ey; ny = ex; } else { nx = -fy; ny = fx; }   // left normal = into the region
            to = [p[0] + nx * rad, p[1] + ny * rad];
          }
          out.push({v: v, to: to});
        }
      });
      return out;
    }
    function withDogbones(ring, cs, tol){
      if (!cs.length) return {pts: ring, n: 0};
      var out = [], n = 0;
      ring.forEach(function(q){
        out.push(q);
        for (var i = 0; i < cs.length; i++){
          if (!cs[i].used && d2(q, cs[i].v) < tol * tol){ out.push(cs[i].to, q); cs[i].used = true; n++; break; }
        }
      });
      return {pts: out, n: n};
    }

    function lostSpots(lost, rad){
      lost = G.offset(G.offset(lost, -0.05, ARC), 0.05, ARC);
      return lost.filter(function(p){
        if (Math.abs(G.area(p)) < 1e-4) return false;
        var b = G.bbox([p]);
        return Math.hypot(b.x1 - b.x0, b.y1 - b.y0) > 1.6 * rad || G.offset([p.slice()], -0.35 * rad, ARC).length > 0;
      });
    }

    CSEngine.dogbones = {corners: corners, apply: withDogbones};   // Profile cut uses them too

    CSEngine.add('pocket', function(I){
      var sh = placedShapes(I, 'load an SVG or DXF file with the shapes to pocket');
      var warnings = sh.warnings.slice();
      var rad = Math.max(1e-4, (I.toolDia || 0) / 2), s = Math.max(0.01, I.stepover || rad), fa = Math.max(0, I.finish || 0);
      var region = G.union(sh.world, 'evenodd');
      if (I.grow) region = G.offset(region, I.grow, ARC);   // a fit allowance all round
      if (!region.length) throw new Error('the shapes in ' + sh.name + ' enclose no area');
      var wall = G.offset(region, -rad, ARC);
      if (!wall.length) throw new Error('every shape in ' + sh.name + ' is narrower than the ' + I.toolDia + ' tool');
      var dom = fa > 0 ? G.offset(region, -(rad + fa), ARC) : wall;
      if (!dom.length) throw new Error('the finish allowance leaves no room for the ' + I.toolDia + ' tool in ' + sh.name);
      var rest = I.restDia > I.toolDia;
      if (rest){
        var R = I.restDia / 2, reached = G.offset(G.offset(region, -R, ARC), R, ARC);
        var left = lostSpots(G.difference(region, reached), rad);
        if (!left.length) throw new Error('a ' + I.restDia + ' bit already reaches all of ' + sh.name + ': nothing left for the smaller bit');
        dom = G.intersect(dom, G.offset(left, rad + 0.1, ARC));
        if (!dom.length) throw new Error('what the ' + I.restDia + ' bit left is narrower than the ' + I.toolDia + ' tool');
      }
      if (I.cleared && I.cleared.length){
        // rest from the earlier steps: what they already took down to this depth is left out
        var clr = G.union(I.cleared.map(function(r){ return [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]]; }), 'nonzero');
        var cc = Math.max(0.02, I.clearedCell || 0.1);
        var left2 = G.difference(region, G.offset(clr, cc * 0.75, ARC));   // cell edges are conservative
        left2 = lostSpots(G.offset(G.offset(left2, -cc, ARC), cc, ARC), rad);
        if (!left2.length) throw new Error('the earlier steps already cleared all of ' + sh.name + ' to this depth');
        dom = G.intersect(dom, G.offset(left2, rad + 0.1, ARC));
        if (!dom.length) throw new Error('what the earlier steps left in ' + sh.name + ' is narrower than the ' + I.toolDia + ' tool');
        rest = true;
      }
      var lost = lostSpots(G.difference(region, G.offset(wall, rad, ARC)), rad);
      if (I.dogbone && I.dogbone !== 'none') lost = [];
      if (lost.length){
        var lb = G.bbox([lost[0]]);
        warnings.push(lost.length + (lost.length === 1 ? ' spot is' : ' spots are') + ' narrower than the ' + I.toolDia +
                      ' tool (corners or slots) and left uncut (near X' + ((lb.x0 + lb.x1) / 2).toFixed(1) + ' Y' + ((lb.y0 + lb.y1) / 2).toFixed(1) + ')');
      }

      // rings: the domain shrunk by the stepover, again and again
      var levels = [], cur = dom, k = 0;
      while (cur.length && k < 4000){ levels.push(cur); k++; cur = G.offset(dom, -k * s, ARC); }
      var flip = function(q){ return I.climb === false ? q.slice().reverse() : q; };   // Clipper: outer anticlockwise, holes clockwise = climb
      var comps = nest(dom).map(function(P){ return {P: P, rings: []}; });
      function compOf(q){
        return comps.filter(function(C){ return inPoly(C.P, q[0][0], q[0][1]) || G.inside([C.P.outer], q[0][0], q[0][1]); })[0] || comps[0];
      }

      // trochoidal: the loop centrelines are the domain shrunk by the loop radius, then by every
      // loop width (each band of loops meets the next, so nothing is left between them); the walls
      // get a lap at each level (the corners the loops round off). What the loops can't reach and
      // is too thick for that lap (slots narrower than the loop) is cleared first in plain rings.
      var TR = null;
      if (I.trochoid){
        var rt = Math.min(rad, Math.max(0.05, (I.loopDia || rad) / 2)), ts = 2 * rt, te = 0.02;
        var tl = [], tk = 0, tc = G.offset(dom, -(rt + te), ARC);
        while (tc.length && tk < 4000){ tl.push(tc); tk++; tc = G.offset(dom, -(rt + te + tk * ts), ARC); }
        var core = tl[0] || [];
        var swept = core.length ? G.offset(core, rt + te + rad, ARC) : [];
        var heavy = G.difference(G.offset(dom, rad, ARC), swept).filter(function(q){
          return Math.abs(G.area(q)) > 1e-3 && G.offset([q], -0.3 * rad, ARC).length > 0;
        });
        var pre = heavy.length ? G.intersect(dom, G.offset(heavy, rad + 0.05, ARC)) : [];
        var pl = [], pc = pre, pk = 0;
        while (pc.length && pk < 4000){ pl.push(pc); pk++; pc = G.offset(pre, -pk * s, ARC); }
        TR = {rt: rt, ts: ts, coreT: core.length ? G.offset(core, 0.9 * te, ARC) : [], tl: tl, pl: pl, narrow: heavy.length};
        comps.forEach(function(C){ C.troch = []; C.pre = []; });
        tl.forEach(function(rings, k){ rings.forEach(function(q){ compOf(q).troch.push({k: k, pts: flip(q)}); }); });
        pl.forEach(function(rings, k){ rings.forEach(function(q){ compOf(q).pre.push({k: k, pts: flip(q)}); }); });
      }
      // the loop centreline can be fed straight along from a to b (it stays where the loops fit)
      function segIn(a, b){
        var n = Math.max(2, Math.ceil(Math.sqrt(d2(a, b)) / (0.25 * TR.rt)));
        for (var i = 1; i < n; i++){
          var t = i / n;
          if (!G.inside(TR.coreT, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)) return false;
        }
        return true;
      }
      var polysAt = levels.map(nest);
      levels.forEach(function(rings, lk){
        rings.forEach(function(q){
          var c = compOf(q);
          // a pilot ring (adaptive): its polygon has nothing deeper inside it
          var mine = polysAt[lk].filter(function(P){ return P.outer === q || P.holes.indexOf(q) >= 0; })[0];
          var leaf = !mine || !(levels[lk + 1] || []).some(function(d){ return inPoly(mine, d[0][0], d[0][1]); });
          c.rings.push({k: lk, pts: flip(q), leaf: leaf, L: G.pathLength(q, true)});
        });
      });

      // cutting order in each component: deepest rings first, nearest next; a ring one step out
      // and within reach is linked (fed straight on to), others are entered afresh
      function order(rings, from, reach){
        reach = reach || 1.6 * s;
        var todo = rings.slice(), seq = [], p = from, pk = null;
        todo.sort(function(a, b){ return b.k - a.k; });
        while (todo.length){
          var kk = todo[0].k, best = -1, bd = Infinity, bs = null;
          for (var i = 0; i < todo.length && todo[i].k === kk; i++){
            var st = p ? startNear(todo[i].pts, p) : {pts: todo[i].pts, d: 0};
            if (st.d < bd){ bd = st.d; best = i; bs = st; }
          }
          var rg = todo.splice(best, 1)[0];
          var link = p !== null && pk !== null && pk - rg.k <= 1 && bd <= reach + 1e-3;
          seq.push({pts: rp(bs.pts), link: link, k: rg.k});
          p = bs.pts[0]; pk = rg.k;
        }
        return seq;
      }
      var cs = I.dogbone && I.dogbone !== 'none' ? corners(region, rad, I.dogbone, I.dogboneIn) : [];
      var nbones = 0, out = [], from = null, wallPolys = fa > 0 ? nest(wall) : [];
      comps.sort(function(a, b){ var A = G.bbox([a.P.outer]), B = G.bbox([b.P.outer]); return (A.y0 - B.y0) || (A.x0 - B.x0); });
      comps.forEach(function(C){
        if (!C.rings.length) return;
        var res = {};
        if (TR){
          // chains of loop centrelines: middle out, each ring once round, linked on to the next ring out
          // where the link stays inside the loop domain; otherwise a new chain (entered afresh)
          res.pilot = order(C.pre, from);
          var chains = [], cur = null;
          order(C.troch, res.pilot.length ? res.pilot[res.pilot.length - 1].pts[0] : from, 1.6 * TR.ts).forEach(function(st){
            var pts = st.pts.concat([st.pts[0]]);
            if (cur && st.link && segIn(cur[cur.length - 1], pts[0])) Array.prototype.push.apply(cur, pts);
            else { cur = pts.slice(); chains.push(cur); }
          });
          res.troch = chains.map(rp);
          res.lap = [C.P.outer].concat(C.P.holes).map(function(q){ return rp(flip(q)); });
          res.seq = [];
        } else if (I.adaptive){
          res.pilot = order(C.rings.filter(function(r){ return r.leaf; }), from);
          res.seq = order(C.rings.filter(function(r){ return !r.leaf; }), res.pilot.length ? res.pilot[0].pts[0] : from);
        } else res.seq = order(C.rings, from);
        // the wall pass (finish allowance or dogbones): the walls of this component
        if (fa > 0 || cs.length){
          if (fa > 0){   // the wall polygon this area lies in (each wall is cut once, with the first area in it)
            var W = wallPolys.filter(function(P){ return !P.done && inPoly(P, C.P.outer[0][0], C.P.outer[0][1]); })[0];
            var walls = W ? [W.outer].concat(W.holes) : [];
            if (W) W.done = true;
            res.wall = walls.map(function(q){ var d = withDogbones(flip(q), cs, 0.05 + rad * 0.02); nbones += d.n; return rp(d.pts); });
          } else if (TR){   // no allowance: the wall lap is the wall
            res.lap = res.lap.map(function(q){ var d = withDogbones(q, cs, 0.05 + rad * 0.02); nbones += d.n; return rp(d.pts); });
          } else {   // no allowance: the outermost rings are the walls
            res.seq = res.seq.map(function(st){
              if (st.k !== 0) return st;
              var d = withDogbones(st.pts, cs, 0.05 + rad * 0.02); nbones += d.n;
              return {pts: rp(d.pts), link: st.link, k: st.k};
            });
          }
        }
        out.push(res);
        if (TR){ var lc = res.troch[res.troch.length - 1]; if (lc) from = lc[lc.length - 1]; }
        else {
          var last = (res.seq.length ? res.seq : res.pilot)[(res.seq.length ? res.seq : res.pilot).length - 1];
          if (last) from = last.pts[0];
        }
      });
      if (!out.length) throw new Error('nothing to pocket in ' + sh.name);
      var wb = G.bbox(region), notes = sh.name + ': ' + (wb.x1 - wb.x0).toFixed(1) + ' x ' + (wb.y1 - wb.y0).toFixed(1) +
          (out.length > 1 ? ', ' + out.length + ' separate areas' : '') + (rest ? ', only what ' + (I.cleared && I.cleared.length ? 'the earlier steps' : 'the ' + I.restDia + ' bit') + ' left' : '') +
          (cs.length ? ', ' + nbones + (nbones === 1 ? ' dogbone' : ' dogbones') : '');
      if (TR) notes += ', trochoidal loops ' + (2 * TR.rt).toFixed(2) + ' wide' +
                       (TR.narrow ? ', ' + TR.narrow + (TR.narrow === 1 ? ' narrow part' : ' narrow parts') + ' cleared first in plain rings' : '');
      if (sh.notes) notes = sh.notes + '; ' + notes;
      var doc = {comps: out, region: region};   // the area to clear, for the preview's uncut check
      if (TR) doc.rt = TR.rt;
      return {files: [{name: 'pocket.json', text: JSON.stringify(doc)}], warnings: warnings, notes: notes};
    });

    CSEngine.add('offsets', function(I){
      var sh = placedShapes(I, 'load an SVG or DXF file with the shapes');
      var region = G.union(sh.world, 'evenodd');
      if (!region.length) throw new Error('the shapes in ' + sh.name + ' enclose no area');
      var sets = (I.offsets || []).map(function(d){
        var rings = Math.abs(d) < 1e-9 ? region : G.offset(region, d, ARC);
        return rings.map(function(q){ return rp(I.climb === false ? q.slice().reverse() : q); });
      });
      var wb = G.bbox(region);
      return {files: [{name: 'offsets.json', text: JSON.stringify({sets: sets})}], warnings: sh.warnings,
              notes: (sh.notes ? sh.notes + '; ' : '') + sh.name + ': ' + (wb.x1 - wb.x0).toFixed(1) + ' x ' + (wb.y1 - wb.y0).toFixed(1)};
    });
  })();
