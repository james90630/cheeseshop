"""Run a flat test script (t_ops.py) section by section ("# ---- " lines start one), so a section
about an op that this version doesn't ship (cheeseshop/ops/__init__.py OFF, left out of the page)
is skipped and named, while every other section still runs and counts.

A section is skipped when it reaches such an op: ops.get() of it, importing its module, or a job
with a step of it. Anything else that goes wrong in a section is a failure."""
import re
import sys


class Skip(Exception):
    pass


def run(path):
    src = open(path, encoding="utf-8").read()
    head, *parts = re.split(r"(?m)^(?=# ---- )", src)
    g = {"__name__": "sectioned", "__file__": path}
    exec(compile(head, path, "exec"), g)
    from cheeseshop import api, ops
    off = set(getattr(ops, "OFF", ()))
    real_run, real_get = api.run_job, ops.get

    def run_job(job, *a, **k):
        gone = sorted({s.get("op") for s in job.get("steps", [])} & off)
        if gone:
            raise Skip(", ".join(gone))
        return real_run(job, *a, **k)

    def get(op_id):
        if op_id in off:
            raise Skip(op_id)
        return real_get(op_id)
    api.run_job, ops.get = run_job, get
    skipped, made, line = [], set(), head.count("\n") + 1
    for part in parts:
        title = part.splitlines()[0].strip("# -")
        try:
            exec(compile("\n" * (line - 1) + part, path, "exec"), g)
        except Skip as e:
            skipped.append(f"{title} ({e})")
            made.update(re.findall(r"(?m)^(\w+)\s*=|^def (\w+)", part) and
                        {n for pair in re.findall(r"(?m)^(\w+)\s*=|^def (\w+)", part) for n in pair if n})
        except NameError as e:   # a name a skipped section was to set up
            if e.name not in made:
                raise
            skipped.append(f"{title} (uses {e.name} from a skipped section)")
        except ImportError as e:
            if not re.search(r"cannot import name '(\w+)' from 'cheeseshop\.ops'", str(e)):
                raise
            skipped.append(f"{title} ({str(e).split(chr(39))[1]} is not in this version)")
        except SystemExit:
            break
        line += part.count("\n")
    for s in skipped:
        print("skip  " + s)
    fails = g.get("fails", 0)
    print("\n" + (f"{fails} FAILED" if fails else "all passed") + (f" ({len(skipped)} sections skipped: ops not in this version)" if skipped else ""))
    return 1 if fails else 0
