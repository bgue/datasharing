"""Is the reference solver right? Two methods that share only the kit's scorer and the last filter must agree, and both must find the front the kit knows."""
import json
import pathlib
import sys

import numpy as np
import pytest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from refsolver import brute, exact  # noqa: E402
from refsolver.small import small  # noqa: E402
from interfaces import GOALS  # noqa: E402
from reference import compile_problem, load  # noqa: E402


def values(inst, goals):
    cols = sorted({c for t in inst.goals.settled for c, _ in t} | set(inst.goals.free))
    if not inst.goals.free:
        return np.array([[sum(w * g[c] for c, w in t) for t in inst.goals.settled] for g in goals])
    g = goals[:, cols]
    return g[np.lexsort(np.round(g, 5).T)] if len(g) else g


@pytest.mark.parametrize("seed", range(300))
def test_two_exact_methods_agree(seed):
    inst = compile_problem(small(seed, after=False))
    a, b = values(inst, brute.solve(inst)[1]), values(inst, exact.solve(inst)[1])
    assert a.shape == b.shape and np.allclose(a, b, atol=1e-5), (a, b)


def test_known_front_of_tiny():
    inst = compile_problem(load(str(ROOT / "kit/bench/tiny.json")))
    want = [[p[g] for g in ("walk_minutes", "imbalance_minutes")] for p in json.loads((ROOT / "kit/bench/scores.json").read_text())["tiny"]["exact_front"]]
    got = exact.solve(inst)[1][:, [GOALS.index("walk_minutes"), GOALS.index("imbalance_minutes")]]
    assert np.allclose(sorted(map(tuple, got)), sorted(map(tuple, want)), atol=2e-3)
