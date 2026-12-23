"""Finds good settings with Optuna: two objectives, so the answer is itself a Pareto front (how much worse the plans are, against computer time).

    python tune/tune.py [minutes]              time is free: the front of quality against time    -> tune/study.csv
    python tune/tune.py [minutes] [seconds]    time is fixed: the best settings for that much time -> tune/study-<seconds>s.csv

Every trial solves the 7 `train` problems, one core each, with a seed of its own, so luck with one seed is not learned."""
import json
import sys

import numpy as np
import optuna

from metrics import ROOT
from problems import files
from run import batch, best_known, loss

SPACE = {  # name: (low, high, how)
    "pop": (6, 80, "int log"), "kids": (4, 48, "int log"), "ls_iters": (30, 10000, "int log"),
    "ruin": (3, 20, "log"), "piece": (4, 20, "int"), "p_random": (0.0, 0.4, ""), "p_route": (0.0, 0.15, ""),
    "blink": (0.0, 0.1, ""), "skip": (0.0, 0.05, ""), "t0": (0.03, 5.0, "log"), "t1": (0.001, 0.3, "log"),
    "lam0": (1.0, 100.0, "log"), "lam1": (10.0, 1000.0, "log"), "crossover": (0.0, 0.8, ""), "cross_share": (0.1, 1.0, ""),
    "tournament": (1, 8, "int"), "p_archive": (0.0, 1.0, ""), "chebyshev": (0.0, 0.8, ""), "relax": (0.0, 0.3, ""),
    "by_random": (0.0, 5.0, ""), "by_value": (0.0, 5.0, ""), "by_ratio": (0.0, 5.0, ""), "by_work": (0.0, 5.0, ""), "by_far": (0.0, 5.0, ""), "by_near": (0.0, 5.0, ""),
}
SECONDS = (0.4, 6.0)


def suggest(trial):
    out = {}
    for k, (a, b, how) in SPACE.items():
        out[k] = trial.suggest_int(k, a, b, log="log" in how) if "int" in how else trial.suggest_float(k, a, b, log="log" in how)
    return out


def main():
    minutes = float(sys.argv[1]) if len(sys.argv) > 1 else 30
    fixed = float(sys.argv[2]) if len(sys.argv) > 2 else None
    name = f"settings-{sys.argv[2]}s" if fixed else "settings"
    fs, best = files("train"), best_known()

    def objective(trial):
        seconds, settings = fixed or trial.suggest_float("seconds", *SECONDS, log=True), suggest(trial)
        runs = batch([(p, seconds, 100 + trial.number, 1, settings) for p in fs.values()])
        each = {n: loss(p, r["front"], best[n]) for (n, p), r in zip(fs.items(), runs)}
        trial.set_user_attr("each", json.dumps(each))
        value = float(np.mean(list(each.values())))
        return value if fixed else (value, seconds)

    optuna.logging.set_verbosity(optuna.logging.WARNING)
    sampler = optuna.samplers.TPESampler(multivariate=True, seed=1, n_startup_trials=20 if fixed else 40)
    (ROOT / "out").mkdir(exist_ok=True)
    study = optuna.create_study(study_name=name, storage=f"sqlite:///{ROOT}/out/study.db", load_if_exists=True, directions=["minimize"] if fixed else ["minimize", "minimize"], sampler=sampler)
    if fixed and not study.trials:  # start from what the free study found with the most time
        old = [t for t in optuna.load_study(study_name="settings", storage=f"sqlite:///{ROOT}/out/study.db").trials if t.values and t.values[1] > 1.2]
        for t in sorted(old, key=lambda t: t.values[0])[:10]:
            study.enqueue_trial({k: v for k, v in t.params.items() if k != "seconds"})
        study.enqueue_trial({k: v for k, v in json.loads((ROOT / "tune/defaults_before.json").read_text()).items() if k in SPACE})
    elif not study.trials:
        now = {k: v for k, v in json.loads((ROOT / "tune/defaults_before.json").read_text()).items() if k in SPACE}
        for s in (0.5, 1.5, 5.0):
            study.enqueue_trial({"seconds": s, **now})
    study.optimize(objective, timeout=60 * minutes)
    study.trials_dataframe(attrs=("number", "values", "params", "user_attrs", "duration", "state")).to_csv(ROOT / (f"tune/study-{sys.argv[2]}s.csv" if fixed else "tune/study.csv"), index=False)
    print(len(study.trials), "trials")
    if fixed:
        print(study.best_value, json.dumps(study.best_params))
        return
    for t in sorted(study.best_trials, key=lambda t: t.values[1]):
        print(f"{t.values[1]:5.2f} s  loss {t.values[0]:6.2f}%  " + " ".join(f"{k}={t.params[k]:.3g}" for k in ("pop", "kids", "ls_iters", "ruin", "t0", "t1", "lam0", "lam1", "crossover")))


if __name__ == "__main__":
    main()
