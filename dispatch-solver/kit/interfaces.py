"""The interfaces of the dispatch solver. Data and signatures only: `reference.py` has a slow, exact implementation of the first two parts and
`skeleton.py` joins them into a solver that runs. Everything below may be replaced by something faster, as long as `check.py` still passes.

Arrays use indexes, never ids. Minutes and metres are float64, indexes int32.
P = plans in a batch, J = jobs, S = slots, L = locations.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable, Mapping, Protocol, Sequence

import numpy as np

GOALS = ("unserved_value", "late_minutes", "longest_minutes", "walk_minutes", "imbalance_minutes", "zone_changes", "slots_used", "value_delay")
"""The columns of `Scores.goals`. All are minimised."""

RULES = ("H1", "H2", "H3", "H4", "H5", "H6", "H7", "H8", "H9", "H10", "no_way")
"""The columns of `Scores.broken`. `no_way`: a walk between two places the matrix says cannot be walked."""

NEVER = 1e18
"""Stands for "no limit" in earliest (negative), latest, due and max_jobs."""


# ------------------------------------------------------------------ 1. the problem, compiled once

@dataclass(frozen=True)
class Instance:
    """A problem file as arrays. Everything a search needs; the ids are only for writing the answer."""
    problem: Mapping[str, Any]
    job_ids: tuple[str, ...]
    slot_ids: tuple[str, ...]
    # jobs [J]
    loc: np.ndarray            # location index
    work: np.ndarray           # minutes
    value: np.ndarray
    order_key: np.ndarray      # rule H9: may not fall along a route. bands: priority; first: 0 for priority 1, else 1; free: 0
    zone: np.ndarray           # zone index, -1: in no zone
    earliest: np.ndarray       # -NEVER when absent
    latest: np.ndarray         # NEVER when absent
    due: np.ndarray            # NEVER when absent
    mandatory: np.ndarray      # bool
    after: tuple[tuple[int, ...], ...]   # the jobs each job waits for
    # slots [S]
    start: np.ndarray          # location index
    end: np.ndarray            # location index, -1: the walk ends at the last job
    from_minute: np.ndarray
    to_minute: np.ndarray
    max_jobs: np.ndarray       # NEVER when absent
    balance: np.ndarray        # index of the balance group, -1: not balanced
    speed: np.ndarray          # metres per second
    # both
    fits: np.ndarray           # bool [S, J]: rules H2, H3 and H4. Never give a slot a job that does not fit
    metres: np.ndarray         # [L, L]; inf: no way through. May be asymmetric when the file has a matrix
    one_zone: bool             # rule H8
    goals: GoalSpec
    seed: int
    max_seconds: float


@dataclass(frozen=True)
class GoalSpec:
    """What to settle first, and what to trade."""
    settled: tuple[tuple[tuple[int, float], ...], ...]   # tiers in order, each a tuple of (column of GOALS, weight)
    slack: Mapping[int, float]                           # column -> how much worse, as a share, a later tier may make it
    free: tuple[int, ...]                                # columns to trade in a Pareto front; empty for approach = tiers
    max_plans: int                                       # 1 for approach = tiers


# ------------------------------------------------------------------ 2. plans and their scores

@dataclass
class PlanBatch:
    """P complete plans. The one form every part exchanges, whatever the genome looks like.

    order [P, J]    every job exactly once: slot 0's route, slot 1's route, ..., then the jobs left out (in any order)
    ptr   [P, S+1]  the route of slot s in plan p is order[p, ptr[p, s]:ptr[p, s + 1]]; the jobs left out are order[p, ptr[p, S]:]
    """
    order: np.ndarray
    ptr: np.ndarray

    def __len__(self) -> int:
        return len(self.order)

    def routes(self, p: int) -> list[np.ndarray]:
        return [self.order[p, a:b] for a, b in zip(self.ptr[p], self.ptr[p, 1:])]

    def left_out(self, p: int) -> np.ndarray:
        return self.order[p, self.ptr[p, -1]:]


@dataclass
class Scores:
    goals: np.ndarray    # [P, 8], the columns of GOALS
    broken: np.ndarray   # [P, 11], the columns of RULES: how much each rule is broken (minutes or a count). A plan is allowed when all are 0

    @property
    def allowed(self) -> np.ndarray:
        return ~self.broken.any(axis=1)


class Evaluator(Protocol):
    """Scores plans. The hot spot: everything else waits for it. Must agree with `reference.ReferenceEvaluator` to 1e-6."""

    def __init__(self, inst: Instance) -> None: ...
    def evaluate(self, batch: PlanBatch) -> Scores: ...


# ------------------------------------------------------------------ 3. the search

class Encoding(Protocol):
    """The genome. `Genomes` is any array or bundle of arrays with P rows."""

    def random(self, n: int, rng: np.random.Generator) -> Any: ...
    def encode(self, batch: PlanBatch) -> Any:
        """Genomes for given plans, so a start plan or an improved plan can go back into the population."""
    def decode(self, genomes: Any) -> PlanBatch:
        """Plans from genomes. The same genome always gives the same plan. Rules H1 to H4 and H9 hold by construction."""


class Variation(Protocol):
    def offspring(self, genomes: Any, parents: np.ndarray, rng: np.random.Generator) -> Any:
        """parents [N, 2]: row numbers. Gives N children: crossover, then mutation."""


class Improver(Protocol):
    def improve(self, batch: PlanBatch, weights: np.ndarray, rng: np.random.Generator, budget: int) -> PlanBatch:
        """Local search. weights [P, 8]: the direction each plan is pushed in. budget: route evaluations it may spend. Never returns a worse plan."""


class Ranker(Protocol):
    """NSGA-II or NSGA-III selection. Compares in this order: rules broken, the settled tiers, then the free goals by dominance."""

    def parents(self, scores: Scores, n: int, rng: np.random.Generator) -> np.ndarray:
        """[n, 2] row numbers for mating."""
    def survivors(self, scores: Scores, n: int) -> np.ndarray:
        """The n row numbers that stay, best first."""


class Archive(Protocol):
    """Every plan worth keeping, apart from the population, so that a good one is never lost."""

    def add(self, batch: PlanBatch, scores: Scores) -> int:
        """Returns how many were new and kept."""
    def front(self) -> tuple[PlanBatch, Scores]: ...
    def pick(self, k: int) -> tuple[PlanBatch, Scores, int]:
        """At most k plans to offer, and the row of the recommended one (SPEC.md, section 6)."""


# ------------------------------------------------------------------ 4. running it

@dataclass(frozen=True)
class Progress:
    seconds: float
    generation: int
    evaluations: int
    front: int                       # plans in the archive's front
    best: Mapping[str, float]        # goal -> lowest value in the front, for the goals of the problem


class Monitor(Protocol):
    def progress(self, p: Progress) -> None: ...
    def stop(self) -> bool:
        """Asked at least twice a second. True: finish up and return the best so far."""


class Algorithm(Protocol):
    """One search. Islands, restarts and separate parts of a problem are Algorithms that own other Algorithms."""

    def __init__(self, inst: Instance, rng: np.random.Generator, start: PlanBatch | None = None) -> None: ...
    def step(self) -> None:
        """One generation, well under half a second."""
    @property
    def archive(self) -> Archive: ...
    @property
    def evaluations(self) -> int: ...


@dataclass(frozen=True)
class Part:
    """A piece of the problem that shares no slot, no `after` and no balance group with the rest."""
    inst: Instance
    jobs: np.ndarray    # row numbers in the whole problem
    slots: np.ndarray


class Splitter(Protocol):
    def split(self, inst: Instance) -> Sequence[Part]: ...
    def join(self, inst: Instance, parts: Sequence[Part], fronts: Sequence[tuple[PlanBatch, Scores]], k: int) -> PlanBatch:
        """The front of the whole from the fronts of the parts (SPEC.md, section 5)."""


Solve = Callable[[Mapping[str, Any], Monitor], dict[str, Any]]
"""problem file (parsed) -> solution file (to be written). The whole program behind the command line."""

