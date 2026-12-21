"""One place that decides whether a number may enter the engine.

NaN and infinity get through almost every range check: `nan < 0` and `nan > 100` are both
False, so a limit like "feed must be positive" lets NaN pass silently, and G-code with `XNaN`
in it is the result. Everything that takes numbers from outside (a job file, the API, the
page) goes through here, and the toolpath is checked again before it is posted.
"""
from __future__ import annotations
import math


class NumericError(ValueError):
    """A number that is NaN, infinite or not a number at all. `path` says where it was found."""
    def __init__(self, msg, path=""):
        super().__init__(msg)
        self.path = path
        self.fix = None


def finite(v, label="value"):
    """v as a float, or NumericError when it is NaN, +/-infinity or not a number."""
    if isinstance(v, bool):
        raise NumericError(f"{label}: '{v}' is not a number", label)
    try:
        f = float(v)
    except (TypeError, ValueError, OverflowError):
        raise NumericError(f"{label}: '{v}' is not a number", label)
    if not math.isfinite(f):
        raise NumericError(f"{label}: '{v}' is not a finite number (NaN and infinity are not allowed)", label)
    return f


def walk(obj, path="job"):
    """Every number anywhere inside a job (dicts, lists, tuples), with where it is.
    Text that reads as NaN / inf ('nan', 'Infinity') is found too, because float() accepts it."""
    if isinstance(obj, bool):
        return
    if isinstance(obj, float):
        yield path, obj
    elif isinstance(obj, int):
        return
    elif isinstance(obj, str):
        s = obj.strip().lower().lstrip("+-")
        if s in ("nan", "inf", "infinity"):
            yield path, obj
    elif isinstance(obj, dict):
        for k, v in obj.items():
            if k in ("data", "text"):   # a loaded picture (base64) or file: long text, never a setting
                continue
            yield from walk(v, f"{path}.{k}")
    elif isinstance(obj, (list, tuple)):
        for i, v in enumerate(obj):
            yield from walk(v, f"{path}[{i}]")


def check_job(job):
    """Raises NumericError for the first non-finite number in a job (machine settings, tools,
    stock, every step's settings and points)."""
    for path, v in walk(job):
        if isinstance(v, str):
            raise NumericError(f"{path}: '{v}' is not a finite number (NaN and infinity are not allowed)", path)
        if not math.isfinite(v):
            raise NumericError(f"{path}: {v} is not a finite number (NaN and infinity are not allowed)", path)


def moves_finite(moves):
    """Index and a description of the first move with a NaN / infinite value, or None.
    Cheap enough for every generated step: one pass over the moves."""
    isf = math.isfinite
    for i, m in enumerate(moves):
        k = m.kind
        if k == "feed" or k == "rapid":
            vals = (m.x, m.y, m.z) if k == "rapid" else (m.x, m.y, m.z, m.f)
        elif k == "arc":
            vals = (m.x, m.y, m.z, m.i, m.j, m.f)
        elif k == "dwell":
            vals = (m.seconds,)
        elif k == "spindle":
            vals = (m.rpm,)
        elif k == "tool":
            vals = (m.diameter, m.angle)
        else:
            continue
        for v in vals:
            if v is not None and not isf(v):
                return i, f"{k} move {i + 1} has a value that is not a finite number ({v})"
    return None
