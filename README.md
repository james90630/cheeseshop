# 🧀 Cheese Shop

A CNC CAM page in one file. Open **[`cheeseshop.html`](cheeseshop.html)** in a browser (Edge,
Chrome, Firefox), pick your stock, your bits and a list of operations, and download G-code for
GRBL, FluidNC, LinuxCNC or Mach3/4. Nothing to install: the toolpath library is Python running in the page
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

## Using it

The layout is 0.8's (the one with the best feel) with the later safety and machine work underneath.
Tap an operation and it comes with a bit that suits it, on the middle of your stock; when something is
wrong the step says what, with a button that puts it right. Each step shows only the fields its current choices use, the Machine tab stays lit until you pick your machine, and you pick it by make and model (31 machines, or Custom). Older pages stay in [`archive/`](archive/): 0.8.0, 0.9.0 and 0.18.0.

1. **Stock**: the block you are cutting (width, depth, thickness) and where X0 Y0 is on it (Z0 is
   its top). The preview draws it, every op that needs a thickness uses it, and a cut that runs
   off it is flagged.
2. **Tools**: the bits: diameter, rpm, type (flat / ball / V-bit / drill), V angle, feeds.
   **Auto** beside the Tools tab sets every rpm, feed, depth per pass and stepover from the
   material, the bits and your machine; any number you type stays yours.
3. **Operations**: add steps from the op buttons, set each one's fields (all of them in view),
   reorder, skip, duplicate or delete (✕ deletes at once). The G-code updates as you type.
   **Boat Shop** is one button that opens to its parts.
4. The gear holds the machine settings: post-processor, units (switching converts every number of
   the job), climb/conventional, safe Z, clearance, rapid rate, **full-width feed** (where the bit is
   buried full width the feed eases to this %) and **curves as** G2/G3 arcs or lines only.

The **Preview** shows Top, Side and **Sim** (the toolpaths replayed on a block with each tool's
shape; red marks a rapid through uncut wood). Jobs autosave in the browser; Export/Import moves
them between machines as `.json`.

**Safety:** a step that can't be cut is left out (marked red, with the reason) and the rest still
make G-code; the file then says INCOMPLETE in its first lines and its name. Before **.nc** or
**Copy**, the page asks first when steps are left out or when the G-code scanner finds errors a
machine would stop on. Numbers that aren't numbers (NaN, infinity) are refused, and every toolpath
and arc is checked against what GRBL accepts. **Resume** (the ▶ in the G-code bar) makes a file that
starts where a job stopped: a line number, a step (`s3`) or FluidNC's % done, with a safe way back down.

**Before cutting wood:** read the warnings, look at Sim, and air-cut a new job first.

### Operations

| Category | Operations |
| --- | --- |
| Facing / pockets / profiles | Facing, Rectangular pocket, Circular pocket / bore, Rectangle profile, Shape cutout (SVG / DXF) |
| Holes | Drill holes, Drill grid, Bolt circle, Grill / vent holes, Counterbore |
| Slots | Straight slot, Arc / circle groove |
| Engraving | Lettering (font library, text along curves), Dial / bezel ticks, Ruler scale, V-carve (SVG / DXF / built-in ornaments), V-carve inlay (pocket + plug), Scroll frame |
| Surfacing | Dome / dish, Image relief (picture → 3D carving) |
| Projects | Box panels (rabbet or butt), V-bit mitre box, Phone stand, Landscape speaker stand, Speaker enclosure, Electric guitar (body, neck, fretboard) |
| Testing | Test pattern |
| **Boat Shop** (one button) | **Grate** (cockpit / shower: openings through, or two sides with flip pins for the half-lap look), **Drop-board set** (companionway washboards from the opening's sizes, ship-lap joints, vents), **Companionway ladder** (stringers with housed dadoes at the ladder's angle, treads with grip grooves), Rudder sensor housing (AS5600) |

Every op also has an **Origin** (put the cut's centre, a corner or an edge middle at Place X/Y).
A job saved in another version with an op that 1.8.0 doesn't have (Profile cut, Pocket: any shape,
joinery and the like) still opens: that step says so and is left out of the G-code.

### Lettering

**Lettering** carves text in a font from the picker: about 2,000 open-licensed families from
Google Fonts (search, filter by Calligraphy, Script, Blackletter, writing system and more, with
previews in your own words), 18 single-line engraving fonts, or a TTF, OTF or WOFF of your own.
Text can follow a straight line, circle, ellipse, rounded rectangle, polygon, wave or a line from
your own SVG or DXF. Outline fonts V-carve; single-line fonts engrave on the line. Shape cutout and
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

## Locked versions (rollback)

1.10.4 is the locked version: merge commit `faec753` (PR #18), with copies of its pages kept in `archive/`.

- **Open it any time:** [archive/cheeseshop-1.10.4.html](https://james90630.github.io/cheeseshop/archive/cheeseshop-1.10.4.html)
  and [archive/gscan-1.10.4.html](https://james90630.github.io/cheeseshop/archive/gscan-1.10.4.html) stay on the site
  whatever happens to the main page.
- **Put the live page back to 1.10.4:** copy `archive/cheeseshop-1.10.4.html` over `cheeseshop.html` and
  `archive/gscan-1.10.4.html` over `gscan.html`, then commit. In PowerShell, in your clone:

  ```powershell
  git pull; Copy-Item archive\cheeseshop-1.10.4.html cheeseshop.html; Copy-Item archive\gscan-1.10.4.html gscan.html
  git commit -am "Roll back the page to 1.10.4"; git push
  ```

  Or ask Claude: "roll Cheese Shop back to 1.10.4".

## Building it

The page is generated from the files here; it needs Python 3 (and Node.js for the tests).

```sh
python build.py              # -> out/cheeseshop.html
python build.py --test       # + every test, side by side (Node.js runs the bundled JS engines); logs in out/logs
python build.py --release    # + copies the build to ./cheeseshop.html
python tests/ui_flow.py out/cheeseshop.html   # browser check (pip install playwright; uses Edge)
python tests/ui_lettering.py out/cheeseshop.html   # lettering and the font picker in the browser
node tests/ui_phone.js out/cheeseshop.html width=400 shots=out/phone   # the page on a phone, with screenshots (npm install --prefix out playwright-core; uses Edge or Chrome)
```

| Folder | Holds |
| --- | --- |
| `src/page/` | The page: `index.html` (the shell), `style.css`, `app.js` (the interface), `output-folder.js`. Edit these directly. |
| `src/cheeseshop/` | The whole Python `cheeseshop` package (ops, core, post, sim); the version is in `__init__.py`. |
| `adapters/` | JavaScript glue for the bundled generators (`scrollframe.js` is the scroll-frame generator, `horncarve.js` the stand's 3D horn carving, `csengine.js` the engine registry, `gscan.js` the G-code scanner, `fontlib.js` + `lettering.js` fonts and lettering). |
| `vendor/` | The generator engines the page bundles (box panels, V-bit box, phone stand, image carve, V-Carve Studio). Refresh with `python tools/sync_vendor.py [projects folder]`. |
| `tools/` | Build steps: `mk_boxes.py`, `mk_groups.py` (engines), `mk_html.py` (puts `src/page`, the Python package and the engines into one page), `mk_fontlist.py` (the font catalogue), `mk_fontlib.py` (built-in single-line fonts), `mk_scanner.py` (the scanner-only page), `extract.py` (page → folder for tests); `gcode_model.py` + `gcode_model.html` (G-code → 3D model and its viewer; not part of the build). |
| `tests/` | `t_scan.js` + `mk_samples.py` (scanner checks; every op's G-code must scan clean), `ui_scan.py` (scanner in the browser), `t_ops.py` (op checks), `t_core.py` (safety layer), `t_feeds.js` (feeds table), `ui_ops.js` (every op tapped in the page, and the fix buttons), `ui_phone.js` (every op, the machine picker and the other panels on a phone's screen, by touch), `ui_flow.py` (browser flow), `diagnose.py` (air cuts / wasted moves), `vc_dupes.js`, `frame_view.js`, `probe.js`, and helpers. |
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
