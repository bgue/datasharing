# The reference solver, and why it can be trusted

It is slow and meant to be read. `python -m refsolver problem.json solution.json` gives the exact front, up to 11 jobs (6 when there is `after`).

**What counts as right.** The kit's `reference.py` scores a plan; nothing here scores a plan any other way. A solver is right when it returns every goal vector on the true front: allowed plans, tidy, best on the settled goals, not beaten on the free ones.

## Two solvers that check each other

| | `brute.py` | `exact.py` |
|---|---|---|
| Idea | write down every plan | dynamic programming with labels |
| Can it miss a plan? | No. Each order of each subset, cut into one piece per slot, is one plan, and each plan arises once | Only by dropping a label that could still have led to something better. The lemmas say it cannot |
| Size | about 6 jobs | about 11 jobs |
| `after` | yes | no, slots are no longer independent |

They share the scorer and the last filter (`common.py`), nothing else. `tests/test_reference.py` compares them on 300 random problems with all other rules switched on at random.

This caught a mistake: the first `exact.py` did not count `slots_used` in its labels, and dropped plans with fewer people. Test 49 failed; brute force was right.

## The two lemmas behind `exact.py`

**1. Inside one slot.** Two partial walks did the same set of jobs and stand at the same last job. A is no later than B, and no worse in walking, lateness, zone changes and value delay. Then B can go.
*Why:* take any jobs that may follow B. `start = max(arrive, earliest)` and `finish = start + work` never fall when time rises, so step by step A is no later than B at every following job. Hence A keeps every limit that B keeps, its lateness and delay grow no more than B's, and the added walking and zone changes are the same. The order rule H9, the zone rule H8 and `max_jobs` depend only on the set and the last job, which are equal.

**2. Over several slots.** Two partial plans used the same slots and did the same set of jobs. A is no worse in every goal that adds up, in the longest slot, and *in every balance group its busiest slot is no busier and its idlest no idler*. Then B can go.
*Why:* sums and maxima keep their order when the same later slots are added. Unevenness is `max(busiest, x) - min(idlest, x)` over later slots x, which grows with the first and falls with the second.

Comparing unevenness itself would be wrong here, because it is a difference. That is why the label carries both ends.

**Detours.** The ways through one set of jobs in one slot are compared by walking and the other *named* goals, not by evenness. What lemma 1 leaves at that point is exactly the set of routes without a detour.

## What this does and does not prove about the fast solver

`tests/test_core.py` runs the Rust solver on 600 other random small problems, and it must return the whole front, value for value. That tests all rules, goals, tiers and slack together. It does not prove that the fast solver finds the best plan for 60 or 2,000 jobs. There we can only compare with other plans.
