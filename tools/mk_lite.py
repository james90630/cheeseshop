"""Build Cheese Shop Lite: one HTML file with everything it needs inside (works offline).

    python tools/mk_lite.py <lite folder> <engines folder> <out.html>

Inlines lite/style.css and, in order: the engine registry and box generator (from the engines
folder that build.py makes), the G-code scanner, then Lite's own scripts."""
import os
import sys

LITE, ENG, OUT = sys.argv[1:4]
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPTS = [os.path.join(ENG, "csengine.js"), os.path.join(ENG, "boxpanels.js"), os.path.join(ROOT, "adapters", "gscan.js")] + \
          [os.path.join(LITE, f) for f in ("core.js", "job.js", "ops.js", "machines.js", "link.js", "say.js", "ask.js", "app.js", "send.js")]


def read(p):
    with open(p, encoding="utf-8") as f:
        return f.read()


page = read(os.path.join(LITE, "index.html"))
js = "\n".join(read(p) for p in SCRIPTS)
if "</script" in js.lower():
    raise SystemExit("a script holds '</script': it would end the page's script early")
for mark, text in (("/*LITE:css*/", read(os.path.join(LITE, "style.css"))), ("/*LITE:js*/", js),
                   ("<!--LITE:manifest-->", '<link rel="manifest" href="lite.webmanifest">')):
    if page.count(mark) != 1:
        raise SystemExit(f"index.html must hold {mark} once")
    page = page.replace(mark, text)
with open(OUT, "w", encoding="utf-8", newline="\n") as f:
    f.write(page)
print("wrote", OUT, len(page.encode("utf-8")))
