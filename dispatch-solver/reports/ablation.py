"""What does each part bring? Every variant switches ONE part off; same problems, seeds and time.  python reports/ablation.py [seconds] [seeds]

One core for each run, so the cores a run gets do not depend on the others."""
import json
import sys

sys.path.insert(0, __file__.rsplit("/", 2)[0] + "/tune")
import numpy as np  # noqa: E402
from metrics import ROOT, SCORES, hv, terms  # noqa: E402
from run import batch, loss, tier_values  # noqa: E402

VARIANTS = {
    "everything on": {},
    "no local search": {"ls_iters": 1, "kids": 200, "pop": 100},  # many children instead of long ones, as a plain NSGA would
    "no splitting": {"split": 0},
    "no crossover": {"crossover": 0},
    "no selection from the archive": {"p_archive": 0},
    "no Chebyshev direction": {"chebyshev": 0},
    "no exploring children": {"explore": 0},
    "settings before tuning": {**json.loads((ROOT / "tune/defaults_before.json").read_text()), "explore": 0},
    "no annealing": {"t0": 1e-9, "t1": 1e-9},
    "one long search, no population": {"pop": 2, "kids": 1, "crossover": 0},
    "NSGA-II everywhere": {"nsga": 2},
    "NSGA-III everywhere": {"nsga": 3},
}
NAMES = ["plant", "tight", "best-plan", "every-rule", "many-goals", "large", "limit"]
sec, count = float(sys.argv[1]) if len(sys.argv) > 1 else 10, int(sys.argv[2]) if len(sys.argv) > 2 else 9
bench = json.loads((ROOT / "reports/bench.json").read_text())
best = {}
for n in NAMES:  # the best of all full-length runs
    p = json.loads((ROOT / f"kit/bench/{n}.json").read_text())
    tiers, free = terms(p)
    fronts = [r["front"] for r in bench if r["problem"] == n]
    low = min(tier_values(f, tiers) for f in fronts)
    best[n] = {"tiers": low}
    if free:
        box = SCORES[n]["hypervolume_box"]
        best[n] |= {"box": box, "hv": max(hv(f, free, np.array(box, float)) for f in fronts if abs(tier_values(f, tiers)[0] - low[0]) < 1e-3)}
path = lambda n: ROOT / f"kit/bench/{n}.json"
OUT = ROOT / "reports/ablation.json"
out = json.loads(OUT.read_text()) if OUT.exists() else {v: {n: [] for n in NAMES} for v in VARIANTS}
# seed by seed and all variants side by side, so a slow spell of the machine hits every variant alike
for s in range(1, count + 1):
    todo = [(v, n) for n in NAMES for v in VARIANTS if len(out[v][n]) < s and (n != "limit" or s <= 3)]
    for (v, n), r in zip(todo, batch([(path(n), sec, s, 1, VARIANTS[v]) for v, n in todo])):
        out[v][n].append(loss(path(n), r["front"], best[n]))
    OUT.write_text(json.dumps(out, indent=1))
    print("seed", s, flush=True)
for v in VARIANTS:
    print(f"{v:32}" + " ".join(f"{np.mean(out[v][n]):8.2f}" for n in NAMES))
