"""Makes the test problems of bench/. The files are part of the kit; run this only to add a new one (the ids of the old ones must not change).

    python make_bench.py [name ...]"""
import hashlib
import json
import pathlib
import random
import sys

HERE = pathlib.Path(__file__).resolve().parent
VALUE = {1: 1000, 2: 100, 3: 10, 4: 1}
KINDS = [("Inspection", 15), ("Punch", 20), ("RFI", 10), ("Work order", 45)]


def problem(name, jobs, teams, people, hours, *, seed=1, site=(120, 80), levels=3, angle=0.0, order="first", terms=None, approach="pareto", seconds=60, zones=6, change=None, own_groups=True):
    """`teams` teams, each with `people` slots, all of `hours`."""
    r = random.Random(seed)
    W, H = site
    P = {
        "format": "xray-dispatch-problem/1", "id": "", "title": name, "made": "2026-12-23T12:00:00Z", "horizon_start": "2027-01-11T07:00:00+00:00", "mode": "assignees",
        "model": {"name": f"{name}.ifc"},
        "levels": [{"id": f"level-{k}", "label": f"Level {k}", "index": k, "elevation": 5.0 * k} for k in range(levels)],
        "zones": [{"id": f"zone-{k}", "label": f"Zone {k}"} for k in range(zones)],
        "teams": [{"id": f"team-{t}", "label": f"Team {t}"} for t in range(teams)],
        "locations": [{"id": "gate", "x": 0.0, "y": round(H / 2, 1), "z": 0.0, "level": "level-0"}], "jobs": [], "slots": [],
        "travel": {"method": "formula", "walk_speed": 1.0, "grid_angle": angle, "access_factor": 1.2, "level_change_metres": 30.0},
        "rules": {"priority_order": order, "one_zone_per_slot": False},
        "goals": {"approach": approach, "max_plans": 5, "max_seconds": seconds, "seed": 1, "terms": terms or [{"goal": "unserved_value", "tier": 1}, {"goal": "walk_minutes"}, {"goal": "imbalance_minutes"}]},
    }
    if approach == "tiers":
        del P["goals"]["max_plans"]
    # work lies in clumps, as on a site: a few busy corners and some strays
    clumps = [(r.uniform(0, W), r.uniform(0, H), r.randrange(levels)) for _ in range(max(2, jobs // 12))]
    for k in range(1, jobs + 1):
        cx, cy, lv = r.choice(clumps)
        stray = r.random() < 0.2
        x, y = (r.uniform(0, W), r.uniform(0, H)) if stray else (min(W, max(0, r.gauss(cx, 6))), min(H, max(0, r.gauss(cy, 6))))
        lv = r.randrange(levels) if stray else lv
        hard = r.random() < 0.1
        P["locations"].append({"id": f"at-{k}", "x": round(x, 2), "y": round(y, 2), "z": 5.0 * lv + 1, "level": f"level-{lv}", **({"access_factor": 1.5} if hard else {})})
        kind, minutes = r.choices(KINDS, [5, 6, 2, 3])[0]
        own = r.random() < 0.15
        pr = r.choices([1, 2, 3, 4], [1, 3, 5, 3])[0]
        P["jobs"].append({"id": f"{name}:{k:04d}", "number": k, "title": f"{kind} {k}", "kind": kind, "team": f"team-{r.randrange(teams)}", "location": f"at-{k}",
                          "zone": f"zone-{int(x / W * zones * 0.999)}", "work_minutes": float(r.choice([5, 25, 60, 90]) if own else minutes), "work_basis": "issue" if own else "standard", "priority": pr, "value": float(VALUE[pr])})
    for t in range(teams):
        for k in range(people):
            P["slots"].append({"id": f"team-{t}-{k + 1}", "label": f"Team {t}, {k + 1}", "teams": [f"team-{t}"], "start": "gate", "end": "gate", "from_minute": 0.0, "to_minute": hours * 60.0, **({"balance_group": f"team-{t}"} if people > 1 else {})})
    if change:
        change(P, r)
    P["id"] = "XDP-" + hashlib.sha256(json.dumps({**P, "id": "", "made": ""}, sort_keys=True).encode()).hexdigest()[:16]
    return P


def every_rule(P, r):
    """Windows, skills, a fixed slot, must-do jobs, waiting for each other, a limit of jobs, another pace, a matrix with a closed way."""
    J, S = P["jobs"], P["slots"]
    for j in r.sample(J, 8):
        j["skills"] = ["height"]
    for s in S:
        if s["id"].endswith("-1"):
            s["skills"] = ["height"]
    for j in r.sample(J, 6):
        j["latest"] = float(r.choice([120, 180, 240]))
    for j in r.sample(J, 6):
        if "latest" not in j:
            j["earliest"] = float(r.choice([60, 120]))
    for j in r.sample(J, 12):
        j["due"] = float(r.choice([-600, 60, 120, 240]))
    for j in r.sample([j for j in J if "latest" not in j and "skills" not in j], 4):
        j["fixed_slot"] = r.choice([s["id"] for s in S if j["team"] in s["teams"]])
    for j in r.sample([j for j in J if "latest" not in j], 3):
        j["mandatory"] = True
    plain = [j for j in J if "latest" not in j and "earliest" not in j]
    for a, b in ((0, 1), (2, 3), (3, 4)):
        plain[b]["after"] = [plain[a]["id"]]
    S[1]["max_jobs"] = 6
    S[2]["walk_speed"] = 0.7
    S[3]["from_minute"] = 60.0
    # the distances as a table: 2 places cannot be reached from the gate directly
    from reference import metres_table
    m = metres_table(P)
    m[0, 5] = m[5, 0] = m[0, 9] = m[9, 0] = -1
    P["travel"] = {"method": "matrix", "walk_speed": 1.0, "matrix": [{"from_location": l["id"], "metres": [round(float(x), 1) for x in row]} for l, row in zip(P["locations"], m)]}


def zones_mode(P, r):
    """One slot for each zone and team, and one zone in a walk."""
    P["mode"] = "zones"
    P["rules"]["one_zone_per_slot"] = True
    P["slots"] = [{"id": f"{t['id']}-{z['id']}", "label": f"{t['label']}, {z['label']}", "teams": [t["id"]], "zones": [z["id"]], "start": "gate", "end": "gate", "from_minute": 0.0, "to_minute": 240.0} for t in P["teams"] for z in P["zones"]]


T = lambda goal, tier=None, weight=None: {"goal": goal, **({"tier": tier} if tier else {}), **({"weight": weight} if weight is not None else {})}
BEST = [T("unserved_value", 1), T("walk_minutes", 2, 1.0), T("imbalance_minutes", 2, 0.25)]
ALL = {
    "tiny": lambda n: problem(n, 8, 1, 2, 4, seed=5, order="free", seconds=10, levels=2),
    "tight": lambda n: problem(n, 60, 2, 3, 3, seed=2, angle=20.0),
    "best-plan": lambda n: problem(n, 120, 3, 4, 4, seed=3, terms=BEST, approach="tiers"),
    "zones": lambda n: problem(n, 80, 2, 1, 4, seed=4, order="bands", change=zones_mode, terms=[T("unserved_value", 1), T("walk_minutes", 2)], approach="tiers"),
    "every-rule": lambda n: problem(n, 40, 2, 3, 5, seed=6, change=every_rule, terms=[T("unserved_value", 1), T("walk_minutes"), T("imbalance_minutes"), T("late_minutes")]),
    "many-goals": lambda n: problem(n, 60, 2, 3, 5, seed=7, order="free", terms=[T("unserved_value", 1), T("walk_minutes"), T("imbalance_minutes"), T("longest_minutes"), T("zone_changes"), T("value_delay")]),
    "large": lambda n: problem(n, 600, 5, 8, 4, seed=8, site=(300, 200), levels=5, seconds=120),
    "limit": lambda n: problem(n, 2000, 10, 20, 4, seed=9, site=(600, 400), levels=8, zones=20, seconds=300),
}


def exact_front(p):
    """The true front of `tiny`: every way to divide the jobs over its two slots, each slot walked the shortest way (dynamic programming over subsets)."""
    import numpy as np
    from interfaces import GOALS
    from reference import ReferenceEvaluator, compile_problem
    i = compile_problem(p)
    n, ev = len(i.job_ids), ReferenceEvaluator(i)
    m = lambda a, b: float(i.metres[a, b])
    best = {(1 << j, j): (m(i.start[0], i.loc[j]), [j]) for j in range(n)}
    for mask in range(1, 1 << n):
        for j in range(n):
            if (mask, j) in best:
                d, way = best[mask, j]
                for k in range(n):
                    if not mask >> k & 1:
                        c = (d + m(i.loc[j], i.loc[k]), way + [k])
                        if (mask | 1 << k, k) not in best or c[0] < best[mask | 1 << k, k][0]:
                            best[mask | 1 << k, k] = c
    way = lambda mask: min((best[mask, j][0] + m(i.loc[j], i.end[0]), best[mask, j][1]) for j in range(n) if (mask, j) in best)[1] if mask else []
    rows = []
    for mask in range(1 << n):
        g, broken = ev.score([way(mask), way((1 << n) - 1 - mask)])
        if not broken.any():
            rows.append(g)
    w, u = GOALS.index("walk_minutes"), GOALS.index("imbalance_minutes")
    front, low = [], np.inf
    for g in sorted(rows, key=lambda g: (round(g[w], 9), g[u])):
        if g[u] < low - 1e-9:
            front.append(g)
            low = g[u]
    return front


if __name__ == "__main__":
    (HERE / "bench").mkdir(exist_ok=True)
    for name in sys.argv[1:] or ALL:
        p = ALL[name](name)
        (HERE / "bench" / f"{name}.json").write_text(json.dumps(p, separators=(",", ":")) + "\n", "utf8")
        print(name, len(p["jobs"]), "jobs", len(p["slots"]), "slots", sum(j["work_minutes"] for j in p["jobs"]), "minutes of work,", sum(s["to_minute"] - s["from_minute"] for s in p["slots"]), "minutes of people")
