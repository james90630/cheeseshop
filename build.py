"""Build cheeseshop.html from this folder.

    python build.py            -> out/cheeseshop.html
    python build.py --test     -> also runs the op tests against the built page (needs Node.js)
    python build.py --release  -> also copies it to ./cheeseshop.html (the ready-to-open page in the repo)
                                  (and lite.html, lite-sw.js, lite.webmanifest: Cheese Shop Lite)
    python build.py --install  -> also copies it and gscan.html next to this folder (the old one goes to
                                  out/previous.html); tools/desktop_icons.ps1 puts icons for them on the desktop

The generator engines are read from vendor/ (refresh it from their project folders with
tools/sync_vendor.py); see README.md.
"""
import os
import shutil
import subprocess
import time
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
VENDOR = os.environ.get("CHEESESHOP_VENDOR") or os.path.join(HERE, "vendor")
OUT = os.path.join(HERE, "out")
ENG = os.path.join(OUT, "engines")


def step(*args):
    subprocess.run([sys.executable, *args], check=True)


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
        # the op checks and the scanner's samples run side by side (each takes minutes)
        smp = os.path.join(OUT, "samples")   # the scanner: its cases, then every op's G-code must scan clean
        if os.path.isdir(smp):
            shutil.rmtree(smp)
        t0 = time.time()
        with open(os.path.join(OUT, "samples.log"), "w", encoding="utf-8") as slog:
            ms = subprocess.Popen([sys.executable, os.path.join(HERE, "tests", "mk_samples.py"), x, smp], env=env,
                                  stdout=slog, stderr=subprocess.STDOUT)
            ops_rc = subprocess.run([sys.executable, os.path.join(HERE, "tests", "t_ops.py"), x], env=env).returncode
            ms_rc = ms.wait()
        # the safety layer: number checks, toolpath validation, export guard, cache keys, nesting, round trip
        core_rc = subprocess.run([sys.executable, os.path.join(HERE, "tests", "t_core.py"), x], env=env).returncode
        print(open(os.path.join(OUT, "samples.log"), encoding="utf-8").read().strip())
        print(f"op checks and samples: {time.time() - t0:.0f} s")
        if ops_rc or core_rc or ms_rc:
            raise SystemExit("op checks failed" if ops_rc else "core checks failed" if core_rc else "making the samples failed (out/samples.log)")
        subprocess.run(["node", os.path.join(HERE, "tests", "t_scan.js"), smp], check=True)
        subprocess.run(["node", os.path.join(HERE, "tests", "t_resume.js"), smp], check=True)
        # Auto feeds: the shared table (every material, bit, op, machine build, level) and the page
        subprocess.run(["node", os.path.join(HERE, "tests", "t_feeds.js")], check=True)
        if os.environ.get("HAPPYDOM") or subprocess.run(["node", "-e", "require('happy-dom')"], capture_output=True).returncode == 0:
            subprocess.run(["node", os.path.join(HERE, "tests", "ui_autofeeds.js"), page], check=True, env=dict(os.environ, PYTHON=sys.executable))
            subprocess.run(["node", os.path.join(HERE, "tests", "ui_deltool.js"), page], check=True, env=dict(os.environ, PYTHON=sys.executable))
        else:
            print("note: happy-dom is not installed, so the Auto feeds and tool delete page flows are not tested (npm install --prefix out happy-dom@15, then set HAPPYDOM=out/node_modules/happy-dom)")
    # the scanner on its own: a page for GitHub Pages and the Claude artifact
    step(os.path.join(HERE, "tools", "mk_scanner.py"), page, os.path.join(OUT, "gscan.html"), os.path.join(OUT, "gscan-artifact.html"))
    # Cheese Shop Lite: the small plain-English page, one file, no Python (works offline)
    lite = os.path.join(OUT, "lite.html")
    step(os.path.join(HERE, "tools", "mk_lite.py"), os.path.join(HERE, "lite"), ENG, lite)
    size = os.path.getsize(lite)
    if size > 320_000:
        raise SystemExit(f"lite.html is {size:,} bytes: keep it under 320 KB")
    if shutil.which("node"):
        subprocess.run(["node", os.path.join(HERE, "tests", "check_page.js"), lite], check=True)
    if "--test" in sys.argv:
        # Lite's engine against the Python one (same G-code, byte for byte), its plain-English reader,
        # the Claude helper with a stand-in for Anthropic, and the page flow when jsdom is installed
        subprocess.run([sys.executable, os.path.join(HERE, "tests", "t_lite.py"), ENG, "1500"], check=True)
        subprocess.run(["node", os.path.join(HERE, "tests", "t_lite_say.js"), ENG, os.path.join(HERE, "lite")], check=True)
        subprocess.run(["node", os.path.join(HERE, "tests", "t_lite_ask.js"), ENG, os.path.join(HERE, "lite")], check=True)
        jsd = os.environ.get("JSDOM")
        if jsd or subprocess.run(["node", "-e", "require('jsdom')"], capture_output=True).returncode == 0:
            subprocess.run(["node", os.path.join(HERE, "tests", "ui_lite.js"), lite], check=True)
            subprocess.run(["node", os.path.join(HERE, "tests", "ui_lite_guide.js"), lite], check=True)
            subprocess.run(["node", os.path.join(HERE, "tests", "ui_machine.js"), page], check=True, env=dict(os.environ, PYTHON=sys.executable))
        else:
            print("note: jsdom is not installed, so the Lite page flow is not tested (npm install --prefix out jsdom, then set JSDOM=out/node_modules/jsdom)")
    if "--release" in sys.argv:
        for f, src in (("lite.html", lite), ("lite-sw.js", os.path.join(HERE, "lite", "lite-sw.js")),
                       ("lite.webmanifest", os.path.join(HERE, "lite", "lite.webmanifest"))):
            shutil.copy2(src, os.path.join(HERE, f))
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
