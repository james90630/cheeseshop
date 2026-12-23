  // params: source = a pattern id or 'file' (file = {name, text}: SVG or DXF), the pattern's
  // own sizes, placement (centre, fit width, rotation, mirror), what to do with the shapes
  // (auto / vcarve / engrave on the line), and the V-bit settings. Uses V-Carve Studio's
  // engine unchanged: closed shapes carve along the medial axis, open lines are engraved.
  var G = VC.geom, P = VC.patterns, E = VC.engine, IM = VC.importers;
  var COUNT = {acanthus: 'lobes', rosette: 'petals'};
  var IDENT = [1, 0, 0, 1, 0, 0];
  // the shapes to cut: the step's lettering (made in place: no fitting or moving after) or its
  // SVG / DXF file. Shared by the V-carve, Shape cutout and V-carve inlay engines.
  function sourceShapes(I, missing){
    if (I.source === 'lettering'){
      var L = CSEngine.lettering(I);
      return {paths: L.shapes.paths, groove: L.shapes.groove, name: 'lettering in ' + L.shapes.font, placed: true, single: L.shapes.single,
              warnings: L.warnings, notes: L.notes};
    }
    if (!I.file || !I.file.text) throw new Error(missing);
    // an SVG is read into shapes on the page when it's loaded (a worker has no DOMParser)
    var r = I.file.shapes || IM.load(I.file.name || 'shape.svg', I.file.text);
    // metres of drawing (mm read as inches, say) would keep the page busy for minutes
    if (r.paths.length){
      var b = G.bbox(r.paths), w = b.x1 - b.x0, h = b.y1 - b.y0, k = I.fitWidth > 0 && w > 0 ? I.fitWidth/w : I.fitHeight > 0 && h > 0 ? I.fitHeight/h : 1;
      if (Math.max(w, h)*k > 5000) throw new Error('the drawing is ' + (w*k).toFixed(0) + ' x ' + (h*k).toFixed(0) + ' mm, too big to cut: set Fit width to the size you want');
    }
    return {paths: r.paths, groove: r.groove, name: I.file.name || 'the file', placed: false, warnings: []};
  }
  CSEngine.add('vcarve', function(I){
    var paths, groove = false, name, placed = false, extra = [], lnote = '';
    var pat = I.source === 'lettering' ? null : P.byId(I.source);
    if (pat){
      var prm = P.defaults(pat.id);
      ['size', 'weight', 'curl'].forEach(function(k){ if (prm[k] !== undefined && I[k] > 0) prm[k] = I[k]; });
      if (COUNT[pat.id] && I.count > 0) prm[COUNT[pat.id]] = Math.round(I.count);
      paths = pat.build(prm).map(function(r){ return {pts: r, closed: true}; });
      name = pat.name;
    } else {
      var r = sourceShapes(I, 'load an SVG or DXF file, or pick a pattern');
      if (!r.paths.length) throw new Error('no usable shapes in ' + r.name);
      paths = r.paths; groove = r.groove; name = r.name; placed = r.placed; extra = r.warnings; lnote = r.notes || '';
    }
    // centre on the bounding box, scale to the fit width, mirror, rotate, move to (cx, cy)
    var b = G.bbox(paths), w = b.x1 - b.x0, h = b.y1 - b.y0;
    var k = I.fitWidth > 0 && w > 0 ? I.fitWidth/w : 1;
    var T = G.mat(-(b.x0 + b.x1)/2, -(b.y0 + b.y1)/2, 1, 1, 0);
    T = G.matMul(G.mat(0, 0, I.mirror ? -k : k, k, 0), T);
    T = G.matMul(G.mat(I.cx, I.cy, 1, 1, I.rotate || 0), T);
    var world = G.applyPaths(placed ? IDENT : T, paths);
    var mode = I.mode === 'auto' ? (groove ? 'engrave' : 'vcarve') : I.mode;
    var sets = [], grooves = [];
    if (mode === 'engrave') world.forEach(function(p){ grooves.push({pts: p.pts, closed: p.closed, depth: I.grooveDepth}); });
    else {
      var cl = world.filter(function(p){ return p.closed; }).map(function(p){ return p.pts; });
      if (cl.length) sets.push(cl);
      world.filter(function(p){ return !p.closed; }).forEach(function(p){ grooves.push({pts: p.pts, closed: false, depth: I.grooveDepth}); });
    }
    var es = {angle: I.angle, tipDia: I.tipDia, maxDepth: I.maxDepth, passDepth: I.passDepth, feed: I.feed, plunge: I.plunge,
              rpm: 0, safeZ: I.safeZ, res: I.res, flatClear: !!I.flatClear, clearStepover: I.clearStepover/100,
              simplifyTol: 0.004, units: 'mm', origin: 'bottom-left', matW: 0, matH: 0, spinup: 0};
    var res = E.compute({region: E.prepareRegion(sets), grooves: grooves}, es);
    if (!res.ops.length) throw new Error('nothing to carve - the shapes may be too small for this resolution');
    var wb = G.bbox(world), st = res.stats, tg = E.toolGeom(es);
    var warnings = extra.slice();
    if (I.toolDia > 0 && I.toolDia + 1e-6 < 2*tg.rmax)
      warnings.push('at full depth the V-bit cuts ' + (2*tg.rmax).toFixed(2) + ' mm wide, more than the ' + I.toolDia + ' mm tool in the step');
    return {files: [{name: 'vcarve.nc', text: E.gcode(res.ops, es)}], warnings: warnings,
            notes: (lnote ? lnote + ', ' : name + ': ' + (wb.x1 - wb.x0).toFixed(1) + ' x ' + (wb.y1 - wb.y0).toFixed(1) + ' mm, ') + mode +
                   ', deepest ' + st.deepest.toFixed(2) + ' mm, ' + st.ops + ' paths'};
  });
  // frames and borders have their own op (scroll frame), sized to the carving
  CSEngine.meta.vcarve = {patterns: P.list.map(function(p){ return p.id; }).filter(function(id){ return id !== 'frame' && id !== 'border'; })};
  CSEngine.importShapes = function (name, text) { return IM.load(name, text); };
