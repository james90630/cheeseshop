// ---- Cheese Shop Lite: ask Claude (optional, online, your own API key) ----
// Used only when the offline parser isn't sure, or when you tap "Ask Claude". The key stays in this
// browser on this device and goes only to Anthropic, straight from the page. Claude never writes
// G-code here: it answers with an operation and its settings as JSON, which are checked against the
// same rules as a typed form; anything that doesn't fit is dropped and shown.
(function (C) {
  "use strict";
  var KEY = "cheeseshop.lite.claude.v1", MODEL = "claude-haiku-5-5", URL = "https://api.anthropic.com/v1/messages";
  function store() { try { return localStorage; } catch (e) { return null; } }
  function getKey() { var s = store(); return s ? s.getItem(KEY) || "" : ""; }
  function setKey(k) { var s = store(); if (!s) return; if (k) s.setItem(KEY, k.trim()); else s.removeItem(KEY); }
  function ready() { return !!getKey() && (typeof navigator === "undefined" || navigator.onLine !== false); }

  function catalog(units) {   // the ops and their settings, in the job's units, for the prompt
    return Object.keys(C.ops).map(function (id) {
      var m = C.ops[id], P = m.PARAMS;
      var fields = Object.keys(P).filter(function (k) { return !/^(place|place_x|place_y|copies_x|copies_y|copy_gap|fill|fill_mode)$/.test(k); })
        .map(function (k) {
          var s = C.inUnits(P[k], units), d = s.type;
          if (s.type === "length") d = "length in " + units;
          if (s.type === "feed") d = units + "/min (0 = the tool's)";
          if (s.options) d = "one of " + s.options.join(" | ");
          return k + " (" + (s.label || k) + "): " + d + ("default" in s ? ", default " + JSON.stringify(s["default"]) : "") +
                 (s.min != null ? ", min " + s.min : "") + (s.max != null ? ", max " + s.max : "");
        });
      return "## " + id + " - " + (m.META.title || m.META.name) + ": " + m.META.blurb + "\n" + fields.join("\n");
    }).join("\n\n");
  }
  function system(job) {
    var u = job.units || "mm";
    return "You turn a woodworker's CNC request into settings for Cheese Shop Lite. You never write G-code.\n" +
      "Reply with JSON only, no other text: {\"steps\": [ ... ]}. Each step is either\n" +
      "{\"op\": \"<operation id>\", \"params\": {<only settings the request gives or clearly implies>}, \"note\": \"<one short line: what you assumed>\"}\n" +
      "or {\"machine\": \"<machine id>\", \"note\": \"...\"} when the request sets up a machine.\n" +
      "Positions are from the stock's front-left corner, Z0 on the stock top. The job is in " + u + ". Points are \"x,y; x,y\".\n" +
      "Leave out anything not stated; never invent sizes. If the request is not a CNC job, reply {\"steps\": []}.\n" +
      "Stock: " + (job.stock_w ? job.stock_w + " x " + job.stock_d + " x " + job.stock_t + " " + u : "not set") + ".\n\n" +
      "Machines: " + C.machines.load().all.map(function (m) { return m.id + " (" + m.name + ")"; }).join(", ") + "\n\n" +
      "# Operations\n" + catalog(u);
  }

  // Claude's answer, checked: only known ops, only known settings, each one valid on its own
  function check(answer, job) {
    var out = [];
    (answer && answer.steps || []).forEach(function (s) {
      if (s.machine) {
        var m = C.machines.load().all.filter(function (x) { return x.id === s.machine; })[0];
        if (m) out.push({kind: "machine", machine: m.id, name: m.name, params: {}, from: [], notes: s.note ? [String(s.note)] : [], by: "claude"});
        return;
      }
      var mod = C.ops[s.op];
      if (!mod) return;
      var p = {}, from = [], dropped = [];
      Object.keys(s.params || {}).forEach(function (k) {
        if (!mod.PARAMS[k]) { dropped.push(k); return; }
        var one = {}; one[k] = s.params[k];
        try { var v = C.validate((function () { var o = {}; o[k] = mod.PARAMS[k]; return o; })(), one, job.units || "mm"); p[k] = v[k] instanceof Array ? s.params[k] : v[k]; from.push(k); }
        catch (e) { dropped.push(k + " (" + e.message + ")"); }
      });
      var notes = s.note ? [String(s.note).slice(0, 200)] : [];
      if (dropped.length) notes.push("left out what didn't fit: " + dropped.join(", "));
      out.push({kind: "op", op: mod.META.id, params: p, from: from, notes: notes, choices: [], sure: true, by: "claude"});
    });
    return out;
  }

  function ask(text, job) {
    var key = getKey();
    if (!key) return Promise.reject(new Error("add your Anthropic API key in Settings first"));
    return fetch(URL, {
      method: "POST",
      headers: {"content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01",
                "anthropic-dangerous-direct-browser-access": "true"},
      body: JSON.stringify({model: MODEL, max_tokens: 800, system: system(job), messages: [{role: "user", content: String(text).slice(0, 2000)}]})
    }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok) throw new Error((j && j.error && j.error.message) || ("Anthropic answered " + r.status));
        var txt = (j.content || []).filter(function (b) { return b.type === "text"; }).map(function (b) { return b.text; }).join("");
        var m = /\{[\s\S]*\}/.exec(txt);
        if (!m) throw new Error("Claude's answer had no settings in it");
        var parsed;
        try { parsed = JSON.parse(m[0]); } catch (e) { throw new Error("Claude's answer wasn't readable"); }
        return check(parsed, job);
      });
    });
  }

  C.ask = {ask: ask, ready: ready, getKey: getKey, setKey: setKey, check: check, system: system, MODEL: MODEL};
})(CSL);
