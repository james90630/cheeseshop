  // params: image {w, h, data: base64 8-bit grey, row 0 at the top}, the enhancement
  // pipeline (stage strengths 0..100, 0 = off), size, and the file wanted: 'rough' (flat end
  // mill) or 'finish' (ball / flat / V-bit). Both files come from the same heightmap.
  var srcCache = {key: null, im: null}, pipeCache = {};
  function picture(img){
    if (!img || !img.data || !(img.w > 0 && img.h > 0)) throw new Error('load a picture first');
    var key = img.w + 'x' + img.h + ':' + img.data.length + ':' + img.data.slice(0, 64) + img.data.slice(-64);
    if (srcCache.key !== key){
      var bin = atob(img.data), im = Img.make(img.w, img.h);
      if (bin.length !== img.w*img.h) throw new Error('picture data is damaged - load it again');
      for (var i = 0; i < bin.length; i++) im.d[i] = bin.charCodeAt(i)/255;
      srcCache = {key: key, im: im};
      pipeCache = {};
    }
    return srcCache.im;
  }
  CSEngine.add('imagecarve', function(I){
    var src = picture(I.image);
    var fin = {type: I.finType, dia: I.finDia, angle: I.finAngle};
    var hm = Img.pipeline(src, {
      invert: !!I.invert,
      stages: [I.denoise, I.tone, I.detail, I.relief, I.toolSmooth].map(function(v){ return {on: v > 0, s: v/100}; }),
      gamma: I.gamma || 1, terraces: Math.round(I.terraces || 0),
      toolRpx: (fin.dia/2)/(I.width/src.w), cache: pipeCache,
    }).height;
    var m = Carve.model(hm, {width: I.width, depth: I.depth, res: I.res});
    var warnings = [];
    if (m.capped) warnings.push('resolution raised to ' + m.res.toFixed(3) + ' mm to stay under 2 million points');
    var centre = I.origin === 'centre', ox = centre ? m.W/2 : 0, oy = centre ? m.H/2 : 0;
    var common = {safeZ: I.safeZ, ox: ox, oy: oy, notes: []};
    var notes = 'carving ' + m.W.toFixed(1) + ' x ' + m.H.toFixed(1) + ' mm, ' + I.depth + ' mm deep, X0 Y0 = ' +
      (centre ? 'centre' : 'bottom-left corner') + ' of the picture';
    if (I.file === 'rough'){
      var r = Carve.roughing(m, {type: 'flat', dia: I.roughDia}, {stepover: I.roughDia*I.rStep/100, stepdown: I.rDown, allowance: I.rAllow, tol: 0.01});
      if (I.rStep > 60) warnings.push('roughing stepover over 60% leaves ridges between passes');
      return {files: [{name: 'rough.nc', text: Carve.gcode(r.polys, Object.assign({}, common, {title: 'ROUGHING', op: 'Roughing', spindle: 0, feed: I.rFeed, plunge: I.rPlunge}))}],
              warnings: warnings, notes: notes + '; ' + r.layers + ' roughing layers, leaves ' + I.rAllow + ' mm'};
    }
    if (fin.type === 'vbit' && fin.dia/2/Math.tan(fin.angle*Math.PI/360) < I.depth)
      warnings.push("the V-bit's cone is shallower than the carve depth - deep walls will be rubbed by the shank");
    var fz = Carve.finishing(m, fin, {stepover: fin.dia*I.fStep/100, dir: I.fDir, tol: 0.01});
    return {files: [{name: 'finish.nc', text: Carve.gcode(fz.polys, Object.assign({}, common, {title: 'FINISHING', op: 'Finishing', spindle: 0, feed: I.fFeed, plunge: I.fPlunge}))}],
            warnings: warnings, notes: notes + '; raster ' + I.fDir.toUpperCase() + ', ' + fz.stepover.toFixed(3) + ' mm stepover'};
  });
