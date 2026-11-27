"""QR codes for the public links (GitHub Pages), for posters, labels and handouts.

    python tools/mk_qr.py [output folder]     (default: ../output, next to this repo)

Writes <name>-qr.svg (any size, for print), <name>-qr.png (plain), and <name>-qr-card.png (the
code with the name and address under it). Error correction Q: still reads with a quarter missing."""
import os
import sys

import segno
from PIL import Image, ImageDraw, ImageFont

LINKS = [
    ("gscan", "G-code Scanner", "https://james90630.github.io/cheeseshop/gscan.html"),
    ("cheeseshop", "Cheese Shop", "https://james90630.github.io/cheeseshop/cheeseshop.html"),
]
here = os.path.dirname(os.path.abspath(__file__))
out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(here, "..", "..", "output")
os.makedirs(out, exist_ok=True)


def font(size, bold=False):
    for name in (("segoeuib.ttf", "arialbd.ttf") if bold else ("segoeui.ttf", "arial.ttf")):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    return ImageFont.load_default()


for key, title, url in LINKS:
    q = segno.make(url, error="q", micro=False)
    q.save(os.path.join(out, f"{key}-qr.svg"), scale=10, border=4)
    png = os.path.join(out, f"{key}-qr.png")
    q.save(png, scale=20, border=4)
    code = Image.open(png).convert("RGB")
    w, h = code.size
    card = Image.new("RGB", (w, h + 190), "white")
    card.paste(code, (0, 0))
    d = ImageDraw.Draw(card)
    for text, f, y in ((title, font(64, True), h - 10), (url.replace("https://", ""), font(30), h + 84), ("Scan to open", font(30), h + 130)):
        tw = d.textlength(text, font=f)
        d.text(((w - tw) / 2, y), text, fill="black", font=f)
    card.save(os.path.join(out, f"{key}-qr-card.png"))
    print(key, q.version, q.error, "->", os.path.abspath(png))
