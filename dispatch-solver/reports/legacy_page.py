"""The page for reports/legacy.json and reports/crew*.json (one for each set of finding times):  python reports/legacy_page.py out.html"""
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
d = json.loads((ROOT / "reports/legacy.json").read_text())
crew = {w: {} for w in d["find"]}
for x in sorted((ROOT / "reports").glob("crew*.json")):
    x = json.loads(x.read_text())
    for w, f in x["find"].items():
        crew[w][f"{f:g}"] = {n: {k: v[k][w] for k in ("until_done", "one_shift")} for n, v in x["crew"].items()}
css = re.search(r"<style>.*?</style>", (ROOT / "reports/template.html").read_text("utf8"), re.S)[0]
# name, words, decimals, what it is a share of
ROWS = [("inspecting_min", "Inspecting, min", 0, "shift_min"), ("finding_min", "Finding the thing to inspect, min", 0, "shift_min"), ("walking_min", "Walking, min", 1, "shift_min"), ("idle_min", "Idle, min", 0, "shift_min"), ("waiting_min", "Idle: waiting for an appointment, min", 1, "shift_min"), ("unused_min", "Idle: finished before the end of the shift, min", 0, "shift_min"), ("overtime_min", "Overtime, min", 1, "shift_min"),
        ("waited_longest_min", "Longest single wait, min", 1, "one_shift_min"), ("uneven_min", "Unevenness between people, min", 1, "one_shift_min"),
        ("jobs_done", "Jobs done", 1, "jobs"), ("jobs_left", "Jobs not done", 1, "jobs"), ("hold_points_left", "Hold points missed", 2, "hold_points"), ("distance_m", "Distance walked, m", 0, ""), ("distance_per_job_m", "Distance for each job done, m", 1, "")]
names = [*d["phases"]]
names = names[-1:] + names[:-1]
keep = {n: {w: {f: [x for k, *_ in ROWS for x in (round(v[k][0], 2), round(v[k][1], 2))] for f, v in r.items()} for w, r in d["phases"][n].items()} for n in names}
page = r"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Plan against legacy dispatch</title>
<meta name="claude:search" content="Report that compares a planned inspection day on a process plant with handing out one or two priority items at a time without a plan. Sliders set how long it takes to find the thing to inspect for each method. Bars and tables show finding, walking, idle time, jobs done and hold points with mean and variance, and wall time, person-hours and productive time for one to five people. White page, black type, blue and orange bars. Also: dispatch simulation, crew size, baseline comparison.">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400;500;700&display=swap">
__CSS__<style>.bar{grid-template-columns:minmax(120px,15em) minmax(0,1fr) 9em}.bar small{font-weight:400;grid-column:auto;margin:0}.pc{color:var(--ink);font-weight:500}td.n{white-space:nowrap}td small{display:block}.scroll .name{background:var(--bg)}
.find{display:grid;grid-template-columns:minmax(120px,15em) minmax(0,1fr) 9em;gap:4px 12px;align-items:center;margin:14px 0 28px;max-width:none}.find input{width:100%;min-height:44px;accent-color:var(--a);margin:0}.find output{text-align:end;font-weight:500;font-variant-numeric:tabular-nums}
@media(max-width:760px){.bar,.find{grid-template-columns:minmax(0,8em) minmax(0,1fr) 8em}.find{grid-template-columns:minmax(0,8em) minmax(0,1fr) 4em}}@media(max-width:600px){.scroll .name{position:sticky;inset-inline-start:0;width:32vw}}</style></head><body>
<header class="band"><div><h1 id="head"></h1><p id="intro"></p>
<h2>Minutes to find the thing to inspect</h2><p>Time spent at the place, before each job, looking for the right flange, tag or panel. Move the sliders to your own numbers. The starting values: __FP__ with an interactive map, __FR__ when a dispatcher talks you in by radio, __FN__ with nothing. <a href="https://itc.scix.net/paper/w78-2014-paper-106">One small experiment</a> found that locating objects took 2.6 times as long with paper as with a tablet that pointed them out. That supports the ratio of the first and the last value, not the minutes. The radio value is a guess between them.</p>
<div class="pick" id="sets" role="group" aria-label="Ready-made settings"></div><div class="find" id="find"></div><div id="bars"></div></div></header>
<section class="band slab"><div><h2>What the plan does less well</h2><ul id="worse"></ul></div></section>
<section class="band"><div><h2>E&amp;I with one to five people</h2><p>Everybody is paid until the last one is back. Productive time is the share of paid time spent inspecting. <span id="crewfind"></span></p>
<div class="pick" id="how" role="group" aria-label="Method"></div>
<h3>Until everything is done, however long it takes</h3><div class="scroll"><table><thead><tr><th class="name">People</th><th class="n">Wall time</th><th class="n">Person-hours</th><th class="n">Productive</th><th class="n">Finding</th><th class="n">Walking</th><th class="n">Idle</th></tr></thead><tbody id="free"></tbody></table></div>
<h3>In one 4-hour morning</h3><div class="scroll"><table><thead><tr><th class="name">People</th><th class="n">Jobs done</th><th class="n">Hold points missed</th><th class="n">Person-hours</th><th class="n">Productive</th><th class="n">Idle</th></tr></thead><tbody id="shift"></tbody></table></div>
<p><small>Averages, with the standard deviation behind the ± sign. No breaks are counted. A wall time over 4 hours runs past a normal morning.</small></p></div></section>
<section class="band"><div><h2>Every metric, with its variance</h2><p>Bold figures are averages, with their share of the total beside them. Below are the standard deviation and the variance from one simulated morning to the next. The sliders at the top change this table too.</p><p id="total"></p>
<div class="pick" id="which" role="group" aria-label="Phase"></div><div class="scroll"><table><thead><tr><th class="name">Metric</th><th class="n">Plan and interactive map</th><th class="n">No plan, by radio</th><th class="n">No plan, nothing</th><th class="n">Plan minus radio</th><th class="n">Plan minus nothing</th></tr></thead><tbody id="rows"></tbody></table></div>
<p><small>For all five phases together, unevenness and the longest wait are those of the worst phase. The variance of a total is in squared units.</small></p></div></section>
<section class="band slab"><div><h2>What was compared</h2><ul>
<li><b>The same for all:</b> inspectors, jobs, appointments, walkways and the same random days. A job takes its standard time times a random factor, with a standard deviation of __CV__. For finding, it is __FCV__. Both are assumptions.</li>
<li><b>The experiment on finding:</b> eight people each located six objects in one hospital room, in 2:08 minutes with the tablet and 5:36 with paper work orders (Gheisari and others, 2014). A plant is larger, with more things that look alike.</li>
<li><b>Finding</b> happens at every job, also when two are at the same place, and can be done before an appointment starts. The routes of the plan were made again for every slider value, with the finding time in them.</li>
<li><b>By radio:</b> a careful dispatcher gives one or two items by radio, highest priority first, without looking at the way there. Appointments are handed out 15 minutes ahead.</li>
<li><b>Nothing:</b> no radio and no map. The same, but everybody walks back for the next items, and gets an appointment as soon as it is on top of the pile.</li>
<li><b>Everybody</b> starts a job only if it should end within the shift.</li>
<li><b>Idle</b> is all paid time without inspecting, finding or walking: waiting for an appointment, plus what is left of the shift after the last job. The four add up to the paid shift plus overtime.</li>
<li><b>Distance</b> follows walkways and stairs. Climbing one level counts as 30 m, as in the kit.</li>
<li><b>Your real legacy process was not measured.</b> The two dispatchers are models of it. Real records of who went where and when would replace them.</li></ul></div></section>
<script>{
const D=__D__,R=__R__,N=__N__,C=__C__,F=__F__,DAYS=__DAYS__,ALL='All five together',W=[['plan','Plan and interactive map'],['radio','No plan, by radio'],['paper','No plan, nothing']],$=i=>document.getElementById(i),esc=s=>s.replace('&','&amp;');
const f=(x,n)=>{const r=x.toLocaleString('en',{minimumFractionDigits:n,maximumFractionDigits:n});return /^-0(\.0*)?$/.test(r)?r.slice(1):r},I=Object.fromEntries(R.map((r,i)=>[r[0],i])),OF=Object.fromEntries(R.map(r=>[r[0],r[3]]));
const SETS=[['Best estimate',Object.values(F)],['10 min without a map',['1','10','10']],['10 min for all',['10','10','10']]];let phase=ALL,how='plan',CF={...F};
const get=(p,w,k)=>{const v=D[p][w][F[w=='blind'?'plan':w]];return[v[2*I[k]],v[2*I[k]+1]]},m=(w,k)=>get(ALL,w,k)[0],share=(w,k)=>f(100*m(w,k)/N[ALL][OF[k]],1)+'%';
const top=()=>{const t=N[ALL],cut=100*(1-m('plan','walking_min')/m('radio','walking_min')),fd=100*(m('radio','finding_min')-m('plan','finding_min'))/t.shift_min;
$('head').textContent=`With a plan, inspectors walk ${f(cut,0)}% less`+(fd>.5?` and spend ${f(100*(1-m('plan','finding_min')/m('radio','finding_min')),0)}% less time looking for things`:'');
$('intro').textContent=`Five inspection mornings on the made-up process plant, ${t.jobs} jobs in all, compared with handing out one or two priority items at a time. Averages over ${f(DAYS,0)} simulated versions of each morning. Percentages of time are of the whole paid shift: ${t.people} people x ${t.one_shift_min} minutes, ${f(t.shift_min,0)} in all.`;
$('bars').innerHTML=[['inspecting_min','Inspecting',0,'min'],['finding_min','Finding the thing to inspect',0,'min'],['walking_min','Walking',0,'min'],['idle_min','Idle, waiting or finished early',0,'min'],['jobs_left','Jobs not done',1,'jobs']].map(([k,l,n,u])=>{const x=Math.max(.001,...W.map(w=>m(w[0],k)));return`<h3>${l}</h3>`+W.map(([w,t])=>`<div class="bar"><div>${t}</div><span style="width:${100*m(w,k)/x}%${w=='plan'?'':';background:var(--b)'}"></span><b>${share(w,k)}<small> ${f(m(w,k),n)} ${u}</small></b></div>`).join('')}).join('');
const L=[],a=k=>m('plan',k),b=k=>m('radio',k);
if(a('idle_min')>b('idle_min')+5)L.push(`<b>It leaves more idle time:</b> ${share('plan','idle_min')} of the shift, against ${share('radio','idle_min')} with a radio dispatcher. Nearly all of it comes after the last job. The time saved has not been given new work, so it shows up here.`);
if(a('hold_points_left')>b('hold_points_left')+.02)L.push(`<b>It misses more hold points:</b> ${f(a('hold_points_left'),1)} on average over the five mornings, against ${f(b('hold_points_left'),1)} with a radio dispatcher, who always hands them out first. The plan puts them where the walk is shortest, which can be late in the shift. When earlier jobs overrun, there may be no time left.`);
if(m('blind','hold_points_left')>a('hold_points_left')+.02)L.push(`<b>Following it blindly is worse:</b> ${f(m('blind','hold_points_left'),1)} missed. The numbers on this page assume that somebody running late leaves out a smaller job to protect a hold point.`);
if(a('uneven_min')>b('uneven_min')+1)L.push(`<b>Work is less evenly spread than with a radio dispatcher:</b> ${f(a('uneven_min'),0)} against ${f(b('uneven_min'),0)} minutes in the most uneven phase. A dispatcher gives work to whoever is free, which corrects itself when jobs overrun. A fixed plan does not.`);
if(a('jobs_done')<b('jobs_done')+3)L.push(`<b>It does not get many more jobs done than a radio dispatcher:</b> ${f(a('jobs_done'),1)} against ${f(b('jobs_done'),1)}. The gain is in time saved.`);
$('worse').innerHTML=(L.length?L:['Nothing on this page, at these finding times.']).map(x=>`<li>${x}</li>`).join('')};
const table=()=>{const p=phase,t=N[p];$('total').textContent=`Shares are of ${f(t.shift_min,0)} minutes of paid shift (${t.people} people), of one shift of ${f(t.one_shift_min,0)} minutes for the longest wait and unevenness, of ${t.jobs} jobs and of ${t.hold_points} hold points.`;$('which').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.p==p));
$('rows').innerHTML=R.map(([k,l,n,of])=>`<tr><td class="name">${l}</td>`+W.map(([w])=>{const[x,s]=get(p,w,k),v=s*s;return`<td class="n"><b>${f(x,n)}</b>${of?` <span class="pc">(${f(100*x/t[of],1)}%)</span>`:''}<small>SD ${f(s,n||1)}<br>var ${f(v,v<100?1:0)}</small></td>`}).join('')+['radio','paper'].map(w=>{const b=get(p,w,k)[0],e=get(p,'plan',k)[0]-b;return`<td class="n">${e>0?'+':''}${f(e,n)}<small>${b>.05?(e>0?'+':'')+f(100*e/b,0)+'% change':''}</small></td>`}).join('')+'</tr>').join('')};
const people=()=>{$('crewfind').textContent=`Finding takes ${CF.plan} min a job with the plan, ${CF.radio} by radio and ${CF.paper} with nothing. The ready-made settings at the top change this part; the sliders do not.`;$('how').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.w==how));
const c=(v,k,n,u,d=1)=>`<td class="n">${f(v[k][0]/d,n)}${u} <small>± ${f(v[k][1]/d,n)}</small></td>`,each=(kind,g)=>Object.keys(C[how][CF[how]]).map(n=>`<tr><td class="name">${n}</td>${g(C[how][CF[how]][n][kind])}</tr>`).join('');
$('free').innerHTML=each('until_done',v=>c(v,'wall_min',1,' h',60)+c(v,'person_hours',1,'')+c(v,'productive_pct',0,'%')+c(v,'finding_min',0,' min')+c(v,'walking_min',0,' min')+c(v,'idle_min',0,' min'));
$('shift').innerHTML=each('one_shift',v=>c(v,'jobs_done',1,'')+c(v,'hold_points_left',2,'')+`<td class="n">${f(v.person_hours[0],0)}</td>`+c(v,'productive_pct',0,'%')+c(v,'idle_min',0,' min'))};
$('find').innerHTML=W.map(([w,l])=>`<label for="s-${w}">${l}</label><input type="range" id="s-${w}" data-w="${w}" min="0" max="${Object.keys(D[ALL][w]).length-1}" step="1"><output for="s-${w}" id="o-${w}"></output>`).join('');
const vals=Object.keys(D[ALL].plan).sort((a,b)=>a-b);$('sets').innerHTML=SETS.map((s,i)=>`<button data-i="${i}">${s[0]}: ${s[1].join(' / ')}</button>`).join('');$('sets').onclick=e=>{const b=e.target.closest('button');if(b){W.forEach(([w],i)=>F[w]=SETS[b.dataset.i][1][i]);CF={...F};draw();people()}};const draw=()=>{for(const[w]of W){$('o-'+w).textContent=F[w]+' min';$('s-'+w).setAttribute('aria-valuetext',F[w]+' minutes');$('s-'+w).value=vals.indexOf(F[w])}$('sets').querySelectorAll('button').forEach((b,i)=>b.setAttribute('aria-pressed',SETS[i][1].join()==Object.values(F).join()));top();table()};
for(const[w]of W)$('s-'+w).oninput=e=>{F[w]=vals[e.target.value];draw()};
$('which').innerHTML=Object.keys(D).map(p=>`<button data-p="${esc(p)}">${esc(p)}</button>`).join('');$('which').onclick=e=>{const b=e.target.closest('button');if(b){phase=b.dataset.p;table()}};
$('how').innerHTML=W.map(([w,l])=>`<button data-w="${w}">${l}</button>`).join('');$('how').onclick=e=>{const b=e.target.closest('button');if(b){how=b.dataset.w;people()}};
draw();people();
}</script></body></html>"""
js = lambda x: json.dumps(x, separators=(",", ":"))
for a, b in {"CSS": css, "D": js(keep), "R": js(ROWS), "N": js(d["totals"]), "C": js(crew), "F": js({k: f"{v:g}" for k, v in d["find"].items()}), "DAYS": str(d["days"]), "FP": f"{d['find']['plan']:g}", "FR": f"{d['find']['radio']:g}", "FN": f"{d['find']['paper']:g}", "CV": f"{d['cv']:.0%}", "FCV": f"{d['find_cv']:.0%}"}.items():
    page = page.replace(f"__{a}__", b)
pathlib.Path(sys.argv[1]).write_text(page, "utf8")
