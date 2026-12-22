// ---- Cheese Shop Lite: Send and machine control ----
// One sheet with two tabs. Send: connect by USB or Bluetooth serial, Bluetooth LE or WiFi, then
// stream the job (serial / BLE) or put it on the controller's SD card and start it (WiFi), or save
// it for an SD card or USB stick. Control: jog, home, zero, overrides, console, and Stop always on screen.
(function (C) {
  "use strict";
  var $ = function (s) { return document.querySelector(s); };
  var app = window.CSLite, K = C.link, can = K.can();
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]; }); };
  var KEY = "cheeseshop.lite.links.v1";
  var conn = null, M = null, tab = "send", run = null, lock = null, step = null, lastName = "";
  var dlg = $("#linkDlg");

  // each machine profile remembers how it was reached last
  function links() { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch (e) { return {}; } }
  function pref() {
    var all = links(), p = all[app.machine().id] || {};
    if (!p.route) p.route = location.protocol === "http:" ? "wifi" : can.serial ? "serial" : can.ble ? "ble" : "sd";
    if (!p.host && location.protocol === "http:") p.host = location.host;
    return p;
  }
  function remember(o) { var all = links(), id = app.machine().id; all[id] = Object.assign(pref(), o); try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (e) { /* storage off */ } }

  function units() { return app.job().units === "mm" ? "mm" : "in"; }
  function steps() { return units() === "mm" ? [0.1, 1, 10, 50] : [0.001, 0.01, 0.1, 1]; }
  function jogFeed() { var m = app.machine(), f = Math.min(2000, (m.max_feed || 2000) * 0.5); return units() === "mm" ? f : Math.round(f / 25.4); }
  function fmt(v) { return v === undefined || v === null || isNaN(v) ? "-" : (units() === "mm" ? v : v / 25.4).toFixed(units() === "mm" ? 2 : 3); }
  function busy() { return !!(run && !run.over); }

  // ---------------------------------------------------------------- the routes this browser has
  var ROUTES = [
    {id: "serial", ok: can.serial, name: can.android ? "Bluetooth (paired)" : "USB cable or Bluetooth",
     what: can.android ? "Controllers with classic Bluetooth (FluidNC, HC-05/06 modules). Pair it in Android's Bluetooth settings first."
                       : "A USB cable to GRBL or FluidNC, or a paired Bluetooth controller (it shows as a COM port).",
     no: can.android ? "Bluetooth serial needs a newer Edge or Chrome on this phone." : "This browser can't open serial ports. Edge or Chrome on Windows can."},
    {id: "ble", ok: can.ble, name: "Bluetooth LE module", what: "BLE serial modules (HM-10 style, or an ESP32 running a BLE UART).",
     no: "This browser has no Web Bluetooth."},
    {id: "wifi", ok: true, name: "WiFi (FluidNC)", what: "Uploads the job to the controller's SD card and runs it from there, so a WiFi dropout can't spoil the cut."},
    {id: "sd", ok: true, name: "SD card or USB stick", what: "Saves the file for an offline controller (3018 handheld, DDCS, RichAuto, Mach3 box)."}
  ];

  // ---------------------------------------------------------------- connect
  function connect(route) {
    var p = pref(), pick;
    if (route === "serial") pick = K.pickSerial(can.android).then(function (port) { return K.serialLink(port, +p.baud || 115200); });
    else if (route === "ble") pick = K.pickBle().then(function (d) { return K.bleLink(d); });
    else if (route === "wifi") {
      var h = K.host($("#lkHost") ? $("#lkHost").value : p.host);
      if (!h) { app.toast("Type the controller's address first (like 192.168.1.50 or fluidnc.local)"); return; }
      remember({host: h});
      pick = Promise.resolve(K.wifiLink(h));
    }
    say("Connecting…");
    pick.then(function (link) {
      return link.open().then(function () {
        conn = link; M = K.Machine(link);
        M.listen("status", function () { paintLive(); });
        M.listen("log", function () { paintLog(); });
        M.listen("closed", function () { say("The link to the machine closed."); drop(); });
        M.start();
        remember({route: route});
        setTimeout(function () { if (M && !M.status) say("Connected, but the machine hasn't answered. For a cable or Bluetooth, check the speed (115200 for GRBL and FluidNC)."); }, 3000);
        paint();
      });
    }).catch(function (e) {
      if (e && e.name === "NotFoundError") return say("");   // the picker was closed
      say(route === "wifi" ? "Couldn't reach " + esc(K.host(p.host)) + ". Is the machine on, and this device on the same WiFi?"
                           : "Couldn't connect: " + esc(e && e.message || e));
    });
  }
  function drop() { if (lock) { lock.release().catch(function () {}); lock = null; } conn = null; M = null; run = null; paint(); }
  function disconnect() { if (busy()) return app.toast("Stop the job first"); if (M) M.close(); drop(); }

  // ---------------------------------------------------------------- send
  function zeroWords() { var z = app.job().zero || "front-left"; return z.replace("-", " ") + " corner"; }
  function preflight(go) {
    if (!app.ready()) return app.toast("There's no G-code yet: finish the job first");
    app.exportOk("Send it", function () {
      var st = M && M.status;
      if (!st) return app.toast("The machine hasn't answered yet");
      if (st.state === "Alarm") return say("The machine is in alarm. Use Unlock (or Home) on the Control tab, then send.");
      if (st.state !== "Idle") return say("The machine is " + esc(st.state) + ". Wait until it's Idle.");
      var j = app.job(), used = Object.keys(j.tools).filter(function (n) { return j.steps.some(function (s) { return s.enabled !== false && +s.tool === +n; }); });
      app.yesNo("Before it starts:\n• Work zero is set: X and Y at the stock's " + zeroWords() + ", Z on the stock top\n" +
        "• The bit in the machine is T" + used[0] + " (" + j.tools[used[0]].name + ")" + (used.length > 1 ? ". The job stops for each bit change" : "") + "\n" +
        "• Clamps are clear of the cut, and you can reach the Stop button", "Start the job", go);
    });
  }
  function stream() {
    preflight(function () {
      var g = app.gcode();
      if (navigator.wakeLock) navigator.wakeLock.request("screen").then(function (l) { lock = l; }, function () {});
      run = M.stream(g, {progress: paintRun, done: function () { say("Done: every line was sent and the machine said ok."); finish(); },
                         fail: function (J) { say("Stopped: " + esc(J.error)); finish(); }});
      tab = "control"; paint();
    });
  }
  function finish() { if (lock) { lock.release().catch(function () {}); lock = null; } paint(); }
  function wifiSend(start) {
    var name = K.sdName(app.fileName(), ".nc"), h = conn ? conn.host : K.host(pref().host);
    var go = function () {
      say("Uploading " + esc(name) + "…");
      K.upload(h, name, app.gcode(), {lna: can.lna}).then(function (r) {
        lastName = name;
        if (!conn) return say("Sent " + esc(name) + " to " + esc(h) + ". This page can't read the machine's answer, so check its file list, then start it from the machine.");
        return M.send("$SD/List").then(function () {
          setTimeout(function () {
            var seen = M.log.some(function (l) { return l.toLowerCase().indexOf(name) >= 0; });
            if (!seen && !r.confirmed) return say("Sent " + esc(name) + ", but the SD card doesn't list it. Is a card in the controller?");
            if (!start) return say("On the SD card: " + esc(name) + ". Start it from here or from the machine.");
            M.send("$SD/Run=/" + name).then(function (a) {
              if (a !== "ok") return say("The machine refused to start it (" + esc(a) + ").");
              run = {over: false, sd: true, name: name}; tab = "control"; paint();
            });
          }, 700);
        });
      }).catch(function (e) { say("The upload didn't go through: " + esc(e && e.message || e)); });
    };
    if (start) preflight(go); else app.exportOk("Send it", go);
  }
  function sdName() { var p = pref(); return K.sdName($("#lkName") ? $("#lkName").value : app.fileName(), p.ext || ".nc"); }
  function sdSave() { app.exportOk("Save it", function () { var n = sdName(); app.download(n, app.gcode(), "text/plain"); say("Saved " + esc(n) + ". Copy it to the card or stick, put it in the machine, and run it from the machine's screen."); }); }
  function sdShare() {
    app.exportOk("Share it", function () {
      var n = sdName(), f = new File([app.gcode()], n, {type: "text/plain"});
      navigator.share({files: [f], title: n}).catch(function (e) { if (e && e.name !== "AbortError") say("Sharing didn't work: use Save file."); });
    });
  }
  // this page, for the machine (served from its flash, the WiFi link works) or for a PC folder
  function pageText() {
    return fetch(location.href, {cache: "force-cache"}).then(function (r) { if (!r.ok) throw 0; return r.text(); })
      .catch(function () { return "<!doctype html>\n" + document.documentElement.outerHTML; });
  }
  function machineCopy() {
    pageText().then(function (t) {
      if (typeof CompressionStream === "undefined") return app.download("404.htm", t, "text/html");
      return new Response(new Blob([t]).stream().pipeThrough(new CompressionStream("gzip"))).blob().then(function (b) { app.download("404.htm.gz", b, "application/gzip"); });
    });
  }
  function pcCopy() { pageText().then(function (t) { app.download("cheeseshop-lite.html", t, "text/html"); }); }

  // ---------------------------------------------------------------- control
  function cmd(f) { if (!M) return app.toast("Connect first"); if (busy() && !run.sd) return app.toast("Not while the job runs"); f(); }
  function jog(ax, dir) { cmd(function () { var o = {}; o[ax] = dir * step; M.jog(o, units(), ax === "z" ? Math.min(jogFeed(), units() === "mm" ? 600 : 24) : jogFeed()); }); }
  function stopAll() {
    if (!M) return;
    M.stop().then(function () { say("Stopped. The machine was reset: check the bit is clear, then Unlock or Home before the next move."); if (run) run.over = true; finish(); });
  }

  // ---------------------------------------------------------------- painting
  var msg = "";
  function say(t) { msg = t; var e = $("#lkMsg"); if (e) { e.innerHTML = t; e.hidden = !t; } }
  function routeHTML(p) {
    var h = '<div class="hint">How does this machine connect?</div><div class="mlist" style="max-height:none">';
    ROUTES.forEach(function (r) {
      if (!r.ok) return;
      h += '<button class="mrow' + (p.route === r.id ? " on" : "") + '" data-route="' + r.id + '"><span><b>' + esc(r.name) + '</b><br><small>' + esc(r.what) + "</small></span></button>";
    });
    h += "</div>" + ROUTES.filter(function (r) { return !r.ok; }).map(function (r) { return '<div class="hint">' + esc(r.name) + ": " + esc(r.no) + "</div>"; }).join("");
    if (can.android && can.serial) h += '<div class="hint">Android browsers can\'t use a USB cable to the machine: use Bluetooth or WiFi.</div>';
    return h;
  }
  function actionsHTML(p) {
    var r = p.route, h = "";
    if (r === "sd") {
      h += '<div class="fields" style="margin-top:8px"><div class="f"><label>File name</label><input id="lkName" value="' + esc(K.sdName(app.fileName(), "")) + '"></div>' +
        '<div class="f"><label>Type</label><select id="lkExt">' + [".nc", ".gcode", ".tap", ".txt"].map(function (x) { return "<option" + (x === (p.ext || ".nc") ? " selected" : "") + ">" + x + "</option>"; }).join("") + "</select></div></div>" +
        '<div class="hint">Short plain names: most offline controllers show about 20 letters and skip names with spaces. Mach3 boxes want .tap.</div>' +
        '<div class="row" style="margin-top:8px"><button class="btn primary" data-k="sdsave">Save file</button>' + (can.share ? '<button class="btn" data-k="sdshare">Share…</button>' : "") + "</div>";
      return h;
    }
    if (r === "wifi") {
      h += '<div class="fields" style="margin-top:8px"><div class="f"><label>Controller address</label><input id="lkHost" inputmode="url" placeholder="192.168.1.50 or fluidnc.local" value="' + esc(p.host || "") + '"></div></div>';
      if (!can.wifi) {
        h += '<div class="warn">This copy of Lite is on a secure (https) site, and the browser won\'t let it talk to a machine on your WiFi. Two ways round it:</div>' +
          '<ol class="hint" style="margin:4px 0 8px;padding-left:18px"><li><b>Lite on the machine:</b> download the machine copy, upload it in the machine\'s own page under its Flash files, then open http://(address)/lite. It needs about 100 KB of flash: fine on 8 MB and 16 MB boards; a 4 MB board only has room if FluidNC\'s own page is taken off.</li>' +
          '<li><b>Lite on this PC:</b> save the PC copy and open it from your Downloads folder in Edge.</li></ol>' +
          '<div class="row"><button class="btn" data-k="mcopy">Download the machine copy</button><button class="btn" data-k="pccopy">Save the PC copy</button>' +
          '<button class="btn ghost" data-k="uponly">Upload the job only</button></div>' +
          '<div class="hint" style="margin-top:4px">Upload only: newer Edge may ask to reach devices on your network; this page can\'t read the answer, so start the job from the machine.</div>';
        return h;
      }
    }
    if (!conn) return h + '<div class="row" style="margin-top:8px"><button class="btn primary" data-k="connect">Connect</button>' +
      (r === "serial" ? '<span class="hint">Speed</span><select id="lkBaud" class="btn ghost">' + [115200, 250000, 57600, 9600].map(function (b) { return "<option" + (b === (+p.baud || 115200) ? " selected" : "") + ">" + b + "</option>"; }).join("") + "</select>" : "") + "</div>";
    if (r === "wifi") return h + '<div class="row" style="margin-top:8px"><button class="btn primary" data-k="wstart">Upload to SD and start</button><button class="btn" data-k="wup">Upload only</button></div>';
    return h + '<div class="row" style="margin-top:8px"><button class="btn primary" data-k="stream">Send job</button></div>' +
      '<div class="hint">The job goes down the ' + (conn.kind === "ble" ? "Bluetooth link" : "cable") + ' line by line: keep this page open and the screen on until it finishes.</div>';
  }
  function liveHTML() {
    var st = M && M.status || {}, w = st.WPos || [];
    var col = st.state === "Idle" ? "var(--run)" : st.state === "Alarm" ? "var(--stop)" : "var(--gold2)";
    return '<div class="row" style="justify-content:space-between"><span><b style="color:' + col + '">' + esc(st.state || "…") + "</b> · " + esc(conn ? conn.label : "") + "</span>" +
      '<span class="hint">' + (st.feed !== undefined ? "F " + Math.round(units() === "mm" ? st.feed : st.feed / 25.4) + " · S " + st.rpm : "") + (st.ov ? " · feed " + st.ov[0] + "% spindle " + st.ov[2] + "%" : "") + "</span></div>" +
      '<div class="grid3" style="margin-top:6px">' + ["X", "Y", "Z"].map(function (a, i) { return '<div class="f"><label>' + a + ' (work)</label><b style="font:600 20px ui-monospace,Consolas,monospace">' + fmt(w[i]) + "</b></div>"; }).join("") + "</div>";
  }
  function runHTML() {
    if (!run) return "";
    var pct = run.sd ? (M && M.status && M.status.sd !== undefined ? M.status.sd : null) : run.total ? Math.round(1000 * run.acked / run.total) / 10 : 0;
    return '<div style="margin:8px 0"><div class="hint">' + (run.sd ? "Running " + esc(run.name) + " from the SD card" : "Sending: line " + run.acked + " of " + run.total) +
      (pct !== null ? " · " + pct + "%" : "") + '</div><div style="height:8px;border:1px solid var(--line2);border-radius:6px;overflow:hidden"><div style="height:100%;width:' + (pct || 0) + '%;background:var(--goldg)"></div></div></div>' +
      '<div class="row"><button class="btn" data-k="hold">Hold</button><button class="btn" data-k="resume">Resume</button></div>';
  }
  function padHTML() {
    if (step === null || steps().indexOf(step) < 0) step = steps()[1];
    var u = units(), b = function (k, t, cls) { return '<button class="btn' + (cls ? " " + cls : "") + '" data-k="' + k + '" style="min-height:54px">' + t + "</button>"; };
    return '<div class="chips" style="margin-top:4px">' + steps().map(function (s) { return '<button class="chip"' + (s === step ? ' style="border-color:var(--gold);color:var(--gold2)"' : "") + ' data-step="' + s + '">' + s + " " + u + "</button>"; }).join("") + "</div>" +
      '<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:10px">' +
      "<span></span>" + b("y+", "Y+") + "<span></span>" + b("z+", "Z+") +
      b("x-", "X−") + b("gozero", "Go to 0", "ghost") + b("x+", "X+") + "<span></span>" +
      "<span></span>" + b("y-", "Y−") + "<span></span>" + b("z-", "Z−") + "</div>" +
      '<div class="row" style="margin-top:10px">' + ["Home", "Unlock"].map(function (t) { return '<button class="btn ghost" data-k="' + t.toLowerCase() + '">' + t + "</button>"; }).join("") +
      '<button class="btn ghost" data-k="zx">Zero X</button><button class="btn ghost" data-k="zy">Zero Y</button><button class="btn ghost" data-k="zz">Zero Z</button><button class="btn" data-k="zall">Zero all</button></div>' +
      '<div class="row" style="margin-top:8px"><span class="hint" style="width:56px">Feed</span><button class="btn ghost" data-ov="feedDown">−10%</button><button class="btn ghost" data-ov="feed100">100%</button><button class="btn ghost" data-ov="feedUp">+10%</button></div>' +
      '<div class="row" style="margin-top:6px"><span class="hint" style="width:56px">Spindle</span><button class="btn ghost" data-ov="spinDown">−10%</button><button class="btn ghost" data-ov="spin100">100%</button><button class="btn ghost" data-ov="spinUp">+10%</button></div>' +
      '<details style="margin-top:8px"><summary>Console</summary><div class="ask" style="margin-top:6px"><input id="lkCmd" placeholder="$$ or G0 X0" autocomplete="off"><button class="go" data-k="cmd">Send</button></div><pre class="g" id="lkLog" style="max-height:140px;margin-top:6px"></pre></details>';
  }
  function paint() {
    if (!dlg) return;
    var p = pref();
    dlg.innerHTML = '<div class="row" style="justify-content:space-between"><h2 style="margin:0;font-size:16px;color:var(--gold2)">Send and control</h2><button class="icon" data-k="close" aria-label="Close">&#10005;</button></div>' +
      '<div class="tabs" style="margin-top:8px"><button class="tab' + (tab === "send" ? " on" : "") + '" data-tab="send">Send</button><button class="tab' + (tab === "control" ? " on" : "") + '" data-tab="control">Control</button></div>' +
      '<div id="lkMsg" class="warn"' + (msg ? "" : " hidden") + ">" + msg + "</div>" +
      (conn ? '<div id="lkLive">' + liveHTML() + '</div><div id="lkRun">' + runHTML() + "</div>" : "") +
      (tab === "send" ? (conn ? "" : routeHTML(p)) + actionsHTML(conn ? Object.assign({}, p, {route: conn.kind}) : p)
                      : conn ? padHTML() : '<div class="hint" style="margin:10px 0">Not connected. Connect on the Send tab: USB or Bluetooth serial, Bluetooth LE, or WiFi.</div>') +
      (conn ? '<div class="row" style="margin-top:10px"><button class="btn ghost" data-k="disconnect">Disconnect</button></div>' : "") +
      (conn ? '<div style="position:sticky;bottom:-16px;background:var(--panel);padding:10px 0 4px;margin-top:8px"><button class="btn" data-k="stop" style="width:100%;min-height:64px;background:var(--stop);color:#fff;border:0;font-size:20px;font-weight:800">STOP</button></div>' : "");
    paintLog();
  }
  function paintLive() { var e = $("#lkLive"); if (e) e.innerHTML = liveHTML(); if (run && run.sd) paintRun(); }
  function paintRun() { var e = $("#lkRun"); if (e) e.innerHTML = runHTML(); }
  function paintLog() { var e = $("#lkLog"); if (e && M) { e.textContent = M.log.slice(-40).join("\n"); e.scrollTop = e.scrollHeight; } }

  // ---------------------------------------------------------------- events
  dlg.addEventListener("click", function (e) {
    var t = e.target.closest("[data-k],[data-tab],[data-route],[data-step],[data-ov]"); if (!t) return;
    var k = t.dataset.k;
    if (t.dataset.tab) { tab = t.dataset.tab; return paint(); }
    if (t.dataset.route) { remember({route: t.dataset.route}); say(""); return paint(); }
    if (t.dataset.step) { step = +t.dataset.step; return paint(); }
    if (t.dataset.ov) return M && M.realtime(K.RT[t.dataset.ov]);
    if (k === "close") return dlg.close();
    if (k === "connect") return connect(pref().route);
    if (k === "disconnect") return disconnect();
    if (k === "stop") return stopAll();
    if (k === "hold") return M && M.hold();
    if (k === "resume") return M && M.resume();
    if (k === "stream") return stream();
    if (k === "wstart" || k === "wup") return wifiSend(k === "wstart");
    if (k === "uponly") { var h = K.host($("#lkHost").value); if (!h) return app.toast("Type the controller's address first"); remember({host: h}); return wifiSend(false); }
    if (k === "sdsave") return sdSave();
    if (k === "sdshare") return sdShare();
    if (k === "mcopy") return machineCopy();
    if (k === "pccopy") return pcCopy();
    var j = /^([xyz])([+-])$/.exec(k);
    if (j) return jog(j[1], j[2] === "+" ? 1 : -1);
    if (k === "home") return cmd(function () { M.home(); });
    if (k === "unlock") return cmd(function () { M.unlock(); });
    if (k === "gozero") return cmd(function () { M.gotoZero(units() === "mm" ? +app.job().safe_z || 5 : +app.job().safe_z || 0.2, units()); });
    if (k === "zall") return cmd(function () { M.zero(["x", "y", "z"]); });
    if (/^z[xyz]$/.test(k)) return cmd(function () { M.zero([k.charAt(1)]); });
    if (k === "cmd") { var c = $("#lkCmd").value.trim(); if (c) cmd(function () { M.send(c); $("#lkCmd").value = ""; }); }
  });
  dlg.addEventListener("change", function (e) {
    if (e.target.id === "lkExt") remember({ext: e.target.value});
    if (e.target.id === "lkBaud") remember({baud: +e.target.value});
    if (e.target.id === "lkHost") remember({host: K.host(e.target.value)});
  });
  dlg.addEventListener("keydown", function (e) { if (e.key === "Enter" && e.target.id === "lkCmd") { e.preventDefault(); dlg.querySelector('[data-k="cmd"]').click(); } });
  dlg.addEventListener("cancel", function (e) { if (busy()) { e.preventDefault(); } });   // Esc doesn't hide a running job
  window.addEventListener("beforeunload", function (e) { if (busy() && !run.sd) { e.preventDefault(); e.returnValue = ""; } });

  function open(which) { tab = which || (conn ? tab : "send"); if (!dlg.open) dlg.showModal(); paint(); }
  var cb = $("#controlBtn"); if (cb) cb.addEventListener("click", function () { open(conn ? "control" : "send"); });
  C.send = {open: open, state: function () { return {conn: conn, machine: M, run: run, route: pref().route, can: can}; }};
})(CSL);
