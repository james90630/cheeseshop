# Status

_Last updated 2026-12-19. Read this first in any session (laptop, phone or cloud), and update it when the state changes._

**State:** 0.14.0 (2026-12-19) is the latest release: trochoidal clearing (Pocket: any shape and Tray, Pattern → trochoidal: G2/G3 loops at a deep stepdown, helix entries, wall lap, narrow slots pre-cleared). 0.13.0: Pocket: any shape (islands, adaptive, rest, finish), dogbone/T-bone corners, profile finish pass with lead arcs, Edge chamfer/round-over, Joinery (finger, half lap, mortise/tenon, bow-tie), keyhole, thread mill/helical bore, parts tray/sign blank, copies/fill, probing (tool change + XYZ start), one file per bit (zip), Send to FluidNC, setup sheet with cost, job templates. 0.12.1 shortened .nc names. 0.12.0 added no dead ends (a bad step is left out, fix buttons, limits), new steps centred on the stock, unit switching that converts, material-based feeds, More settings, clickable messages and preview. 0.11.0 added bit swapping and Undo; 0.10.0 added Profile cut (any shape), a grouped operation picker with search, plain op names, time-stamped file names and a plainer machine-control look. The page is now plain sources: `src/page/` (index.html, style.css, app.js) plus the Python package in `src/cheeseshop/`. The version lives in `src/cheeseshop/__init__.py`. Phone and cloud sessions work through PRs on GitHub, so `git pull` before starting on the laptop. [CHANGELOG.md](CHANGELOG.md) has the details.

**Rollback:** `git checkout v0.11.0 -- cheeseshop.html` (or any earlier tag); `archive/cheeseshop-0.9.0.html` opens on its own. A copy is also kept next to the live page in `Documents\Projects\Cheese Shop\archive\`.

**Next:** nothing is queued. Untested on the machine: Send to FluidNC (needs the page opened from file, and a FluidNC board on WiFi) and the probe sequences: air-test both first. Air-test a trochoidal pocket in scrap too. Possible later work: nesting irregular parts (copies are a grid); merge the two pockets into one "Pocket" op with a shape choice (left out because their fields differ: pattern and entry).

**Blocked on:** nothing.

**Rules:** edit the sources and run `build.py`. Never hand-edit the built `cheeseshop.html`. Commit and push to github.com/james90630/cheeseshop. When a release changes behaviour, update `PROMPT.md` in cheese-for-all to match.
