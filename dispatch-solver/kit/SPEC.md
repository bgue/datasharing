# Dispatch solver: specification

You are building one program: it reads a **problem** file (jobs on a building site, and the people who can do them) and writes a **solution** file (who does which jobs, in which order). Usually it offers several plans that trade one goal against another. The search is to be **NSGA-II or NSGA-III** with local search.

This folder is all you need. X-ray, the program that writes the problems and reads the solutions, is not needed and not here.

| File | |
|---|---|
| `SPEC.md` | This. What is fixed (sections 1 to 4) and what is advice (5 to 7) |
| `interfaces.py` | The parts of the solver as Python protocols, and the arrays they exchange |
| `reference.py` | An exact, slow scorer. **When this text and `reference.py` disagree, `reference.py` is right; please report it** |
| `skeleton.py` | A solver that already runs: the parts in their simplest form, random insertion where NSGA goes. It does not know `slack`, `--workers` and `--start` |
| `check.py` | Checks a solution, runs a solver over the test problems, compares a fast scorer with the reference |
| `bench/` | 9 test problems, and `scores.json` with the plans to beat |
| `formats/` | The two JSON Schemas, the LinkML they are made from, and a solution for `bench/plant.json` as an example |

Start here:

```bash
python -m pip install numpy jsonschema
```
```bash
python check.py --bench "python skeleton.py" --seconds 5
```

## 1. The command

```
<solver> problem.json solution.json [--seconds N] [--seed N] [--workers N] [--start solution.json]
```

Only the two files are required, and X-ray gives no more than those. The options are for people and tests: `--seconds` and `--seed` replace what the problem says, `--workers` sets the processes (default: as many as there are cores), `--start` puts the plans of an earlier solution into the first population.

1. Reads only the files named, and uses no network.
2. Stops within `max_seconds` + 10% + 3 seconds, start-up and compiling included. On SIGTERM or SIGINT it writes the best so far and exits.
3. Exits with 0 whenever it wrote a solution file, also for `infeasible` and `failed`. Anything else: another exit code, the reason on standard error, and no solution file.
4. Writes to a temporary file and renames it, so nobody reads half a file.
5. Progress: at most one line a second on standard error, a JSON object as `Progress` in `interfaces.py`.
6. The same problem, seed, worker count and number of generations give the same plans. A time limit can cut a run at another generation, so `--generations N` as a test option is useful.
7. **A goal it does not know: `failed`, with the name in `message`.** A goal is never left out silently.

| `outcome` | When |
|---|---|
| `solved` | At least one allowed plan. An empty plan is allowed when nothing is mandatory, so this is nearly always possible |
| `infeasible` | No plan was found that does every mandatory job. `message` names the jobs in the way, if known |
| `failed` | The problem cannot be read or has an unknown goal |

## 2. The problem

Every field is described in `formats/xray-dispatch.linkml.yaml`. In short:

- A **job** has a place, minutes of work, a team, a `value`, and maybe: skills, a zone, `earliest`, `latest`, `due`, `after`, `mandatory`, `fixed_slot`.
- A **slot** is one walk by one person or crew: teams, skills, zones, `start`, maybe `end`, `from_minute`, `to_minute`, maybe `max_jobs`, `walk_speed`, `balance_group`.
- Jobs may be left out. Slots may stay empty.
- `mode`, `title`, `excluded`, `backdrops`, `outline` and `work_basis` do not matter to a solver.
- A field that is `null` is the same as an absent one.

**Walking.** `travel.method` = `formula`:

```
turn both places by -grid_angle, then   manhattan = |dx| + |dy|
metres  = manhattan x travel.access_factor x max(access_factor of the two places, default 1)
          + level_change_metres x |difference of the level index|
minutes = metres / (slot.walk_speed or travel.walk_speed) / 60
```

`matrix`: the metres are in the file, rows and columns in the order of `locations`. It may be asymmetric. -1 means no way through: not walkable, not "far".

**Time in a slot.** It leaves `start` at `from_minute`. For each job: `arrive` = the time before + walking; `start` = the latest of `arrive`, `earliest`, and the finish of every job in `after`; `finish` = `start` + `work_minutes`. Then it walks to `end`, if there is one. People leave at once and wait on the spot; they never leave later to wait less.

**Sizes.** Normal: 20 to 200 jobs, 3 to 20 slots. Must work: 2,000 jobs, 200 slots. One team rarely has more than 100 jobs.

## 3. The rules

A plan that breaks one is refused as a whole.

| | Rule |
|---|---|
| H1 | A job is done at most once |
| H2 | The slot has the job's team and all its skills |
| H3 | When the slot lists zones, the job's zone is one of them. A job without a zone does not fit such a slot |
| H4 | A job with `fixed_slot` is done by that slot or not at all |
| H5 | The slot ends, back at `end` if it has one, by `to_minute` |
| H6 | At most `max_jobs` in the slot |
| H7 | `finish` ≤ `latest`. Every job in `after` is done, by any slot. Two walks that wait for each other are not allowed |
| H8 | With `one_zone_per_slot`: all jobs of a slot are in one zone. Jobs without a zone count as one zone of their own |
| H9 | Along a route, `order_key` never falls. `bands`: the priority. `first`: 0 for priority 1, else 1. `free`: always 0 |
| H10 | Every `mandatory` job is done |

Times may pass a limit by 1e-6.

## 4. The goals

All are minimised. Each is defined over the whole plan.

| Goal | Value | Over separate parts |
|---|---|---|
| `unserved_value` | Sum of `value` of the jobs left out | add |
| `late_minutes` | Sum of max(0, `finish` − `due`) of the jobs done that have a `due` (which may be negative) | add |
| `longest_minutes` | Largest (end of the slot − `from_minute`) | largest |
| `walk_minutes` | All walking, with the walk to `end` | add |
| `imbalance_minutes` | In each `balance_group`: most minus least (walking + work, not waiting), an empty slot counts as 0. The largest of these | largest |
| `zone_changes` | Times two jobs in a row are in different zones | add |
| `slots_used` | Slots with at least one job | add |
| `value_delay` | Sum of `value` × `start` of the jobs done | add |

**What to do with them** (`goals.approach`):

- **`tiers`**: one plan. Settle tier 1 (the lowest number), then tier 2 without making tier 1 worse, and so on. Within a tier: the sum of `weight` × value (default weight 1). A goal without a `tier` is in tier 1. `slack` is how much worse, as a share, a later tier may make that goal: with 0.1, a value of 50 may become 55; a value of 0 stays 0.
- **`pareto`**: the goals that have a `tier` are settled first, in the same way. Then a front over the goals that have none: at most `max_plans` plans, all equal on the settled goals, none as good as or better than another in every free goal.

Usual problem: `unserved_value` in tier 1, then `walk_minutes` against `imbalance_minutes`. Values are 1000, 100, 10 and 1 for priority 1 to 4.

**Same:** two values within 0.05 count as the same, so a front has no plans that differ by three seconds of walking.

**Detours.** `imbalance_minutes` counts walking, so a plan can be made "even" by sending someone round in circles. That is allowed by the rules, and nobody wants it. So: in a plan you write, no route has a shorter way through the same jobs that costs nothing in the other goals (`longest`, `late`, `zone_changes`, `value_delay`). `check.py` notes it when moving one job or turning a piece round finds one. Tidy the plans before the final comparison, since tidying changes their goals. The exact front of `bench/tiny.json` is made with this in mind.

**The solution file**, besides the plans:

- `goals` of each plan: every goal the problem names, by its value in this plan. X-ray works them out again and uses its own.
- `unassigned`: exactly the jobs left out, each with a reason (`reference.reason`).
- `label`: a few words on what the plan is best at: "Least walking", "Most even".
- `recommended`: see section 6.
- `search`: up to 200 moments of the search (seconds, goal values, routes), for an animation. Take them when the front gets better, spread over the run. Optional.
- `proven_optimal`: leave it out. NSGA cannot prove it.

X-ray refuses files over 20 MB.

## 5. Advice: the search

`interfaces.py` has the parts. Change them if you have a reason; `Instance`, `PlanBatch` and `Scores` are worth keeping, because the checker compares them.

```
problem -> Instance -> Splitter -> one Algorithm for each part -> join -> tidy -> pick -> solution
                                    Encoding, Variation, Improver, Evaluator, Ranker, Archive
```

**Split first.** Teams that share no slot, no `after` and no balance group are separate problems, and most real files fall apart like that: `large` into 5, `limit` into 10. Join the fronts afterwards: every goal adds up or takes the largest (table in section 4), so the front of the whole can be made from the fronts of the parts alone. Join two at a time and drop what is beaten after each, or the number of combinations explodes. Keep the parts' fronts wider than `max_plans`. Settled goals that take the largest value need care: a part need not be best on its own. A job that no slot may do (`no_slot`) leaves the problem before the search.

**Genome.** Suggested: a permutation of the jobs, and for each job a slot it fits or "left out". Decoding: group by slot, keep the permutation order, sort stably by `order_key`. That gives H1 to H4 and H9 for free. Then repair H5, H6 and H7 by taking out the job with the least value for its time, and try to put left-out jobs back in. Write the repaired plan back into the genome. The usual giant tour with an optimal split fits less well, since slots differ in team, skills and hours.

**Comparing plans**, in this order: (1) how far the rules are broken, less is better; (2) the settled tiers, one after the other; (3) dominance over the free goals. Doing (2) before (3) matters: with `unserved_value` as an ordinary objective, half the population becomes plans that skip work, and none of them may be offered.

**NSGA-II or III.** Up to 3 free goals: NSGA-II, crowding distance. 4 or more: NSGA-III with reference points, each goal scaled by the front's own range. No free goal: the same machine with one number.

**Duplicates.** The space is discrete and many genomes decode to the same plan. Remove plans that are the same (route by route) before selection, or copies of a few plans fill the population.

**Crossover:** hand over whole routes from one parent, then put the missing jobs in by cheapest insertion. **Mutation:** move a job, swap two, turn a piece round, move a piece to another slot of the same balance group, take 2 to 15 nearby jobs out and put them back. The last one is what our quick planner lives on.

**Local search** will probably bring most of the quality: on routing problems a genetic search without it usually loses to a simple descent. Measure it. Give each child a direction (weights over the free goals, spread over the population) and descend a little.

**First population:** cheapest insertion with varying weights, most valuable jobs first and ties in random order, plus some random plans. Our tests got stuck when ties were broken the same way each time.

**Archive:** keep the front outside the population. A front is small here (5 to 50 plans).

## 6. Advice: which plans to offer

From the front: the best plan for each free goal, then the ones that add the most hypervolume, up to `max_plans`. Offer fewer when they are nearly alike: five versions of one plan are no choice.

`recommended`: when the free goals are `walk_minutes` and `imbalance_minutes`, the lowest `walk + 0.25 × imbalance`. That is what X-ray's own "Best plan" uses. Otherwise the plan nearest to the best of every goal, each scaled by the front's range.

## 7. Speed

The scorer is the hot spot. The reference scores about 10,000 plans a second for 27 jobs and 200 for 2,000 jobs. What usually pays, in this order:

1. Batches over the arrays, compiled (numba, or a small Rust or C++ library). The language is your choice.
2. In local search, score only the one or two routes that change. Every goal is made of numbers per slot.
3. Processes for islands or parts. Exchange a few plans now and then.
4. A list of the nearest 10 to 20 jobs for each job, so that moves look only there.

Aim for 100 times the reference on `plant`, and more on `limit`. That is an aim, not a measurement. Compiling counts as part of the time limit, so cache it.

`after` breaks the independence of slots (section 2). Give it a slower path of its own and keep the fast one for problems without it, which are nearly all of them.

## 8. Done means

1. `python check.py --bench "<your solver>"` shows nothing `WRONG`.
2. `python check.py --evaluator yourmodule:YourEvaluator` says `same` for all nine.
3. No problem is `worse` within its own `max_seconds` on 4 cores, for seeds 1, 2 and 3. **On `tiny` it finds the exact front**: `exact_front` in `scores.json` has all 9 plans. A file holds 5, so compare the archive.
4. Two runs with the same seed and generations give the same plans.
5. A short report: for each problem the time, the score against the one to beat, the median of 5 seeds, and what each part brings when it is switched off (local search, splitting, crossover). **If crossover brings nothing, say so.**

How `check.py` scores: first the settled tiers, lower is better. Only when they are equal, the hypervolume: the share of the box from 0 to `hypervolume_box` (in `scores.json`) that the plans beat. For tuning, look at the hypervolume of the whole archive too.

| Problem | Jobs, slots | What it tests |
|---|---|---|
| `tiny` | 8, 2 | The exact front is known |
| `plant` | 27, 5 | A real model. Walking against evenness |
| `tight` | 60, 6 | More work than time; a turned grid |
| `best-plan` | 120, 12 | `tiers`, one plan |
| `zones` | 80, 12 | One zone for each slot, `bands` |
| `every-rule` | 40, 6 | Everything at once: windows, skills, `after`, `mandatory`, `fixed_slot`, `max_jobs`, a matrix with closed ways |
| `many-goals` | 60, 6 | 5 free goals: NSGA-III |
| `large` | 600, 40 | 5 separate teams, much more work than time |
| `limit` | 2,000, 200 | The largest file X-ray writes |

**The plans to beat are not strong.** Apart from `tiny` they come from the small quick planner inside X-ray (6 to 40 seconds on one core), and for `every-rule` from `skeleton.py` (60 seconds). A good solver should beat them clearly on `tight`, `best-plan`, `large` and `limit`.

Only `plant` is from a real model. The others are made by `make_bench.py`. Do not tune to these nine alone: make some with other seeds.

## 9. Not wanted

No server, no window, no database, no network. No names of people: the files have none, and slot labels are roles. No change to the two formats: if something is missing, write down what and why.
