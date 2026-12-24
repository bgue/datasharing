"""How fast is the core, and against the reference?   python reports/speed.py      writes reports/speed.json; about a minute and a half

score    whole plans scored a second: the kit's reference.py against the Rust scorer
search   whole plans tried a second inside the search (each: take some jobs out, put them back in their best places)
solve    problems answered a minute, with the proven best front: the exact reference solver against the core. The core gets the
         least generations with which it finds that front for all of 5 seeds; the time is that of the whole program"""
import json
import pathlib
import subprocess
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "kit")]
import numpy as np
from check import random_batch
from fast_evaluator import FastEvaluator, OneCore
from refsolver import common, exact
from make_bench import problem
from reference import ReferenceEvaluator, compile_problem, load

TERMS = [{"goal": "unserved_value", "tier": 1}, {"goal": "walk_minutes"}, {"goal": "imbalance_minutes"}]
BIN, TMP = ROOT / "core/target/release/dispatch-solver", ROOT / "out/speed"
TMP.mkdir(parents=True, exist_ok=True)


def rate(e, batch, least=0.3):
    e.evaluate(batch)
    n, t = 0, time.perf_counter()
    while time.perf_counter() - t < least:
        e.evaluate(batch)
        n += len(batch.order)
    return n / (time.perf_counter() - t)


def core(f, *more):
    t = time.perf_counter()
    subprocess.run([BIN, f, TMP / "s.json", "--stats", TMP / "st.json", *map(str, more)], check=True, stderr=subprocess.DEVNULL)
    return time.perf_counter() - t, json.loads((TMP / "st.json").read_text())


def main():
    out = {"score": [], "search": [], "solve": []}
    print(f"{'problem':12}{'jobs':>6}{'reference':>12}{'Rust 1 core':>14}{'4 cores':>14}{'times':>8}   | search, plans a second: {'1 core':>10}{'4 cores':>12}")
    for f in sorted((ROOT / "kit/bench").glob("*.json")):
        if f.stem == "scores":
            continue
        inst = compile_problem(load(str(f)))
        n = len(inst.job_ids)
        batch = random_batch(inst, max(4, min(300, 20000 // n)), np.random.default_rng(7))
        big = random_batch(inst, max(400, 400000 // n), np.random.default_rng(7))
        a, b, c = rate(ReferenceEvaluator(inst), batch), rate(OneCore(inst), big), rate(FastEvaluator(inst), big)
        s = []
        for w in (1, 4):
            t, st = core(f, "--seconds", 1.5, "--workers", w, "--seed", 1)
            s.append(st["steps"] / st["seconds"])
        out["score"].append([f.stem, n, a, b, c])
        out["search"].append([f.stem, n, *s])
        print(f"{f.stem:12}{n:6}{a:12,.0f}{b:14,.0f}{c:14,.0f}{b / a:8,.0f}   | {'':24}{s[0]:10,.0f}{s[1]:12,.0f}")
    print(f"\n{'jobs, people':14}{'reference':>12}{'core':>10}{'times':>8}{'a minute: reference':>22}{'core':>8}   generations")
    todo = [(f"{j}, 2", problem(f"open-{j}", j, 1, 2, 4, seed=j, order="free", levels=2, terms=TERMS)) for j in (5, 6, 7, 8, 9, 10, 11)]
    for name, p in todo:
        inst = compile_problem(p)
        t = time.perf_counter()
        _, goals = exact.solve(inst)
        ref = time.perf_counter() - t
        # only what the problem asks for, and only plans that can be told apart
        named = sorted(common.named(inst.goals))
        want = goals[:, named]
        f = TMP / "p.json"
        f.write_text(json.dumps(p))
        g, took = 1, None
        while g <= 256:
            times, ok = [], True
            for seed in range(1, 6):
                t, st = core(f, "--generations", g, "--seconds", 20, "--seed", seed)
                times.append(t)
                have = np.array(st["front"])
                have = have[:, named]
                ok &= all(np.abs(have - w).max(axis=1).min() < 0.05 for w in want)
            if ok:
                took = float(np.median(times))
                break
            g *= 2
        out["solve"].append([name, ref, took, g])
        print(f"{name:14}{ref:10.2f} s" + (f"{took * 1000:7.0f} ms{ref / took:8,.0f}{60 / ref:22,.0f}{60 / took:8,.0f}   {g}" if took else "   not found"))
    (ROOT / "reports/speed.json").write_text(json.dumps(out))


main()
