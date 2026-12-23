"""Assemble cheeseshop.html from plain sources.

    python tools/mk_html.py <out.html> <src folder> <engines folder>

src/page/index.html is the page shell. Its markers are filled in:
  /*@style.css*/            src/page/style.css
  /*@output-folder.js*/     src/page/output-folder.js   (the shared save-to-folder rule)
  /*@resume.js*/            src/page/resume.js          (resume a job part-way after a stop)
  /*@feeds.js*/             adapters/feeds.js           (Auto feeds: materials, bits, cut settings)
  /*@app.js*/               src/page/app.js             (the user interface)
  <!--@fontcat-->           fonts/catalog.json          (the font list for Lettering)
  <!--@python-->            every module under src/cheeseshop, as <script type="text/x-python">
  <!--@engines-->           the bundled JS engines, in engines/order.json order
The version lives in src/cheeseshop/__init__.py (keep it in step with CHANGELOG.md)."""
import json
import os
import sys

dst, src, eng = sys.argv[1:4]
HERE = os.path.dirname(os.path.abspath(__file__))
PAGE = os.path.join(src, "page")


def read(*p):
    return open(os.path.join(*p), encoding="utf-8").read()


def fill(s, marker, text):
    assert s.count(marker) == 1, (marker, s.count(marker))
    return s.replace(marker, text)


s = read(PAGE, "index.html")
import re   # noqa: E402
VERSION = re.search(r'__version__ = "([^"]+)"', read(src, "cheeseshop", "__init__.py")).group(1)
s = fill(s, "<title>Cheese Shop: CNC operations</title>", f"<title>Cheese Shop {VERSION}: CNC operations</title>")
s = fill(s, "<!--@version-->", VERSION)   # shown in the header, next to the name
for f in ("style.css", "output-folder.js", "resume.js", "feeds.js", "app.js"):
    code = read(HERE, "..", "adapters", f) if f == "feeds.js" else read(PAGE, f)   # feeds.js: shared with the scanner
    assert "</script" not in code.lower() and "</style" not in code.lower(), f
    s = fill(s, f"/*@{f}*/", code)

cat = read(HERE, "..", "fonts", "catalog.json").strip()
json.loads(cat)   # it must be good JSON
s = fill(s, "<!--@fontcat-->", cat.replace("</", "<\\/"))

# Op modules left out of the page (1.8.0): their ops are off (cheeseshop/ops/__init__.py OFF) and no
# op of this version uses them. Their source stays here, so an op can come back.
LEFT_OUT = {"ops/board.py", "ops/cabinet.py", "ops/edge_profile.py", "ops/flutes.py", "ops/joinery.py",
            "ops/keyhole.py", "ops/last_supper.py", "ops/_lastsupper.py", "ops/pocket_shape.py", "ops/texture.py",
            "ops/thread_mill.py", "ops/tray_sign.py"}

# the Python package: one inert block per module (the page writes them into Pyodide's file system)
root = os.path.join(src, "cheeseshop")
blocks = []
for dirpath, dirs, names in os.walk(root):
    dirs[:] = sorted(d for d in dirs if d != "__pycache__")
    for n in sorted(names):
        if n.endswith(".py"):
            rel = os.path.relpath(os.path.join(dirpath, n), root).replace(os.sep, "/")
            if rel in LEFT_OUT:
                continue
            code = read(dirpath, n)
            for gone in LEFT_OUT:   # nothing in the page may import a module that isn't there
                mod = gone.split("/")[-1][:-3]
                assert f"import {mod}" not in code and f".{mod} import" not in code, (rel, gone)
            assert "</script" not in code.lower(), rel
            blocks.append(f'<script type="text/x-python" data-path="cheeseshop/{rel}">\n{code}</script>\n')
s = fill(s, "<!--@python-->\n", "".join(blocks))

# engines: inert text (type text/x-engine) the worker runs; the main thread doesn't
blocks = []
for f in json.load(open(os.path.join(eng, "order.json"))):
    code = read(eng, f)
    assert "</script" not in code.lower(), f
    blocks.append(f'<script type="text/x-engine" data-engine="{f}">\n{code}</script>\n')
s = fill(s, "<!--@engines-->\n", "".join(blocks))

open(dst, "w", encoding="utf-8", newline="").write(s)
print("wrote", dst, len(s))
