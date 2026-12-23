"""Random small problems with every rule and goal switched on at random: the ground on which solvers are compared."""
from __future__ import annotations

import copy
import random

from . import common  # noqa: F401  (the path to the kit)
from interfaces import GOALS
from make_bench import problem
from reference import metres_table


def small(seed: int, jobs: int | None = None, slots: int | None = None, after: bool | None = None) -> dict:
    r = random.Random(seed)
    J, S = jobs or r.randint(3, 5), slots or r.randint(1, 3)
    p = problem(f"small-{seed}", J, 1, S, r.choice([0.75, 1.25, 2, 4]), seed=seed, order=r.choice(["bands", "first", "free"]), levels=2, zones=3, angle=r.choice([0.0, 20.0]))
    p["rules"]["one_zone_per_slot"] = r.random() < 0.15
    js, ss = p["jobs"], p["slots"]
    chance = lambda q: r.random() < q
    skills, windows, mandatory, weird = chance(0.3), chance(0.4), chance(0.25), chance(0.4)
    for j in js:
        if skills and chance(0.4): j["skills"] = ["height"]
        if windows and chance(0.4): j["latest"] = float(r.choice([40, 70, 120]))
        if windows and chance(0.4): j["earliest"] = float(r.choice([20, 45, 60]))
        if chance(0.4): j["due"] = float(r.choice([-60, 10, 30, 60]))
        if mandatory and chance(0.4): j["mandatory"] = True
        if weird and chance(0.2): j["fixed_slot"] = r.choice(ss)["id"]
        if chance(0.1): j.pop("zone")
    for s in ss:
        if skills and chance(0.6): s["skills"] = ["height"]
        if weird and chance(0.2): s["max_jobs"] = r.randint(1, 3)
        if weird and chance(0.2): s["walk_speed"] = 0.7
        if weird and chance(0.2): s["from_minute"] = 15.0
        if weird and chance(0.2): s.pop("end")
        if weird and chance(0.1): s["zones"] = ["zone-0", "zone-1"]
        if weird and chance(0.2): s.pop("balance_group", None)
    if after if after is not None else chance(0.25):
        for a, b in r.sample([(a, b) for a in range(J) for b in range(a + 1, J)], min(2, J - 1)):
            js[b].setdefault("after", []).append(js[a]["id"])
    if chance(0.3):  # a table: not the same both ways, with ways closed
        m = metres_table(p)
        rows = [[-1 if a != b and chance(0.06) else round(float(x) * r.uniform(0.9, 1.2), 1) for b, x in enumerate(row)] for a, row in enumerate(m)]
        p["travel"] = {"method": "matrix", "walk_speed": 1.0, "matrix": [{"from_location": l["id"], "metres": row} for l, row in zip(p["locations"], rows)]}
    others = r.sample([g for g in GOALS if g != "unserved_value"], r.randint(1, 4))
    if chance(0.6):
        terms = [{"goal": "unserved_value", "tier": 1}] + [{"goal": g} for g in others]
        if chance(0.2) and len(others) > 1:
            terms[1]["tier"] = 2
    else:
        p["goals"]["approach"] = "tiers"
        p["goals"].pop("max_plans", None)
        terms = [{"goal": "unserved_value", "tier": 1}] + [{"goal": g, "tier": r.choice([2, 2, 3]), "weight": r.choice([0.25, 1.0])} for g in others]
    if chance(0.15) and len({t.get("tier") for t in terms} - {None}) > 1:
        terms[0]["slack"] = 0.3
    p["goals"].update(terms=terms, max_seconds=2)
    return copy.deepcopy(p)
