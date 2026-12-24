"""The plan against the way it is often done without one: a dispatcher hands out 1 or 2 priority items at a time.

    python reports/legacy.py [days] [--find plan=1,radio=2,paper=3] [--upto 10] [--seconds 5] problem.json [problem.json ...]

writes reports/legacy.json. --find sets the minutes it takes to find the thing to inspect once somebody is at the place, for each
way of working. Every whole number from 0 to --upto is worked out for all of them, so that the page can change it.

Every simulated day has its own work times (standard minutes x a random factor, mean 1, standard deviation 25%), finding times
(the same, standard deviation 50%) and its own order in which requests of equal priority came in. All ways of working get the same days, people, jobs and walkways.

plan      the recommended plan of the solver, made with its finding time in it, followed in its order; who runs late leaves out smaller jobs that would push a
          hold point out of the shift
blind     the same plan, followed in its order whatever the day brings
radio     no plan, a careful dispatcher: 1 or 2 items by radio, highest priority first, no thought of the way; an appointment is
          given out when it is nearly time (15 minutes)
paper     no plan, on paper: the same, but everybody comes back to the gate for the next items, and an appointment is handed out
          as soon as it is on top of the pile
Finding can be done before the time of an appointment. In all of them nobody starts a job that would, by its standard time and the usual finding time, end after its window or after the shift."""
import argparse
import json
import math
import pathlib
import random
import statistics as st
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
CV, FIND_CV, EARLY = 0.25, 0.5, 15.0
FIND = {"plan": 1.0, "radio": 2.0, "paper": 3.0}  # interactive map, talked in by radio, nothing; see the page for the source
METRICS = ["inspecting_min", "finding_min", "idle_min", "unused_min", "waiting_min", "waited_longest_min", "walking_min", "distance_m", "distance_per_job_m", "jobs_done", "jobs_left", "hold_points_left", "uneven_min", "overtime_min", "wall_min"]


class Site:
    def __init__(self, p, find):
        self.find = find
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
        self.metres = self.wait = self.longest = self.work = self.finding = 0.0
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
        end = max(t + s.find, j.get("earliest", 0.0)) + j["work_minutes"]
        return end <= j.get("latest", 1e9) + 1e-6 and end + s.metres(j["location"], self.z["end"]) / s.speed <= self.z["to_minute"] + 1e-6

    def idle(self, until):
        w = max(0.0, until - self.t)
        self.wait += w
        self.longest = max(self.longest, w)
        self.t += w

    def do(self, j, factor, hunt):
        if not self.can(j):
            return False
        self.go(j["location"])
        self.t += self.site.find * hunt
        self.finding += self.site.find * hunt
        self.idle(j.get("earliest", 0.0))
        self.t += j["work_minutes"] * factor
        self.work += j["work_minutes"] * factor
        self.done.append(j["id"])
        return True


def fits(w, jobs):
    """Would these all end in time, one after the other, by the standard minutes?"""
    t, here, s = w.t, w.here, w.site
    for j in jobs:
        t = max(t + s.metres(here, j["location"]) / s.speed + s.find, j.get("earliest", 0.0)) + j["work_minutes"]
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
                w.do(j, day["factor"][j["id"]], day["hunt"][j["id"]])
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
            if w.do(j, day["factor"][j["id"]], day["hunt"][j["id"]]):
                pile.remove(j)
    return people


def measure(site, people):
    for w in people:
        if w.done:
            w.go(w.z["end"])
    n = sum(len(w.done) for w in people)
    done = {j for w in people for j in w.done}
    busy = [w.metres / site.speed + w.work + w.finding for w in people]
    m = sum(w.metres for w in people)
    return dict(zip(METRICS, [sum(w.work for w in people), sum(w.finding for w in people), sum(w.wait + max(0.0, w.z["to_minute"] - w.t) for w in people), sum(max(0.0, w.z["to_minute"] - w.t) for w in people), sum(w.wait for w in people), max(w.longest for w in people), m / site.speed, m, m / max(n, 1), n, len(site.jobs) - n,
                              sum(j.get("mandatory", False) for k, j in site.jobs.items() if k not in done), max(busy) - min(busy), sum(max(0.0, w.t - w.z["to_minute"]) for w in people), max(w.t - w.z["from_minute"] for w in people)]))


def plan_for(path, p, find, seconds):
    """The recommended plan with the finding time in it. For the solver finding is work that may start before the appointment does,
    so neither the solver nor the file format has to know about it."""
    q = json.loads(json.dumps(p))
    for j in q["jobs"]:
        j["work_minutes"] += find
        if "earliest" in j:
            j["earliest"] = max(0.0, j["earliest"] - find)
    a, b = (ROOT / f"out/find/{path.stem}-{find:g}{x}.json" for x in ("", "-plan"))
    a.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(q)
    if not (a.exists() and b.exists() and a.read_text() == text):  # delete out/find after a change to the solver
        a.write_text(text)
        b.unlink(missing_ok=True)
        subprocess.run([ROOT / "core/target/release/dispatch-solver", a, b, "--seconds", str(seconds)], check=True, stderr=subprocess.DEVNULL)
    s = json.loads(b.read_text())
    return next(x for x in s["plans"] if x["id"] == s["recommended"])


def simulate(p, plan, days, find):
    site = Site(p, find)
    out = {"plan": [], "blind": [], "radio": [], "paper": []}
    sd, sf = (math.sqrt(math.log(1 + c * c)) for c in (CV, FIND_CV))
    for d in range(days):
        r = random.Random(f"{p['id']}-{d}")
        day = {"factor": {k: r.lognormvariate(-sd * sd / 2, sd) for k in site.jobs}, "came": {k: r.random() for k in site.jobs}, "hunt": {k: r.lognormvariate(-sf * sf / 2, sf) for k in site.jobs}}
        for how in ("plan", "blind"):
            out[how].append(measure(site, follow(site, plan, day, how == "blind")))
        for how in ("radio", "paper"):
            out[how].append(measure(site, dispatch(site, day, random.Random(f"{p['id']}-{d}-items"), how == "paper")))
    return {how: {m: [x[m] for x in v] for m in METRICS} for how, v in out.items()}


def together(runs):
    t = {how: {m: [sum(x) for x in zip(*(r[how][m] for r in runs))] for m in METRICS} for how in runs[0]}
    for how in t:  # these do not add up
        t[how]["distance_per_job_m"] = [a / b for a, b in zip(t[how]["distance_m"], t[how]["jobs_done"])]
        for m in ("waited_longest_min", "uneven_min", "wall_min"):
            t[how][m] = [max(x) for x in zip(*(r[how][m] for r in runs))]
    return t


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("days", type=int, nargs="?", default=500)
    args.add_argument("problems", type=pathlib.Path, nargs="+")
    args.add_argument("--find", default="", help="minutes to find the thing to inspect, for example plan=1,radio=2,paper=3")
    args.add_argument("--upto", type=int, default=10)
    args.add_argument("--seconds", type=float, default=5)
    args = args.parse_args()
    find = {**FIND, **{k: float(v) for k, v in (x.split("=") for x in args.find.split(",") if x)}}
    find = {k: find[k] for k in FIND}
    ALL, problems, totals = "All five together", [(x, json.loads(x.read_text())) for x in args.problems], {}
    name = lambda p: p["title"].split(". ")[-1]
    for _, p in problems:
        shift = [z["to_minute"] - z["from_minute"] for z in p["slots"]]
        totals[name(p)] = {"people": len(shift), "shift_min": sum(shift), "one_shift_min": max(shift), "jobs": len(p["jobs"]), "hold_points": sum(j.get("mandatory", False) for j in p["jobs"])}
    totals[ALL] = {k: (max if k == "one_shift_min" else sum)(x[k] for x in totals.values()) for k in ("people", "shift_min", "one_shift_min", "jobs", "hold_points")}
    out = {n: {how: {} for how in ("plan", "blind", "radio", "paper")} for n in totals}
    for f in sorted({float(x) for x in range(args.upto + 1)} | set(find.values())):
        res = {name(p): simulate(p, plan_for(path, p, f, args.seconds), args.days, f) for path, p in problems}
        res[ALL] = together(list(res.values()))
        for n, r in res.items():
            for how, ms in r.items():
                out[n][how][f"{f:g}"] = {m: [round(st.mean(v), 4), round(st.stdev(v), 4)] for m, v in ms.items()}
    (ROOT / "reports/legacy.json").write_text(json.dumps({"days": args.days, "cv": CV, "find_cv": FIND_CV, "find": find, "totals": totals, "phases": out}))
    print("mean and variance; minutes to find the thing:", find)
    for n, r in out.items():
        print(f"\n{n}\n{'':22}" + "".join(f"{h:>14}{'variance':>12}" for h in find))
        for m in METRICS:
            print(f"{m:22}" + "".join(f"{x[0]:14.1f}{x[1] ** 2:12.1f}" for x in (r[h][f"{find[h]:g}"][m] for h in find)))
