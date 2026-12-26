"""Operation registry. Any module in this package with META/PARAMS/generate is an op."""
import importlib
import pkgutil

_REGISTRY = {}

# Every op also gets an origin choice: leave the cut where its own fields put it, or move it so
# its centre / a corner / an edge middle lands on (Place X, Place Y). The job applies it.
ANCHORS = ["as set", "centre", "bottom-left", "bottom-right", "top-left", "top-right",
           "bottom-centre", "top-centre", "left-centre", "right-centre"]
PLACED = {"when": {"place": ANCHORS[1:]}}
# the words the page shows for them (the values above stay, so saved jobs keep working)
LABELS = {"as set": "fields below", "centre": "center", "bottom-centre": "bottom-center", "top-centre": "top-center",
          "left-centre": "left-center", "right-centre": "right-center"}
PLACE = {
    "place": {"type": "choice", "label": "Place by", "default": "as set", "options": ANCHORS, "labels": LABELS,
              "help": "fields below: the cut goes where its own fields put it. Any other: that point of the cut goes to Place X / Y."},
    "place_x": {"type": "length", "label": "Place X", "default": 0, **PLACED},
    "place_y": {"type": "length", "label": "Place Y", "default": 0, **PLACED},
}


# Fields for how the bit cuts rather than what is cut: the page shows them under "More settings".
# An op can say otherwise with "adv": True / False on the field.
ADVANCED = {"feed", "plunge", "direction", "stepdown", "stepover", "entry", "ramp_angle", "breakthrough", "finish", "pattern",
            "fStep", "rStep", "rDown", "rAllow", "fDir", "passDepth", "res", "clearStepover", "tipDia", "flatClear",
            "peck", "retract", "dwell", "travel", "order", "route", "tab_spacing", "tab_width", "tab_height", "tab_holes",
            "tabW", "tabH", "tabWidth", "tabHeight", "kerning", "ligatures", "contextual", "swash", "salt", "ss",
            "features", "tracking", "lineSpacing", "guideOffset", "flip", "mirror", "slotStep", "allow", "band",
            "gap", "partGap", "rotateOn", "finish_stepover", "allowance", "toolSmooth", "denoise", "gamma"}
# ... and copies: the step repeated in a grid (or as many as fit on the stock), the job does it too
COPIES = {
    "copies_x": {"type": "int", "label": "Copies across (X)", "default": 1, "min": 1, "max": 100,
                 "help": "the step repeated side by side"},
    "copies_y": {"type": "int", "label": "Copies up (Y)", "default": 1, "min": 1, "max": 100},
    "copy_gap": {"type": "length", "label": "Gap between copies", "default": 5, "min": 0,
                 "help": "between the cuts of neighboring copies (bit width included)"},
    "fill": {"type": "bool", "label": "Fill the stock", "default": False,
             "help": "as many copies as fit on the stock (Stock tab) from where this one is; put it in a corner with Place by"},
    "fill_mode": {"type": "choice", "label": "Fill with", "default": "boxes", "when": {"fill": [True]},
                  "options": ["boxes", "tight", "tight, may turn 90°"],
                  "help": "boxes: a plain grid. tight: rows slide into each other's gaps, every other row may turn 180° "
                          "(the grain keeps its way). may turn 90°: also tries the parts turned across the grain"},
}
PLACE_KEYS = set(PLACE) | set(COPIES)

# The fields that only say where an op's cut goes (its corner or centre). With Origin set to anything
# but "as set" the cut is moved so that point of its outline lands on Place X / Place Y, and these
# fields stop mattering: the page hides them then (their values are kept, the G-code doesn't change).
POSITION = {
    "box.panels": ("x", "y"), "box.vmitre": ("x", "y"), "drill.boltcircle": ("cx", "cy"),
    "drill.grid": ("x", "y"), "drill.grill": ("cx", "cy"), "engrave.bezel": ("cx", "cy"),
    "engrave.ruler": ("x", "y"), "facing.zigzag": ("x", "y"), "frame.scroll": ("x", "y"),
    "guitar.electric": ("x", "y"), "marine.dropboards": ("x", "y"), "marine.grate": ("x", "y"),
    "marine.ladder": ("x", "y"), "marine.rudder_sensor": ("x", "y"), "path.arc": ("cx", "cy"),
    "pocket.circle": ("cx", "cy"), "pocket.rect": ("x", "y"), "profile.rect": ("x", "y"),
    "profile.shape": ("cx", "cy"), "relief.image": ("x", "y"), "stand.landscape": ("x", "y"),
    "stand.phone": ("x", "y"), "surface.dome": ("cx", "cy"), "test.grid": ("x", "y"),
    "text.lettering": ("cx", "cy"), "vcarve.design": ("cx", "cy"), "vcarve.inlay": ("cx", "cy"),
}


def entry_ramp(params):
    """An op with an Entry choice uses its ramp angle only for the ramp / helix entries (and auto,
    which ramps when the bit can't plunge): the angle hides while Entry is plunge."""
    e, ra = params.get("entry"), params.get("ramp_angle")
    if e and ra and "plunge" in e["options"] and "when" not in ra:
        params["ramp_angle"] = {**ra, "when": {"entry": [o for o in e["options"] if o != "plunge"]}}
    return params


def positioned(oid, key, spec):
    """A position field shows only while Origin is "as set" (on top of any other condition it has)."""
    if key in POSITION.get(oid, ()):
        w = spec.get("when", {})
        w = [{**x, "place": ["as set"]} for x in w] if isinstance(w, list) else {**w, "place": ["as set"]}
        return {**spec, "when": w}
    return spec


def advanced(key, spec):
    if "adv" in spec:
        return spec
    cut_dir = key != "direction" or spec.get("label") == "Cut direction"   # lettering's direction is the text's
    if key in PLACE_KEYS or (key in ADVANCED and cut_dir):
        return {**spec, "adv": True}
    return spec


# Ops this version offers and builds (1.8.0): the 0.8 set and the Boat Shop parts. The other op
# modules stay in the source (some are helpers of these ops, and any can come back by being taken
# off this list); a saved job step that uses one is left out of the G-code with a note.
OFF = {"profile.cut", "pocket.shape", "edge.profile", "joint.cut", "hang.keyhole", "thread.mill",
       "project.tray", "project.board", "surface.flutes", "surface.texture", "drill.cabinet"}


def _discover():
    for info in pkgutil.iter_modules(__path__):
        if info.name.startswith("_"):
            continue
        mod = importlib.import_module(f"{__name__}.{info.name}")
        if hasattr(mod, "META") and hasattr(mod, "generate"):
            oid = mod.META["id"]
            if oid in OFF:
                continue
            if oid in _REGISTRY:
                raise RuntimeError(f"duplicate op id {oid}")
            # (COPIES isn't added: 1.8.0 keeps 0.8's fields; the job still reads copies when a step has them)
            mod.PARAMS = entry_ramp({k: positioned(oid, k, advanced(k, v))
                                     for k, v in {**PLACE, **{k: tool_feed(k, v) for k, v in mod.PARAMS.items()}}.items()})
            _REGISTRY[oid] = mod


def tool_feed(key, spec):
    """'feed' / 'plunge' fields may be left at 0 to use the step tool's feeds (Tools)."""
    if spec.get("type") == "feed" and key in ("feed", "plunge"):
        spec = {**spec, "default": 0, "min": 0, "tool_feed": True,
                "help": ((spec.get("help") + "; ") if spec.get("help") else "") +
                        ("0 = use the bit's plunge feed from the Tools tab." if "plunge" in spec.get("label", "").lower()
                         else "0 = use the bit's feed from the Tools tab.")}
    return spec


def registry():
    if not _REGISTRY:
        _discover()
    return _REGISTRY


def get(op_id):
    reg = registry()
    if op_id in OFF:
        raise KeyError(f"'{op_id}' is not in this version of Cheese Shop")
    if op_id not in reg:
        raise KeyError(f"unknown operation '{op_id}'")
    return reg[op_id]
