"""Slow and exact: turns a problem into arrays and scores plans by the rules H1 to H10 and the goals of SPEC.md. This file is what "right" means.
A faster evaluator is tested against it. Written to be read, not to be fast."""
from __future__ import annotations

import json
import math
from typing import Any, Mapping, Sequence

import numpy as np

from interfaces import GOALS, NEVER, RULES, GoalSpec, Instance, PlanBatch, Scores

EPS = 1e-6


def load(path: str) -> dict[str, Any]:
    """A file as a dict. A field that is null is the same as an absent one."""
    def drop(v: Any) -> Any:
        if isinstance(v, dict):
            return {k: drop(x) for k, x in v.items() if x is not None}
        return [drop(x) for x in v] if isinstance(v, list) else v
    with open(path, encoding="utf8") as f:
        return drop(json.load(f))


def goal_spec(goals: Mapping[str, Any]) -> GoalSpec:
    terms = goals["terms"]
    for t in terms:
        if t["goal"] not in GOALS:
            raise ValueError(f"unknown goal {t['goal']}")
    pareto = goals["approach"] == "pareto"
    tier = lambda t: t.get("tier", None if pareto else 1)
    levels = sorted({tier(t) for t in terms if tier(t) is not None})
    return GoalSpec(
        settled=tuple(tuple((GOALS.index(t["goal"]), t.get("weight", 1.0)) for t in terms if tier(t) == n) for n in levels),
        slack={GOALS.index(t["goal"]): t["slack"] for t in terms if t.get("slack")},
        free=tuple(GOALS.index(t["goal"]) for t in terms if tier(t) is None),
        max_plans=goals.get("max_plans", 5) if pareto else 1,
    )


def metres_table(p: Mapping[str, Any]) -> np.ndarray:
    locs, t = p["locations"], p["travel"]
    n = len(locs)
    if t["method"] == "matrix":
        rows = {r["from_location"]: r["metres"] for r in t["matrix"]}
        m = np.array([rows[l["id"]] for l in locs], float)
        return np.where(m < 0, np.inf, m)
    level = {l["id"]: l["index"] for l in p["levels"]}
    a = math.radians(t["grid_angle"])
    m = np.empty((n, n))
    for i, A in enumerate(locs):
        for k, B in enumerate(locs):
            dx, dy = B["x"] - A["x"], B["y"] - A["y"]
            along = abs(dx * math.cos(a) + dy * math.sin(a)) + abs(-dx * math.sin(a) + dy * math.cos(a))
            access = t["access_factor"] * max(A.get("access_factor", 1), B.get("access_factor", 1))
            m[i, k] = along * access + t["level_change_metres"] * abs(level[A["level"]] - level[B["level"]])
    return m


def compile_problem(p: Mapping[str, Any]) -> Instance:
    jobs, slots = p["jobs"], p["slots"]
    loc = {l["id"]: i for i, l in enumerate(p["locations"])}
    zone = {z["id"]: i for i, z in enumerate(p.get("zones", []))}
    at = {j["id"]: i for i, j in enumerate(jobs)}
    groups = {g: i for i, g in enumerate(dict.fromkeys(s["balance_group"] for s in slots if s.get("balance_group")))}
    order = p["rules"]["priority_order"]
    key = {"bands": lambda j: j["priority"], "first": lambda j: int(j["priority"] > 1), "free": lambda j: 0}[order]

    def fits(s: Mapping[str, Any], j: Mapping[str, Any]) -> bool:
        return (j["team"] in s["teams"] and set(j.get("skills", [])) <= set(s.get("skills", []))
                and (not s.get("zones") or j.get("zone") in s["zones"]) and j.get("fixed_slot", s["id"]) == s["id"])

    col = lambda rows, name, absent: np.array([r.get(name, absent) for r in rows], float)
    return Instance(
        problem=p, job_ids=tuple(j["id"] for j in jobs), slot_ids=tuple(s["id"] for s in slots),
        loc=np.array([loc[j["location"]] for j in jobs], np.int32), work=col(jobs, "work_minutes", 0), value=col(jobs, "value", 0),
        order_key=np.array([key(j) for j in jobs], np.int32), zone=np.array([zone.get(j.get("zone"), -1) for j in jobs], np.int32),
        earliest=col(jobs, "earliest", -NEVER), latest=col(jobs, "latest", NEVER), due=col(jobs, "due", NEVER),
        mandatory=np.array([bool(j.get("mandatory")) for j in jobs]), after=tuple(tuple(at[a] for a in j.get("after", [])) for j in jobs),
        start=np.array([loc[s["start"]] for s in slots], np.int32), end=np.array([loc[s["end"]] if s.get("end") else -1 for s in slots], np.int32),
        from_minute=col(slots, "from_minute", 0), to_minute=col(slots, "to_minute", 0), max_jobs=col(slots, "max_jobs", NEVER),
        balance=np.array([groups.get(s.get("balance_group"), -1) for s in slots], np.int32), speed=col(slots, "walk_speed", p["travel"]["walk_speed"]),
        fits=np.array([[fits(s, j) for j in jobs] for s in slots], bool).reshape(len(slots), len(jobs)), metres=metres_table(p),
        one_zone=bool(p["rules"]["one_zone_per_slot"]), goals=goal_spec(p["goals"]), seed=int(p["goals"].get("seed", 1)), max_seconds=float(p["goals"].get("max_seconds", 60)),
    )


class ReferenceEvaluator:
    def __init__(self, inst: Instance) -> None:
        self.i = inst

    def walk(self, s: int, route: Sequence[int], ready: Mapping[int, float] = {}) -> tuple[list[tuple[int, float, float, float]], float, float]:
        """One slot: [(job, arrive, start, finish)], the end of the slot, the minutes walked."""
        i = self.i
        minutes = lambda a, b: float(i.metres[a, b]) / i.speed[s] / 60
        t, at, walked, stops = float(i.from_minute[s]), i.start[s], 0.0, []
        for j in route:
            w = minutes(at, i.loc[j])
            walked += w
            arrive = t + w
            start = max(arrive, i.earliest[j], ready.get(j, -NEVER))
            t = start + i.work[j]
            stops.append((int(j), arrive, float(start), float(t)))
            at = i.loc[j]
        if i.end[s] >= 0 and len(route):
            w = minutes(at, i.end[s])
            walked += w
            t += w
        return stops, float(t), walked

    def ready(self, routes: Sequence[Sequence[int]]) -> dict[int, float] | None:
        """When each job with `after` may start: people wait for the other jobs. None: two walks wait for each other."""
        i = self.i
        waiting = [j for r in routes for j in r if i.after[j]]
        ready: dict[int, float] = {}
        for _ in range(len(waiting) + 2):
            finish = {j: f for s, r in enumerate(routes) for j, _a, _b, f in self.walk(s, r, ready)[0]} if waiting else {}
            moved = False
            for j in waiting:
                at = max(finish.get(a, -NEVER) for a in i.after[j])
                if at > ready.get(j, -NEVER):
                    ready[j] = at
                    moved = True
            if not moved:
                return ready
        return None

    def timetable(self, routes: Sequence[Sequence[int]]) -> list[tuple[list[tuple[int, float, float, float]], float, float]]:
        ready = self.ready(routes) or {}
        return [self.walk(s, r, ready) for s, r in enumerate(routes)]

    def score(self, routes: Sequence[Sequence[int]]) -> tuple[np.ndarray, np.ndarray]:
        """goals [8] and broken [11] of one plan: the route of every slot, as job indexes."""
        i = self.i
        g, b = dict.fromkeys(GOALS, 0.0), dict.fromkeys(RULES, 0.0)
        stops: dict[int, tuple[float, float]] = {}
        busy = np.zeros(len(i.slot_ids))
        for s, (timed, end, walked) in enumerate(self.timetable(routes)):
            r = list(routes[s])
            if not r:
                continue
            if math.isinf(walked):
                b["no_way"] += 1
            busy[s] = walked + i.work[r].sum()
            g["slots_used"] += 1
            g["walk_minutes"] += walked
            g["longest_minutes"] = max(g["longest_minutes"], end - i.from_minute[s])
            g["zone_changes"] += sum(i.zone[a] != i.zone[c] for a, c in zip(r, r[1:]))
            b["H2"] += sum(not i.fits[s, j] for j in r)  # H3 and H4 too: `fits` holds the three
            b["H5"] += max(0.0, end - i.to_minute[s] - EPS)
            b["H6"] += max(0.0, len(r) - i.max_jobs[s])
            b["H8"] += i.one_zone and len({int(i.zone[j]) for j in r}) > 1
            b["H9"] += any(i.order_key[c] < i.order_key[a] for a, c in zip(r, r[1:]))
            for j, _arrive, start, finish in timed:
                b["H1"] += j in stops
                stops[j] = (start, finish)
                b["H7"] += max(0.0, finish - i.latest[j] - EPS)
                g["late_minutes"] += max(0.0, finish - i.due[j])
                g["value_delay"] += i.value[j] * start
        for j in range(len(i.job_ids)):
            if j not in stops:
                g["unserved_value"] += i.value[j]
                b["H10"] += bool(i.mandatory[j])
            else:
                b["H7"] += sum(a not in stops or stops[a][1] > stops[j][0] + EPS for a in i.after[j])
        for k in range(i.balance.max(initial=-1) + 1):
            of = busy[i.balance == k]
            g["imbalance_minutes"] = max(g["imbalance_minutes"], float(of.max() - of.min()))
        return np.array([g[k] for k in GOALS]), np.array([b[k] for k in RULES], float)

    def evaluate(self, batch: PlanBatch) -> Scores:
        rows = [self.score(batch.routes(p)) for p in range(len(batch))]
        return Scores(np.array([r[0] for r in rows]).reshape(-1, len(GOALS)), np.array([r[1] for r in rows]).reshape(-1, len(RULES)))


def batch_of(inst: Instance, plans: Sequence[Sequence[Sequence[int]]]) -> PlanBatch:
    """Plans as lists of routes -> PlanBatch."""
    J, S = len(inst.job_ids), len(inst.slot_ids)
    order, ptr = np.empty((len(plans), J), np.int32), np.zeros((len(plans), S + 1), np.int32)
    for p, routes in enumerate(plans):
        flat = [int(j) for r in routes for j in r]
        order[p] = flat + sorted(set(range(J)) - set(flat))
        ptr[p, 1:] = np.cumsum([len(r) for r in routes])
    return PlanBatch(order, ptr)


def reason(inst: Instance, routes: Sequence[Sequence[int]], j: int) -> str:
    """Why a job is left out, for the solution file."""
    may = [s for s in range(len(inst.slot_ids)) if inst.fits[s, j]]
    done = {k for r in routes for k in r}
    if not may:
        return "no_slot"
    if any(a not in done for a in inst.after[j]):
        return "after"
    if all(len(routes[s]) >= inst.max_jobs[s] for s in may):
        return "max_jobs"
    return "window" if inst.earliest[j] > -NEVER or inst.latest[j] < NEVER else "no_time"
