"""How long people wait, why, and what it would cost not to.

    python reports/waiting.py problem.json solution.json [problem.json solution.json ...]

Waiting is time between arriving and starting. It is not a goal of the kit, so the solver neither sees nor avoids it.
For everyone who waits, all orders of THEIR OWN jobs are tried (exactly, by dynamic programming): the least walking for every amount of waiting."""
import json
import sys


def minutes(p):
    at = {r["from_location"]: k for k, r in enumerate(p["travel"].get("matrix", []))}
    speed = p["travel"]["walk_speed"] * 60
    if not at:
        sys.exit("waiting.py reads problems with a table of distances")
    return lambda a, b: p["travel"]["matrix"][at[a]]["metres"][at[b]] / speed


def orders(p, slot, jobs, walk):
    """All the best (walking, waiting) pairs for this person and these jobs."""
    J, n, start = [p["jobs_by_id"][j] for j in jobs], len(jobs), slot["from_minute"]
    layer = {(0, -1): [(0.0, 0.0)]}  # (jobs done, last one): pairs of walking and waiting; the clock follows from them
    work = [sum(J[k]["work_minutes"] for k in range(n) if m >> k & 1) for m in range(1 << n)]
    for _ in range(n):
        new = {}
        for (m, last), labels in layer.items():
            here = slot["start"] if last < 0 else J[last]["location"]
            for k in range(n):
                if m >> k & 1:
                    continue
                step = walk(here, J[k]["location"])
                for w, q in labels:
                    t = start + work[m] + w + q + step
                    wait = max(0.0, J[k].get("earliest", 0.0) - t)
                    if t + wait + J[k]["work_minutes"] <= J[k].get("latest", 1e9) + 1e-6:
                        new.setdefault((m | 1 << k, k), []).append((w + step, q + wait))
        layer = {s: thin(v) for s, v in new.items()}
    ends = [(w + (walk(J[k]["location"], slot["end"]) if slot.get("end") else 0), q) for (_, k), v in layer.items() for w, q in v]
    return thin([(w, q) for w, q in ends if start + work[-1] + w + q <= slot["to_minute"] + 1e-6])


def thin(v):
    out = []
    for w, q in sorted(v):
        if not out or q < out[-1][1] - 1e-9:
            out.append((w, q))
    return out


def study(p, s):
    p = {**p, "jobs_by_id": {j["id"]: j for j in p["jobs"]}}
    walk, slots, out = minutes(p), {z["id"]: z for z in p["slots"]}, []
    for plan in s["plans"]:
        people = []
        for r in plan["routes"]:
            waits = [(q["start"] - q["arrive"], q) for q in r["stops"] if q["start"] - q["arrive"] > 0.05]
            if waits:
                ids, z = [q["job"] for q in r["stops"]], slots[r["slot"]]
                way = [z["start"]] + [p["jobs_by_id"][j]["location"] for j in ids] + ([z["end"]] if z.get("end") else [])
                people.append({"who": z["label"], "waits": [(w, p["jobs_by_id"][q["job"]]["title"], q["arrive"], q["start"], [p["jobs_by_id"][j]["title"] for j in ids[:ids.index(q["job"])]]) for w, q in waits],
                               "walk": sum(walk(a, b) for a, b in zip(way, way[1:])), "wait": sum(w for w, _ in waits), "spare": z["to_minute"] - r["finish"], "orders": orders(p, z, ids, walk)})
        out.append({"plan": plan, "people": people, "total": sum(x["wait"] for x in people)})
    return out


if __name__ == "__main__":
    clock = lambda m: f"{7 + int(m) // 60:02d}:{int(m) % 60:02d}"
    for a, b in zip(sys.argv[1::2], sys.argv[2::2]):
        p, s = json.load(open(a)), json.load(open(b))
        print(f"\n# {p.get('title', p['id'])}\n")
        for o in study(p, s):
            star = o["plan"]["id"] == s["recommended"]
            print(f"- {o['plan']['label']}{' <- recommended' if star else ''}: {o['total']:.1f} min waiting")
            for x in o["people"] if star else []:
                for w, title, arrive, start, before in x["waits"]:
                    print(f"    {x['who']} arrives {clock(arrive)} at '{title}', which starts {clock(start)}: {w:.1f} min. Before it: {before}. Spare at the end of the shift: {x['spare']:.0f} min")
                print("    same jobs, other orders, (walking, waiting): now", (round(x["walk"], 1), round(x["wait"], 1)), "possible", [(round(w, 1), round(q, 1)) for w, q in x["orders"]])
