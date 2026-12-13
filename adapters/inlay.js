
  // ================================================================ V-carve inlay
  // A matching pocket and plug from one SVG or DXF drawing, cut with the same V-bit.
  // The pocket is an ordinary V-carve of the shapes to the pocket depth. The plug is the
  // mirror image, carved upside down in the inlay wood: everything round the shapes (out to a
  // border) is V-carved along its medial axis and the whole cut pushed down by a start depth,
  // so the plug's walls below that depth are the pocket's walls turned over. Glued in face
  // down, the plug stops when its walls meet the pocket's, with its face a glue gap above the
  // pocket floor; its backing stands a saw-off gap above the surface.
  //   start depth = pocket depth - glue gap; plug cleared to start depth + saw-off gap.
  // Optional flat-bit steps clear the wide flat areas first (pocket floor, plug background);
  // their loops go back as shapes.json-style data and the Python op ramps them down.
  // params: file {name, text, shapes?}, cx, cy, fitWidth, rotate, mirror,
  // part ('pocket' | 'plug' | 'pocket clearing' | 'plug clearing'), angle, tipDia,
  // pocketDepth, glueGap, sawGap, border, passDepth, vClear, clearStepover (%),
  // flatStepover (%), res, feed, plunge, safeZ, toolDia.
  (function(){
    var ARC = 0.02;
    function f1(v){ return (Math.round(v * 10) / 10).toString(); }
    function f2(v){ return (Math.round(v * 100) / 100).toString(); }
    function r3(v){ return Math.round(v * 1000) / 1000; }

    // the closed shapes of the file, placed like the V-carve op places them
    function placed(I){
      var r = sourceShapes(I, 'load an SVG or DXF file with the shapes to inlay'), name = r.name;
      var closed = r.paths.filter(function(p){ return p.closed && p.pts.length >= 3 && Math.abs(G.area(p.pts)) > 1e-6; });
      var open = r.paths.length - closed.length;
      if (r.single) throw new Error(name + ' is a single-line font: its letters are lines, not outlines, so they ' +
                                            'can\'t be inlaid. Pick an outline font');
      if (!closed.length)
        throw new Error(open ? 'no closed shapes in ' + name + ': it has only open lines, and an inlay needs closed outlines'
                             : 'no usable shapes in ' + name);
      var b = G.bbox(closed), w = b.x1 - b.x0;
      var k = I.fitWidth > 0 && w > 0 ? I.fitWidth / w : 1;
      var T = G.mat(-(b.x0 + b.x1) / 2, -(b.y0 + b.y1) / 2, 1, 1, 0);
      T = G.matMul(G.mat(0, 0, I.mirror ? -k : k, k, 0), T);
      T = G.matMul(G.mat(I.cx || 0, I.cy || 0, 1, 1, I.rotate || 0), T);
      return {name: name, open: open, warnings: r.warnings, rings: G.applyPaths(r.placed ? IDENT : T, closed).map(function(p){ return p.pts; })};
    }

    // depth passes, as V-Carve Studio does them: each cut finished in passes before the next
    function passes(cuts, passDepth){
      var ops = [], pd = passDepth > 0 ? passDepth : 1e9;
      cuts.forEach(function(c){
        var deepest = 0;
        c.pts.forEach(function(p){ if (p[2] < deepest) deepest = p[2]; });
        var np = Math.max(1, Math.ceil(-deepest / pd - 1e-6)), pts = c.pts;
        for (var k = 1; k <= np; k++){
          var floor = k === np ? -Infinity : -k * pd;
          var pp = pts.map(function(p){ return [p[0], p[1], Math.max(p[2], floor)]; });
          if (k < np) pp = G.simplify(pp, 0.004);
          ops.push({kind: c.kind, pts: pp, closed: c.closed, pass: k, passes: np});
          if (!c.closed) pts = pts.slice().reverse();
        }
      });
      return ops;
    }

    CSEngine.add('inlay', function(I){
      var part = I.part || 'pocket';
      var plug = part.indexOf('plug') === 0, clearing = part.indexOf('clearing') > 0;
      var t = Math.tan(I.angle / 2 * Math.PI / 180), tipR = (I.tipDia || 0) / 2;
      var D = I.pocketDepth, gap = I.glueGap, saw = I.sawGap, S = D - gap, H = S + saw;
      if (!(I.angle > 0 && I.angle < 180)) throw new Error('the V-bit angle must be between 0 and 180 degrees');
      if (!(S > 0)) throw new Error('the glue gap (' + gap + ' mm) must be less than the pocket depth (' + D + ' mm)');

      var pl = placed(I), warnings = pl.warnings.slice();
      if (pl.open) warnings.push(pl.open + (pl.open === 1 ? ' open line' : ' open lines') + ' in ' + pl.name +
                                 ' skipped: an inlay needs closed outlines (join the ends in your drawing program)');
      var rings = pl.rings;
      // the plug is the mirror image (it is turned face down to glue in), about the same centre
      if (plug) rings = rings.map(function(r){ return r.map(function(p){ return [2 * (I.cx || 0) - p[0], p[1]]; }).reverse(); });
      var shapes = E.prepareRegion([rings]);
      if (!shapes.length) throw new Error('no area to inlay in ' + pl.name);
      var sb = G.bbox(shapes);

      // the area the V-bit carves, and how deep it carves there (below the start depth, for the plug)
      var vDepth = plug ? saw : D, rmax = tipR + vDepth * t, area = shapes, border = I.border;
      if (plug){
        var need = Math.ceil((rmax + 1) * 10) / 10;   // the wall, then at least 1 mm of floor
        if (border < need){
          warnings.push('plug border raised from ' + border + ' to ' + need + ' mm so the plug walls and some floor fit inside it');
          border = need;
        }
        area = E.prepareRegion([G.difference(G.offset(shapes, border, ARC), shapes)]);
      }
      var full = plug ? H : D;    // deepest cut of this part
      var size = f1(sb.x1 - sb.x0) + ' x ' + f1(sb.y1 - sb.y0) + ' mm';

      if (clearing){
        // flat bit: concentric loops over the area the V-bit would clear at full depth
        var R = (I.toolDia || 0) / 2;
        if (!(R > 0)) throw new Error('the clearing bit needs a diameter');
        var flat = G.offset(area, -rmax, ARC);
        if (!flat.length) throw new Error('nothing for a flat bit to clear: the V-bit reaches full depth only along lines here, ' +
                                          'so the ' + (plug ? 'plug' : 'pocket') + ' step does it all');
        var step = Math.max(0.05, Math.min(50, I.flatStepover || 40) / 100 * 2 * R), levels = [];
        for (var k = 0; k < 5000; k++){
          var ls = G.offset(flat, -(R + k * step), 0.01);
          if (!ls.length) break;
          levels.push(ls.map(function(l){ return l.map(function(v){ return [r3(v[0]), r3(v[1])]; }); }));
        }
        if (!levels.length) throw new Error('the ' + I.toolDia + ' mm bit is wider than every flat area here: leave the clearing to the V-bit step');
        // what the round bit can't reach: corners and strips narrower than it
        var reach = G.offset(G.offset(flat, -R, 0.01), R, 0.01);
        var left = G.offset(G.offset(G.difference(flat, reach), -0.1, ARC), 0.1, ARC)
                    .filter(function(p){ return Math.abs(G.area(p)) > 0.5; });
        if (left.length) warnings.push(left.length + (left.length === 1 ? ' spot' : ' spots') + ' of the flat area ' +
                                       (left.length === 1 ? 'is' : 'are') + ' narrower than the ' + I.toolDia +
                                       ' mm bit and left for the V-bit step (keep Clear flat areas on there' +
                                       (plug ? ', or widen the plug border' : '') + ')');
        var loops = [];
        for (var j = levels.length - 1; j >= 0; j--) levels[j].forEach(function(l){ loops.push(l); });   // innermost first
        return {files: [{name: 'clear.json', text: JSON.stringify({depth: full, loops: loops})}], warnings: warnings,
                notes: 'inlay ' + part + ' from ' + pl.name + ', ' + size + (plug ? ', mirrored' : '') + ': flat floor at ' +
                       f2(full) + ' mm, ' + loops.length + (loops.length === 1 ? ' loop' : ' loops') +
                       '; the V-bit step then cuts the walls'};
      }

      var es = {angle: I.angle, tipDia: I.tipDia || 0, maxDepth: vDepth, passDepth: plug ? 0 : I.passDepth,
                feed: I.feed, plunge: I.plunge, rpm: 0, safeZ: I.safeZ, res: I.res, flatClear: !!I.vClear,
                clearStepover: I.clearStepover / 100, simplifyTol: 0.004, units: 'mm', origin: 'bottom-left',
                matW: 0, matH: 0, spinup: 0};
      var res = E.compute({region: area, grooves: []}, es), ops = res.ops;
      if (!ops.length) throw new Error('nothing to carve: the shapes may be too small for this resolution');
      if (plug){   // push the whole carve down by the start depth, then split it into passes
        ops = passes(ops.map(function(o){
          return {kind: o.kind, closed: o.closed, pts: o.pts.map(function(p){ return [p[0], p[1], p[2] - S]; })};
        }), I.passDepth);
      }

      // ridges a pointed bit leaves between clearing laps must stay out of the gap they face
      if (I.vClear){
        var stepR = Math.max(0.05, es.clearStepover * 2 * rmax), ridge = Math.max(0, stepR / 2 - tipR) / t;
        var room = plug ? saw : gap;
        if (ridge >= room) warnings.push('the clearing stepover leaves ridges ' + f2(ridge) + ' mm high on the ' +
                                         (plug ? 'plug background, as much as the ' + saw + ' mm saw-off gap' :
                                                 'pocket floor, as much as the ' + gap + ' mm glue gap') +
                                         ' (they would hold the plug off); use a smaller clearing stepover');
      }
      if (tipR > 0) warnings.push('the ' + I.tipDia + ' mm tip flat leaves the pocket ' + f2(tipR / t) + ' mm shallower than the plug ' +
                                  'in narrow parts, which can hold the plug off its walls there; a pointed V-bit fits exactly');
      var wide = 2 * (tipR + full * t);
      if (I.toolDia > 0 && I.toolDia + 1e-6 < wide)
        warnings.push('at ' + f2(full) + ' mm deep the V-bit cuts ' + f2(wide) + ' mm wide, more than the ' + I.toolDia + ' mm tool in the step');

      var gs = Object.assign({}, es, {maxDepth: full, passDepth: I.passDepth || 0});
      var notes = plug
        ? 'inlay plug from ' + pl.name + ', mirrored, ' + size + ': start depth ' + f2(S) + ' mm, background cleared to ' + f2(H) +
          ' mm for ' + f2(border) + ' mm round the shapes. Trim the plug blank inside that border, glue it in face down, ' +
          'then saw through the ' + saw + ' mm gap above the surface and plane flush'
        : 'inlay pocket from ' + pl.name + ', ' + size + ': ' + f2(D) + ' mm deep; the plug seats ' + f2(S) + ' mm in, leaving a ' +
          gap + ' mm glue gap under it';
      return {files: [{name: 'inlay.nc', text: E.gcode(ops, gs)}], warnings: warnings, notes: notes};
    });
  })();
