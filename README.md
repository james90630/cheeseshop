# 🧀 Cheese Shop

A CNC CAM page in one file. Open **[`cheeseshop.html`](cheeseshop.html)** in a browser (Edge,
Chrome, Firefox), pick your stock, your bits and a list of operations, and download G-code for
GRBL, FluidNC or LinuxCNC. Nothing to install: the toolpath library is Python running in the page
(Pyodide, fetched from its CDN the first time, then cached by the browser).

**Online:** [the full app](https://james90630.github.io/cheeseshop/cheeseshop.html) ·
[the G-code Scanner on its own](https://james90630.github.io/cheeseshop/gscan.html) (GitHub Pages).

| G-code Scanner | Cheese Shop |
| :---: | :---: |
| <img src="qr/gscan-qr.svg" width="180" alt="QR code: james90630.github.io/cheeseshop/gscan.html"> | <img src="qr/cheeseshop-qr.svg" width="180" alt="QR code: james90630.github.io/cheeseshop/cheeseshop.html"> |
| [gscan.html](https://james90630.github.io/cheeseshop/gscan.html) | [cheeseshop.html](https://james90630.github.io/cheeseshop/cheeseshop.html) |

Scan to open on a phone or another computer. Printable cards with the name and address under the
code: [`qr/gscan-qr-card.png`](qr/gscan-qr-card.png), [`qr/cheeseshop-qr-card.png`](qr/cheeseshop-qr-card.png)
(`python tools/mk_qr.py` makes them again).

**Cheese Shop Lite:** [`lite.html`](lite.html) ([online](https://james90630.github.io/cheeseshop/lite.html)) is the
small version, about 290 KB: say what you want in plain English ("set up my Shapeoko 4 XXL", "make a
box 8 x 6 x 4 inch, 1/2 plywood", "drill 4 holes 1/4 inch, 1 inch in from the corners") and it opens
the operation with your numbers filled in. 11 common operations, machine profiles, the same G-code
as the full page for them, and no internet needed after the first visit. An Anthropic API key in
Settings lets Claude read the requests the built-in reader can't (optional). Anything bigger opens
in the full page with one tap.

> Want to build your own from scratch instead? **[Cheese for All](https://github.com/james90630/cheese-for-all)**
> is a single prompt that has any recent Claude rebuild the whole app.

## Using it

1. **Stock**: the block you are cutting (width, depth, thickness) and where X0 Y0 is on it (Z0 is
   its top). The preview draws it, every op that needs a thickness uses it, and a cut that runs
   off it is flagged.
2. **Tools**: the bits: diameter, rpm, type (flat / ball / V-bit / drill), V angle, feeds. **Change
   bit** swaps a tool for a common bit in one pick, and a tool in use can be deleted (its steps move
   to another tool). Each new step gets a bit that suits it (a V-bit for lettering, a ball nose for a
   dome…), added if the job has none; every step also has its own Change bit list.
   Nothing asks "are you sure": deletes and resets just happen, with **Undo** for 10 s.
   The Stock step's **Material** sets every bit's feeds and rpm from the chip load (under the
   Machine's fastest feed).
3. **Operations**: pick a step from the list (grouped: Cut out, Pockets & holes, Carve & engrave,
   Surface, Projects, Boat Shop, Test; type in the box to find one), set its fields, reorder, skip, duplicate
   or delete (✕ deletes at once). A closed step is one line: name, tool, depth and ✓ or ! from the
   last run. The G-code updates as you type.
4. New steps start in the middle of the stock. Each step shows the fields that shape the cut;
   feeds, stepdown, ramps, tabs detail and Origin are under **More settings**. The help for the
   field you're in shows under it.
5. The gear holds the machine settings: post-processor, units, climb/conventional, safe Z,
   clearance, rapid rate, fastest feed and spindle range.

The **Preview** shows Top, Side and **Sim** (the toolpaths replayed on a block with each tool's
shape; red marks a rapid through uncut wood). Jobs autosave in the browser; Export/Import moves
them between machines as `.json`. The strip under the title reads like a DRO (machine, units,
stock, tools, steps, time, status); click any part to go there.

Saved files get a short name: one word, then month-day and time, e.g. `oval_1219-1432.nc`.
The word is the job name if you typed one (it starts blank on every launch), otherwise the first step's shape or operation
(`drill`, `pocket`, `letters`…). The exported job uses the same name (`.json`); a scanner
fix saves as `<yourfile>-fix_1219-1432.nc`.

A step that can't be cut is left out (red ✕) and the rest still make G-code; its message names
the step (click to open it) and offers a fix when there is one (a smaller bit, the stock
thickness, a value that fits). Clicking a cut in the preview opens its step. Switching mm / in
converts every number.

**Before cutting wood:** read the warnings, look at Sim, and air-cut a new job first.

### Operations

| Group | Operations |
| --- | --- |
| Cut out | **Profile cut** (rectangle, rounded rectangle, circle, oval, slot, polygon, star, drawing (SVG / DXF), lettering), Edge: chamfer / round-over, Slot: straight, Groove: arc / circle |
| Pockets & holes | **Pocket: any shape** (islands, adaptive, trochoidal, rest by bit size or from the earlier steps' real cuts, dogbones), Pocket: rectangle, Pocket: circle / bore, Drill holes, Drill grid, Bolt circle, Vent / grill holes, Counterbore, Thread mill / helical bore, Keyhole hanger, Hinge cups / shelf pins |
| Joinery | Finger joint (boards A / B), Half lap, Mortise, Tenon, Bow-tie key and pocket |
| Carve & engrave | Lettering (font library, text along curves), V-carve (SVG / DXF / built-in ornaments), V-carve inlay (pocket + plug), Scroll frame, Ruler scale, Dial ticks |
| Surface | Facing, Dome / dish, Flutes / reeds, Texture fill (dimples, hammered, waves, basket weave, strokes), Image relief (picture → 3D carving), **Last Supper relief** (built in, any size) |
| Projects | Cutting / cheese board (juice groove, handle slots, hanging hole), Parts tray / sign blank, Box panels, Box: V-bit mitre, Phone stand, Phone stand: landscape, Speaker box, Electric guitar (body, neck, fretboard) |
| Boat Shop | **Grate** (cockpit / shower: openings through, or two sides with flip pins for the half-lap look), **Drop-board set** (companionway washboards from the opening's sizes, ship-lap joints, vents), **Companionway ladder** (stringers with housed dadoes at the ladder's angle, treads with grip grooves), Rudder sensor housing (AS5600) |
| Test | Test pattern |

**Profile cut** cuts out (outside the line), cuts a hole (inside) or follows the line, to a depth
or through the stock with tabs. Only the size fields for the chosen shape show. Jobs saved with
the old Rectangle profile or Shape cutout still open and cut the same; those two are just no
longer in the list.

Every op also has an **Origin** (put the cut's centre, a corner or an edge middle at Place X/Y)
and **Copies** (a grid of copies, or fill the stock: in boxes, or nested tight by the real outline).

**Pocket: any shape** clears any outline and leaves islands standing. Corners can be dogboned or
T-boned (also on Pocket: rectangle and Profile cut) so square parts fit. *Adaptive* cuts a narrow
middle, then thin rings at a deep stepdown; *Trochoidal* runs small G2/G3 loops that creep along at a
deep stepdown so the bit is never buried; *Rest* cuts only what a bigger, earlier bit left. Profile
cut's finish allowance adds one pass on the line with lead-in / lead-out arcs.

**Shop features** (G-code toolbar and Machine):

- **Probe**: Z probe at each tool change, and Z or an XYZ corner probe at the start (touch plate).
- **Per bit**: a zip with one .nc per tool run.
- **Send**: uploads to a FluidNC controller over WiFi (open the page from a file; from the https
  site it downloads and opens the controller's WebUI).
- **Setup sheet**: stock, zero, bits in order, steps, times and cost, ready to print.
- **Templates**: add a built-in or saved set of steps (cutting board, coasters, sign, box joint…) in one go.

### Lettering

**Lettering** carves text in a font from the picker: about 2,000 open-licensed families from
Google Fonts (search, filter by Calligraphy, Script, Blackletter, writing system and more, with
previews in your own words), 18 single-line engraving fonts, or a TTF, OTF or WOFF of your own.
Text can follow a straight line, circle, ellipse, rounded rectangle, polygon, wave or a line from
your own SVG or DXF. Outline fonts V-carve; single-line fonts engrave on the line. Profile cut and
V-carve inlay can take lettering as their shape too. Fonts are fetched the first time they are used
and kept in the browser; sources and licences are in [fonts/README.md](fonts/README.md).

### Electric guitar

One op, **Electric guitar (body, neck, fretboard)**, with a **Work** field: make a step, then
duplicate it and change Work, so the scale, neck widths and heel stay the same in every step. Each
part is its own job on its own blank (set the job's stock thickness, or leave the op's 0 for the
part's standard: body 44.45, neck 19.05, fretboard 6.35).

| Part | Works, in order | Bits |
| --- | --- | --- |
| Body | body top (neck pocket, screw holes, humbucker routes, flip pins) → flip → body back (control cavity, cover recess, pot/toggle holes) → body back carve rough → body back carve finish → flip back → body top carve rough → body top carve finish → body relief → body outline | 1/4" flat; 1/2" flat and ball nose for the carves, 1/8" ball for the relief; the outline needs 45 mm of cutting length |
| Neck | neck front (truss rod channel, tuner holes, flip pins) → flip → neck back rough → neck back finish → neck outline | 1/4" flat, 1/4" ball nose |
| Fretboard | board radius → board slots → board dots → board outline | ball nose, 0.6 mm for slots, 1/8" for dots |

The fit is the common bolt-on standard: 25-1/2" scale, pocket 2-3/16" x 3" x 5/8", nut to heel end
18.35", 4-bolt plate holes 1-1/2" x 2". The neck is 0.850" deep at the 1st fret and 0.890" at the
12th (with a 1/4" fretboard), 42 mm at the nut, 0.540" at the headstock; the truss rod channel fits
a StewMac Hot Rod low-profile rod. The body and headstock outlines are original shapes. Flipping:
the blank turns over its long centreline (the X axis through the blank's middle) onto 1/4" dowels
in the pin holes, which go through into the spoilboard. Not cut: the jack and wire holes (the notes
say which).

The body can be your own: load an SVG or DXF as **Body outline (SVG / DXF)** (its largest closed shape), say
which way its neck points, and set Body length if the drawing isn't to scale. The carve Works shape
it: round-overs on the top and back edges, an arm bevel, a belly cut and an optional arched top.
Skip any carve Work you don't want; the plain outline still works. Run the outline with **Top already
carved** / **Back already carved** ticked when you carved, so it starts in the carve's trench. **Face
relief (picture or STL)** puts a greyscale picture or an STL on the top, carved into the shaped surface (white or
the model's top stays, black or its bottom goes Relief depth down).

### G-code scanner

The **Scan** button (or [`gscan.html`](gscan.html), the scanner on its own) checks G-code from any
CAM program before it reaches the machine. Load a file, or drop it on the page:

- **Problems**, worst first, each with its line numbers (click one to see it in the G-code) and a
  **Fix** toggle: rapids through the stock, rapid plunges, moves with the Z height unknown, the
  spindle off, missing feeds, arcs GRBL/FluidNC reject, drilling cycles and M6 that GRBL doesn't
  know, broken comments, non-ASCII characters, missing G21/G90/M30, low tool changes, and more.
- **Feeds and speeds** for each bit: the file's chip load against the material's range, and
  advice within your machine's top feed and spindle range (Apply writes it into the copy).
- **Machine and stock**: controller, where Z0 is (stock top or spoilboard), spindle run by G-code
  or switched by hand, safe Z, top feed.

The fixed copy is shown in Preview/Sim and the G-code pane (changed lines highlighted); Save the
fixed file writes `name-fixed_2026-12-19_1432.nc` (date and time of the save). Your file is never changed.

### 3D model from G-code

`tools/gcode_model.py` runs the bit through a block of stock and models what comes off the
machine: the sheet, each part freed from its tabs (named from Cheese Shop's comments), and for
the rudder angle sensor the finished sensor with its hardware, measured from the cut parts.

```sh
pip install -r tools/requirements-model.txt
python tools/gcode_model.py job.nc --stock 19     # bit size read from the file, or --tool 3.175
```

Next to the G-code it writes `job.stl` (the sheet), `job-parts/` (one STL per part),
`job-assembly.stl`, `job.png` (top view) and `job-model.html`: a viewer that works offline and on
a phone, with a slider from **Sheet** to **Parts out**, **Exploded** and **Assembled** (`#s=3` in
the address opens it assembled). Flat, ball (`--shape ball`) and V bits (`--shape vbit --angle 60`).

## Building it

The page is generated from the files here; it needs Python 3 (and Node.js for the tests).

```sh
python build.py              # -> out/cheeseshop.html
python build.py --test       # + end-to-end op tests (Node.js runs the bundled JS engines)
python build.py --release    # + copies the build to ./cheeseshop.html (and Lite to ./lite.html)
python tests/ui_flow.py out/cheeseshop.html   # browser check (pip install playwright; uses Edge)
python tests/ui_lettering.py out/cheeseshop.html   # lettering and the font picker in the browser
```

| Folder | Holds |
| --- | --- |
| `src/page/` | The page: `index.html` (the shell), `style.css`, `app.js` (the interface), `output-folder.js`. Edit these directly. |
| `lite/` | Cheese Shop Lite: `core.js`, `job.js`, `ops.js` (the JavaScript engine), `machines.js` (profiles), `say.js` (plain-English reader), `ask.js` (optional Claude), `app.js` + `index.html` + `style.css` (the page), `lite-sw.js` and `lite.webmanifest`. `tools/mk_lite.py` makes `out/lite.html`. |
| `src/cheeseshop/` | The whole Python `cheeseshop` package (ops, core, post, sim); the version is in `__init__.py`. |
| `adapters/` | JavaScript glue for the bundled generators (`scrollframe.js` is the scroll-frame generator, `horncarve.js` the stand's 3D horn carving, `csengine.js` the engine registry, `gscan.js` the G-code scanner, `fontlib.js` + `lettering.js` fonts and lettering). |
| `vendor/` | The generator engines the page bundles (box panels, V-bit box, phone stand, image carve, V-Carve Studio). Refresh with `python tools/sync_vendor.py [projects folder]`. |
| `tools/` | Build steps: `mk_boxes.py`, `mk_groups.py` (engines), `mk_html.py` (puts `src/page`, the Python package and the engines into one page), `mk_fontlist.py` (the font catalogue), `mk_fontlib.py` (built-in single-line fonts), `mk_scanner.py` (the scanner-only page), `extract.py` (page → folder for tests); `gcode_model.py` + `gcode_model.html` (G-code → 3D model and its viewer; not part of the build). |
| `tests/` | `t_scan.js` + `mk_samples.py` (scanner checks; every op's G-code must scan clean), `ui_scan.py` (scanner in the browser), `t_ops.py` (op checks), `ui_flow.py` (browser flow), `diagnose.py` (air cuts / wasted moves), `vc_dupes.js`, `frame_view.js`, `probe.js`, and helpers. |
| `out/` | Build output (ignored by git). |

How it stays quick: Python runs in a **Web Worker** built from the page's own scripts (falling
back to the page if a browser won't start one); every step is **cached** by what shapes it, so
editing one step regenerates only that step; preview points travel as flat Float32Arrays and are
drawn as one path per depth band.

### Checks

- `python tests/t_ops.py out/extracted` after `python build.py --test`.
- Lite: `python tests/t_lite.py out/engines 3000` (same G-code as Python), `node tests/t_lite_say.js`
  (plain English), `node tests/t_lite_ask.js` (Claude helper, no network), `node tests/ui_lite.js
  out/lite.html` (the page flow; needs jsdom).
- `python tests/diagnose.py out/extracted [op ...] [--detail]`: per op, feed in the air, slow
  plunges from high up, back-to-back rapids, lift-and-return moves, feed that removes no wood.
- `node tests/vc_dupes.js out/engines`: V-carve / frame retracing.
- Headless without Playwright: paste `tests/probe.js` in a `<script>` before `</body>` of a copy,
  serve `python tests/slow_server.py out 8766`, add
  `<img src="http://127.0.0.1:8766/slow?ms=200000" style="display:none">`, then
  `msedge --headless=new --timeout=280000 --dump-dom <file>` (virtual time doesn't run workers).

## License

MIT (see [LICENSE](LICENSE)). `vendor/vcarve-studio/js/clipper.js` is Angus Johnson's Clipper,
under the Boost Software License (see [vendor/README.md](vendor/README.md)). The font catalogue, the built-in
single-line fonts and the fonts fetched for lettering keep their own licences (OFL, Apache, UFL,
the Hershey fonts' terms): see [fonts/README.md](fonts/README.md).

## Support this project

Cheese Shop is free and stays free: every operation, post-processor and machine setting works with
no account, no ads and no sponsor. If it saves you time or a ruined board, you can help keep it going
with the **Sponsor** button at the top of this page ([GitHub Sponsors](https://github.com/sponsors/james90630),
no fee taken from personal sponsors).

What support pays for: test bits and scrap stock for new operations, test machines for new
machine settings, and time spent on fixes and docs.

How sponsorship works here:

- Sponsors buy thanks and placement, never features. Nothing is ever locked behind a sponsor.
- Anything sponsored, such as a machine's setup profile, is labelled as sponsored in the app.
- Affiliate links, if any are added to the bit library, are marked as affiliate links. Your price
  doesn't change, and every bit stays editable.

Tool and machine makers who want to talk about a sponsored machine profile or bundling Cheese Shop
with their machines can open an issue titled "Sponsorship", or email
[sailcccccccs@gmail.com](mailto:sailcccccccs@gmail.com).

## Contact

- Email: [sailcccccccs@gmail.com](mailto:sailcccccccs@gmail.com)
- Bugs and feature requests: [GitHub issues](https://github.com/james90630/cheeseshop/issues)
