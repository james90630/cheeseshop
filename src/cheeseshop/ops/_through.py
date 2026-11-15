"""Cut right through the stock: the depth comes from Setup's stock thickness (filled in by the job)."""

ON = {"when": {"through": [True]}}
OFF = {"when": {"through": [False]}}

FIELDS = {
    "through": {"type": "bool", "label": "Through stock", "default": False,
                "help": "depth = Setup's stock thickness + breakthrough"},
    "breakthrough": {"type": "length", "label": "Breakthrough", "default": 0.5, "min": 0, **ON,
                     "help": "how far past the stock bottom (into the spoilboard)"},
}


def depth_hidden_when_through(spec):
    """The op's depth field, shown only while Through stock is off (the job sets it otherwise)."""
    return {**spec, **OFF}


def note(p, ctx):
    if p.get("through"):
        ctx.note(f"through stock: {p['depth']:g} deep ({p['breakthrough']:g} past the bottom)")
