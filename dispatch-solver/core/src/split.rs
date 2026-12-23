//! Teams that share no slot, no `after` and no balance group are separate problems. Their fronts are joined afterwards.
use crate::front::{span, spread, unbeaten, Front, Plan, Settle};
use crate::problem::*;

pub struct Part {
    pub inst: Instance,
    pub jobs: Vec<u32>,
    pub slots: Vec<u32>,
    /// Some: the free goals of this part are really one weighted tier of the whole; these are the weights
    pub tier_weights: Option<Goals>,
}

/// Jobs nobody can do: no slot fits, or they wait for such a job.
pub fn hopeless(i: &Instance) -> Vec<bool> {
    let mut no: Vec<bool> = (0..i.nj).map(|j| !(0..i.ns).any(|s| i.fit(s, j))).collect();
    loop {
        let more: Vec<usize> = (0..i.nj).filter(|&j| !no[j] && i.after[j].iter().any(|&a| no[a as usize])).collect();
        if more.is_empty() {
            return no;
        }
        more.into_iter().for_each(|j| no[j] = true);
    }
}

pub fn split(i: &Instance, no: &[bool], apart: bool) -> Vec<Part> {
    let n = i.nj + i.ns;
    let mut up: Vec<usize> = (0..n).collect();
    fn root(up: &mut [usize], mut a: usize) -> usize {
        while up[a] != a {
            up[a] = up[up[a]];
            a = up[a];
        }
        a
    }
    let mut tie = |a: usize, b: usize| {
        let (x, y) = (root(&mut up, a), root(&mut up, b));
        up[x.max(y)] = x.min(y);
    };
    let slack = i.goals.slack.iter().any(|x| *x > 0.0); // slack is a share of the whole: parts cannot know theirs
    for s in 0..i.ns {
        if !apart || slack {
            tie(i.nj, i.nj + s);
        }
        for q in 0..s {
            if i.balance[s] >= 0 && i.balance[s] == i.balance[q] {
                tie(i.nj + s, i.nj + q);
            }
        }
        for j in 0..i.nj {
            if !no[j] && i.fit(s, j) {
                tie(i.nj + s, j);
            }
        }
    }
    for j in (0..i.nj).filter(|&j| !no[j]) {
        for &a in &i.after[j] {
            tie(j, a as usize);
        }
    }
    let mut roots: Vec<usize> = (0..i.nj).filter(|&j| !no[j]).map(|j| root(&mut up, j)).collect();
    roots.sort();
    roots.dedup();
    let whole = roots.len() < 2;
    let lost = (0..i.nj).filter(|&j| no[j] && whole).map(|j| i.value[j]).fold(0.0, |a, b| a + b);
    roots
        .iter()
        .map(|&r| {
            let jobs: Vec<u32> = (0..i.nj).filter(|&j| !no[j] && root(&mut up, j) == r).map(|j| j as u32).collect();
            let slots: Vec<u32> = (0..i.ns).filter(|&s| root(&mut up, i.nj + s) == r).map(|s| s as u32).collect();
            let (goals, tier_weights) = if whole { (i.goals.clone(), None) } else { part_goals(&i.goals) };
            Part { inst: Instance { lost, ..piece(i, &jobs, &slots, goals) }, jobs, slots, tier_weights }
        })
        .collect()
}

/// A tier that only adds up can be settled part by part. From the first tier with a goal that takes the LARGEST value on, a part cannot know what is
/// best for the whole (it may have room under another part's largest value), so there it keeps a whole front.
fn part_goals(g: &GoalSpec) -> (GoalSpec, Option<Goals>) {
    let first = g.settled.iter().position(|t| t.iter().any(|&(c, w)| is_max(c) && w > 0.0)).unwrap_or(g.settled.len());
    let mut p = GoalSpec { settled: g.settled[..first].to_vec(), ..g.clone() };
    let mut weights = None;
    if first < g.settled.len() {
        let mut w = [0.0; 8];
        for &(c, x) in g.settled[first..].iter().flatten() {
            w[c] = x;
            if !p.free.contains(&c) {
                p.free.push(c);
            }
        }
        if first + 1 == g.settled.len() && g.free.is_empty() {
            weights = Some(w);
        }
    }
    (p, weights)
}

fn piece(i: &Instance, jobs: &[u32], slots: &[u32], goals: GoalSpec) -> Instance {
    let mut locs: Vec<u32> = jobs.iter().map(|&j| i.loc[j as usize]).chain(slots.iter().flat_map(|&s| [i.start[s as usize], i.end[s as usize]])).filter(|&l| l != NONE).collect();
    locs.sort();
    locs.dedup();
    let at = |l: u32| if l == NONE { NONE } else { locs.binary_search(&l).unwrap() as u32 };
    let mut new_job = vec![NONE; i.nj];
    jobs.iter().enumerate().for_each(|(k, &j)| new_job[j as usize] = k as u32);
    let mut groups: Vec<i32> = slots.iter().map(|&s| i.balance[s as usize]).filter(|&g| g >= 0).collect();
    groups.sort();
    groups.dedup();
    fn of<T: Clone>(v: &[T], k: &[u32]) -> Vec<T> {
        k.iter().map(|&x| v[x as usize].clone()).collect()
    }
    Instance {
        nj: jobs.len(),
        ns: slots.len(),
        nl: locs.len(),
        loc: jobs.iter().map(|&j| at(i.loc[j as usize])).collect(),
        work: of(&i.work, jobs),
        value: of(&i.value, jobs),
        key: of(&i.key, jobs),
        zone: of(&i.zone, jobs),
        earliest: of(&i.earliest, jobs),
        latest: of(&i.latest, jobs),
        due: of(&i.due, jobs),
        mandatory: of(&i.mandatory, jobs),
        after: jobs.iter().map(|&j| i.after[j as usize].iter().map(|&a| new_job[a as usize]).collect()).collect(),
        start: slots.iter().map(|&s| at(i.start[s as usize])).collect(),
        end: slots.iter().map(|&s| at(i.end[s as usize])).collect(),
        from: of(&i.from, slots),
        to: of(&i.to, slots),
        max_jobs: of(&i.max_jobs, slots),
        balance: slots.iter().map(|&s| groups.binary_search(&i.balance[s as usize]).map_or(-1, |g| g as i32)).collect(),
        pace: of(&i.pace, slots),
        fits: slots.iter().flat_map(|&s| jobs.iter().map(move |&j| i.fit(s as usize, j as usize))).collect(),
        metres: locs.iter().flat_map(|&a| locs.iter().map(move |&b| i.metres[a as usize * i.nl + b as usize])).collect(),
        one_zone: i.one_zone,
        lost: 0.0,
        goals,
    }
}

/// The front of the whole. Each row: the goals, and which plan of each part. `base`: value of the jobs nobody can do.
pub fn join(whole: &GoalSpec, fronts: &[&Front], base: f64) -> Vec<(Goals, Vec<u16>)> {
    let mut start = [0.0; 8];
    start[UNSERVED] = base;
    let mut sum: Vec<(Goals, Vec<u16>)> = vec![(start, vec![])];
    // what still matters until the end: every goal some part keeps free
    let open: Vec<usize> = (0..8).filter(|c| fronts.iter().any(|f| f.free.contains(c))).collect();
    let most = if open.len() <= 2 { 400 } else { 150 };
    for f in fronts {
        let g: Vec<Goals> = f.plans.iter().map(|p| p.goals).collect();
        let mine = spread(&g, &open, most.min(150));
        let mut next: Vec<(Goals, (usize, usize))> = vec![];
        for (a, (x, _)) in sum.iter().enumerate() {
            for &b in &mine {
                let y = &g[b];
                next.push((std::array::from_fn(|c| if is_max(c) { x[c].max(y[c]) } else { x[c] + y[c] }), (a, b)));
            }
        }
        let rows: Vec<Goals> = next.iter().map(|n| n.0).collect();
        let keep = if open.is_empty() { vec![0] } else { unbeaten(&rows, &open) };
        let kept: Vec<Goals> = keep.iter().map(|&k| rows[k]).collect();
        sum = spread(&kept, &open, most)
            .into_iter()
            .map(|q| {
                let (g, (a, b)) = &next[keep[q]];
                let mut way = sum[*a].1.clone();
                way.push(*b as u16);
                (*g, way)
            })
            .collect();
    }
    // now the tiers of the whole can be settled
    let mut st = Settle::new(whole);
    for _ in 0..whole.settled.len() + 1 {
        sum.iter().for_each(|r| { st.learn(&r.0, 0); });
    }
    let tiers = whole.settled.len();
    sum.retain(|r| (0..tiers).all(|k| st.over(k, &r.0, 0.0) <= 1e-6));
    for k in (0..tiers).rev() {
        let low = sum.iter().map(|r| st.value(k, &r.0)).fold(f64::INFINITY, f64::min);
        sum.retain(|r| st.value(k, &r.0) <= low + 1e-6);
    }
    let rows: Vec<Goals> = sum.iter().map(|r| r.0).collect();
    let keep = if whole.free.is_empty() { vec![0] } else { unbeaten(&rows, &whole.free) };
    keep.into_iter().map(|k| sum[k].clone()).collect()
}

pub fn routes(i: &Instance, parts: &[Part], plans: &[&Plan]) -> Vec<Vec<u32>> {
    let mut out = vec![vec![]; i.ns];
    for (p, q) in parts.iter().zip(plans) {
        for (s, r) in q.routes.iter().enumerate() {
            out[p.slots[s] as usize] = r.iter().map(|&j| p.jobs[j as usize]).collect();
        }
    }
    out
}

/// A best plan for each part under the prices a whole plan is judged by, for pictures of the search.
pub fn quick(whole: &GoalSpec, f: &Front) -> usize {
    let g: Vec<Goals> = f.plans.iter().map(|p| p.goals).collect();
    if f.free.is_empty() || g.len() < 2 {
        return 0;
    }
    let all: Vec<usize> = (0..g.len()).collect();
    if whole.free.is_empty() {
        let v = |r: usize| whole.settled.iter().flatten().map(|&(c, w)| w * g[r][c]).sum::<f64>();
        return *all.iter().min_by(|&&a, &&b| v(a).partial_cmp(&v(b)).unwrap()).unwrap();
    }
    let _ = span(g.iter());
    crate::front::recommended(&g, &all, &f.free)
}
