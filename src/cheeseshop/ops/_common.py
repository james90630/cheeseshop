"""Reusable parameter specs. Copy into an op's PARAMS with **."""

def depth(default=3.0):
    return {"depth": {"type": "length", "label": "Depth", "default": default, "min": 0.001},
            "stepdown": {"type": "length", "label": "Max stepdown", "default": 1.5, "min": 0.01}}


def feeds(feed=1000, plunge=300):
    return {"feed": {"type": "feed", "label": "Feed", "default": feed, "min": 1},
            "plunge": {"type": "feed", "label": "Plunge feed", "default": plunge, "min": 1}}


def stepover(default=45, max_=90):
    return {"stepover": {"type": "percent", "label": "Stepover", "default": default,
                         "min": 5, "max": max_, "help": "% of tool diameter"}}


DIRECTION = {"direction": {"type": "choice", "label": "Cut direction", "default": "auto",
                           "options": ["auto", "climb", "conventional"],
                           "help": "auto = the Machine setting (gear)"}}

RAMP = {"ramp_angle": {"type": "angle", "label": "Ramp angle", "default": 3, "min": 0, "max": 30,
                       "help": "slope for ramp and helix entries"}}

FINISH = {"finish": {"type": "length", "label": "Finish allowance", "default": 0, "min": 0,
                     "help": "0 = off. Roughs this far from the wall, then one light wall pass"}}


def entry(*options):
    return {"entry": {"type": "choice", "label": "Entry", "default": "auto",
                      "options": ["auto", *options],
                      "help": "auto = plunge only if the tool is center-cutting"}}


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
        ctx.warn("plunge entry with a tool marked not center-cutting")
    return e
