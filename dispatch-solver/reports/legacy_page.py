"""The page for reports/legacy.json:  python reports/legacy_page.py out.html"""
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
d = json.loads((ROOT / "reports/legacy.json").read_text())
css = re.search(r"<style>.*?</style>", (ROOT / "reports/template.html").read_text("utf8"), re.S)[0]
# name, words, decimals, what it is a share of
ROWS = [("inspecting_min", "Inspecting, min", 0, "shift_min"), ("finding_min", "Finding the thing to inspect, min", 0, "shift_min"), ("walking_min", "Walking, min", 1, "shift_min"), ("idle_min", "Idle, min", 0, "shift_min"), ("waiting_min", "Idle: waiting for an appointment, min", 1, "shift_min"), ("unused_min", "Idle: finished before the end of the shift, min", 0, "shift_min"), ("overtime_min", "Overtime, min", 1, "shift_min"),
        ("waited_longest_min", "Longest single wait, min", 1, "one_shift_min"), ("uneven_min", "Unevenness between people, min", 1, "one_shift_min"),
        ("jobs_done", "Jobs done", 1, "jobs"), ("jobs_left", "Jobs not done", 1, "jobs"), ("hold_points_left", "Hold points missed", 2, "hold_points"), ("distance_m", "Distance walked, m", 0, ""), ("distance_per_job_m", "Distance for each job done, m", 1, "")]
names = [*d["totals"]]
names = names[-1:] + names[:-1]
at = [d["metrics"].index(k) * 2 + x for k, *_ in ROWS for x in (0, 1)]
# D[phase][way][finding|speed]: mean and standard deviation of every row; C[kind][way][people][finding|speed] in the same way
keep = {n: {w: {k: [round(v["phases"][n][w][x], 2) for x in at] for k, v in d["grid"].items()} for w in ("plan", "blind", "grid", "radio", "paper")} for n in names}
first = next(iter(d["grid"].values()))["crew"]
crew = {kind: {w: {n: {k: v["crew"][kind][w][n] for k, v in d["grid"].items()} for n in first[kind][w]} for w in first[kind]} for kind in first}


def small_map(n, m):
    """The rectangles of a grid for n people, with their jobs."""
    x0, y0, x1, y1 = (f(a[k] for a in m["areas"]) for k, f in enumerate((min, min, max, max)))
    sx = lambda x: round((x - x0) / (x1 - x0) * 300 + 10, 1)
    sy = lambda y: round((y1 - y) / (y1 - y0) * 130 + 10, 1)
    out = ""
    for k, (a, jobs) in enumerate(zip(m["areas"], m["jobs"])):
        out += f'<rect x="{sx(a[0])}" y="{sy(a[3])}" width="{sx(a[2]) - sx(a[0]):.1f}" height="{sy(a[1]) - sy(a[3]):.1f}"/>' + "".join(f'<circle class="p{k}" cx="{sx(x)}" cy="{sy(y)}" r="4"/>' for x, y in jobs)
    return f'<figure><figcaption>{n} people</figcaption><svg viewBox="0 0 320 150" role="img" aria-label="Site cut into {n} rectangles, one for each person">{out}</svg></figure>'


page = r"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Plan against legacy dispatch</title>
<meta name="claude:search" content="Report that compares a planned inspection day on a process plant with handing out one or two priority items at a time without a plan. Sliders set how long it takes to find the thing to inspect and how fast people walk. A grid tactic gives each inspector one area. Bars and tables show finding, walking, idle time, jobs done and hold points with mean and variance, and wall time, person-hours and productive time for one to five people. White page, black type, blue and orange bars. Also: dispatch simulation, crew size, baseline comparison.">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400;500;700&display=swap">
__CSS__<style>.bar{grid-template-columns:minmax(120px,15em) minmax(0,1fr) 12em}.bar small{font-weight:400;grid-column:auto;margin:0}.pc{color:var(--ink);font-weight:500}td.n{white-space:nowrap}td small{display:block}.scroll .name{background:var(--bg)}
.slab .scroll .name{background:var(--slab)}.maps{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:16px 24px;max-width:none}.maps figure{margin:0}.maps svg{width:100%;height:auto;display:block}.maps figcaption{font-weight:500;padding-bottom:4px}.maps rect{fill:none;stroke:var(--ink);stroke-width:1.5}.maps circle{fill:var(--a)}.maps .p1,.maps .p3{fill:var(--b)}.find{display:grid;grid-template-columns:minmax(120px,15em) minmax(0,1fr) 12em;gap:4px 12px;align-items:center;margin:14px 0 28px;max-width:none}.find input{width:100%;min-height:44px;accent-color:var(--a);margin:0}.find output{text-align:end;font-weight:500;font-variant-numeric:tabular-nums}
@media(max-width:760px){.bar,.find{grid-template-columns:minmax(0,7em) minmax(0,1fr) 7em}.find{grid-template-columns:minmax(0,8em) minmax(0,1fr) 5em}}@media(max-width:600px){.scroll .name{position:sticky;inset-inline-start:0;width:32vw}}</style></head><body>
<header class="band"><div><h1 id="head"></h1><p id="intro"></p>
<h2>Finding time and walking speed</h2><p>Finding is the time spent at the place, before each job, looking for the right flange, tag or panel. All starting values are assumptions. <a href="https://itc.scix.net/paper/w78-2014-paper-106">One small experiment</a> found that locating objects took 2.6 times as long with paper as with a tablet that pointed them out.</p>
<div class="pick" id="sets" role="group" aria-label="Ready-made settings"></div><div class="find" id="find"></div><div id="bars"></div></div></header>
<section class="band slab"><div><h2>What the plan does less well</h2><ul id="worse"></ul></div></section>
<section class="band"><div><h2>Grid it out: one area for each person</h2><p>The solver can cut the site into one rectangle for each person of a team of up to five, with about the same work in each, and then plan the way inside. Everybody knows their own area for the whole shift. A job that needs a skill its owner lacks, or that does not fit in their shift, goes to somebody else. Here E&amp;I, by number of people:</p>
<div class="maps">__MAPS__</div><p id="gridsays"></p></div></section>
<section class="band slab"><div><h2>E&amp;I with one to five people</h2><p>Everybody's time counts until the last one is back. Productive is the % of time spent inspecting. The sliders at the top change this part too.</p>
<div class="pick" id="how" role="group" aria-label="Method"></div>
<h3>Until everything is done, however long it takes</h3><div class="scroll"><table><thead><tr><th class="name">People</th><th class="n">Wall time</th><th class="n">Person-hours</th><th class="n">Productive</th><th class="n">Finding</th><th class="n">Walking</th><th class="n">Idle</th></tr></thead><tbody id="free"></tbody></table></div>
<h3>In one 4-hour morning</h3><div class="scroll"><table><thead><tr><th class="name">People</th><th class="n">Jobs done</th><th class="n">Hold points missed</th><th class="n">Person-hours</th><th class="n">Productive</th><th class="n">Idle</th></tr></thead><tbody id="shift"></tbody></table></div>
<p><small>Averages, with the standard deviation behind the ± sign. No breaks are counted. A wall time over 4 hours runs past a normal morning.</small></p></div></section>
<section class="band"><div><h2>Every metric, with its variance</h2><p>Bold figures are averages, with their share of the total beside them. Below are the standard deviation and the variance from one simulated morning to the next. The sliders at the top change this table too.</p><p id="total"></p>
<div class="pick" id="which" role="group" aria-label="Phase"></div><div class="scroll"><table><thead><tr><th class="name">Metric</th><th class="n">Plan and map</th><th class="n">Grid, plan and map</th><th class="n">No plan, by radio</th><th class="n">No plan, nothing</th><th class="n">Plan minus grid</th><th class="n">Plan minus radio</th><th class="n">Plan minus nothing</th></tr></thead><tbody id="rows"></tbody></table></div>
<p><small>For all five phases together, unevenness and the longest wait are those of the worst phase. The variance of a total is in squared units.</small></p></div></section>
<section class="band slab"><div><h2>What was compared</h2><ul>
<li><b>The same for all:</b> inspectors, jobs, appointments, walkways and the same random days. A job takes its standard time times a random factor, with a standard deviation of __CV__. For finding, it is __FCV__. Both are assumptions.</li>
<li><b>The experiment on finding:</b> eight people each located six objects in one hospital room, in 2:08 minutes with the tablet and 5:36 with paper work orders (Gheisari and others, 2014). A plant is larger, with more things that look alike.</li>
<li><b>Finding</b> happens at every job, also when two are at the same place, and can be done before an appointment starts. The routes of both plans were made again for every pair of slider values.</li>
<li><b>By radio:</b> a careful dispatcher gives one or two items by radio, highest priority first, without looking at the way there. Appointments are handed out 15 minutes and the finding time ahead.</li>
<li><b>Nothing:</b> no radio and no map. The same, but everybody walks back for the next items, and gets an appointment as soon as it is on top of the pile.</li>
<li><b>Everybody</b> starts a job only if it should end within the shift.</li>
<li><b>Idle</b> is all time without inspecting, finding or walking: waiting for an appointment, plus what is left of the shift after the last job. The four add up to the shift plus overtime.</li>
<li><b>Distance</b> follows walkways and stairs. Climbing one level counts as 30 m, as in the kit.</li>
<li><b>Your real legacy process was not measured.</b> The two dispatchers are models of it. Real records of who went where and when would replace them.</li></ul></div></section>
<script>{
const D=__D__,R=__R__,N=__N__,C=__C__,F=__F__,DAYS=__DAYS__,ALL='All five together',W=[['plan','Plan and map'],['grid','Grid, plan and map'],['radio','No plan, by radio'],['paper','No plan, nothing']],PLAIN={radio:1,paper:1},$=i=>document.getElementById(i),esc=s=>s.replace('&','&amp;');
const f=(x,n)=>{const r=x.toLocaleString('en',{minimumFractionDigits:n,maximumFractionDigits:n});return /^-0(\.0*)?$/.test(r)?r.slice(1):r},I=Object.fromEntries(R.map((r,i)=>[r[0],i])),OF=Object.fromEntries(R.map(r=>[r[0],r[3]]));
const FI=__FINDS__,SP=__SPEEDS__,SL=[['plan','Finding with a map',FI],['radio','Finding by radio',FI],['paper','Finding with nothing',FI],['speed','Walking speed',SP]],SETS=[['Start',['1','10','10']],['10 min for all',['10','10','10']],['30 min without a map',['1','30','30']],['Small experiment',['1','2','3']]];let phase=ALL,how='plan';const at=w=>F[w=='radio'||w=='paper'?w:'plan']+'|'+F.speed;
const get=(p,w,k)=>{const v=D[p][w][at(w)];return[v[2*I[k]],v[2*I[k]+1]]},m=(w,k)=>get(ALL,w,k)[0],share=(w,k)=>f(100*m(w,k)/N[ALL][OF[k]],1)+'%';
const top=()=>{const t=N[ALL],cut=100*(1-m('plan','walking_min')/m('radio','walking_min')),fd=100*(m('radio','finding_min')-m('plan','finding_min'))/t.shift_min;
$('head').textContent=`With a plan, inspectors walk ${f(cut,0)}% less`+(fd>.5?` and spend ${f(100*(1-m('plan','finding_min')/m('radio','finding_min')),0)}% less time looking for things`:'');
$('intro').textContent=`Five inspection mornings on the made-up process plant, ${t.jobs} jobs in all, compared with handing out one or two priority items at a time. Averages over ${f(DAYS,0)} simulated versions of each morning. % of time is out of ${t.people} people x ${t.one_shift_min} minutes.`;
$('bars').innerHTML=[['inspecting_min','Inspecting',0,'min'],['finding_min','Finding the thing to inspect',0,'min'],['walking_min','Walking',0,'min'],['idle_min','Idle, waiting or finished early',0,'min'],['jobs_left','Jobs not done',1,'jobs']].map(([k,l,n,u])=>{const x=Math.max(.001,...W.map(w=>m(w[0],k)));return`<h3>${l}</h3>`+W.map(([w,t])=>`<div class="bar"><div>${t}</div><span style="width:${100*m(w,k)/x}%${PLAIN[w]?';background:var(--b)':''}"></span><b>${share(w,k)}${OF[k]=='shift_min'?' of time':''}<small> ${f(m(w,k),n)} ${u}</small></b></div>`).join('')}).join('');
const L=[],a=k=>m('plan',k),b=k=>m('radio',k);
if(a('idle_min')>b('idle_min')+5)L.push(`<b>It leaves more idle time:</b> ${share('plan','idle_min')} of time, against ${share('radio','idle_min')} with a radio dispatcher. Nearly all of it comes after the last job. The time saved has not been given new work, so it shows up here.`);
if(a('hold_points_left')>b('hold_points_left')+.02)L.push(`<b>It misses more hold points:</b> ${f(a('hold_points_left'),1)} on average over the five mornings, against ${f(b('hold_points_left'),1)} with a radio dispatcher, who always hands them out first. The plan puts them where the walk is shortest, which can be late in the shift. When earlier jobs overrun, there may be no time left.`);
if(m('blind','hold_points_left')>a('hold_points_left')+.02)L.push(`<b>Following it blindly is worse:</b> ${f(m('blind','hold_points_left'),1)} missed. The numbers on this page assume that somebody running late leaves out a smaller job to protect a hold point.`);
if(a('uneven_min')>b('uneven_min')+1)L.push(`<b>Work is less evenly spread than with a radio dispatcher:</b> ${f(a('uneven_min'),0)} against ${f(b('uneven_min'),0)} minutes in the most uneven phase. A dispatcher gives work to whoever is free, which corrects itself when jobs overrun. A fixed plan does not.`);
if(a('jobs_done')<b('jobs_done')+3)L.push(`<b>It does not get many more jobs done than a radio dispatcher:</b> ${f(a('jobs_done'),1)} against ${f(b('jobs_done'),1)}. The gain is in time saved.`);
$('worse').innerHTML=(L.length?L:['Nothing on this page, at these finding times.']).map(x=>`<li>${x}</li>`).join('')};
const table=()=>{const p=phase,t=N[p];$('total').textContent=`Shares are of ${f(t.shift_min,0)} minutes of time (${t.people} people), of one shift of ${f(t.one_shift_min,0)} minutes for the longest wait and unevenness, of ${t.jobs} jobs and of ${t.hold_points} hold points.`;$('which').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.p==p));
$('rows').innerHTML=R.map(([k,l,n,of])=>`<tr><td class="name">${l}</td>`+W.map(([w])=>{const[x,s]=get(p,w,k),v=s*s;return`<td class="n"><b>${f(x,n)}</b>${of?` <span class="pc">(${f(100*x/t[of],1)}%)</span>`:''}<small>SD ${f(s,n||1)}<br>var ${f(v,v<100?1:0)}</small></td>`}).join('')+['grid','radio','paper'].map(w=>{const b=get(p,w,k)[0],e=get(p,'plan',k)[0]-b;return`<td class="n">${e>0?'+':''}${f(e,n)}<small>${b>.05?(e>0?'+':'')+f(100*e/b,0)+'% change':''}</small></td>`}).join('')+'</tr>').join('')};
const people=()=>{$('how').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.w==how));
const K=__K__,cell=(kind,w,n)=>{const v=C[kind][w][n][at(w)];return Object.fromEntries(K.map((k,i)=>[k,[v[2*i],v[2*i+1]]]))},c=(v,k,n,u,d=1)=>`<td class="n">${f(v[k][0]/d,n)}${u} <small>± ${f(v[k][1]/d,n)}</small></td>`,N5=Object.keys(C.until_done.plan),each=(kind,g)=>N5.map(n=>`<tr><td class="name">${n}</td>${g(cell(kind,how,n),n)}</tr>`).join('');
$('free').innerHTML=each('until_done',(v,n)=>c(v,'wall_min',1,' h',60)+c(v,'wall_min',1,'',60/n)+c(v,'productive_pct',0,'%')+c(v,'finding_min',0,' min')+c(v,'walking_min',0,' min')+c(v,'idle_min',0,' min'));
$('shift').innerHTML=each('one_shift',(v,n)=>c(v,'jobs_done',1,'')+c(v,'hold_points_left',2,'')+`<td class="n">${4*n}</td>`+c(v,'productive_pct',0,'%')+c(v,'idle_min',0,' min'));
const g=m('grid','walking_min')-m('plan','walking_min'),jd=m('grid','jobs_done')-m('plan','jobs_done'),h=w=>f(cell('until_done',w,'5').wall_min[0]/60,1);
$('gridsays').textContent=`What the areas cost against the free plan, over all five phases at these settings: ${f(Math.abs(g),0)} minutes ${g<0?'less':'more'} walking and ${f(Math.abs(jd),1)} jobs ${jd<0?'fewer':'more'} done. For E&I with five people, everything is done in ${h('grid')} hours with the grid, ${h('plan')} with the free plan and ${h('radio')} by radio.`};
$('sets').innerHTML=SETS.map((s,i)=>`<button data-i="${i}">${s[0]}: ${s[1].join(' / ')}</button>`).join('');$('sets').onclick=e=>{const b=e.target.closest('button');if(b){['plan','radio','paper'].forEach((w,i)=>F[w]=SETS[b.dataset.i][1][i]);draw()}};
$('find').innerHTML=SL.map(([w,l,v])=>`<label for="s-${w}">${l}</label><input type="range" id="s-${w}" min="0" max="${v.length-1}" step="1"><output for="s-${w}" id="o-${w}"></output>`).join('');
const draw=()=>{for(const[w,,v]of SL){const t=w=='speed'?`${F[w]} m/s (${f(3.6*F[w],1)} km/h)`:F[w]+' min';$('o-'+w).textContent=t;$('s-'+w).setAttribute('aria-valuetext',t);$('s-'+w).value=v.indexOf(F[w])}$('sets').querySelectorAll('button').forEach((b,i)=>b.setAttribute('aria-pressed',SETS[i][1].join()==[F.plan,F.radio,F.paper].join()));top();table();people()};
for(const[w,,v]of SL)$('s-'+w).oninput=e=>{F[w]=v[e.target.value];draw()};
$('which').innerHTML=Object.keys(D).map(p=>`<button data-p="${esc(p)}">${esc(p)}</button>`).join('');$('which').onclick=e=>{const b=e.target.closest('button');if(b){phase=b.dataset.p;table()}};
$('how').innerHTML=W.map(([w,l])=>`<button data-w="${w}">${l}</button>`).join('');$('how').onclick=e=>{const b=e.target.closest('button');if(b){how=b.dataset.w;people()}};
draw();
}</script></body></html>"""
js = lambda x: json.dumps(x, separators=(",", ":"))
start = {**{k: f"{v:g}" for k, v in d["start"].items()}, "speed": "1"}
for a, b in {"CSS": css, "MAPS": "".join(small_map(n, d["maps"][n]) for n in sorted(d["maps"]) if n != "1"), "D": js(keep), "R": js(ROWS), "N": js(d["totals"]), "C": js(crew), "K": js(d["crew_metrics"]), "FINDS": js([f"{x:g}" for x in d["finds"]]), "SPEEDS": js([f"{x:g}" for x in d["speeds"]]), "F": js(start), "DAYS": str(d["days"]), "CV": f"{d['cv']:.0%}", "FCV": f"{d['find_cv']:.0%}"}.items():
    page = page.replace(f"__{a}__", b)
left = re.findall(r"__[A-Z]+__", page)
assert not left, left
pathlib.Path(sys.argv[1]).write_text(page, "utf8")
