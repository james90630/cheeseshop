# vendor/

Copies of the generator engines Cheese Shop bundles, so the repo builds on its own. The build
(`tools/mk_boxes.py`, `tools/mk_groups.py`) reads only these files.

| Folder | From | Used for |
| --- | --- | --- |
| `cncops/` | the 2-bit box panel and V-bit mitre box generators | Box panels, V-bit mitre box |
| `phone-stand/js/` | the phone stand generator (phone presets, geometry, paths) | Phone stand; phone sizes for the landscape stand |
| `image-carve/js/` | the image carve generator (picture → heightmap → toolpaths) | Image relief; the landscape stand's horn carving |
| `vcarve-studio/js/` | V-Carve Studio (medial-axis V-carve, ornaments, SVG/DXF import) | V-carve, Scroll frame |

Refresh after changing one of those projects: `python tools/sync_vendor.py [folder holding them]`.

`vcarve-studio/js/clipper.js` is the Clipper polygon library, © Angus Johnson 2010-2017,
distributed under the [Boost Software License 1.0](https://www.boost.org/LICENSE_1_0.txt) (its
header carries the notice). Everything else here is under the repo's MIT license.
