"""The G-code scanner on its own, built from the finished cheeseshop.html: the same page with the
Python library, Pyodide and the other engines left out, opening straight on the scanner.

    python tools/mk_scanner.py out/cheeseshop.html out/gscan.html out/gscan-artifact.html

gscan.html is a complete page (GitHub Pages, or opened from disk). gscan-artifact.html is the same
page without its <html>/<head>/<body> wrapper, as a Claude artifact is published; there a file is
saved through the viewer's downloads capability (as .txt, the closest type it allows) instead of
a download link, which the artifact frame blocks."""
import re
import sys

src, dst, dst_art = sys.argv[1:4]
s = open(src, encoding="utf-8").read()


def rep(a, b, count=1):
    global s
    assert s.count(a) == count, (a[:90], s.count(a))
    s = s.replace(a, b)


def sub(pat, b, flags=re.S):
    global s
    s, n = re.subn(pat, b, s, flags=flags)
    assert n, pat


# no Python, no Pyodide, no CAM engines: only the scanner, as a script that also runs on the page
sub(r'<script type="text/x-python" data-path="[^"]*">\n.*?</script>\n', "")
sub(r'<script type="text/x-engine" data-engine="(?!gscan\.js)[^"]*">\n.*?</script>\n', "")
rep('<script type="text/x-engine" data-engine="gscan.js">', '<script data-engine="gscan.js">')
sub(r'<script type="application/json" id="fontcat">.*?</script>', '<script type="application/json" id="fontcat">{"families":[]}</script>')   # no lettering here
sub(r'const PYODIDE = "[^"]*";', 'const PYODIDE = "";   // never loaded here')
rep("const SCAN_ONLY = false;", "const SCAN_ONLY = true;")

# name, header: no job buttons; the Job tab is the scanner
sub(r"<title>.*?</title>", "<title>G-code Scanner</title>")
rep('<div class="brand">Cheese Shop</div>', '<div class="brand">G-code Scanner</div><div class="tag">from Cheese Shop</div>')
sub(r'(<div class="acts" id="proj">).*?(</div>)', r"\1\2")
sub(r'(<button role="tab" data-tab="job" aria-selected="true">.*?</svg>)Job(</button>)', r"\1Scan\2")
rep('role="status">Loading Python</div>', 'role="status">Loading</div>')
rep(":root{\n", ":root{color-scheme:dark;\n", 1)

# saving: the viewer's downloads capability inside a Claude artifact, a download link elsewhere
sub(r'function download\(name, text, type\) \{\n  return OutputFolder\.saveAndTell\(.*?\n\}',
    '''let dlCap = null;
if (window.claude && window.claude.use) window.claude.use("downloads").then(d => { dlCap = d; }, () => {});
function download(name, text, type) {
  if (dlCap) {   // in a Claude artifact: .nc isn't a type it hands out, .txt is
    const fn = name + ".txt";
    return dlCap.save({ filename: fn, data: text }).then(
      () => OutputFolder.toast(`Saved ${fn}: rename it to .nc if your sender wants that`),
      e => { if (e && e.code !== "declined") OutputFolder.toast("Couldn't save the file here: use Copy and paste it into a file"); });
  }
  if (window.claude && window.claude.use) return OutputFolder.toast("Saving isn't available here: use Copy and paste it into a file");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: type || "text/plain" }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}''')

open(dst, "w", encoding="utf-8", newline="").write(s)

# the artifact: <title>, fonts and styles, then the body; no wrapper, no viewport meta of its own
head = re.search(r"<head>\n(.*?)</head>", s, re.S).group(1)
head = re.sub(r'<meta charset="utf-8">\n|<meta name="viewport"[^>]*>\n|<link rel="icon"[^>]*>\n', "", head)
body = re.search(r"<body>\n(.*)</body>", s, re.S).group(1)
open(dst_art, "w", encoding="utf-8", newline="").write(head + body)
print("wrote", dst, len(s), "and", dst_art)
