"""The plan against the way it is often done without one: a dispatcher hands out 1 or 2 priority items at a time.

    python reports/legacy.py [days] problem.json solution.json [problem.json solution.json ...]      writes reports/legacy.json

Every simulated day has its own work times (standard minutes x a random factor, mean 1, standard deviation 25%) and its own
order in which requests of equal priority came in. All ways of working get the same days, people, jobs and walkways.

plan      the recommended plan of the solver, followed in its order; who runs late leaves out smaller jobs that would push a
          hold point out of the shift
blind     the same plan, followed in its order whatever the day brings
radio     no plan, a careful dispatcher: 1 or 2 items by radio, highest priority first, no thought of the way; an appointment is
          given out when it is nearly time (15 minutes)
paper     no plan, on paper: the same, but everybody comes back to the gate for the next items, and an appointment is handed out
          as soon as it is on top of the pile
In all of them nobody starts a job that would, by its standard time, end after its window or after the shift."""
import json
import math
import pathlib
import random
import statistics as st
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
CV, EARLY = 0.25, 15.0
METRICS = ["inspecting_min", "idle_min", "unused_min", "waiting_min", "waited_longest_min", "walking_min", "distance_m", "distance_per_job_m", "jobs_done", "jobs_left", "hold_points_left", "uneven_min", "overtime_min"]


class Site:
    def __init__(self, p):
        self.at = {r["from_location"]: k for k, r in enumerate(p["travel"]["matrix"])}
        self.m = [r["metres"] for r in p["travel"]["matrix"]]
        self.speed = p["travel"]["walk_speed"] * 60
        self.jobs = {j["id"]: j for j in p["jobs"]}
        self.slots = p["slots"]

    def metres(self, a, b):
        return self.m[self.at[a]][self.at[b]]


class Person:
    def __init__(self, site, slot):
        self.site, self.z, self.t, self.here = site, slot, slot["from_minute"], slot["start"]
        self.metres = self.wait = self.longest = self.work = 0.0
        self.done = []

    def go(self, place):
        d = self.site.metres(self.here, place)
        self.metres += d
        self.t += d / self.site.speed
        self.here = place

    def can(self, j, begin=None):
        """Would it end in time, by the standard minutes?"""
        s = self.site
        t = self.t + s.metres(self.here, j["location"]) / s.speed if begin is None else begin
        end = max(t, j.get("earliest", 0.0)) + j["work_minutes"]
        return end <= j.get("latest", 1e9) + 1e-6 and end + s.metres(j["location"], self.z["end"]) / s.speed <= self.z["to_minute"] + 1e-6

    def idle(self, until):
        w = max(0.0, until - self.t)
        self.wait += w
        self.longest = max(self.longest, w)
        self.t += w

    def do(self, j, factor):
        if not self.can(j):
            return False
        self.go(j["location"])
        self.idle(j.get("earliest", 0.0))
        self.t += j["work_minutes"] * factor
        self.work += j["work_minutes"] * factor
        self.done.append(j["id"])
        return True


def fits(w, jobs):
    """Would these all end in time, one after the other, by the standard minutes?"""
    t, here, s = w.t, w.here, w.site
    for j in jobs:
        t = max(t + s.metres(here, j["location"]) / s.speed, j.get("earliest", 0.0)) + j["work_minutes"]
        here = j["location"]
        if t > j.get("latest", 1e9) + 1e-6:
            return False
    return t + s.metres(here, w.z["end"]) / s.speed <= w.z["to_minute"] + 1e-6


def follow(site, plan, day, blind):
    people = {z["id"]: Person(site, z) for z in site.slots}
    for r in plan["routes"]:
        w, jobs = people[r["slot"]], [site.jobs[q["job"]] for q in r["stops"]]
        for k, j in enumerate(jobs):
            holds = [x for x in jobs[k + 1:] if x.get("mandatory")]
            if blind or j.get("mandatory") or not holds or fits(w, [j, *holds]) or not fits(w, holds):
                w.do(j, day["factor"][j["id"]])
    return list(people.values())


def dispatch(site, day, r, paper):
    people = [Person(site, z) for z in site.slots]
    pile = sorted(site.jobs.values(), key=lambda j: (j["priority"], day["came"][j["id"]]))
    busy = list(people)
    while busy:
        w = min(busy, key=lambda x: x.t)
        if paper and w.here != w.z["start"]:
            w.go(w.z["start"])
        given, later, size = [], None, r.choice((1, 2))
        for j in pile:
            if len(given) == size:
                break
            if not set(j.get("skills", [])) <= set(w.z.get("skills", [])) or not w.can(j):
                continue
            ripe = j.get("earliest", 0.0) - EARLY
            if not paper and w.t + site.metres(w.here, j["location"]) / site.speed < ripe:
                later = min(later or 1e9, ripe)
                continue
            given.append(j)
        if not given:
            if later is None:
                busy.remove(w)
            else:
                w.idle(max(later, w.t + 1))  # nothing but an appointment left: stand by for it
            continue
        for j in given:
            if w.do(j, day["factor"][j["id"]]):
                pile.remove(j)
    return people


def measure(site, people):
    for w in people:
        if w.done:
            w.go(w.z["end"])
    n = sum(len(w.done) for w in people)
    done = {j for w in people for j in w.done}
    busy = [w.metres / site.speed + w.work for w in people]
    m = sum(w.metres for w in people)
    return dict(zip(METRICS, [sum(w.work for w in people), sum(w.wait + max(0.0, w.z["to_minute"] - w.t) for w in people), sum(max(0.0, w.z["to_minute"] - w.t) for w in people), sum(w.wait for w in people), max(w.longest for w in people), m / site.speed, m, m / max(n, 1), n, len(site.jobs) - n,
                              sum(j.get("mandatory", False) for k, j in site.jobs.items() if k not in done), max(busy) - min(busy), sum(max(0.0, w.t - w.z["to_minute"]) for w in people)]))


def simulate(p, s, days):
    site, plan = Site(p), next(x for x in s["plans"] if x["id"] == s["recommended"])
    out = {"plan": [], "blind": [], "radio": [], "paper": []}
    sd = math.sqrt(math.log(1 + CV * CV))
    for d in range(days):
        r = random.Random(f"{p['id']}-{d}")
        day = {"factor": {k: r.lognormvariate(-sd * sd / 2, sd) for k in site.jobs}, "came": {k: r.random() for k in site.jobs}}
        for how in ("plan", "blind"):
            out[how].append(measure(site, follow(site, plan, day, how == "blind")))
        for how in ("radio", "paper"):
            out[how].append(measure(site, dispatch(site, day, random.Random(f"{p['id']}-{d}-items"), how == "paper")))
    return out


if __name__ == "__main__":
    args = sys.argv[1:]
    days = int(args.pop(0)) if args[0].isdigit() else 500
    res, totals = {}, {}
    for a, b in zip(args[::2], args[1::2]):
        p, s = json.load(open(a)), json.load(open(b))
        name = p["title"].split(". ")[-1]
        runs = simulate(p, s, days)
        shift = [z["to_minute"] - z["from_minute"] for z in p["slots"]]
        totals[name] = {"people": len(shift), "shift_min": sum(shift), "one_shift_min": max(shift), "jobs": len(p["jobs"]), "hold_points": sum(j.get("mandatory", False) for j in p["jobs"])}
        res[name] = {how: {m: [x[m] for x in v] for m in METRICS} for how, v in runs.items()}
    res["All five together"] = {how: {m: [sum(x) for x in zip(*(r[how][m] for r in res.values()))] for m in METRICS} for how in ("plan", "blind", "radio", "paper")}
    totals["All five together"] = {k: (max if k == "one_shift_min" else sum)(x[k] for x in totals.values()) for k in ("people", "shift_min", "one_shift_min", "jobs", "hold_points")}
    t = res["All five together"]
    for how in t:  # these do not add up
        t[how]["distance_per_job_m"] = [a / b for a, b in zip(t[how]["distance_m"], t[how]["jobs_done"])]
        for m in ("waited_longest_min", "uneven_min"):
            t[how][m] = [max(x) for x in zip(*(r[how][m] for k, r in res.items() if k != "All five together"))]
    out = {n: {how: {m: {"mean": st.mean(v), "sd": st.stdev(v), "variance": st.variance(v), "p5": sorted(v)[len(v) // 20], "p95": sorted(v)[-len(v) // 20 - 1]} for m, v in ms.items()} for how, ms in r.items()} for n, r in res.items()}
    (ROOT / "reports/legacy.json").write_text(json.dumps({"days": days, "cv": CV, "totals": totals, "phases": out}, indent=1))
    for n, r in out.items():
        print(f"\n{n}\n{'':22}" + "".join(f"{h + ' mean':>14}{'variance':>12}" for h in r))
        for m in METRICS:
            print(f"{m:22}" + "".join(f"{r[h][m]['mean']:14.1f}{r[h][m]['variance']:12.1f}" for h in r))
