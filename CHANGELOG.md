# Changelog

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
