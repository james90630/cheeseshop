# Status

_Last updated 2026-12-19. Read this first in any session (laptop, phone or cloud), and update it when the state changes._

**State:** 0.12.1 (2026-12-19) is the latest release (short .nc names like `oval_1219-1432.nc`; job name blank each launch). 0.12.0 added no dead ends (a bad step is left out, fix buttons, limits), new steps centred on the stock, unit switching that converts, material-based feeds, More settings, clickable messages and preview. 0.11.0 added bit swapping and Undo; 0.10.0 added Profile cut (any shape), a grouped operation picker with search, plain op names, time-stamped file names and a plainer machine-control look. The page is now plain sources: `src/page/` (index.html, style.css, app.js) plus the Python package in `src/cheeseshop/`. The version lives in `src/cheeseshop/__init__.py`. Phone and cloud sessions work through PRs on GitHub, so `git pull` before starting on the laptop. [CHANGELOG.md](CHANGELOG.md) has the details.

**Rollback:** `git checkout v0.11.0 -- cheeseshop.html` (or any earlier tag); `archive/cheeseshop-0.9.0.html` opens on its own. A copy is also kept next to the live page in `Documents\Projects\Cheese Shop\archive\`.

**Next:** nothing is queued. Possible later work: merge the two pockets into one "Pocket" op with a shape choice (left out because their fields differ: pattern and entry).

**Blocked on:** nothing.

**Rules:** edit the sources and run `build.py`. Never hand-edit the built `cheeseshop.html`. Commit and push to github.com/james90630/cheeseshop. When a release changes behaviour, update `PROMPT.md` in cheese-for-all to match.
