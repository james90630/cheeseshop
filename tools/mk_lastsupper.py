"""Make the Last Supper relief heightmap (the "Last Supper relief" op's built-in picture).

    python tools/mk_lastsupper.py <painting.jpg> [--preview shaded.png]

Source: Leonardo da Vinci, The Last Supper (1495-1498), public domain. The scan used is
Wikimedia Commons "File:Última_Cena_-_Da_Vinci_5.jpg" (marked public domain there).

How the heights are made:
  1. the painted cornice band at the top is cropped off;
  2. Depth Anything V2 Small (Apache-2.0, depth-anything/Depth-Anything-V2-Small-hf) estimates
     how near each part of the scene is: the figures and table come forward, the room goes back;
  3. that depth is flattened the way a carver flattens a relief (near things stay high, the far
     room is pressed close to the background) and the painting's own light and shade is added
     back as fine detail (faces, hands, folds);
  4. the result is scaled to 0..255, 960 px wide, and written to
     src/cheeseshop/ops/_lastsupper.py (zlib + base64) and reliefs/last-supper.png.

Needs: torch, transformers, pillow, numpy, scipy (tools/requirements-lastsupper.txt). The model
is fetched from Hugging Face the first time. The output is committed, so the page and the
tests never need any of this.
"""
import argparse
import base64
import os
import sys
import zlib

import numpy as np
from PIL import Image
from scipy import ndimage

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WIDTH = 960
CROP_TOP = 0.088          # the cornice band, as a fraction of the scan's height
MODEL = "depth-anything/Depth-Anything-V2-Small-hf"


def norm(a, lo=1.0, hi=99.0):
    a0, a1 = np.percentile(a, [lo, hi])
    return np.clip((a - a0) / max(a1 - a0, 1e-9), 0, 1)


def depth_map(img):
    from transformers import pipeline
    est = pipeline("depth-estimation", model=MODEL, device="cpu")
    # the model sees the picture at about 518 px: its depth is the broad shape, the detail
    # comes from the painting itself (heights())
    whole = np.asarray(est(img)["predicted_depth"].squeeze().numpy(), dtype=np.float64)
    whole = np.asarray(Image.fromarray(whole.astype(np.float32)).resize(img.size, Image.BICUBIC), dtype=np.float64)
    return norm(whole)


def heights(img):
    grey = np.asarray(img.convert("L"), dtype=np.float64) / 255.0
    d = depth_map(img)
    # a relief keeps the order of depth but not its range: compress the far room
    base = d ** 0.8
    base = ndimage.gaussian_filter(base, 1.2)
    # the painting's light and shade, high-passed, as surface detail; the cracked plaster and
    # flaking paint are cleaned out first (median, then a light blur) so they don't carve as grit
    s = img.size[0] / WIDTH
    grey = ndimage.median_filter(grey, size=int(round(4 * s)) | 1)
    grey = ndimage.gaussian_filter(grey, 1.2 * s)
    fine = grey - ndimage.gaussian_filter(grey, 7 * s)
    fine = np.clip(fine / (np.percentile(np.abs(fine), 99) + 1e-9), -1, 1)
    mid = grey - ndimage.gaussian_filter(grey, 24 * s)
    mid = np.clip(mid / (np.percentile(np.abs(mid), 99) + 1e-9), -1, 1)
    h = 0.78 * base + 0.08 * mid + 0.06 * fine
    h = ndimage.gaussian_filter(h, 0.6 * s)
    return norm(h, 0.2, 99.8)


def shaded(h, path):
    gy, gx = np.gradient(h * 40.0)
    az, alt = np.radians(315), np.radians(40)
    slope = np.pi / 2 - np.arctan(np.hypot(gx, gy))
    aspect = np.arctan2(-gx, gy)
    sh = np.sin(alt) * np.sin(slope) + np.cos(alt) * np.cos(slope) * np.cos(az - aspect)
    Image.fromarray((np.clip(sh, 0, 1) * 255).astype(np.uint8)).save(path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("painting")
    ap.add_argument("--preview")
    a = ap.parse_args()
    img = Image.open(a.painting).convert("RGB")
    w, h = img.size
    img = img.crop((0, round(h * CROP_TOP), w, h))
    hh = round(img.size[1] * 1600 / img.size[0])
    work = img.resize((1600, hh), Image.LANCZOS)        # work at 1600 px, keep 960
    hm = heights(work)
    out_h = round(hm.shape[0] * WIDTH / hm.shape[1])
    hm = np.asarray(Image.fromarray((hm * 255).astype(np.float32)).resize((WIDTH, out_h), Image.LANCZOS), dtype=np.float64)
    g = np.clip(np.round(hm), 0, 255).astype(np.uint8)
    os.makedirs(os.path.join(HERE, "reliefs"), exist_ok=True)
    Image.fromarray(g).save(os.path.join(HERE, "reliefs", "last-supper.png"), optimize=True)
    packed = base64.b64encode(zlib.compress(g.tobytes(), 9)).decode("ascii")
    lines = [packed[i:i + 100] for i in range(0, len(packed), 100)]
    with open(os.path.join(HERE, "src", "cheeseshop", "ops", "_lastsupper.py"), "w", encoding="utf-8", newline="\n") as f:
        f.write('"""The Last Supper relief heightmap: 8-bit grey, row 0 at the top, zlib + base64.\n'
                "Made by tools/mk_lastsupper.py from Leonardo's painting (public domain). Do not edit.\"\"\"\n")
        f.write(f"W, H = {WIDTH}, {out_h}\n")
        f.write("DATA = (\n" + "\n".join(f'    "{ln}"' for ln in lines) + "\n)\n")
    if a.preview:
        shaded(g / 255.0, a.preview)
    print(f"heightmap {WIDTH} x {out_h}, {len(packed) / 1024:.0f} KB packed")


if __name__ == "__main__":
    sys.exit(main())
