
  // ================================================================ STL relief -> height picture
  // For the guitar's face relief: an STL (binary or ASCII) seen from above, its highest point in
  // each pixel, as the same greyscale picture a loaded image becomes (white = the model's top,
  // black = its lowest point; pixels the model doesn't cover are black too), at most 600 px on
  // the longer side, plus its size in mm so the op can carve it at its own size and height.
  // Upright in the picture = the model's +Y up. CSEngine.stlHeightmap(name, Uint8Array) is called
  // by the page when an STL is loaded; the 'stlmap' engine (base64 in) is the same for tests.
  (function(){
    var MAXPX = 600;
    function triangles(bytes){
      var n = bytes.length, dv = new DataView(bytes.buffer, bytes.byteOffset, n);
      if (n >= 84){
        var count = dv.getUint32(80, true);
        if (84 + 50 * count === n){   // binary
          var t = new Float32Array(count * 9);
          for (var i = 0; i < count; i++)
            for (var k = 0; k < 9; k++) t[i * 9 + k] = dv.getFloat32(84 + i * 50 + 12 + k * 4, true);
          return t;
        }
      }
      var text = '';
      for (var j = 0; j < n; j += 65536) text += String.fromCharCode.apply(null, bytes.subarray(j, Math.min(n, j + 65536)));
      if (!/^\s*solid/i.test(text) || !/vertex/i.test(text)) throw new Error('not an STL file (binary or ASCII)');
      var re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g, v = [], m;
      while ((m = re.exec(text))) v.push(+m[1], +m[2], +m[3]);
      if (v.length % 9) throw new Error('the STL has a broken triangle');
      return Float32Array.from(v);
    }
    function heightmap(name, bytes){
      var t = triangles(bytes), nt = t.length / 9;
      if (!nt) throw new Error('the STL has no triangles');
      var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity, i;
      for (i = 0; i < t.length; i += 3){
        x0 = Math.min(x0, t[i]); x1 = Math.max(x1, t[i]);
        y0 = Math.min(y0, t[i + 1]); y1 = Math.max(y1, t[i + 1]);
        z0 = Math.min(z0, t[i + 2]); z1 = Math.max(z1, t[i + 2]);
      }
      var W = x1 - x0, H = y1 - y0, Z = z1 - z0;
      if (!(W > 0 && H > 0 && Z > 0)) throw new Error('the STL is flat: it needs width, depth and height');
      var px = Math.max(W, H) / MAXPX, w = Math.max(8, Math.round(W / px)), h = Math.max(8, Math.round(H / px));
      var sx = W / w, sy = H / h, top = new Float32Array(w * h).fill(-Infinity);
      for (var f = 0; f < nt; f++){
        var o = f * 9;
        // pixel coords (column right, row down from the model's +Y edge)
        var ax = (t[o] - x0) / sx - 0.5, ay = (y1 - t[o + 1]) / sy - 0.5, az = t[o + 2];
        var bx = (t[o + 3] - x0) / sx - 0.5, by = (y1 - t[o + 4]) / sy - 0.5, bz = t[o + 5];
        var cx = (t[o + 6] - x0) / sx - 0.5, cy = (y1 - t[o + 7]) / sy - 0.5, cz = t[o + 8];
        var den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
        if (Math.abs(den) < 1e-12) continue;   // seen edge-on: its neighbours cover it
        var c0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx))), c1 = Math.min(w - 1, Math.floor(Math.max(ax, bx, cx)));
        var r0 = Math.max(0, Math.ceil(Math.min(ay, by, cy))), r1 = Math.min(h - 1, Math.floor(Math.max(ay, by, cy)));
        for (var r = r0; r <= r1; r++)
          for (var c = c0; c <= c1; c++){
            var l1 = ((by - cy) * (c - cx) + (cx - bx) * (r - cy)) / den;
            var l2 = ((cy - ay) * (c - cx) + (ax - cx) * (r - cy)) / den, l3 = 1 - l1 - l2;
            if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
            var z = l1 * az + l2 * bz + l3 * cz, k = r * w + c;
            if (z > top[k]) top[k] = z;
          }
      }
      var bin = '';
      for (i = 0; i < w * h; i++) bin += String.fromCharCode(top[i] === -Infinity ? 0 : Math.round(255 * (top[i] - z0) / Z));
      return {name: name, w: w, h: h, data: btoa(bin), mm: {w: +W.toFixed(3), h: +H.toFixed(3), z: +Z.toFixed(3)}};
    }
    CSEngine.stlHeightmap = heightmap;
    CSEngine.add('stlmap', function(I){
      var bin = atob(I.data || ''), b = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
      return {files: [{name: 'map.json', text: JSON.stringify(heightmap(I.name || 'model.stl', b))}]};
    });
  })();
