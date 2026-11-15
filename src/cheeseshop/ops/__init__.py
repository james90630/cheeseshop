"""Operation registry. Any module in this package with META/PARAMS/generate is an op."""
import importlib
import pkgutil

_REGISTRY = {}

# Every op also gets an origin choice: leave the cut where its own fields put it, or move it so
# its centre / a corner / an edge middle lands on (Place X, Place Y). The job applies it.
ANCHORS = ["as set", "centre", "bottom-left", "bottom-right", "top-left", "top-right",
           "bottom-centre", "top-centre", "left-centre", "right-centre"]
PLACED = {"when": {"place": ANCHORS[1:]}}
PLACE = {
    "place": {"type": "choice", "label": "Origin", "default": "as set", "options": ANCHORS,
              "help": "as set = where the fields below put it; otherwise that point of the cut's outline goes to Place X/Y"},
    "place_x": {"type": "length", "label": "Place X", "default": 0, **PLACED},
    "place_y": {"type": "length", "label": "Place Y", "default": 0, **PLACED},
}


def _discover():
    for info in pkgutil.iter_modules(__path__):
        if info.name.startswith("_"):
            continue
        mod = importlib.import_module(f"{__name__}.{info.name}")
        if hasattr(mod, "META") and hasattr(mod, "generate"):
            oid = mod.META["id"]
            if oid in _REGISTRY:
                raise RuntimeError(f"duplicate op id {oid}")
            mod.PARAMS = {**PLACE, **{k: tool_feed(k, v) for k, v in mod.PARAMS.items()}}
            _REGISTRY[oid] = mod


def tool_feed(key, spec):
    """'feed' / 'plunge' fields may be left at 0 to use the step tool's feeds (Tools)."""
    if spec.get("type") == "feed" and key in ("feed", "plunge"):
        spec = {**spec, "default": 0, "min": 0, "tool_feed": True,
                "help": ((spec.get("help") + "; ") if spec.get("help") else "") + "0 = the tool's"}
    return spec


def registry():
    if not _REGISTRY:
        _discover()
    return _REGISTRY


def get(op_id):
    reg = registry()
    if op_id not in reg:
        raise KeyError(f"unknown operation '{op_id}'")
    return reg[op_id]
