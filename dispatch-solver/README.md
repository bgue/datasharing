# Dispatch solver

Plans who does which jobs, in which order, on a building site, and offers up to five plans that trade walking against evenness (or any of the kit's eight goals). Built on the kit in `kit/`, whose two file formats are unchanged.

## Use it

```sh
cd core && cargo build --release && cd ..
core/target/release/dispatch-solver problem.json solution.json                       # up to the time limit in the file, all cores
core/target/release/dispatch-solver problem.json solution.json --seconds 10 --seed 3
core/target/release/dispatch-solver problem.json solution.json --grid 1               # one area of the site for each person, then a plan inside each
core/target/release/dispatch-solver problem.json solution.json --set pop=2,kids=1     # change any setting
core/target/release/dispatch-solver problem.json solution.json --config tune/defaults_before.json
```

`--grid 1` is for teams of 2 to 5 people. It cuts the site into one rectangle for each person with about equal work, and plans inside. A job goes to somebody else when its owner lacks the skill or has no time for it. The result is an ordinary solution of the same problem; `--stats file.json` also has the rectangles. For teams of a few people half a second on four cores is enough: `--seconds 1`.

Every setting, with its meaning and default, is in `core/src/config.rs`. The same `--seed` and `--generations` give the same plans on any number of cores.

For Python tools: `python -m venv .venv && .venv/bin/pip install numpy jsonschema optuna scikit-learn pandas pytest pytest-xdist`.

## Understand the trade-offs

| Command | What you get |
|---|---|
| `python reports/explain.py problem.json` | one problem in words: what each plan costs and buys, and where giving more stops paying |
| `python viewer/animate.py problem.json solution.json plan.html` | a page that plays the plan and replays the search |
| `python viewer/animate.py p1.json s1.json p2.json s2.json page.html --site site.json` | the same with several phases to switch between, on a drawing of the real place |
| `python reports/waiting.py problem.json solution.json` | who waits for an appointment, how long, and the least walking it would take not to (problems with a table of distances) |
| `python reports/legacy.py site.json … --crew one.json` | a free plan and a gridded one against handing out 1 or 2 priority items at a time, over 1,000 simulated days, for 10 finding times and 5 walking speeds; with `--crew` also for 1, 2, 3 … people. About 10 minutes. `python reports/legacy_page.py page.html` makes the page with the sliders |
| `python reports/speed.py` | plans scored and tried a second, and the time to the proven best, against the reference |
| `python tune/tune.py 30` | Optuna: the front of quality against computer time |
| `python tune/tune.py 30 8` | Optuna: the best settings for 8 seconds |
| `python tune/validate.py 25 a=one.json b=two.json` | two sets of settings on problems neither was tuned on (run with `PYTHONPATH=tune`) |
| `python reports/run_bench.py 1 2 3 4 5` | the nine problems at full length, about 13 minutes for each seed |
| `python reports/ablation.py` | what each part brings, about 25 minutes. Needs the benchmark first |
| `python reports/build.py report.html` | the report page, from the numbers measured above. Needs the benchmark's plans in `out/` |

## Check it

| Command | What it proves |
|---|---|
| `python -m pytest -q -n 4 tests` | the two exact solvers agree, and the fast one finds the whole exact front of 600 small problems |
| `python tests/exactness.py ls_iters=300,pop=10` | the same for any other settings. **Run this before trusting tuned settings**: a better average can hide missed plans |
| `PYTHONPATH=kit:. python kit/check.py --evaluator fast_evaluator:FastEvaluator` | the fast scorer agrees with the kit |

## Where things are

`refsolver/` slow, exact solver with its proof. `core/` the fast solver in Rust. `tune/` settings. `reports/` measurements and the report. `viewer/` the player. `sites/` a made-up process plant in five inspection phases, one discipline each, with walkways, stairs, hold points and appointments. `ROADMAP.md` the way here and what is next.
