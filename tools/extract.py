"""Extract cheeseshop.html's embedded Python package (and JS engine blocks) into a folder."""
import json
import os
import re
import sys

src, out = sys.argv[1], sys.argv[2]
text = open(src, encoding="utf-8").read()
n = 0
for m in re.finditer(r'<script type="text/x-python" data-path="([^"]+)">\n?(.*?)</script>', text, re.S):
    path = os.path.join(out, m.group(1))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, "w", encoding="utf-8").write(m.group(2))
    n += 1
eng = os.path.join(out, "engines")
os.makedirs(eng, exist_ok=True)
order = []
for m in re.finditer(r'<script (?:type="text/x-engine" )?data-engine="([^"]+)">\n?(.*?)</script>', text, re.S):
    open(os.path.join(eng, m.group(1)), "w", encoding="utf-8").write(m.group(2))
    order.append(m.group(1))
    n += 1
open(os.path.join(eng, "order.json"), "w").write(json.dumps(order))
print(f"{n} files -> {out}")
