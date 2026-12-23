"""What does each part bring? Every variant switches ONE part off; same problems, seeds and time.  python reports/ablation.py [seconds]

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
sec, seeds = float(sys.argv[1]) if len(sys.argv) > 1 else 10, (1, 2, 3)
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
out = json.loads((ROOT / "reports/ablation.json").read_text()) if (ROOT / "reports/ablation.json").exists() else {}
for v, cfg in VARIANTS.items():
    if v in out:
        continue
    runs = iter(batch([(path(n), sec, s, 1, cfg) for n in NAMES for s in seeds]))
    out[v] = {n: [loss(path(n), next(runs)["front"], best[n]) for _ in seeds] for n in NAMES}
    print(f"{v:32}" + " ".join(f"{np.mean(out[v][n]):8.2f}" for n in NAMES) + f"   mean {np.mean(list(out[v].values())):.2f}", flush=True)
    (ROOT / "reports/ablation.json").write_text(json.dumps(out, indent=1))
