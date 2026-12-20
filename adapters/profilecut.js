
  // ================================================================ shape cutout
  // Profile cut of every closed shape in an SVG or DXF. This side only reads and places the
  // shapes and works out the tool-centre paths (Clipper offsets); the Python op does the depth
  // passes, ramps and tabs. Shapes inside other shapes are holes: with side 'auto' the outer
  // ones are cut on the outside (the part) and holes on the inside. Each shape gets its nesting
  // depth so the op can cut the inner ones first, while the part is still held by the sheet.
  // params: file {name, text, shapes?}, cx, cy, fitWidth, fitHeight, rotate, mirror,
  // side ('auto' | 'outside' | 'inside' | 'on'), toolDia. Returns one file, shapes.json.
  (function(){
    var ARC = 0.02;   // mm, round joins of the offsets
    function ccw(r){ return G.area(r) < 0 ? r.slice().reverse() : r; }
    function areaOf(polys){ return polys.reduce(function(s, p){ return s + G.area(p); }, 0); }
    function r3(v){ return Math.round(v * 1000) / 1000; }
    // pieces of `lost` big enough to matter: wider than the sliver a round bit leaves in a
    // square inside corner (about a sixth of its radius), or longer than a square corner's
    // round-off (about 1.4 radii corner to corner)
    function lostSpots(lost, rad){
      // first drop hair-thin strips: rounding where the offsets don't quite meet
      lost = G.offset(G.offset(lost.map(ccw), -0.05, ARC), 0.05, ARC);
      return lost.filter(function(p){
        if (Math.abs(G.area(p)) < 1e-4) return false;
        var b = G.bbox([p]);
        return Math.hypot(b.x1 - b.x0, b.y1 - b.y0) > 1.6 * rad || G.offset([ccw(p)], -0.35 * rad, ARC).length > 0;
      }).map(function(p){ var b = G.bbox([p]); return [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]; });
    }
    function at(pt){ return 'X' + pt[0].toFixed(1) + ' Y' + pt[1].toFixed(1); }

    CSEngine.add('profilecut', function(I){
      var r = sourceShapes(I, 'load an SVG or DXF file with the shapes to cut out'), name = r.name;
      var closed = r.paths.filter(function(p){ return p.closed && p.pts.length >= 3 && Math.abs(G.area(p.pts)) > 1e-6; });
      var open = r.paths.length - closed.length;
      if (r.single) throw new Error(name + ' is a single-line font: its letters are lines, not outlines, so they ' +
                                    'can be engraved (Lettering op) but not cut out. Pick an outline font');
      if (!closed.length)
        throw new Error(open ? 'no closed shapes in ' + name + ': it has only open lines, and a cutout needs closed outlines'
                             : 'no usable shapes in ' + name);
      var warnings = r.warnings.slice();
      if (open) warnings.push(open + (open === 1 ? ' open line' : ' open lines') + ' in ' + name +
                              ' skipped: a cutout needs closed outlines (join the ends in your drawing program)');

      // place: centre the shapes' box, scale to the fit size, mirror, rotate, move to (cx, cy)
      var b = G.bbox(closed), w = b.x1 - b.x0, h = b.y1 - b.y0, k = 1;
      if (I.fitWidth > 0 && I.fitHeight > 0 && w > 0 && h > 0) k = Math.min(I.fitWidth / w, I.fitHeight / h);
      else if (I.fitWidth > 0 && w > 0) k = I.fitWidth / w;
      else if (I.fitHeight > 0 && h > 0) k = I.fitHeight / h;
      var T = G.mat(-(b.x0 + b.x1) / 2, -(b.y0 + b.y1) / 2, 1, 1, 0);
      T = G.matMul(G.mat(0, 0, I.mirror ? -k : k, k, 0), T);
      T = G.matMul(G.mat(I.cx || 0, I.cy || 0, 1, 1, I.rotate || 0), T);
      var world = G.applyPaths(r.placed ? IDENT : T, closed).map(function(p){ return ccw(p.pts); });

      // nesting: how many other shapes each one sits inside (odd = a hole)
      var depth = world.map(function(p, i){
        var a = Math.abs(G.area(p)), n = 0;
        for (var j = 0; j < world.length; j++)
          if (j !== i && Math.abs(G.area(world[j])) > a && G.inside([world[j]], p[0][0], p[0][1])) n++;
        return n;
      });

      var rad = Math.max(0, (I.toolDia || 0) / 2), bones = 0, shapes = [], tiny = [], lost = [], count = {outside: 0, inside: 0, on: 0};
      world.forEach(function(p, i){
        var side = I.side === 'auto' || !I.side ? (depth[i] % 2 ? 'inside' : 'outside') : I.side;
        var loops;
        if (side === 'on' || rad <= 0) loops = [p];
        else if (side === 'outside') {
          loops = G.offset([p], rad, ARC).filter(function(q){ return G.area(q) > 0; });
          // what the round bit can't reach from outside: grow then shrink back, compare
          lost = lost.concat(lostSpots(G.difference(G.offset(loops, -rad, ARC), [p]), rad));
        } else {
          loops = G.offset([p], -rad, ARC).filter(function(q){ return G.area(q) > 0; });
          if (!loops.length) { tiny.push(p[0]); return; }
          lost = lost.concat(lostSpots(G.difference([p], G.offset(loops, rad, ARC)), rad));
        }
        count[side]++;
        if (I.dogbone && I.dogbone !== 'none' && side !== 'on' && rad > 0){
          // dogbones: the region the bit works in is the hole (inside) or all round the shape (outside)
          var cs = CSEngine.dogbones.corners([side === 'inside' ? p : p.slice().reverse()], rad, I.dogbone, null);
          loops = loops.map(function(q){ var d = CSEngine.dogbones.apply(q, cs, 0.05 + rad * 0.02); bones += d.n; return d.pts; });
        }
        shapes.push({side: side, depth: depth[i], loops: loops.map(function(q){
          return q.map(function(v){ return [r3(v[0]), r3(v[1])]; });
        })});
      });
      if (tiny.length) warnings.push(tiny.length + (tiny.length === 1 ? ' hole is' : ' holes are') + ' smaller than the ' +
                                     I.toolDia + ' mm tool and not cut (near ' + at(tiny[0]) + ')');
      if (lost.length && !(I.dogbone && I.dogbone !== 'none')) warnings.push(lost.length + (lost.length === 1 ? ' spot is' : ' spots are') + ' narrower than the ' +
                                     I.toolDia + ' mm tool (slots or sharp inside corners) and left uncut (near ' + at(lost[0]) + ')');
      if (!shapes.length) throw new Error('every shape in ' + name + ' is smaller than the ' + I.toolDia + ' mm tool');
      var wb = G.bbox(world);
      return {files: [{name: 'shapes.json', text: JSON.stringify(shapes)}], warnings: warnings,
              notes: name + ': ' + (wb.x1 - wb.x0).toFixed(1) + ' x ' + (wb.y1 - wb.y0).toFixed(1) + ' mm; ' +
                     [['outside', 'cut outside'], ['inside', 'cut inside'], ['on', 'cut on the line']]
                       .filter(function(s){ return count[s[0]]; })
                       .map(function(s){ return count[s[0]] + (count[s[0]] === 1 ? ' shape ' : ' shapes ') + s[1]; }).join(', ') +
                     (bones ? ', ' + bones + (bones === 1 ? ' dogbone' : ' dogbones') : '')};
    });
  })();
