  // params: Stand's own inputs, plus phone (preset name, or 'Custom size') and cable plug
  // sizes 0 = the cable type's typical size. Board check off: Cheese Shop checks travel.
  CSEngine.add('phonestand', function(I){
    var p = Object.assign({slotCentred: true, slotX: 0, boardW: 0, boardD: 0, showPaths: false}, I);
    var ph = Presets.phone(I.phone);
    if (ph){
      p.phoneH = ph.phoneH; p.phoneW = ph.phoneW; p.phoneT = ph.phoneT;
      if (I.speakerSide === 'auto') p.speakerSide = ph.speakerSide;
    } else if (I.speakerSide === 'auto') p.speakerSide = 'right';
    var c = Presets.CABLES[I.cable];
    if (c) ['plugW', 'plugT', 'plugLen', 'cableDia'].forEach(function(k){ if (!(p[k] > 0)) p[k] = c[k]; });
    // 0 = fit: base width to the slot plus 10 mm each side (as the phone stand page does), then
    // the horn mouth as wide as fits beside the plug well and inside the base
    if (!(p.baseW > 0)){   // fit: the slot (and a landscape horn's chamber) + 10 mm each side
      p.baseW = 400;
      var L0 = Stand.layout(p);
      p.baseW = Math.ceil(L0.slot.len + (L0.chamber ? L0.chamber.len : 0) + 20);
    }
    if (p.mode === 'horn' && !(p.hornMouth > 0)){
      p.hornMouth = 1;
      var H = Stand.layout(p).horn;
      p.hornMouth = H ? Math.max(Math.ceil(H.throat), Math.min(60, Math.floor(H.hi - H.lo))) : 50;
    }
    var r = Stand.build(p);
    if (r.errors.length) return {errors: r.errors};
    var L = r.layout, deg = L.lean*180/Math.PI;
    var notes = [r.files[0].title + ', phone leans ' + deg.toFixed(1) + '°, slot ' + (+L.depth.toFixed(2)) + ' mm deep x ' +
      (+L.slot.w.toFixed(2)) + ' wide, front lip hides ' + (+L.covers.toFixed(1)) + ' mm of the phone' +
      (L.drop > 0 ? ' (front of the base stepped down ' + (+L.drop.toFixed(2)) + ' mm)' : '')];
    if (L.two) notes.push('top piece at X0, bottom piece at X' + (+L.bottomX.toFixed(2)) + ' (faced ' + (+L.face.toFixed(2)) + ' mm); glue top onto bottom');
    if (L.chamber) notes.push('speaker chamber ' + (+L.chamber.len.toFixed(1)) + ' x ' + (+L.chamber.w.toFixed(1)) + ' mm at the ' +
      (L.chamber.atLeft ? 'left' : 'right') + ' end of the slot: set the phone in speaker end first, speaker side down');
    return {files: [{name: 'phone-stand.nc', text: r.files[0].text}], warnings: r.warnings, notes: notes.join('; ')};
  });
  CSEngine.meta.phonestand = {phones: ['Custom size'].concat([].concat.apply([], Presets.PHONES.map(function(g){ return g[1].map(function(q){ return q[0]; }); })))};
  // phone sizes for ops that do their own geometry (landscape stand): name -> [h, w, t, speaker side]
  CSEngine.meta.phonestand.dims = {};
  Presets.PHONES.forEach(function(g){ g[1].forEach(function(q){
    var ph = Presets.phone(q[0]);
    CSEngine.meta.phonestand.dims[q[0]] = [ph.phoneH, ph.phoneW, ph.phoneT, ph.speakerSide];
  }); });
