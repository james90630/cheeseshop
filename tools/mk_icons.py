"""Desktop icons for Cheese Shop and the G-code Scanner (Windows .ico, 16-256 px).

    python tools/mk_icons.py          -> icons/cheeseshop.ico, icons/gscan.ico (+ 256 px .png)

Drawn at 1024 px and scaled down, in the page's colours: a gold cheese wedge on near-black; the
scanner's icon is G-code lines under a magnifying glass."""
import os

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "icons")
S = 1024
BG, GOLD, GOLD_HI, GOLD_LO, HOLE = (11, 11, 11, 255), (217, 171, 74, 255), (246, 224, 138, 255), (156, 114, 36, 255), (120, 84, 24, 255)


def tile():
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((24, 24, S - 24, S - 24), radius=200, fill=BG, outline=GOLD_LO, width=20)
    return im, d


def cheese():
    im, d = tile()
    # a wedge seen from the front-left: slanted top, front face, dark side
    top = [(170, 560), (850, 560), (850, 300)]
    front = [(170, 560), (850, 560), (850, 790), (170, 790)]
    d.polygon(front, fill=GOLD)
    d.polygon(top, fill=GOLD_HI)
    d.line([(170, 560), (850, 300)], fill=GOLD_LO, width=10)
    d.line([(170, 560), (850, 560)], fill=GOLD_LO, width=10)
    for cx, cy, r in ((330, 680, 52), (560, 640, 38), (720, 720, 46), (470, 745, 26), (760, 615, 24)):
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=HOLE)
    for cx, cy, r in ((690, 470, 26), (560, 520, 18)):   # holes on the top face
        d.ellipse((cx - r * 1.4, cy - r * .7, cx + r * 1.4, cy + r * .7), fill=GOLD)
    return im


def scanner():
    im, d = tile()
    for y, w in ((250, 520), (380, 380), (510, 460), (640, 260)):   # lines of G-code
        d.rounded_rectangle((170, y, 170 + w, y + 62), radius=31, fill=GOLD_LO)
    cx, cy, r = 600, 560, 190                                        # the glass over them
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(11, 11, 11, 200), outline=GOLD_HI, width=56)
    d.line([(cx + 140, cy + 140), (840, 840)], fill=GOLD_HI, width=96)
    d.ellipse((840 - 48, 840 - 48, 840 + 48, 840 + 48), fill=GOLD_HI)
    d.rounded_rectangle((cx - 95, cy - 25, cx + 95, cy + 25), radius=25, fill=GOLD)   # a line seen through it
    return im


os.makedirs(OUT, exist_ok=True)
for name, draw in (("cheeseshop", cheese), ("gscan", scanner)):
    im = draw().resize((256, 256), Image.LANCZOS)
    im.save(os.path.join(OUT, name + ".png"))
    im.save(os.path.join(OUT, name + ".ico"), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print("wrote", os.path.abspath(os.path.join(OUT, name + ".ico")))
