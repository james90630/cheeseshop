
  // ================================================================ lettering
  // Text as shapes, for the Lettering op and the Lettering source of Shape cutout and V-carve
  // inlay. Outline fonts (the font library, your own TTF / OTF) are shaped with HarfBuzz, so
  // kerning, ligatures, contextual alternates, swashes and stylistic sets work as the type
  // designer made them, and joined scripts (Arabic, Devanagari, connected script faces) join.
  // Their glyphs are flattened and everything is merged (nonzero union), so letters that touch
  // or overlap become one clean outline with its holes: what V-carving, cutting out and inlay
  // need. Single-line fonts (Hershey, EMS) come back as open strokes to engrave on the line.
  // The text can follow a shape: a circle (reading clockwise round the outside, or
  // anticlockwise inside), an ellipse, a rounded rectangle, a polygon, a wave, or the longest
  // line in your own SVG / DXF. Letters bend with the curve (joins in script faces stay
  // joined) or stay rigid and turn to it.
  // params: text, font {src...}, fontWeight, italic, height (capital height, mm), tracking
  // (mm), lineSpacing, align, vAlign, kerning, ligatures, contextual, swash, salt, ss,
  // features (more OpenType features, e.g. "dlig, cv03=2"), layout ('straight' | 'circle' |
  // 'ellipse' | 'rectangle' | 'polygon' | 'wave' | 'path'), radius, shapeW, shapeH, corner,
  // sides, at (degrees, 90 = top), direction ('clockwise' | 'anticlockwise'), waveAmp, waveLen,
  // guide {name, text, shapes?}, guideAt (% along), guideOffset (mm off the line), flip,
  // letters ('bend' | 'rigid'), cx, cy, rotate, mirror, res (flattening, mm).
  // Returns one file, shapes.json: {paths: [{pts, closed}], groove, single, w, h, lines}.
  (function(){
    var TOKEN = /[MmLlHhVvCcSsQqTtZzAa]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g;

    // SVG path data (font units, Y up) -> [{pts, closed}], curves flattened to tol
    function flatten(d, tol){
      var tk = String(d || '').match(TOKEN) || [], i = 0, out = [], cur = null, cmd = '', x = 0, y = 0, sx = 0, sy = 0;
      var lc = null;   // last control point (S / T)
      function n(){ return parseFloat(tk[i++]); }
      function start(px, py){ if (cur && cur.pts.length > 1) out.push(cur); cur = {pts: [[px, py]], closed: false}; sx = px; sy = py; }
      while (i < tk.length){
        if (/[A-Za-z]/.test(tk[i])) cmd = tk[i++];
        else if (!cmd) { i++; continue; }
        var rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), ox = rel ? x : 0, oy = rel ? y : 0;
        if (C === 'Z'){ if (cur){ cur.closed = true; out.push(cur); cur = null; } x = sx; y = sy; lc = null; cmd = ''; continue; }
        if (C === 'M'){ x = ox + n(); y = oy + n(); start(x, y); cmd = rel ? 'l' : 'L'; lc = null; continue; }
        if (!cur) start(x, y);
        if (C === 'L'){ x = ox + n(); y = oy + n(); cur.pts.push([x, y]); lc = null; }
        else if (C === 'H'){ x = ox + n(); cur.pts.push([x, y]); lc = null; }
        else if (C === 'V'){ y = oy + n(); cur.pts.push([x, y]); lc = null; }
        else if (C === 'C' || C === 'S'){
          var c1;
          if (C === 'C') c1 = [ox + n(), oy + n()];
          else c1 = lc && lc.c ? [2 * x - lc.p[0], 2 * y - lc.p[1]] : [x, y];
          var c2 = [ox + n(), oy + n()], e = [ox + n(), oy + n()];
          G.cubic(cur.pts, [x, y], c1, c2, e, tol);
          lc = {c: 1, p: c2}; x = e[0]; y = e[1];
        } else if (C === 'Q' || C === 'T'){
          var q;
          if (C === 'Q') q = [ox + n(), oy + n()];
          else q = lc && lc.q ? [2 * x - lc.p[0], 2 * y - lc.p[1]] : [x, y];
          var e2 = [ox + n(), oy + n()];
          G.quad(cur.pts, [x, y], q, e2, tol);
          lc = {q: 1, p: q}; x = e2[0]; y = e2[1];
        } else if (C === 'A'){
          var rx = n(), ry = n(), ph = n(), fa = n(), fs = n(), ex = ox + n(), ey = oy + n();
          G.svgArc(cur.pts, x, y, rx, ry, ph, fa, fs, ex, ey, tol);
          x = ex; y = ey; lc = null;
        } else i++;
      }
      if (cur && cur.pts.length > 1) out.push(cur);
      out.forEach(function(p){   // a closed path repeats its first point at the end: drop it
        var a = p.pts[0], b = p.pts[p.pts.length - 1];
        if (p.closed && p.pts.length > 2 && Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) p.pts.pop();
      });
      return out;
    }
    function bboxOf(paths){ return G.bbox(paths); }

    // ---- shaping: one line of text -> glyphs {paths (font units, origin at the pen), x, y, cluster}
    function featureList(I){
      var list = [];
      function on(tag, v){ list.push(tag + '=' + v); }
      if (I.kerning === false) on('kern', 0);
      if (I.ligatures === false){ on('liga', 0); on('clig', 0); }
      if (I.contextual === false) on('calt', 0);
      if (I.swash) on('swsh', 1);
      if (I.salt) on('salt', 1);
      if (I.ss > 0) on('ss' + (I.ss < 10 ? '0' : '') + Math.round(I.ss), 1);
      String(I.features || '').split(/[,;\s]+/).forEach(function(f){ if (f) list.push(f); });
      return list;
    }

    function outlineFont(I, key, wght, tolUnits){
      var o = CSFonts.hbFont(key, wght ? {wght: wght} : null), hb = o.hb, font = o.font, face = o.face;
      var cap = font.getMetricPosition(hb.MetricsTag.CAP_HEIGHT);
      if (!(cap > 0)){
        var H = font.glyph(72), ex = H ? font.glyphExtents(H) : null;
        cap = ex && ex.yBearing > 0 ? ex.yBearing : 0.7 * face.upem;
      }
      var he = font.hExtents() || {ascender: 0.8 * face.upem, descender: -0.2 * face.upem, lineGap: 0};
      var feats = [], bad = [];
      featureList(I).forEach(function(s){ var f = hb.Feature.fromString(s); if (f) feats.push(f); else bad.push(s); });
      var cache = {};
      return {
        cap: cap, pitch: he.ascender - he.descender + (he.lineGap || 0), upem: face.upem, badFeatures: bad,
        shape: function(line, tol){
          var buf = new hb.Buffer();
          buf.addText(line); buf.guessSegmentProperties();
          hb.shape(font, buf, feats);
          var info = buf.getGlyphInfos(), pos = buf.getGlyphPositions(), pen = 0, gl = [], missing = '';
          var chars = Array.from(line);
          for (var k = 0; k < info.length; k++){
            var gid = info[k].codepoint, p = pos[k];
            if (gid === 0){
              // which character: the cluster is a UTF-16 index into the line
              var ch = line.slice(info[k].cluster).codePointAt(0);
              if (ch !== undefined && !/\s/.test(String.fromCodePoint(ch))) missing += String.fromCodePoint(ch);
            } else {
              var paths = cache[gid] || (cache[gid] = flatten(font.glyphToPath(gid), tol));
              gl.push({paths: paths, x: pen + p.xOffset, y: p.yOffset, adv: p.xAdvance, cluster: info[k].cluster});
            }
            pen += p.xAdvance;
          }
          buf.destroy && buf.destroy();
          return {glyphs: gl, width: pen, missing: missing, chars: chars.length};
        }
      };
    }

    function singleFont(key){
      var f = CSFonts.get(key);
      if (!f) throw new Error('single-line font not loaded (connect to the internet once so it can be fetched)');
      var cache = {};
      function glyphPaths(ch, tol){
        if (cache[ch]) return cache[ch];
        var g = f.glyphs[ch];
        return (cache[ch] = g ? flatten(g.d, tol) : null);
      }
      var H = f.glyphs.H, cap = 0;
      if (H){ var b = bboxOf(flatten(H.d, 5)); cap = b.y1; }
      if (!(cap > 0)) cap = 0.65 * f.upem;
      return {
        single: true, cap: cap, pitch: f.ascent - f.descent, upem: f.upem, badFeatures: [],
        shape: function(line, tol){
          var pen = 0, gl = [], missing = '', chars = Array.from(line), dfl = 0.4 * f.upem;
          chars.forEach(function(ch, k){
            var g = f.glyphs[ch];
            if (!g){
              if (!/\s/.test(ch)) missing += ch;
              pen += f.glyphs[' '] ? f.glyphs[' '].adv : dfl;
              return;
            }
            gl.push({paths: glyphPaths(ch, tol), x: pen, y: 0, adv: g.adv, cluster: k});
            pen += g.adv;
          });
          return {glyphs: gl, width: pen, missing: missing, chars: chars.length};
        }
      };
    }

    // ---- the line the text follows, in mm, centred on (0, 0) before placing ----
    // a polyline with arc lengths; point(s) gives the position and the unit tangent there,
    // with tangents blended across corners so bent letters stay joined
    function Guide(pts, closed){
      var n = pts.length, S = [0];
      var segs = closed ? n : n - 1;
      for (var i = 0; i < segs; i++){
        var a = pts[i], b = pts[(i + 1) % n];
        S.push(S[i] + Math.hypot(b[0] - a[0], b[1] - a[1]));
      }
      var L = S[segs];
      function dir(i){
        var a = pts[i], b = pts[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
      }
      var T = [];   // tangent at each vertex: the mean of the segments meeting there
      for (var v = 0; v < n; v++){
        var prev = closed ? (v - 1 + segs) % segs : Math.max(0, v - 1), next = closed ? v % segs : Math.min(segs - 1, v);
        var d0 = dir(prev), d1 = dir(next), tx = d0[0] + d1[0], ty = d0[1] + d1[1], l = Math.hypot(tx, ty);
        T.push(l > 1e-9 ? [tx / l, ty / l] : d1);
      }
      if (!closed && n > 1){ T[0] = dir(0); T[n - 1] = dir(segs - 1); }
      function at(s){
        if (closed){ s = ((s % L) + L) % L; }
        else if (s < 0 || s > L){   // past an end: carry straight on
          var e = s < 0 ? 0 : n - 1, t = T[e], d = s < 0 ? s : s - L;
          return {p: [pts[e][0] + t[0] * d, pts[e][1] + t[1] * d], t: t};
        }
        var lo = 0, hi = segs;
        while (hi - lo > 1){ var mid = (lo + hi) >> 1; if (S[mid] <= s) lo = mid; else hi = mid; }
        var len = S[lo + 1] - S[lo], u = len > 0 ? (s - S[lo]) / len : 0, a = pts[lo], b = pts[(lo + 1) % n];
        var t0 = T[lo], t1 = T[(lo + 1) % n], tx = t0[0] + (t1[0] - t0[0]) * u, ty = t0[1] + (t1[1] - t0[1]) * u, tl = Math.hypot(tx, ty) || 1;
        return {p: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u], t: [tx / tl, ty / tl]};
      }
      // arc length of the point where a ray from (0, 0) at `deg` meets the line (closed shapes)
      function sAtAngle(deg){
        var a = deg * Math.PI / 180, dx = Math.cos(a), dy = Math.sin(a), best = null;
        for (var i = 0; i < segs; i++){
          var p = pts[i], q = pts[(i + 1) % n], ex = q[0] - p[0], ey = q[1] - p[1];
          var den = dx * ey - dy * ex;
          if (Math.abs(den) < 1e-12) continue;
          var t = (p[0] * ey - p[1] * ex) / den, u = (p[0] * dy - p[1] * dx) / den;
          if (t > 0 && u >= -1e-9 && u <= 1 + 1e-9 && (!best || t < best.t)) best = {t: t, s: S[i] + u * (S[i + 1] - S[i])};
        }
        return best ? best.s : 0;
      }
      return {at: at, L: L, closed: closed, sAtAngle: sAtAngle};
    }

    function ringCCW(pts){ return G.area(pts) < 0 ? pts.slice().reverse() : pts; }
    function roundedRect(w, h, r, tol){
      r = Math.max(0, Math.min(r, w / 2, h / 2));
      var x = w / 2, y = h / 2, out = [];
      if (r <= 0) return [[x, -y], [x, y], [-x, y], [-x, -y]];
      out.push([x, -y + r]); G.arc(out, x - r, y - r, r, 0, Math.PI / 2, tol);
      out.push([-x + r, y]); G.arc(out, -x + r, y - r, r, Math.PI / 2, Math.PI, tol);
      out.push([-x, -y + r]); G.arc(out, -x + r, -y + r, r, Math.PI, 1.5 * Math.PI, tol);
      out.push([x - r, -y]); G.arc(out, x - r, -y + r, r, 1.5 * Math.PI, 2 * Math.PI, tol);
      out.pop();
      return out;
    }

    function makeGuide(I, textW){
      var tol = Math.max(0.005, (I.res || 0.1) / 4), lay = I.layout || 'straight', ring = null, open = null;
      if (lay === 'circle') ring = G.circle(0, 0, Math.max(0.1, I.radius), tol);
      else if (lay === 'ellipse'){
        var rx = Math.max(0.1, I.shapeW / 2), ry = Math.max(0.1, I.shapeH / 2), m = Math.max(64, Math.ceil(2 * Math.PI * Math.max(rx, ry) / 0.3));
        ring = [];
        for (var k = 0; k < m; k++){ var t = 2 * Math.PI * k / m; ring.push([rx * Math.cos(t), ry * Math.sin(t)]); }
      } else if (lay === 'rectangle') ring = roundedRect(Math.max(0.2, I.shapeW), Math.max(0.2, I.shapeH), I.corner || 0, tol);
      else if (lay === 'polygon'){
        var ns = Math.max(3, Math.round(I.sides || 6)), R = Math.max(0.1, I.radius);
        ring = [];
        for (var j = 0; j < ns; j++){ var a = (90 + 180 / ns + 360 * j / ns) * Math.PI / 180; ring.push([R * Math.cos(a), R * Math.sin(a)]); }
      } else if (lay === 'wave'){
        var A = I.waveAmp || 0, lam = Math.max(1, I.waveLen || 50), half = textW / 2 + lam;
        open = [];
        for (var x = -half; x <= half + 1e-9; x += Math.min(0.5, lam / 64)) open.push([x, A * Math.sin(2 * Math.PI * x / lam)]);
      } else if (lay === 'path'){
        if (!I.guide || !I.guide.text) throw new Error('load an SVG or DXF with the line for the text to follow (Guide line)');
        var r = I.guide.shapes || IM.load(I.guide.name || 'guide.svg', I.guide.text), best = null, bl = -1;
        r.paths.forEach(function(p){ var l = G.pathLength(p.pts, p.closed); if (l > bl && p.pts.length > 1){ bl = l; best = p; } });
        if (!best) throw new Error('no line found in ' + (I.guide.name || 'the guide file'));
        var b = G.bbox([best]), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
        var pts = best.pts.map(function(q){ return [q[0] - cx, q[1] - cy]; });
        if (I.flip) pts.reverse();
        var g = Guide(pts, best.closed);
        return {g: g, s0: (I.guideAt || 0) / 100 * g.L, name: I.guide.name};
      } else return null;
      if (open){ var go = Guide(open, false); return {g: go, s0: go.L / 2}; }
      // closed shapes: anticlockwise points, reversed to read clockwise (letters stand outward)
      ring = ringCCW(ring);
      if (I.direction !== 'anticlockwise') ring = ring.slice().reverse();
      var gc = Guide(ring, true);
      return {g: gc, s0: gc.sAtAngle(I.at === undefined ? 90 : I.at)};
    }

    // the shapes, warnings and a note; the V-carve, Shape cutout and V-carve inlay engines call
    // this when their source is 'lettering', and the 'lettering' engine returns it as a file
    CSEngine.lettering = function(I){
      var text = String(I.text === undefined ? '' : I.text).replace(/\r/g, '').replace(/\t/g, '    ');
      if (!text.trim()) throw new Error('type the text to cut');
      var pk = CSFonts.pick(I.font, I.fontWeight, I.italic);
      if (!pk) throw new Error('pick a font');
      var warnings = [], height = I.height > 0 ? I.height : 10, res = I.res > 0 ? I.res : 0.1;
      var F = pk.kind === 'svgfont' ? singleFont(pk.key) : outlineFont(I, pk.key, pk.wght, 1);
      var k = height / F.cap;                       // mm per font unit
      var tolU = Math.max(0.002, res / 4) / k;      // flattening tolerance in font units
      if (F.badFeatures.length) warnings.push('unknown OpenType feature ' + F.badFeatures.join(', ') + ' (ignored)');
      if (pk.italicFound === false) warnings.push(I.font.n + ' has no ' + (I.italic ? 'italic' : 'upright') + ' style; used what it has');
      if (pk.weightFound && Math.abs(pk.weightFound - (I.fontWeight || 400)) >= 100)
        warnings.push(I.font.n + ' has no weight ' + (I.fontWeight || 400) + '; used ' + pk.weightFound);

      var lines = text.split('\n'), pitch = F.pitch * k * (I.lineSpacing > 0 ? I.lineSpacing : 1);
      var track = (I.tracking || 0) / k, missing = '', shaped = [], maxW = 0;
      lines.forEach(function(line){
        var sh = F.shape(line, tolU);
        // letter spacing: added after each character (cluster), not inside joined clusters
        var extra = 0, last = null;
        sh.glyphs.forEach(function(g){ if (last !== null && g.cluster !== last) extra += track; g.x += extra; last = g.cluster; });
        sh.width += extra;
        shaped.push(sh);
        missing += sh.missing;
        maxW = Math.max(maxW, sh.width * k);
      });
      if (missing){
        var uniq = Array.from(new Set(Array.from(missing))).join(' ');
        warnings.push(pk.label + ' has no letters for: ' + uniq.slice(0, 60) + ' (left out)');
      }
      var capMM = F.cap * k, nl = lines.length;
      var vshift = I.vAlign === 'baseline' ? 0 : I.vAlign === 'top' ? -capMM : -(capMM - (nl - 1) * pitch) / 2;
      var guide = makeGuide(I, maxW);
      var bend = I.letters !== 'rigid', dense = Math.max(0.05, Math.min(1, height / 25));
      var off = I.guideOffset || 0;

      function place(x, y, sOff, xc){   // text-space mm (x along the line, y up) -> layout mm
        if (!guide) return [x, y];
        if (bend){
          var a = guide.g.at(guide.s0 + x), t = a.t;
          return [a.p[0] - t[1] * (y + off), a.p[1] + t[0] * (y + off)];
        }
        var c = guide.g.at(guide.s0 + xc), tc = c.t, dx = x - xc, yy = y + off;
        return [c.p[0] + tc[0] * dx - tc[1] * yy, c.p[1] + tc[1] * dx + tc[0] * yy];
      }
      function densify(pts, closed){
        if (!guide) return pts;
        var out = [], n = pts.length;
        for (var i = 0; i < n; i++){
          var a = pts[i], b = pts[(i + 1) % n];
          out.push(a);
          if (!closed && i === n - 1) break;
          var l = Math.hypot(b[0] - a[0], b[1] - a[1]), m = Math.floor(l / dense);
          for (var j = 1; j <= m; j++) out.push([a[0] + (b[0] - a[0]) * j / (m + 1), a[1] + (b[1] - a[1]) * j / (m + 1)]);
        }
        return out;
      }

      var paths = [];
      shaped.forEach(function(sh, li){
        var w = sh.width * k, x0 = I.align === 'left' ? 0 : I.align === 'right' ? -w : -w / 2;
        var by = -li * pitch + vshift;
        sh.glyphs.forEach(function(g){
          var gx = x0 + g.x * k, gy = by + g.y * k, xc = gx + g.adv * k / 2;
          g.paths.forEach(function(p){
            var pts = p.pts.map(function(q){ return [gx + q[0] * k, gy + q[1] * k]; });
            pts = densify(pts, p.closed).map(function(q){ return place(q[0], q[1], 0, xc); });
            paths.push({pts: pts, closed: p.closed});
          });
        });
      });
      if (guide && guide.g.closed){
        var lenNeed = maxW + (I.tracking || 0);
        if (lenNeed > guide.g.L * (1 - 1e-3)) warnings.push('the text (' + maxW.toFixed(1) + ' mm) is longer than the shape it goes round (' +
                                                         guide.g.L.toFixed(1) + ' mm): the ends overlap. Make the letters smaller or the shape bigger');
      }
      if (!paths.length) throw new Error('nothing to cut: the font drew no letters for this text');

      // mirror, turn, move to (cx, cy)
      var T = G.mat(0, 0, I.mirror ? -1 : 1, 1, 0);
      T = G.matMul(G.mat(I.cx || 0, I.cy || 0, 1, 1, I.rotate || 0), T);
      paths = G.applyPaths(T, paths);

      var out, single = !!F.single;
      if (single){
        out = paths.map(function(p){ return {pts: p.pts.map(function(q){ return [r4(q[0]), r4(q[1])]; }), closed: p.closed}; });
      } else {
        // every contour as a closed ring, merged with the nonzero rule (how fonts are filled):
        // overlapping strokes, joins between script letters and variable-font overlaps vanish
        var rings = paths.filter(function(p){ return p.pts.length >= 3; }).map(function(p){ return p.pts; });
        var u = G.union(rings, 'nonzero').filter(function(r){ return Math.abs(G.area(r)) > 1e-4; });
        if (!u.length) throw new Error('nothing to cut: the letters came out empty');
        out = u.map(function(r){ return {pts: r.map(function(q){ return [r4(q[0]), r4(q[1])]; }), closed: true}; });
      }
      var b = G.bbox(out);
      var shapes = {paths: out, groove: single, single: single, w: +(b.x1 - b.x0).toFixed(3), h: +(b.y1 - b.y0).toFixed(3),
                    lines: nl, font: pk.label};
      return {shapes: shapes, warnings: warnings,
              notes: 'lettering in ' + pk.label + (single ? ' (single-line)' : '') + ': ' + shapes.w.toFixed(1) + ' x ' +
                     shapes.h.toFixed(1) + ' mm' + (nl > 1 ? ', ' + nl + ' lines' : '') +
                     (guide ? ', along a ' + (I.layout === 'path' ? 'line from ' + (guide.name || 'your file') : I.layout) : '')};
       };
    CSEngine.add('lettering', function(I){
      var L = CSEngine.lettering(I);
      return {files: [{name: 'shapes.json', text: JSON.stringify(L.shapes)}], warnings: L.warnings, notes: L.notes};
    });
    function r4(v){ return Math.round(v * 10000) / 10000; }
  })();
