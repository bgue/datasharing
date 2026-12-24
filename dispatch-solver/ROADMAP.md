# Dispatch solver: what is asked, and the way there

## The problem, read back

A building site has **jobs** (a place, minutes of work, a team, a value) and **slots** (one walk by one person or crew, with hours, skills and maybe zones). A solver decides who does which jobs in which order. Jobs may be left out; mandatory ones may not. Ten hard rules (H1 to H10) decide whether a plan is allowed. Eight goals, all minimised, decide how good it is.

Goals come in two kinds:

- **Settled goals** (those with a `tier`) come first and in order. Nearly always the value of the jobs left out is one, so no plan may walk less by skipping work.
- **Free goals** are traded. The answer is then up to 5 plans, none better than another in everything. Usually walking is traded against evenness between people.

Four things make it harder than a textbook routing problem:

1. *Evenness is a difference.* More walking can make a plan look more even. The kit forbids such detours, so every plan has to be tidied before it is compared.
2. *There is more work than time* on the larger sites, so choosing the jobs matters as much as the routes.
3. *Teams are separate problems* that meet only in goals which take the largest value.
4. *`after`* ties the clocks of different walks together.

`reference.py` in the kit defines "right". The two JSON formats are fixed.

## The road

| | Step | How we know it is done | State |
|---|---|---|---|
| 0 | Kit unpacked, unchanged, in `kit/` | the skeleton runs | done |
| 1 | **Reference solver** (`refsolver/`): slow, clear, exact | two methods that share only the scorer agree on 300 random problems, and both find the known front of `tiny` | done |
| 2 | **Fast scorer** (`core/src/score.rs`) | `check.py --evaluator` says `same` for all nine | done |
| 3 | **Fast core** (`core/`, Rust): ruin-and-recreate local search inside NSGA-II / III, split and join | finds the *whole* exact front of step 1 on 600 other random problems | done |
| 4 | **Tuning** (`tune/`, Optuna): quality against computer time | a better front of settings on problems not used for tuning | done, with a sober result: once two faults in the search were fixed, tuned settings are no better than the hand-set ones on unseen problems |
| 5 | **Reports** (`reports/`): plans, settings, and what each part brings | every claim has a number beside it | done |
| 5b | **Player** (`viewer/`), optional: one HTML page that plays a plan and replays the search | opens any problem and solution pair | works |
| 6 | Real files | `plant` is the only real one in the kit. More real problems should replace the made ones in `tune/problems.py` | **next, needs you** |
| 7 | Bounds for larger problems | a lower bound (column generation over routes) would say how far from perfect `plant` and `tight` are; today we only know "better than before" | later |
| 8 | Large single teams | one team with 2,000 jobs works, but is searched far less deeply than ten teams of 200 | later, if such files exist |

Steps 1 to 3 build on each other: the reference is trusted because two methods agree, the core because it agrees with the reference. Any change to the core can be checked the same way with `pytest`.
