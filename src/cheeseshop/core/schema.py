"""Parameter schema. Ops declare PARAMS; the UI builds forms from it."""
from __future__ import annotations

NUMERIC = {"length", "feed", "rpm", "number", "percent", "angle", "time"}
TYPES = NUMERIC | {"int", "bool", "choice", "points", "text", "longtext", "file", "image", "font"}
FILES = {"file", "image"}  # loaded in the page; stored in the job as objects


class ParamError(ValueError):
    pass


def parse_points(v):
    if isinstance(v, (list, tuple)):
        pts = [(float(p[0]), float(p[1])) for p in v]
    else:
        pts = []
        for chunk in str(v).replace("\n", ";").split(";"):
            chunk = chunk.strip()
            if not chunk:
                continue
            parts = [s for s in chunk.replace(" ", ",").split(",") if s]
            if len(parts) != 2:
                raise ParamError(f"bad point '{chunk}' (use x,y; x,y)")
            pts.append((float(parts[0]), float(parts[1])))
    if not pts:
        raise ParamError("at least one point is required")
    return pts


def _file(label, t, v):
    """file -> {name, text}; image -> {name, w, h, data (base64 8-bit grey)}; {} = none loaded."""
    if v in (None, "", {}):
        return {}
    if not isinstance(v, dict):
        raise ParamError(f"{label}: load a file with the button")
    need = ("text",) if t == "file" else ("w", "h", "data")
    if any(k not in v for k in need):
        raise ParamError(f"{label}: the stored file is incomplete - load it again")
    return dict(v)


FONT_SRC = ("google", "single", "own")


def _font(label, v):
    """A font picked in the page's font picker: {src: 'google' | 'single' | 'own', ...}."""
    if isinstance(v, str):   # typed in a job file by hand: a single-line font id
        v = {"src": "single", "id": v}
    if not isinstance(v, dict) or v.get("src") not in FONT_SRC:
        raise ParamError(f"{label}: pick a font with the button")
    need = {"google": ("n", "f"), "single": ("id",), "own": ("key",)}[v["src"]]
    if any(not v.get(k) for k in need):
        raise ParamError(f"{label}: the stored font is incomplete - pick it again")
    return dict(v)


def _coerce(name, spec, v):
    t = spec["type"]
    label = spec.get("label", name)
    try:
        if t in NUMERIC:
            v = float(v)
        elif t == "int":
            v = int(float(v))
        elif t == "bool":
            v = v in (True, 1, "1", "true", "True", "on", "yes")
        elif t == "choice":
            v = str(v)
            if v not in spec["options"]:
                raise ParamError(f"{label}: '{v}' is not one of {spec['options']}")
        elif t == "points":
            v = parse_points(v)
        elif t in ("text", "longtext"):
            v = str(v)
        elif t in FILES:
            v = _file(label, t, v)
        elif t == "font":
            v = _font(label, v)
    except ParamError:
        raise
    except (TypeError, ValueError):
        raise ParamError(f"{label}: '{v}' is not a valid {t}")
    if t in NUMERIC or t == "int":
        lo, hi = spec.get("min"), spec.get("max")
        if lo is not None and v < lo:
            raise ParamError(f"{label} must be at least {lo}")
        if hi is not None and v > hi:
            raise ParamError(f"{label} must be at most {hi}")
    return v


def validate(schema: dict, raw: dict | None) -> dict:
    raw = raw or {}
    out = {}
    for name, spec in schema.items():
        if spec["type"] not in TYPES:
            raise ParamError(f"schema error: unknown type {spec['type']} for {name}")
        v = raw.get(name)
        if v is None or v == "":
            if "default" not in spec:
                raise ParamError(f"{spec.get('label', name)} is required")
            v = spec["default"]
        out[name] = _coerce(name, spec, v)
    return out
