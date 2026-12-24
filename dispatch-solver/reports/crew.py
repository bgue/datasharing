"""How many people?  Wall time, person-hours and productive time for one phase with 1, 2, 3 ... people.

    python reports/crew.py problem.json [days] [--find=plan=1,radio=2,paper=3] [--out=crew]        writes reports/crew.json

until done   the shift is as long as it has to be. The plan is the one for the shortest shift in which the solver gets everything
             done (found by halving), then followed over the simulated days without a limit
one shift    the normal shift, what gets done in it
People join in the order of the problem. Everybody's time counts until the last one is back."""
import json
import pathlib
import statistics as st
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

from legacy import FIND, ROOT, simulate

SECONDS = 4


def solve(p, find, tag):
    q = json.loads(json.dumps(p))
    for j in q["jobs"]:
        j["work_minutes"] += find
        if "earliest" in j:
            j["earliest"] = max(0.0, j["earliest"] - find)
    a, b = (ROOT / f"out/crew/{tag}{x}.json" for x in ("", "-plan"))
    a.parent.mkdir(parents=True, exist_ok=True)
    a.write_text(json.dumps(q))
    subprocess.run([ROOT / "core/target/release/dispatch-solver", a, b, "--seconds", str(SECONDS)], check=True, stderr=subprocess.DEVNULL)
    s = json.loads(b.read_text())
    return next(x for x in s["plans"] if x["id"] == s["recommended"])


def crew(p, n, to=None):
    q = json.loads(json.dumps(p))
    q["slots"] = q["slots"][:n]
    for z in q["slots"]:
        z["to_minute"] = float(to or z["to_minute"])
    return q


def shortest(p, n, find):
    """The shortest shift, to 2 minutes, with everything done."""
    work, whole = sum(j["work_minutes"] + find for j in p["jobs"]), len(p["jobs"])
    done = lambda plan: sum(len(r["stops"]) for r in plan["routes"]) == whole
    lo, hi = work / n, work / n * 1.15 + 30
    best = None
    while best is None or hi - lo > 2:
        mid = hi if best is None else (lo + hi) / 2
        plan = solve(crew(p, n, round(mid, 1)), find, f"{n}-free")
        if done(plan):
            best, hi = plan, mid
        elif best is None:
            lo, hi = hi, hi * 1.2
            if hi > 5000:
                raise SystemExit(f"{n} people never get everything done")
        else:
            lo = mid
    return best, hi


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    find, name = dict(FIND), "crew"
    for a in sys.argv[1:]:
        if a.startswith("--out="):
            name = a[6:]
        if a.startswith("--find="):
            find.update({k: float(v) for k, v in (x.split("=") for x in a[7:].split(","))})
    p, days = json.loads(pathlib.Path(args[0]).read_text()), int(args[1]) if len(args) > 1 else 1000
    N = range(1, len(p["slots"]) + 1)

    def one(n):
        plan, planned = shortest(p, n, find["plan"])
        tight = solve(crew(p, n), find["plan"], f"{n}-shift")
        out = {"planned_min": planned}
        for kind, q, route in (("until_done", crew(p, n, 100000), plan), ("one_shift", crew(p, n), tight)):
            shift = q["slots"][0]["to_minute"] - q["slots"][0]["from_minute"]
            out[kind] = {}
            for how in FIND:
                r = simulate(q, route, days, find[how])[how]
                rows = []
                for k in range(days):
                    v = {m: x[k] for m, x in r.items()}
                    # everybody's time adds up to the shift, so the wall time is that of the one with the least time left
                    v["wall_min"] = r["wall_min"][k] if kind == "until_done" else shift + 0.0
                    v["person_hours"] = n * v["wall_min"] / 60
                    v["productive_pct"] = 100 * v["inspecting_min"] / (n * v["wall_min"])
                    v["idle_min"] = n * v["wall_min"] - v["inspecting_min"] - v["finding_min"] - v["walking_min"]
                    rows.append(v)
                out[kind][how] = {m: [round(st.mean(x[m] for x in rows), 3), round(st.stdev(x[m] for x in rows), 3)] for m in rows[0]}
        return n, out

    with ThreadPoolExecutor(1) as pool:  # the solver itself uses all cores
        res = dict(pool.map(one, N))
    (ROOT / f"reports/{name}.json").write_text(json.dumps({"title": p["title"], "days": days, "find": find, "crew": res}))
    for kind in ("until_done", "one_shift"):
        for how in FIND:
            print(f"\n{kind} {how}\n{'people':>7}" + "".join(f"{x:>16}" for x in ("wall h", "person-hours", "productive %", "idle min", "walking", "finding", "jobs left", "holds left")))
            for n in N:
                v = res[n][kind][how]
                print(f"{n:7}" + "".join(f"{v[m][0] / d:10.2f}±{v[m][1] / d:5.2f}" for m, d in (("wall_min", 60), ("person_hours", 1), ("productive_pct", 1), ("idle_min", 1), ("walking_min", 1), ("finding_min", 1), ("jobs_left", 1), ("hold_points_left", 1))) + f"   planned {res[n]['planned_min']:.0f}")
