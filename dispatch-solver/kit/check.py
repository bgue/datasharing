"""Is a solution right, and how good is it? Needs numpy; with jsonschema installed it also checks the format.

    python check.py problem.json solution.json            the rules, the times, the goals, and the score
    python check.py --bench "python skeleton.py" [--only a,b] [--seconds N] [--out DIR]      run a solver on every problem in bench/
    python check.py --evaluator mymodule:MyEvaluator      compare a fast evaluator with the reference on random plans, good and broken

Exit code 1 when anything is wrong. A lower score than the one to beat is reported, not an error."""
from __future__ import annotations

import argparse
import importlib
import json
import pathlib
import shlex
import subprocess
import sys
import time
from typing import Any

import numpy as np

from interfaces import GOALS, RULES, Instance, PlanBatch
from reference import ReferenceEvaluator, batch_of, compile_problem, load

HERE = pathlib.Path(__file__).resolve().parent
SAME = 0.05


def schema(kind: str) -> dict[str, Any] | None:
    for d in (HERE / "formats", HERE.parent):
        f = d / f"xray-dispatch-{kind}-1.schema.json"
        if f.exists():
            return json.loads(f.read_text("utf8"))
    return None


def hypervolume(points: np.ndarray, ref: np.ndarray) -> float:
    """The share of the box from 0 to `ref` that the plans beat. 0: nothing, 1: everything. Exact, one goal at a time; for small fronts."""
    def volume(p: np.ndarray, r: np.ndarray) -> float:
        p = p[(p < r).all(axis=1)]
        if not len(p):
            return 0.0
        if len(r) == 1:
            return float(r[0] - p[:, 0].min())
        p = p[np.argsort(p[:, -1])]
        edges = np.append(p[:, -1], r[-1])
        return sum(float(edges[k + 1] - edges[k]) * volume(p[: k + 1, :-1], r[:-1]) for k in range(len(p)) if edges[k + 1] > edges[k])
    return volume(np.asarray(points, float), np.asarray(ref, float)) / float(np.prod(ref))


def detours(inst: Instance, ev: ReferenceEvaluator, routes: list[list[int]]) -> list[str]:
    """Slots where moving one job, or turning a piece round, walks less and costs nothing else (SPEC.md, section 4)."""
    out = []
    late = GOALS.index("late_minutes"), GOALS.index("zone_changes"), GOALS.index("value_delay"), GOALS.index("longest_minutes")
    if any(inst.after):
        return out
    for s, r in enumerate(routes):
        n = len(r)
        if n < 2 or n > 60:
            continue
        only = lambda x: [x if k == s else [] for k in range(len(routes))]
        g0, _ = ev.score(only(r))
        found = False
        for a in range(n):
            for b in range(n):
                if a == b or found:
                    continue
                rest = r[:a] + r[a + 1:]
                for t in ([rest[:b] + [r[a]] + rest[b:]] + ([r[:a] + r[a:b + 1][::-1] + r[b + 1:]] if b > a else [])):
                    if ev.walk(s, t)[2] > g0[3] - SAME:
                        continue
                    g, broken = ev.score(only(t))
                    if not broken[:9].any() and not broken[10] and all(g[c] <= g0[c] + 1e-6 for c in late):
                        found = True
        if found:
            out.append(inst.slot_ids[s])
    return out


def check(problem: dict[str, Any], solution: dict[str, Any]) -> dict[str, Any]:
    """errors: must be fixed. notes: worth a look. goals: worked out here, one row per plan."""
    errors: list[str] = []
    notes: list[str] = []
    try:
        import jsonschema
        for kind, doc in (("problem", problem), ("solution", solution)):
            sc = schema(kind)
            if sc:
                errors += [f"{kind} format: {'/'.join(map(str, e.path))} {e.message[:160]}" for e in list(jsonschema.Draft201909Validator(sc).iter_errors(doc))[:5]]
    except ImportError:
        notes.append("jsonschema is not installed, so the format was not checked")
    if errors:
        return {"errors": errors, "notes": notes, "goals": np.zeros((0, 8))}
    if solution["problem_id"] != problem["id"]:
        errors.append("the solution is for another problem")
    inst = compile_problem(problem)
    ev = ReferenceEvaluator(inst)
    job, slot = {k: i for i, k in enumerate(inst.job_ids)}, {k: i for i, k in enumerate(inst.slot_ids)}
    plans = solution.get("plans", [])
    if solution["outcome"] == "solved" and not plans:
        errors.append("solved, but without a plan")
    if len(plans) > inst.goals.max_plans:
        errors.append(f"{len(plans)} plans; at most {inst.goals.max_plans} were asked for")
    if len(solution.get("search", [])) > 200:
        errors.append("more than 200 search frames")
    if plans and solution.get("recommended") not in {p["id"] for p in plans}:
        errors.append("no recommended plan")
    used = [GOALS.index(t["goal"]) for t in problem["goals"]["terms"]]
    rows = []
    for p in plans:
        say = lambda t: errors.append(f"{p['id']}: {t}")
        routes: list[list[int]] = [[] for _ in inst.slot_ids]
        try:
            for r in p["routes"]:
                if routes[slot[r["slot"]]]:
                    say(f"slot {r['slot']} twice")
                routes[slot[r["slot"]]] = [job[x["job"]] for x in r["stops"]]
        except KeyError as e:
            say(f"{e} is not in the problem")
            continue
        g, b = ev.score(routes)
        rows.append(g)
        for k, v in zip(RULES, b):
            if v:
                say(f"breaks {k} ({v:.3g})")
        said = {x["goal"]: x["value"] for x in p["goals"]}
        for c in used:
            if GOALS[c] not in said:
                say(f"does not give {GOALS[c]}")
            elif abs(said[GOALS[c]] - g[c]) > max(0.01, 1e-6 * abs(g[c])):
                say(f"says {GOALS[c]} is {said[GOALS[c]]}; it is {g[c]:.3f}")
        table = ev.timetable(routes)
        for r in p["routes"]:
            stops, end, _ = table[slot[r["slot"]]]
            if max([abs(r["finish"] - end)] + [abs(x[k] - t[n]) for x, t in zip(r["stops"], stops) for n, k in ((1, "arrive"), (2, "start"), (3, "finish"))]) > 0.01:
                say(f"slot {r['slot']}: the times are not right")
        done = {j for r in routes for j in r}
        if sorted(job.get(u["job"], -1) for u in p.get("unassigned", [])) != sorted(set(range(len(job))) - done):
            say("unassigned is not exactly the jobs left out")
        d = detours(inst, ev, routes)
        if d:
            notes.append(f"{p['id']}: a shorter way through the same jobs costs nothing in {', '.join(d)}")
    g = np.array(rows).reshape(-1, 8)
    tiers = np.array([[sum(w * r[c] for c, w in t) for t in inst.goals.settled] for r in g]).reshape(len(g), -1)
    if inst.goals.free and len(g) > 1:
        if (np.ptp(tiers, axis=0) > SAME).any():
            errors.append("the plans are not equal on the goals that are settled first")
        f = g[:, list(inst.goals.free)]
        for a in range(len(f)):
            for b in range(len(f)):
                if a != b and (f[a] <= f[b] + 1e-6).all() and ((f[a] < f[b] - 1e-6).any() or a < b):
                    errors.append(f"{plans[a]['id']} is as good as or better than {plans[b]['id']} in everything")
    return {"errors": errors, "notes": notes, "goals": g}


def score(inst: Instance, g: np.ndarray, target: dict[str, Any]) -> dict[str, Any]:
    """Against the plans to beat: the settled tiers first (lower is better), then the hypervolume of the free goals (higher is better)."""
    if not len(g):
        return {"result": "no plan"}
    tiers = lambda rows: [round(float(min(sum(w * r[c] for c, w in t) for r in rows)), 3) for t in inst.goals.settled]
    old = np.array([[p[k] for k in GOALS] for p in target["plans"]])
    mine, theirs = tiers(g), tiers(old)
    out: dict[str, Any] = {"tiers": mine, "to_beat": theirs}
    for a, b in zip(mine, theirs):
        if abs(a - b) > SAME:
            return {**out, "result": "better" if a < b else "worse"}
    if not inst.goals.free:
        return {**out, "result": "equal"}
    free, ref = list(inst.goals.free), np.array(target["hypervolume_box"])
    a, b = hypervolume(g[:, free], ref), hypervolume(old[:, free], ref)
    return {**out, "hypervolume": round(a, 4), "hypervolume_to_beat": round(b, 4), "result": "equal" if abs(a - b) < 5e-4 else "better" if a > b else "worse"}


def random_batch(inst: Instance, n: int, rng: np.random.Generator) -> PlanBatch:
    """Plans of every kind: sparse and full, in order and not, jobs in slots where they do not fit."""
    plans = []
    S = len(inst.slot_ids)
    for _ in range(n):
        routes: list[list[int]] = [[] for _ in range(S)]
        wild, share = rng.random() < 0.3, rng.random()
        for j in rng.permutation(len(inst.job_ids)):
            may = np.arange(S) if wild else np.flatnonzero(inst.fits[:, j])
            if len(may) and rng.random() < share:
                routes[rng.choice(may)].append(int(j))
        plans.append(routes if rng.random() < 0.3 else [sorted(r, key=lambda j: inst.order_key[j]) for r in routes])
    return batch_of(inst, plans)


def bench_files(only: str | None) -> list[pathlib.Path]:
    names = only.split(",") if only else None
    return [f for f in sorted((HERE / "bench").glob("*.json")) if f.name != "scores.json" and (names is None or f.stem in names)]


def main() -> int:
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("files", nargs="*")
    a.add_argument("--bench")
    a.add_argument("--evaluator")
    a.add_argument("--only")
    a.add_argument("--seconds", type=float)
    a.add_argument("--out", default="out")
    o = a.parse_args()
    scores = json.loads((HERE / "bench" / "scores.json").read_text("utf8"))
    if o.evaluator:
        mod, name = o.evaluator.split(":")
        sys.path.insert(0, ".")
        make, bad = getattr(importlib.import_module(mod), name), 0
        for f in bench_files(o.only):
            inst = compile_problem(load(str(f)))
            n = max(4, min(300, 20000 // len(inst.job_ids)))
            batch = random_batch(inst, n, np.random.default_rng(7))
            t0 = time.perf_counter()
            want = ReferenceEvaluator(inst).evaluate(batch)
            t1 = time.perf_counter()
            mine = make(inst)
            mine.evaluate(batch)  # once to warm up (compilers)
            t2 = time.perf_counter()
            got = mine.evaluate(batch)
            t3 = time.perf_counter()
            fine = np.isfinite(want.goals).all(axis=1)
            d = np.abs(got.goals[fine] - want.goals[fine]) / np.maximum(1, np.abs(want.goals[fine]))
            ok = bool((d < 1e-6).all() and ((got.broken > 0) == (want.broken > 0)).all())
            bad += not ok
            print(f"{f.stem:12} {'same' if ok else 'DIFFERENT'}   {n} plans, {int(want.allowed.sum())} allowed, {n / (t3 - t2):,.0f} plans a second (reference {n / (t1 - t0):,.0f})")
        return int(bad > 0)
    if o.bench:
        pathlib.Path(o.out).mkdir(parents=True, exist_ok=True)
        bad = 0
        for f in bench_files(o.only):
            problem = load(str(f))
            limit = o.seconds or problem["goals"].get("max_seconds", 60)
            to = pathlib.Path(o.out) / f.name
            t0 = time.perf_counter()
            r = subprocess.run([*shlex.split(o.bench), str(f), str(to), *(["--seconds", str(o.seconds)] if o.seconds else [])], stderr=subprocess.PIPE, text=True)
            took = time.perf_counter() - t0
            c = check(problem, load(str(to))) if r.returncode == 0 else {"errors": [f"exit code {r.returncode}: {r.stderr[-400:]}"], "notes": [], "goals": np.zeros((0, 8))}
            if took > limit * 1.1 + 3:
                c["errors"].append(f"took {took:.0f} s; the limit is {limit:.0f} s")
            s = score(compile_problem(problem), c["goals"], scores[f.stem])
            bad += bool(c["errors"])
            print(f"{f.stem:12} {s['result']:8} {took:5.0f} s  tiers {s.get('tiers')} to beat {s.get('to_beat')}" + (f"  hypervolume {s['hypervolume']} to beat {s['hypervolume_to_beat']}" if "hypervolume" in s else ""), flush=True)
            for t in c["errors"]:
                print("   WRONG", t)
            for t in c["notes"]:
                print("   note", t)
        return int(bad > 0)
    if len(o.files) != 2:
        a.error("give a problem and a solution, or --bench, or --evaluator")
    problem = load(o.files[0])
    c = check(problem, load(o.files[1]))
    for g in c["goals"]:
        print({GOALS[k]: round(float(g[k]), 2) for k in range(8) if GOALS[k] in {t["goal"] for t in problem["goals"]["terms"]}})
    for t in c["errors"]:
        print("WRONG", t)
    for t in c["notes"]:
        print("note", t)
    print("wrong" if c["errors"] else "right")
    return int(bool(c["errors"]))


if __name__ == "__main__":
    sys.exit(main())
