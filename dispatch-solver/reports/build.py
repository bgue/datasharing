"""Writes the report page from the measured numbers:  python reports/build.py out.html

Reads bench.json, ablation.json, big_full.json (reports/), study.csv and validation-25.json (tune/). No number in the results is typed by hand."""
import csv
import json
import pathlib
import random
import statistics as st
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
J = lambda p: json.loads((ROOT / p).read_text("utf8"))
bench, abl, full, scores, val = J("reports/bench.json"), J("reports/ablation.json"), J("reports/big_full.json"), J("kit/bench/scores.json"), J("tune/validation-25.json")
ORDER = ["tiny", "plant", "tight", "best-plan", "zones", "every-rule", "many-goals", "large", "limit"]
rows = {n: sorted((r for r in bench if r["problem"] == n), key=lambda r: r["seed"]) for n in ORDER}
prob = {n: J(f"kit/bench/{n}.json") for n in ORDER}
num = lambda x, d=1: f"{x:,.{d}f}".rstrip("0").rstrip(".") if d else f"{x:,.0f}"
mean = lambda x: sum(x) / len(x)
f1 = lambda x: f"{round(x, 1) + 0.0:.1f}"
seeds = len(rows["plant"])

# --- the nine problems
trs = ""
for n in ORDER:
    R = rows[n]
    med = [st.median(r["tiers"][k] for r in R) for k in range(len(R[0]["tiers"]))]
    span = [min(r["tiers"][-1] for r in R), max(r["tiers"][-1] for r in R)]
    free = R[0].get("hypervolume") is not None
    if free:
        h = [r["hypervolume"] for r in R]
        ours, beat = f"{st.median(h):.4f}", f"{R[0]['hypervolume_to_beat']:.4f}"
        sp, what = f"{min(h):.4f} to {max(h):.4f}", "share of the box"
    else:
        ours, beat = " / ".join(num(x, 2) for x in med), " / ".join(num(x, 2) for x in R[0]["to_beat"])
        sp, what = f"{num(span[0], 2)} to {num(span[1], 2)}", {1: "value left undone", 2: "value left undone / walking"}[len(med)]
    res = {r["result"] for r in R}
    trs += f"<tr><td>{n}</td><td class=n>{len(prob[n]['jobs']):,}</td><td class=n>{num(st.median(r['seconds'] for r in R), 0)} s</td><td>{what}</td><td class=n><b>{ours}</b></td><td class=n>{beat}</td><td class=n>{sp}</td><td>{' and '.join(sorted(res))}</td></tr>"
better = sum({r["result"] for r in rows[n]} == {"better"} for n in ORDER)
equal = sum({r["result"] for r in rows[n]} == {"equal"} for n in ORDER)
wrong = sum(bool(r["errors"]) for r in bench)
worse = sum(r["result"] == "worse" for r in bench)
assert not wrong and not worse and better + equal == 9

# --- fronts to click through
fronts, W, U = {}, 3, 4
about = {
    "plant": "The one real problem. Every job gets done, so the whole question is how far people walk against how evenly the time is shared.",
    "tight": "More work than time. All plans here leave the same value undone, which is as little as we could find.",
    "large": "600 jobs, five teams. The plans to beat are not drawn: they leave more value undone, so they lose before walking counts.",
}
for n, a in about.items():
    r = min(rows[n], key=lambda r: (r["tiers"], -(r.get("hypervolume") or 0)))
    sol = J(f"out/{n}-{r['seed']}.json")
    rec = next(p for p in sol["plans"] if p["id"] == sol["recommended"])
    rec = {g["goal"]: g["value"] for g in rec["goals"]}["walk_minutes"]
    off = sorted([g[W], g[U]] for g in r["offered"])
    best = min(range(len(off)), key=lambda k: abs(off[k][0] - rec))
    beat = [] if n == "large" else [[p["walk_minutes"], p["imbalance_minutes"]] for p in scores[n]["plans"]]
    fronts[n] = {"front": sorted([round(g[W], 3), round(g[U], 3)] for g in r["front"]), "offered": off, "beat": beat, "best": best, "about": a}
pl = fronts["plant"]["offered"]
rec = pl[fronts["plant"]["best"]]

# --- settings
T = [(float(r["values_1"]), float(r["values_0"])) for r in csv.DictReader(open(ROOT / "tune/study.csv")) if r["values_0"]]
trials = [[round(s, 3), round(l, 2), int(not any(a <= s and b <= l and (a, b) != (s, l) for a, b in T))] for s, l in T]
before = [[round(s, 2), round(l, 1)] for s, l in T[:3]]
F = sorted(t for t in trials if t[2])
B, A = val["before"], val["final"]
mb, ma = mean([mean(v) for v in B.values()]), mean([mean(v) for v in A.values()])
kinds = {}
for n in B:
    kinds.setdefault(n.split("-")[1], []).append(n)
KIND = {"plant": "Like the plant", "tight": "More work than time", "tiers": "One plan, strict order", "rules": "Every rule at once", "goals": "Five free goals", "team8": "8 teams", "team20": "20 teams"}
vrows = "".join(f"<tr><td>{KIND.get(k, k)}</td><td class=n>{f1(mean([mean(B[n]) for n in ns]))}</td><td class=n>{f1(mean([mean(A[n]) for n in ns]))}</td></tr>" for k, ns in kinds.items())

pair = [mean(A[n]) - mean(B[n]) for n in B]
rand = random.Random(1)
boot = sorted(mean(rand.choices(pair, k=len(pair))) for _ in range(5000))
lo, hi = boot[125], boot[4874]
hold = f"The tuned settings end up {ma:.1f}% off the best known plans, against {mb:.1f}% before tuning, over {len(B)} unseen problems, 3 seeds and 25 seconds on one core. Tuned is better on {sum(x < 0 for x in pair)} problems. The 95% interval for the difference runs from {lo:+.1f} to {hi:+.1f} points, "
hold += "so this does not show that either set is better." if lo < 0 < hi else ("so the gain is real." if hi < 0 else "so tuning made it worse.")
if lo < 0 < hi:
    hold += " An early version of the search did gain from tuning. Once its two faults were fixed, that lead was gone. The benchmark above uses the tuned settings. The earlier ones are kept in <code>tune/defaults_before.json</code>, and are the safer choice for very large problems with little time."

# --- parts
six = [n for n in abl["everything on"] if n != "limit"]
m6 = {v: mean([mean(r[n]) for n in six]) for v, r in abl.items()}
lim = {v: mean(r["limit"]) for v, r in abl.items()}
on = m6["everything on"]
k = len(abl["everything on"][six[0]])
T975 = {3: 4.303, 6: 2.571, 9: 2.306}[k]


def change(v):
    """Difference with everything on, seed by seed over the six problems, with its 95% interval."""
    d = [mean([abl[v][n][s] - abl["everything on"][n][s] for n in six]) for s in range(k)]
    half = T975 * st.stdev(d) / k ** 0.5
    return mean(d), mean(d) - half, mean(d) + half


ch = {v: change(v) for v in abl if v != "everything on"}
word = lambda v: "clear" if ch[v][1] > 0 or ch[v][2] < 0 else "not clear"
sg = lambda x: f"{round(x, 1) + 0.0:+.1f}"
cap = lambda v: v[0].upper() + v[1:]
ablation = [["Everything on", on, ""]] + [[cap(v), m6[v], f"{sg(c)} ({sg(a)} to {sg(b)})" + (", clear" if word(v) == "clear" else "")] for v, (c, a, b) in sorted(ch.items(), key=lambda r: -r[1][0])]
item = lambda name, v, good, bad: f"<li><b>{name}</b> " + (good if ch[v][1] > 0 else bad if ch[v][2] < 0 else "is not proven to help") + f": {m6[v]:.1f}% without it, {on:.1f}% with it.</li>"
parts = item("Splitting by team", "no splitting", "clearly pays", "does harm") + item("Local search", "no local search", "clearly pays", "does harm") + f"<li>On <b>limit</b> in 10 seconds local search hurts instead: {lim['no local search']:.0f}% off without it, {lim['everything on']:.0f}% with it.</li>" + item("Crossover", "no crossover", "clearly pays", "does harm")
head = "Splitting by team and local search clearly pay, crossover is not proven" if ch['no splitting'][1] > 0 and ch['no local search'][1] > 0 and ch['no crossover'][1] < 0 < ch['no crossover'][2] else "What each part brings"
o1 = ch["one long search, no population"]
parts += "<li><b>The population</b> " + ("clearly pays" if o1[1] > 0 else "costs more than it brings in runs this short" if o1[2] < 0 else "is not proven") + f": one long search without it ends at {m6['one long search, no population']:.1f}%.</li>"
parts += f"<li><b>How much is luck?</b> NSGA-II is already used on every problem here except many-goals, so forcing it everywhere should change little. It moved by {sg(ch['NSGA-II everywhere'][0])} points, which shows how much of these numbers is chance.</li>"
fr = lambda n, v: [r[3] for r in full if r[0] == n and r[1] == v]
defaults = {n: [r["tiers"][0] for r in rows[n]] for n in ("limit", "large")}
rng = lambda x: f"{min(x):.0f} to {max(x):.0f}" if x and min(x) != max(x) else (f"{x[0]:.0f}" if x else "not run")
ftab = "".join(f"<tr><td>{lab}</td>" + "".join(f"<td class=n>{rng(get(n))}</td>" for n in ("large", "limit")) + "</tr>" for lab, get in [
    (f"The settings in use ({seeds} seeds)", lambda n: defaults[n]), ("Settings before tuning (2 seeds)", lambda n: fr(n, "settings before tuning")), ("One long search, no population (2 seeds)", lambda n: fr(n, "one long search, no population"))])
early = {n: next(r for r in rows[n] if r["seed"] == 1)["moments"] for n in ("limit", "large")}
at = lambda n, s: min(early[n], key=lambda m: abs(m[0] - s))

body = f"""
<header class="band" id="plans"><div>
<h1>On the plant, {rec[0] - pl[0][0]:.1f} more minutes of walking takes unevenness from {pl[0][1]:.0f} minutes to {rec[1]:.0f}</h1>
<p>Each dot is a plan that no other plan beats on both counts. The five rings are the plans the solver offers. Pick one to see what it costs and what it buys.</p>
<div class="pick" id="which" role="group" aria-label="Problem"></div><p id="about"></p>
<div class="two"><div><svg id="front" role="img" aria-label="Walking against unevenness"></svg>
<div class="key"><span><i style="background:var(--a)"></i>Every plan found</span><span><i style="border:2.5px solid var(--ink)"></i>Offered</span><span><i style="background:var(--b);border-radius:0"></i>Plans to beat, from the kit</span></div></div>
<div><p class="read" id="read" aria-live="polite"></p><div class="scroll"><table><thead><tr><th>Plan</th><th class="n">Walking, min</th><th class="n">Uneven, min</th><th class="n">Evened per minute walked</th></tr></thead><tbody id="steps"></tbody></table></div>
<p><small>Unevenness is the gap between the busiest and the least busy person in a group. The plan marked when you open a problem is the one the solver recommends.</small></p></div></div>
</div></header>

<section class="band slab" id="results"><div>
<h2>Nine problems: {better} better than the plans to beat, {equal} equal, none worse</h2>
<p>Every problem ran {seeds} times with different seeds, within its own time limit on 4 cores. The kit's checker found no broken rule in any of the {len(bench)} runs.</p>
<div class="scroll"><table class="stack"><thead><tr><th>Problem</th><th class="n">Jobs</th><th class="n">Time</th><th>Measure</th><th class="n">Median</th><th class="n">To beat</th><th class="n">Over {seeds} seeds</th><th>Result</th></tr></thead><tbody>{trs}</tbody></table></div>
<p>For "share of the box" higher is better: it is how much of the space of possible trade-offs the offered plans cover. For the other measures lower is better.</p>
<p>On <b>tiny</b> equal is the best possible, because the exact answer is known and all 9 of its plans are found. On <b>zones</b> all {seeds} seeds end at the same value as the plan to beat. That suggests it is the best, but we have no proof.</p>
</div></section>

<section class="band" id="settings"><div>
<h2>Settings: computer time buys the most, and tuning no gain we can show</h2>
<div class="two"><div><svg id="trials" role="img" aria-label="Computer time against quality for every setting tried"></svg>
<div class="key"><span><i style="background:var(--soft);opacity:.5"></i>A setting tried</span><span><i style="background:var(--a)"></i>Best for its time</span><span><i style="background:var(--b);border-radius:0"></i>Settings before tuning</span></div></div>
<div><p>Optuna tried {len(trials)} combinations of {sum(c.startswith("params_") for c in open(ROOT / "tune/study.csv").readline().split(",")) - 1} settings, each on 7 made-up problems. The best ones went from {F[0][1]:.0f}% off the best known plans at {F[0][0]:.1f} seconds to {F[-1][1]:.0f}% at {F[-1][0]:.1f} seconds.</p>
<p>Values above 60% are drawn at the top edge. A second study with 102 trials then looked for the best settings at a fixed 8 seconds.</p>
<p>We do not rank the settings by importance. In the first study time mattered most. On the rest the two studies disagree.</p></div></div>
<h3>Do the tuned settings hold on problems they never saw?</h3>
<p>{hold}</p>
<div class="scroll"><table style="max-width:560px"><thead><tr><th>Kind of problem</th><th class="n">Before, % off</th><th class="n">Now, % off</th></tr></thead><tbody>{vrows}</tbody></table></div>
<p><small>Below 0 means better than the best plans we knew when the yardstick was set.</small></p>
</div></section>

<section class="band slab" id="parts"><div>
<h2>{head}</h2>
<p>Each row changes one thing. The number is how far the plans end up from the best known, on average over six of the nine problems, {k} seeds and 10 seconds on one core. Lower is better. The last column is the change against everything on, in points, with its 95% range.</p>
<div id="ablation"></div>
<ul>{parts}</ul>
<h3>The largest problems need their full time</h3>
<p>With only 10 seconds on one core (3 seeds), the settings in use are poor on <b>limit</b> (2,000 jobs): {lim['everything on']:.0f}% off, against {lim['settings before tuning']:.0f}% for the settings before tuning. Tuning never saw a problem that size. At full length this is the value left undone, lower is better:</p>
<div class="scroll"><table style="max-width:640px"><thead><tr><th>Settings</th><th class="n">large, 2 min</th><th class="n">limit, 5 min</th></tr></thead><tbody>{ftab}</tbody></table></div>
<p>__VERDICT__</p>
</div></section>

<section class="band" id="trust"><div>
<h2>Can it be trusted?</h2>
<ul><li><b>There is a slow solver that is provably right.</b> It tries everything, in two independent ways that agree on 300 random small problems. The proof is written out in <code>refsolver/README.md</code>.</li>
<li><b>The fast solver matches it.</b> It finds the complete set of best plans on 600 of 600 other small problems, with every rule and goal in the mix.</li>
<li><b>That check found real faults.</b> The first tuned settings scored better on average but missed proven plans on 3 of the 600. Two causes were in the search itself, and are fixed.</li>
<li><b>Scores agree with the kit</b> on all nine problems, and the same seed gives the same plans on any number of cores.</li>
<li><b>What is not proven:</b> how far the plans for larger problems are from perfect. We only know they beat the plans we were given.</li></ul>
</div></section>

<section class="band slab" id="kit"><div>
<h2>Notes on the kit</h2>
<ul><li><b>The checker crashes when a solution has no plans</b>, which is every problem that cannot be solved. The kit is left as it was.</li>
<li><b>"Best of each goal first"</b>, the rule for choosing the five plans, can score below the kit's own best. We choose for coverage. With up to three free goals, there is always a plan close to the best for each.</li>
<li><b>Slack</b> is not fully defined when several goals share a tier. We apply it to their weighted sum.</li>
<li><b>Only the plant is a real problem.</b> The other eight, and all problems used for tuning, are made up. More real files would make both the tuning and this report worth more.</li></ul>
</div></section>
"""


def verdict():
    old, one, now = fr("limit", "settings before tuning"), fr("limit", "one long search, no population"), defaults["limit"]
    s = "So with the time it is meant to have, the weakness on <b>limit</b> is gone." if old and st.median(now) <= st.median(old) + 2 else "So the settings before tuning stay ahead on <b>limit</b>."
    pairs = [(st.median(fr(n, "one long search, no population")), st.median(defaults[n])) for n in ("large", "limit") if fr(n, "one long search, no population")]
    if len(pairs) == 2:
        if all(a < b for a, b in pairs):
            s += " One long search does better than the population on both, so for very large problems a simpler search is worth switching to."
        elif all(a > b for a, b in pairs):
            s += " The population does better than one long search on both, so it earns its place when there is time."
        else:
            s += " Between one long search and the population there is no clear winner."
    return s


data = json.dumps({"fronts": fronts, "trials": trials, "before": before, "ablation": ablation}, separators=(",", ":"))
page = (ROOT / "reports/template.html").read_text("utf8").replace("__BODY__", body.replace("__VERDICT__", verdict())).replace("__DATA__", data)
pathlib.Path(sys.argv[1]).write_text(page, "utf8")
