"""Write the engines folder's fontlib.js: adapters/fontlib.js plus the single-line fonts built
into the page (fonts/single/*.svg), made smaller (coordinates rounded to whole font units,
which is 1/1000 of the letter size; the licence notes in each file are kept).

    python tools/mk_fontlib.py adapters/fontlib.js fonts/single out/engines/fontlib.js
"""
import json
import os
import re
import sys

src, single, dst = sys.argv[1:4]
IDS = {"HersheySans1": "hershey_sans_1", "HersheyScript1": "hershey_script_1", "EMSAllure": "ems_allure"}


def num(m):
    v = float(m.group(0))
    return str(int(round(v)))


def compact(text):
    meta = re.search(r"<metadata>.*?</metadata>", text, re.S)
    font = re.search(r"<font\s[^>]*>", text).group(0)
    face = re.search(r"<font-face\s[^>]*/>", text, re.S).group(0)
    face = re.sub(r"\s+", " ", face)
    out = [meta.group(0) if meta else "", font, face]
    for g in re.finditer(r"<glyph\s[^>]*/>", text):
        s = g.group(0)
        s = re.sub(r'glyph-name="[^"]*"\s*', "", s)
        s = re.sub(r'd="([^"]*)"', lambda m: 'd="' + re.sub(r"(?<![A-Za-z])[-+]?\d*\.?\d+(?:e[-+]?\d+)?", num, m.group(1))
                   .replace(" L ", " ").replace("M ", "M") + '"', s)
        out.append(s)
    return "\n".join(out) + "\n</font>"


code = open(src, encoding="utf-8").read()
parts = [code, "// ---- single-line fonts built into the page (fonts/single) ----"]
for f in sorted(os.listdir(single)):
    if not f.endswith(".svg"):
        continue
    stem = f[:-4]
    if stem not in IDS:
        continue
    text = compact(open(os.path.join(single, f), encoding="utf-8").read())
    parts.append("CSFonts.builtin(" + json.dumps(IDS[stem]) + ", " + json.dumps(text, ensure_ascii=False) + ");")
js = "\n".join(parts) + "\n"
assert "</script" not in js.lower()
open(dst, "w", encoding="utf-8", newline="\n").write(js)
print("fontlib.js", len(js))
