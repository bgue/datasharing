//! The memetic NSGA: a population per part, children by route crossover, each child improved in a direction of its own, NSGA selection, an archive.
use crate::config::Config;
use crate::front::{span, Front, Plan};
use crate::lns::{improve, recreate, tidy, Aim, Scratch};
use crate::nsga::survivors;
use crate::problem::*;
use crate::rng::Rng;
use crate::split::*;
use crate::state::*;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

pub struct Limits<'a> {
    pub started: Instant,
    pub seconds: f64,
    pub generations: Option<u64>,
    pub workers: usize,
    pub ended: &'a (dyn Fn() -> bool + Sync),
}

impl Limits<'_> {
    fn now(&self) -> f64 {
        self.started.elapsed().as_secs_f64()
    }
    fn stop(&self) -> bool {
        (self.ended)() || self.now() >= self.seconds
    }
}

pub struct Frame {
    pub seconds: f64,
    pub goals: Goals,
    pub routes: Vec<Vec<u32>>,
}

pub struct Outcome {
    /// goals and routes of every plan on the front of the whole; empty when a mandatory job could not be done
    pub front: Vec<(Goals, Vec<Vec<u32>>)>,
    pub undone: Vec<u32>,
    pub frames: Vec<Frame>,
    /// the front of the whole at 0.25, 0.5, 1, 2, 4 ... seconds
    pub moments: Vec<(f64, Vec<Goals>)>,
    pub generations: u64,
    pub steps: u64,
    pub parts: usize,
}

struct Island {
    w: World,
    pop: Vec<Plan>,
    arch: Front,
    tier_weights: Option<Goals>,
}

fn aim(is: &Island, cfg: &Config, p: f64, rng: &mut Rng) -> Aim {
    let free = &is.arch.free;
    let tiers = is.arch.settle.tiers.len();
    let seen = if is.arch.plans.is_empty() { &is.pop } else { &is.arch.plans };
    let (lo, hi) = if seen.is_empty() { ([0.0; 8], [100.0; 8]) } else { span(seen.iter().map(|x| &x.goals)) };
    let mut fw = [0.0; 8];
    if let Some(t) = &is.tier_weights {
        // the largest value of the whole is one part's; so each part gets a share of its price between none and all
        for &c in free {
            fw[c] = t[c] * if is_max(c) { rng.f() } else { 1.0 };
        }
    } else if !free.is_empty() {
        let u = rng.f();
        let one = free[rng.below(free.len())];
        let two = free[rng.below(free.len())];
        let unit = if free.contains(&WALK) { WALK } else { free[0] };
        let size = |c: usize| (hi[c] - lo[c]).max(0.02 * hi[c].abs()).max(0.05);
        for &c in free {
            let x = if u < 0.15 { (c == one) as u8 as f64 } else if free.len() > 2 && u < 0.35 { if c == one || c == two { rng.f() } else { 0.0 } } else { -rng.f().max(1e-9).ln() };
            fw[c] = (x + 1e-3) * size(unit) / size(c);
        }
    }
    let jobs = is.w.i.nj.max(1) as f64;
    let mid = |c: usize| 0.5 * (lo[c] + hi[c]);
    let mut unit = free.iter().map(|&c| fw[c] * mid(c).abs()).sum::<f64>() / jobs;
    let mut tier = vec![0.0; tiers];
    let lam = cfg.lam0.powf(1.0 - p) * cfg.lam1.powf(p);
    let mut price = if free.is_empty() {
        // the last tier takes the place of the free goals
        unit = seen.iter().map(|x| is.arch.settle.value(tiers - 1, &x.goals)).fold(f64::INFINITY, f64::min).min(1e12) / jobs;
        1.0
    } else {
        0.0
    };
    unit = unit.max(1e-3);
    for k in (0..tiers).rev() {
        price = if price == 0.0 { lam * unit } else if k + 1 == tiers { price } else { price * lam * unit.max(1.0) };
        tier[k] = price;
    }
    let mut w = fw;
    for k in 0..tiers {
        is.arch.settle.tiers[k].iter().for_each(|&(c, x)| w[c] += tier[k] * x);
    }
    let hot = unit * if cfg.t0 > 0.0 { cfg.t0.powf(1.0 - p) * cfg.t1.powf(p) } else { 0.0 };
    let worst_from = (free.len() > 1 && is.tier_weights.is_none() && rng.f() < cfg.chebyshev).then_some(lo);
    Aim { w, tier, free: fw, worst_from, hot }
}

/// Whole routes of `b` go into `a`, each in the place of the most similar route of an equal slot. Jobs that fall out are put back by the caller.
fn cross(w: &World, a: &Plan, b: &Plan, share: f64, rng: &mut Rng) -> Vec<Vec<u32>> {
    let mut child: Vec<Vec<u32>> = a.routes.to_vec();
    let mut used = vec![false; w.i.ns];
    let mut from: Vec<usize> = (0..w.i.ns).filter(|&s| !b.routes[s].is_empty()).collect();
    rng.shuffle(&mut from);
    let n = ((from.len() as f64 * rng.range(0.0, share)).ceil() as usize).min(from.len());
    let mut mark = vec![false; w.i.nj];
    let mut taken = vec![];
    for &s in &from[..n] {
        mark.iter_mut().for_each(|x| *x = false);
        b.routes[s].iter().for_each(|&j| mark[j as usize] = true);
        let same = |q: usize| child[q].iter().filter(|&&j| mark[j as usize]).count();
        let to = (0..w.i.ns).filter(|&q| !used[q] && w.class[q] == w.class[s]).max_by_key(|&q| (same(q), std::cmp::Reverse(q))).unwrap();
        used[to] = true;
        taken.push((to, s));
    }
    mark.iter_mut().for_each(|x| *x = false);
    taken.iter().for_each(|&(_, s)| b.routes[s].iter().for_each(|&j| mark[j as usize] = true));
    for (q, r) in child.iter_mut().enumerate() {
        if !used[q] {
            r.retain(|&j| !mark[j as usize]);
        }
    }
    taken.iter().for_each(|&(q, s)| child[q] = b.routes[s].clone());
    child
}

fn tournament<'a>(from: &'a [Plan], aim: &Aim, st: &crate::front::Settle, size: usize, rng: &mut Rng) -> &'a Plan {
    let mut best = &from[rng.below(from.len())];
    for _ in 1..size {
        let q = &from[rng.below(from.len())];
        if aim.cost(&q.goals, q.undone, st) < aim.cost(&best.goals, best.undone, st) {
            best = q;
        }
    }
    best
}

fn child(is: &Island, cfg: &Config, p: f64, rng: &mut Rng, x: &mut Scratch, stop: &dyn Fn() -> bool) -> (Plan, Front) {
    let a = aim(is, cfg, p, rng);
    let mut found = Front { settle: is.arch.settle.clone(), free: is.arch.free.clone(), plans: vec![] };
    // most children are greedy, which pays on large problems; a share explores, or small ones get stuck a job short of the best
    let explorer = rng.f() < cfg.explore;
    let (size, p_archive, p_cross) = if explorer { (2, cfg.p_archive.min(0.3), if cfg.crossover > 0.0 { 0.5 } else { 0.0 }) } else { (cfg.tournament.max(1.0) as usize, cfg.p_archive, cfg.crossover) };
    let first = if !is.arch.plans.is_empty() && rng.f() < p_archive { &is.arch.plans } else { &is.pop };
    let one = tournament(first, &a, &is.arch.settle, size, rng);
    let mut st = if rng.f() < p_cross {
        let two = &is.pop[rng.below(is.pop.len())];
        let mut st = State::repair(&is.w, &cross(&is.w, one, two, cfg.cross_share, rng));
        recreate(&is.w, &mut st, cfg, &a, rng, x);
        if st.all_ok() { st } else { State::new(&is.w, &one.routes) }
    } else {
        State::new(&is.w, &one.routes)
    };
    let best = improve(&is.w, &mut st, &a, cfg, rng, &is.arch, &mut found, x, cfg.ls_iters.max(1.0) as usize, stop);
    (best, found)
}

fn first_plan(is: &Island, cfg: &Config, k: usize, rng: &mut Rng, x: &mut Scratch) -> Plan {
    let a = aim(is, cfg, 0.0, rng);
    let mut st = State::new(&is.w, &vec![vec![]; is.w.i.ns]);
    let c = Config { blink: if k == 0 { 0.0 } else { rng.range(0.0, 0.3) }, skip: 0.0, ..cfg.clone() };
    recreate(&is.w, &mut st, &c, &a, rng, x);
    Plan { goals: st.goals(&is.w), undone: st.undone(&is.w), routes: Arc::new(st.routes()) }
}

/// Runs `work(n)` for n in 0..count on all workers; the results come back in order, whatever thread made them.
fn spread_work<T: Send>(count: usize, workers: usize, work: &(dyn Fn(usize) -> T + Sync)) -> Vec<T> {
    let next = AtomicUsize::new(0);
    let out: Mutex<Vec<(usize, T)>> = Mutex::new(Vec::with_capacity(count));
    let run = || loop {
        let n = next.fetch_add(1, Ordering::Relaxed);
        if n >= count {
            break;
        }
        let r = work(n);
        out.lock().unwrap().push((n, r));
    };
    if workers <= 1 {
        run();
    } else {
        std::thread::scope(|t| (0..workers.min(count)).for_each(|_| { t.spawn(run); }));
    }
    let mut v = out.into_inner().unwrap();
    v.sort_by_key(|x| x.0);
    v.into_iter().map(|x| x.1).collect()
}

pub fn solve(i: &Instance, cfg: &Config, seed: u64, lim: &Limits, start: &[Vec<Vec<u32>>], progress: &mut dyn FnMut(f64, u64, u64, usize, &Goals)) -> Outcome {
    let no = hopeless(i);
    let stuck: Vec<u32> = (0..i.nj).filter(|&j| no[j] && i.mandatory[j]).map(|j| j as u32).collect();
    let mut out = Outcome { front: vec![], undone: stuck, frames: vec![], moments: vec![], generations: 0, steps: 0, parts: 0 };
    if !out.undone.is_empty() {
        return out;
    }
    let mut parts = split(i, &no, cfg.split > 0.0);
    out.parts = parts.len();
    // one part alone counts the jobs nobody can do itself
    let base = if parts.len() == 1 { 0.0 } else { (0..i.nj).filter(|&j| no[j]).map(|j| i.value[j]).fold(0.0, |a, b| a + b) };
    let mut islands: Vec<Island> = parts
        .iter_mut()
        .map(|p| Island { arch: Front::new(&p.inst.goals), w: World::new(std::mem::take(&mut p.inst)), pop: vec![], tier_weights: p.tier_weights })
        .collect();
    let (pop, kids) = (cfg.pop.max(2.0) as usize, cfg.kids.max(1.0) as usize);
    // scratch memory: one per worker and part would be a lot for nothing, so each task takes one and gives it back
    let pool: Vec<Mutex<Vec<Scratch>>> = islands.iter().map(|_| Mutex::new(vec![])).collect();
    let with = |n: usize, w: &World, f: &mut dyn FnMut(&mut Scratch)| {
        let mut x = pool[n].lock().unwrap().pop().unwrap_or_else(|| Scratch::new(w));
        x.clean();
        f(&mut x);
        pool[n].lock().unwrap().push(x);
    };
    if !islands.is_empty() {
        let made = spread_work(islands.len() * pop, lim.workers, &|n| {
            let (q, k) = (n / pop, n % pop);
            let mut r = None;
            if k < 2 || !lim.stop() {
                with(q, &islands[q].w, &mut |x| r = Some(first_plan(&islands[q], cfg, k, &mut Rng::new(seed, q as u64, 0, k as u64), x)));
            }
            r
        });
        for (n, p) in made.into_iter().enumerate() {
            if let Some(p) = p {
                islands[n / pop].pop.push(p);
            }
        }
    }
    for (q, is) in islands.iter_mut().enumerate() {
        for plan in start {
            let mut to = vec![NONE; i.nj];
            parts[q].jobs.iter().enumerate().for_each(|(k, &j)| to[j as usize] = k as u32);
            let r: Vec<Vec<u32>> = parts[q].slots.iter().map(|&s| plan[s as usize].iter().map(|&j| to[j as usize]).filter(|&j| j != NONE).collect()).collect();
            let st = State::repair(&is.w, &r);
            is.pop.push(Plan { goals: st.goals(&is.w), undone: st.undone(&is.w), routes: Arc::new(st.routes()) });
        }
        // leaving everything is a plan too, when nothing is mandatory
        let none = State::new(&is.w, &vec![vec![]; is.w.i.ns]);
        is.arch.add(Plan { goals: none.goals(&is.w), undone: none.undone(&is.w), routes: Arc::new(none.routes()) });
        // tidied first, like everything that enters the front
        let mut trial = Slot::default();
        for p in is.pop.iter().filter(|p| p.undone == 0) {
            let mut st = State::new(&is.w, &p.routes);
            tidy(&is.w, &mut st, &mut trial, true);
            if st.all_ok() {
                is.arch.add(Plan { goals: st.goals(&is.w), undone: 0, routes: Arc::new(st.routes()) });
            }
        }
    }
    let (mut gen, mut look, mut next_frame) = (0u64, 0.25, 0.0);
    let joined = |islands: &[Island]| join(&i.goals, &islands.iter().map(|x| &x.arch).collect::<Vec<_>>(), base);
    while !islands.is_empty() && !lim.stop() && lim.generations.map_or(true, |g| gen < g) {
        gen += 1;
        let p = match lim.generations {
            Some(g) => gen as f64 / g as f64,
            None => lim.now() / lim.seconds,
        }
        .min(1.0);
        let made = spread_work(islands.len() * kids, lim.workers, &|n| {
            let (q, k) = (n / kids, n % kids);
            let mut r = None;
            if !lim.stop() {
                with(q, &islands[q].w, &mut |x| {
                    let mut rng = Rng::new(seed, q as u64, gen, k as u64);
                    let c = child(&islands[q], cfg, p, &mut rng, x, &|| lim.stop());
                    r = Some((c.0, c.1, std::mem::take(&mut x.steps)));
                });
            }
            r
        });
        let mut better = false;
        let mut fresh: Vec<Vec<Plan>> = islands.iter().map(|_| vec![]).collect();
        for (n, r) in made.into_iter().enumerate() {
            if let Some((best, found, steps)) = r {
                out.steps += steps;
                for f in found.plans {
                    better |= islands[n / kids].arch.add(f);
                }
                fresh[n / kids].push(best);
            }
        }
        for (q, is) in islands.iter_mut().enumerate() {
            is.arch.thin(cfg.archive as usize);
            is.pop.append(&mut fresh[q]);
            let third = if cfg.nsga == 0.0 { is.arch.free.len() > 3 } else { cfg.nsga == 3.0 };
            let mut rng = Rng::new(seed, q as u64, gen, 1 << 32);
            let stay = survivors(&is.pop, pop, &is.arch.settle, &is.arch.free, cfg.relax * (1.0 - p), third, &mut rng);
            is.pop = stay.into_iter().map(|k| is.pop[k].clone()).collect();
        }
        let now = lim.now();
        if islands.iter().any(|x| x.arch.plans.is_empty()) {
            progress(now, gen, out.steps, 0, &[f64::NAN; 8]);
            continue;
        }
        if now >= look {
            out.moments.push((now, joined(&islands).into_iter().map(|r| r.0).collect()));
            while look <= now {
                look *= 2.0;
            }
        }
        if better && now >= next_frame {
            let at: Vec<&Plan> = islands.iter().map(|x| &x.arch.plans[quick(&i.goals, &x.arch)]).collect();
            let mut g = [0.0; 8];
            for p in &at {
                (0..8).for_each(|c| g[c] = if is_max(c) { f64::max(g[c], p.goals[c]) } else { g[c] + p.goals[c] });
            }
            g[UNSERVED] += base;
            if out.frames.last().map_or(true, |f| f.goals != g) {
                out.frames.push(Frame { seconds: now, goals: g, routes: routes(i, &parts, &at) });
            }
            // many at the start, where most happens; about 190 in five minutes
            next_frame = now * 1.05 + 0.01;
        }
        let mut low = [0.0; 8];
        for x in &islands {
            let lo = x.arch.span().0;
            (0..8).for_each(|c| low[c] = if is_max(c) { f64::max(low[c], lo[c]) } else { low[c] + lo[c] });
        }
        low[UNSERVED] += base;
        progress(now, gen, out.steps, islands.iter().map(|x| x.arch.plans.len()).max().unwrap_or(0), &low);
    }
    out.generations = gen;
    for (q, is) in islands.iter().enumerate() {
        if is.arch.plans.is_empty() {
            let best = is.pop.iter().min_by_key(|p| p.undone);
            if let Some(b) = best {
                let st = State::new(&is.w, &b.routes);
                out.undone.extend(st.out.iter().filter(|&&j| is.w.i.mandatory[j as usize]).map(|&j| parts[q].jobs[j as usize]));
            }
        }
    }
    if !out.undone.is_empty() {
        return out;
    }
    // tidy thoroughly before the last comparison: it changes the goals
    for is in islands.iter_mut() {
        let mut trial = Slot::default();
        let old = std::mem::take(&mut is.arch.plans);
        for p in old {
            let mut st = State::new(&is.w, &p.routes);
            tidy(&is.w, &mut st, &mut trial, true);
            is.arch.add(Plan { goals: st.goals(&is.w), undone: 0, routes: Arc::new(st.routes()) });
        }
    }
    let rows = joined(&islands);
    out.moments.push((lim.now(), rows.iter().map(|r| r.0).collect()));
    out.front = rows
        .into_iter()
        .map(|(g, way)| {
            let at: Vec<&Plan> = way.iter().zip(&islands).map(|(&k, x)| &x.arch.plans[k as usize]).collect();
            (g, routes(i, &parts, &at))
        })
        .collect();
    out
}
