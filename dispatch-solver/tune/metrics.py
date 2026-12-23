"""Numbers to judge a run by, from the --stats file of the solver."""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "kit"))
sys.path.insert(0, str(ROOT))
import numpy as np  # noqa: E402
from check import hypervolume  # noqa: E402
from interfaces import GOALS  # noqa: E402

SOLVER = str(ROOT / "core/target/release/dispatch-solver")
SCORES = json.loads((ROOT / "kit/bench/scores.json").read_text())


def terms(problem):
    pareto = problem["goals"]["approach"] == "pareto"
    t = [(GOALS.index(x["goal"]), x.get("tier", None if pareto else 1), x.get("weight", 1.0)) for x in problem["goals"]["terms"]]
    tiers = [[(c, w) for c, n, w in t if n == k] for k in sorted({n for _, n, _ in t if n})]
    return tiers, [c for c, n, _ in t if n is None]


def hv(rows, free, box):
    p = np.array(rows)[:, free]
    p = p[np.lexsort(p.T[::-1])]
    if len(free) == 2:  # fast way for long fronts
        p = p[(p < box).all(axis=1)]
        area, low = 0.0, box[1]
        for x, y in p:
            if y < low:
                area += (box[0] - x) * (low - y)
                low = y
        return area / (box[0] * box[1])
    if len(free) > 3 and len(p) > 40:  # sampled: the same points every time
        u = np.random.default_rng(0).random((40000, len(free))) * box
        hit = np.zeros(len(u), bool)
        for q in p:
            hit |= (q <= u).all(axis=1)
        return float(hit.mean())
    return hypervolume(p, np.array(box, float))
