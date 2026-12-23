"""The nine problems at their own time limit, on all cores:  python reports/run_bench.py seed [seed ...]     adds to reports/bench.json

About 13 minutes for one seed: the limits themselves add up to that."""
import json
import subprocess
import sys
import time

sys.path.insert(0, __file__.rsplit("/", 2)[0] + "/tune")
from metrics import ROOT, SCORES, SOLVER, hv, terms  # noqa: E402
from check import check, score  # noqa: E402
from reference import compile_problem, load  # noqa: E402
import numpy as np  # noqa: E402

OUT = ROOT / "reports/bench.json"
only = [a for a in sys.argv[1:] if not a.isdigit()]
for seed in [int(a) for a in sys.argv[1:] if a.isdigit()]:
    for f in sorted((ROOT / "kit/bench").glob("*.json")):
        if f.name == "scores.json" or (only and f.stem not in only):
            continue
        p, sol, st = load(str(f)), ROOT / f"out/{f.stem}-{seed}.json", ROOT / f"out/{f.stem}-{seed}.stats.json"
        t = time.time()
        subprocess.run([SOLVER, str(f), str(sol), "--seed", str(seed), "--stats", str(st)], check=True, stderr=subprocess.DEVNULL)
        took = time.time() - t
        c = check(p, load(str(sol)))
        limit = p["goals"]["max_seconds"]
        if took > limit * 1.1 + 3:
            c["errors"].append("too slow")
        s, stats = score(compile_problem(p), c["goals"], SCORES[f.stem]), json.loads(st.read_text())
        tiers, free = terms(p)
        row = {"problem": f.stem, "seed": seed, "seconds": round(took, 1), "errors": c["errors"], "notes": c["notes"], **s, "steps": stats["steps"], "offered": c["goals"].tolist(),
               "front": stats["front"], "moments": [[t, *([sum(w * g[0][k] for k, w in x) for x in tiers]), hv(g, free, np.array(SCORES[f.stem]["hypervolume_box"], float)) if free else None] for t, g in stats["moments"]]}
        rows = json.loads(OUT.read_text()) if OUT.exists() else []
        rows = [r for r in rows if (r["problem"], r["seed"]) != (f.stem, seed)] + [row]
        OUT.write_text(json.dumps(rows))
        print(f.stem, seed, s["result"], s.get("tiers"), s.get("to_beat"), s.get("hypervolume"), s.get("hypervolume_to_beat"), c["errors"], c["notes"], flush=True)
