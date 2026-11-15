// G-code emitting toolpath builders (ported from cncops/box-panel-gcode-2bit.html).
// Depths are positive numbers into the material; Z = -depth, Z0 = stock top.
var Paths = (function(){
  const ENTRY_CLEAR = 1;   // rapid down to this far above stock / cut floor, then feed-plunge
  const SPINUP_S = 3;

  // G-code number: 3 decimals max, no float noise, never "-0"
  function f3(v){ return String(+(+v).toFixed(3)); }

  // Depths for successive passes down to `total`, e.g. 12.2 @ 1 -> [1, 2, ... 12, 12.2]
  function buildPasses(total, step){
    const depths = [];
    let z = 0;
    while (z < total - 1e-6){
      z = Math.min(z + step, total);
      depths.push(Math.round(z*1000)/1000);
    }
    return depths;
  }
  // Same, starting from an already-cut floor at depth `from`.
  function passesFrom(from, total, step){
    return buildPasses(total - from, step).map(d=> Math.round((d + from)*1000)/1000);
  }

  function Job(o){
    this.lines = [];
    this.safeZ = o.safeZ;
    this.feed = f3(o.feed);
    this.plunge = f3(o.plunge);
  }
  // Operation marker; the preview parser colours toolpaths by it.
  Job.prototype.op = function(name){ this.lines.push(`(OP ${name})`); };
  Job.prototype.retract = function(){ this.lines.push(`G0 Z${f3(this.safeZ)}`); };

  // Retract, rapid over (x,y) and straight back down to ENTRY_CLEAR above `floor` (how deep
  // this spot is already cleared, 0 = untouched stock), then feed only the last stretch to
  // `first`. If the spot is cleared below `first`, the rapid goes all the way.
  Job.prototype.enterAt = function(x, y, floor, first){
    const rapidTo = Math.min(first, floor - ENTRY_CLEAR);
    this.retract();
    this.lines.push(`G0 X${f3(x)} Y${f3(y)}`, `G0 Z${f3(-rapidTo)}`);
    if (rapidTo < first - 1e-6) this.lines.push(`G1 Z${f3(-first)} F${this.plunge}`);
  };

  // Mills `path` once per depth, every layer from path[0] in the same direction. A closed
  // path steps straight down where it ends; an open one lifts just above the floor it has
  // cut, rapids back over the cleared area (pockets here are convex) and feeds down.
  Job.prototype.millLayers = function(path, depths, floor){
    const L = this.lines, p0 = path[0], pe = path[path.length-1];
    const closed = Math.abs(p0.x-pe.x) < 1e-9 && Math.abs(p0.y-pe.y) < 1e-9;
    this.enterAt(p0.x, p0.y, floor, depths[0]);
    depths.forEach((d, i)=>{
      if (i){
        if (!closed){
          L.push(`G0 Z${f3(ENTRY_CLEAR - depths[i-1])}`);
          L.push(`G0 X${f3(p0.x)} Y${f3(p0.y)}`);
        }
        L.push(`G1 Z${f3(-d)} F${this.plunge}`);
      }
      for (let j=1; j<path.length; j++) L.push(`G1 X${f3(path[j].x)} Y${f3(path[j].y)} F${this.feed}`);
    });
    this.retract();
  };

  // Closed outline loop (Geom.roundedRectLoop vertices) cut layer by layer. Tab zones stop at
  // depth `tabTop` (null = no tabs); once cut down to it they are rapided over. `floor` is
  // how deep the surface around the loop has already been faced (0 = stock top).
  Job.prototype.profile = function(loop, depths, tabTop, floor = 0){
    const L = this.lines, tabs = tabTop != null;
    this.enterAt(loop[0].x, loop[0].y, floor, depths[0]);
    let cur = depths[0], prev = floor;
    for (const d of depths){
      const zTab = tabs ? Math.min(d, tabTop) : d;
      for (let i=0; i<loop.length-1; i++){
        const target = loop[i].inTab ? zTab : d;
        if (Math.abs(cur - target) > 1e-6){
          if (target < cur) L.push(`G0 Z${f3(-target)}`);        // up onto a tab
          else {
            // past a tab: the previous layer already cut this spot down to prev
            if (prev > cur + 1e-6) L.push(`G0 Z${f3(-prev)}`);
            L.push(`G1 Z${f3(-target)} F${this.plunge}`);
          }
          cur = target;
        }
        const overTab = loop[i].inTab && Math.min(prev, tabTop) >= zTab - 1e-6;
        L.push(overTab ? `G0 X${f3(loop[i+1].x)} Y${f3(loop[i+1].y)}`
                       : `G1 X${f3(loop[i+1].x)} Y${f3(loop[i+1].y)} F${this.feed}`);
      }
      prev = d;
    }
    this.retract();
  };

  // Rectangular rings [a,b,c,d] (x a..b, y c..d) of cutter centres joined into one continuous
  // spiral. Each ring runs three sides from its lower-left corner; the fourth slants across to
  // the next ring's lower-left corner. Counter-clockwise = climb on the pocket wall.
  function spiralPath(rings){
    const pts = [];
    const add = (x, y)=>{
      const l = pts[pts.length-1];
      if (!l || Math.abs(l.x-x) > 1e-9 || Math.abs(l.y-y) > 1e-9) pts.push({x, y});
    };
    rings.forEach(([a,b,c,d], j)=>{
      if (!j) add(a, c);
      add(b, c); add(b, d); add(a, d);
      const [na,,nc] = rings[Math.min(j+1, rings.length-1)];
      add(na, nc);
    });
    return pts;
  }

  // Centre-out spiral clearing rectangle x0..x1 / y0..y1 of cutter centres. The first ring is
  // the centre line itself, the last runs on the rectangle (the pocket walls), rings at most
  // `maxStep` apart. A wide strip is built turned a quarter turn and turned back.
  function centreOutRect(x0, x1, y0, y1, maxStep){
    if (x1-x0 > y1-y0)
      return centreOutRect(y0, y1, -x1, -x0, maxStep).map(p=>({x:-p.y, y:p.x}));
    const short = x1-x0;
    if (short < 1e-6) return [{x:x0, y:y0}, {x:x1, y:y1}];
    const n = Math.ceil(short/2/maxStep - 1e-9), g = short/2/n;
    const rings = [];
    for (let i=0; i<=n; i++){
      const inset = short/2 - i*g;
      rings.push([x0+inset, x1-inset, y0+inset, y1-inset]);
    }
    return spiralPath(rings);
  }

  function fileStart(title, notes, spindle, safeZ){
    return [`(${title})`, ...notes.map(n=>`(${n.replace(/[()]/g, '')})`),
      'G21 G90 G17 G94', `G0 Z${f3(safeZ)}`, `M3 S${Math.round(spindle)}`, `G4 P${SPINUP_S}`];
  }
  function fileEnd(head, lines, safeZ){
    return [...head, ...lines, `G0 Z${f3(safeZ)}`, 'M5', 'M30'].join('\n') + '\n';
  }

  return {ENTRY_CLEAR, f3, buildPasses, passesFrom, Job, centreOutRect, fileStart, fileEnd};
})();
