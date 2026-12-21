import base64
import zlib
from . import relief_image as R
from . import _lastsupper as LS

META = {"id": "relief.lastsupper", "name": "Last Supper relief", "category": "Surfacing",
        "blurb": "Leonardo's Last Supper as a 3D relief, at any size",
        "description": "Carves Leonardo da Vinci's Last Supper (public domain) as a 3D relief: the figures and "
                       "table stand out, the room goes back. The heightmap is built in, made from the painting "
                       "with a depth model and its own light and shade (tools/mk_lastsupper.py). Set the width; "
                       "the height follows. Rough with a flat end mill in one step, finish with a ball nose in "
                       "another - the same engine as Image relief."}

RATIO = LS.H / LS.W
# Image relief's fields, less the picture and its clean-up stages (the heightmap is already made)
_DROP = {"image", "invert", "denoise", "tone", "detail", "relief", "terraces"}
PARAMS = {k: dict(v) for k, v in R.PARAMS.items() if k not in _DROP}
PARAMS["width"] = {"type": "length", "label": "Width (X)", "default": 300, "min": 20,
                   "help": f"the height follows: {RATIO:.3f} x width (300 wide = {300 * RATIO:.0f} tall)"}
PARAMS["depth"] = dict(PARAMS["depth"], default=5)
PARAMS["toolSmooth"] = dict(PARAMS["toolSmooth"], default=40)

_PIC = {}


def picture():
    """The built-in heightmap in the engine's picture form (8-bit grey, base64), made once."""
    if not _PIC:
        raw = zlib.decompress(base64.b64decode(LS.DATA))
        if len(raw) != LS.W * LS.H:
            raise ValueError("the Last Supper heightmap is damaged")
        _PIC.update(name="last-supper.png", w=LS.W, h=LS.H, data=base64.b64encode(raw).decode("ascii"))
    return dict(_PIC)


def generate(p, ctx):
    q = dict(p, image=picture(), invert=False, denoise=0, tone=0, detail=0, relief=0, terraces=0)
    return R.generate(q, ctx)
