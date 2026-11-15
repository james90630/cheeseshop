// Picture -> heightmap. An image here is {w, h, d}: d is a Float32Array of 0..1 values,
// row 0 at the top. In a heightmap 1 = stock top (uncut) and 0 = deepest point.
var Img = (function(){
  function make(w, h, d){ return {w, h, d: d || new Float32Array(w*h)}; }
  function clone(im){ return make(im.w, im.h, new Float32Array(im.d)); }
  function map(im, f){
    const o = make(im.w, im.h);
    for (let i=0; i<im.d.length; i++) o.d[i] = f(im.d[i], i);
    return o;
  }
  const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;

  // RGBA bytes -> luminance. Transparent pixels count as white (left at stock top).
  function fromRGBA(px, w, h){
    const im = make(w, h);
    for (let i=0, p=0; i<w*h; i++, p+=4){
      const a = px[p+3]/255, l = (0.2126*px[p] + 0.7152*px[p+1] + 0.0722*px[p+2])/255;
      im.d[i] = l*a + (1-a);
    }
    return im;
  }

  function normalize(im){
    let lo = Infinity, hi = -Infinity;
    for (const v of im.d){ if (v < lo) lo = v; if (v > hi) hi = v; }
    if (hi - lo < 1e-6) return map(im, () => 1);
    return map(im, v => (v-lo)/(hi-lo));
  }

  // Value below which fraction q of the pixels lie (1024-bin histogram).
  function percentile(im, q){
    const N = 1024, hist = new Uint32Array(N);
    for (const v of im.d) hist[Math.min(N-1, Math.floor(clamp01(v)*N))]++;
    const target = q*im.d.length;
    let acc = 0;
    for (let b=0; b<N; b++){ acc += hist[b]; if (acc >= target) return (b+0.5)/N; }
    return 1;
  }

  // Stretch so the darkest/brightest `clip` fraction saturates.
  function levels(im, clip){
    const lo = percentile(im, clip), hi = percentile(im, 1-clip);
    if (hi - lo < 1e-3) return clone(im);
    return map(im, v => clamp01((v-lo)/(hi-lo)));
  }

  // --- Gaussian blur: exact kernel when small, three box passes when large -------------

  function boxPass(src, dst, w, h, r, horiz){
    const n = horiz ? w : h, lines = horiz ? h : w, step = horiz ? 1 : w, lineStep = horiz ? w : 1;
    const inv = 1/(2*r+1);
    for (let l=0; l<lines; l++){
      const base = l*lineStep;
      let acc = 0;
      for (let i=-r; i<=r; i++) acc += src[base + Math.min(n-1, Math.max(0, i))*step];
      for (let i=0; i<n; i++){
        dst[base + i*step] = acc*inv;
        acc += src[base + Math.min(n-1, i+r+1)*step] - src[base + Math.max(0, i-r)*step];
      }
    }
  }

  // Box radii whose three passes approximate a Gaussian of `sigma`.
  function boxRadii(sigma){
    const n = 3, wIdeal = Math.sqrt(12*sigma*sigma/n + 1);
    let wl = Math.floor(wIdeal); if (wl % 2 === 0) wl--;
    const wu = wl + 2, m = Math.round((12*sigma*sigma - n*wl*wl - 4*n*wl - 3*n)/(-4*wl - 4));
    const r = [];
    for (let i=0; i<n; i++) r.push(((i < m ? wl : wu) - 1)/2);
    return r;
  }

  function gauss(im, sigma){
    const {w, h} = im;
    if (!(sigma >= 0.3)) return clone(im);
    sigma = Math.min(sigma, Math.max(w, h));   // wider than the image changes nothing more
    const out = make(w, h), tmp = new Float32Array(w*h);
    if (sigma > 2.5){
      let a = new Float32Array(im.d), b = out.d;
      for (const r of boxRadii(sigma)){
        boxPass(a, tmp, w, h, r, true);
        boxPass(tmp, b, w, h, r, false);
        [a, b] = [b, a];
      }
      if (a !== out.d) out.d.set(a);
      return out;
    }
    const r = Math.ceil(sigma*3), k = new Float32Array(2*r+1);
    let s = 0;
    for (let i=-r; i<=r; i++){ k[i+r] = Math.exp(-i*i/(2*sigma*sigma)); s += k[i+r]; }
    for (let i=0; i<k.length; i++) k[i] /= s;
    for (let y=0; y<h; y++) for (let x=0; x<w; x++){
      let a = 0;
      for (let i=-r; i<=r; i++) a += k[i+r]*im.d[y*w + Math.min(w-1, Math.max(0, x+i))];
      tmp[y*w+x] = a;
    }
    for (let y=0; y<h; y++) for (let x=0; x<w; x++){
      let a = 0;
      for (let i=-r; i<=r; i++) a += k[i+r]*tmp[Math.min(h-1, Math.max(0, y+i))*w + x];
      out.d[y*w+x] = a;
    }
    return out;
  }

  // Edge-preserving smoothing: neighbours only average in when their value is close.
  function bilateral(im, sigmaS, sigmaR){
    const {w, h, d} = im, out = make(w, h), r = Math.max(1, Math.ceil(sigmaS*2));
    const ox = [], oy = [], ow = [];
    for (let dy=-r; dy<=r; dy++) for (let dx=-r; dx<=r; dx++){
      const s2 = dx*dx + dy*dy;
      if (s2 > r*r) continue;
      ox.push(dx); oy.push(dy); ow.push(Math.exp(-s2/(2*sigmaS*sigmaS)));
    }
    const N = 1024, lut = new Float32Array(N+1);
    for (let k=0; k<=N; k++){ const t = k/N; lut[k] = Math.exp(-t*t/(2*sigmaR*sigmaR)); }
    const K = ox.length;
    for (let y=0; y<h; y++) for (let x=0; x<w; x++){
      const c = d[y*w+x];
      let s = 0, ws = 0;
      for (let k=0; k<K; k++){
        let xx = x+ox[k], yy = y+oy[k];
        xx = xx < 0 ? 0 : xx >= w ? w-1 : xx;
        yy = yy < 0 ? 0 : yy >= h ? h-1 : yy;
        const v = d[yy*w+xx], df = v > c ? v-c : c-v;
        const q = (df*N)|0, wt = ow[k]*lut[q > N ? N : q];
        s += wt*v; ws += wt;
      }
      out.d[y*w+x] = s/ws;
    }
    return out;
  }

  // Contrast-limited adaptive histogram equalisation over a tiles x tiles grid.
  function clahe(im, clipLimit, tiles){
    const {w, h, d} = im, B = 256;
    const tx = Math.max(1, tiles), ty = Math.max(1, Math.round(tiles*h/w));
    const maps = new Float32Array(tx*ty*B), hist = new Float32Array(B);
    for (let cy=0; cy<ty; cy++) for (let cx=0; cx<tx; cx++){
      const x0 = Math.floor(cx*w/tx), x1 = Math.floor((cx+1)*w/tx);
      const y0 = Math.floor(cy*h/ty), y1 = Math.floor((cy+1)*h/ty);
      hist.fill(0);
      for (let y=y0; y<y1; y++) for (let x=x0; x<x1; x++) hist[Math.min(B-1, (clamp01(d[y*w+x])*B)|0)]++;
      const n = Math.max(1, (x1-x0)*(y1-y0)), limit = Math.max(1, clipLimit*n/B);
      let excess = 0;
      for (let b=0; b<B; b++) if (hist[b] > limit){ excess += hist[b] - limit; hist[b] = limit; }
      const add = excess/B, m = (cy*tx + cx)*B;
      let acc = 0;
      for (let b=0; b<B; b++){ acc += hist[b] + add; maps[m+b] = acc/n; }
    }
    const out = make(w, h);
    const cell = (f, n) => {
      let i0 = Math.floor(f), a = f - i0;
      if (i0 < 0){ i0 = 0; a = 0; }
      if (i0 >= n-1){ i0 = n-1; a = 0; }
      return [i0, Math.min(n-1, i0+1), a];
    };
    for (let y=0; y<h; y++){
      const [y0, y1, ay] = cell((y+0.5)*ty/h - 0.5, ty);
      for (let x=0; x<w; x++){
        const [x0, x1, ax] = cell((x+0.5)*tx/w - 0.5, tx);
        const b = Math.min(B-1, (clamp01(d[y*w+x])*B)|0);
        const v00 = maps[(y0*tx+x0)*B+b], v10 = maps[(y0*tx+x1)*B+b];
        const v01 = maps[(y1*tx+x0)*B+b], v11 = maps[(y1*tx+x1)*B+b];
        out.d[y*w+x] = (v00*(1-ax) + v10*ax)*(1-ay) + (v01*(1-ax) + v11*ax)*ay;
      }
    }
    return out;
  }

  // Bas-relief: flatten the large-scale form, amplify the fine detail riding on it.
  function relief(im, s){
    const low = gauss(im, 0.04*Math.max(im.w, im.h));
    const fg = 1 - 0.75*s, dg = 1 + 2*s;
    return normalize(map(im, (v, i) => low.d[i]*fg + (v - low.d[i])*dg));
  }

  // The five enhancement levels, in the order they run. `def` = default strength (%).
  const STAGES = [
    {name:'Denoise', def:60, what:'edge-preserving bilateral filter · removes grain and JPEG blocks, keeps edges sharp'},
    {name:'Tone', def:50, what:'auto-levels + local contrast (CLAHE) · uses the full depth everywhere'},
    {name:'Detail', def:25, what:'unsharp mask · crisper edges and texture'},
    {name:'Relief', def:50, what:'flattens big shapes, boosts fine detail · bas-relief look'},
    {name:'Tool smooth', def:60, what:'removes detail finer than the finishing bit can cut'},
  ];

  // o: {invert, stages:[{on, s 0..1}] x5, gamma, terraces, toolRpx (finishing bit radius in px)}
  // -> {height, steps}: steps[k] is the image after level k+1, or null when it is off.
  // o.cache (an object kept between calls) reuses levels 1-4 when only level 5's inputs
  // changed - e.g. while the carving width is being typed.
  function pipeline(src, o){
    const key = JSON.stringify([o.invert, o.stages.slice(0, 4)]);
    if (o.cache && o.cache.src === src && o.cache.key === key){
      return finish(o.cache.im, o.cache.steps.slice(), o);
    }
    let im = o.invert ? map(src, v => 1-v) : clone(src);
    const scale = Math.max(im.w, im.h)/600;   // detail radii are tuned at 600 px
    const run = [
      (im, s) => bilateral(im, 1 + 2*s, 0.04 + 0.16*s),
      (im, s) => {
        const l = levels(im, 0.005), c = clahe(l, 1.5 + 4*s, 8), k = 0.3 + 0.7*s;
        return map(l, (v, i) => v + (c.d[i] - v)*k);
      },
      (im, s) => {
        const b = gauss(im, Math.max(1.5, 2*scale));
        return map(im, (v, i) => clamp01(v + 3*s*(v - b.d[i])));
      },
      (im, s) => relief(im, s),
    ];
    const steps = [];
    for (let k=0; k<4; k++){
      const st = o.stages[k];
      if (st && st.on){ im = run[k](im, st.s); steps.push(im); }
      else steps.push(null);
    }
    if (o.cache) Object.assign(o.cache, {src, key, im, steps: steps.slice()});
    return finish(im, steps, o);
  }

  // Level 5 (tool smoothing) and the output shaping.
  function finish(im, steps, o){
    const st = o.stages[4];
    if (st && st.on){
      const scale = Math.max(im.w, im.h)/600;
      im = normalize(gauss(im, 0.5*st.s*(o.toolRpx || 3*scale)));
      steps.push(im);
    } else steps.push(null);
    im = normalize(im);
    if (o.gamma && o.gamma !== 1) im = map(im, v => Math.pow(v, o.gamma));
    if (o.terraces >= 2){
      const n = o.terraces - 1;
      im = map(im, v => Math.round(v*n)/n);
    }
    return {height: im, steps};
  }

  return {make, clone, map, fromRGBA, normalize, percentile, levels, gauss, bilateral, clahe, relief,
          STAGES, pipeline};
})();
