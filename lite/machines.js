// ---- Cheese Shop Lite: machine profiles ----
// A profile fills a job's machine settings (output, units, heights, speeds) and knows the machine's
// work area, so a job that can't fit is flagged before it is cut. Sizes are the makers' nominal
// figures: each preset says "check" where a number is a safe guess, and every one can be edited.
(function (C) {
  "use strict";
  var IN = 25.4;
  // dial -> rpm. Carbide 3D's chart for its Compact Router (an estimate, per Carbide 3D); Makita RT0701C's
  var DIALS = {
    carbide: [[1, 10000], [2, 14000], [3, 18000], [4, 23000], [5, 27000], [6, 32000]],
    makita: [[1, 10000], [2, 12000], [3, 17000], [4, 22000], [5, 27000], [6, 30000]]
  };
  function P(id, name, aliases, o) {
    return Object.assign({id: id, name: name, aliases: aliases, post: "grbl", units: "mm", area: [300, 300, 75], check: [],
                          max_feed: 5000, max_z_feed: 1500, rapid: 5000, spindle: "pwm", rpm: [0, 24000], dial: null,
                          tool_change: "pause", probe: "none", plate_t: 15, safe_z: 5, clearance: 1, zero: "front-left", preset: true}, o);
  }
  var inch = function (x, y, z) { return [x * IN, y * IN, z * IN]; };
  var router = {spindle: "router", rpm: [10000, 32000], dial: "carbide"};
  var PRESETS = [
    P("sim", "Generic Sim (no machine)", ["sim", "simulator", "generic sim", "generic", "no machine", "test", "pretend", "virtual"],
      {area: [10000, 10000, 1000], max_feed: 100000, max_z_feed: 100000, rapid: 5000, sim: true, rpm: [0, 30000]}),
    P("grbl", "Generic GRBL", ["grbl", "generic grbl", "grbl 1.1", "arduino cnc"], {check: ["area"]}),
    P("fluidnc", "Generic FluidNC", ["fluidnc", "fluid nc", "esp32 cnc", "generic fluidnc"], {post: "fluidnc", check: ["area"]}),
    P("tinybee", "TinyBee FluidNC", ["tinybee", "tiny bee", "mks tinybee"], {post: "fluidnc", check: ["area", "feeds"]}),
    P("so4", "Shapeoko 4 Standard", ["shapeoko 4", "shapeoko4", "so4", "shapeoko 4 standard", "shapeoko"],
      Object.assign({units: "in", area: inch(16, 16, 3), check: ["Z travel"], safe_z: 0.25 * IN, clearance: 0.04 * IN}, router)),
    P("so4xl", "Shapeoko 4 XL", ["shapeoko 4 xl", "so4 xl", "shapeoko xl", "xl"],
      Object.assign({units: "in", area: inch(33, 16, 3), check: ["Y travel", "Z travel"], safe_z: 0.25 * IN, clearance: 0.04 * IN}, router)),
    P("so4xxl", "Shapeoko 4 XXL", ["shapeoko 4 xxl", "so4 xxl", "shapeoko xxl", "xxl"],
      Object.assign({units: "in", area: inch(33, 33, 3), check: ["Z travel"], safe_z: 0.25 * IN, clearance: 0.04 * IN}, router)),
    P("so5_2x2", "Shapeoko 5 Pro 2x2", ["shapeoko 5 pro 2x2", "shapeoko 5 2x2", "so5 2x2", "shapeoko 5 pro 2 x 2"],
      Object.assign({units: "in", area: inch(24, 24, 4), check: ["Z travel"], max_feed: 10000, rapid: 10000, safe_z: 0.25 * IN, clearance: 0.04 * IN}, router)),
    P("so5_4x2", "Shapeoko 5 Pro 4x2", ["shapeoko 5 pro 4x2", "shapeoko 5 4x2", "so5 4x2", "shapeoko 5 pro 4 x 2", "shapeoko 5 pro", "shapeoko 5"],
      Object.assign({units: "in", area: inch(48, 24, 4), check: ["Z travel"], max_feed: 10000, rapid: 10000, safe_z: 0.25 * IN, clearance: 0.04 * IN}, router)),
    P("so5_4x4", "Shapeoko 5 Pro 4x4", ["shapeoko 5 pro 4x4", "shapeoko 5 4x4", "so5 4x4", "shapeoko 5 pro 4 x 4"],
      Object.assign({units: "in", area: inch(48, 48, 4), check: ["Z travel"], max_feed: 10000, rapid: 10000, safe_z: 0.25 * IN, clearance: 0.04 * IN}, router)),
    P("hdm", "Shapeoko HDM", ["shapeoko hdm", "hdm"],
      Object.assign({units: "in", area: inch(27, 21, 4), check: ["Z travel"], max_feed: 10000, rapid: 10000, safe_z: 0.25 * IN, clearance: 0.04 * IN}, router)),
    P("longmill", "Sienci LongMill MK2 30x30", ["longmill", "long mill", "sienci", "longmill mk2"],
      {units: "in", area: inch(30, 30, 3.5), check: ["area"], spindle: "router", rpm: [10000, 30000], dial: "makita", max_feed: 4000, rapid: 4000, safe_z: 0.25 * IN, clearance: 0.04 * IN}),
    P("onefinity", "Onefinity Woodworker", ["onefinity", "one finity", "woodworker", "onefinity woodworker"],
      {units: "in", area: inch(32, 32, 5), check: ["area"], spindle: "router", rpm: [10000, 30000], dial: "makita", max_feed: 10000, rapid: 10000, safe_z: 0.25 * IN, clearance: 0.04 * IN}),
    P("xcarve", "X-Carve 1000", ["x-carve", "xcarve", "x carve", "inventables"],
      {units: "in", area: inch(30, 30, 2.5), check: ["area"], spindle: "router", rpm: [10000, 30000], dial: "makita", max_feed: 4000, rapid: 4000, safe_z: 0.25 * IN, clearance: 0.04 * IN}),
    P("g3018", "Genmitsu 3018", ["3018", "genmitsu 3018", "sainsmart 3018", "cnc 3018", "3018 pro"],
      {area: [300, 180, 45], max_feed: 1000, max_z_feed: 500, rapid: 1000, rpm: [0, 10000], check: ["area"]}),
    P("g4040", "Genmitsu 4040", ["4040", "genmitsu 4040", "sainsmart 4040", "4040 pro"],
      {area: [400, 400, 75], max_feed: 2500, max_z_feed: 800, rapid: 2500, rpm: [0, 10000], check: ["area"]})
  ];
  var KEY = "cheeseshop.lite.machines.v1";

  function store() { try { return typeof localStorage !== "undefined" ? localStorage : null; } catch (e) { return null; } }
  function load() {
    var s = store(), own = [];
    if (s) { try { own = JSON.parse(s.getItem(KEY) || "[]"); } catch (e) { own = []; } }
    return {own: own, all: own.concat(PRESETS)};
  }
  function save(own) { var s = store(); if (s) s.setItem(KEY, JSON.stringify(own)); }
  function byId(id) { return load().all.filter(function (m) { return m.id === id; })[0] || PRESETS[0]; }

  function norm(s) { return (" " + String(s).toLowerCase().replace(/[^a-z0-9.]+/g, " ") + " ").replace(/\s+/g, " "); }
  // the profile a phrase names: the longest alias found in it wins ("shapeoko 4 xxl" over "shapeoko")
  function match(text) {
    var t = norm(text).replace(/(\d)\s*x\s*(\d)/g, "$1x$2"), best = null, len = 0;
    load().all.forEach(function (m) {
      [m.name].concat(m.aliases || []).forEach(function (a) {
        var n = norm(a).replace(/(\d)\s*x\s*(\d)/g, "$1x$2");
        if (t.indexOf(n) >= 0 && n.length > len) { best = m; len = n.length; }
      });
    });
    return best;
  }

  function toUnits(p, mm) { return p.units === "mm" ? mm : C.pyRound(mm / IN, 4); }
  // the job's machine settings from a profile
  function apply(job, p) {
    job.units = p.units;
    job.post = p.post;
    job.safe_z = toUnits(p, p.safe_z);
    job.clearance = toUnits(p, p.clearance);
    job.rapid_rate = toUnits(p, p.rapid);
    job.max_feed = toUnits(p, p.max_feed);
    job.rpm_min = p.rpm[0]; job.rpm_max = p.rpm[1];
    job.tool_change = p.tool_change; job.probe_start = p.probe; job.plate_t = toUnits(p, p.plate_t);
    job.zero = p.zero;
    job.machine_id = p.id;
    return job;
  }
  function dialFor(p, rpm) {
    var t = p.dial && DIALS[p.dial];
    if (!t) return null;
    var best = t[0];
    t.forEach(function (d) { if (Math.abs(d[1] - rpm) < Math.abs(best[1] - rpm)) best = d; });
    return {dial: best[0], rpm: best[1]};
  }
  // problems a finished job has on this machine (sizes in the job's units)
  function check(p, job, result) {
    var out = [], k = (job.units || "mm") === "mm" ? 1 : IN, cb = result && result.bounds;
    if (!cb || p.sim) return out;
    var names = ["X", "Y", "Z"];
    for (var a = 0; a < 3; a++) {
      var span = (cb.max[a] - cb.min[a]) * k;
      if (span > p.area[a] + 0.01)
        out.push(names[a] + " travel of the job is " + fmt(span / k, job) + ", more than the " + p.name + "'s " + fmt(p.area[a] / k, job) +
                 (p.check.indexOf(names[a] + " travel") >= 0 || p.check.indexOf("area") >= 0 ? " (check your machine's real travel)" : ""));
    }
    var mf = 0;
    (result.moves || []).forEach(function (m) { if ((m.kind === "feed" || m.kind === "arc") && m.f > mf) mf = m.f; });
    if (mf * k > p.max_feed + 0.01) out.push("the fastest cut, " + fmt(mf, job) + "/min, is over the " + p.name + "'s " + fmt(p.max_feed / k, job) + "/min");
    Object.keys(job.tools || {}).forEach(function (n) {
      var t = job.tools[n], rpm = +t.rpm;
      if (p.spindle !== "router" && rpm > p.rpm[1]) out.push("T" + n + " asks for " + rpm + " rpm; the spindle tops out at " + p.rpm[1]);
    });
    return out;
  }
  function fmt(v, job) { return C.pyG(C.pyRound(v, (job.units || "mm") === "mm" ? 1 : 3)) + " " + ((job.units || "mm") === "mm" ? "mm" : "in"); }

  C.machines = {PRESETS: PRESETS, DIALS: DIALS, load: load, save: save, byId: byId, match: match, apply: apply, dialFor: dialFor, check: check, KEY: KEY};
})(CSL);
