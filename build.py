"""Build cheeseshop.html from this folder.

    python build.py            -> out/cheeseshop.html
    python build.py --test     -> also runs the op tests against the built page (needs Node.js)
    python build.py --release  -> also copies it to ./cheeseshop.html (the ready-to-open page in the repo)
    python build.py --install  -> also copies it and gscan.html next to this folder (the old one goes to
                                  out/previous.html); tools/desktop_icons.ps1 puts icons for them on the desktop

The generator engines are read from vendor/ (refresh it from their project folders with
tools/sync_vendor.py); see README.md.
"""
import os
import re
import shutil
import subprocess
import time
import sys
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
VENDOR = os.environ.get("CHEESESHOP_VENDOR") or os.path.join(HERE, "vendor")
OUT = os.path.join(HERE, "out")
ENG = os.path.join(OUT, "engines")


def step(*args):
    subprocess.run([sys.executable, *args], check=True)


def side_by_side(jobs, env):
    """Run {name: command} at the same time, on all but two of the cores; each one's output is printed when
    it ends (and kept in out/logs). The names of those that failed."""
    logs = os.path.join(OUT, "logs")
    os.makedirs(logs, exist_ok=True)

    def one(name):
        t0, log = time.time(), os.path.join(logs, re.sub(r"\W+", "-", name) + ".log")
        with open(log, "w", encoding="utf-8") as f:
            rc = subprocess.run(jobs[name], env=env, stdout=f, stderr=subprocess.STDOUT).returncode
        with open(log, encoding="utf-8", errors="replace") as f:
            print(f"\n== {name}: {'ok' if rc == 0 else 'FAILED'}, {time.time() - t0:.0f} s\n{f.read().strip()}", flush=True)
        return rc
    with ThreadPoolExecutor(max(1, (os.cpu_count() or 4) - 2)) as pool:
        return [name for name, rc in zip(jobs, pool.map(one, jobs)) if rc]


def main():
    if os.path.isdir(ENG):
        shutil.rmtree(ENG)
    os.makedirs(ENG)
    shutil.copy(os.path.join(HERE, "adapters", "csengine.js"), ENG)
    # the G-code scanner: plain JS, no bundling, with the shared feeds table (adapters/feeds.js) ahead of it
    with open(os.path.join(ENG, "gscan.js"), "w", encoding="utf-8", newline="\n") as f:
        for name in ("feeds.js", "gscan.js"):
            with open(os.path.join(HERE, "adapters", name), encoding="utf-8") as g:
                f.write(g.read() + "\n")
    # fonts for lettering: the font store, with three single-line fonts built in (works offline)
    step(os.path.join(HERE, "tools", "mk_fontlib.py"), os.path.join(HERE, "adapters", "fontlib.js"),
         os.path.join(HERE, "fonts", "single"), os.path.join(ENG, "fontlib.js"))
    step(os.path.join(HERE, "tools", "mk_boxes.py"), VENDOR, ENG)
    step(os.path.join(HERE, "tools", "mk_groups.py"), VENDOR, os.path.join(HERE, "adapters"), ENG)
    page = os.path.join(OUT, "cheeseshop.html")
    step(os.path.join(HERE, "tools", "mk_html.py"), page, os.path.join(HERE, "src"), ENG)
    if shutil.which("node"):   # every script in the page must at least parse
        subprocess.run(["node", os.path.join(HERE, "tests", "check_page.js"), page], check=True)
    if "--test" in sys.argv:
        x = os.path.join(OUT, "extracted")
        if os.path.isdir(x):
            shutil.rmtree(x)
        step(os.path.join(HERE, "tools", "extract.py"), page, x)
        env = dict(os.environ, PYTHONIOENCODING="utf-8")
        # lettering: the test font (tests/fonts) and HarfBuzz for outline fonts, if it is in out/
        # (npm install --prefix out harfbuzzjs@1.6.4); without it only single-line lettering is tested
        env.setdefault("CHEESESHOP_FONTS", os.path.join(HERE, "tests", "fonts"))
        hb = os.path.join(OUT, "node_modules", "harfbuzzjs", "dist", "index.mjs")
        if os.path.exists(hb):
            env.setdefault("CHEESESHOP_HB", hb)
        else:
            print("note: harfbuzzjs is not in out/node_modules, so outline-font lettering is not tested "
                  "(npm install --prefix out harfbuzzjs@1.6.4 adds it)")
        smp = os.path.join(OUT, "samples")   # the scanner: its cases, then every op's G-code must scan clean
        if os.path.isdir(smp):
            shutil.rmtree(smp)
        os.makedirs(smp)
        def test(name, *args):
            return [shutil.which("node") if name.endswith(".js") else sys.executable, os.path.join(HERE, "tests", name), *args]
        # the op checks and the scanner's samples take minutes: in shares, side by side with everything else
        # core checks, the safety layer: number checks, toolpath validation, export guard, cache keys, nesting, round trip
        jobs = {"core checks": test("t_core.py", x)}
        jobs.update({f"op checks {k} of 5": test("t_ops.py", x, f"{k}/5") for k in (5, 1, 2, 3, 4)})
        jobs.update({f"samples {k} of 3": test("mk_samples.py", x, smp, f"{k}/3") for k in (1, 2, 3)})
        # Auto feeds: the shared table (every material, bit, op, machine build, level) and the page
        jobs["feeds table"] = test("t_feeds.js")
        if os.environ.get("HAPPYDOM") or subprocess.run(["node", "-e", "require('happy-dom')"], capture_output=True).returncode == 0:
            jobs["page: auto feeds"] = test("ui_autofeeds.js", page)
            jobs["page: tools"] = test("ui_deltool.js", page)
            # every operation tapped from its button: on no stock, a small, an inch, a thin and a big one; then the fix buttons
            jobs.update({f"page: operations, {part}": test("ui_ops.js", page, part) for part in ("none", "mm", "inch", "thin", "big", "flows")})
        else:
            print("note: happy-dom is not installed, so the Auto feeds, tools and operations of the page are not tested (npm install --prefix out happy-dom@15, then set HAPPYDOM=out/node_modules/happy-dom)")
        # the machine picker on the full page, when jsdom is installed
        if os.environ.get("JSDOM") or subprocess.run(["node", "-e", "require('jsdom')"], capture_output=True).returncode == 0:
            jobs["page: machine picker"] = test("ui_machine.js", page)
        else:
            print("note: jsdom is not installed, so the machine picker is not tested (npm install --prefix out jsdom, then set JSDOM=out/node_modules/jsdom)")
        # the page on a narrow phone, in a real browser: every op group and operation, the machine picker and the other panels, by tapping
        if os.path.isdir(os.environ.get("PLAYWRIGHT") or os.path.join(OUT, "node_modules", "playwright-core")):
            jobs.update({f"page: on a phone, {part}": test("ui_phone.js", page, part, "width=360") for part in ("ops1", "ops2", "ops3", "machine", "tabs", "views", "help")})
        else:
            print("note: playwright-core is not in out/node_modules, so the page is not tested on a phone's screen (npm install --prefix out playwright-core; it drives the Edge or Chrome on this computer)")
        t0 = time.time()
        bad = side_by_side(jobs, dict(env, PYTHON=sys.executable))
        if not any(name.startswith("samples") for name in bad):
            after = {f"scanner {k} of 4": test("t_scan.js", smp, f"{k}/4") for k in (1, 2, 3, 4)}
            after["resume"] = test("t_resume.js", smp)
            bad += side_by_side(after, env)
            jobs.update(after)
        print(f"tests: {len(jobs)} in {time.time() - t0:.0f} s, " + (f"FAILED: {', '.join(bad)}" if bad else "all passed"))
        if bad:
            raise SystemExit(1)
    # the scanner on its own: a page for GitHub Pages and the Claude artifact
    step(os.path.join(HERE, "tools", "mk_scanner.py"), page, os.path.join(OUT, "gscan.html"), os.path.join(OUT, "gscan-artifact.html"))
    if "--release" in sys.argv:
        shutil.copy2(page, os.path.join(HERE, "cheeseshop.html"))
        shutil.copy2(os.path.join(OUT, "gscan.html"), os.path.join(HERE, "gscan.html"))
        print("released", os.path.join(HERE, "cheeseshop.html"), "and gscan.html")
    if "--install" in sys.argv:
        live = os.path.join(os.path.dirname(HERE), "cheeseshop.html")
        if os.path.exists(live):
            shutil.copy2(live, os.path.join(OUT, "previous.html"))
        shutil.copy2(page, live)
        scan = os.path.join(os.path.dirname(HERE), "gscan.html")
        shutil.copy2(os.path.join(OUT, "gscan.html"), scan)
        print("installed", live, "and", scan, "(the desktop icons from tools/desktop_icons.ps1 open these)")


if __name__ == "__main__":
    main()
