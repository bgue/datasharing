"""Runs the solver on many problems at once and turns the results into losses against the best front known."""
import json
import os
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor

import numpy as np

from metrics import ROOT, SOLVER, hv, terms

BEST = ROOT / "tune/best.json"


def solve(path, seconds, seed=1, workers=1, settings=None):
    with tempfile.TemporaryDirectory() as d:
        s = ["--set", ",".join(f"{k}={v}" for k, v in settings.items())] if settings else []
        r = subprocess.run([SOLVER, str(path), f"{d}/s.json", "--seconds", str(seconds), "--seed", str(seed), "--workers", str(workers), "--stats", f"{d}/t.json", *s], stderr=subprocess.PIPE, text=True)
        if r.returncode:
            raise RuntimeError(r.stderr[-500:])
        return json.load(open(f"{d}/t.json"))


def batch(tasks, at_once=os.cpu_count()):
    """tasks: argument lists of `solve`. Long ones first, so that cores do not stand idle at the end."""
    with ThreadPoolExecutor(at_once) as p:
        return list(p.map(lambda t: solve(*t), tasks))


def tier_values(front, tiers):
    return [sum(w * front[0][c] for c, w in t) for t in tiers]


def best_known():
    return json.loads(BEST.read_text()) if BEST.exists() else {}


def yardstick(name, path, fronts):
    """Best tiers, box and hypervolume over some fronts; kept in tune/best.json."""
    tiers, free = terms(json.loads(path.read_text()))
    low = min(tier_values(f, tiers) for f in fronts)
    rows = [g for f in fronts if np.allclose(tier_values(f, tiers), low, atol=1e-3) for g in f]
    out = {"tiers": low}
    if free:
        a = np.array(rows)[:, free]
        box = 1.25 * (np.median(a, axis=0) if len(free) > 3 else a.max(axis=0))
        out |= {"box": box.tolist(), "hv": hv(rows, free, box)}
    all_ = best_known()
    all_[name] = out
    BEST.write_text(json.dumps(all_, indent=1))


def loss(problem_path, front, best):
    """Percent worse than the best known: the settled tiers, plus what is missing of the hypervolume of the whole archive."""
    tiers, free = terms(json.loads(problem_path.read_text()))
    # a tier of 0 has no percent; 1 point of value is then 1%
    t = sum(100 * (v - b) / max(b, 100.0 if k == 0 else 1.0) for k, (v, b) in enumerate(zip(tier_values(front, tiers), best["tiers"])))
    return t + (100 * (1 - hv(front, free, np.array(best["box"])) / best["hv"]) if free else 0.0)
