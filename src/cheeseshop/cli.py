"""cheeseshop ops | schema <id> | run job.json [--post grbl] [-o out.nc]"""
import argparse
import json
import sys
from . import api


def main(argv=None):
    ap = argparse.ArgumentParser(prog="cheeseshop")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("ops", help="list operations")
    sub.add_parser("posts", help="list post-processors")
    s = sub.add_parser("schema", help="show an op's parameters")
    s.add_argument("op")
    r = sub.add_parser("run", help="generate G-code from a job file")
    r.add_argument("job")
    r.add_argument("--post", default=None)
    r.add_argument("-o", "--out")
    r.add_argument("--allow-incomplete", action="store_true",
                   help="write the file even when steps were left out (the file says so in its first lines)")
    a = ap.parse_args(argv)

    if a.cmd == "ops":
        for o in api.list_ops():
            print(f"{o['id']:<18} {o['category']:<10} {o['name']}")
    elif a.cmd == "posts":
        for p in api.list_posts():
            print(f"{p['name']:<12} {p['label']}")
    elif a.cmd == "schema":
        for o in api.list_ops():
            if o["id"] == a.op:
                print(json.dumps(o, indent=2))
                return 0
        print(f"unknown op {a.op}", file=sys.stderr)
        return 1
    elif a.cmd == "run":
        with open(a.job) as f:
            job = json.load(f)
        res = api.run_job(job, a.post or job.get("post", "grbl"))
        if not res["ok"]:
            print("error:", res["error"], file=sys.stderr)
            return 1
        for w in res["warnings"]:
            print("warning:", w, file=sys.stderr)
        if res["incomplete"] and not a.allow_incomplete:
            print("error: " + res["export_notice"] + " (nothing written; fix the steps, or use --allow-incomplete)",
                  file=sys.stderr)
            return 2
        if a.out:
            with open(a.out, "w") as f:
                f.write(res["gcode"])
            m, s_ = divmod(int(res["time_s"]), 60)
            print(f"{a.out}: {res['lines']} lines, ~{m}m{s_:02d}s, bounds {res['bounds']}",
                  file=sys.stderr)
        else:
            sys.stdout.write(res["gcode"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
