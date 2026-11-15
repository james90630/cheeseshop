"""Turn the two cncops single-page box generators into DOM-free cheeseshop engines.

The generators' own geometry / G-code code is copied verbatim. Only page plumbing is cut:
saved-input restore, form rendering, hints, previews and event wiring. Their form reads
(num(id), $(id).value, getElementById(id).checked) are answered from a params object, and
their status line and downloads are captured instead of shown.
"""
import re
import sys

desk, out = sys.argv[1], sys.argv[2]


def script(path):
    t = open(path, encoding="utf-8").read()
    return t[t.rindex("<script>") + len("<script>"):t.rindex("</script>")]


def cut(s, start, end, keep_end=True):
    """Remove s[start marker : end marker)."""
    a = s.index(start)
    b = s.index(end, a)
    return s[:a] + s[b if keep_end else b + len(end):]


def drop_fn(s, name):
    """Remove a top-level `function name(...){...}` (ends at the first line that is just '}')."""
    a = s.index(f"function {name}(")
    b = s.index("\n}\n", a) + 3
    return s[:a] + s[b:]


def wrap(name, body, call):
    return f"""// ---- engine: {name} (from {call[0]}) ----
(function(){{
  var I_ = {{}}, OUT = null;
  var document = {{getElementById: function(id){{
    var v = I_[id];
    return {{value: v === undefined || v === null ? '' : String(v), checked: v === true || v === 'true' || v === 1}};
  }}}};
  var $ = function(id){{ return document.getElementById(id); }};
  var localStorage = {{getItem: function(){{ return null; }}, setItem: function(){{}}}};
{body}
  function showStatus(msg, ok){{ OUT.status = msg; OUT.ok = !!ok; }}
  function download(name, text){{ OUT.files.push({{name: name, text: text}}); }}
  CSEngine.add('{name}', function(I){{
    I_ = I; OUT = {{files: [], status: '', ok: false}};
    {call[1]}
    if (!OUT.ok) return {{errors: [OUT.status || 'nothing generated'], files: []}};
    return {{files: OUT.files, notes: OUT.status}};
  }});
}})();
"""


# ---------- box panels (2 bits) ----------
s = script(f"{desk}/cncops/box-panel-gcode-2bit.html")
s = cut(s, "const STORAGE_KEY", "// Profile bit")
s = drop_fn(s, "renderPanelGrid")
s = drop_fn(s, "updateHints")
s = drop_fn(s, "finAllowance")
s = re.sub(r"^(renderPanelGrid\(\);|updateHints\(\);|document\.body\.addEventListener\([^)]*\);|"
           r"document\.getElementById\('[A-Za-z]+'\)\.addEventListener\([^;]*;)\s*$", "", s, flags=re.M)
s = drop_fn(s, "showStatus")
s = drop_fn(s, "download")
s = re.sub(r"^\[[^\]]*\]\.forEach\(id=>document\.getElementById\(id\)\.addEventListener\([^;]*;\s*$", "", s, flags=re.M)
s = s.replace("files.forEach(([name, text], i)=> setTimeout(()=>download(name, text), i*400));",
              "files.forEach(([name, text])=> download(name, text));")
open(f"{out}/boxpanels.js", "w", encoding="utf-8").write(
    wrap("boxpanels", s, ("cncops/box-panel-gcode-2bit.html", "syncTool(); generate();")))

# ---------- V-bit mitre box ----------
s = script(f"{desk}/cncops/vbox.html")
s = cut(s, "function loadSaved()", "function num(")
for fn in ("syncCube", "renderPanelGrid", "updateHints", "drawProfile", "drawPreview", "showStatus"):
    s = drop_fn(s, fn)
s = re.sub(r"^function refresh\(\).*$", "", s, flags=re.M)
s = re.sub(r"^syncCube\(\); renderPanelGrid\(\);.*$", "", s, flags=re.M)
s = re.sub(r"^(document\.body\.addEventListener\([^)]*\);|\$\('genBtn'\)\.addEventListener\([^)]*\);|refresh\(\);)\s*$",
           "", s, flags=re.M)
# cheeseshop tweak: rapid down to 1 mm above the sheet before each panel's first plunge, instead
# of feeding all the way from safe Z (found by tests/diagnose.py)
old = "if (first) lines.push(`G0 X${f3(verts[0].x)} Y${f3(verts[0].y)}`);"
assert s.count(old) == 1
s = s.replace(old, "if (first) lines.push(`G0 X${f3(verts[0].x)} Y${f3(verts[0].y)}`, `G0 Z1`);")
a = s.index("  const blob = new Blob(")
b = s.index("document.body.removeChild(a);", a) + len("document.body.removeChild(a);")
s = s[:a] + "  download(filename, lines.join('\\n') + '\\n');" + s[b:]
open(f"{out}/vbox.js", "w", encoding="utf-8").write(
    wrap("vbox", s, ("cncops/vbox.html", "generate();")))
print("ok")
