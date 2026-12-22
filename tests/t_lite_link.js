// Lite's machine link (lite/link.js) against a simulated GRBL and a stand-in FluidNC.
//   node tests/t_lite_link.js <lite folder>
// The simulated GRBL keeps a 128-byte receive buffer and fails the test if Lite ever overfills it,
// answers ok / error, reports status, and obeys hold, resume and reset like the real firmware.
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const LITE = process.argv[2] || path.join(__dirname, "..", "lite");
const ctx = {CSL: {}, console, setTimeout, clearTimeout, setInterval, clearInterval, Promise, Blob, FormData, Uint8Array, Date, Math, String, Number, Object, Array, Error, JSON, RegExp};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(LITE, "link.js"), "utf8"), ctx);
const L = ctx.CSL.link;
let fails = 0, passes = 0;
function ok(c, msg) { if (c) passes++; else { fails++; console.log("FAIL:", msg); } }
const wait = ms => new Promise(r => setTimeout(r, ms));

function SimGrbl(opt) {
  opt = opt || {};
  const S = {rx: "", maxRx: 0, got: [], held: false, state: "Idle", pos: [0, 0, 0], wco: [10, 20, 0], resets: 0, rt: [], line: null, closed: null, dead: false};
  S.onLine = f => { S.line = f; };
  S.onClose = f => { S.closed = f; };
  S.close = () => { S.dead = true; return Promise.resolve(); };
  const out = s => setTimeout(() => S.line && S.line(s), 0);
  S.write = s => {
    for (const ch of s) {
      if (ch === "?") { out(`<${S.held ? "Hold:0" : S.state}|MPos:${S.pos.map(v => v.toFixed(3)).join(",")}|FS:500,12000|WCO:${S.wco.join(",")}>`); continue; }
      if (ch === "!") { S.rt.push("!"); S.held = true; continue; }
      if (ch === "~") { S.rt.push("~"); S.held = false; continue; }
      if (ch === "\x18") { S.rt.push("reset"); S.rx = ""; S.held = false; S.resets++; out("Grbl 1.1h ['$' for help]"); continue; }
      if (ch.charCodeAt(0) >= 0x80) { S.rt.push(ch.charCodeAt(0).toString(16)); continue; }
      S.rx += ch;
      if (S.rx.length > S.maxRx) S.maxRx = S.rx.length;
    }
    return Promise.resolve();
  };
  const tick = setInterval(() => {
    if (S.dead) return clearInterval(tick);
    for (let k = 0; k < (opt.speed || 3); k++) {
      if (S.held) return;
      const i = S.rx.indexOf("\n"); if (i < 0) return;
      const l = S.rx.slice(0, i); S.rx = S.rx.slice(i + 1);
      if (!l) continue;
      S.got.push(l);
      const m = l.match(/([XYZ])(-?[\d.]+)/g); if (m) m.forEach(t => { S.pos["XYZ".indexOf(t[0])] = +t.slice(1); });
      out(/G99/.test(l) ? "error:20" : "ok");
    }
  }, 1);
  return S;
}

(async () => {
  // ---- parsing and names
  const st = L.parseStatus("<Run|MPos:1.000,2.000,3.000|FS:800,12000|Ov:100,90,100|SD:47.5,/box.nc>");
  ok(st.state === "Run" && st.MPos[2] === 3 && st.feed === 800 && st.rpm === 12000 && st.sd === 47.5 && st.sdFile === "/box.nc" && st.ov[1] === 90, "status parse");
  ok(L.parseStatus("<Hold:0|WPos:0,0,0>").sub === "0", "sub-state");
  ok(L.clean("G1 X10 (cut) Y5 ; note") === "G1X10Y5", "clean strips comments and spaces");
  ok(L.clean("$SD/Run=/My.nc") === "$SD/Run=/My.nc", "$ commands keep their case");
  ok(L.sdName("Rectangle Pocket_20261222_1015.nc") === "rectangle_pocket_202.nc", "sd name: " + L.sdName("Rectangle Pocket_20261222_1015.nc"));
  ok(L.sdName("", ".tap") === "job.tap", "sd name empty");
  ok(L.host("http://fluidnc.local/") === "fluidnc.local", "host cleanup");

  // ---- a long program streams whole, in order, without overfilling the buffer
  const prog = ["G21 G90 (start)", "M3 S12000"];
  for (let i = 0; i < 3000; i++) prog.push(`G1 X${(i % 300) / 3} Y${(i % 97) / 7} Z-${(i % 5) / 10} F${800 + (i % 3)}`);
  prog.push("M5", "M30");
  let sim = SimGrbl({speed: 8}), M = L.Machine(sim, {poll: 20, stopDelay: 5}).start();
  let statuses = 0; M.listen("status", () => statuses++);
  let res = await new Promise(r => M.stream(prog.join("\n"), {done: J => r(J), fail: J => r(J)}));
  ok(!res.error && res.acked === prog.length, "stream done: " + (res.error || res.acked));
  ok(sim.maxRx <= 128, "buffer never over 128 bytes (max " + sim.maxRx + ")");
  ok(sim.maxRx > 100, "buffer kept full while streaming (max " + sim.maxRx + ")");
  const want = prog.map(L.clean).filter(Boolean);
  ok(sim.got.slice(-want.length).join("|") === want.join("|"), "every line arrives, in order");
  ok(statuses > 3, "status reports arrive while streaming");
  ok(M.status && Math.abs(M.status.WPos[0] - (M.status.MPos[0] - 10)) < 1e-9, "work position from WCO");
  await M.close();

  // ---- a refused line stops the stream and holds the machine
  const bad = prog.slice(0, 60); bad[50] = "G99 X1";
  sim = SimGrbl(); M = L.Machine(sim, {poll: 50, stopDelay: 5}).start();
  res = await new Promise(r => M.stream(bad.join("\n"), {done: J => r(J), fail: J => r(J)}));
  ok(res.error && res.line === 51 && /error 20/.test(res.error), "error stops at its line: " + res.error);
  ok(sim.rt.includes("!"), "hold sent after an error");
  await M.close();

  // ---- hold and resume mid-job
  sim = SimGrbl({speed: 1}); M = L.Machine(sim, {poll: 50, stopDelay: 5}).start();
  let done = null; const J = M.stream(prog.slice(0, 400).join("\n"), {done: j => { done = j; }, fail: j => { done = j; }});
  await wait(40); M.hold(); await wait(10);
  const a1 = J.acked; await wait(60);
  ok(J.acked === a1 && !done, "no progress while held");
  M.resume();
  for (let t = 0; t < 400 && !done; t++) await wait(10);
  ok(done && !done.error && done.acked === 400, "resumes to the end");
  await M.close();

  // ---- stop: hold, then reset; the job ends as stopped
  sim = SimGrbl({speed: 1}); M = L.Machine(sim, {poll: 50, stopDelay: 5}).start();
  let ended = null; M.stream(prog.join("\n"), {done: j => { ended = j; }, fail: j => { ended = j; }});
  await wait(30); await M.stop();
  ok(ended && ended.error === "stopped", "stop ends the job");
  ok(sim.rt.join(",").indexOf("!,reset") >= 0, "stop sends hold then reset: " + sim.rt.join(","));
  ok(M.free() === L.RX, "buffer count cleared after reset");
  await M.close();

  // ---- pendant commands
  sim = SimGrbl(); M = L.Machine(sim, {poll: 50}).start();
  await M.jog({x: 10, z: -0.5}, "mm", 1000);
  await M.jog({y: 0.1}, "in", 40);
  await M.zero(["x", "y", "z"]);
  await M.gotoZero(5, "mm");
  await M.unlock(); await M.home();
  M.realtime(L.RT.feedUp); M.jogCancel();
  ok(sim.got.includes("$J=G91G21X10Z-0.5F1000"), "jog mm: " + sim.got.join(" "));
  ok(sim.got.includes("$J=G91G20Y0.1F40"), "jog inch");
  ok(sim.got.includes("G10L20P0X0Y0Z0"), "set zero");
  ok(sim.got.includes("G21G90G0Z5") && sim.got.includes("G0X0Y0"), "go to zero lifts first");
  ok(sim.got.includes("$X") && sim.got.includes("$H"), "unlock and home");
  ok(sim.rt.includes("91") && sim.rt.includes("85"), "override and jog cancel bytes: " + sim.rt.join(","));
  await M.close();

  // ---- alarm during a job fails it with words
  sim = SimGrbl({speed: 1}); M = L.Machine(sim, {poll: 50}).start();
  let al = null; M.stream(prog.join("\n"), {fail: j => { al = j; }});
  await wait(20); sim.line("ALARM:1");
  ok(al && /hard limit/.test(al.error), "alarm stops the job: " + (al && al.error));
  await M.close();

  // ---- WiFi: FluidNC's WebSocket (port 80, then 81) and the SD upload
  const opened = [], sent = [];
  class FakeWS {
    constructor(url) {
      opened.push(url); this.url = url;
      setTimeout(() => { if (/:81\//.test(url)) { this.onopen(); setTimeout(() => this.onmessage({data: "currentID:3"}), 1); } else this.onerror(); }, 2);
    }
    send(b) { sent.push(b); const s = String.fromCharCode(...b); if (s === "?") setTimeout(() => this.onmessage({data: "<Idle|MPos:0.000,0.000,0.000|FS:0,0>\n"}), 1); else if (s.endsWith("\n")) setTimeout(() => this.onmessage({data: "ok\n"}), 1); }
    close() { this.closed = true; }
  }
  const w = L.wifiLink("http://192.168.1.50/", FakeWS);
  await w.open();
  ok(opened[0] === "ws://192.168.1.50/" && opened[1] === "ws://192.168.1.50:81/", "tries port 80 then 81: " + opened.join(" "));
  const MW = L.Machine(w, {poll: 30}).start();
  const r = await MW.send("$SD/Run=/box.nc");
  ok(r === "ok", "command over WiFi answered");
  ok(sent.some(b => String.fromCharCode(...b) === "$SD/Run=/box.nc\n"), "run command sent whole");
  MW.realtime(L.RT.spinUp);
  ok(sent.some(b => b.length === 1 && b[0] === 0x9a), "override byte sent as one binary byte");
  await wait(60);
  ok(MW.status && MW.status.state === "Idle", "status over WiFi");
  ok(!MW.log.some(x => /currentID/.test(x)), "WebUI bookkeeping filtered out");
  await MW.close();
  const calls = [];
  const fakeFetch = (url, init) => { calls.push({url, init}); return Promise.resolve({ok: true, status: 200}); };
  const up = await L.upload("192.168.1.50", "box.nc", "G0 X0\nM30\n", {fetch: fakeFetch, lna: true});
  const c = calls[0], fd = c.init.body;
  ok(c.url === "http://192.168.1.50/upload" && c.init.method === "POST" && c.init.mode === "no-cors" && c.init.targetAddressSpace === "local", "upload request: " + c.url);
  ok(fd.get("path") === "/" && fd.get("/box.ncS") === "10" && fd.get("myfile[]").name === "/box.nc", "upload fields match FluidNC's page");
  ok(up.confirmed === false, "a cross-site upload is not claimed as confirmed");

  console.log(`t_lite_link: ${passes} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log("FAIL:", e.stack); process.exit(1); });
