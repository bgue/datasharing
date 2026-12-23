"""What both exact solvers share: settling the tiers, dominance, and the path to the kit (whose scorer defines "right")."""
from __future__ import annotations

import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "kit"))

import numpy as np  # noqa: E402
from interfaces import GOALS, GoalSpec  # noqa: E402

TOL = 1e-6
WALK, IMB, LONG = GOALS.index("walk_minutes"), GOALS.index("imbalance_minutes"), GOALS.index("longest_minutes")


def named(spec: GoalSpec) -> set[int]:
    """The columns of the goals the problem names. Only these can make a detour worth walking."""
    return {c for tier in spec.settled for c, _w in tier} | set(spec.free)


def settle(goals: np.ndarray, spec: GoalSpec) -> np.ndarray:
    """Row numbers of the plans that survive the tiers (SPEC section 4).

    Tier by tier: find the best value, then drop every plan above  sum of weight * value * (1 + slack).
    Slack only gives room to a LATER tier. When all tiers are done, room nobody needed is handed back: last tier to first, keep the lowest.
    So plans of one front are always equal on the settled goals, which check.py demands."""
    rows = np.arange(len(goals))
    value = lambda tier: sum(w * goals[rows, c] for c, w in tier)
    for tier in spec.settled:
        if not len(rows):
            return rows
        v = value(tier)
        at = rows[int(np.argmin(v))]
        room = sum(w * spec.slack.get(c, 0.0) * goals[at, c] for c, w in tier)
        rows = rows[v <= v.min() + room + TOL]
    for tier in reversed(spec.settled):
        v = value(tier)
        rows = rows[v <= v.min() + TOL]
    return rows


def front(goals: np.ndarray, free: tuple[int, ...]) -> list[int]:
    """Row numbers not beaten on the free goals; of equal plans the first one."""
    f = goals[:, list(free)]
    keep: list[int] = []
    for r in sorted(range(len(f)), key=lambda r: tuple(np.round(f[r], 7))):  # a plan can only be beaten by one before it
        if not any((f[k] <= f[r] + TOL).all() for k in keep):
            keep.append(r)
    return keep


def answer(goals: np.ndarray, spec: GoalSpec) -> list[int]:
    rows = settle(goals, spec)
    if not len(rows):
        return []
    return [int(rows[k]) for k in front(goals[rows], spec.free)] if spec.free else [int(rows[0])]
