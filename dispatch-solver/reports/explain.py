"""Explains the trade-offs of ONE problem in plain words (Markdown on standard output).

    python reports/explain.py problem.json [--seconds N]

Solves the problem, then says what each offered plan costs and gains against the next, and where giving more stops paying."""
import argparse
import json
import subprocess
import sys
import tempfile

sys.path.insert(0, __file__.rsplit("/", 2)[0] + "/tune")
import numpy as np  # noqa: E402
from metrics import SOLVER, terms  # noqa: E402
from interfaces import GOALS  # noqa: E402

WORDS = {"unserved_value": "value left undone", "late_minutes": "minutes late", "longest_minutes": "minutes in the longest walk", "walk_minutes": "minutes of walking", "imbalance_minutes": "minutes of unevenness",
         "zone_changes": "zone changes", "slots_used": "people used", "value_delay": "value x minutes of delay"}
a = argparse.ArgumentParser()
a.add_argument("problem")
a.add_argument("--seconds", default="10")
o = a.parse_args()
problem = json.load(open(o.problem))
with tempfile.TemporaryDirectory() as d:
    subprocess.run([SOLVER, o.problem, f"{d}/s", "--seconds", o.seconds, "--stats", f"{d}/t"], check=True, stderr=subprocess.DEVNULL)
    sol, stats = json.load(open(f"{d}/s")), json.load(open(f"{d}/t"))
print(f"# {problem.get('title', problem['id'])}\n")
if sol["outcome"] != "solved":
    sys.exit(print(f"**{sol['outcome']}**: {sol.get('message', '')}") or 0)
tiers, free = terms(problem)
plans = [{g["goal"]: g["value"] for g in p["goals"]} for p in sol["plans"]]
jobs, left = len(problem["jobs"]), len(sol["plans"][0].get("unassigned", []))
settled = ", ".join(f"{plans[0][GOALS[c]]:g} {WORDS[GOALS[c]]}" for t in tiers for c, _ in t)
print(f"{jobs - left} of {jobs} jobs are done. Settled first, and the same in every plan: **{settled}**.\n")
if not free:
    sys.exit(0)
names = [GOALS[c] for c in free]
print("| Plan | " + " | ".join(WORDS[n] for n in names) + " |\n|---|" + "---:|" * len(names))
for p, v in zip(sol["plans"], plans):
    star = " **(recommended)**" if p["id"] == sol["recommended"] and "recommended" not in p["label"] else ""
    print(f"| {p['label']}{star} | " + " | ".join(f"{v[n]:,.1f}" for n in names) + " |")
front = np.array(stats["front"])[:, free]
print(f"\nThe search kept {len(front)} plans on the front; these are the ones offered.\n")
if len(plans) > 1:
    print("## What a step costs\n")
    for a_, b_, p, q in zip(plans, plans[1:], sol["plans"], sol["plans"][1:]):
        up = [(n, b_[n] - a_[n]) for n in names if b_[n] > a_[n] + 0.05]
        down = [(n, a_[n] - b_[n]) for n in names if b_[n] < a_[n] - 0.05]
        line = f"- **{p['id']} to {q['id']}**: " + ", ".join(f"{x:,.1f} more {WORDS[n]}" for n, x in up) + " buys " + ", ".join(f"{x:,.1f} fewer {WORDS[n]}" for n, x in down)
        if len(up) == len(down) == 1:
            line += f". Each minute given brings {down[0][1] / up[0][1]:,.1f} back"
        print(line + ".")
if len(free) == 2:
    f = front[np.argsort(front[:, 0])]
    x = (f - f.min(0)) / np.maximum(np.ptp(f, axis=0), 1e-9)
    k = int(np.argmin(x.sum(1)))
    print(f"\nThe bend of the front is near {f[k, 0]:.1f} {WORDS[names[0]]} and {f[k, 1]:.1f} {WORDS[names[1]]}: before it a little of the first buys much of the second, after it hardly any.")
elif len(front) > 3:
    r = np.corrcoef(np.argsort(np.argsort(front, axis=0), axis=0).T)
    pairs = sorted((r[i, j], names[i], names[j]) for i in range(len(names)) for j in range(i))
    print("\n## Which goals fight\n\nRank correlation over the whole front: below 0 they fight, above 0 they go together.\n")
    for c, m, n in (pairs[:3] + pairs[-2:] if len(pairs) > 5 else pairs):
        print(f"- {WORDS[m]} and {WORDS[n]}: {c:+.2f}")
