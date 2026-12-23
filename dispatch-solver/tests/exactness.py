"""How many of N random small problems does a setting solve completely?   python tests/exactness.py 'name=value,...' ['...'] 

The proven answers are kept in out/truth.pkl, so trying another setting takes seconds."""
import json
import os
import pathlib
import pickle
import subprocess
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from refsolver import brute, exact  # noqa: E402
from refsolver.small import small  # noqa: E402
from reference import compile_problem  # noqa: E402

SEEDS, CACHE, SOLVER = range(1000, 1600), ROOT / "out/truth.pkl", str(ROOT / "core/target/release/dispatch-solver")


def truth(seed):
    p = small(seed)
    i = compile_problem(p)
    g = (brute if any(i.after) else exact).solve(i)[1]
    return p, i.goals, g


def right(a, b, spec):
    if len(a) == 0 or len(b) == 0:
        return len(a) == len(b)
    tier = lambda g: [sum(w * g[c] for c, w in t) for t in spec.settled]
    if not np.allclose(tier(a[0]), tier(b[0]), atol=2e-5):
        return False
    x, y = (np.array(sorted(map(tuple, np.round(g[:, list(spec.free)], 4)))) for g in (a, b))
    return x.shape == y.shape and np.allclose(x, y, atol=3e-4)


if __name__ == "__main__":
    if not CACHE.exists():
        with ProcessPoolExecutor() as p:
            CACHE.write_bytes(pickle.dumps(list(p.map(truth, SEEDS, chunksize=10))))
    known = pickle.loads(CACHE.read_bytes())
    with tempfile.TemporaryDirectory() as d:
        for s, (p, _, _) in zip(SEEDS, known):
            pathlib.Path(f"{d}/{s}").write_text(json.dumps(p))
        for v in sys.argv[1:] or ["ls_iters=300"]:
            def one(k):
                s = SEEDS[k]
                subprocess.run([SOLVER, f"{d}/{s}", f"{d}/{s}.o", "--generations", "60", "--seconds", "20", "--workers", "1", "--set", v, "--stats", f"{d}/{s}.s"], check=True, stderr=subprocess.DEVNULL)
                f = pathlib.Path(f"{d}/{s}.s")
                return right(np.array(json.loads(f.read_text())["front"]).reshape(-1, 8), known[k][2], known[k][1])
            with ThreadPoolExecutor(os.cpu_count()) as pool:
                ok = list(pool.map(one, range(len(known))))
            print(f"{sum(ok)} of {len(ok)}  {v}  missed {[s for s, x in zip(SEEDS, ok) if not x][:8]}", flush=True)
