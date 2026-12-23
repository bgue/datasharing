"""Do tuned settings hold on problems they never saw? Old and new settings side by side on the `valid` problems, 3 seeds, one core each.

    python tune/validate.py seconds name=settings.json ...        writes tune/validation-<seconds>.json"""
import json
import sys

import numpy as np

from metrics import ROOT
from problems import files
from run import batch, best_known, loss

sec = float(sys.argv[1])
sets = {a.split("=")[0]: json.loads(open(a.split("=")[1]).read()) for a in sys.argv[2:]}
fs, best, seeds = files("valid"), best_known(), (1, 2, 3)
tasks = [(p, sec, s, 1, cfg) for cfg in sets.values() for p in fs.values() for s in seeds]
runs = iter(batch(tasks))
out = {name: {n: [loss(p, next(runs)["front"], best[n]) for _ in seeds] for n, p in fs.items()} for name in sets}
(ROOT / f"tune/validation-{sys.argv[1]}.json").write_text(json.dumps(out, indent=1))
print(f"{'':24}" + "".join(f"{s:>12}" for s in sets))
for n in fs:
    print(f"{n:24}" + "".join(f"{np.mean(out[s][n]):12.2f}" for s in sets))
print(f"{'mean':24}" + "".join(f"{np.mean(list(out[s].values())):12.2f}" for s in sets))
