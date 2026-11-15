# Changelog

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
