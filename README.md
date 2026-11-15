# 🧀 Cheese Shop

A CNC CAM page in one file. Open **[`cheeseshop.html`](cheeseshop.html)** in a browser (Edge,
Chrome, Firefox), pick your stock, your bits and a list of operations, and download G-code for
GRBL, FluidNC or LinuxCNC. Nothing to install: the toolpath library is Python running in the page
(Pyodide, fetched from its CDN the first time, then cached by the browser).

> Want to build your own from scratch instead? **[Cheese for All](https://github.com/james90630/cheese-for-all)**
> is a single prompt that has any recent Claude rebuild the whole app.

## Using it

1. **Stock**: the block you are cutting (width, depth, thickness) and where X0 Y0 is on it (Z0 is
   its top). The preview draws it, every op that needs a thickness uses it, and a cut that runs
   off it is flagged.
2. **Tools**: the bits: diameter, rpm, type (flat / ball / V-bit / drill), V angle, feeds.
3. **Operations**: add steps from the library, set each one's fields, reorder, skip, duplicate or
   delete (✕ deletes at once). The G-code updates as you type.
4. The gear holds the machine settings: post-processor, units, climb/conventional, safe Z,
   clearance, rapid rate.

The **Preview** shows Top, Side and **Sim** (the toolpaths replayed on a block with each tool's
shape; red marks a rapid through uncut wood). Jobs autosave in the browser; Export/Import moves
them between machines as `.json`.

**Before cutting wood:** read the warnings, look at Sim, and air-cut a new job first.

### Operations

| Category | Operations |
| --- | --- |
| Facing / pockets / profiles | Facing, Rectangular pocket, Circular pocket / bore, Rectangle profile |
| Holes | Drill holes, Drill grid, Bolt circle, Grill / vent holes, Counterbore |
| Slots | Straight slot, Arc / circle groove |
| Engraving | Dial / bezel ticks, Ruler scale, V-carve (SVG / DXF / built-in ornaments), Scroll frame |
| Surfacing | Dome / dish, Image relief (picture → 3D carving) |
| Projects | Box panels (rabbet or butt), V-bit mitre box, Phone stand, Landscape speaker stand, Speaker enclosure |
| Testing | Test pattern |

Every op also has an **Origin** (put the cut's centre, a corner or an edge middle at Place X/Y).

## Building it

The page is generated from the files here; it needs Python 3 (and Node.js for the tests).

```sh
python build.py              # -> out/cheeseshop.html
python build.py --test       # + end-to-end op tests (Node.js runs the bundled JS engines)
python build.py --release    # + copies the build to ./cheeseshop.html
python tests/ui_flow.py out/cheeseshop.html   # browser check (pip install playwright; uses Edge)
```

| Folder | Holds |
| --- | --- |
| `base/cheeseshop.base.html` | The original page. Never edited; every build starts from it. |
| `src/cheeseshop/` | Python modules that replace or add to the page's `cheeseshop` package (ops, core, post, sim). |
| `adapters/` | JavaScript glue for the bundled generators (`scrollframe.js` is the scroll-frame generator, `horncarve.js` the stand's 3D horn carving, `csengine.js` the engine registry). |
| `vendor/` | The generator engines the page bundles (box panels, V-bit box, phone stand, image carve, V-Carve Studio). Refresh with `python tools/sync_vendor.py [projects folder]`. |
| `tools/` | Build steps: `mk_boxes.py`, `mk_groups.py` (engines), `mk_html.py` + `round4-6.py` (page patches, in order), `extract.py` (page → folder for tests). |
| `tests/` | `t_ops.py` (op checks), `ui_flow.py` (browser flow), `diagnose.py` (air cuts / wasted moves), `vc_dupes.js`, `frame_view.js`, `probe.js`, and helpers. |
| `out/` | Build output (ignored by git). |

How it stays quick: Python runs in a **Web Worker** built from the page's own scripts (falling
back to the page if a browser won't start one); every step is **cached** by what shapes it, so
editing one step regenerates only that step; preview points travel as flat Float32Arrays and are
drawn as one path per depth band.

### Checks

- `python tests/t_ops.py out/extracted` after `python build.py --test`.
- `python tests/diagnose.py out/extracted [op ...] [--detail]`: per op, feed in the air, slow
  plunges from high up, back-to-back rapids, lift-and-return moves, feed that removes no wood.
- `node tests/vc_dupes.js out/engines`: V-carve / frame retracing.
- Headless without Playwright: paste `tests/probe.js` in a `<script>` before `</body>` of a copy,
  serve `python tests/slow_server.py out 8766`, add
  `<img src="http://127.0.0.1:8766/slow?ms=200000" style="display:none">`, then
  `msedge --headless=new --timeout=280000 --dump-dom <file>` (virtual time doesn't run workers).

## License

MIT (see [LICENSE](LICENSE)). `vendor/vcarve-studio/js/clipper.js` is Angus Johnson's Clipper,
under the Boost Software License (see [vendor/README.md](vendor/README.md)).
