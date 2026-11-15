"""Copy the generator engines Cheese Shop bundles into vendor/, from their own project folders.

    python tools/sync_vendor.py [projects folder]      (default: the folder this repo sits in)

The build reads only vendor/, so the repo builds on any machine. Run this after changing one of
the generator projects (cncops, phone-stand, image-carve, vcarve-studio), then rebuild."""
import os
import shutil
import sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(HERE)
DST = os.path.join(HERE, "vendor")

FILES = {   # the files tools/mk_boxes.py and tools/mk_groups.py read
    "cncops": ["box-panel-gcode-2bit.html", "vbox.html"],
    "phone-stand/js": ["presets.js", "geom.js", "paths.js", "gcode.js", "stand.js"],
    "image-carve/js": ["imageproc.js", "toolpath.js"],
    "vcarve-studio/js": ["clipper.js", "geom.js", "patterns.js", "importers.js", "vcarve.js"],
}

missing = []
for folder, names in FILES.items():
    os.makedirs(os.path.join(DST, folder), exist_ok=True)
    for n in names:
        a = os.path.join(SRC, folder, n)
        if not os.path.exists(a):
            missing.append(a)
            continue
        shutil.copy2(a, os.path.join(DST, folder, n))
        print("copied", f"{folder}/{n}")
if missing:
    sys.exit("not found (kept the vendored copy):\n  " + "\n  ".join(missing))
