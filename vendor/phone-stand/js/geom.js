// Plane geometry for the phone stand: outline loops with holding tabs, convex polygon
// inset + scanlines (horn), stadium rings (speaker port, dowel holes). Units mm, +Y away.
var Geom = (function(){
  const EPS = 1e-9;

  // Number of holding tabs on a straight edge whose cut path is `len` long. `zone` is the
  // tab's length on the cutter path (solid tab + one tool Ø). Each tab needs 2 zones of
  // full-depth cut around it; tabs are spread ~`spacing` apart on long edges.
  function tabsForEdge(len, zone, spacing){
    const maxFit = Math.floor(len / (zone*3));
    if (maxFit < 1) return 0;
    return Math.min(maxFit, Math.max(1, Math.round(len / spacing)));
  }

  // Points along an arc from angle a0 to a1 (radians), start point excluded, end included.
  function arcPts(cx, cy, r, a0, a1, maxSeg){
    const n = Math.max(8, Math.ceil(Math.abs(a1-a0)*r/maxSeg));
    const pts = [];
    for (let i=1; i<=n; i++){
      const a = a0 + (a1-a0)*i/n;
      pts.push({x:cx + r*Math.cos(a), y:cy + r*Math.sin(a)});
    }
    return pts;
  }

  // Closed clockwise loop around the rounded rectangle x0..x1 / y0..y1 (corner radius r),
  // which is climb milling for an outside profile with a CW spindle. Each vertex describes
  // the segment FROM it to the next; .inTab marks holding-tab zones (straight sides only).
  // Starts at the bottom of the left side; the last vertex repeats the first.
  function roundedRectLoop(x0, y0, x1, y1, r, tabs){
    r = Math.max(0, Math.min(r, (x1-x0)/2, (y1-y0)/2));
    const verts = [];
    let tabCount = 0;
    const side = (ax, ay, bx, by)=>{
      const L = Math.hypot(bx-ax, by-ay);
      if (L < EPS) return;
      const n = tabs ? tabsForEdge(L, tabs.zone, tabs.spacing) : 0;
      tabCount += n;
      const h = n ? (tabs.zone/2)/L : 0;
      const spans = [];
      for (let i=0; i<n; i++){ const c = (i+0.5)/n; spans.push([c-h, c+h]); }
      const ts = [0, ...spans.flat()];
      ts.forEach((t, i)=>{
        const mid = (t + (i+1 < ts.length ? ts[i+1] : 1)) / 2;
        verts.push({x:ax+(bx-ax)*t, y:ay+(by-ay)*t, inTab: spans.some(([a,b])=> mid > a && mid < b)});
      });
    };
    const corner = (cx, cy, a0, a1)=>{
      if (r < EPS) return;
      verts.push({x:cx + r*Math.cos(a0), y:cy + r*Math.sin(a0), inTab:false});
      arcPts(cx, cy, r, a0, a1, 0.8).slice(0, -1).forEach(q=> verts.push({x:q.x, y:q.y, inTab:false}));
    };
    const P = Math.PI;
    side(x0, y0+r, x0, y1-r);  corner(x0+r, y1-r, P, P/2);
    side(x0+r, y1, x1-r, y1);  corner(x1-r, y1-r, P/2, 0);
    side(x1, y1-r, x1, y0+r);  corner(x1-r, y0+r, 0, -P/2);
    side(x1-r, y0, x0+r, y0);  corner(x0+r, y0+r, -P/2, -P);
    verts.push({x:verts[0].x, y:verts[0].y, inTab:false});
    return {verts, tabCount};
  }

  // Convex polygon (counter-clockwise, open) moved in by d on every side; null if it vanishes.
  function insetConvex(poly, d){
    const n = poly.length, lines = [];
    for (let i=0; i<n; i++){
      const a = poly[i], b = poly[(i+1)%n], L = Math.hypot(b.x-a.x, b.y-a.y);
      if (L < EPS) return null;
      const dx = (b.x-a.x)/L, dy = (b.y-a.y)/L;
      lines.push({px:a.x - dy*d, py:a.y + dx*d, dx, dy});   // left normal = inward for CCW
    }
    const out = [];
    for (let i=0; i<n; i++){
      const A = lines[(i+n-1)%n], B = lines[i];
      const den = A.dx*B.dy - A.dy*B.dx;
      if (Math.abs(den) < EPS) return null;
      const t = ((B.px-A.px)*B.dy - (B.py-A.py)*B.dx) / den;
      out.push({x:A.px + A.dx*t, y:A.py + A.dy*t});
    }
    // every inset edge must still run the same way as the original one
    for (let i=0; i<n; i++){
      const a = out[i], b = out[(i+1)%n];
      if ((b.x-a.x)*lines[i].dx + (b.y-a.y)*lines[i].dy <= 1e-6) return null;
    }
    return out;
  }

  // [xmin, xmax] where horizontal line y crosses convex polygon `poly`, or null.
  function spanAt(poly, y){
    let lo = Infinity, hi = -Infinity;
    for (let i=0; i<poly.length; i++){
      const a = poly[i], b = poly[(i+1)%poly.length];
      if ((a.y-y)*(b.y-y) > 0) continue;
      if (Math.abs(b.y-a.y) < EPS){ lo = Math.min(lo, a.x, b.x); hi = Math.max(hi, a.x, b.x); continue; }
      const x = a.x + (b.x-a.x)*(y-a.y)/(b.y-a.y);
      lo = Math.min(lo, x); hi = Math.max(hi, x);
    }
    return lo <= hi ? [lo, hi] : null;
  }

  // Clearing path for convex pocket `poly` (CCW) with a cutter of radius R: zig-zag rows
  // along X at most `step` apart over the cutter-centre region, then one counter-clockwise
  // (climb) lap of that region's edge to finish the walls. One open path, or null if the
  // pocket is too narrow for the cutter anywhere.
  function convexClearPath(poly, R, step){
    const inner = insetConvex(poly, R);
    if (!inner) return null;
    const ys = inner.map(q=>q.y), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const n = Math.max(1, Math.ceil((y1-y0)/step - 1e-9));
    const pts = [];
    for (let k=0; k<=n; k++){
      // pull the end rows a hair inside so they don't land exactly on a vertex
      const y = k === 0 ? y0 + 1e-7 : k === n ? y1 - 1e-7 : y0 + (y1-y0)*k/n;
      const s = spanAt(inner, y);
      if (!s) continue;
      if (k % 2) pts.push({x:s[1], y}, {x:s[0], y});
      else       pts.push({x:s[0], y}, {x:s[1], y});
    }
    const last = pts[pts.length-1];
    let s = 0, best = Infinity;
    inner.forEach((q, i)=>{ const d = Math.hypot(q.x-last.x, q.y-last.y); if (d < best){ best = d; s = i; } });
    for (let i=0; i<=inner.length; i++) pts.push(inner[(s+i) % inner.length]);
    return pts;
  }

  // Centre-out clearing of a stadium of cutter centres: straight core cx-a..cx+a at cy with
  // radius rr around it (a = 0 makes it a circle). Rings ρ = 0..rr at most `step` apart, each
  // run counter-clockwise (climb on the wall) from its bottom-middle point, stepping straight
  // out to the next ring. One open path; a single point when a = rr = 0 (plain plunge).
  function stadiumPath(cx, cy, a, rr, step){
    const pts = [];
    const add = (x, y)=>{
      const l = pts[pts.length-1];
      if (!l || Math.abs(l.x-x) > EPS || Math.abs(l.y-y) > EPS) pts.push({x, y});
    };
    const n = rr > EPS ? Math.ceil(rr/step - 1e-9) : 0;
    for (let k=0; k<=n; k++){
      const p = n ? rr*k/n : 0;
      add(cx, cy-p);
      if (p < EPS){ add(cx+a, cy); add(cx-a, cy); add(cx, cy); continue; }
      add(cx+a, cy-p);
      arcPts(cx+a, cy, p, -Math.PI/2, Math.PI/2, 0.5).forEach(q=> add(q.x, q.y));
      add(cx-a, cy+p);
      arcPts(cx-a, cy, p, Math.PI/2, 3*Math.PI/2, 0.5).forEach(q=> add(q.x, q.y));
      add(cx, cy-p);
    }
    return pts;
  }

  return {tabsForEdge, arcPts, roundedRectLoop, insetConvex, spanAt, convexClearPath, stadiumPath};
})();
