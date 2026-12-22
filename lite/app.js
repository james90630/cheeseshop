// ---- Cheese Shop Lite: the page ----
(function (C) {
  "use strict";
  var $ = function (s) { return document.querySelector(s); };
  var JOB_KEY = "cheeseshop.lite.job.v1", FULL_KEY = "cheeseshop.job.v1", IN = 25.4;
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]; }); };
  var view = "top", result = null, drafts = [], dseq = 0, runTimer = null, scanState = null;

  // ------------------------------------------------------------ the job
  function bit(units, kind, d) {
    var k = units === "mm" ? 1 : 1 / IN;
    return {name: kind === "drill" ? "Drill" : kind === "ball" ? "Ball nose" : kind === "vbit" ? "V-bit" : "End mill", type: kind,
            diameter: d, rpm: 18000, feed: C.pyRound(1000 * k, 2), plunge: C.pyRound(300 * k, 2), angle: kind === "vbit" ? 90 : 0};
  }
  function blank() {
    var j = {name: "", steps: [], tools: {}, stock_w: 0, stock_d: 0, stock_t: 0, spinup: 2};
    C.machines.apply(j, C.machines.byId("sim"));
    j.tools["1"] = bit(j.units, "flat", j.units === "mm" ? 6.35 : 0.25);
    return j;
  }
  var job = (function () { try { var j = JSON.parse(localStorage.getItem(JOB_KEY) || "null"); return j && j.tools && Array.isArray(j.steps) ? j : blank(); } catch (e) { return blank(); } })();
  function save() { try { localStorage.setItem(JOB_KEY, JSON.stringify(job)); } catch (e) { /* storage off: the job lives for this visit */ } }
  function machine() { return C.machines.byId(job.machine_id || "sim"); }
  function U() { return job.units === "mm" ? "mm" : "in"; }

  // units change with the machine: every length and feed in the job follows
  function convert(to) {
    var from = job.units; if (from === to) return;
    var k = to === "mm" ? IN : 1 / IN, r = function (v) { return C.pyRound(v * k, to === "mm" ? 3 : 4); };
    ["stock_w", "stock_d", "stock_t"].forEach(function (f) { if (+job[f]) job[f] = r(+job[f]); });
    Object.keys(job.tools).forEach(function (n) { var t = job.tools[n]; t.diameter = r(+t.diameter); t.feed = C.pyRound(+t.feed * k, 2); t.plunge = C.pyRound(+t.plunge * k, 2); });
    job.steps.forEach(function (s) {
      var P = (C.ops[s.op] || {}).PARAMS || {};
      Object.keys(s.params || {}).forEach(function (key) {
        var sp = P[key], v = s.params[key];
        if (!sp || sp.mm_only || v === "" || v === null || v === undefined) return;
        if ((sp.type === "length" || sp.type === "feed") && !isNaN(+v)) s.params[key] = r(+v);
        if (sp.type === "points") s.params[key] = String(v).replace(/-?\d*\.?\d+/g, function (x) { return String(r(+x)); });
      });
    });
    job.units = to;
  }
  function useMachine(p) {
    job.machine_picked = true;
    convert(p.units);
    C.machines.apply(job, p);
    save(); render(); run();
  }

  // ------------------------------------------------------------ asking
  var EXAMPLES = ["Set up my Shapeoko 4 XXL", "Make a box 8 x 6 x 4 inch, 1/2 plywood", "Drill 4 holes 1/4 inch through, 1 inch in from the corners",
                  "Pocket 60 x 40 x 5 mm, centred", "Flatten the board 0.5 mm"];
  function askState(t) { $("#askState").textContent = t || ("Offline parser" + (C.ask.getKey() ? " · Claude: " + (C.ask.ready() ? "on when unsure" : "offline") : " · Claude: off (Settings)")); }
  function go(text) {
    text = (text || $("#ask").value).trim();
    if (!text) return;
    var parsed = C.say.parse(text, job);
    var unsure = !parsed.length || parsed.some(function (r) { return r.kind === "unsure" || (r.kind === "op" && !r.sure); });
    if (unsure && C.ask.ready()) {
      askState("Asking Claude…");
      $("#go").disabled = true;
      C.ask.ask(text, job).then(function (rs) {
        $("#go").disabled = false; askState();
        if (rs.length) show(rs, text); else show(parsed, text);
      }, function (e) {
        var m = String(e && e.message || e), why = /fetch|network|load failed|NetworkError/i.test(m) ? "can't be reached from here (no internet, or this page blocks it)"
          : /api.key|authentication|401|invalid x-api-key/i.test(m) ? "didn't accept the API key: check it in Settings" : "answered with an error (" + m + ")";
        $("#go").disabled = false; askState("Claude " + why + ". I used the offline reader instead."); show(parsed, text);
      });
    } else show(parsed, text);
  }
  function show(items, text) {
    items.forEach(function (r) { r.id = ++dseq; r.text = r.text || text; drafts.push(r); });
    renderDrafts();
    $("#ask").value = "";
    var d = $("#drafts").lastElementChild;
    if (d) d.scrollIntoView({behavior: "smooth", block: "start"});
  }

  // ------------------------------------------------------------ forms
  function visible(spec, vals) {
    if (!spec.when) return true;
    return Object.keys(spec.when).every(function (k) { return spec.when[k].indexOf(vals[k]) >= 0; });
  }
  function shown(v) { return Array.isArray(v) ? v.map(function (p) { return p.join(","); }).join("; ") : v; }
  function fieldHTML(key, spec, v, words) {
    var s = C.inUnits(spec, job.units), id = "f" + Math.random().toString(36).slice(2), cls = "f" + (words ? " words" : "");
    var unit = {length: U(), feed: U() + "/min", rpm: "rpm", percent: "%", angle: "°", time: "s"}[s.type] || "";
    if (s.type === "bool") return '<div class="' + cls + ' check"><input type="checkbox" id="' + id + '" data-k="' + key + '"' + (v ? " checked" : "") + '><label for="' + id + '">' + esc(s.label || key) + '</label></div>';
    var input;
    if (s.type === "choice") input = '<select id="' + id + '" data-k="' + key + '">' + s.options.map(function (o) { return '<option' + (o === v ? " selected" : "") + ">" + esc(o) + "</option>"; }).join("") + "</select>";
    else if (s.type === "points" || s.type === "longtext") input = '<textarea id="' + id + '" data-k="' + key + '">' + esc(shown(v)) + "</textarea>";
    else input = '<input id="' + id + '" data-k="' + key + '" inputmode="decimal" value="' + esc(v) + '">';
    return '<div class="' + cls + '"' + (s.help ? ' title="' + esc(s.help) + '"' : "") + '><label for="' + id + '">' + esc(s.label || key) + "</label>" + input + (unit ? '<span class="u">' + unit + "</span>" : "") + "</div>";
  }
  function formHTML(op, params, words) {
    var mod = C.ops[op], P = mod.PARAMS, main = [], adv = [], vals = {};
    Object.keys(P).forEach(function (k) { vals[k] = k in params ? params[k] : C.inUnits(P[k], job.units)["default"]; });
    // the box sheet is the job's stock when that is set
    if (op === "box.panels") { if (!("stockW" in params) && +job.stock_w) vals.stockW = +job.stock_w; if (!("stockH" in params) && +job.stock_d) vals.stockH = +job.stock_d; }
    Object.keys(P).forEach(function (k) {
      if (!visible(P[k], vals)) return;
      var h = fieldHTML(k, P[k], vals[k], words.indexOf(k) >= 0);
      (P[k].adv && words.indexOf(k) < 0 ? adv : main).push(h);
    });
    return '<div class="fields">' + main.join("") + "</div>" + (adv.length ? '<details><summary>More settings (' + adv.length + ')</summary><div class="fields">' + adv.join("") + "</div></details>" : "");
  }
  function readForm(box, op) {
    var P = C.ops[op].PARAMS, out = {};
    box.querySelectorAll("[data-k]").forEach(function (el) {
      var k = el.dataset.k, s = P[k];
      if (!s) return;
      if (s.type === "bool") out[k] = el.checked;
      else if (s.type === "choice" || s.type === "points" || s.type === "text" || s.type === "longtext") out[k] = el.value;
      else out[k] = el.value === "" ? "" : (isNaN(+el.value) ? el.value : +el.value);
    });
    return out;
  }
  function toolOptions(sel) {
    return Object.keys(job.tools).map(function (n) { var t = job.tools[n]; return '<option value="' + n + '"' + (+n === +sel ? " selected" : "") + ">T" + n + " " + esc(t.name) + " " + C.pyG(+t.diameter) + " " + U() + "</option>"; }).join("");
  }
  function pickTool(r) {   // the bit a request needs: one that's there, or a new one
    var want = r.tool, ok = C.BITS[r.op] || ["flat"];
    var keys = Object.keys(job.tools), same = function (t) { return Math.abs(+t.diameter - want.diameter) < 1e-6; };
    // a bit of the type asked for comes first; any bit the op can use, only when no type was asked for
    var n = want ? keys.filter(function (k) { var t = job.tools[k]; return t.type === want.type && same(t); })[0]
                 : keys.filter(function (k) { return ok.indexOf(job.tools[k].type) >= 0; })[0];
    if (n) return +n;
    if (!want) return +Object.keys(job.tools)[0];
    var next = Math.max.apply(null, Object.keys(job.tools).map(Number)) + 1;
    r.newTool = {n: next, t: bit(job.units, want.type, want.diameter)};
    return next;
  }

  // ------------------------------------------------------------ the cards the words make
  function renderDrafts() {
    var box = $("#drafts");
    box.innerHTML = drafts.map(function (r) {
      if (r.kind === "machine") {
        var m = C.machines.byId(r.machine), p = Object.assign({}, m, r.params || {});
        return '<section class="card" data-d="' + r.id + '"><div class="read">I read "' + esc(r.text) + '" as</div><div class="op">Machine: ' + esc(m.name) + "</div>" +
          '<ul><li>Output: ' + esc(C.POSTS[p.post].label) + "</li><li>Work area: " + area(p) + "</li><li>Units: " + (p.units === "mm" ? "millimetres" : "inches") + "</li>" +
          "<li>Spindle: " + (p.spindle === "router" ? "router, speed set by hand on its dial" : p.spindle === "vfd" ? "VFD spindle, " + p.rpm[1] + " rpm max" : "spindle, " + p.rpm[1] + " rpm max") + "</li>" +
          (p.check.length ? "<li>Check on your machine: " + esc(p.check.join(", ")) + "</li>" : "") +
          (r.notes || []).map(function (n) { return "<li>" + esc(n) + "</li>"; }).join("") + "</ul>" +
          '<div class="row"><button class="btn primary" data-a="usem">Use this machine</button><button class="btn ghost" data-a="editm">Edit</button><button class="btn ghost" data-a="drop">Not this</button></div></section>';
      }
      if (r.kind === "unsure") {
        return '<section class="card" data-d="' + r.id + '"><div class="read">"' + esc(r.text) + '"</div>' +
          "<div>I'm not sure what to make from that. Lite does these jobs: pick one and I'll open its form, or say it another way.</div>" +
          '<div class="chips">' + Object.keys(C.ops).map(function (o) { return '<button class="chip" data-a="pick" data-op="' + o + '">' + esc(C.ops[o].META.title || C.ops[o].META.name) + "</button>"; }).join("") + "</div>" +
          '<div class="hint">Words it knows: box, drill, holes, bolt circle, pocket, counterbore, cut out, slot, arc, flatten. Give sizes with units, like "60 x 40 mm, 5 deep".</div>' +
          (C.ask.getKey() ? "" : '<div class="hint">Claude can read harder requests: add your API key in Settings (needs internet).</div>') +
          '<div class="row"><button class="btn" data-a="retype">Say it another way</button><button class="btn ghost" data-a="full">Bigger jobs: full Cheese Shop</button><button class="btn ghost" data-a="drop">Close</button></div></section>';
      }
      var mod = C.ops[r.op], tn = r.toolN || (r.toolN = pickTool(r));
      var stockLine = r.stock && (r.stock.w || r.stock.t) ? "<li>Stock: " + [r.stock.w, r.stock.d, r.stock.t].filter(function (x) { return x; }).join(" x ") + " " + U() + " (from your words)</li>" : "";
      return '<section class="card" data-d="' + r.id + '"><div class="read">I read "' + esc(r.text) + '" as' + (r.by === "claude" ? " (Claude)" : "") + '</div><div class="op">' + esc(mod.META.title || mod.META.name) + "</div>" +
        '<ul><li>' + r.from.length + " setting" + (r.from.length === 1 ? "" : "s") + " from your words, the rest are defaults: check them.</li>" + stockLine +
        (r.newTool ? "<li>Adds T" + r.newTool.n + ": " + esc(r.newTool.t.name) + " " + C.pyG(r.newTool.t.diameter) + " " + U() + "</li>" : "") +
        (r.notes || []).map(function (n) { return "<li>" + esc(n) + "</li>"; }).join("") + "</ul>" +
        (r.choices && r.choices.length > 1 ? '<div class="chips">' + r.choices.map(function (o) { return '<button class="chip" data-a="pick" data-op="' + o + '"' + (o === r.op ? ' style="border-color:var(--gold)"' : "") + ">" + esc(C.ops[o].META.title || C.ops[o].META.name) + "</button>"; }).join("") + "</div>" : "") +
        '<div class="f" style="max-width:280px"><label>Bit</label><select data-tool>' + toolOptions(tn) + (r.newTool ? '<option value="' + r.newTool.n + '" selected>T' + r.newTool.n + " (new) " + esc(r.newTool.t.name) + " " + C.pyG(r.newTool.t.diameter) + " " + U() + "</option>" : "") + "</select></div>" +
        (r.err ? '<div class="problem"><div class="err">' + esc(r.err) + '</div><div class="row">' + cardFixes(r) + "</div></div>" : "") +
        '<div data-form>' + formHTML(r.op, r.params, r.from) + "</div>" +
        '<div class="row"><button class="btn primary" data-a="add">' + (r.edit ? "Save step" : "Add to job") + '</button><button class="btn ghost" data-a="drop">Cancel</button></div></section>';
    }).join("");
    drafts.forEach(function (r) {
      if (!r.err || r.kind !== "op") return;
      var k = badKey(r), el = k && box.querySelector('[data-d="' + r.id + '"] [data-k="' + k + '"]');
      if (el) { el.closest(".f").classList.add("bad"); var dt = el.closest("details"); if (dt) dt.open = true; }
    });
    guide();
  }
  function badKey(r) {   // the setting an error is about: from its fix, or the label it starts with
    if (r.errFix && r.errFix.set) return Object.keys(r.errFix.set)[0];
    var P = C.ops[r.op].PARAMS, m = String(r.err || "");
    return Object.keys(P).filter(function (k) { var l = P[k].label || k; return m.indexOf(l + ":") === 0 || m.indexOf(l + " ") === 0; })[0] || null;
  }
  function cardFixes(r) {
    var out = [], set = r.errFix && r.errFix.set, under = r.errFix && r.errFix.bit_under;
    if (under) {
      var b = smallerBit(+under);
      if (b) out.push(fixBtn("Use a " + C.pyG(b.d) + " " + U() + " bit" + (b.add ? " (adds T" + b.n + ")" : " (T" + b.n + ")"), function () {
        if (b.add) job.tools[String(b.n)] = bit(job.units, "flat", b.d);
        var c = document.querySelector('[data-d="' + r.id + '"] [data-form]'); if (c) r.params = readForm(c, r.op);
        r.toolN = b.n; r.newTool = null; r.err = r.errFix = null; save(); render(); renderDrafts(); return "stay";
      }, true));
    }
    if (r.errFix && r.errFix["goto"] === "stock") out.push(fixBtn("Set the stock size", function () { focusStock(); return "stay"; }, true));
    if (set) Object.keys(set).forEach(function (k) {
      out.push(fixBtn("Use " + shownVal(set[k]) + " for " + labelOf(r.op, k).toLowerCase(), function () { r.params[k] = set[k]; r.err = r.errFix = null; renderDrafts(); return "stay"; }, true));
    });
    var k = badKey(r);
    if (k && !set && !under) {
      var d = C.inUnits(C.ops[r.op].PARAMS[k], job.units)["default"];
      if (d !== undefined && d !== "") out.push(fixBtn("Put back the default (" + shownVal(d) + ")", function () { r.params[k] = d; r.err = r.errFix = null; renderDrafts(); return "stay"; }, true));
    }
    out.push(fixBtn("Show me the setting", function () {
      var el = document.querySelector('[data-d="' + r.id + '"] .f.bad input, [data-d="' + r.id + '"] .f.bad select, [data-d="' + r.id + '"] .f.bad textarea');
      if (el) { var dt = el.closest("details"); if (dt) dt.open = true; el.scrollIntoView({behavior: "smooth", block: "center"}); el.focus(); }
      return "stay";
    }));
    return out.join("");
  }
  function area(p) {
    var k = p.units === "mm" ? 1 : 1 / IN, u = p.units === "mm" ? " mm" : " in";
    return p.area.filter(function (a) { return a; }).map(function (a) { return C.pyG(C.pyRound(a * k, 2)); }).join(" x ") + u;
  }
  $("#drafts").addEventListener("click", function (e) {
    var b = e.target.closest("[data-a]"), card = e.target.closest("[data-d]");
    if (!b || !card) return;
    var r = drafts.filter(function (d) { return d.id === +card.dataset.d; })[0], a = b.dataset.a;
    if (!r) return;
    if (a === "drop") drafts = drafts.filter(function (d) { return d !== r; });
    else if (a === "retype") { $("#ask").value = r.text; $("#ask").focus(); $("#ask").select(); drafts = drafts.filter(function (d) { return d !== r; }); }
    else if (a === "full") { openFull(); return; }
    else if (a === "pick") { var keep = r.kind === "op" ? r.choices : null; r.kind = "op"; r.op = b.dataset.op; r.params = r.op === (r.was || r.op) ? r.params || {} : {}; r.from = r.from || []; r.notes = r.notes || []; r.choices = keep || []; r.toolN = null; r.newTool = null; }
    else if (a === "usem") {
      var m = C.machines.byId(r.machine), p = Object.assign({}, m, r.params || {});
      if (Object.keys(r.params || {}).length) {   // changed from the preset: kept as the person's own
        p = Object.assign(JSON.parse(JSON.stringify(m)), r.params, {id: "own-" + Date.now().toString(36), name: m.name + " (mine)", preset: false});
        if (p.area && p.area[2] == null) p.area[2] = m.area[2];
        var st = C.machines.load(); st.own.unshift(p); C.machines.save(st.own);
      }
      drafts = drafts.filter(function (d) { return d !== r; });
      useMachine(p); toast("Using " + p.name);
    } else if (a === "editm") { openMachine(r.machine); return; }
    else if (a === "add") {
      var form = card.querySelector("[data-form]"), params = readForm(form, r.op), tn = +card.querySelector("[data-tool]").value;
      try { C.validate(C.ops[r.op].PARAMS, params, job.units); }
      catch (err) {   // stay on the card: say what's wrong, mark the setting, offer the fix
        r.params = params; r.toolN = tn; r.err = err.message; r.errFix = err.fix || null;
        renderDrafts(); var pb = card.parentNode && $('[data-d="' + r.id + '"] .problem'); if (pb) pb.scrollIntoView({behavior: "smooth", block: "center"});
        return;
      }
      if (r.newTool && tn === r.newTool.n) job.tools[String(tn)] = r.newTool.t;
      if (r.stock) {
        if (r.stock.w) job.stock_w = r.stock.w;
        if (r.stock.d) job.stock_d = r.stock.d;
        if (r.stock.t) job.stock_t = r.stock.t;
      }
      var step = {id: r.edit || ("s" + Date.now().toString(36) + dseq), op: r.op, tool: tn, enabled: true, params: params};
      if (r.edit) job.steps = job.steps.map(function (s) { return s.id === r.edit ? Object.assign(s, step) : s; });
      else job.steps.push(step);
      drafts = drafts.filter(function (d) { return d !== r; });
      // try it now: if this step can't be cut, keep its card open with the reason and the fixes
      var at = job.steps.map(function (s) { return s.id; }).indexOf(step.id), test = null;
      try { test = C.runJob(job, job.post || "grbl"); } catch (err) { test = null; }
      var mine = test && test.ok ? test.step_errors.filter(function (x) { return x.step === at + 1; })[0] : null;
      save(); render(); run();
      if (mine) { toast("Added, but step " + (at + 1) + " needs a fix"); editStep(at, plain(mine.error), mine.fix); return; }
    }
    renderDrafts();
  });
  $("#drafts").addEventListener("change", function (e) {   // a choice can show or hide other fields
    var card = e.target.closest("[data-d]"); if (!card || !e.target.dataset.k) return;
    var r = drafts.filter(function (d) { return d.id === +card.dataset.d; })[0]; if (!r || r.kind !== "op") return;
    r.params = readForm(card.querySelector("[data-form]"), r.op);
    if (r.from.indexOf(e.target.dataset.k) >= 0) r.from = r.from.filter(function (k) { return k !== e.target.dataset.k; });
    if (e.target.tagName === "SELECT" || e.target.type === "checkbox") { card.querySelector("[data-form]").innerHTML = formHTML(r.op, r.params, r.from); }
  });

  // ------------------------------------------------------------ stock, bits, steps
  function render() {
    $("#ver").textContent = "engine " + C.VERSION;
    $("#machineBtn").textContent = machine().name + " · " + U();
    var sf = [["stock_w", "Width (X)"], ["stock_d", "Depth (Y)"], ["stock_t", "Thickness"]];
    $("#stock").innerHTML = sf.map(function (f) { return '<div class="f"><label>' + f[1] + '</label><input inputmode="decimal" data-s="' + f[0] + '" value="' + (+job[f[0]] || "") + '" placeholder="0"><span class="u">' + U() + "</span></div>"; }).join("");
    $("#zeroTxt").textContent = (job.zero || "front-left").replace("-", " ") + " corner";
    $("#tools").innerHTML = Object.keys(job.tools).map(function (n) {
      var t = job.tools[n];
      return '<div class="step" data-t="' + n + '"><div class="n"><b>T' + n + "</b> " + '<select data-tf="type">' + ["flat", "ball", "vbit", "drill"].map(function (k) { return "<option" + (k === t.type ? " selected" : "") + ">" + k + "</option>"; }).join("") +
        '</select> <input data-tf="diameter" inputmode="decimal" value="' + t.diameter + '" style="width:70px;background:transparent;border:0;border-bottom:1px solid var(--line)"> ' + U() +
        ' <input data-tf="rpm" inputmode="numeric" value="' + t.rpm + '" style="width:70px;background:transparent;border:0;border-bottom:1px solid var(--line)"> rpm</div>' +
        (Object.keys(job.tools).length > 1 ? '<button class="mini" data-a="deltool" aria-label="Remove T' + n + '">&#x2715;</button>' : "") + "</div>";
    }).join("");
    var errs = {};
    (result && result.step_errors || []).forEach(function (e) { errs[e.step] = e.error; });
    $("#steps").innerHTML = job.steps.length ? job.steps.map(function (s, i) {
      var mod = C.ops[s.op], name = mod ? (mod.META.title || mod.META.name) : s.op;
      return '<div class="step' + (s.enabled === false ? " off" : "") + (errs[i + 1] ? " bad" : "") + '" data-i="' + i + '"><div class="n"><b>' + (i + 1) + ". " + esc(name) + "</b> · T" + s.tool +
        "<div>" + esc(errs[i + 1] || summary(s)) + "</div></div>" +
        '<button class="mini" data-a="edit" aria-label="Edit">&#9998;</button><button class="mini" data-a="up" aria-label="Move up">&#8593;</button>' +
        '<button class="mini" data-a="onoff" aria-label="Skip">' + (s.enabled === false ? "&#9711;" : "&#9679;") + '</button><button class="mini" data-a="del" aria-label="Delete">&#x2715;</button></div>';
    }).join("") : '<div class="hint">No steps yet. Type a request above, or add one by hand.</div>';
  }
  function summary(s) {
    var p = s.params || {}, u = U();
    var pairs = [["boxL", "boxW", "boxH"], ["width", "length"], ["diameter"], ["circle"], ["points"], ["depth"]];
    var out = [];
    pairs.forEach(function (ks) { if (ks.every(function (k) { return p[k] !== undefined && p[k] !== ""; })) out.push(ks.map(function (k) { return shown(p[k]); }).join(" x ") + (ks[0] === "points" ? "" : " " + u)); });
    if (p.through) out.push("through");
    return out.slice(0, 3).join(" · ") || "defaults";
  }
  $("#stock").addEventListener("change", function (e) { var k = e.target.dataset.s; if (!k) return; job[k] = +e.target.value || 0; save(); run(); });
  $("#tools").addEventListener("change", function (e) {
    var row = e.target.closest("[data-t]"), f = e.target.dataset.tf; if (!row || !f) return;
    var t = job.tools[row.dataset.t]; t[f] = f === "type" ? e.target.value : +e.target.value;
    if (f === "type") { t.name = bit(job.units, t.type, t.diameter).name; if (t.type === "vbit" && !t.angle) t.angle = 90; }
    save(); render(); run();
  });
  $("#tools").addEventListener("click", function (e) {
    var b = e.target.closest("[data-a=deltool]"); if (!b) return;
    var n = b.closest("[data-t]").dataset.t;
    if (job.steps.some(function (s) { return +s.tool === +n; })) { toast("T" + n + " is used by a step"); return; }
    delete job.tools[n]; save(); render(); run();
  });
  $("#addTool").addEventListener("click", function () {
    var next = Math.max.apply(null, Object.keys(job.tools).map(Number)) + 1;
    job.tools[String(next)] = bit(job.units, "flat", job.units === "mm" ? 3.175 : 0.125); save(); render();
  });
  $("#steps").addEventListener("click", function (e) {
    var b = e.target.closest("[data-a]"), row = e.target.closest("[data-i]"); if (!b || !row) return;
    var i = +row.dataset.i, s = job.steps[i];
    if (b.dataset.a === "del") job.steps.splice(i, 1);
    else if (b.dataset.a === "up" && i > 0) { job.steps.splice(i, 1); job.steps.splice(i - 1, 0, s); }
    else if (b.dataset.a === "onoff") s.enabled = s.enabled === false;
    else if (b.dataset.a === "edit") {
      drafts.push({id: ++dseq, kind: "op", op: s.op, params: JSON.parse(JSON.stringify(s.params || {})), from: [], notes: [], choices: [], text: "step " + (i + 1), edit: s.id, toolN: +s.tool});
      renderDrafts(); $("#drafts").lastElementChild.scrollIntoView({behavior: "smooth"}); return;
    }
    save(); render(); run();
  });
  function byHand() {
    $("#byHand").innerHTML = Object.keys(C.ops).map(function (o) { return '<button class="chip" data-op="' + o + '">' + esc(C.ops[o].META.title || C.ops[o].META.name) + "</button>"; }).join("");
  }
  $("#byHand").addEventListener("click", function (e) {
    var b = e.target.closest("[data-op]"); if (!b) return;
    drafts.push({id: ++dseq, kind: "op", op: b.dataset.op, params: {}, from: [], notes: [], choices: [], text: "by hand"});
    renderDrafts(); $("#drafts").lastElementChild.scrollIntoView({behavior: "smooth"});
  });

  // ------------------------------------------------------------ running the job, the preview
  function run() {
    clearTimeout(runTimer);
    runTimer = setTimeout(function () {
      scanState = null;
      result = job.steps.some(function (s) { return s.enabled !== false; }) ? C.runJob(job, job.post || "grbl") : null;
      // a card opened for a step's problem closes itself once that step is cut again
      var stillBad = (result && result.ok ? result.step_errors : []).map(function (e) { return (job.steps[e.step - 1] || {}).id; });
      var n0 = drafts.length;
      drafts = drafts.filter(function (r) { return !(r.stepErr && r.edit && result && result.ok && stillBad.indexOf(r.edit) < 0); });
      if (drafts.length !== n0) renderDrafts();
      render(); draw(); guide(); messages(); exportBox();
    }, 60);
  }
  function messages() {
    var out = [], m = machine();
    if (!result) { $("#summary").textContent = "The preview shows the job once it has a step."; $("#msgs").innerHTML = ""; return; }
    if (!result.ok) {
      $("#summary").textContent = "";
      $("#msgs").innerHTML = '<div class="problem"><div class="err">' + esc(plain(result.error)) + '</div><div class="row">' + jobFixes(result.error) + "</div></div>";
      return;
    }
    var t = result.time_s, mins = Math.max(1, Math.round(t / 60));
    $("#summary").textContent = "About " + (mins >= 60 ? Math.floor(mins / 60) + " h " + (mins % 60) + " min" : mins + " min") + " · " + result.lines + " lines · " +
      Object.keys(job.tools).filter(function (n) { return job.steps.some(function (s) { return s.enabled !== false && +s.tool === +n; }); }).length + " bit(s)";
    result.step_errors.forEach(function (e) {
      var k = e.step - 1;   // the engine counts every step, skipped ones too
      out.push('<div class="problem"><div class="err">Step ' + (k + 1) + " is left out: " + esc(plain(e.error)) + '</div><div class="row">' + stepFixes(e, k) + "</div></div>");
    });
    C.machines.check(m, job, result).concat(result.warnings).forEach(function (w) { out.push('<div class="warn">' + esc(w) + "</div>"); });
    result.notes.forEach(function (n) { out.push('<div class="hint">' + esc(n) + "</div>"); });
    $("#msgs").innerHTML = out.join("");
  }
  function draw() {
    var cv = $("#view"), dpr = window.devicePixelRatio || 1, w = cv.clientWidth || 400, h = Math.round(w * (view === "top" ? 0.72 : 0.45));
    cv.width = w * dpr; cv.height = h * dpr; cv.style.height = h + "px";
    var g = cv.getContext && cv.getContext("2d"); if (!g) return; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    var sw = +job.stock_w || 0, sd = +job.stock_d || 0, st = +job.stock_t || 0, mv = result && result.ok ? result.moves : [];
    var zx = job.zero === "centre" ? sw / 2 : /right$/.test(job.zero || "") ? sw : 0, zy = job.zero === "centre" ? sd / 2 : /^back/.test(job.zero || "") ? sd : 0;
    var b = result && result.ok && result.bounds ? result.bounds : null;
    var x0 = Math.min(-zx, b ? b.min[0] : 0), x1 = Math.max(sw - zx, b ? b.max[0] : 1), y0 = Math.min(-zy, b ? b.min[1] : 0), y1 = Math.max(sd - zy, b ? b.max[1] : 1);
    var z0 = Math.min(-st, b ? b.min[2] : -1), z1 = Math.max(0, b ? b.max[2] : 1);
    if (view === "side") { y0 = z0; y1 = z1; }
    var pad = 14, s = Math.min((w - 2 * pad) / ((x1 - x0) || 1), (h - 2 * pad) / ((y1 - y0) || 1));
    var X = function (x) { return pad + (x - x0) * s; }, Y = function (y) { return h - pad - (y - y0) * s; };
    g.fillStyle = "rgba(212,168,74,.07)"; g.strokeStyle = "#5c4a24"; g.lineWidth = 1;
    if (view === "top" && sw && sd) { g.fillRect(X(-zx), Y(sd - zy), sw * s, sd * s); g.strokeRect(X(-zx), Y(sd - zy), sw * s, sd * s); }
    if (view === "side") { g.fillRect(X(x0), Y(0), (x1 - x0) * s, (st || 0) * s); g.beginPath(); g.moveTo(X(x0), Y(0)); g.lineTo(X(x1), Y(0)); g.stroke(); }
    var px = null, py = null, pz = null;
    mv.forEach(function (m) {
      if (m.kind !== "rapid" && m.kind !== "feed" && m.kind !== "arc") return;
      var nx = m.x == null ? px : m.x, ny = m.y == null ? py : m.y, nz = m.z == null ? pz : m.z;
      if (px !== null && py !== null && pz !== null && nx !== null && ny !== null && nz !== null) {
        var A = view === "top" ? [px, py] : [px, pz], B = view === "top" ? [nx, ny] : [nx, nz];
        g.beginPath();
        if (m.kind === "rapid") { g.setLineDash([3, 4]); g.strokeStyle = nz < 0 || pz < 0 ? "#ec4f54" : "rgba(168,149,122,.45)"; g.lineWidth = 1; }
        else { g.setLineDash([]); g.strokeStyle = "#f0cf7a"; g.lineWidth = Math.max(1, Math.min(3, s * 0.4)); }
        if (m.kind === "arc" && view === "top") {
          var cx = px + m.i, cy = py + m.j, r = C.hypot(m.i, m.j), a0 = Math.atan2(py - cy, px - cx), a1 = Math.atan2(ny - cy, nx - cx);
          if (Math.abs(a0 - a1) < 1e-9 && Math.abs(px - nx) < 1e-9 && Math.abs(py - ny) < 1e-9) a1 = a0 + (m.cw ? -2 : 2) * Math.PI;
          g.arc(X(cx), Y(cy), r * s, -a0, -a1, !m.cw);
        } else { g.moveTo(X(A[0]), Y(A[1])); g.lineTo(X(B[0]), Y(B[1])); }
        g.stroke();
      }
      px = nx; py = ny; pz = nz;
    });
    g.setLineDash([]);
    g.fillStyle = "#a8957a"; g.font = "11px system-ui";
    g.fillText(view === "top" ? "X →  Y ↑   gold: cuts  ·  dashed: moves in the air  ·  red: a move in the wood" : "side: X →  Z ↑", pad, 12);
  }
  document.querySelectorAll(".tab").forEach(function (t) { t.addEventListener("click", function () { document.querySelectorAll(".tab").forEach(function (x) { x.classList.toggle("on", x === t); }); view = t.dataset.v; draw(); }); });
  window.addEventListener("resize", function () { draw(); });

  // ------------------------------------------------------------ export: the scanner checks every file
  function scan() {
    if (scanState || !result || !result.ok) return scanState;
    var issues = null;
    try {
      var r = GScan.scan(result.gcode, {post: job.post || "grbl", z0: "top", stock_t: +job.stock_t || 0,
                                        safe_z: job.safe_z, clear: job.clearance, max_feed: job.rapid_rate || 3000, job_tools: job.tools});
      issues = (r.scan && r.scan.issues || []).filter(function (i) { return i.sev === "error" && i.n > 0; })
        .map(function (i) { return {title: i.title, n: i.n, line: i.lines && i.lines[0] ? i.lines[0][0] : null}; });
    } catch (e) { issues = null; }
    scanState = {issues: issues};
    return scanState;
  }
  function exportBox() {
    var box = $("#exportBox");
    if (!result || !result.ok) {
      box.innerHTML = '<div class="status wait">No G-code yet</div><div class="hint" style="margin-top:6px">' +
        (job.steps.length ? "Fix the problem shown under the preview and the G-code appears here." : "Add a step first: type what to make at the top, or tap an example.") + "</div>" +
        '<div class="row" style="margin-top:10px"><button class="btn ghost" data-x="loadjob">Open job</button><button class="btn ghost danger" data-x="new">New job</button></div>';
      return;
    }
    var sc = scan(), bad = sc.issues && sc.issues.length, inc = result.incomplete.length, m = machine();
    var st = sc.issues === null ? '<div class="status wait">The scanner couldn\'t check this file</div>'
      : bad || inc ? '<div class="status err">' + (inc ? inc + " step" + (inc > 1 ? "s" : "") + " left out" : "") + (inc && bad ? " · " : "") + (bad ? "Scanner: " + bad + " error" + (bad > 1 ? "s" : "") : "") + "</div>"
      : '<div class="status ok">&#10003; Scanner: no errors · ready</div>';
    var dial = m.spindle === "router" ? Object.keys(job.tools).filter(function (n) { return job.steps.some(function (s) { return s.enabled !== false && +s.tool === +n; }); })
      .map(function (n) { var d = C.machines.dialFor(m, +job.tools[n].rpm); return d ? "T" + n + ": set the router dial to " + d.dial + " (about " + d.rpm.toLocaleString() + " rpm)" : ""; }).filter(Boolean) : [];
    box.innerHTML = st + (bad ? sc.issues.map(function (i) { return '<div class="err">' + esc(i.title) + (i.line ? " (line " + i.line + ")" : "") + "</div>"; }).join("") : "") +
      dial.map(function (d) { return '<div class="warn">' + esc(d) + "</div>"; }).join("") +
      '<div class="row" style="margin:10px 0"><button class="btn primary" data-x="send">Send to machine</button><button class="btn" data-x="save">Save .nc</button><button class="btn" data-x="copy">Copy</button><button class="btn ghost" data-x="show">Show</button></div>' +
      '<div class="row"><button class="btn ghost" data-x="full">Open in full Cheese Shop</button><button class="btn ghost" data-x="savejob">Save job</button><button class="btn ghost" data-x="loadjob">Open job</button><button class="btn ghost danger" data-x="new">New job</button></div>' +
      '<div id="gshow"></div>';
  }
  function fileName() {
    var d = new Date(), p = function (n) { return (n < 10 ? "0" : "") + n; };
    var base = (job.name || (job.steps[0] && C.ops[job.steps[0].op] ? (C.ops[job.steps[0].op].META.title || C.ops[job.steps[0].op].META.name) : "job")).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    return base + "_" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "_" + p(d.getHours()) + p(d.getMinutes()) + (result.incomplete.length ? "_INCOMPLETE" : "") + ".nc";
  }
  // a yes/no question in the page itself (browser confirm boxes are blocked in some frames)
  function yesNo(text, yes, done) {
    var dlg = $("#askDlg");
    dlg.innerHTML = '<div class="dlg"><p style="white-space:pre-line">' + esc(text) + '</p><div class="row"><button class="btn primary" data-yn="y">' + esc(yes) +
      '</button><button class="btn ghost" data-yn="n">Cancel</button></div></div>';
    dlg.onclick = function (e) { var b = e.target.closest("[data-yn]"); if (!b) return; dlg.close(); if (b.dataset.yn === "y") done(); };
    dlg.showModal();
  }
  function exportOk(what, done) {
    var sc = scan(), lines = result.incomplete.map(function (e) { return "• " + e.error; }), found = (sc.issues || []).map(function (i) { return "• " + i.title + (i.line ? " (line " + i.line + ")" : ""); });
    if (!lines.length && !found.length) return done();
    yesNo((lines.length ? "This job is INCOMPLETE. These steps are NOT in the G-code:\n" + lines.join("\n") + "\n\n" : "") +
          (found.length ? "The G-code scanner found errors a machine would stop on:\n" + found.join("\n") + "\n\n" : "") + what + " anyway?", what + " anyway", done);
  }
  // inside a claude.ai page, files are saved through its downloads helper (plain links do nothing there)
  var saver = null;
  if (window.claude && typeof window.claude.use === "function") window.claude.use("downloads").then(function (d) { saver = d; }, function () {});
  function download(name, text, type) {
    if (saver) { saver.save({filename: name, data: text}).then(function () { toast("Saved " + name); }, function () { toast("Not saved: use Copy or Show"); }); return; }
    var a = document.createElement("a"), url = URL.createObjectURL(new Blob([text], {type: type}));
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }
  $("#exportBox").addEventListener("click", function (e) {
    var b = e.target.closest("[data-x]"); if (!b) return;
    var x = b.dataset.x;
    if (x === "send") { if (C.send) C.send.open("send"); }
    else if (x === "save") exportOk("Save it", function () { download(fileName(), result.gcode, "text/plain"); });
    else if (x === "copy") exportOk("Copy it", function () {
      (navigator.clipboard ? navigator.clipboard.writeText(result.gcode) : Promise.reject()).then(function () { toast("G-code copied"); }, function () { toast("Copy isn't allowed here: use Show and copy the text"); });
    }); else if (x === "show") $("#gshow").innerHTML = '<pre class="g">' + esc(result.gcode) + "</pre>";
    else if (x === "full") openFull(); else if (x === "savejob") download("cheeseshop-job.json", JSON.stringify(job, null, 1), "application/json");
    else if (x === "loadjob") pickFile(".json", function (text) {
      try { var j = JSON.parse(text); if (!j.tools || !Array.isArray(j.steps)) throw new Error(); job = j; save(); render(); run(); toast("Job opened"); }
      catch (err) { toast("That file isn't a Cheese Shop job"); }
    });
    else if (x === "new") yesNo("Start a new job? The steps here are cleared (the machine stays).", "New job", function () {
      resetJob(); save(); render(); run();
    });
  });
  // the full page sits beside lite.html on the GitHub site and in the repo folder; anywhere else
  // (a phone app's viewer, a copy saved on its own) the job goes over as a file instead
  var FULL_URL = "https://james90630.github.io/cheeseshop/cheeseshop.html";
  function openFull() {
    var beside = /github\.io$/.test(location.hostname) || location.protocol === "file:" || /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    if (beside) {
      try { localStorage.setItem(FULL_KEY, JSON.stringify(Object.assign({}, job, {name: ""}))); } catch (err) { /* the full page starts empty */ }
      location.href = "cheeseshop.html";
      return;
    }
    var dlg = $("#askDlg");
    dlg.innerHTML = '<div class="dlg"><p>The full Cheese Shop is a separate page. Save this job as a file, open the full page, then use its Import to load the file.</p>' +
      '<div class="row"><button class="btn primary" data-yn="job">1. Save the job file</button><a class="btn" style="display:inline-flex;align-items:center;text-decoration:none" href="' + FULL_URL + '" target="_blank" rel="noopener">2. Open full Cheese Shop</a>' +
      '<button class="btn ghost" data-yn="n">Close</button></div></div>';
    dlg.onclick = function (e) {
      var b = e.target.closest("[data-yn]"); if (!b) return;
      if (b.dataset.yn === "job") download("cheeseshop-job.json", JSON.stringify(job, null, 1), "application/json"); else dlg.close();
    };
    dlg.showModal();
  }
  function pickFile(accept, done) {
    var i = document.createElement("input"); i.type = "file"; i.accept = accept;
    i.onchange = function () { var f = i.files[0]; if (!f) return; var r = new FileReader(); r.onload = function () { done(String(r.result)); }; r.readAsText(f); };
    i.click();
  }

  // ------------------------------------------------------------ the machine sheet
  function openMachine(focusId) {
    var dlg = $("#machineDlg"), st = C.machines.load(), cur = job.machine_id, sel = C.machines.byId(focusId || cur);
    var k = sel.units === "mm" ? 1 : 1 / IN, u = sel.units === "mm" ? "mm" : "in", n = function (v) { return C.pyRound(v * k, 3); };
    dlg.innerHTML = '<h2 style="margin:0 0 6px;font-size:16px;color:var(--gold2)">Machine</h2><div class="hint">Pick yours, then check its numbers. Changes are kept as your own profile.</div>' +
      '<div class="mlist">' + st.all.map(function (m) { return '<button class="mrow' + (m.id === sel.id ? " on" : "") + '" data-m="' + m.id + '"><span>' + esc(m.name) + "</span><small>" + esc(C.POSTS[m.post].label) + " · " + area(m) + "</small></button>"; }).join("") + "</div>" +
      '<div class="fields">' +
      '<div class="f"><label>Name</label><input data-mf="name" value="' + esc(sel.name) + '"></div>' +
      '<div class="f"><label>Output</label><select data-mf="post">' + Object.keys(C.POSTS).map(function (p) { return '<option value="' + p + '"' + (p === sel.post ? " selected" : "") + ">" + esc(C.POSTS[p].label) + "</option>"; }).join("") + "</select></div>" +
      '<div class="f"><label>Units</label><select data-mf="units"><option value="mm"' + (sel.units === "mm" ? " selected" : "") + '>mm</option><option value="in"' + (sel.units === "in" ? " selected" : "") + ">inch</option></select></div>" +
      ["X", "Y", "Z"].map(function (a, i) { return '<div class="f"><label>' + a + " travel</label><input data-ma=\"" + i + '" inputmode="decimal" value="' + n(sel.area[i]) + '"><span class="u">' + u + "</span></div>"; }).join("") +
      '<div class="f"><label>Max cutting feed</label><input data-mf="max_feed" inputmode="decimal" value="' + n(sel.max_feed) + '"><span class="u">' + u + "/min</span></div>" +
      '<div class="f"><label>Rapid rate</label><input data-mf="rapid" inputmode="decimal" value="' + n(sel.rapid) + '"><span class="u">' + u + "/min</span></div>" +
      '<div class="f"><label>Spindle</label><select data-mf="spindle">' + [["router", "router (dial)"], ["pwm", "spindle (PWM)"], ["vfd", "VFD spindle"]].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === sel.spindle ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") + "</select></div>" +
      '<div class="f"><label>Safe Z</label><input data-mf="safe_z" inputmode="decimal" value="' + n(sel.safe_z) + '"><span class="u">' + u + "</span></div>" +
      '<div class="f"><label>Tool change</label><select data-mf="tool_change"><option' + (sel.tool_change === "pause" ? " selected" : "") + '>pause</option><option' + (sel.tool_change === "probe Z" ? " selected" : "") + ">probe Z</option></select></div>" +
      '<div class="f"><label>Probe at start</label><select data-mf="probe">' + ["none", "Z", "XYZ corner"].map(function (o) { return "<option" + (o === sel.probe ? " selected" : "") + ">" + o + "</option>"; }).join("") + "</select></div>" +
      '<div class="f"><label>Work zero</label><select data-mf="zero">' + ["front-left", "centre", "back-left", "front-right", "back-right"].map(function (o) { return "<option" + (o === sel.zero ? " selected" : "") + ">" + o + "</option>"; }).join("") + "</select></div>" +
      "</div>" + (sel.check && sel.check.length ? '<div class="warn">Check on your machine: ' + esc(sel.check.join(", ")) + "</div>" : "") +
      '<div class="row" style="margin-top:12px"><button class="btn primary" data-md="use">Use this machine</button><button class="btn ghost" data-md="export">Export profiles</button><button class="btn ghost" data-md="import">Import</button>' +
      (sel.preset ? "" : '<button class="btn danger" data-md="del">Delete</button>') + '<button class="btn ghost" data-md="close">Close</button></div>';
    dlg.dataset.sel = sel.id;
    if (!dlg.open) dlg.showModal();
  }
  $("#machineBtn").addEventListener("click", function () { openMachine(); });
  $("#machineDlg").addEventListener("click", function (e) {
    var dlg = $("#machineDlg"), m = e.target.closest("[data-m]"), a = e.target.closest("[data-md]");
    if (m) { openMachine(m.dataset.m); return; }
    if (!a) return;
    var st = C.machines.load(), sel = C.machines.byId(dlg.dataset.sel);
    if (a.dataset.md === "close") dlg.close();
    else if (a.dataset.md === "use") {
      var p = JSON.parse(JSON.stringify(sel)), changed = false, units = dlg.querySelector("[data-mf=units]").value, k = units === "mm" ? 1 : IN;
      dlg.querySelectorAll("[data-mf]").forEach(function (el) {
        var f = el.dataset.mf, v = el.value, nv = /^(max_feed|rapid|safe_z)$/.test(f) ? +v * k : v;
        if (String(nv) !== String(p[f]) && Math.abs(+nv - +p[f]) > 1e-6 || (isNaN(+nv) && nv !== p[f])) { p[f] = nv; changed = true; }
      });
      dlg.querySelectorAll("[data-ma]").forEach(function (el) { var v = +el.value * k; if (Math.abs(v - p.area[+el.dataset.ma]) > 1e-6) { p.area[+el.dataset.ma] = v; changed = true; } });
      if (changed) {
        if (sel.preset) { p.id = "own-" + Date.now().toString(36); p.preset = false; if (p.name === sel.name) p.name = sel.name + " (mine)"; st.own.unshift(p); }
        else st.own = st.own.map(function (o) { return o.id === p.id ? p : o; });
        C.machines.save(st.own);
      }
      dlg.close(); useMachine(p); toast("Using " + p.name);
    } else if (a.dataset.md === "del") { C.machines.save(st.own.filter(function (o) { return o.id !== sel.id; })); openMachine(job.machine_id === sel.id ? "sim" : job.machine_id); }
    else if (a.dataset.md === "export") download("cheeseshop-machines.json", JSON.stringify(st.own, null, 1), "application/json");
    else if (a.dataset.md === "import") pickFile(".json", function (text) {
      try {
        var list = JSON.parse(text); if (!Array.isArray(list)) throw new Error();
        list = list.filter(function (p) { return p && p.id && p.name && Array.isArray(p.area) && C.POSTS[p.post]; }).map(function (p) { p.preset = false; return p; });
        var ids = list.map(function (p) { return p.id; });
        C.machines.save(list.concat(st.own.filter(function (o) { return ids.indexOf(o.id) < 0; }))); openMachine(); toast(list.length + " profile(s) added");
      } catch (err) { toast("That file isn't a list of machine profiles"); }
    });
  });

  // ------------------------------------------------------------ settings
  function openSettings() {
    var dlg = $("#settingsDlg"), key = C.ask.getKey();
    dlg.innerHTML = '<h2 style="margin:0 0 6px;font-size:16px;color:var(--gold2)">Settings</h2>' +
      '<p class="hint">Cheese Shop Lite reads your requests on this device, offline. For requests it isn\'t sure about it can also ask Claude, ' +
      "with your own Anthropic API key, when you're online. Claude only fills in the form: you still check it, and the G-code is made here.</p>" +
      '<div class="f"><label for="ck">Anthropic API key (kept in this browser only)</label><input id="ck" type="password" autocomplete="off" value="' + esc(key) + '" placeholder="sk-ant-..."></div>' +
      '<p class="hint">Model: ' + C.ask.MODEL + ". Each request costs a small fraction of a cent on your Anthropic account.</p>" +
      '<div class="row" style="margin-top:10px"><button class="btn primary" data-sd="save">Save</button>' + (key ? '<button class="btn danger" data-sd="forget">Remove key</button>' : "") + '<button class="btn ghost" data-sd="close">Close</button></div>';
    dlg.showModal();
  }
  $("#settingsBtn").addEventListener("click", openSettings);
  $("#settingsDlg").addEventListener("click", function (e) {
    var a = e.target.closest("[data-sd]"); if (!a) return;
    if (a.dataset.sd === "save") C.ask.setKey($("#ck").value);
    if (a.dataset.sd === "forget") C.ask.setKey("");
    $("#settingsDlg").close(); askState();
  });


  // ------------------------------------------------------------ guided fixes: every problem comes with a way out
  // A problem's fixes are buttons. Each one changes the job (or opens the place to change it), then the job runs again.
  var fixes = [];   // the buttons on screen right now: index -> function
  function fixBtn(label, fn, primary) { fixes.push(fn); return '<button class="btn' + (primary ? " primary" : "") + '" data-fx="' + (fixes.length - 1) + '">' + esc(label) + "</button>"; }
  function labelOf(op, k) { var s = (C.ops[op] || {PARAMS: {}}).PARAMS[k]; return s ? s.label || k : k; }
  function shownVal(v) { return typeof v === "number" ? C.pyG(v) + "" : String(v); }
  function stdSizes() { return job.units === "mm" ? [6.35, 6, 4, 3.175, 3, 2, 1.5, 1, 0.8] : [0.25, 0.1875, 0.125, 0.0625, 0.03125]; }
  function smallerBit(under) {   // a bit that fits: one already there, or the largest common size that is smaller
    var have = Object.keys(job.tools).filter(function (n) { var t = job.tools[n]; return t.type === "flat" && +t.diameter < under - 1e-9; })
      .sort(function (a, b) { return job.tools[b].diameter - job.tools[a].diameter; })[0];
    if (have) return {n: +have, d: +job.tools[have].diameter, add: false};
    var d = stdSizes().filter(function (x) { return x < under - 1e-9; })[0];
    if (!d) return null;
    return {n: Math.max.apply(null, Object.keys(job.tools).map(Number)) + 1, d: d, add: true};
  }
  function focusStock() {
    var el = [].slice.call(document.querySelectorAll("[data-s]")).filter(function (i) { return !+i.value; })[0] || document.querySelector("[data-s]");
    if (el) { el.scrollIntoView({behavior: "smooth", block: "center"}); el.focus(); el.classList.add("flash"); setTimeout(function () { el.classList.remove("flash"); }, 1800); }
  }
  function editStep(i, err, fix) {
    var s = job.steps[i]; if (!s) return;
    drafts = drafts.filter(function (d) { return d.edit !== s.id; });
    drafts.push({id: ++dseq, kind: "op", op: s.op, params: JSON.parse(JSON.stringify(s.params || {})), from: [], notes: [], choices: [], text: "step " + (i + 1), edit: s.id, toolN: +s.tool, err: err || null, errFix: fix || null, stepErr: !!err});
    renderDrafts(); var c = $("#drafts").lastElementChild; if (c) c.scrollIntoView({behavior: "smooth", block: "start"});
  }
  function plain(msg) {   // the engine's words without the "step N (name):" in front
    return String(msg).replace(/^step \d+( \([^)]*\))?: /, "");
  }
  // the fixes for a step that was left out (i = its index in job.steps)
  function stepFixes(e, i) {
    var s = job.steps[i], f = e.fix || {}, msg = plain(e.error), out = [];
    if (!s) return "";
    if (f.bit_under) {
      var b = smallerBit(+f.bit_under);
      if (b) out.push(fixBtn("Use a " + C.pyG(b.d) + " " + U() + " bit" + (b.add ? " (adds T" + b.n + ")" : " (T" + b.n + ")"), function () {
        if (b.add) job.tools[String(b.n)] = bit(job.units, "flat", b.d);
        s.tool = b.n; toast("Step " + (i + 1) + " uses T" + b.n + " now");
      }, true));
    }
    if (f.set) Object.keys(f.set).forEach(function (k) {
      out.push(fixBtn("Set " + labelOf(s.op, k).toLowerCase() + " to " + shownVal(f.set[k]), function () { s.params = s.params || {}; s.params[k] = f.set[k]; }, true));
    });
    if (f.tool) out.push(fixBtn("Use T" + f.tool, function () { s.tool = f.tool; }, true));
    if (f["goto"] === "stock" || /stock (thickness|width)/.test(msg)) out.push(fixBtn("Set the stock size", focusStock, true));
    if (/rabbets are off/.test(msg)) out.push(fixBtn("Cut everything in this step", function () { s.params.cut = "everything"; }, true));
    if (/tight filling/.test(msg)) out.push(fixBtn("Fill with boxes", function () { s.params.fill_mode = "boxes"; }, true));
    if (/margins are larger/.test(msg)) out.push(fixBtn("Set the margin to 0", function () { s.params.margin = 0; }, true));
    out.push(fixBtn("Change its settings", function () { editStep(i, msg); return "stay"; }));
    out.push(fixBtn("Skip this step", function () { s.enabled = false; toast("Step " + (i + 1) + " is skipped; tap its dot to turn it back on"); }));
    return out.join("");
  }
  // the fixes for a job that can't run at all
  function jobFixes(msg) {
    var out = [];
    if (/no tools|not in the tool table/.test(msg)) out.push(fixBtn("Add a " + (job.units === "mm" ? "6.35 mm" : "1/4 in") + " end mill", function () {
      var n = String(Math.max.apply(null, [0].concat(Object.keys(job.tools).map(Number))) + 1); job.tools[n] = bit(job.units, "flat", job.units === "mm" ? 6.35 : 0.25);
      job.steps.forEach(function (s) { if (!job.tools[String(s.tool)]) s.tool = +n; });
    }, true));
    var tm = /^tool T(\d+): (a V-bit needs its included angle|diameter must be greater than 0)/.exec(msg);
    if (tm && /V-bit/.test(tm[2])) out.push(fixBtn("Give T" + tm[1] + " a 90° angle", function () { job.tools[tm[1]].angle = 90; }, true));
    if (tm && /diameter/.test(tm[2])) out.push(fixBtn("Make T" + tm[1] + (job.units === "mm" ? " 6.35 mm" : " 1/4 in"), function () { job.tools[tm[1]].diameter = job.units === "mm" ? 6.35 : 0.25; }, true));
    if (/work zero|stock width and depth/.test(msg)) out.push(fixBtn("Set the stock size", focusStock, true));
    var sm = /^step (\d+)/.exec(msg);
    if (sm && job.steps[+sm[1] - 1]) {
      out.push(fixBtn("Change step " + sm[1], function () { editStep(+sm[1] - 1, plain(msg)); return "stay"; }));
      out.push(fixBtn("Skip step " + sm[1], function () { job.steps[+sm[1] - 1].enabled = false; }));
    }
    out.push(fixBtn("Start a new job", function () { resetJob(); }));
    return out.join("");
  }
  function resetJob() {
    var mid = job.machine_id; job = blank(); useMachine(C.machines.byId(mid || "sim")); job.tools = {"1": bit(job.units, "flat", job.units === "mm" ? 6.35 : 0.25)};
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-fx]"); if (!b) return;
    var fn = fixes[+b.dataset.fx]; if (!fn) return;
    var r = fn();
    if (r !== "stay") { save(); render(); run(); }
  });

  // the next thing to do, always one line and one button at the top
  function guide() {
    var g = $("#guide"); if (!g) return;
    if (fixes.length > 400) fixes = [];   // old buttons are gone from the screen by now
    var steps = job.steps.filter(function (s) { return s.enabled !== false; }), say = "", btn = "";
    var bad = result && result.ok ? result.step_errors.length : 0, sc = result && result.ok ? scan() : null;
    if (drafts.some(function (d) { return d.kind === "op" || d.kind === "machine"; })) {
      say = "Check the card below, then tap Add to job (or Use this machine).";
      btn = fixBtn("Show the card", function () { var c = $("#drafts [data-d]"); if (c) c.scrollIntoView({behavior: "smooth", block: "start"}); return "stay"; });
    } else if (!job.machine_picked && !job.guide_sim && !job.steps.length) {
      say = "Step 1 of 3: which machine is this for? Type it (\"set up my Shapeoko 4\") or pick it.";
      btn = fixBtn("Pick my machine", function () { openMachine(); return "stay"; }, true) + fixBtn("Just try it (Generic Sim)", function () { job.guide_sim = true; });
    } else if (!(+job.stock_w && +job.stock_d && +job.stock_t) && !job.steps.length && !job.guide_stock) {
      say = "Step 2 of 3: how big is the board? Width, depth and thickness, in " + U() + ". (You can also say it: \"on 1/2 inch plywood 24 x 18\".)";
      btn = fixBtn("Set the stock", function () { focusStock(); return "stay"; }, true) + fixBtn("Skip for now", function () { job.guide_stock = true; });
    } else if (!job.steps.length) {
      say = "Step 3 of 3: say what to make, or tap an example under the box.";
      btn = fixBtn("Type a request", function () { $("#ask").scrollIntoView({behavior: "smooth", block: "center"}); $("#ask").focus(); return "stay"; }, true);
    } else if (!steps.length) {
      say = "Every step is skipped, so there's nothing to cut.";
      btn = fixBtn("Turn them back on", function () { job.steps.forEach(function (s) { s.enabled = true; }); }, true);
    } else if (result && !result.ok) {
      say = "The job can't be made yet: " + plain(result.error);
      btn = fixBtn("Show how to fix it", function () { $("#msgs").scrollIntoView({behavior: "smooth", block: "center"}); return "stay"; }, true);
    } else if (bad) {
      say = bad + " step" + (bad > 1 ? "s need" : " needs") + " a fix before the G-code is complete.";
      btn = fixBtn("Show the fix", function () { $("#msgs").scrollIntoView({behavior: "smooth", block: "center"}); return "stay"; }, true);
    } else if (sc && sc.issues && sc.issues.length) {
      say = "The G-code check found something a machine would stop on.";
      btn = fixBtn("Show it", function () { $("#exportBox").scrollIntoView({behavior: "smooth", block: "center"}); return "stay"; }, true);
    } else if (result && result.ok) {
      say = "Ready. Save the G-code, or add another step.";
      btn = fixBtn("Go to Save", function () { $("#exportBox").scrollIntoView({behavior: "smooth", block: "center"}); return "stay"; }, true);
    }
    g.innerHTML = say ? '<div class="say">' + esc(say) + '</div><div class="row">' + btn + "</div>" : "";
    g.hidden = !say;
  }

  function toast(t) {
    var d = document.createElement("div"); d.className = "toast"; d.textContent = t; document.body.appendChild(d);
    setTimeout(function () { d.remove(); }, 2600);
  }

  // ------------------------------------------------------------ start
  $("#examples").innerHTML = EXAMPLES.map(function (x) { return '<button class="chip">' + esc(x) + "</button>"; }).join("");
  $("#examples").addEventListener("click", function (e) { var b = e.target.closest(".chip"); if (b) go(b.textContent); });
  $("#go").addEventListener("click", function () { go(); });
  $("#ask").addEventListener("keydown", function (e) { if (e.key === "Enter") go(); });
  window.addEventListener("online", function () { askState(); });
  window.addEventListener("offline", function () { askState(); });
  window.addEventListener("error", function (e) {
    toast("Something went wrong (" + (e.message || "script error") + "). Your job is saved: if the page stops responding, reload it.");
  });
  askState(); byHand(); render(); run();
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("lite-sw.js").catch(function () {});
  window.CSLite = {job: function () { return job; }, go: go, drafts: function () { return drafts; },
                   // for the Send sheet (send.js): the finished G-code and the checks every export goes through
                   ready: function () { return !!(result && result.ok); }, gcode: function () { return result && result.ok ? result.gcode : ""; },
                   fileName: function () { return result && result.ok ? fileName() : "job.nc"; }, machine: machine,
                   exportOk: exportOk, yesNo: yesNo, toast: toast, download: download};
})(CSL);
