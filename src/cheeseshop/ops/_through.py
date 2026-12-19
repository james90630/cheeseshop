"""Cut right through the stock: the depth comes from the Stock step's thickness (filled in by the job)."""

ON = {"when": {"through": [True]}}
OFF = {"when": {"through": [False]}}

FIELDS = {
    "through": {"type": "bool", "label": "Through stock", "default": False,
                "help": "depth = the stock thickness (Stock step) + breakthrough"},
    "breakthrough": {"type": "length", "label": "Breakthrough", "default": 0.5, "min": 0, **ON,
                     "help": "how far past the stock bottom (into the spoilboard)"},
}


def depth_hidden_when_through(spec):
    """The op's depth field, shown only while Through stock is off (the job sets it otherwise)."""
    return {**spec, **OFF}


def note(p, ctx):
    if p.get("through"):
        ctx.note(f"through stock: {p['depth']:g} deep ({p['breakthrough']:g} past the bottom)")
