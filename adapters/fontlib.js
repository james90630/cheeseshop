// ---- CSFonts: fonts for the Lettering op ----
// Holds the font files a job uses, so the lettering engine (adapters/lettering.js) can shape
// and draw text synchronously while the job runs. Three kinds of font:
//   google  an open-licensed family from github.com/google/fonts (the page's catalogue lists
//           about 2,000); its files are fetched when first used and kept in this browser
//   single  single-line (stroke) fonts for engraving: the Hershey fonts and Evil Mad
//           Scientist's EMS fonts, as SVG fonts; three are built into the page, the rest are
//           fetched like the families above
//   own     a TTF / OTF / WOFF file you loaded, kept in this browser
// A font field's value says which: {src: 'google', n: family, d: folder, l: licence letter,
// f: packed file list, w: [min, max] weight of variable files} | {src: 'single', id} |
// {src: 'own', key, name}. The page fetches what a job needs before each run and hands the
// bytes to the worker (CSFonts.put); HarfBuzz (shaping, kerning, ligatures, contextual
// alternates, right-to-left and joined scripts) is loaded from the CDN the first time an
// outline font is used. On the command line (tests), fonts are read from the folder in
// CHEESESHOP_FONTS and HarfBuzz from the harfbuzzjs module in CHEESESHOP_HB.
var CSFonts = (function(){
  var GOOGLE = '97b86ff6f36da243cc5de16185f9e82eebec2970';   // google/fonts commit the catalogue was made from
  var HERSHEY = '262f4782cd412ee539eb43d4d9d9b92562d7590b';   // techninja/hersheytextjs commit (svg_fonts/)
  var HB_URL = 'https://cdn.jsdelivr.net/npm/harfbuzzjs@1.6.4/dist/index.mjs';
  var LIC = {o: 'SIL Open Font License', a: 'Apache License 2.0', u: 'Ubuntu Font License', h: 'Hershey fonts licence (free use, credit kept)'};
  // single-line fonts: id, name, file, licence, kind (for the picker)
  var SINGLE = [
    ['hershey_sans_1', 'Hershey Sans 1', 'HersheySans1', 'h', 'sans'],
    ['hershey_sans_med', 'Hershey Sans Medium', 'HersheySansMed', 'h', 'sans'],
    ['hershey_serif_med', 'Hershey Serif Medium', 'HersheySerifMed', 'h', 'serif'],
    ['hershey_serif_med_italic', 'Hershey Serif Medium Italic', 'HersheySerifMedItalic', 'h', 'serif'],
    ['hershey_serif_bold', 'Hershey Serif Bold', 'HersheySerifBold', 'h', 'serif'],
    ['hershey_serif_bold_italic', 'Hershey Serif Bold Italic', 'HersheySerifBoldItalic', 'h', 'serif'],
    ['hershey_script_1', 'Hershey Script 1', 'HersheyScript1', 'h', 'script'],
    ['hershey_script_med', 'Hershey Script Medium', 'HersheyScriptMed', 'h', 'script'],
    ['hershey_goth_english', 'Hershey Gothic English', 'HersheyGothEnglish', 'h', 'blackletter'],
    ['ems_allure', 'EMS Allure', 'EMSAllure', 'o', 'script'],
    ['ems_felix', 'EMS Felix', 'EMSFelix', 'o', 'script'],
    ['ems_elfin', 'EMS Elfin', 'EMSElfin', 'o', 'display'],
    ['ems_nixish', 'EMS Nixish', 'EMSNixish', 'o', 'handwriting'],
    ['ems_nixish_italic', 'EMS Nixish Italic', 'EMSNixishItalic', 'o', 'handwriting'],
    ['ems_readability', 'EMS Readability', 'EMSReadability', 'o', 'sans'],
    ['ems_readability_italic', 'EMS Readability Italic', 'EMSReadabilityItalic', 'o', 'sans'],
    ['ems_tech', 'EMS Tech', 'EMSTech', 'o', 'handwriting'],
    ['ems_osmotron', 'EMS Osmotron', 'EMSOsmotron', 'o', 'display'],
  ].map(function(r){ return {id: r[0], name: r[1], file: r[2], lic: r[3], kind: r[4]}; });
  var SINGLE_BY = {};
  SINGLE.forEach(function(s){ SINGLE_BY[s.id] = s; });

  var data = {};      // key -> Uint8Array (TTF / OTF) or a parsed single-line font
  var faces = {};     // key -> HarfBuzz {blob, face, fonts: {variations: font}}
  var hb = null;      // the harfbuzzjs module, once loaded
  var nodeFs = null, nodePath = null;

  // ---- which file a font field needs ----
  // packed file list (fonts/catalog.json, tools/mk_fontlist.py): 'stem|entry|...', entry
  // 'weight[i]' (the usual ending: Regular, Bold, BoldItalic...) or 'rest,weight[i]'
  var WNAME = {100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'SemiBold',
               700: 'Bold', 800: 'ExtraBold', 900: 'Black'};
  function files(packed){
    var parts = String(packed || '').split('|'), stem = parts[0];
    return parts.slice(1).map(function(e){
      var c = e.lastIndexOf(','), rest = c >= 0 ? e.slice(0, c) : null, tag = c >= 0 ? e.slice(c + 1) : e;
      var it = /i$/.test(tag), w = parseInt(tag, 10) || 400;
      if (rest === null){ var n = WNAME[w] || ''; rest = it ? (n === 'Regular' ? 'Italic' : n + 'Italic') : n; }
      var file = stem + rest;
      if (!/\.(ttf|otf)$/i.test(file)) file += '.ttf';
      return {file: file, weight: w, italic: it, variable: file.indexOf('[') >= 0};
    });
  }
  function enc(file){ return file.replace(/\[/g, '%5B').replace(/\]/g, '%5D'); }
  // the file (and weight setting) for a font field at a weight and slant
  function pick(font, weight, italic){
    if (!font || typeof font !== 'object' || !font.src) return null;
    if (font.src === 'single'){
      var s = SINGLE_BY[font.id];
      if (!s) return null;
      return {key: 's:' + s.id, kind: 'svgfont', label: s.name, bundled: !!BUILTIN[s.id],
              urls: ['https://raw.githubusercontent.com/techninja/hersheytextjs/' + HERSHEY + '/svg_fonts/' + s.file + '.svg',
                     'https://cdn.jsdelivr.net/npm/hersheytext@2.0.0/svg_fonts/' + s.file + '.svg']};
    }
    if (font.src === 'own')
      return {key: 'o:' + font.key, kind: 'sfnt', label: font.name || 'your font', urls: [], own: true};
    if (font.src !== 'google') return null;
    var fs = files(font.f);
    if (!fs.length) return null;
    var want = italic ? 1 : 0, w = +weight || 400;
    var slant = fs.filter(function(f){ return +f.italic === want; });
    if (!slant.length) slant = fs;
    var best = slant[0];
    slant.forEach(function(f){
      if (f.variable && !best.variable) best = f;
      else if (!best.variable && Math.abs(f.weight - w) < Math.abs(best.weight - w)) best = f;
    });
    var dir = ({o: 'ofl', a: 'apache', u: 'ufl'})[font.l || 'o'] + '/' + (font.d || String(font.n).toLowerCase().replace(/[^a-z0-9]/g, ''));
    var out = {key: 'g:' + dir + '/' + best.file, kind: 'sfnt', label: font.n + (best.variable ? '' : ' ' + best.weight + (best.italic ? ' italic' : '')),
               file: best.file, italicFound: best.italic === !!italic,
               urls: ['https://raw.githubusercontent.com/google/fonts/' + GOOGLE + '/' + dir + '/' + enc(best.file),
                      'https://cdn.jsdelivr.net/gh/google/fonts@' + GOOGLE + '/' + dir + '/' + enc(best.file)]};
    if (best.variable){
      var r = font.w || [100, 900];
      out.wght = Math.max(r[0], Math.min(r[1], w));
    } else out.weightFound = best.weight;
    return out;
  }
  // every font a job's steps need: [{key, kind, urls, label, ...}]; outline: needs HarfBuzz
  function needs(job){
    var out = [], seen = {}, outline = false;
    (job && job.steps || []).forEach(function(s){
      if (s.enabled === false) return;
      var p = s.params || {};
      if (!p.font || typeof p.font !== 'object' || !p.font.src) return;
      if (p.source && p.source !== 'lettering' && s.op !== 'text.lettering') return;
      var k = pick(p.font, p.fontWeight, p.italic);
      if (!k) return;
      if (k.kind === 'sfnt') outline = true;
      if (!seen[k.key]){ seen[k.key] = 1; out.push(k); }
    });
    return {fonts: out, outline: outline};
  }

  // ---- font data ----
  function put(key, bytes){
    if (/^s:/.test(key) && typeof bytes === 'string') data[key] = parseSvgFont(bytes);
    else data[key] = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    delete faces[key];
  }
  function has(key){ return !!(data[key] || (/^s:/.test(key) && BUILTIN[key.slice(2)])); }
  function nodeFile(key){
    if (!nodeFs) return null;
    var dir = (typeof process !== 'undefined' && process.env && process.env.CHEESESHOP_FONTS) || '';
    if (!dir) return null;
    var name = key.slice(key.lastIndexOf('/') + 1).replace(/^[a-z]:/, '');
    if (/^s:/.test(key)) name = (SINGLE_BY[key.slice(2)] || {}).file + '.svg';
    var p = nodePath.join(dir, name);
    if (!nodeFs.existsSync(p)) return null;
    return /\.svg$/.test(p) ? nodeFs.readFileSync(p, 'utf8') : new Uint8Array(nodeFs.readFileSync(p));
  }
  function get(key){
    if (data[key]) return data[key];
    if (/^s:/.test(key) && BUILTIN[key.slice(2)]){ data[key] = parseSvgFont(BUILTIN[key.slice(2)]); return data[key]; }
    var f = nodeFile(key);
    if (f){ put(key, f); return data[key]; }
    return null;
  }

  // ---- single-line fonts: SVG fonts with stroked glyphs (d paths in font units, Y up) ----
  function attrs(s){
    var o = {}, re = /([\w:-]+)\s*=\s*"([^"]*)"/g, m;
    while ((m = re.exec(s))) o[m[1]] = m[2];
    return o;
  }
  function unent(s){
    return s.replace(/&#x([0-9a-f]+);/gi, function(_, h){ return String.fromCodePoint(parseInt(h, 16)); })
            .replace(/&#(\d+);/g, function(_, d){ return String.fromCodePoint(+d); })
            .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  }
  function parseSvgFont(text){
    var font = attrs((/<font\s([^>]*)>/.exec(text) || ['', ''])[1]);
    var face = attrs((/<font-face\s([^>]*)\/?>/.exec(text) || ['', ''])[1]);
    var dflt = +font['horiz-adv-x'] || 500, glyphs = {}, re = /<glyph\s([^>]*?)\/?>/g, m;
    while ((m = re.exec(text))){
      var a = attrs(m[1]);
      if (a.unicode === undefined) continue;
      var u = unent(a.unicode);
      glyphs[u] = {adv: a['horiz-adv-x'] !== undefined ? +a['horiz-adv-x'] : dflt, d: a.d || ''};
    }
    if (!Object.keys(glyphs).length) throw new Error('not a single-line (SVG) font: no glyphs in it');
    return {single: true, name: face['font-family'] || font.id || 'font', upem: +face['units-per-em'] || 1000,
            ascent: +face.ascent || 800, descent: +face.descent || -200, glyphs: glyphs};
  }

  // ---- HarfBuzz ----
  function setHB(mod){ hb = mod; }
  function hbReady(){ return !!hb; }
  function loadHB(){   // browser: the ES module from the CDN (it fetches its .wasm beside it)
    if (hb) return Promise.resolve(hb);
    return import(HB_URL).then(function(m){ hb = m; return m; });
  }
  // a HarfBuzz font for a key, with variations like {wght: 700}
  function hbFont(key, vars){
    if (!hb) throw new Error('the shaping library (HarfBuzz) is not loaded: connect to the internet once so the page can fetch it');
    var bytes = get(key);
    if (!bytes && /^o:/.test(key)) throw new Error('your font file is not in this browser any more: load it again (Font, Your fonts)');
    if (!bytes) throw new Error('font not loaded: ' + key.replace(/^[a-z]:/, '') + ' (connect to the internet once so it can be fetched)');
    var f = faces[key];
    if (!f){
      var ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      var blob = new hb.Blob(ab), face = new hb.Face(blob, 0);
      if (!face.upem) throw new Error('not a font file this page can read (TTF or OTF)');
      f = faces[key] = {blob: blob, face: face, fonts: {}};
    }
    var vk = JSON.stringify(vars || {});
    if (!f.fonts[vk]){
      var font = new hb.Font(f.face);
      var axes = f.face.getAxisInfos(), vs = [];
      Object.keys(vars || {}).forEach(function(t){
        if (axes[t]) vs.push(new hb.Variation(t, Math.max(axes[t].min, Math.min(axes[t].max, vars[t]))));
      });
      if (vs.length) font.setVariations(vs);
      f.fonts[vk] = font;
    }
    return {hb: hb, face: f.face, font: f.fonts[vk]};
  }

  // Node (tests): fs for the font folder in CHEESESHOP_FONTS; the runner loads HarfBuzz from
  // the harfbuzzjs module named in CHEESESHOP_HB and hands it over with setHB
  function nodeInit(req){ nodeFs = req('fs'); nodePath = req('path'); }

  var BUILTIN = {};   // id -> SVG font text, filled in by the build (tools/mk_fontlib.py)
  return {SINGLE: SINGLE, LIC: LIC, GOOGLE: GOOGLE, HB_URL: HB_URL, files: files, pick: pick, needs: needs,
          put: put, has: has, get: get, parseSvgFont: parseSvgFont, setHB: setHB, hbReady: hbReady, loadHB: loadHB,
          hbFont: hbFont, nodeInit: nodeInit, builtin: function(id, text){ BUILTIN[id] = text; },
          isBuiltin: function(id){ return !!BUILTIN[id]; }};
})();
