"""Bundle the modular generators' engine files + an adapter into one scoped engine file each.

Each bundle runs inside its own function scope with a private `window`, so engines that share
global names (Gcode, Sim, Geom...) don't collide with each other or with Cheese Shop."""
import json
import os
import sys

desk, adapters, out = sys.argv[1], sys.argv[2], sys.argv[3]

GROUPS = [
    ("phonestand", "phone-stand/js", ["presets", "geom", "paths", "gcode", "stand"], "", ""),
    ("imagecarve", "image-carve/js", ["imageproc", "toolpath"], "", ""),
    ("vcarve", "vcarve-studio/js", ["clipper", "geom", "patterns", "importers", "vcarve"],
     "", ""),
]
ADAPTERS = {"vcarve": ["vcarve", "scrollframe", "profilecut", "pocket", "inlay", "stlmap", "lettering"], "imagecarve": ["imagecarve", "horncarve"]}   # adapters bundled with each engine


def read(path):
    s = open(path, encoding="utf-8").read()
    if "</script" in s.lower():
        s = s.replace("</script", "<\\/script").replace("</SCRIPT", "<\\/SCRIPT")
    return s


for name, folder, files, pre, post in GROUPS:
    parts = [f"// ---- engine: {name} (from {folder}: {', '.join(f + '.js' for f in files)} + adapter) ----",
             "(function(){",
             "  var window = {}, self = window, module, define;"]
    for f in files:
        body = read(os.path.join(desk, folder, f + ".js"))
        if name == "vcarve" and f == "clipper":
            # clipper.js exports through module.exports when it sees one (and then skips its
            # browser sniffing); hand it a private one and take ClipperLib from it
            parts += ["  module = {exports: {}};", body, "  var ClipperLib = module.exports; module = undefined;"]
        else:
            parts.append(body)
    parts.append(post + "".join(read(os.path.join(adapters, f + ".js")) for f in ADAPTERS.get(name, [name])))
    parts.append("})();\n")
    open(os.path.join(out, name + ".js"), "w", encoding="utf-8").write("\n".join(parts))

ORDER = ["csengine.js", "boxpanels.js", "vbox.js", "phonestand.js", "imagecarve.js", "fontlib.js", "vcarve.js", "gscan.js"]
json.dump(ORDER, open(os.path.join(out, "order.json"), "w"))
print("ok", [(f, os.path.getsize(os.path.join(out, f))) for f in ORDER])
