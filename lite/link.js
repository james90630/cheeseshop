// ---- Cheese Shop Lite: talking to the machine ----
// One interface over three links: a serial port (USB cable, or Bluetooth paired as a serial port),
// Bluetooth LE serial modules, and WiFi (FluidNC's WebSocket and its SD card upload). GRBL's own
// protocol runs on top: status reports, character-counted streaming, hold, resume, stop, jog.
// No page code here, so tests/t_lite_link.js can drive it with a simulated machine.
(function (C) {
  "use strict";
  var SPP = "00001101-0000-1000-8000-00805f9b34fb";
  // BLE serial services: Nordic UART (ESP32 BLE UART sketches) and the HM-10 / CC2541 modules
  var BLE = [
    {svc: "6e400001-b5a3-f393-e0a9-e50e24dcca9e", rx: "6e400002-b5a3-f393-e0a9-e50e24dcca9e", tx: "6e400003-b5a3-f393-e0a9-e50e24dcca9e"},
    {svc: 0xffe0, rx: 0xffe1, tx: 0xffe1}
  ];
  var RT = {status: "?", hold: "!", resume: "~", reset: "\x18", jogCancel: "\x85",
            feed100: "\x90", feedUp: "\x91", feedDown: "\x92", rapid100: "\x95", rapid50: "\x96", rapid25: "\x97",
            spin100: "\x99", spinUp: "\x9a", spinDown: "\x9b"};
  var RX = 127;   // GRBL's serial buffer is 128 bytes; FluidNC's is larger, so this is safe for both

  function nav() { return typeof navigator !== "undefined" ? navigator : {}; }
  // what this browser on this device can do (the page hides the rest)
  function can() {
    var n = nav(), ua = n.userAgent || "", android = /Android/i.test(ua);
    var secure = typeof isSecureContext === "undefined" ? true : isSecureContext;
    var share = false;
    try { share = !!(n.canShare && typeof File !== "undefined" && n.canShare({files: [new File(["G0"], "t.nc", {type: "text/plain"})]})); } catch (e) { share = false; }
    var proto = typeof location !== "undefined" ? location.protocol : "file:";
    return {android: android, secure: secure, serial: !!n.serial && secure, ble: !!n.bluetooth && secure, share: share,
            // the WebSocket and plain-http upload are blocked from an https page; fine from http (on the machine) or a file
            wifi: proto !== "https:", lna: proto === "https:"};
  }
  function num(v) { var s = (+v).toFixed(4).replace(/\.?0+$/, ""); return s === "-0" ? "0" : s; }
  function bytes(s) { var a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 255; return a; }
  function text(a) { var s = ""; for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return s; }

  // a line splitter shared by the links: bytes in, whole lines out
  function Lines(onLine) {
    var buf = "";
    return function (s) {
      buf += s;
      var i;
      while ((i = buf.search(/\r?\n/)) >= 0) {
        var line = buf.slice(0, i).replace(/\r$/, "");
        buf = buf.slice(buf.charAt(i) === "\r" ? i + 2 : i + 1);
        if (line.trim()) onLine(line.trim());
      }
    };
  }

  // ---------------------------------------------------------------- links
  // each: kind, label, open() -> Promise, write(string), close(), onLine(fn), onClose(fn)
  function serialLink(port, baud) {
    var L = {kind: "serial", label: "", lines: null, closed: null, writer: null, reader: null, alive: false};
    var info = port.getInfo ? port.getInfo() : {};
    L.label = info.bluetoothServiceClassId ? "Bluetooth serial" : info.usbVendorId ? "USB cable" : "Serial port";
    L.onLine = function (f) { L.lines = Lines(f); };
    L.onClose = function (f) { L.closed = f; };
    L.open = function () {
      return port.open({baudRate: baud || 115200}).then(function () {
        L.alive = true; L.writer = port.writable.getWriter();
        (function pump() {
          L.reader = port.readable.getReader();
          (function next() {
            L.reader.read().then(function (r) {
              if (r.done) { L.reader.releaseLock(); return finish(); }
              if (L.lines) L.lines(text(r.value));
              next();
            }, function () { finish(); });
          })();
        })();
      });
    };
    function finish() { if (!L.alive) return; L.alive = false; if (L.closed) L.closed(); }
    L.write = function (s) { return L.writer.write(bytes(s)); };
    L.close = function () {
      L.alive = false;
      var p = Promise.resolve();
      try { if (L.reader) p = L.reader.cancel().catch(function () {}); } catch (e) { /* already gone */ }
      return p.then(function () { try { L.writer.releaseLock(); } catch (e) { /* */ } return port.close(); }).catch(function () {});
    };
    return L;
  }
  function pickSerial(android) {
    var opts = {allowedBluetoothServiceClassIds: [SPP]};
    if (android) opts.filters = [{bluetoothServiceClassId: SPP}];   // Android lists Bluetooth serial only
    return nav().serial.requestPort(opts);
  }

  function bleLink(device) {
    var L = {kind: "ble", label: "Bluetooth LE", lines: null, closed: null, rx: null, alive: false, q: Promise.resolve()};
    L.onLine = function (f) { L.lines = Lines(f); };
    L.onClose = function (f) { L.closed = f; };
    L.open = function () {
      device.addEventListener("gattserverdisconnected", function () { if (L.alive) { L.alive = false; if (L.closed) L.closed(); } });
      return device.gatt.connect().then(function (srv) {
        var i = 0;
        function tryOne() {
          if (i >= BLE.length) throw new Error("this Bluetooth device has no serial service Lite knows");
          var b = BLE[i++];
          return srv.getPrimaryService(b.svc).then(function (s) {
            return Promise.all([s.getCharacteristic(b.rx), s.getCharacteristic(b.tx)]);
          }).then(function (cs) {
            L.rx = cs[0];
            cs[1].addEventListener("characteristicvaluechanged", function (e) {
              if (L.lines) L.lines(text(new Uint8Array(e.target.value.buffer)));
            });
            return cs[1].startNotifications();
          }, tryOne);
        }
        return tryOne();
      }).then(function () { L.alive = true; });
    };
    // BLE carries 20 bytes a packet on the oldest modules: queue the chunks in order
    L.write = function (s) {
      var b = bytes(s);
      for (var o = 0; o < b.length; o += 20) (function (chunk) {
        L.q = L.q.then(function () { return L.rx.writeValueWithoutResponse ? L.rx.writeValueWithoutResponse(chunk) : L.rx.writeValue(chunk); });
      })(b.slice(o, o + 20));
      return L.q;
    };
    L.close = function () { L.alive = false; try { device.gatt.disconnect(); } catch (e) { /* */ } return Promise.resolve(); };
    return L;
  }
  function pickBle() {
    return nav().bluetooth.requestDevice({acceptAllDevices: true, optionalServices: BLE.map(function (b) { return b.svc; })});
  }

  // FluidNC: its WebSocket carries the console both ways (port 80 on 3.7 and later, 81 before)
  function host(h) { return String(h || "").trim().replace(/^[a-z]+:\/\//i, "").replace(/\/.*$/, ""); }
  function wifiLink(addr, WS) {
    var h = host(addr), L = {kind: "wifi", label: "WiFi " + h, host: h, lines: null, closed: null, ws: null, alive: false};
    WS = WS || (typeof WebSocket !== "undefined" ? WebSocket : null);
    L.onLine = function (f) { L.lines = Lines(f); };
    L.onClose = function (f) { L.closed = f; };
    function attempt(url) {
      return new Promise(function (ok, no) {
        var ws, done = false;
        try { ws = new WS(url); } catch (e) { return no(e); }
        ws.binaryType = "arraybuffer";
        var t = setTimeout(function () { if (!done) { done = true; try { ws.close(); } catch (e) { /* */ } no(new Error("no answer")); } }, 4000);
        ws.onopen = function () { if (done) return; done = true; clearTimeout(t); ok(ws); };
        ws.onerror = function () { if (done) return; done = true; clearTimeout(t); no(new Error("refused")); };
      });
    }
    L.open = function () {
      return attempt("ws://" + h + "/").catch(function () { return attempt("ws://" + h + ":81/"); }).then(function (ws) {
        L.ws = ws; L.alive = true;
        ws.onmessage = function (e) {
          var s = typeof e.data === "string" ? e.data : text(new Uint8Array(e.data));
          if (/^(currentID|CURRENT_ID|activeID|ACTIVE_ID|PING):/.test(s)) return;   // the WebUI's own bookkeeping
          if (L.lines) L.lines(/\n$/.test(s) ? s : s + "\n");
        };
        ws.onclose = function () { if (L.alive) { L.alive = false; if (L.closed) L.closed(); } };
      });
    };
    // binary frames go into FluidNC's console byte for byte, so override bytes (0x90 and up) arrive whole
    L.write = function (s) { L.ws.send(bytes(s)); return Promise.resolve(); };
    L.close = function () { L.alive = false; try { L.ws.close(); } catch (e) { /* */ } return Promise.resolve(); };
    return L;
  }

  // SD upload, the way FluidNC's own page does it. From the machine's own page the answer can be
  // read; from a file on the PC it can't (no-cors), so the card's list is checked after.
  function upload(addr, name, gcode, opt) {
    opt = opt || {};
    var f = opt.fetch || fetch, h = host(addr), same = typeof location !== "undefined" && location.host === h && location.protocol === "http:";
    var blob = new Blob([gcode], {type: "text/plain"}), fd = new FormData();
    fd.append("path", "/");
    fd.append("/" + name + "S", String(blob.size));
    fd.append("myfile[]", blob, "/" + name);
    var init = {method: "POST", body: fd};
    if (!same) init.mode = "no-cors";
    if (opt.lna) init.targetAddressSpace = "local";   // newer Edge/Chrome: may ask to reach devices on your network
    return f((same ? "" : "http://" + h) + "/upload", init).then(function (r) {
      if (same && r && r.ok === false) throw new Error("the machine answered " + r.status);
      return {confirmed: same};
    });
  }

  // ---------------------------------------------------------------- GRBL on top of a link
  function parseStatus(s) {   // <Idle|MPos:0.000,0.000,0.000|FS:0,0|WCO:...|Ov:100,100,100|SD:12.3,/job.nc>
    var m = /^<([^|>]+)\|?(.*)>$/.exec(s); if (!m) return null;
    var st = {state: m[1].split(":")[0], sub: m[1].split(":")[1] || ""};
    m[2].split("|").forEach(function (f) {
      var k = f.split(":")[0], v = f.slice(k.length + 1), n = v.split(",").map(Number);
      if (k === "MPos" || k === "WPos" || k === "WCO") st[k] = n.slice(0, 3);
      else if (k === "FS" || k === "F") { st.feed = n[0]; st.rpm = n[1] || 0; }
      else if (k === "Ov") st.ov = n;
      else if (k === "Bf") st.bf = n;
      else if (k === "Ln") st.ln = n[0];
      else if (k === "SD") { st.sd = n[0]; st.sdFile = v.split(",").slice(1).join(","); }
      else if (k === "Pn") st.pins = v;
    });
    return st;
  }
  var ERR = {1: "a letter without a number", 2: "a bad number", 3: "a $ command it doesn't know", 8: "a command only allowed when idle",
             9: "G-code locked out by an alarm (unlock or home first)", 15: "a jog past the machine's travel", 20: "a G-code it doesn't support",
             22: "no feed rate set", 33: "an arc it can't make", 24: "two codes that clash on one line"};
  var ALARM = {1: "hard limit hit", 2: "the move is past the machine's travel", 3: "reset while moving (position lost)", 4: "probe already touching",
               5: "the probe didn't touch", 8: "homing couldn't clear the switch", 9: "homing didn't find a switch"};
  function clean(line) {   // what goes down the wire: comments and spaces out, upper case
    line = String(line).trim();
    if (line.charAt(0) === "$") return line;   // $ commands keep their case (file names, settings)
    return line.replace(/\([^)]*\)/g, "").replace(/;.*$/, "").replace(/\s+/g, "").toUpperCase();
  }

  function Machine(link, opt) {
    opt = opt || {};
    var M = {link: link, status: null, wco: [0, 0, 0], log: [], job: null, on: {}};
    var waiting = [], every = opt.poll || 250, timer = null, inflight = 0;
    function emit(k, v) { (M.on[k] || []).forEach(function (f) { try { f(v); } catch (e) { /* a page handler's problem */ } }); }
    M.listen = function (k, f) { (M.on[k] = M.on[k] || []).push(f); };
    function note(dir, s) { M.log.push(dir + " " + s); if (M.log.length > 200) M.log.shift(); emit("log", dir + " " + s); }
    link.onLine(function (line) {
      if (line.charAt(0) === "<") {
        var st = parseStatus(line); if (!st) return;
        if (st.WCO) M.wco = st.WCO;
        if (st.MPos && !st.WPos) st.WPos = st.MPos.map(function (v, i) { return v - M.wco[i]; });
        if (st.WPos && !st.MPos) st.MPos = st.WPos.map(function (v, i) { return v + M.wco[i]; });
        M.status = st; emit("status", st);
        return;
      }
      note("<", line);
      if (line === "ok" || /^error:/.test(line)) return reply(line);
      var a = /^ALARM:(\d+)/.exec(line);
      if (a) { if (M.job) M.job.fail("Alarm " + a[1] + ": " + (ALARM[a[1]] || "see the controller's manual")); emit("alarm", +a[1]); }
      if (/^Grbl|^\[MSG:.*FluidNC|^GrblHAL/i.test(line)) emit("hello", line);
    });
    link.onClose(function () { stopPoll(); if (M.job) M.job.fail("the link to the machine closed"); emit("closed"); });

    function reply(line) {
      var w = waiting.shift();
      if (w) { inflight -= w.len; if (w.done) w.done(line); }
      if (M.job) M.job.ack(line, w);
    }
    M.realtime = function (ch) { return link.write(ch); };
    // a command line, counted against the controller's buffer; resolves with ok / error:n
    M.send = function (line) {
      var l = clean(line);
      if (!l) return Promise.resolve("ok");
      return new Promise(function (ok) {
        waiting.push({len: l.length + 1, line: l, done: ok}); inflight += l.length + 1;
        note(">", l); link.write(l + "\n");
      });
    };
    M.free = function () { return RX - inflight; };
    function startPoll() { stopPoll(); timer = setInterval(function () { link.write(RT.status); }, every); }
    function stopPoll() { if (timer) clearInterval(timer); timer = null; }
    M.start = function () { startPoll(); link.write("\n"); link.write(RT.status); return M; };
    M.stopPolling = stopPoll;
    M.hold = function () { return M.realtime(RT.hold); };
    M.resume = function () { return M.realtime(RT.resume); };
    // stop: hold first so the axes slow down, then a soft reset (which drops what's queued)
    M.stop = function () {
      if (M.job) M.job.cancel("stopped");
      M.realtime(RT.hold);
      return new Promise(function (ok) {
        setTimeout(function () { M.realtime(RT.reset); waiting = []; inflight = 0; ok(); }, opt.stopDelay === undefined ? 300 : opt.stopDelay);
      });
    };
    M.unlock = function () { return M.send("$X"); };
    M.home = function () { return M.send("$H"); };
    // jog in the job's units; a jog is cancelled by 0x85 the moment it's stopped
    M.jog = function (axes, units, feed) {
      var parts = Object.keys(axes).map(function (k) { return k.toUpperCase() + num(axes[k]); }).join("");
      return M.send("$J=G91" + (units === "in" ? "G20" : "G21") + parts + "F" + Math.round(feed));
    };
    M.jogCancel = function () { return M.realtime(RT.jogCancel); };
    M.zero = function (axes) { return M.send("G10L20P0" + axes.map(function (a) { return a.toUpperCase() + "0"; }).join("")); };
    M.gotoZero = function (safe, units) {
      var u = units === "in" ? "G20" : "G21";
      return M.send(u + "G90G0Z" + num(safe)).then(function () { return M.send("G0X0Y0"); });
    };
    M.close = function () { stopPoll(); return link.close(); };

    // stream a program: send lines while they fit in the buffer, one more for every ok
    M.stream = function (gcode, cb) {
      cb = cb || {};
      var lines = String(gcode).split(/\r?\n/).map(clean).filter(Boolean);
      var J = {total: lines.length, sent: 0, acked: 0, error: null, over: false, startedAt: Date.now()};
      function pump() {
        while (!J.over && J.sent < lines.length && lines[J.sent].length + 1 <= RX - inflight) {
          var l = lines[J.sent++];
          waiting.push({len: l.length + 1, line: l, n: J.sent}); inflight += l.length + 1;
          link.write(l + "\n");
        }
      }
      J.ack = function (line, w) {
        if (J.over || !w || !w.n) return;
        J.acked++;
        if (/^error:/.test(line)) {
          var code = +line.split(":")[1];
          J.fail("line " + w.n + " (" + w.line + ") was refused: error " + code + (ERR[code] ? ", " + ERR[code] : ""), w.n);
          M.realtime(RT.hold);
          return;
        }
        if (cb.progress) cb.progress(J);
        if (J.acked === lines.length) { J.over = true; M.job = null; if (cb.done) cb.done(J); return; }
        pump();
      };
      J.fail = function (why, n) { if (J.over) return; J.over = true; J.error = why; J.line = n || null; M.job = null; if (cb.fail) cb.fail(J); };
      J.cancel = function (why) { if (J.over) return; J.over = true; J.error = why; M.job = null; if (cb.fail) cb.fail(J); };
      M.job = J; pump();
      return J;
    };
    return M;
  }

  // ---------------------------------------------------------------- file names for SD cards and sticks
  // short, plain names: offline controllers show about 20 characters and choke on spaces
  function sdName(base, ext) {
    var b = String(base || "job").toLowerCase().replace(/\.(nc|gcode|tap|ngc|txt)$/, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "job";
    return b.slice(0, 20).replace(/_$/, "") + (ext || ".nc");
  }

  C.link = {can: can, pickSerial: pickSerial, serialLink: serialLink, pickBle: pickBle, bleLink: bleLink, wifiLink: wifiLink,
            upload: upload, Machine: Machine, parseStatus: parseStatus, clean: clean, sdName: sdName, host: host,
            RT: RT, RX: RX, ERR: ERR, ALARM: ALARM, BLE: BLE, SPP: SPP};
})(CSL);
