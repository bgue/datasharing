"""The slow, exact solver as a program. Same command line as the fast one; refuses problems it cannot finish.

    python -m refsolver problem.json solution.json"""
import argparse
import datetime
import json
import os
import sys
import time

from . import brute, exact
from reference import batch_of, compile_problem, load
from skeleton import solution_of

LIMIT = {"exact": 11, "brute": 6}


def main() -> int:
    a = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    a.add_argument("problem"); a.add_argument("solution")
    a.add_argument("--method", choices=["exact", "brute"])
    for ignored in ("--seconds", "--seed", "--workers"):
        a.add_argument(ignored)
    o = a.parse_args()
    inst = compile_problem(load(o.problem))
    method = o.method or ("brute" if any(inst.after) else "exact")
    if len(inst.job_ids) > LIMIT[method]:
        print(f"{len(inst.job_ids)} jobs; {method} can prove at most {LIMIT[method]}", file=sys.stderr)
        return 3
    t = time.monotonic()
    plans, goals = (brute if method == "brute" else exact).solve(inst)
    made = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    info = {"name": f"reference-{method}", "version": "1", "seconds": round(time.monotonic() - t, 2)}
    if not plans:
        out = solution_of(inst, "infeasible", made, info, message="Proved by trying everything: no plan does every mandatory job.")
    else:
        k = inst.goals.max_plans
        rows = sorted({round(x * (len(plans) - 1) / max(1, min(k, len(plans)) - 1)) for x in range(min(k, len(plans)))})
        out = solution_of(inst, "solved", made, info, batch_of(inst, [plans[r] for r in rows]))
        for p in out["plans"]:
            p["proven_optimal"] = True
    with open(o.solution + ".part", "w", encoding="utf8") as f:
        json.dump(out, f, indent=1)
    os.replace(o.solution + ".part", o.solution)
    return 0


if __name__ == "__main__":
    sys.exit(main())
