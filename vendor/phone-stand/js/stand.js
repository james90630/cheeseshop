// Phone stand job builder: params in, validated geometry + one G-code file out.
// Part coordinates: X0 Y0 = front-left corner of the base, +Y away from you (towards the
// back), Z0 = top of the stock. Paths are shifted by offX/offY onto the board.
// Portrait holds the phone's business end - the bottom edge with the USB-C port and the
// speaker - in the slot, so the horn and the cable both work from right under it. In landscape
// that end is at one end of the slot: the slot runs on into a short speaker chamber, narrower
// than the phone (so the phone stops at it), with the horn's port in its floor; the phone goes
// in speaker end first, speaker side down, and the grille's lower part faces the chamber.
// Two-piece stands (speaker horn, or a charging cable in portrait) cut both pieces from one
// board in one setup: the top piece (full stock thickness) at offX, the bottom piece bottomX
// to its right, its area faced down to tBot first. The horn and the cable channel are both
// cut into the bottom piece's top face and hidden once the top piece is glued on.
var Stand = (function(){
  const MIN_WALL = 3;       // solid wood left between any cut and a part edge
  const INNER_WALL = 1.5;   // between two cuts inside the glued stand
  const TAB_SPACING = 100;
  const RAPID = 3000;       // mm/min, for the time estimate only
  const PLUG_CLR = 0.5;     // round the plug body in its pocket
  const GRILLE_IN = 7;      // speaker port starts this far from the phone's middle (USB-C opening)
  const GRILLE_OUT = 6;     // ... and stops this far short of the phone's side (rounded corner)
  const CHAMBER = 12;       // landscape horn: speaker chamber length past the phone's end

  // Lean of a phone (thickness t) standing in a vertical-walled slot w wide, s deep: its
  // bottom-back corner sits on the floor, its bottom-front corner against the front wall and
  // its back face on the slot's top-back edge. Solves w·cosθ − s·sinθ + t·sin²θ = t.
  // Returns radians, or null if the phone doesn't fit.
  function lean(t, w, s){
    if (!(w > t) || !(s > 0)) return null;
    const f = th => w*Math.cos(th) - s*Math.sin(th) + t*Math.sin(th)**2 - t;
    let lo = 0, hi = Math.PI/2 - 1e-6;
    if (f(hi) > 0) return hi;
    for (let i=0; i<60; i++){ const m = (lo+hi)/2; if (f(m) > 0) lo = m; else hi = m; }
    return lo;
  }

  // Phone size with its case on.
  function phone(p){
    const c = p.caseAdd || 0;
    return {t:p.phoneT + c, w:p.phoneW + c, h:p.phoneH + c};
  }

  // Slot sized from what matters: the phone's lean (viewing angle) and how much of its front
  // the lip may hide. The fit clearance is a preference and gives way; slot depth, width and
  // a lowered front step follow. With p.slotAuto false, clearance / slotDepth / frontDrop are
  // used as typed. Returns a copy of p with clearance, slotDepth, frontDrop filled in plus
  // p.sized = {wantLean, fitUsed, why} for the hints. Idempotent.
  //   Phone (thickness t, lean θ) resting with its bottom-back corner on the floor, its
  //   bottom-front corner against the front wall and its back on the back wall's top edge:
  //   front corner sits t·sinθ up the wall; lip height hf = t·sinθ + hide·cosθ;
  //   back wall s and width w satisfy  w·cosθ = t·cos²θ + s·sinθ.
  const MIN_FIT = 0.6;       // tightest slot it will fudge down to (gap round the cased phone)
  const GRILLE_DEPTH = 12;   // landscape horn: slot deep enough for the grille to face the chamber
  function resolve(p){
    if (p.slotAuto === false) return Object.assign({}, p, {frontDrop:p.frontDrop || 0, sized:null});
    const t = phone(p).t;
    const deg = Math.min(Math.max(p.leanDeg, 3), 45);
    const th = deg*Math.PI/180, s = Math.sin(th), c = Math.cos(th);
    const hide = Math.max(0, p.hide || 0), fit = Math.max(MIN_FIT, p.fit || 0);
    const hf = t*s + hide*c;                                   // lip height above the floor
    const widthFor = depth => (t*c*c + depth*s)/c;             // slot width for a back wall
    const depthFor = w => (w*c - t*c*c)/s;                     // back wall for a slot width
    let w = t + fit, depth = depthFor(w), why = '';
    if (depth < hf){ depth = hf; w = widthFor(depth); why = 'wider than the fit - the lip sets the depth'; }
    const land = p.orient === 'landscape', horn = p.mode === 'horn';
    if (land && horn && depth < GRILLE_DEPTH){ depth = GRILLE_DEPTH; w = widthFor(depth); why = 'deep for the speaker grille, widened to keep the lean'; }
    const maxDepth = (p.tTop || 0) - 2;
    if (depth > maxDepth && maxDepth > hf){
      depth = maxDepth; w = Math.max(t + MIN_FIT, widthFor(depth)); why = 'snug - kept within the stock';
    }
    const r2 = v => Math.round(v*100)/100;
    depth = r2(depth);
    return Object.assign({}, p, {clearance:r2(w - t), slotDepth:depth, frontDrop:Math.max(0, r2(depth - hf)),
      sized:{wantLean:deg, fitUsed:r2(w - t), why}});
  }

  // USB-C plug in a portrait phone, in the slot's side section: y as usual, h = height above
  // the slot floor. The plug hangs from the middle of the phone's bottom face along its axis;
  // d runs down the plug, b across it towards the phone's back.
  function plugSection(P, slot, th, len, T){
    const s = Math.sin(th), c = Math.cos(th);
    const yc = slot.y0 + (P.t/2)*c, hc = (P.t/2)*s;
    const at = (d, b)=>({y:yc - d*s + b*c, h:hc - d*c - b*s});
    // y range of the plug body between heights lo..hi (sampled, finer than PLUG_CLR)
    const span = (lo, hi)=>{
      let y0 = Infinity, y1 = -Infinity;
      for (let i=0; i<=200; i++) for (let j=0; j<=20; j++){
        const q = at(len*i/200, T*(j/20 - 0.5));
        if (q.h >= lo - 1e-9 && q.h <= hi + 1e-9){ y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
      }
      return y0 <= y1 ? [y0, y1] : null;
    };
    return {at, span, low:at(len, T/2).h, corners:[at(0,-T/2), at(len,-T/2), at(len,T/2), at(0,T/2)]};
  }

  // Derived layout in part coordinates (no validation).
  function layout(p){
    p = resolve(p);
    const R = p.toolDia/2, D = p.toolDia, P = phone(p);
    const land = p.orient === 'landscape', horn = p.mode === 'horn';
    const cable = p.cable && p.cable !== 'none' ? p.cable : null;
    const under = !!cable && !land;          // portrait: plug points down into the base
    const two = horn || under;
    const slotW = P.t + p.clearance;
    const len = (land ? P.h : P.w) + p.endClear;
    // landscape horn: the speaker chamber continues the slot at the phone's speaker end
    const chamber = land && horn ? (p.chamber > 0 ? p.chamber : CHAMBER) : 0, atLeft = p.landEnd === 'left';
    const sx0 = (p.slotCentred ? (p.baseW - len - chamber)/2 : p.slotX) + (chamber && atLeft ? chamber : 0);
    const slot = {x0:sx0, x1:sx0 + len, y0:p.slotFront, y1:p.slotFront + slotW, w:slotW, len};
    const scx = (slot.x0 + slot.x1)/2, scy = (slot.y0 + slot.y1)/2;
    const pcx = scx;                         // phone middle along the slot
    const th = lean(P.t, slotW, p.slotDepth);
    const standH = land ? P.w : P.h;
    // phone centre of mass, measured back from the slot's front wall
    const com = th == null ? null : (standH/2)*Math.sin(th) + (P.t/2)*Math.cos(th);
    const behind = p.baseD - slot.y0;
    // Front lip: the wood in front of the slot, lowered by frontDrop (a step across the whole
    // front of the base) so it hides less of the phone. covers = how much of the phone's front
    // face it hides (the bottom-front corner sits t·sinθ up the wall); <= 0: not held at all.
    const drop = p.frontDrop || 0, lipH = p.slotDepth - drop;
    const covers = th == null ? null : (lipH - P.t*Math.sin(th))/Math.cos(th);
    const L = {R, P, land, horn, cable, under, two, slot, scx, scy, pcx, standH, lean:th, com, behind, covers,
      drop, lipH, sized:p.sized, depth:p.slotDepth, clearance:p.clearance};
    if (chamber){
      // narrower than the phone (it butts against the step), centred on the grille: the middle
      // of the leaning phone's thickness
      const cw = Math.min(slotW, Math.max(P.t - 2, p.toolDia + 0.2));
      const yc = th == null ? scy : slot.y0 + (P.t/2)*Math.cos(th);
      const cy = Math.min(Math.max(yc, slot.y0 + cw/2), slot.y1 - cw/2);
      const x0 = atLeft ? slot.x0 - chamber : slot.x1;
      L.chamber = {x0, x1:x0 + chamber, y0:cy - cw/2, y1:cy + cw/2, w:cw, len:chamber, cy, atLeft};
    }
    // Board area the cuts reach, in part coordinates of the top piece. The facing clears
    // `faceMargin` past the bottom piece so its outline kerf starts on the faced floor.
    L.extent = {x0:-D, y0:-D, x1:p.baseW + D, y1:p.baseD + D};
    if (!two) return L;

    L.face = p.tTop - p.tBot;
    L.faceMargin = D + 1;
    L.bottomX = p.baseW + p.partGap;
    const m = L.face > 0 ? L.faceMargin : D;
    L.extent = {x0:-D, y0:-m, x1:L.bottomX + p.baseW + m, y1:p.baseD + m};
    L.dowels = p.dowelsOn ? [{x:p.dowelInset, y:p.baseD - p.dowelInset}, {x:p.baseW - p.dowelInset, y:p.baseD - p.dowelInset}] : [];

    if (under && th != null){
      // Pocket for the plug through the top piece: a vertical prism holding the plug body
      // between the slot floor and the glue line, open to the slot's back wall so the cable
      // can turn. If the leaning plug runs forward of the slot, the pocket is cut from the top
      // face there (a small relief in the front wall). Under it, in the bottom piece, a well
      // for the rest of the plug and a channel from it out the back edge, both cableDepth deep.
      const below = p.tTop - p.slotDepth;             // floor -> glue line
      const S = plugSection(P, slot, th, p.plugLen, p.plugT);
      const bend = cable === 'std' ? p.cableDia : 1;  // straight plug: cable turns under its end
      const floorH = S.low - bend;                    // channel floor, height above slot floor
      const depth = Math.max(-below - floorH, p.cableDia + 0.5);
      // clearance also keeps a square plug corner out of the cutter's corner fillet
      const clr = Math.max(PLUG_CLR, R*(1 - Math.SQRT1_2) + 0.1);
      const hw = p.plugW/2 + clr;
      const top = S.span(-below, 0) || [slot.y0, slot.y1];
      const bot = S.span(-below - depth, -below) || top;
      const pocket = {x0:pcx - hw, x1:pcx + hw, y0:Math.min(top[0] - clr, slot.y1 - D), y1:Math.max(top[1] + clr, slot.y1)};
      pocket.notch = pocket.y0 < slot.y0 - 1e-6;
      const well = {x0:pocket.x0, x1:pocket.x1, y0:bot[0] - clr, y1:Math.max(bot[1] + clr, pocket.y1)};
      const cw = p.cableDia + 1;
      const chan = {x0:pcx - cw/2, x1:pcx + cw/2, y0:(well.y0 + well.y1)/2, y1:p.baseD + R + 1, w:cw};
      L.plug = {S, below, depth, need:-floorH, pocket, well, chan};
    }

    if (horn && L.chamber){
      // landscape: the port is the chamber's floor, as long as the chamber
      const C = L.chamber, w = Math.min(p.portW, C.w);
      L.portIn = {cx:(C.x0 + C.x1)/2, cy:C.cy, len:C.len, w};
    }
    if (horn){
      // Speaker port: under the whole speaker side of the phone's bottom edge, from beside the
      // USB-C opening (or the plug pocket) to short of the corner, so it covers the grille on
      // any phone. Centred front to back on the middle of the leaning phone's bottom face.
      const side = p.speakerSide === 'left' ? -1 : 1;
      const inner = L.plug ? L.plug.pocket.x1 - pcx + INNER_WALL + 1 : GRILLE_IN;
      const outer = p.phoneW/2 - GRILLE_OUT;
      const yc = th == null ? scy : slot.y0 + (P.t/2)*Math.cos(th);
      const cy = Math.min(Math.max(yc, slot.y0 + p.portW/2), slot.y1 - p.portW/2);
      const port = L.portIn ? Object.assign({}, L.portIn)
        : {cx:pcx + side*(inner + outer)/2, cy, len:outer - inner, w:p.portW, inner, outer, side};
      port.x0 = port.cx - port.len/2; port.x1 = port.cx + port.len/2;
      port.y0 = port.cy - port.w/2;   port.y1 = port.cy + port.w/2;
      // Horn: straight flare from a throat just covering the port to the mouth at the front
      // edge, carried on past the edge by R + 1 so the cutter runs clean out of the wood. The
      // mouth slides sideways if it would run off the base or into the plug well.
      const yb = port.y1 + 1, throat = port.len + 2, mouth = p.hornMouth;
      let lo = MIN_WALL, hi = p.baseW - MIN_WALL;
      const w = L.plug && L.plug.well;
      if (w && w.y0 < yb){
        if (w.x1 <= port.cx) lo = Math.max(lo, w.x1 + INNER_WALL);
        else hi = Math.min(hi, w.x0 - INNER_WALL);
      }
      const mcx = Math.min(Math.max(port.cx, lo + mouth/2), hi - mouth/2);
      const yf = -(R + 1);
      const edge = (tx, mx)=> tx + (mx - tx)*(yb - yf)/yb;   // a side's x at yf
      L.port = port;
      L.horn = {yb, yf, throat, mouth, cx:port.cx, mcx, lo, hi,
        poly:[{x:edge(port.cx - throat/2, mcx - mouth/2), y:yf}, {x:edge(port.cx + throat/2, mcx + mouth/2), y:yf},
              {x:port.cx + throat/2, y:yb}, {x:port.cx - throat/2, y:yb}]};
    }
    return L;
  }

  function build(p){
    p = resolve(p);
    const errors = [], warnings = [];
    const need = (ok, msg)=>{ if (!ok) errors.push(msg); };
    const warn = (ok, msg)=>{ if (!ok) warnings.push(msg); };
    const land = p.orient === 'landscape', horn = p.mode === 'horn';
    const cable = p.cable && p.cable !== 'none';
    const two = horn || (cable && !land);
    const pos = ['baseW','baseD','tTop','phoneT','phoneW','phoneH','slotDepth','toolDia','spindle','feed','plunge','passDepth','stepover','safeZ']
      .concat(two ? ['tBot','partGap'] : [])
      .concat(horn ? ['portW','hornMouth','hornDepth'] : [])
      .concat(two && p.dowelsOn ? ['dowelDia','dowelInset','dowelDepth'] : [])
      .concat(cable ? ['plugW','plugT','plugLen','cableDia'] : [])
      .concat(p.tabsOn ? ['tabW','tabH'] : []);
    pos.forEach(k=> need(isFinite(p[k]) && p[k] > 0, `${k} must be a number above 0`));
    if (p.slotAuto !== false) ['leanDeg','fit'].forEach(k=> need(isFinite(p[k]) && p[k] > 0, `${k} must be a number above 0`));
    ['clearance','caseAdd','endClear','cornerR','slotFront','cutThrough','offX','offY','frontDrop']
      .concat(p.slotCentred ? [] : ['slotX']).concat(p.slotAuto !== false ? ['hide'] : [])
      .forEach(k=> need(isFinite(p[k]) && p[k] >= 0, `${k} must be 0 or more`));
    if (errors.length) return {errors, warnings, files:[]};

    const L = layout(p), R = L.R, {slot} = L, f = Paths.f3;
    const T1 = p.tTop, ct = p.cutThrough;
    need(p.passDepth >= 0.05, 'Depth per pass below 0.05 mm');
    need(p.clearance > 0, 'Clearance must be above 0 or the phone won\'t go in');
    need(slot.w >= p.toolDia - 1e-9, `Slot ${f(slot.w)} mm is narrower than the ${f(p.toolDia)} mm bit`);
    need(slot.x0 >= MIN_WALL && slot.x1 <= p.baseW - MIN_WALL,
      `Slot (${f(slot.len)} mm long) runs within ${MIN_WALL} mm of the side edges - the base needs to be at least ${f(Math.ceil(slot.len + 2*MIN_WALL))} mm wide`);
    need(slot.y0 >= MIN_WALL && slot.y1 <= p.baseD - MIN_WALL, `Slot is within ${MIN_WALL} mm of the front/back edge`);
    need(p.slotDepth <= T1 - 2, `Slot depth must leave at least 2 mm under it (top piece ${f(T1)} mm)`);
    need(p.frontDrop < p.slotDepth, 'The front step must be shallower than the slot or there is no lip to hold the phone');
    if (p.sized){
      const got = L.lean*180/Math.PI;
      warn(L.lean == null || Math.abs(got - p.sized.wantLean) < 1.5,
        `Leans ${L.lean == null ? '?' : got.toFixed(1)}° instead of ${f(p.sized.wantLean)}° - the stock is too thin for that angle with this phone`);
    }
    need(p.cornerR <= Math.min(p.baseW, p.baseD)/2, 'Corner radius larger than half the base');
    need(ct <= 2, 'Cut-through above 2 mm');
    if (p.tabsOn) need(p.tabH < T1 && (!two || p.tabH < p.tBot), 'Tab height must be less than the piece thickness');

    if (L.lean != null){
      const deg = L.lean*180/Math.PI;
      warn(deg >= 6, `Phone leans only ${deg.toFixed(1)}° - add clearance or make the slot shallower`);
      warn(deg <= 30, `Phone leans ${deg.toFixed(1)}° - quite far back; less clearance or a deeper slot stands it up`);
      warn(L.covers >= 1, L.covers > 0
        ? `The front lip only grips the bottom ${f(L.covers.toFixed(1))} mm of the phone - ${p.sized ? 'raise "screen hidden"' : 'a smaller front step, less clearance or a deeper slot holds it better'}`
        : `The phone rides up over the front lip - it isn't held; ${p.sized ? 'raise "screen hidden"' : 'use a smaller front step, less clearance or a deeper slot'}`);
      warn(L.behind >= L.com + 15, `Stability: phone's centre of mass sits ${f(L.com.toFixed(1))} mm behind the slot but the base only reaches ${f(L.behind)} mm - make the base deeper (Y)`);
    }
    if (land && cable){
      // the plug sticks out of the phone's end at half its width: it must clear the base top
      const clear = (L.P.w/2 - p.plugW/2)*Math.cos(L.lean || 0) - p.slotDepth;
      need(clear > 1, `Landscape: the plug sits only ${f(clear.toFixed(1))} mm above the base top - make the slot shallower`);
    }
    const E = L.extent;
    if (p.boardW > 0) warn(p.offX + E.x0 >= 0 && p.offX + E.x1 <= p.boardW, `Cuts run off the board in X - they need X${f(p.offX + E.x0)} to X${f(p.offX + E.x1)}; check board width / X offset`);
    if (p.boardD > 0) warn(p.offY + E.y0 >= 0 && p.offY + E.y1 <= p.boardD, `Cuts run off the board in Y - they need Y${f(p.offY + E.y0)} to Y${f(p.offY + E.y1)}; check board depth / Y offset`);

    if (two){
      need(p.tBot <= T1, `Bottom piece (${f(p.tBot)} mm) can't be thicker than the stock (${f(T1)} mm)`);
      need(p.partGap >= 2*p.toolDia + 2, `Gap between the pieces must be at least ${f(2*p.toolDia + 2)} mm (outline kerf + facing margin)`);
      if (p.dowelsOn){
        const d = p.dowelDia;
        need(d >= p.toolDia - 1e-9, `Dowel hole ${f(d)} mm is smaller than the bit`);
        need(p.dowelInset >= d/2 + MIN_WALL, 'Dowel holes too close to the edge');
        need(p.baseD - p.dowelInset - d/2 >= slot.y1 + MIN_WALL, 'Dowel holes hit the slot - make the base deeper or reduce the dowel inset');
        need(p.baseW - 2*p.dowelInset >= d + MIN_WALL, 'Dowel holes overlap - base too narrow');
        need(p.dowelDepth <= p.tBot - 2, 'Dowel depth must leave at least 2 mm in the bottom piece');
      }
    }

    const G = L.plug;
    if (G){
      const {pocket:pk, well, chan} = G;
      const room = G.below + p.tBot - 2;
      need(G.depth <= p.tBot - 2,
        `${p.cable === 'std' ? 'Straight' : '90°'} plug needs ${f(G.need.toFixed(1))} mm below the slot floor, only ${f(room)} mm available - ` +
        `use a thicker bottom piece (${f(Math.ceil(G.depth + 2))} mm+), a shallower slot${p.cable === 'std' ? ' or a 90° cable' : ''}`);
      need(chan.w >= p.toolDia - 1e-9, `Cable channel ${f(chan.w)} mm is narrower than the bit`);
      need(pk.x1 - pk.x0 >= p.toolDia, 'Plug pocket narrower than the bit');
      need(pk.x0 >= slot.x0 && pk.x1 <= slot.x1, 'Plug pocket is longer than the slot');
      need(pk.y1 <= slot.y1 + 1e-6, 'Plug pocket breaks through the slot\'s back wall - the phone needs to stand more upright');
      L.dowels.forEach(d=> need(Math.abs(d.x - L.pcx) >= chan.w/2 + p.dowelDia/2 + INNER_WALL || d.y + p.dowelDia/2 < chan.y0,
        'Dowel holes hit the cable channel - change the dowel inset'));
    }

    let hornPath = null;
    if (horn){
      const {port, horn:H} = L, C = L.chamber || slot;
      need(port.w >= p.toolDia - 1e-9, `Speaker port ${f(port.w)} mm is narrower than the bit`);
      need(port.w <= C.w + 1e-9, `Speaker port (${f(port.w)} mm) must be no wider than the ${L.chamber ? 'speaker chamber' : 'slot'} (${f(C.w)} mm)`);
      need(port.len >= port.w, L.chamber ? `The speaker chamber (${f(port.len)} mm) must be at least as long as the port is wide (${f(port.w)} mm)`
        : `No room for the speaker port between ${G ? 'the plug pocket' : 'the USB-C port'} and the phone's side - narrower port or ${G ? 'no cable' : 'a wider phone'}`);
      need(port.x0 >= C.x0 - 1e-9 && port.x1 <= C.x1 + 1e-9, 'Speaker port sticks out past the slot ends');
      if (L.chamber){
        need(C.x0 >= MIN_WALL && C.x1 <= p.baseW - MIN_WALL,
          `The speaker chamber runs within ${MIN_WALL} mm of the side edge - the base needs to be at least ${f(Math.ceil(slot.len + C.len + 2*MIN_WALL))} mm wide`);
        need(C.w >= p.toolDia - 1e-9, `The speaker chamber (${f(C.w)} mm) is narrower than the bit`);
        // the grille starts ~GRILLE_OUT above the phone's lower long edge (speaker side down);
        // only the part below the base top faces the chamber
        warn(p.slotDepth - GRILLE_OUT >= 2, `Landscape horn: with a ${f(p.slotDepth)} mm slot hardly any of the speaker grille faces the chamber - make the slot 12 to 15 mm deep`);
      }
      warn(p.speakerSide !== 'front', `This phone's speakers fire from the front, not the bottom edge - the horn won't do much for it`);
      need(p.hornDepth <= p.tBot - 2, `Horn depth must leave at least 2 mm under it (bottom piece ${f(p.tBot)} mm)`);
      need(H.mouth >= H.throat, `Horn mouth must be at least the throat width (${f(H.throat)} mm)`);
      need(H.mcx - H.mouth/2 >= H.lo - 1e-6 && H.mcx + H.mouth/2 <= H.hi + 1e-6,
        `Horn mouth doesn't fit${G ? ' beside the plug well' : ''} - ${f(Math.max(0, Math.floor(H.hi - H.lo)))} mm wide at most here`);
      need(H.yb <= p.baseD - MIN_WALL, 'Horn reaches the back edge');
      if (p.tabsOn) warn(p.hornDepth <= p.tBot - p.tabH, 'Horn is deeper than the tab tops - a tab under the mouth will be thin');
      hornPath = Geom.convexClearPath(H.poly, R, p.stepover/100*p.toolDia);
      need(hornPath, 'Horn throat is narrower than the bit');
    }
    if (errors.length) return {errors, warnings, files:[], layout:L};

    // ---- toolpaths (part coordinates, shifted onto the board when emitted) ----
    // Everything inside the parts first, both outlines last so the board stays whole while
    // the pockets are cut. Tabs are left standing tabH above the stock bottom on both parts.
    const sh = (pts, dx = 0)=> pts.map(q=>({...q, x:q.x + p.offX + dx, y:q.y + p.offY}));
    const step = p.stepover/100*p.toolDia;
    const tabs = p.tabsOn ? {zone:p.tabW + p.toolDia, spacing:TAB_SPACING} : null;
    const job = new Paths.Job({safeZ:p.safeZ, feed:p.feed, plunge:p.plunge});
    const outline = (dx, floor)=>{
      const {verts, tabCount} = Geom.roundedRectLoop(-R, -R, p.baseW + R, p.baseD + R, p.cornerR + R, tabs);
      job.op('outline');
      job.profile(sh(verts, dx), Paths.passesFrom(floor, T1 + ct, p.passDepth), p.tabsOn ? T1 - p.tabH : null, floor);
      return tabCount;
    };
    const rect = (r, dx, from, to)=> job.millLayers(sh(Paths.centreOutRect(r.x0+R, r.x1-R, r.y0+R, r.y1-R, step), dx),
                                                    Paths.passesFrom(from, to, p.passDepth), from);
    const hole = (c, dx, from, to)=> job.millLayers(sh(Geom.stadiumPath(c.x, c.y, 0, p.dowelDia/2 - R, step), dx),
                                                    Paths.passesFrom(from, to, p.passDepth), from);
    const P = L.P;
    const notes = [
      `Origin X0 Y0 = front-left corner of board, Z0 = top of the stock`,
      `Stock ${f(T1)} mm, cut-through ${f(ct)} mm`,
      `Base ${f(p.baseW)} x ${f(p.baseD)} mm, corner R${f(p.cornerR)}, at X${f(p.offX)} Y${f(p.offY)}`,
      `Phone ${f(P.h)} x ${f(P.w)} x ${f(P.t)} mm with case, ${land ? 'landscape' : 'portrait'} - slot ${f(slot.w)} x ${f(slot.len)} x ${f(p.slotDepth)} deep, ${f(p.slotFront)} mm from front`,
      `Bit ${f(p.toolDia)} mm flat end mill - S${f(p.spindle)} - Feed ${f(p.feed)} - Plunge ${f(p.plunge)} - Step ${f(p.passDepth)} - Safe Z ${f(p.safeZ)}`,
    ];

    // Top piece (or the only piece): front step -> slot -> speaker port -> plug pocket -> dowels
    if (L.drop > 0){
      // lowered front: full width, out past the front and side edges (the outline trims it)
      job.op('step');
      job.millLayers(sh(Paths.centreOutRect(-R-1+R, p.baseW+R+1-R, -R-1+R, slot.y0-R, step)),
                     Paths.buildPasses(L.drop, p.passDepth), 0);
      notes.push(`Front step ${f(L.drop)} mm down from the front edge to the slot - lip ${f(L.lipH)} mm above the slot floor`);
    }
    job.op('slot');
    job.millLayers(sh(Paths.centreOutRect(slot.x0+R, slot.x1-R, slot.y0+R, slot.y1-R, step)),
                   Paths.buildPasses(p.slotDepth, p.passDepth), 0);
    if (L.chamber){
      const C = L.chamber;
      job.op('chamber');
      job.millLayers(sh(Paths.centreOutRect(C.x0+R, C.x1-R, C.y0+R, C.y1-R, step)), Paths.buildPasses(p.slotDepth, p.passDepth), 0);
    }
    let tabCounts;
    if (two){
      const {face, faceMargin:m} = L, bx = L.bottomX;
      if (horn){
        const {port} = L;
        job.op('port');
        job.millLayers(sh(Geom.stadiumPath(port.cx, port.cy, (port.len - port.w)/2, port.w/2 - R, step)),
                       Paths.passesFrom(p.slotDepth, T1 + ct, p.passDepth), p.slotDepth);
      }
      if (G){ job.op('plug'); rect(G.pocket, 0, G.pocket.notch ? 0 : p.slotDepth, T1 + ct); }
      if (L.dowels.length){ job.op('dowels'); L.dowels.forEach(c=> hole(c, 0, 0, T1 + ct)); }
      // Bottom piece: face down to tBot -> horn -> cable well + channel -> dowel holes
      if (face > 0){
        job.op('face');
        job.millLayers(sh(Paths.centreOutRect(-m+R, p.baseW+m-R, -m+R, p.baseD+m-R, step), bx),
                       Paths.buildPasses(face, p.passDepth), 0);
      }
      if (horn){
        job.op('horn');
        job.millLayers(sh(hornPath, bx), Paths.passesFrom(face, face + p.hornDepth, p.passDepth), face);
      }
      if (G){
        job.op('cable');
        rect(G.well, bx, face, face + G.depth);
        rect(G.chan, bx, face, face + G.depth);
      }
      if (L.dowels.length){ job.op('dowels'); L.dowels.forEach(c=> hole(c, bx, face, face + p.dowelDepth)); }
      tabCounts = [outline(0, 0), outline(bx, face)];
      notes.push(`TOP piece at X${f(p.offX)}, full stock - BOTTOM piece at X${f(p.offX + bx)}, faced ${f(face)} mm down to ${f(p.tBot)} mm thick`);
      if (horn && L.chamber) notes.push(`Landscape: speaker chamber ${f(L.chamber.len)} x ${f(L.chamber.w)} mm at the ${L.chamber.atLeft ? 'left' : 'right'} end of the slot - set the phone in speaker end first, speaker side down; about ${f(Math.max(0, p.slotDepth - GRILLE_OUT))} mm of the grille faces the chamber`);
      if (horn) notes.push(`Speaker port ${f(L.port.len)} x ${f(L.port.w)} through the top piece, ${L.chamber ? 'in the speaker chamber' : (p.speakerSide === 'left' ? 'left' : 'right') + ' of the USB-C port'}, horn ${f(L.horn.throat)} -> ${f(L.horn.mouth)} mm wide, ${f(p.hornDepth)} deep, out the front edge`);
      if (G) notes.push(`USB-C ${p.cable === 'std' ? 'straight' : '90 degree'} plug pocket ${f(G.pocket.x1 - G.pocket.x0)} mm wide through the top piece` +
        `${G.pocket.notch ? ' with a front-wall relief' : ''}, cable channel ${f(G.chan.w)} wide x ${f(G.depth.toFixed(2))} deep out the back`);
    } else tabCounts = [outline(0, 0)];

    const title = two ? 'TOP + BOTTOM pieces' : 'base';
    const text = Paths.fileEnd(Paths.fileStart(`Phone stand - ${title}`, notes, p.spindle, p.safeZ), job.lines, p.safeZ);
    const moves = Gcode.parse(text);
    const extent = {x0:E.x0 + p.offX, y0:E.y0 + p.offY, x1:E.x1 + p.offX, y1:E.y1 + p.offY};
    const files = [{key:two ? 'both' : 'stand', title, T:T1, text, moves, extent, minutes:Gcode.minutes(moves, RAPID)}];

    if (p.tabsOn && tabCounts.some(n=> n === 0)) warnings.push('Base too small for any tabs - hold it down another way');
    return {errors, warnings, files, layout:L, tabCounts};
  }

  return {lean, phone, resolve, layout, build, MIN_WALL};
})();
