"""Exact solver 1: write down EVERY plan, score each with the kit's own scorer, keep the best. Nothing clever, so nothing to get wrong.

It is right because the list is complete: each way to order a subset of the jobs and cut that order into one piece per slot is one plan,
and every plan arises exactly once that way. Up to about 6 jobs."""
from __future__ import annotations

import itertools
from collections import defaultdict
from typing import Iterator

import numpy as np

from .common import GOALS, IMB, LONG, TOL, WALK, answer, named
from interfaces import Instance
from reference import ReferenceEvaluator

Routes = tuple[tuple[int, ...], ...]


def every_plan(jobs: int, slots: int) -> Iterator[Routes]:
    for n in range(jobs + 1):
        for order in itertools.permutations(range(jobs), n):
            for cuts in itertools.combinations_with_replacement(range(n + 1), slots - 1):
                edge = (0, *cuts, n)
                yield tuple(order[a:b] for a, b in zip(edge, edge[1:]))


def drop_detours(inst: Instance, plans: list[Routes], goals: np.ndarray) -> list[int]:
    """The plans where no single route has a shorter way through the same jobs that costs nothing in the other named goals (SPEC section 4).
    Imbalance is not asked: looking more even by walking in circles is the very thing nobody wants."""
    ev, others = ReferenceEvaluator(inst), [c for c in named(inst.goals) if c not in (WALK, IMB)]
    siblings: dict[tuple, list[int]] = defaultdict(list)  # plans that differ only in the order inside slot s
    for p, routes in enumerate(plans):
        for s, r in enumerate(routes):
            if len(r) > 1:
                siblings[(s, routes[:s], frozenset(r), routes[s + 1:])].append(p)
    bad = set()
    # `longest` is judged route by route, as check.py does, unless walks wait for each other: then only the whole plan means anything
    length = (lambda s, p: goals[p, LONG]) if any(inst.after) else (lambda s, p: ev.walk(s, plans[p][s])[1])
    for (s, *_), group in siblings.items():
        cost = np.array([[length(s, p) if c == LONG else goals[p, c] for c in others] for p in group]).reshape(len(group), -1)
        walk = goals[group, WALK]
        for a, p in enumerate(group):
            if ((walk < walk[a] - TOL) & (cost <= cost[a] + TOL).all(axis=1)).any():
                bad.add(p)
    return [p for p in range(len(plans)) if p not in bad]


def solve(inst: Instance) -> tuple[list[Routes], np.ndarray]:
    """The exact front (or the one best plan): routes, and goals [n, 8]. Empty when no plan is allowed."""
    ev = ReferenceEvaluator(inst)
    plans, goals = [], []
    for routes in every_plan(len(inst.job_ids), len(inst.slot_ids)):
        if all(inst.fits[s, j] for s, r in enumerate(routes) for j in r):  # only to save time: the scorer would refuse these too
            g, broken = ev.score(routes)
            if not broken.any():
                plans.append(routes)
                goals.append(g)
    g = np.array(goals).reshape(-1, len(GOALS))
    tidy = drop_detours(inst, plans, g)
    keep = [tidy[k] for k in answer(g[tidy], inst.goals)]
    return [plans[k] for k in keep], g[keep]
