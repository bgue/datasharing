"""A solver that runs from the first day, and does almost nothing: it makes plans by putting jobs where they cost least, in many random orders, and keeps
the ones no other beats. Same command line, same files and same interfaces as the real one. Replace the parts one by one; `check.py` must keep passing.

    python skeleton.py problem.json solution.json [--seconds N] [--seed N]
"""
from __future__ import annotations

import argparse
import datetime
import json
import os
import signal
import sys
import time
from typing import Any, Mapping

import numpy as np

from interfaces import GOALS, Instance, PlanBatch, Progress, Scores
from reference import ReferenceEvaluator, batch_of, compile_problem, load, reason

NAME, VERSION = "skeleton", "0"
SAME = 0.05  # two goal values this close are the same


class StderrMonitor:
    def __init__(self, seconds: float) -> None:
        self.t0, self.seconds, self.told, self.ended = time.monotonic(), seconds, 0.0, False
        for s in (signal.SIGTERM, signal.SIGINT):
            signal.signal(s, lambda *_: setattr(self, "ended", True))

    def elapsed(self) -> float:
        return time.monotonic() - self.t0

    def progress(self, p: Progress) -> None:
        if p.seconds - self.told >= 1:
            self.told = p.seconds
            print(json.dumps(p.__dict__), file=sys.stderr, flush=True)

    def stop(self) -> bool:
        return self.ended or self.elapsed() >= self.seconds


class FrontArchive:
    """Keeps every plan that is allowed, best on the settled goals and not beaten on the free ones."""
    def __init__(self, inst: Instance) -> None:
        self.inst = inst
        self.rows: list[tuple[np.ndarray, np.ndarray, np.ndarray]] = []  # goals, order, ptr

    def settled(self, g: np.ndarray) -> list[float]:
        return [sum(w * g[c] for c, w in tier) for tier in self.inst.goals.settled]

    def beats(self, a: np.ndarray, b: np.ndarray) -> bool:
        for x, y in zip(self.settled(a), self.settled(b)):
            if abs(x - y) > SAME:
                return x < y
        free = list(self.inst.goals.free)
        return bool((a[free] <= b[free] + SAME).all())  # also when they are equal: one of them is enough

    def add(self, batch: PlanBatch, scores: Scores) -> int:
        new = 0
        for p in np.flatnonzero(scores.allowed):
            g = scores.goals[p]
            if any(self.beats(r[0], g) for r in self.rows):
                continue
            self.rows = [r for r in self.rows if not self.beats(g, r[0])] + [(g, batch.order[p].copy(), batch.ptr[p].copy())]
            new += 1
        return new

    def front(self) -> tuple[PlanBatch, Scores]:
        rows = sorted(self.rows, key=lambda r: [r[0][c] for c in self.inst.goals.free])
        return (PlanBatch(np.array([r[1] for r in rows]), np.array([r[2] for r in rows])), Scores(np.array([r[0] for r in rows]), np.zeros((len(rows), 11))))

    def pick(self, k: int) -> tuple[PlanBatch, Scores, int]:
        batch, s = self.front()
        n = len(batch)
        rows = sorted({round(x) for x in np.linspace(0, n - 1, min(k, n))})
        free = list(self.inst.goals.free)
        g = s.goals[rows][:, free]
        span = np.ptp(g, axis=0) if free else np.ones(0)
        near = ((g - g.min(axis=0)) / np.where(span > 0, span, 1)).sum(axis=1) if free else np.zeros(len(rows))
        return PlanBatch(batch.order[rows], batch.ptr[rows]), Scores(s.goals[rows], s.broken[rows]), int(np.argmin(near))


class RandomInsertion:
    """The placeholder for NSGA. One step makes one plan."""
    def __init__(self, inst: Instance, rng: np.random.Generator, start: PlanBatch | None = None) -> None:
        self.inst, self.rng, self.ev, self._archive, self._n = inst, rng, ReferenceEvaluator(inst), FrontArchive(inst), 0
        empty = batch_of(inst, [[[] for _ in inst.slot_ids]])
        self._archive.add(empty, self.ev.evaluate(empty))
        if start is not None:
            self._archive.add(start, self.ev.evaluate(start))

    @property
    def archive(self) -> FrontArchive:
        return self._archive

    @property
    def evaluations(self) -> int:
        return self._n

    def allowed(self, s: int, r: list[int]) -> tuple[bool, float, float]:
        i = self.inst
        if len(r) > i.max_jobs[s] or (i.one_zone and len({int(i.zone[j]) for j in r}) > 1) or any(i.order_key[c] < i.order_key[a] for a, c in zip(r, r[1:])):
            return False, 0, 0
        stops, end, walked = self.ev.walk(s, r)
        return end <= i.to_minute[s] and all(f <= i.latest[j] for j, _a, _b, f in stops), walked, walked + float(i.work[r].sum())

    def step(self) -> None:
        i, rng = self.inst, self.rng
        J, S = len(i.job_ids), len(i.slot_ids)
        routes: list[list[int]] = [[] for _ in range(S)]
        busy, walk = np.zeros(S), np.zeros(S)
        even = 10 ** rng.uniform(-2, 1) if (i.balance >= 0).any() else 0.0
        # mandatory and valuable jobs first; a job after the ones it waits for
        depth = np.zeros(J)
        for _ in range(sum(map(bool, i.after))):
            depth = np.array([1 + max(depth[list(a)]) if a else 0 for a in i.after])
        for j in np.lexsort((rng.random(J), -i.value, ~i.mandatory, depth)):
            best = None
            for s in np.flatnonzero(i.fits[:, j]):
                for k in range(len(routes[s]) + 1):
                    r = routes[s][:k] + [int(j)] + routes[s][k:]
                    ok, w, b = self.allowed(s, r)
                    if ok and (best is None or (w - walk[s]) + even * b < best[0]):
                        best = ((w - walk[s]) + even * b, s, r, w, b)
            if best:
                _, s, routes[best[1]], walk[best[1]], busy[best[1]] = best
        batch = batch_of(i, [routes])
        scores = self.ev.evaluate(batch)
        # jobs that wait for a job in another walk were placed without the wait: take them out while a rule is broken
        while not scores.allowed[0] and any(i.after[j] and not i.mandatory[j] for r in routes for j in r):
            j = next(j for r in routes for j in reversed(r) if i.after[j] and not i.mandatory[j])
            routes = [[k for k in r if k != j] for r in routes]
            batch = batch_of(i, [routes])
            scores = self.ev.evaluate(batch)
        self._archive.add(batch, scores)
        self._n += 1


def solution_of(inst: Instance, outcome: str, made: str, info: dict[str, Any], batch: PlanBatch | None = None, best: int = 0, message: str = "", search: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """The solution file. Times and goals come from the reference, so they are right whatever found the plan."""
    out: dict[str, Any] = {"format": "xray-dispatch-solution/1", "problem_id": inst.problem["id"], "outcome": outcome, "made": made, "solver": info}
    if message:
        out["message"] = message
    if batch is None:
        return out
    ev, r3 = ReferenceEvaluator(inst), lambda v: round(float(v), 3)
    used = [c for c, g in enumerate(GOALS) if g in {t["goal"] for t in inst.problem["goals"]["terms"]}]
    out["plans"] = []
    for p in range(len(batch)):
        routes = batch.routes(p)
        goals, broken = ev.score(routes)
        assert not broken.any(), "a plan that breaks a rule is never written"
        out["plans"].append({
            "id": f"plan-{p + 1}",
            "goals": [{"goal": GOALS[c], "value": r3(goals[c])} for c in used],
            "routes": [{"slot": inst.slot_ids[s], "stops": [{"job": inst.job_ids[j], "arrive": r3(a), "start": r3(b), "finish": r3(f)} for j, a, b, f in stops], "finish": r3(end)}
                       for s, (stops, end, _w) in enumerate(ev.timetable(routes)) if stops],
            "unassigned": [{"job": inst.job_ids[j], "reason": reason(inst, routes, int(j))} for j in batch.left_out(p)],
        })
    out["recommended"] = f"plan-{best + 1}"
    if search:
        out["search"] = search[:200]
    return out


def solve(problem: Mapping[str, Any], monitor: StderrMonitor, seed: int | None = None) -> dict[str, Any]:
    inst = compile_problem(problem)
    seed = inst.seed if seed is None else seed
    algo = RandomInsertion(inst, np.random.default_rng(seed))
    n = 0
    while not monitor.stop():
        algo.step()
        n += 1
        s = algo.archive.front()[1]
        used = [GOALS.index(t["goal"]) for t in problem["goals"]["terms"]]
        monitor.progress(Progress(round(monitor.elapsed(), 2), n, algo.evaluations, len(s.goals), {GOALS[c]: round(float(s.goals[:, c].min()), 3) for c in used} if len(s.goals) else {}))
    info = {"name": NAME, "version": VERSION, "seed": seed, "seconds": round(monitor.elapsed(), 2)}
    made = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    if not algo.archive.rows:
        return solution_of(inst, "infeasible", made, info, message="No plan was found that does every job that has to be done.")
    batch, _scores, best = algo.archive.pick(inst.goals.max_plans)
    return solution_of(inst, "solved", made, info, batch, best)


def main() -> int:
    a = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    a.add_argument("problem")
    a.add_argument("solution")
    a.add_argument("--seconds", type=float)
    a.add_argument("--seed", type=int)
    o = a.parse_args()
    problem = load(o.problem)
    try:
        out = solve(problem, StderrMonitor(o.seconds or problem["goals"].get("max_seconds", 60)), o.seed)
    except ValueError as e:  # a goal this solver does not know: say so, never leave it out
        out = {"format": "xray-dispatch-solution/1", "problem_id": problem["id"], "outcome": "failed", "message": str(e), "made": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "solver": {"name": NAME, "version": VERSION}}
    with open(o.solution + ".part", "w", encoding="utf8") as f:
        json.dump(out, f, indent=1)
    os.replace(o.solution + ".part", o.solution)  # a reader never sees half a file
    return 0


if __name__ == "__main__":
    sys.exit(main())
