"""Make fonts/catalog.json: the list of open-licensed font families the Lettering op can use.

    python tools/mk_fontlist.py <google-fonts checkout> fonts/catalog.json

Reads every family's METADATA.pb and the style tags (tags/all/families.csv) from a checkout of
github.com/google/fonts. Only the list goes in the page: family names, kinds, styles, file names.
The font files themselves are fetched by the page when a family is first used (from the jsDelivr
mirror of that repository, at the same commit as the list), so nothing here is redistributed.
A sparse checkout is enough and fast:

    git clone --depth 1 --filter=blob:none --sparse https://github.com/google/fonts gf
    cd gf && git sparse-checkout set --no-cone '/ofl/*/METADATA.pb' '/apache/*/METADATA.pb' '/ufl/*/METADATA.pb' '/tags/'

Every family in that repository is under the SIL Open Font License (ofl/), Apache 2.0 (apache/)
or the Ubuntu Font License (ufl/); the licence is kept per family and shown in the picker.
"""
import csv
import json
import os
import re
import subprocess
import sys

src, dst = sys.argv[1], sys.argv[2]

# the style tags worth filtering on (from tags/all/families.csv), as the picker names them
TAGS = {
    "/Script/Formal": "formal script", "/Script/Handwritten": "handwritten", "/Script/Informal": "informal script",
    "/Script/Upright Script": "upright script", "/Theme/Blackletter": "blackletter", "/Theme/Brush": "brush",
    "/Theme/Medieval": "medieval", "/Serif/Didone": "didone", "/Serif/Fat Face": "fat face",
    "/Theme/Art Nouveau": "art nouveau", "/Theme/Art Deco": "art deco", "/Theme/Stencil": "stencil",
    "/Theme/Woodtype": "woodtype", "/Theme/Inline": "inline", "/Theme/Tuscan": "tuscan", "/Slab/Clarendon": "clarendon",
    "/Purpose/Learn To Write": "school script", "/Theme/Distressed": "distressed",
}
SKIP_TAGS = {"/Special use/Barcode", "/Special use/Redaction"}   # nothing to carve
CATS = {"SERIF": "serif", "SANS_SERIF": "sans", "DISPLAY": "display", "HANDWRITING": "handwriting", "MONOSPACE": "mono"}
LIC = {"ofl": "o", "apache": "a", "ufl": "u"}


# subsets as writing systems: the -ext extras and Vietnamese are Latin/Greek/Cyrillic additions
DROP = {"vietnamese", "cyrillic-ext", "greek-ext", "math", "symbols", "symbols2", "music"}
SCRIPT = {"chinese-simplified": "chinese", "chinese-traditional": "chinese", "chinese-hongkong": "chinese"}


WNAME = {100: "Thin", 200: "ExtraLight", 300: "Light", 400: "Regular", 500: "Medium", 600: "SemiBold",
         700: "Bold", 800: "ExtraBold", 900: "Black"}


def std(w, it):
    """The usual file-name ending for a weight and slant: Regular, Italic, BoldItalic..."""
    n = WNAME.get(w, "")
    return ("Italic" if n == "Regular" else n + "Italic") if it else n


def pack(fonts):
    """[[file, weight, italic]...] -> 'stem|entry|...'. Files share their start (stem); an entry
    is 'weight[i]' when the rest of the name is the usual one for it (Bold, BoldItalic...),
    otherwise 'rest,weight[i]'. '.ttf' is left off."""
    names = [f[0].replace(".ttf", "") for f in fonts]
    if len(names) > 1:
        stem = os.path.commonprefix(names)
    else:
        n = names[0]
        stem = n[:n.index("[")] if "[" in n else n[:n.rfind("-") + 1] if "-" in n else ""
    out = []
    for n, (_, w, it) in zip(names, fonts):
        rest, tag = n[len(stem):], str(w) + ("i" if it else "")
        out.append(tag if rest == std(w, it) else rest + "," + tag)
    return stem + "|" + "|".join(out)


def pb_fonts(text):
    out = []
    for m in re.finditer(r"\nfonts \{(.*?)\n\}", text, re.S):
        b = m.group(1)
        f = re.search(r'filename: "([^"]+)"', b).group(1)
        w = int(re.search(r"weight: (\d+)", b).group(1))
        it = 'style: "italic"' in b
        out.append([f, w, 1 if it else 0])
    return out


def field(text, key):
    m = re.search(r'^' + key + r': "([^"]*)"', text, re.M)
    return m.group(1) if m else ""


tags, skip = {}, set()
with open(os.path.join(src, "tags", "all", "families.csv"), encoding="utf-8") as f:
    for row in csv.reader(f):
        if len(row) < 4 or not row[2].startswith("/"):
            continue
        fam, tag = row[0], row[2]
        try:
            weight = float(row[3])
        except ValueError:
            continue
        if tag in SKIP_TAGS and weight >= 50:
            skip.add(fam)
        if tag in TAGS and weight >= 40:
            tags.setdefault(fam, set()).add(TAGS[tag])

fams = []
for lic in ("ofl", "apache", "ufl"):
    base = os.path.join(src, lic)
    for d in sorted(os.listdir(base)):
        p = os.path.join(base, d, "METADATA.pb")
        if not os.path.exists(p):
            continue
        t = open(p, encoding="utf-8").read()
        name = field(t, "name")
        fonts = pb_fonts(t)
        if not fonts or name in skip:
            continue
        cats = [CATS.get(c, c.lower()) for c in re.findall(r'^classifications: "([^"]+)"', t, re.M)]
        cat = CATS.get(field(t, "category"), field(t, "category").lower())
        axes = {m.group(1): [float(m.group(2)), float(m.group(3))]
                for m in re.finditer(r'axes \{\s*tag: "(\w+)"\s*min_value: ([-\d.]+)\s*max_value: ([-\d.]+)', t)}
        subsets = [s for s in re.findall(r'^subsets: "([^"]+)"', t, re.M) if s != "menu"]
        if any("[" in f[0] for f in fonts):   # variable: its variable files do every weight
            fonts = [f for f in fonts if "[" in f[0]]
            fonts = [f for i, f in enumerate(fonts) if f[2] not in [g[2] for g in fonts[:i]]]
        fam = {"n": name, "c": cat, "l": LIC[lic], "d": d, "f": pack(fonts)}
        extra = sorted(set(cats) - {cat})
        if extra:
            fam["k"] = extra
        if "wght" in axes and any("[" in f for f in fam["f"].split("|")[1:2] + [fam["f"]]):
            fam["w"] = [round(x) for x in axes["wght"]]   # weight range of the variable files
        ps = field(t, "primary_script")
        sc = sorted(set(SCRIPT.get(s, s) for s in subsets if not s.startswith("latin") and s not in DROP))
        if ps:
            fam["p"] = ps
        if sc:
            fam["s"] = sc
        if name in tags:
            fam["t"] = sorted(tags[name])
        fams.append(fam)

try:
    commit = subprocess.run(["git", "-C", src, "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
except Exception:
    commit = "main"
# each family is one row: [name, kind + licence letters, files, extras]. Kind: s(erif) a (sans)
# d(isplay) h(andwriting) m(ono); licence: o(fl) a(pache) u(fl). Extras only when present:
# d = folder (when not the name in lower case without spaces), k = more kinds, w = weight range
# of variable files, p = main writing system, s = other writing systems, t = style tags
KIND = {"serif": "s", "sans": "a", "display": "d", "handwriting": "h", "mono": "m"}
rows = []
for f in fams:
    ex = {}
    if f["d"] != re.sub(r"[^a-z0-9]", "", f["n"].lower()):
        ex["d"] = f["d"]
    if f.get("k"):
        ex["k"] = "".join(KIND.get(k, "") for k in f["k"])
    for k in ("w", "p", "s", "t"):
        if f.get(k):
            ex[k] = f[k]
    rows.append([f["n"], KIND.get(f["c"], "d") + f["l"], f["f"]] + ([ex] if ex else []))
out = {"source": "github.com/google/fonts", "commit": commit, "count": len(rows), "families": rows}
os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
with open(dst, "w", encoding="utf-8", newline="\n") as f:
    json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    f.write("\n")
print(len(fams), "families ->", dst, os.path.getsize(dst), "bytes")
