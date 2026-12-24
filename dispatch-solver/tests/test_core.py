"""The Rust solver against the exact solvers, on small random problems with every rule and goal, and the promises of the command line."""
import json
import pathlib
import signal
import subprocess
import sys
import time

import numpy as np
import pytest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from refsolver import brute, exact  # noqa: E402
from refsolver.small import small  # noqa: E402
from check import check  # noqa: E402
from interfaces import GOALS  # noqa: E402
from reference import compile_problem, load  # noqa: E402

SOLVER = str(ROOT / "core/target/release/dispatch-solver")
BENCH = ROOT / "kit/bench"


def run(problem, tmp, *options, name="p"):
    p, s, t = tmp / f"{name}.json", tmp / f"{name}.sol.json", tmp / f"{name}.stats.json"
    p.write_text(json.dumps(problem))
    r = subprocess.run([SOLVER, str(p), str(s), "--stats", str(t), *map(str, options)], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    sol = load(str(s))
    return sol, np.array(json.loads(t.read_text())["front"]).reshape(-1, 8) if t.exists() else None


def compare(seed, tmp):
    problem = small(seed)
    inst = compile_problem(problem)
    truth = (brute if any(inst.after) else exact).solve(inst)[1]
    sol, front = run(problem, tmp, "--generations", 60, "--seconds", 20, "--workers", 1, "--set", "ls_iters=300", name=str(seed))
    # check.py cannot take a solution without plans (it reshapes an empty array), so those are judged here alone
    c = check(load(str(tmp / f"{seed}.json")), sol) if sol.get("plans") else {"errors": []}
    if c["errors"]:
        return f"{seed}: {c['errors']}"
    if not len(truth):
        return None if sol["outcome"] == "infeasible" else f"{seed}: should be infeasible"
    if sol["outcome"] != "solved":
        return f"{seed}: {sol['outcome']}, but there are plans"
    tier = lambda g: [sum(w * g[c] for c, w in t) for t in inst.goals.settled]
    if not np.allclose(tier(front[0]), tier(truth[0]), atol=2e-5):
        return f"{seed}: tiers {tier(front[0])}, best {tier(truth[0])}"
    free = list(inst.goals.free)
    if free:
        a, b = (np.array(sorted(map(tuple, np.round(x[:, free], 4)))) for x in (front, truth))
        if a.shape != b.shape or not np.allclose(a, b, atol=3e-4):
            return f"{seed}: free {[GOALS[f] for f in free]}\nfound {a.tolist()}\ntruth {b.tolist()}"
    return None


@pytest.mark.parametrize("block", range(10))
def test_finds_the_exact_front(block, tmp_path):
    wrong = [w for w in (compare(s, tmp_path) for s in range(1000 + 60 * block, 1060 + 60 * block)) if w]
    assert not wrong, "\n".join(wrong)


def test_exact_front_of_tiny(tmp_path):
    want = [[p["walk_minutes"], p["imbalance_minutes"]] for p in json.loads((BENCH / "scores.json").read_text())["tiny"]["exact_front"]]
    for seed in (1, 2, 3, 8, 17, 20, 54):  # the last four once lost a plan to one with a hidden detour
        _, front = run(load(str(BENCH / "tiny.json")), tmp_path, "--seconds", 1, "--seed", seed)
        got = front[:, [3, 4]]
        assert len(got) == 9 and np.allclose(sorted(got.tolist()), sorted(want), atol=2e-3)


@pytest.mark.parametrize("name", ["plant", "every-rule", "large"])
def test_same_seed_same_plans_whatever_the_workers(name, tmp_path):
    p = load(str(BENCH / f"{name}.json"))
    a, b, c = (run(p, tmp_path, "--generations", 3, "--seed", 5, "--workers", w, name=str(k))[0] for k, w in enumerate((4, 4, 2)))
    assert a["plans"] == b["plans"] == c["plans"]


def test_unknown_goal_fails_by_name(tmp_path):
    p = load(str(BENCH / "tiny.json"))
    p["goals"]["terms"].append({"goal": "happiness"})
    sol, _ = run(p, tmp_path)
    assert sol["outcome"] == "failed" and "happiness" in sol["message"]


def test_impossible_mandatory_job_is_named(tmp_path):
    p = load(str(BENCH / "tiny.json"))
    p["jobs"][2].update(mandatory=True, work_minutes=9999.0)
    sol, _ = run(p, tmp_path, "--seconds", 1)
    assert sol["outcome"] == "infeasible" and p["jobs"][2]["id"] in sol["message"]


def test_bad_input_leaves_no_file(tmp_path):
    bad, out = tmp_path / "bad.json", tmp_path / "out.json"
    bad.write_text("{ half a fi")
    r = subprocess.run([SOLVER, str(bad), str(out)], capture_output=True, text=True)
    assert r.returncode != 0 and r.stderr and list(tmp_path.iterdir()) == [bad]


def test_sigterm_writes_the_best_so_far(tmp_path):
    out = tmp_path / "out.json"
    r = subprocess.Popen([SOLVER, str(BENCH / "limit.json"), str(out)], stderr=subprocess.PIPE, text=True)
    time.sleep(2.5)
    r.send_signal(signal.SIGTERM)
    t = time.time()
    err = r.communicate(timeout=10)[1]
    assert r.returncode == 0 and time.time() - t < 3
    assert not check(load(str(BENCH / "limit.json")), load(str(out)))["errors"]
    lines = [json.loads(x) for x in err.splitlines()]
    assert 1 <= len(lines) <= 3 and set(lines[0]) == {"seconds", "generation", "evaluations", "front", "best"}


def test_start_plan_is_not_lost(tmp_path):
    p = load(str(BENCH / "tight.json"))
    first, _ = run(p, tmp_path, "--seconds", 3)
    again, front = run(p, tmp_path, "--generations", 0, "--start", tmp_path / "p.sol.json")
    walk = lambda s: min(g["value"] for q in s["plans"] for g in q["goals"] if g["goal"] == "walk_minutes")
    assert walk(again) <= walk(first) + 1e-3


def test_no_needless_waiting(tmp_path):
    """Appointments must not leave somebody standing around when another order of the same jobs is just as good."""
    sys.path.insert(0, str(ROOT / "reports"))
    from waiting import study
    f = ROOT / "sites/process-plant/3-piping.json"
    subprocess.run([SOLVER, str(f), str(tmp_path / "s"), "--generations", "5", "--seed", "1"], check=True, stderr=subprocess.DEVNULL)
    p, s = json.loads(f.read_text()), json.loads((tmp_path / "s").read_text())
    assert not check(p, s)["errors"]
    for o in study(p, s):
        for x in o["people"]:
            assert all(q >= x["wait"] - 0.05 for w, q in x["orders"] if w <= x["walk"] + 1e-6)


@pytest.mark.parametrize("name", ["1-structural", "2-mechanical", "3-piping", "4-architectural", "5-electrical"])
def test_grid_is_a_plan_for_the_problem_without_it(name, tmp_path):
    """--grid 1: everybody has a rectangle, nearly all of their jobs are in it, and no job is lost for it."""
    f, out, st = ROOT / f"sites/process-plant/{name}.json", tmp_path / "s.json", tmp_path / "st.json"
    subprocess.run([str(ROOT / "core/target/release/dispatch-solver"), str(f), str(out), "--generations", "4", "--seed", "1", "--grid", "1", "--stats", str(st)], check=True, capture_output=True)
    p, s, areas = json.loads(f.read_text()), json.loads(out.read_text()), {a["slot"]: a["rect"] for a in json.loads(st.read_text())["areas"]}
    assert check(p, s)["errors"] == []
    assert set(areas) == {z["id"] for z in p["slots"]}
    size = lambda r: (r[2] - r[0]) * (r[3] - r[1])
    whole = [min(r[0] for r in areas.values()), min(r[1] for r in areas.values()), max(r[2] for r in areas.values()), max(r[3] for r in areas.values())]
    assert abs(sum(map(size, areas.values())) - size(whole)) < 1e-6 * size(whole)  # no gap and no overlap
    at = {x["id"]: (x["x"], x["y"]) for x in p["locations"]}
    job = {j["id"]: j for j in p["jobs"]}
    plan = next(x for x in s["plans"] if x["id"] == s["recommended"])
    stops = [(r["slot"], job[q["job"]]) for r in plan["routes"] for q in r["stops"]]
    inside = [areas[z][0] <= at[j["location"]][0] <= areas[z][2] and areas[z][1] <= at[j["location"]][1] <= areas[z][3] for z, j in stops]
    assert sum(inside) >= 0.8 * len(inside)
    assert sum(j["value"] for j in job.values()) - sum(j["value"] for _, j in stops) <= 2
