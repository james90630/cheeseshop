"""Reusable parameter specs. Copy into an op's PARAMS with **."""

def depth(default=3.0):
    return {"depth": {"type": "length", "label": "Depth", "default": default, "min": 0.001},
            "stepdown": {"type": "length", "label": "Depth per pass", "default": 1.5, "min": 0.01}}


def feeds(feed=1000, plunge=300):
    return {"feed": {"type": "feed", "label": "Feed", "default": feed, "min": 1},
            "plunge": {"type": "feed", "label": "Plunge feed", "default": plunge, "min": 1}}


def stepover(default=45, max_=90):
    return {"stepover": {"type": "percent", "label": "Stepover", "default": default,
                         "min": 5, "max": max_, "help": "Sideways step between passes, as % of the bit width."}}


DIRECTION = {"direction": {"type": "choice", "label": "Cut direction", "default": "auto",
                           "options": ["auto", "climb", "conventional"],
                           "help": "auto = use the Machine tab setting."}}

RAMP = {"ramp_angle": {"type": "angle", "label": "Ramp angle", "default": 3, "min": 0, "max": 30,
                       "help": "How steeply the bit slopes or spirals down into the cut."}}

FINISH = {"finish": {"type": "length", "label": "Finish allowance", "default": 0, "min": 0,
                     "help": "Leaves this much on the walls, then takes one light final pass. 0 = off."}}


def entry(*options):
    return {"entry": {"type": "choice", "label": "Entry", "default": "auto",
                      "options": ["auto", *options],
                      "help": "auto = straight down if the bit can, otherwise ramp or spiral in."}}


def climb(p, ctx):
    """True for climb milling (M3 spindle): keep the finished wall on the right of travel."""
    d = p.get("direction", "auto")
    return (ctx.direction if d == "auto" else d) == "climb"


def pick_entry(p, ctx, prefer, safe):
    """Resolve 'auto'. prefer: this op's natural entry; safe: what to use if the tool can't plunge."""
    e = p.get("entry", "auto")
    if e == "auto":
        e = safe if prefer == "plunge" and not ctx.tool.center_cut else prefer
    if e == "plunge" and not ctx.tool.center_cut:
        ctx.warn("Entry is set to plunge, but this bit is marked as one that can't go straight down")
    return e
