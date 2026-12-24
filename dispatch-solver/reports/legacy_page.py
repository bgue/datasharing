"""The page for reports/legacy.json:  python reports/legacy_page.py out.html"""
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
d = json.loads((ROOT / "reports/legacy.json").read_text())
css = re.search(r"<style>.*?</style>", (ROOT / "reports/template.html").read_text("utf8"), re.S)[0]
T = d["phases"]["All five together"]
m = lambda how, k: T[how][k]["mean"]
cut = lambda k, a="radio": 100 * (1 - m("plan", k) / m(a, k))
WAYS = [("plan", "With the plan"), ("radio", "No plan, careful dispatcher"), ("paper", "No plan, back to the gate")]
# name, words, decimals, what it is a share of
ROWS = [("inspecting_min", "Inspecting, min", 0, "shift_min"), ("walking_min", "Walking, min", 1, "shift_min"), ("idle_min", "Idle, min", 0, "shift_min"), ("waiting_min", "Idle: waiting for an appointment, min", 1, "shift_min"), ("unused_min", "Idle: finished before the end of the shift, min", 0, "shift_min"), ("overtime_min", "Overtime, min", 1, "shift_min"),
        ("waited_longest_min", "Longest single wait, min", 1, "one_shift_min"), ("uneven_min", "Unevenness between people, min", 1, "one_shift_min"),
        ("jobs_done", "Jobs done", 1, "jobs"), ("jobs_left", "Jobs not done", 1, "jobs"), ("hold_points_left", "Hold points missed", 2, "hold_points"), ("distance_m", "Distance walked, m", 0, ""), ("distance_per_job_m", "Distance for each job done, m", 1, "")]
TOT = d["totals"]["All five together"]
OF = {r[0]: r[3] for r in ROWS}
share = lambda w, k: f"{100 * m(w, k) / TOT[OF[k]]:.1f}%" if OF[k] else ""
f = lambda x, n: f"{x + 0.0:,.{n}f}"
bars = ""
for k, title, n, unit in (("walking_min", "Walking", 0, "min"), ("idle_min", "Idle, waiting or finished early", 0, "min"), ("waiting_min", "Of that, waiting", 0, "min"), ("jobs_left", "Jobs not done", 1, "")):
    scale = 1000 if unit == "km" else 1
    top = max(m(w, k) for w, _ in WAYS)
    bars += f"<h3>{title}</h3>" + "".join(f'<div class="bar"><div>{l}</div><span style="width:{100 * m(w, k) / top:.1f}%{";background:var(--b)" if w != "plan" else ""}"></span><b>{share(w, k)}<small> {f(m(w, k) / scale, n)} {unit or "jobs"}</small></b></div>' for w, l in WAYS)
total = sum(T["plan"][k]["mean"] for k in ("jobs_done", "jobs_left"))
page = f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Plan against legacy dispatch</title>
<meta name="claude:search" content="Report that compares a planned inspection day on a process plant with handing out one or two priority items at a time without a plan. Bars and tables show waiting, distance walked, jobs done, hold points, unevenness and overtime, each with mean and variance, for five phases. White page, black type, blue and orange bars. Also: dispatch simulation, baseline comparison.">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400;500;700&display=swap">
{css}<style>.bar{{grid-template-columns:minmax(120px,15em) minmax(0,1fr) 9em}}.bar small{{font-weight:400;grid-column:auto;margin:0}}.pc{{color:var(--ink);font-weight:500}}td.n{{white-space:nowrap}}td small{{display:block}}.scroll .name{{background:var(--bg)}}@media(max-width:760px){{.bar{{grid-template-columns:minmax(0,8em) minmax(0,1fr) 8em}}}}@media(max-width:600px){{.scroll .name{{position:sticky;inset-inline-start:0;width:32vw}}}}</style></head><body>
<header class="band"><div><h1>With a plan, inspectors walk {cut("distance_m"):.0f}% less and hardly ever wait</h1>
<p>Five inspection mornings on the made-up process plant, {total:.0f} jobs in all, compared with handing out one or two priority items at a time. Averages over {d["days"]:,} simulated versions of each morning. Percentages of time are of the whole paid shift: {TOT["people"]} people x {TOT["one_shift_min"]:.0f} minutes, {TOT["shift_min"]:,.0f} in all.</p>{bars}</div></header>
<section class="band slab"><div><h2>What the plan does less well</h2><ul>
<li><b>It leaves more idle time:</b> {share("plan", "idle_min")} of the shift, against {share("radio", "idle_min")} with a careful dispatcher. Nearly all of it comes after the last job. The time saved on walking has not been given new work, so it shows up here.</li>
<li><b>It can miss a hold point.</b> The plan misses {m("plan", "hold_points_left"):.1f} on average over the five mornings, and the dispatchers none, because they always hand out hold points first. The plan puts them where the walk is shortest, which can be late in the shift. When earlier jobs overrun, there may be no time left.</li>
<li><b>Following it blindly is worse:</b> {m("blind", "hold_points_left"):.1f} missed. The numbers on this page assume that somebody running late leaves out a smaller job to protect a hold point.</li>
<li><b>Work is less evenly spread than with a careful dispatcher:</b> {m("plan", "uneven_min"):.0f} against {m("radio", "uneven_min"):.0f} minutes in the most uneven phase. A dispatcher gives work to whoever is free, which corrects itself when jobs overrun. A fixed plan does not.</li>
<li><b>It does not get many more jobs done than a careful dispatcher:</b> {m("plan", "jobs_done"):.1f} against {m("radio", "jobs_done"):.1f}. The gain is in walking and waiting.</li></ul></div></section>
<section class="band"><div><h2>Every metric, with its variance</h2><p>Bold figures are averages, with their share of the total beside them. Below are the standard deviation and the variance from one simulated morning to the next.</p><p id="total"></p>
<div class="pick" id="which" role="group" aria-label="Phase"></div><div class="scroll"><table><thead><tr><th class="name">Metric</th>{"".join(f'<th class="n">{l}</th>' for _, l in WAYS)}<th class="n">Plan minus careful dispatcher</th><th class="n">Plan minus back to the gate</th></tr></thead><tbody id="rows"></tbody></table></div>
<p><small>For all five phases together, unevenness and the longest wait are those of the worst phase. The variance of a total is in squared units.</small></p></div></section>
<section class="band slab"><div><h2>What was compared</h2><ul>
<li><b>The same for all:</b> inspectors, jobs, appointments, walkways and the same random days. A job takes its standard time times a random factor, with a standard deviation of {d["cv"]:.0%}. That figure is an assumption.</li>
<li><b>Careful dispatcher:</b> gives one or two items by radio, highest priority first, without looking at the way there. Appointments are handed out 15 minutes ahead.</li>
<li><b>Back to the gate:</b> the same, but everybody walks back for the next items, and gets an appointment as soon as it is on top of the pile.</li>
<li><b>Everybody</b> starts a job only if it should end within the shift.</li>
<li><b>Idle</b> is all paid time without inspecting or walking: waiting for an appointment, plus what is left of the shift after the last job. Inspecting, walking and idle time add up to the paid shift plus overtime.</li>
<li><b>Distance</b> has no total of its own, so it has no share. Its share of the shift is the walking time.</li>
<li><b>Walkways:</b> distance follows walkways and stairs. Climbing one level counts as 30 m, as in the kit.</li>
<li><b>Your real legacy process was not measured.</b> The two dispatchers are models of it. Real records of who went where and when would replace them.</li></ul></div></section>
<script>{{
const D=__D__,R=__R__,N=__N__,f=(x,n)=>{{const r=x.toLocaleString('en',{{minimumFractionDigits:n,maximumFractionDigits:n}});return /^-0(\\.0*)?$/.test(r)?r.slice(1):r}},$=i=>document.getElementById(i);
const show=p=>{{const d=D[p],t=N[p];$('total').textContent=`Shares are of ${{f(t.shift_min,0)}} minutes of paid shift (${{t.people}} people), of one shift of ${{f(t.one_shift_min,0)}} minutes for the longest wait and unevenness, of ${{t.jobs}} jobs and of ${{t.hold_points}} hold points.`;$('which').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.p==p));
$('rows').innerHTML=R.map(([k,l,n,of])=>`<tr><td class="name">${{l}}</td>`+['plan','radio','paper'].map(w=>{{const x=d[w][k],v=x.variance;return`<td class="n"><b>${{f(x.mean,n)}}</b>${{of?` <span class="pc">(${{f(100*x.mean/N[p][of],1)}}%)</span>`:''}}<small>SD ${{f(x.sd,n||1)}}<br>var ${{f(v,v<100?1:0)}}</small></td>`}}).join('')+['radio','paper'].map(w=>{{const a=d.plan[k].mean,b=d[w][k].mean,e=a-b;return`<td class="n">${{e>0?'+':''}}${{f(e,n)}}<small>${{b>.05?(e>0?'+':'')+f(100*e/b,0)+'% change':''}}</small></td>`}}).join('')+'</tr>').join('')}};
$('which').innerHTML=Object.keys(D).map(p=>`<button data-p="${{p.replace('&','&amp;')}}">${{p.replace('&','&amp;')}}</button>`).join('');$('which').onclick=e=>{{const b=e.target.closest('button');if(b)show(b.dataset.p)}};show('All five together');
}}</script></body></html>"""
keep = {p: {w: {k: {q: round(r[w][k][q], 4) for q in ("mean", "sd", "variance")} for k, *_ in ROWS} for w, _ in WAYS} for p, r in [*d["phases"].items()][-1:] + [*d["phases"].items()][:-1]}
page = page.replace("__D__", json.dumps(keep, separators=(",", ":"))).replace("__R__", json.dumps(ROWS)).replace("__N__", json.dumps(d["totals"]))
pathlib.Path(sys.argv[1]).write_text(page, "utf8")
