  // params: source = a pattern id or 'file' (file = {name, text}: SVG or DXF), the pattern's
  // own sizes, placement (centre, fit width, rotation, mirror), what to do with the shapes
  // (auto / vcarve / engrave on the line), and the V-bit settings. Uses V-Carve Studio's
  // engine unchanged: closed shapes carve along the medial axis, open lines are engraved.
  var G = VC.geom, P = VC.patterns, E = VC.engine, IM = VC.importers;
  var COUNT = {acanthus: 'lobes', rosette: 'petals'};
  CSEngine.add('vcarve', function(I){
    var paths, groove = false, name;
    var pat = P.byId(I.source);
    if (pat){
      var prm = P.defaults(pat.id);
      ['size', 'weight', 'curl'].forEach(function(k){ if (prm[k] !== undefined && I[k] > 0) prm[k] = I[k]; });
      if (COUNT[pat.id] && I.count > 0) prm[COUNT[pat.id]] = Math.round(I.count);
      paths = pat.build(prm).map(function(r){ return {pts: r, closed: true}; });
      name = pat.name;
    } else {
      if (!I.file || !I.file.text) throw new Error('load an SVG or DXF file, or pick a pattern');
      // an SVG is read into shapes on the page when it's loaded (a worker has no DOMParser)
      var r = I.file.shapes || IM.load(I.file.name || 'shape.svg', I.file.text);
      if (!r.paths.length) throw new Error('no usable shapes in ' + (I.file.name || 'the file'));
      paths = r.paths; groove = r.groove; name = I.file.name;
    }
    // centre on the bounding box, scale to the fit width, mirror, rotate, move to (cx, cy)
    var b = G.bbox(paths), w = b.x1 - b.x0, h = b.y1 - b.y0;
    var k = I.fitWidth > 0 && w > 0 ? I.fitWidth/w : 1;
    var T = G.mat(-(b.x0 + b.x1)/2, -(b.y0 + b.y1)/2, 1, 1, 0);
    T = G.matMul(G.mat(0, 0, I.mirror ? -k : k, k, 0), T);
    T = G.matMul(G.mat(I.cx, I.cy, 1, 1, I.rotate || 0), T);
    var world = G.applyPaths(T, paths);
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
    var warnings = [];
    if (I.toolDia > 0 && I.toolDia + 1e-6 < 2*tg.rmax)
      warnings.push('at full depth the V-bit cuts ' + (2*tg.rmax).toFixed(2) + ' mm wide, more than the ' + I.toolDia + ' mm tool in the step');
    return {files: [{name: 'vcarve.nc', text: E.gcode(res.ops, es)}], warnings: warnings,
            notes: name + ': ' + (wb.x1 - wb.x0).toFixed(1) + ' x ' + (wb.y1 - wb.y0).toFixed(1) + ' mm, ' + mode +
                   ', deepest ' + st.deepest.toFixed(2) + ' mm, ' + st.ops + ' paths'};
  });
  // frames and borders have their own op (scroll frame), sized to the carving
  CSEngine.meta.vcarve = {patterns: P.list.map(function(p){ return p.id; }).filter(function(id){ return id !== 'frame' && id !== 'border'; })};
  CSEngine.importShapes = function (name, text) { return IM.load(name, text); };
