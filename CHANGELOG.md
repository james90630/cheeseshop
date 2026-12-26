# Changelog

## 1.11.3 (2026-12-25)

**Plain words, and help you can tap.** James's correction 1 to 1.11.2: the text review (145 items) found wording that
read like a programmer's notes, and every field's help and every operation's description sat in a hover tooltip, which a
phone never shows. No operation's G-code changed (all 352 sample files are the same, bar the box generators' save time).

- **Tap help:** a small gold "i" sits beside every field and choice that has help, beside each step's name, and at the end
  of the op row and of an open group. A tap opens that help in a line under it (a field in a row of three takes the whole
  row while it is open); a second tap, a tap anywhere else or Esc closes it. Only one is open at a time, and it stays
  open while the job is worked out again. The "i" is 36 px to a finger without making its row taller, it doesn't open the
  keyboard on the field's box, and the hover title stays for a mouse. The op row's "i" lists each button in one line,
  a group's lists its operations, a step's shows what the operation does. `tests/ui_phone.js help` taps through it.
- **Wording:** the Stock, Tools, Operations and Machine tabs, the Auto feeds panel, the messages and warnings, the
  scanner, the font picker, the top bar and the landing page say what a thing is for in plain words. Operation
  descriptions open with one plain line and keep only the steps you need (drop boards, grate, inlay, guitar); the
  generator credits are gone. "Stock tab" (not "Stock step") and "Depth per pass" (not stepdown) everywhere, Ø for
  diameters, US spelling in what the page shows.
- **Names that changed on screen:** Origin is Place by ("as set" shows as "fields below"), Full-width feed is Slot feed,
  Plunges is Drills down (the tool's plunge feed is Down feed), Path resolution and Resolution are Path detail, Tip flat Ø
  is V-bit tip width, Centre Y is reads Text sits on, More OpenType features is Font feature codes (advanced), Gamma is
  Mid-tones (gamma), X / Y / Z cut are X / Y / Z range. Saved jobs are untouched: a choice can show other words than the
  value it keeps (`labels` on a field; centre and anticlockwise values show as center and counterclockwise).
- Image relief's Tone, Detail, Relief, Tool smooth and Gamma have help for the first time; so do Safe Z and the Machine
  tab's other fields.

## 1.11.2 (2026-12-23)

**The page fits a phone.** Every op group, all 31 operations, the machine picker and every other panel were tapped
through in a real browser at 360, 384 and 400 px wide (and on its side, and at tablet sizes), and whatever was cut off,
too small for a finger or off the screen is put right. The desktop keeps its layout, and no operation's G-code changed.

- **Phones and other touch screens:** everything you tap is at least 36 px high. A step's buttons get a row of their own
  under its name, a tool is a card with its four numbers side by side, and the tabs carry their icons above the words.
  The fields are the same, in the same order, three to a row.
- **Save .nc off the screen:** the G-code tab ran wider than a phone. On the desktop the same fault pushed Save .nc out of
  the window whenever a line was long (Box panels, Phone stand). Both fixed.
- **Header on a phone:** the name stays on one line, with the version and the status under it.
- **Nothing cut off, on the desktop too:** a choice with long names (the grate's Method, the drop boards' Side, Pattern in
  the Boat Shop, Driver type) gets the whole row, long labels and step names take a second line, and a file's or a
  font's name shows whole. The 3 Operations tab has its icon back.
- **Messages** under the preview scroll instead of squeezing the picture.
- **Scan** and **New job** open the Job tab from wherever you are on a phone.
- **Saving on a phone** is a plain download, and the notice says so, clear of the tabs and of Undo.
- **Font list:** fills a phone's screen (it was meant to), and its filters take one row less.
- **Jobs saved before 1.8** can still have a touch plate, or a place to change bits, switched on. The machine follows
  them, but this page has no settings for them: it now says what the machine will do, with a button that takes it out.
  Switching such a job between mm and inches converts its plate thickness and probe feed again (since 1.8.0 a 15 mm
  plate became 15 inches, and Z zero with it).
- **Small things:** a tool from Add tool is 3.175 mm (it came out as 3.17), Auto feeds says a warning once per bit, the
  bit list is a compact list again, and the guitar has an icon of its own.
- **Tests:** `tests/ui_phone.js` drives Edge or Chrome as a phone does, by touch, and fails on anything cut off, off the
  screen, on top of something else or too small. It runs with `python build.py --test`; `desk` checks the desktop. The
  engine's checks of probing, of the machine's travel and spindle range and of one file per bit run again: they sat in a
  group skipped along with the ops 1.8.0 left out.

## 1.11.1 (2026-12-23)

**Auto feeds now uses the numbers published for hobby routers.** They were about twice too hard for wood.

- The old table scaled the bit makers' charts, which are for industrial routers. The new one comes from tables
  published for machines like the Shapeoko and LongMill: IDC Woodcraft's bit chart, CNC Dad, Two Trees, the Shapeoko
  handbook, Carbide 3D's settings, Easel's 3018 example and Woodsmith for brass.
- On a LongMill at Standard, 18,000 rpm with two flutes (acrylic: one flute at 16,000; aluminium: one flute):

  | Bit, material | Feed was | Feed now | Published | Pocket pass was | now |
  |---|---|---|---|---|---|
  | 1/4 in, pine | 3703 mm/min | 1829 | 1700 to 2750 | 9.1 mm | 3.6 |
  | 1/4 in, red oak | 3292 | 1372 | 1000 to 2300 | 4.2 | 2.4 |
  | 1/4 in, MDF | 4000 (top feed) | 1646 | 1450 to 1720 | 9.1 | 3.6 |
  | 1/4 in, plywood | 4000 (top feed) | 1646 | 1720 | 7.0 | 3.2 |
  | 1/8 in, pine | 1234 | 1280 | 1050 to 1830 | 4.5 | 1.8 |
  | 60° V-bit, pine | 2057 | 1280 | 1000 to 1500 | 1.5 | 1.3 |
  | 1/4 in O-flute, acrylic | 2764 | 1422 | 1420 | 2.1 | 1.6 |
  | 1/4 in single flute, aluminium | 1166 | 686 | 460 to 910 | 0.70 | 0.56 |

- **Depth per pass:** a pocket pass is a quarter deeper than a slot (it was 2.2 times), never deeper than the bit is
  wide, and less for bits under 1/8 in. V-bits go by their angle (0.6 mm at 30°, 1.3 at 60°).
- **Machine build:** Light takes 20% off the feed and halves the depth; Rigid goes part of the way to the bit makers'
  charts.
- **A job saved with Auto on** gets the new numbers when it opens, says so, and has Undo. Numbers you typed stay.
  Jobs without Auto are unchanged, and so is every operation's own default.
- **Scanner:** the same table and nothing of its own, so it calls what Auto makes good. V-bits and ball noses are
  judged by their own figures. A 1/4 in bit at 1500 mm/min in pine is no longer called rubbing.
- Tests: `tests/t_feeds.js` holds the published figures and checks the table against them (every chip load inside
  them and within 25% of their middle), and puts 1,035 Auto settings through the scanner.

## 1.11.0 (2026-12-23)

**Tap any operation and it cuts, or it says one plain thing with a button that puts it right.** Same layout.

- **The right bit.** A new step takes a bit that suits it: a V-bit for engraving and V-carving, a ball nose
  for domes and reliefs, a small bit for small parts. If the job has none, one is added and the page says so
  ("Added T2 for this step: 60° V-bit 1/2 in", with Undo). T1 is never changed.
- **On the stock.** A new step starts in the middle of the stock, no bigger and no deeper than it. A drawing or
  picture bigger than the stock is fitted to it before it is cut. Box panels, the speaker and the stand lay
  their parts out on the stock you set. Inch jobs start from even inch sizes (1/4, 1/2, 1/16 marks).
- **Messages come with a button**, under the step they are about and in the preview: Load a drawing, Use Upcut
  1/8 in, Set Depth 19 mm, Move it onto the stock, Fit it to the stock, Set the stock. On a phone they show
  in the Job tab, where the preview isn't.
- **Plain words.** Messages name the size, the bit or the board that is the reason, in the job's units.
- **Inch jobs cut what the same job in mm cuts.** The projects, V-carving and boat parts have sizes in mm
  built in, so they are now worked out in mm and turned into inches.
- When a job can't be cut, the old numbers and G-code go, and .nc, Copy and Resume are off until there is
  something to save. New keeps your units and machine settings.
- Jobs in mm give the same G-code as 1.10.4 (every operation compared, with eight bits on four stocks). The one
  difference: a guitar part on a board too thin for it is now refused.
- Tests: every operation is tapped on five kinds of stock (`tests/ui_ops.js`), and `build.py --test` runs its
  parts side by side.

## 1.10.4 (2026-12-23)

**Related ops sit under one button**, the way Boat Shop does.

- The op row is down from 28 buttons to 10: **Engraving** (lettering, V-carve, V-carve inlay, dial
  ticks, ruler, scroll frame), **Holes** (drill holes, drill grid, bolt circle, grill / vent holes,
  counterbore), **Pockets**, **Profiles**, **Projects** (boxes, speaker enclosure, guitar, stands),
  **Slots**, **Surfacing** and **Boat Shop**. Tap one to open its parts under the row; tap again to fold it.
- Facing and Test pattern have no relatives, so they stay plain buttons.
- Same ops, same fields, same G-code: only the row changed.

## 1.10.3 (2026-12-23)

**Change bit and Undo are back** (in 0.11.0, lost in the 1.8.0 return to the 0.8 layout).

- A **Change bit** list on every tool and in every open step. A step that shares its tool gets a
  new tool of its own.
- **Undo** (10 s) after changing a bit, deleting or resetting a step, deleting a tool, or New.
- The Operations tab no longer wraps its step count.

## 1.10.2 (2026-12-23)

Laptop and phone work combined.

- The Last Supper relief is scrapped: the op, its heightmap picture and its maker tool are removed.
- Cheese Shop Lite is obsolete and removed (page, offline worker, sources and tests).

## 1.10.1 (2026-12-23)

**Delete a tool that steps use.** 0.11.0 had this; the 1.8.0 return to the 0.8 layout lost it.

- Deleting a tool that steps use moves those steps to the nearest tool left, instead of stopping
  with "Change those steps first". Deleting the last tool leaves a fresh blank T1 with the steps on it.
- The landing page and README name Mach3/4 among the controllers (added in 1.9.0).
- A short notice says what happened ("Deleted T2; steps 1, 3 now use T1"), no dialog.
- Each tool row says which steps use it ("used by step 2" or "not used yet").
- With Auto feeds on, the moved steps get their feeds for the tool they now use.

## 1.10.0 (2026-12-22)

**Auto feeds.** One button beside the Tools tab sets the feeds, speeds and depths for the whole job
from the material, the bits and the machine.

- **Auto** (next to Tools) opens under the tab row, the same way Boat Shop opens: pick the
  **material** (Softwood, Hardwood, Sheet, Plastic or Metal, then the species or kind: 32 in all,
  wood by Janka hardness), **how hard to push** (Gentle for first cuts and small bits, Standard for
  tested numbers, Push for a machine you know), and the **bits**. Done folds it back.
- **What it sets:** every bit's rpm, feed and plunge, and every step's depth per pass, stepover,
  ramp angle, drill peck and adaptive or finish stepovers, for the op it does (pocket, profile,
  slot, facing, drilling, V-carve, 3D surface). A router shows its dial setting (Carbide Compact
  Router, Makita) and the rpm snaps to it.
- **Yours stays yours:** each number Auto sets has a dashed edge and "auto"; type over it and it
  turns gold and stays through any change of material, level or machine. "↺ auto" puts one back;
  "All back to Auto" puts them all back; Turn off stops Auto and leaves the numbers as they are.
  A job saved before 1.10.0 opens unchanged until you pick a material.
- **Bit picker:** each bit in the panel shows its cut (upcut, downcut, compression, O-flute,
  single-flute aluminium, straight) and flutes, which the feeds use, with a one-line warning when the
  bit doesn't suit the material or a step using it (downcut in acrylic, upcut on a plywood through
  cut, a 2-flute V-bit in aluminium). "Swap for" lists 20 common bits, ranked Best, Good, Works or
  Avoid for the material and the steps.
- **Machines:** each of the 31 models now carries a top cutting feed and a build (light, hobby,
  rigid) that sets how hard Auto pushes it; Custom gets both as fields. These are conservative
  figures for the machine's build, not the maker's rapid speed.
- **Where the numbers come from** (`adapters/feeds.js`, one table for the page and the scanner):
  bit makers' chip loads (Onsrud and the usual router charts for wood and sheet goods, Amana's
  single O-flute charts for plastic and aluminium, Amana's V-groove chart), scaled for the machine
  build so a hobby router lands on Sienci's tested LongMill numbers (about 0.09 mm per tooth and
  4.2 mm pocket passes for a 1/4 in bit in hardwood); Sienci's slot and pocket depths; Woodsmith's
  figures for 360 brass; deep passes take 25% less chip at 2x the diameter and 50% less at 3x
  (Amana, Onsrud). Extruded acrylic, Delrin, PVC, brass, Baltic birch and the in-between wood bands
  are inferred and say so.
- **Fixed on the way:** aluminium used a third of the published chip (the bit rubs); it now uses
  Amana's single-flute figures. Wood used the industrial chart's low end on every machine.
- **Scanner:** the same table, with a Machine build choice (light, hobby, rigid; the app sends the
  job's), so it judges files the way Auto makes them. "Plunging at the cutting feed" still uses the
  unscaled chart. Lite keeps its own copy of the old table (it is set aside).
- G-code of every saved job is byte for byte the same until Auto feeds is turned on.
- Tests: `tests/t_feeds.js` (9,600 bit and 297,600 step settings inside each machine's limits, the
  spot figures above, the scanner calling Auto's settings good) and `tests/ui_autofeeds.js` (the page
  flow, with happy-dom).

## 1.9.1 (2026-12-22)

The machine picker gets a Save button and stops jumping around.

- **Save machine:** tapping makes, models and Custom now only picks. The choice (and Custom's
  controller, travel and spindle fields) is shown with a **Save machine** button; Save stores it,
  closes the picker and takes you back to the tab you came from (Stock on a first visit). The
  Machine tab stays lit until the first Save.
- **Cancel:** when a machine is already saved, Cancel closes the picker and keeps it. Leaving the
  tab without saving drops the unsaved pick too.
- **Less clutter:** while the picker is open, the rest of the Machine tab (units, cut direction,
  Safe Z...) is hidden; it comes back under the one-line machine summary once you save.
- Before: a model tap stored and closed at once, Custom stored at once and left its fields mixed in
  with the other settings, and nothing brought you back to the job. G-code unchanged.

## 1.9.0 (2026-12-22)

Pick your machine by make and model. The Machine tab opens to a row of makes; tap one and its models
open under it, the same way Boat Shop opens to its parts. Picking a model sets the controller, the
machine's travel and its spindle range, and the picker folds down to one line (tap it to change).

- **31 machines:** Carbide 3D (Shapeoko 4, Shapeoko 5 Pro, Nomad 3), Genmitsu (3018-PROVer V2,
  PROVerXL 4030 V2, 4040-PRO), Lunyee (3018 Pro Max, 3018 Pro Ultra), Sienci Labs (LongMill MK2.5,
  LongMill MK3, AltMill), Inventables (X-Carve Pro), OpenBuilds (LEAD 1010 and 1515), FoxAlien
  (Masuter Pro), Two Trees (TTC450 Pro), BobsCNC (E4, KL744), V1 Engineering (LowRider 4, MPCNC),
  and Generic 3018 (most brands) and 6040 (Mach3). Travel and spindle numbers are from the makers'
  spec pages; the generic rows are typical sizes.
- **Custom:** the controller buttons as before, plus the machine's travel and spindle range (0 = not
  set). Picking Custom after a model keeps that model's numbers to start from. A job saved before
  1.9.0 opens as Custom, unchanged.
- **Mach3 / Mach4:** a new controller. Arc centres are written incremental and the file says so
  (G91.1); dwell is in seconds (a header line says to leave Mach3's milliseconds setting off); tool
  changes pause with M0; the touch plate is Mach's own (the program pauses for Auto Tool Zero instead
  of probing with G38.2 / G10 L20, which Mach reads differently). Ends with M30. The scanner knows it.
- **Machine checks:** a warning when the job spans more than the machine's travel in X, Y or Z
  (rapids included), and when a tool's rpm is outside the spindle's range. Warnings only: the
  G-code is the same.
- New job keeps the machine. GRBL, FluidNC and LinuxCNC output is byte for byte the same as 1.8.2.

## 1.8.2 (2026-12-22)

The Machine tab stands out until you pick a machine. A new visitor lands on Stock, and until now
nothing said the job was being made for GRBL in millimeters unless they opened Machine themselves.

- **Machine tab:** solid gold with a slow glow (steady, no glow, when the device asks for less
  motion) until a machine is picked; its tooltip says the G-code is for GRBL until then. Inside the
  tab, one gold line above Machine says the same.
- **Picking:** a tap on any machine counts, the one already lit included, so keeping GRBL is one tap.
  Importing a job counts too. The tab goes back to normal at once and stays normal on later visits
  (kept in this browser, `cheeseshop.machine.v1`).
- **Existing users:** a browser that already had a saved job from an earlier version counts as
  picked, so the tab doesn't light up for people who set it up before.
- Nothing else changed: same layout, same fields, same G-code.

## 1.8.1 (2026-12-22)

Each step shows only the fields its current choices use. Pick a choice and the fields that go with
it appear; fields the choice doesn't use go away. Nothing is folded away behind a "More settings":
everything that applies stays in view, the 0.8 way. Hidden fields keep their values, saved jobs open
unchanged, and the G-code is the same as 1.8.0's for the same job (every op's sample G-code compared
byte for byte).

- **Origin:** with Origin set to anything but "as set", the step's own corner or centre fields
  (Center X / Y, Corner X / Y, Sheet corner, Blank corner, Start X / Y) are hidden: Place X / Y says
  where the cut goes then. With "as set", Place X / Y stay hidden, as before.
- **Grill / vent holes:** a circle shows one size, labelled Diameter; Length (Y) shows for an ellipse
  or a rectangle.
- **Entry:** Ramp angle hides when Entry is plunge (Rectangular and Circular pocket, Counterbore,
  Rectangle profile, Straight slot).
- **Rectangle profile:** Finish allowance only for an outside or inside profile; Tab width and
  height only when Tabs per side is above 0. **Shape cutout:** Finish allowance hides when the tool
  runs on the line.
- **Facing:** Cut direction only for one-way rows. **Test pattern:** Spokes only for the spider web.
- **Lettering, V-carve:** with Cut set to engrave, the V-carve settings (tip flat, max depth, clear
  flat areas, and V-carve's path resolution) are hidden. **V-carve inlay:** the saw-off gap only
  for the plug parts.
- **Box panels:** the rabbet bit's own feeds and depth per pass only in a rabbets step; the profile
  feeds, depth per pass, cut-through and the shoulder finish depth not in a rabbets step; the rabbet
  stepover and finish allowance not in a profiles step.
- **Speaker enclosure:** the flush-mount rebate, screw holes and big-cutout tabs only when the front
  is cut, the terminal cup only when the back is, the rebate stepover only with a rebate, the part
  spacing not for the front alone.
- **Boat Shop:** Grate's corner radius and breakthrough only when the step cuts the grate out (not
  side 1); Drop boards' vents only on the side that cuts them (side 1, or square edges) and the tabs
  only on the side that cuts the boards out (side 2, or square edges).
- A number other fields depend on (a tab count, a rebate depth) updates them when you leave it.

## 1.8.0 (2026-12-22)

Back to the 0.8 layout, which has the best feel, with the safety and machine work since then
underneath. The page is 0.8's: its header, its tabs (Stock, Tools, Operations, Machine), the op
buttons, each step's fields all in view, its colours and type. The version shows next to the name.

- **Boat Shop** is one button in the op row, like the other op buttons; it opens to its parts:
  Grate, Drop-board set, Companionway ladder, Rudder sensor housing. Other groups of related ops
  can go the same way.
- **Kept from 0.12 to 0.18 (works the 0.8 way, no new panels, nothing hidden):**
  - 0.16 safety: a job with a step left out, or with errors the G-code scanner finds, is not saved
    or copied without a yes (asked every time); NaN and infinity refused; toolpath and arc checks
    against GRBL's limits; stable cache keys; overlap checks on the real arcs.
  - 0.15: curves written as G2 / G3 arcs (Machine: Curves as), Resume from a line, a step or
    FluidNC's % done (▶ in the G-code bar), full-width feed easing (Machine).
  - 0.12: a step that can't be cut is left out (marked red with the reason) and the rest still
    build; switching mm / inches converts every number of the job; inch jobs get the op defaults in
    inches.
  - 0.13: dogbone corners on Rectangular pocket, finish pass and lead arcs on Shape cutout.
  - 0.9: the guitar body shape list.
- **Left out of the page** (their source stays in the repo, and `archive/cheeseshop-0.18.0.html`
  still has them): Profile cut, Pocket: any shape, Edge chamfer / round-over, Joinery, Keyhole
  hanger, Thread mill, Tray / sign blank, Cutting board, Flutes / reeds, Texture fill, Hinge cups /
  shelf pins, Last Supper relief; copies and tight nesting; the grouped op picker, the DRO strip,
  one-line steps, More settings, Change bit and Undo, material feeds, Sheet, Per bit, Send, probing,
  templates, the Load view, time-stamped file names. A saved job with one of those ops opens with
  that step marked "not in this version" and left out of the G-code. Rectangle profile and Shape
  cutout are back in the list.
- 0.8's op names are back (Rectangular pocket, Circular pocket / bore, Straight slot…).
- `archive/cheeseshop-0.18.0.html`: the 0.18 page, as it was.
- Cheese Shop Lite is set aside: no longer linked from the site or the README (`lite/` and
  `lite.html` stay in the repo and are still built and tested).
- The page is 1.46 MB (0.18.0: 1.92 MB).
- Tests: op checks whose op isn't in this version are skipped and listed (`tests/sections.py`);
  new arc and full-width feed checks on the ops this version has; the Lite comparison puts back
  Lite's op names and skips jobs with copies.

## Cheese Shop Lite (set aside, not released)

- **Cheese Shop Lite** (`lite.html`, about 290 KB, one file, no Python): type what you want in plain
  English ("set up my Shapeoko 4 XXL", "make a box 8 x 6 x 4 inch, 1/2 plywood", "drill 4 holes
  1/4 inch, 1 inch in from the corners") and Lite opens the right operation with the settings from
  your words filled in and marked; the rest are defaults you can see and change. Works offline: the
  page carries everything, and a small service worker (`lite-sw.js`) keeps it on a phone or PC.
  - **11 operations** ported to JavaScript: facing, drill points / grid / bolt circle, circle pocket,
    counterbore, rectangle pocket, rectangle cut-out, slot, arc, box panels. Their G-code is byte for
    byte the Python engine's (`tests/t_lite.py` runs thousands of fixed and random jobs through both;
    run with CPython's sin/cos values, since browsers round the last bit differently).
  - **Machine profiles**: Generic Sim, GRBL, FluidNC, TinyBee, Shapeoko 4 / 4 XL / 4 XXL, Shapeoko 5
    Pro sizes, HDM, LongMill, Onefinity, X-Carve, 3018, 4040. A profile sets the post, units, work
    area, top feeds, spindle (router dial settings for the Carbide Compact Router and Makita), safe Z
    and probing; your own profiles are kept in the browser.
  - **Plain-English reader** works with no internet (`tests/t_lite_say.js`: 149 of 150 requests read
    right, never a wrong value). When it isn't sure it asks, with choices.
  - **Claude, optional**: with your own Anthropic API key (Settings), requests the offline reader
    can't place go to Claude Haiku 5.5, which answers with settings only, never G-code; the answer is
    checked like a typed form and anything that doesn't fit is dropped and shown.
  - Preview (top and side), the same export check as the full page (the G-code scanner, incomplete
    jobs refused), Save .nc, Copy, and **Open in full Cheese Shop** for everything Lite leaves out.
  - Box panels in an inch job: Lite converts to mm for the box generator and back. (The full page
    hands the generator inch numbers as they are, so an inch box there fails with mm-sized limits.)

## 0.18.0 (2026-12-21)

- **Boat Shop** group: wooden sailboat parts, the first three of a planned wing. Each op notes the
  lumber in board feet (parts, and about what to buy with 30% waste).
  - **Grate (cockpit / shower)**: strips with square openings in a solid frame, from a glued-up slab.
    One side: openings pocketed through, flat on top. Two sides: side 1 cuts channels along Y half
    way down and drills two flip pins; flip the slab left to right onto dowels; side 2 cuts channels
    across X half way up (they meet in square holes, the classic half-lap look) and cuts the grate
    out. The strips are spread evenly (the openings come out near the size you set), so the layout
    is the same both ways round.
  - **Drop-board set (companionway)**: washboards sized from the opening (top and bottom width,
    height, number of boards, side clearance), laid out one above the other in the order they go in.
    Ship-lap joints that shed water outward: side 1, front up, rabbets the top edges, cuts vent slots
    in the top board and drills flip pins; side 2, back up, rabbets the bottom edges and cuts the
    boards out. Square edges: one side.
  - **Companionway ladder**: two mirror-image stringers with housed dadoes for level treads at the
    ladder's angle (stopped inside the stringer, or run out of both edges when the treads are deeper
    than the stringer is wide on the slant, with a warning), ends cut level, and the treads with grip
    grooves; rise split into equal steps.
- The op picker has a Boat Shop group (open by default).
- **Rudder sensor housing** (AS5600) moved from Projects to the Boat Shop group; it cuts the same.


## 0.17.0 (2026-12-20)

- **Last Supper relief** (Surface group): Leonardo da Vinci's Last Supper as a 3D relief at any
  size, the CNC world's test carving. Set the width (the height follows, 0.514 × width) and the
  depth; rough with a flat end mill in one step and finish with a ball nose in another, like Image
  relief, whose engine it uses. The heightmap is built into the page (960 × 493 px, about 300 KB),
  so it works offline and isn't stored in saved jobs. It was made from the public-domain painting
  (Wikimedia Commons scan) with the Depth Anything V2 Small depth model (Apache-2.0): the figures and
  table come forward, the room is pressed back, and the painting's own light and shade is added as
  fine detail with the cracked plaster cleaned out. `tools/mk_lastsupper.py` makes it again
  (`tools/requirements-lastsupper.txt`); the picture is also in `reliefs/last-supper.png`.

## 0.16.0 (2026-12-20)

Safety and correctness work on the CAM engine. No operation changed what it cuts; the engine now
refuses, says so, or checks more where it used to pass things through.

- **Incomplete jobs can't leave by accident.** When a step is left out (it couldn't be cut), saving
  the .nc, copying it, sending it to FluidNC, the one-file-per-bit zip and Resume all stop and list
  what is missing with each error message; you have to say yes, each time (nothing is remembered).
  The file says `INCOMPLETE JOB` in its first lines, names the steps left out, and the file name
  gets `_INCOMPLETE`. The command line (`cheeseshop run`) writes nothing for an incomplete job unless
  `--allow-incomplete`; `api.require_complete(result)` is the same guard for code.
- **G-code scanner at export.** The same scanner as the Scan page runs on the G-code at the moment of
  export; any error a controller would stop on is listed in the same question.
- **NaN and infinity are refused everywhere** (job files, settings, points, tools, machine limits, the
  API). They used to pass every "must be positive / at most" test, because both comparisons are false
  for NaN, and could reach the G-code as `XNaN`. One module (`core/numeric.py`) decides.
- **Toolpath validation before posting.** Every step's moves are checked: finite numbers, positive
  feeds, arcs that start somewhere, have a real centre and end on their circle to the controller's own
  limit (GRBL / FluidNC refuse the move if the end is more than 0.005 mm and 0.1 % of the radius off),
  non-negative dwells. A step that fails is left out and listed like any other. The whole job is
  checked for tool and spindle order (no cut before a tool is loaded, none after the spindle stopped).
- **Arcs after rounding.** The post picks I and J on the output grid so the arc the controller reads
  (rounded start, rounded end, rounded I J) stays round: arcs written in inches, which round three
  numbers to 0.0025 mm each, were up to 0.0048 mm off against the 0.005 limit; now at most 0.003.
- **Overlap warnings follow the real arcs.** The "cuts where step N already cut" check used to join
  an arc's start to its end with a straight line; it now follows the arc (either way round, full
  circles, helixes), counts the bit's reach, and grids inch jobs in inches (it used 2 inch cells).
- **Step cache keys are stable.** The key was Python's `hash()` of text, which changes every run, and
  it ignored the units. It is now a sha256 of the canonical inputs plus the engine version, with the
  units included. The G-code parse cache of bridged engines uses a digest too.
- **Tight nesting is checked on the real geometry.** After the raster places the copies, the cut
  lines of different copies are measured against each other (arcs included): they must stay 2 x bit
  radius + the gap apart, with the check's own sampling error taken off. A placement that fails is
  tried again with more margin, then falls back to the plain grid.
- **Full-width feed easing** says when it skipped a step too large to model, and its limits are
  written at the top of `core/engage.py`.
- Tests: `tests/t_core.py` (no extra dependencies; randomised checks use fixed seeds) runs in
  `build.py --test`: non-finite numbers, validation rules, the incomplete-job guard, cache keys and
  invalidation (tool, units, stock, direction, arc fitting, full-width feed, steps before a rest
  step), determinism of three old jobs (`tests/fixtures/jobs`), arc overlap cells, nesting of stars,
  L shapes, discs and a crescent, engagement easing at the grid's edge and for tiny bits, and a
  round trip of the posted G-code against the toolpath for three posts.

## 0.15.1 (2026-12-20)

- **Uncut wood in the Sim view.** Sim now shows the whole stock block when the stock has a size:
  untouched wood is the top surface, and wood left standing where a pocket should be cleared
  (corners a bit can't reach, star tips, ridges, a missed spot) shows **blue**, with its area in
  the caption ("uncut in pockets (blue) 226 mm²", or "pockets fully cleared"). Pockets of every
  kind (Pocket: any shape, tray, board, joinery, hinge cups) report their area and floor, moved
  with Origin, copies and tight nesting.

## 0.15.0 (2026-12-20)

New operations and machine-side features.

- **Cutting / cheese board** (Projects): a rounded rectangle, oval or paddle with a handle, a juice
  groove round the inside in ramped passes (a ball nose gives the rounded groove), handle slots
  through one or both ends, a hanging hole, then the outline cut out with tabs.
- **Flutes / reeds** (Surface): flutes with tapered (teardrop), stopped or run-out ends, or rounded
  reeds (beads) cut with a ball nose; the notes say how deep the ball reaches between beads.
- **Hinge cups / shelf pins** (Holes): 35 mm cup hinges with their screw marks, and 32 mm system
  shelf-pin rows. Holes the bit's size are drilled; a smaller bit bores them with a helix.
- **Texture fill** (Surface): dimples, hammered, waves, basket weave or tooled strokes inside any
  shape, with a random "vary" and seed for a hand-made look.
- **Tight nesting** (Copies → Fill with): "tight" packs the copies by the part's real outline, not
  its box: rows slide sideways into each other's gaps and every other row may turn 180° (the
  grain keeps its way); "tight, may turn 90°" also tries the parts turned across. Stars, ovals and
  triangles fit 15–50% more on a sheet. It falls back to the plain grid when that fits as many.
- **Rest: only what earlier steps left** (Pocket: any shape): follows what the earlier steps
  really cut, with whatever bit, and clears only the wood they left above this depth (corners a
  big bit couldn't reach, the ridges a ball nose leaves).
- **Curves as arcs** (Machine → Curves as, on by default): runs of short moves that lie on a circle
  within 0.01 mm become G2 / G3 arcs, so files are smaller and the machine runs smoother.
- **Full-width feed** (Machine): where the bit cuts its full width (slots, the first pass of a
  pocket) the feed drops to this percentage, easing back up as the cut lightens. 100% = off.
- **Load view** in the preview: the path coloured by how much of the bit is in the wood.
- **Resume** (G-code toolbar): restart a job from a line or a step after a stop. The file it writes
  lifts, starts the spindle, moves over, plunges at the plunge feed and carries on from that line.
- Fixed: two cases where a pocket could hang (a ring too small for its helix entry, a wall lap
  that stalled on rounding).
- Tests run the op checks and the sample files at the same time.

## 0.14.0 (2026-12-19)

- **Trochoidal clearing** (Pocket: any shape and Tray / sign blank, Pattern → trochoidal): at the
  deep stepdown the bit runs small loops (G2 / G3 arcs, counter-clockwise for climb) that creep
  along from the middle out, so each turn takes only the **step per loop** (10% of the bit) of new
  wood and the bit is never buried. **Loop width** (60% of the bit) sets the loop size; the loop
  bands meet, so no wood is left between them. Each chain of loops is entered with a helix at the
  ramp angle; a wall lap at each level takes the corners the loops round off (and carries the
  dogbones). Slots narrower than the loop are cleared first in plain rings at the usual stepdown.
  Islands, finish allowance and rest work as with the other patterns. "Adaptive stepdown" is now
  **Deep stepdown**, shared by adaptive and trochoidal.

## 0.13.0 (2026-12-19)

New operations and shop features.

- **Pocket: any shape.** Clears any outline (the Profile cut shapes, a drawing, lettering) with
  islands left standing: a circle inside a plate stays. Rings from the middle out, each level
  ramped in along a ring (no straight plunges), separate areas cut one after another.
  - **Adaptive (light, deep)**: a narrow middle at the usual stepdown, then thin rings (15% of the
    bit) at a deep stepdown, each taking only a stepover of new wood.
  - **Finish allowance**: the walls are left for one light pass at each level.
  - **Rest**: give the bigger bit an earlier step used and only the corners and gaps it couldn't
    reach are cut.
- **Dogbone / T-bone corners** on Pocket: any shape, Pocket: rectangle and Profile cut (inside
  cuts and the inside corners of outside cuts), so square parts fit.
- **Profile cut finish pass**: a finish allowance roughs off the line, then one full-depth pass on
  it with quarter-circle lead-in and lead-out arcs (can be turned off), stepping over the tabs.
- **Edge: chamfer / round-over**: a V-bit chamfer in one pass, or a round-over / chamfer in
  stepped passes with a ball or flat bit, outside a part or inside a hole.
- **Joinery** (new group): finger joints (boards A and B), half laps (end or cross), mortise and
  tenon, bow-tie (butterfly) key and its pocket, with a fit allowance.
- **Keyhole hanger** (one or two, spaced), **Thread mill / helical bore** (internal or external
  thread, right or left hand; a helical bore for holes the bit is too small to drill).
- **Parts tray / sign blank**: pockets laid out in a tray, or a raised field sign, then the outline
  cut out with tabs.
- **Copies / fill the stock** on every step (under More settings → Copies): a grid of copies a gap
  apart, or as many as fit the stock.
- **Probing**: Z probe at each tool change and an optional Z or XYZ corner probe at the start
  (touch plate thickness and lip in Machine); an optional tool-change spot.
- **One file per bit**: downloads a zip with one .nc file per tool run.
- **Send to FluidNC** over WiFi (Machine → FluidNC address): uploads the G-code to the
  controller's SD card. Works when the page is opened from a file; from the https site it
  downloads the file and opens the controller's WebUI instead.
- **Setup sheet**: a printable page with the stock, where zero is, the bits in order, each step,
  times and the job cost (stock cost on the Stock step, shop rate in Machine).
- **Templates**: add a set of steps in one go: four built in (cutting board with a round-over,
  coasters 2 x 2, sign, box joint corner) plus your own (save the job's steps as a template); each
  step brings its bit.

## 0.12.1 (2026-12-19)

- **Shorter file names.** G-code saves as one word plus month-day and time, e.g.
  `oval_1219-1432.nc` (was `oval-profile+2_2026-12-19_1432.nc`). The word is the job name if one
  is typed, otherwise the first step's shape or operation (`drill`, `pocket`, `letters`, `vcarve`…).
  Scanner fixes save as `<file>-fix_1219-1432.nc`.
- **Job name starts blank on every launch** and is no longer saved with the job between sessions.

## 0.12.0 (2026-12-19)

Ease of use: no dead ends, sensible starting points, less on screen.

- **A step that can't be cut no longer stops the job.** It is left out (a red ✕ on the step, a
  "LEFT OUT" comment in the G-code, "1 left out" in the status) and every other step still makes
  G-code.
- **Fix buttons.** Errors that have an obvious fix offer it: Use a smaller bit (a hole or pocket
  smaller than the bit; a fitting tool already in the job, else a common bit, else one half the
  size), Use a 60° V-bit, Set corner radius to half the side, Set finish to 0, Open Stock (through
  cuts and work zeros that need the stock), or the field's default for a number out of range.
- **Numbers out of range** turn red while you type and are limited to the nearest allowed value
  when you leave the field, with a notice.
- **Messages name their step**: "Step 2 · Pocket: circle / bore" opens that step; so does clicking
  a cut in the Top preview (the cut is outlined for a moment; the pointer shows which step it is).
- **New steps start on the stock**: centred on it when its size is set (facing and drill grids
  cover all of it; projects still lay out their own sheet). Defaults recentres too.
- **Inches done properly**: switching units converts the stock, heights, bits, feeds and every
  step's sizes (Undo puts them back), and an inch job uses the ops' defaults and limits in inches.
- **Feeds and speeds**: a Material on the Stock step (softwood, hardwood, plywood, MDF, acrylic,
  HDPE, aluminium) and Fastest feed / spindle range in Machine. Changing the bit, adding a tool or a
  bit picked for a new step sets its rpm, feed and plunge from the chip load (the scanner's
  figures); changing the material re-suggests every tool's (Undo); Suggest feeds in Tools does it
  on demand.
- **Less on screen**: feeds, stepdown, entry, ramps, tabs detail, finishing, OpenType extras and
  the Origin fields sit under **More settings** in each step (with how many are changed); the
  fields that shape the cut stay in view.
- **Help on the spot**: the help for the field you are in shows under it (works on a phone).
- **Your last settings**: a new step that starts from your last settings for that operation says
  so, with Defaults and Keep.
- Messages say "Stock step" and "Machine" (no more "Setup").
- Tests: step left out, fixes, inch defaults, More settings flags (Python); fix button, message
  links, More settings, limiting, preview click, unit switch, material feeds, settings notice
  (browser).

## 0.11.0 (2026-12-19)

- **Change the bit on the fly.** Every tool in Tools and every step has a **Change bit** list of
  common bits (1/16, 1/8, 1/4 in and 3, 6 mm flat end mills, 1/8 and 1/4 in ball noses, 30°, 60°
  and 90° V-bits, a 1 in surfacing bit, 1/8 and 1/4 in drills). Picking one sets the name, size,
  type and V angle; feeds and rpm stay. In a step, if other steps share its tool, the step gets a
  new tool of its own and the others keep theirs.
- **A tool in use can be deleted.** Its steps move to the nearest tool left; deleting the last
  tool leaves a fresh blank T1. Each tool says which steps use it.
- **Each new step gets a bit that suits it**: a tool already in the job when one fits, else a
  common bit is added: a 60° V-bit for lettering, V-carve, inlay, scroll frame, ruler and dial
  ticks, a 90° V-bit for the mitre box, a ball nose for the dome and image relief, a flat end mill
  for pockets and profiles. Drilling uses a drill if there is one, else a flat end mill. Facing
  takes the widest flat.
- **No more "are you sure" and no dead ends**: deleting a step or tool, resetting a step, removing
  a file, starting a new job and opening a job file all just happen, and a bar at the bottom says
  what changed, with **Undo** for 10 s. Errors reading a file show as a notice, not a dialog.
- Tools rows re-laid out so the diameter and rpm fit and the bit types sit on one line.
- The status readout shows "…" while a run is in flight instead of a brief "error".
- Tests (browser): change bit from a shared step and from Tools, undo, deleting a tool in use and
  the last tool, lettering adds a V-bit, a pocket reuses the flat end mill.

## 0.10.0 (2026-12-19)

- **Profile cut**: one op cuts out (outside the line), cuts a hole (inside) or follows the line of
  a rectangle, rounded rectangle, circle, oval, slot, polygon, star, your own drawing (SVG / DXF) or
  lettering, to a depth or through the stock with tabs. Only the size fields for the chosen shape
  show. Rectangle profile and Shape cutout are no longer in the list; jobs that use them still open
  and cut the same.
- **Operation picker**: one row per op (icon, plain name, one-line description) in six groups that
  fold: Cut out, Pockets & holes, Carve & engrave, Surface, Projects, Test (Projects and Test start
  folded; the page remembers). Type in the box to find an op by name or description; Enter adds the
  first match. Once a job has steps, the list folds into an Add operation button.
- **Plain names**: Pocket: rectangle, Pocket: circle / bore, Slot: straight, Groove: arc / circle,
  Vent / grill holes, Dial ticks, Box: V-bit mitre, Speaker box, Phone stand: landscape, Electric
  guitar, Rudder sensor housing. The long description moved out of the tooltip into an
  "About this op" line inside each step.
- **Saved file names** say what the file is and when it was saved: the job name, or the first step
  and how many more, plus date and time, e.g. `oval-profile+2_2026-12-19_1432.nc` (G-code and
  exported job), `part-fixed_2026-12-19_1432.nc` (scanner). Saves no longer overwrite each other.
- **Look**: a plain machine-control layout. Neutral grey panels, gold only for what is selected,
  numbers in a monospace font with their unit beside them, selected choices filled. A strip under
  the title reads like a DRO (machine, units, stock, tools, steps, estimated time, status); click a
  part to go there. A closed step is one line with its depth and ✓ / ! from the last run.
- **Code**: the page is now plain sources in `src/page/` (index.html, style.css, app.js) and the
  whole Python package in `src/cheeseshop/`; the old base page and the round4-9 patch scripts are
  gone. The version is in `src/cheeseshop/__init__.py`. The built page is the same as before this
  change (checked line by line) apart from the features above.
- Rollback: 0.9.0 is tagged `v0.9.0` and kept as `archive/cheeseshop-0.9.0.html`.
- Tests: every Profile cut shape (size from the toolpath, inside / outside / on the line, rotation,
  through with tabs, climb / conventional, drawing mode same as the old Shape cutout), old jobs still
  build, every op has a short description, picker search and folding, file names. Profile cut
  (oval) and its lettering cutout are in the scanner's clean check.

## 0.9.0 (2026-12-17)

- **Body shapes for the electric guitar**: a Body shape list with eight common solid body outlines
  at full size besides the original one: single-cut carved top (LP style, about 17-1/4 x 13in),
  double-cut with pointed horns (SG style), offset double-cut (S style), single-cut slab (T style),
  offset waist (JM style), modern double-cut with rounded horns, angular offset (EX style) and V.
  They are drawn from published overall sizes, not traced from any maker's drawing, and the names
  only say which family each one belongs to. Own drawing (SVG or DXF) is still there as the last
  choice, with the same neck direction, length, shift and mirror fields as before. Every body work
  (routes, back, outline, top and back carves, face relief) follows the shape picked.
- **Cavity and contours** (body back, carves, outline): placed for the shape (default) puts the
  control cavity where it fits that body with wood round it, clear of the pickup routes and the
  bridge, and sets the arm bevel and belly cut where they suit it (none on the carved-top and slab
  shapes). If the cavity won't fit, it is made smaller and you are told (a warning when you typed the size).
  Set by hand gives back the cavity and contour fields as before.
- Jobs saved with your own body drawing in 0.7 or 0.8 open on the original shape: pick Own drawing
  (SVG / DXF) and the file is used again. A cavity you moved by hand needs Set by hand.
- Tests: each shape builds its routes, back and outline at guitar size, the single-cut is about
  438 x 330 mm, rough carves on two shapes have no warnings, and the drawn-outline tests use Own
  drawing. Routes, back, outline and rough top carve of every new shape are in the scanner's clean
  check on GRBL, FluidNC and LinuxCNC.

## 0.8.0 (2026-12-13)

- **Lettering** (Engraving): type text and carve it in a font from a library of about 2,000
  open-licensed families (every family of github.com/google/fonts), 18 single-line engraving fonts
  (Hershey and EMS) or a font file of your own. Several lines, capital height, letter spacing, line
  spacing, alignment; outline fonts are shaped with HarfBuzz, so kerning, ligatures and joined
  script letters come out as the type designer drew them, with switches for swashes, stylistic
  alternates, stylistic sets and any other OpenType feature. Joined letters are merged into one
  clean outline. Cut: V-carve (outline fonts), or engrave on the line at a set depth (single-line
  fonts, or any font with a flat or ball bit).
- **Text along curves and shapes**: straight, circle, ellipse, rounded rectangle, polygon, wave, or
  your own line from an SVG or DXF. Text sits centred at an angle (or a % along your line), reads
  clockwise or anticlockwise, lifts off the line by an offset, and its letters either bend to the
  curve or stay rigid and turn.
- **Font picker**: search by name or style, quick filters (Calligraphy, Script, Handwriting,
  Blackletter, Brush, Serif, Sans, Display, Mono), style tags, writing system, live previews in each
  font with your own text. Tabs for the single-line fonts (drawn from their strokes) and your own
  fonts (TTF, OTF and WOFF, kept in this browser). A font's file is fetched the first time a job
  uses it and kept in this browser, so it keeps working offline.
- **Shape cutout** and **V-carve inlay** have a Source field: a drawing (as before) or lettering,
  with the same fonts and layouts. Single-line fonts are refused there, with the reason.
- A failed engine call (a font still loading) is no longer cached, so the next run tries again.
- Tests: lettering in a built-in single-line font, an outline font (Pinyon Script) V-carved and on
  every layout, cut out and inlaid, and the refusals. Lettering G-code (engraved on a circle,
  V-carved on a wave, cut out, inlay plug) is in the scanner's clean check on GRBL, FluidNC and
  LinuxCNC; every other op's G-code is unchanged. The outline-font tests need harfbuzzjs from npm
  (`npm install --prefix out harfbuzzjs@1.6.4`); without it they are skipped with a note.

## 0.7.0 (2026-12-12)

- **Electric guitar: your own body shape.** **Body outline (SVG / DXF)** replaces the built-in body
  outline in every body Work; its largest closed shape is the body. Say which way the neck points
  in the drawing, scale it with Body length (0 keeps its own size; a drawing outside 250 to 700 mm
  asks for one), slide it along the neck with Neck joint inset and across with Centreline shift,
  mirror it with Mirror drawing. The neck pocket, routes and cavity stay where the fit puts them.
- **Electric guitar: carved body.** Five new Works shape the body in 3D:
  body back carve rough / finish (belly cut, back round-over), body top carve rough / finish (arch,
  arm bevel, top round-over, and the face relief if one is loaded) and body relief (the relief alone,
  with a small ball nose). Rough with a flat bit in levels leaving an allowance, finish with a ball
  nose; both are drop-cutter rasters over the shaped surface, run only where there is something to
  cut. Defaults: 9.5 mm round-overs, a 12 mm arm bevel on the bass side above the bridge, a 15 mm
  belly cut, no arch. A trench round the outline is carved to the edge's own height, so the round-over
  runs out cleanly; the trench widens itself to the bit + 2 mm. Body outline has two new switches,
  Top already carved and Back already carved: the outline then feeds in from the carve's trench and its tabs stand on
  the edge the carves leave.
- **Face relief** from a greyscale picture (white left alone, black cut to Relief depth) or an STL
  model read top-down into a height picture on the page (up to 600 px; its own width and height in
  mm fill in Relief width and Relief depth when those are 0). Place it from the saddle line and off centre,
  turn it, invert it, smooth it to soften pixel steps; it stays off the edge (Relief clear of edge).
- Checks for the carving: refused if the edge would be under 6 mm thick; warned when the body is
  thinner than 12 mm anywhere, when the top carve comes down over the pickup routes, the bridge
  seat or the control cavity, when the relief overlaps the routes, bridge or neck pocket, and when
  the back carve reaches the control cover or the neck plate.
- The drop-cutter raster can skip the columns of each row that have nothing to cut (used by the body
  carves, about 3 times faster there; the neck and fretboard carves are unchanged).
- Tests: a drawn body in all four neck directions lands on the built-in one, carve depths, the edge
  and overlap checks, relief depth from a picture and an STL, the outline after carving, timing. All
  five new Works are in the scanner's clean check on GRBL, FluidNC and LinuxCNC; every other op's
  G-code is unchanged.

## 0.6.0 (2026-12-11)

- **V-carve inlay** (Engraving): a pocket and a matching plug from one SVG or DXF drawing, cut with
  the same V-bit, one step per part. The pocket is V-carved to the pocket depth; the plug is the
  mirror image, carved with a start depth (pocket depth less the glue gap) so its walls meet the
  pocket's, its background cleared a saw-off gap deeper out to a border. Optional flat-bit steps
  clear the pocket floor and the plug background first, ramped down along each loop. Warns when
  the glue gap isn't less than the pocket depth, when clearing ridges would hold the plug off,
  when the border is too narrow for the walls (widened), about spots too narrow for the flat bit
  and about V-bit tip flats. Defaults: 5 mm pocket, 1 mm glue gap, 2.5 mm saw-off gap, 6 mm border,
  2 mm per pass. Tests in `tests/t_ops.py` (including a simulated fit of plug in pocket); its
  G-code is in the scanner's clean check.
- **Shape cutout (SVG / DXF)** (Profiles): cuts every closed shape in a drawing out of the sheet,
  outside, inside or on the line; auto cuts outer outlines outside and the holes in them inside,
  holes first so the part stays held. Each pass ramps down along the outline; holding tabs (per
  shape or by spacing, optional on holes) on the last passes. Fit width / height, rotate,
  mirror. Warns about open lines (skipped), holes smaller than the bit and spots narrower than
  it (slots, sharp inside corners). Reads files with V-Carve Studio's importer and offsets with
  Clipper. Tests in `tests/t_ops.py`; its G-code is in the scanner's clean check.
- **Electric guitar (body, neck, fretboard)** (Projects): one op with a **Work** choice, so a guitar
  is a few steps that differ only in Work (duplicate a step, change Work; every size stays the same).
  Each part is cut on its own blank, flipped over its long centreline onto dowel pins for the back.
  - Body (1-3/4"): bolt-on neck pocket 2-3/16" x 3" x 5/8" with a rounded heel end and neck screw
    holes for the 1-1/2" x 2" plate pattern; humbucker routes with ears, 3/4" deep; on the back a
    control cavity with a cover recess, pot and toggle holes through the wood left over it; the
    outline (an original offset double-cutaway) with tabs.
  - Neck (3/4" maple + 1/4" fretboard): StewMac Hot Rod low-profile truss rod channel (1/4" x 3/8",
    wider and deeper at the headstock adjuster, with an access slot); six in-line tuner holes at the
    4-11/16" spread on an original headstock; the back carved C, D or V from 0.850" at the 1st fret to
    0.890" at the 12th, the headstock thinned to 0.540", a full-thickness heel and smooth transitions
    (rough with a flat bit, finish with a ball nose); the outline from the carve's trench.
  - Fretboard: 9-1/2" radius (ball nose), equal-tempered fret slots that follow the radius, dots
    (doubles at 12 and 24), outline.
  - Scale, frets, nut and heel width, nut-to-heel and the rest are fields; the saddle line's
    distance from the pocket is noted for placing the bridge.
- Heightfield carving: a drop-cutter raster (flat or ball) used by the neck carve and the fretboard
  radius; checked against the target surface within 0.15 mm.
- `cut_loop` can feed down to a floor another job cut (`feed_in`), so an outline run without that job
  plunges at the plunge feed instead of rapiding into wood.
- Tests: `tests/t_ops.py` checks the pocket, routes, pins, truss rod, tuner spread, neck depths at the
  1st and 12th frets, fret positions and the radius; every Work's G-code is in the scanner's clean check.

## 0.5.0 (2026-12-11)

- **Rudder angle sensor (AS5600)** (Projects): a housing for an AS5600 magnetic angle module, cut
  from the top of one sheet of HDPE or acetal: a base with the board pocket (potted in epoxy),
  cable channel, mounting flange and screw pilots; a bearing cap (fitted upside down) with the
  magnet chamber, its depth set from the mating face so the magnet-to-chip gap doesn't depend on
  the sheet; an input arm with link-rod holes; and a jig that centres the magnet on the bolt head.
  Tests in `tests/t_ops.py`; its G-code is in the scanner's clean check.
- Rudder angle sensor: the cap-screw length in the hardware note follows the sheet (3/4" for a
  1/2" sheet, 1-1/4" for 3/4"); it always said 3/4", which doesn't reach the base through a 19 mm cap.
- **3D model from G-code** (`tools/gcode_model.py`): simulates the bit through the stock and writes
  the cut sheet, each part freed from its tabs, and the rudder sensor assembled with its hardware
  (bolt, magnet, washer, nuts, screws, board, cable) as STL, plus a viewer page that animates
  sheet, parts out, exploded and assembled.

## 0.4.0 (2026-11-27)

- **G-code scanner** (the Scan button): load G-code from any CAM and it finds what breaks bits or
  stops the controller: rapids through the stock or skimming it, rapid plunges, XY moves with Z
  unknown (start, after a tool change), the spindle off or M4, no spin-up pause, feed moves with no
  F, fast plunges, arcs GRBL/FluidNC reject (radius error 33) or R arcs that can't exist, drilling
  cycles and M6 on GRBL, unknown codes and letters, broken comments, non-ASCII characters (bytes
  GRBL reads as real-time commands), missing G21/G90/M30, low tool changes and program ends, G92,
  G28, spoilboard cuts. Each fixable problem has a Fix toggle; the copy keeps the file's modal
  state, units and G91 around every inserted line, and is read again to show what is left.
  Preview and Sim draw the copy; changed lines are highlighted; line numbers jump to the G-code.
- **Feeds and speeds** per bit: chip load from the file's rpm and feeds against the material's
  range, advice kept under the machine's top feed and the spindle's rpm range, depth per pass,
  plunge; "Apply" writes the advice into the copy.
- The scanner is JavaScript (`adapters/gscan.js`), so it runs before Python loads. The same page
  without Python is **`gscan.html`**: the scanner on its own (GitHub Pages, and a Claude artifact).
- Tests: `tests/t_scan.js` (one file per mistake, and every op's own G-code must scan clean),
  `tests/ui_scan.py` (browser). Fixed the "Â·" shown in file and picture fields.
- Both pages are online through GitHub Pages
  ([scanner](https://james90630.github.io/cheeseshop/gscan.html),
  [full app](https://james90630.github.io/cheeseshop/cheeseshop.html)), with QR codes in `qr/`
  (shown in the README) for handing out.

## 0.3.3 (2026-11-25)

- **Saves go into one folder**: the .nc download and job export write into a folder picked on the
  first save and remembered after (Edge/Chrome's folder access; Edge may ask once a session to
  allow it). Other browsers still download into their download folder.

## 0.3.2 (2026-11-15)

- A circular pocket within half a tool radius of the bit's size (e.g. the M6 counterbore's 6.6 mm
  hole with a 1/4" bit) plunges instead of a helix dozens of turns deep (only if the bit can plunge).
- Dome / dish: "Bit end: ball" with a non-ball tool is computed as flat, with a warning (a ball
  path cut with a flat bit gouges).
- Inch jobs warn that the defaults are millimetre values; the Units field says so too.
- An op's stock-thickness field now says "(Stock)" (it said "(Setup)").

## 0.3.1 (2026-11-15)

- **Stock is the first step of the flow**: the Job pane runs 1 Stock → 2 Tools → 3 Operations,
  with the machine settings behind the gear. A new job opens on Stock; the preview draws the
  stock (Top and Side); cuts that run off it, or more than 2 mm into the spoilboard, are flagged.
- Deleting a step with ✕ no longer asks for confirmation.
- The repo builds on its own: the generator engines are vendored in `vendor/`
  (`tools/sync_vendor.py` refreshes them); `python build.py --release` updates `cheeseshop.html`.
- Tests: stock warnings in `tests/t_ops.py`; `tests/ui_flow.py` drives the page in Edge.

## 0.3.0 (2026-11)

- Python runs in a Web Worker; per-step caching of toolpaths, G-code and preview analysis.
- Ops added to the original page: Box panels, V-bit mitre box, Phone stand, Landscape speaker
  stand, Image relief, V-carve, Scroll frame, Speaker enclosure, Drill grid.
- Every op has an Origin; Setup gained work zero and stock thickness; tools gained type, V angle
  and feeds; autosave; Sim preview mode; bit-type and overlap warnings; notes above the G-code.
