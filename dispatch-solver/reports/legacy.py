"""The plan against the way it is often done without one: a dispatcher hands out 1 or 2 priority items at a time.

    python reports/legacy.py site.json ... [--crew site.json] [--days 1000]      writes reports/legacy.json; about 10 minutes on 4 cores

Everything is worked out for each of the FINDS (minutes to find the thing to inspect, once at the place) with each of the SPEEDS
(metres a second), so that the page can change both. The routes are made again for every pair.
--crew: also with 1, 2, 3 ... people for this problem, in the normal shift and with as much time as it takes.

Every simulated day has its own work times (standard minutes x a random factor, mean 1, standard deviation 25%), finding times
(the same, standard deviation 50%) and its own order in which requests of equal priority came in. All ways of working get the same days, people, jobs and walkways.

plan      the recommended plan of the solver, made with its finding time in it, followed in its order; who runs late leaves out smaller jobs that would push a
          hold point out of the shift
grid      the same, but the site is cut into one rectangle for each person first, and each plans inside their own (--grid 1)
blind     the same plan, followed in its order whatever the day brings
radio     no plan, a careful dispatcher: 1 or 2 items by radio, highest priority first, no thought of the way; an appointment is
          given out when it is nearly time (15 minutes and the finding time ahead)
paper     no plan, on paper: the same, but everybody comes back to the gate for the next items, and an appointment is handed out
          as soon as it is on top of the pile
Finding can be done before the time of an appointment. In all of them nobody starts a job that would, by its standard time and the usual finding time, end after its window or after the shift."""
import argparse
import json
import math
import os
import pathlib
import random
import statistics as st
import subprocess
import sys
import tempfile
import time
from multiprocessing import Pool

ROOT = pathlib.Path(__file__).resolve().parent.parent
CV, FIND_CV, EARLY = 0.25, 0.5, 15.0
FINDS, SPEEDS = [0, 1, 2, 3, 5, 10, 15, 20, 25, 30], [0.5, 0.75, 1, 1.25, 1.5]
START = {"plan": 1, "radio": 10, "paper": 10}  # where the sliders of the page begin; the grid has the map too
WAYS, SECONDS = ["plan", "blind", "grid", "radio", "paper"], 1.3  # on one core; 0.5 s on four finds the best known plans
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
            ripe = j.get("earliest", 0.0) - EARLY - site.find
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


def solve(p, find, grid=False, done=False):
    """The recommended plan with the finding time in it. For the solver finding is work that may start before the appointment does,
    so neither the solver nor the file format has to know about it. `done`: everything, as early as possible."""
    q = json.loads(json.dumps(p))
    for j in q["jobs"]:
        j["work_minutes"] += find
        if "earliest" in j:
            j["earliest"] = max(0.0, j["earliest"] - find)
    if done:
        q["goals"].update(approach="tiers", terms=[{"goal": g, "tier": k + 1} for k, g in enumerate(("unserved_value", "longest_minutes", "walk_minutes"))])
    with tempfile.TemporaryDirectory() as d:
        a, b, c = (os.path.join(d, x) for x in "abc")
        for _ in range(2):
            pathlib.Path(a).write_text(json.dumps(q))
            subprocess.run([ROOT / "core/target/release/dispatch-solver", a, b, "--seconds", str(SECONDS), "--workers", "1", "--grid", str(int(grid)), "--stats", c], check=True, stderr=subprocess.DEVNULL)
            s = json.loads(pathlib.Path(b).read_text())
            if s["outcome"] == "solved":
                break
            for j in q["jobs"]:  # not every hold point fits: then as many as possible, by their value
                j.pop("mandatory", None)
        areas = json.loads(pathlib.Path(c).read_text())["areas"]
    return next(x for x in s["plans"] if x["id"] == s.get("recommended", x["id"])), areas


def simulate(p, plans, days, find, ways=WAYS):
    site = Site(p, find)
    out = {how: [] for how in ways}
    sd, sf = (math.sqrt(math.log(1 + c * c)) for c in (CV, FIND_CV))
    for d in range(days):
        r = random.Random(f"{p['id']}-{d}")
        day = {"factor": {k: r.lognormvariate(-sd * sd / 2, sd) for k in site.jobs}, "came": {k: r.random() for k in site.jobs}, "hunt": {k: r.lognormvariate(-sf * sf / 2, sf) for k in site.jobs}}
        for how in ways:
            if how in ("radio", "paper"):
                people = dispatch(site, day, random.Random(f"{p['id']}-{d}-items"), how == "paper")
            else:
                people = follow(site, plans["grid" if how == "grid" else "plan"], day, how == "blind")
            out[how].append(measure(site, people))
    return {how: {m: [x[m] for x in v] for m in METRICS} for how, v in out.items()}


def together(runs):
    t = {how: {m: [sum(x) for x in zip(*(r[how][m] for r in runs))] for m in METRICS} for how in runs[0]}
    for how in t:  # these do not add up
        t[how]["distance_per_job_m"] = [a / max(b, 1) for a, b in zip(t[how]["distance_m"], t[how]["jobs_done"])]
        for m in ("waited_longest_min", "uneven_min", "wall_min"):
            t[how][m] = [max(x) for x in zip(*(r[how][m] for r in runs))]
    return t


def crew(p, n, to=None):
    q = json.loads(json.dumps(p))
    q["slots"] = q["slots"][:n]
    for z in q["slots"]:
        z["to_minute"] = float(to or z["to_minute"])
    return q


CREW = ["wall_min", "productive_pct", "finding_min", "walking_min", "idle_min", "jobs_done", "hold_points_left"]
brief = lambda v: [round(st.mean(v), 2), round(st.stdev(v), 2)]
name = lambda p: p["title"].split(". ")[-1]


def one(task):
    """Everything for one finding time and one walking speed."""
    find, speed, problems, team, days = task
    for p in [*problems, *([team] if team else [])]:
        p["travel"]["walk_speed"] = speed
    res, out, kept, maps = {}, {"phases": {}, "crew": {}}, {}, {}
    for p in problems:
        plans = {"plan": solve(p, find)[0], "grid": solve(p, find, True)[0]}
        res[name(p)] = simulate(p, plans, days, find)
        kept[p["id"]] = plans
    res["All five together"] = together(list(res.values()))
    out["phases"] = {n: {how: [x for m in METRICS for x in brief(v[m])] for how, v in r.items()} for n, r in res.items()}
    ways = [w for w in WAYS if w != "blind"]
    for n in range(1, len(team["slots"]) + 1) if team else []:
        for kind in ("until_done", "one_shift"):
            q = crew(team, n, 100000 if kind == "until_done" else None)
            full = kind == "one_shift" and n == len(team["slots"]) and team["id"] in kept
            plans = kept[team["id"]] if full else {"plan": solve(q, find, False, kind == "until_done")[0]}
            if not full:
                plans["grid"], areas = solve(q, find, True, kind == "until_done") if n > 1 else (plans["plan"], [])
                if kind == "until_done" and find == START["plan"] and speed == 1:
                    maps[n] = {"areas": [a["rect"] for a in areas], "jobs": [[s["job"] for s in r["stops"]] for r in plans["grid"]["routes"]], "slots": [r["slot"] for r in plans["grid"]["routes"]], "order": [a["slot"] for a in areas]}
            r = simulate(q, plans, days // 2, find, ways)
            shift = q["slots"][0]["to_minute"] - q["slots"][0]["from_minute"]
            for how in ways:
                v = r[how]
                wall = v["wall_min"] if kind == "until_done" else [shift] * len(v["wall_min"])
                v["wall_min"] = wall
                v["productive_pct"] = [100 * a / (n * b) for a, b in zip(v["inspecting_min"], wall)]
                v["idle_min"] = [n * b - v["inspecting_min"][k] - v["finding_min"][k] - v["walking_min"][k] for k, b in enumerate(wall)]
                out["crew"].setdefault(kind, {}).setdefault(how, {})[n] = [x for m in CREW for x in brief(v[m])]
    return f"{find:g}|{speed:g}", out, maps


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("problems", type=pathlib.Path, nargs="+")
    args.add_argument("--crew", type=pathlib.Path)
    args.add_argument("--days", type=int, default=1000)
    args = args.parse_args()
    began = time.time()
    problems, team, totals = [json.loads(x.read_text()) for x in args.problems], args.crew and json.loads(args.crew.read_text()), {}
    for p in problems:
        shift = [z["to_minute"] - z["from_minute"] for z in p["slots"]]
        totals[name(p)] = {"people": len(shift), "shift_min": sum(shift), "one_shift_min": max(shift), "jobs": len(p["jobs"]), "hold_points": sum(j.get("mandatory", False) for j in p["jobs"])}
    totals["All five together"] = {k: (max if k == "one_shift_min" else sum)(x[k] for x in totals.values()) for k in ("people", "shift_min", "one_shift_min", "jobs", "hold_points")}
    grid, maps = {}, {}
    with Pool(os.cpu_count()) as pool:
        for k, (key, out, m) in enumerate(pool.imap_unordered(one, [(f, v, problems, team, args.days) for f in FINDS for v in SPEEDS])):
            grid[key] = out
            maps.update(m)
            print(f"{k + 1} of {len(FINDS) * len(SPEEDS)}, {time.time() - began:.0f} s", flush=True)
    if team:
        at = {x["id"]: [x["x"], x["y"]] for x in team["locations"]}
        place = {j["id"]: at[j["location"]] for j in team["jobs"]}
        for m in maps.values():
            m["jobs"] = {s: [place[j] for j in js] for s, js in zip(m.pop("slots"), m["jobs"])}
            m["jobs"] = [m["jobs"].get(s, []) for s in m["order"]]
    (ROOT / "reports/legacy.json").write_text(json.dumps({"days": args.days, "cv": CV, "find_cv": FIND_CV, "start": START, "finds": FINDS, "speeds": SPEEDS, "metrics": METRICS, "crew_metrics": CREW, "crew_title": team and name(team), "totals": totals, "maps": maps, "grid": grid}))
