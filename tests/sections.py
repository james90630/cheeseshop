"""Run a flat test script (t_ops.py) section by section ("# ---- " lines start one), so a section
about an op that this version doesn't ship (cheeseshop/ops/__init__.py OFF, left out of the page)
is skipped and named, while every other section still runs and counts.

A section is skipped when it reaches such an op: ops.get() of it, importing its module, or a job
with a step of it. Anything else that goes wrong in a section is a failure.

A third argument "2/4" runs one share of the sections (the 2nd of 4), so the shares can run side by
side (build.py --test does). What a section takes from an earlier one that is in another share, a helper
or a job, is made again just before it."""
import ast
import builtins
import re
import sys
import time


class Skip(Exception):
    pass


def _names(node):
    """(global names it uses, names it sets) of one top-level statement."""
    def walk(n):
        """(names used, names set) in n's own scope; what a function, lambda or comprehension sets stays in it."""
        used, made = set(), set()
        inner = isinstance(n, (ast.FunctionDef, ast.Lambda, ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp))
        if isinstance(n, ast.Name):
            return ({n.id}, made) if isinstance(n.ctx, ast.Load) else (used, {n.id})
        if isinstance(n, ast.arg):
            made.add(n.arg)
        if isinstance(n, (ast.Import, ast.ImportFrom)):
            made.update((x.asname or x.name).split(".")[0] for x in n.names)
        for c in ast.iter_child_nodes(n):
            u, m = walk(c)
            used |= u
            made |= m
        if inner:
            glob = {g for x in ast.walk(n) if isinstance(x, ast.Global) for g in x.names}
            used, made = used - (made - glob) | glob, set()
        if isinstance(n, (ast.FunctionDef, ast.ClassDef)):
            made = {n.name}
        return used, made
    used, made = walk(node)
    if isinstance(node, ast.AugAssign):
        used |= made
    return used - set(dir(builtins)), made


def share(head, parts, want):
    """The sections of share "k/n" (the k-th of n), each with what it needs from the sections before it."""
    k, n = map(int, want.split("/"))
    known = set().union(*(_names(s)[1] for s in ast.parse(head).body))
    tops = [[(s, *_names(s)) for s in ast.parse(p).body] for p in parts]
    late = (ast.FunctionDef, ast.ClassDef)                  # their names are looked up when they are called
    loops = (ast.For, ast.While, ast.With, ast.If, ast.Try)   # what these use and set themselves, they set first
    size, mine = [0] * n, []
    for i in sorted(range(len(parts)), key=lambda i: (-len(parts[i]), i)):   # the longest first, each to the emptiest share
        j = size.index(min(size))
        size[j] += len(parts[i])
        if j == k - 1:
            mine.append(i)
    out = []
    for i in sorted(mine):
        need = set()   # (section, statement)

        def bring(name, a, b):   # the last statements that set name before statement b of section a
            while a >= 0:
                hits = [j for j, (_, _, made) in enumerate(tops[a][:b]) if name in made]
                if hits:
                    for j in hits:   # all of them: a list may be made in one and filled in the next
                        if (a, j) not in need:
                            need.add((a, j))
                            for u in tops[a][j][1] - known - {name}:
                                bring(u, a, None if isinstance(tops[a][j][0], late) else j)
                    return
                a, b = a - 1, None
        have, all_made = set(), set().union(*(m for _, _, m in tops[i]))
        for s, used, made in tops[i]:
            for u in sorted(used - known - have - (made if isinstance(s, loops) else set())):
                if not (isinstance(s, late) and u in all_made):
                    bring(u, i - 1, None)
            have |= made
        text = lambda a, s: "\n".join(parts[a].split("\n")[s.lineno - 1:s.end_lineno]) + "\n"
        pre = "".join(text(a, tops[a][j][0]) for a, j in sorted(need))
        first, rest = parts[i].split("\n", 1)
        out.append((i, first + "\n" + pre + rest, pre.count("\n")))
    return out


def run(path, want=None):
    src = open(path, encoding="utf-8").read()
    head, *parts = re.split(r"(?m)^(?=# ---- )", src)
    want = want or (sys.argv[2] if len(sys.argv) > 2 and re.fullmatch(r"\d+/\d+", sys.argv[2]) else None)
    lines = [head.count("\n") + 1 + sum(p.count("\n") for p in parts[:i]) for i in range(len(parts))]
    todo = share(head, parts, want) if want else [(i, p, 0) for i, p in enumerate(parts)]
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
    skipped, made, took = [], set(), []
    for i, part, extra in todo:
        title, t0 = part.splitlines()[0].strip("# -"), time.time()
        try:
            exec(compile("\n" * max(0, lines[i] - 1 - extra) + part, path, "exec"), g)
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
        took.append((time.time() - t0, title))
    for s in skipped:
        print("skip  " + s)
    if want:
        print(f"share {want}: {len(todo)} of {len(parts)} sections; longest: " + ", ".join(f"{t:.0f} s {s[:40]}" for t, s in sorted(took, reverse=True)[:4]))
    fails = g.get("fails", 0)
    print("\n" + (f"{fails} FAILED" if fails else "all passed") + (f" ({len(skipped)} sections skipped: ops not in this version)" if skipped else ""))
    return 1 if fails else 0
