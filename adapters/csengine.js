// ---- CSEngine: the JavaScript generators bundled with Cheese Shop ----
// Each engine takes a plain params object and returns {files:[{name, text}], errors, warnings,
// notes}. Python ops call CSEngine.run(name, json) (Pyodide in the page, Node in the CLI) and
// turn the G-code of the file they need into toolpath moves. Results are cached, so editing
// another step doesn't recompute a heavy engine.
var CSEngine = (function(){
  var engines = {}, cache = {}, order = [], MAX_CACHE = 12;
  function add(name, fn){ engines[name] = fn; }
  var meta = {};   // lists an op shows in its form (phones, patterns), read by Python at start-up
  function run(name, json){
    if (name === '__meta__') return JSON.stringify(meta[JSON.parse(json).of] || null);
    var key = name + '|' + json;
    if (cache[key] !== undefined) return cache[key];
    var out;
    try {
      if (!engines[name]) throw new Error('engine "' + name + '" is not loaded');
      var r = engines[name](JSON.parse(json)) || {};
      out = JSON.stringify({ok: !(r.errors && r.errors.length), files: r.files || [], errors: r.errors || [],
                            warnings: r.warnings || [], notes: r.notes || ''});
    } catch (e) {
      out = JSON.stringify({ok: false, files: [], errors: [String(e && e.message || e)], warnings: [], notes: ''});
    }
    if (!/^\{"ok":false/.test(out)){ cache[key] = out; order.push(key); }   // failures are tried again
    if (order.length > MAX_CACHE) delete cache[order.shift()];
    return out;
  }
  return {add: add, run: run, meta: meta, call: function(name, params){ return JSON.parse(run(name, JSON.stringify(params))); }};
})();
