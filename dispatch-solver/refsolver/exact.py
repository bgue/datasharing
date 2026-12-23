"""Exact solver 2: dynamic programming with labels. Same answer as brute.py, for up to about 11 jobs. Not for problems with `after`.

Step 1, one slot at a time: for every SET of jobs, every way through it that is not beaten.
    A label is a partial walk; it is kept under (set of jobs done, last job). Label A beats B under the same key when A is no later AND no worse
    in walking, lateness, zone changes and value delay.
    Why B may be dropped: whatever jobs follow B may follow A. Leaving no later means arriving, starting and finishing no later at every following job
    (each is a sum or a maximum of things that do not fall when time rises), so A+rest is allowed when B+rest is, and costs no more anywhere.
Step 2, slot after slot: for every set of jobs done so far, every combination that is not beaten.
    Imbalance is a difference, so more work is not simply worse. Hence a label carries, per balance group, the busiest AND the idlest slot; A beats B
    only with busiest no higher and idlest no lower. Then any later slots leave A no more uneven than B.
Step 3: settle the tiers and take the front, with the same code as brute.py.

Detours: step 1 compares the ways through one set by walking and the other NAMED goals, never by evenness. That is exactly the tidy rule."""
from __future__ import annotations

from collections import defaultdict

import numpy as np

from .common import GOALS, TOL, answer, named
from interfaces import Instance
from reference import ReferenceEvaluator

EPS = 1e-9
Vector = tuple[float, ...]


def add(kept: list[tuple[Vector, tuple]], vector: Vector, way: tuple) -> None:
    """Puts a label in the list unless one there beats it, and removes those it beats. All numbers: lower is better."""
    if any(all(a <= b + EPS for a, b in zip(v, vector)) for v, _ in kept):
        return
    kept[:] = [(v, w) for v, w in kept if not all(a <= b + EPS for a, b in zip(vector, v))]
    kept.append((vector, way))


def ways_of_slot(i: Instance, s: int) -> dict[int, list[tuple[Vector, tuple]]]:
    """set of jobs (as bits) -> [((walk, late, zone changes, value delay, end), route)]"""
    can = [j for j in range(len(i.job_ids)) if i.fits[s, j]]
    minutes = lambda a, b: float(i.metres[a, b]) / i.speed[s] / 60
    use = named(i.goals)
    asked = [GOALS.index(g) in use for g in ("late_minutes", "zone_changes", "value_delay", "longest_minutes")]

    def extend(label: Vector, last: int | None, j: int) -> Vector | None:
        t, walk, late, zone, delay = label
        w = minutes(i.start[s] if last is None else i.loc[last], i.loc[j])
        start = max(t + w, i.earliest[j])
        finish = start + i.work[j]
        if not np.isfinite(finish) or finish > i.latest[j] + TOL:
            return None
        return finish, walk + w, late + max(0.0, finish - i.due[j]), zone + (last is not None and i.zone[last] != i.zone[j]), delay + i.value[j] * start

    out: dict[int, list] = {0: [((0.0,) * 5, ())]}
    layer: dict[tuple[int, int], list] = defaultdict(list)
    for j in can:
        v = extend((float(i.from_minute[s]), 0.0, 0.0, 0.0, 0.0), None, j)
        if v and i.max_jobs[s] >= 1:
            add(layer[1 << j, j], v, (j,))
    while layer:  # all sets of one size, then of the next
        following: dict[tuple[int, int], list] = defaultdict(list)
        for (done, last), labels in layer.items():
            for v, way in labels:
                home = minutes(i.loc[last], i.end[s]) if i.end[s] >= 0 else 0.0
                end = v[0] + home
                if end <= i.to_minute[s] + TOL:
                    costs = (v[1] + home, *(x if a else 0.0 for x, a in zip((v[2], v[3], v[4], end), asked)))
                    add(out.setdefault(done, []), costs, way)
                if len(way) < i.max_jobs[s]:
                    for j in can:
                        if not done >> j & 1 and i.order_key[j] >= i.order_key[last] and (not i.one_zone or i.zone[j] == i.zone[last]):
                            n = extend(v, last, j)
                            if n:
                                add(following[done | 1 << j, j], n, (*way, j))
        layer = following
    return out


def solve(i: Instance) -> tuple[list[tuple], np.ndarray]:
    """The exact front (or the one best plan): routes, and goals [n, 8]. Empty when no plan is allowed."""
    if any(i.after):
        raise ValueError("`after` ties the slots together; use brute.py")
    J, groups = len(i.job_ids), int(i.balance.max(initial=-1)) + 1
    start = (0.0,) * 6 + (-np.inf, np.inf) * groups  # walk, late, zones, delay, longest, slots used; then per group: busiest, minus idlest
    plans: dict[int, list] = {0: [(start, ())]}
    for s in range(len(i.slot_ids)):
        ways, joined = ways_of_slot(i, s), defaultdict(list)
        k = i.balance[s]
        for done, labels in plans.items():
            for jobs, routes in ways.items():
                if done & jobs:
                    continue
                work = sum(i.work[j] for j in range(J) if jobs >> j & 1)
                for v, before in labels:
                    for c, route in routes:
                        n = list(v)
                        for q in range(4):
                            n[q] += c[q]
                        n[4] = max(n[4], c[4] - i.from_minute[s] if route else 0.0)
                        n[5] += bool(route)
                        if k >= 0:
                            busy = c[0] + work
                            n[6 + 2 * k] = max(n[6 + 2 * k], busy)
                            n[7 + 2 * k] = max(-busy, n[7 + 2 * k]) if n[7 + 2 * k] != np.inf else -busy
                        add(joined[done | jobs], tuple(n), (*before, route))
        plans = joined
    must = sum(1 << j for j in range(J) if i.mandatory[j])
    found = [routes for done, labels in plans.items() if done & must == must for _v, routes in labels]
    ev = ReferenceEvaluator(i)
    scored = [ev.score(r) for r in found]  # the numbers we report come from the kit's scorer, not from the labels
    assert not any(b.any() for _g, b in scored), "the dynamic program made a plan the rules forbid"
    g = np.array([x for x, _ in scored]).reshape(-1, len(GOALS))
    keep = answer(g, i.goals)
    return [found[k] for k in keep], g[keep]
