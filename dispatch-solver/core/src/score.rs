//! The exact scorer: `reference.py` line by line, only compiled. It shares no code with the search, so it also guards the search.
use crate::problem::*;

pub const EPS: f64 = 1e-6;
pub type Broken = [f64; 11];

#[derive(Clone, Copy, Default)]
pub struct Stop {
    pub job: u32,
    pub arrive: f64,
    pub start: f64,
    pub finish: f64,
}

#[derive(Default)]
pub struct Scorer {
    ready: Vec<f64>,
    begin: Vec<f64>,
    finish: Vec<f64>,
    seen: Vec<bool>,
    group: Vec<(f64, f64)>,
}

/// One slot on the clock: (end, minutes walked). `f` gets every stop.
#[inline]
pub fn walk(i: &Instance, s: usize, route: &[u32], ready: &[f64], mut f: impl FnMut(Stop)) -> (f64, f64) {
    let (mut t, mut at, mut walked, pace) = (i.from[s], i.start[s] as usize, 0.0, i.pace[s]);
    for &j in route {
        let j = j as usize;
        let to = i.loc[j] as usize;
        let w = i.metres[at * i.nl + to] * pace;
        walked += w;
        let arrive = t + w;
        let mut start = arrive.max(i.earliest[j]);
        if !ready.is_empty() {
            start = start.max(ready[j]);
        }
        t = start + i.work[j];
        f(Stop { job: j as u32, arrive, start, finish: t });
        at = to;
    }
    if i.end[s] != NONE && !route.is_empty() {
        let w = i.metres[at * i.nl + i.end[s] as usize] * pace;
        walked += w;
        t += w;
    }
    (t, walked)
}

impl Scorer {
    /// When each job with `after` may start. Empty when nobody waits, or when two walks wait for each other.
    pub fn settle_waits<'a>(&mut self, i: &Instance, routes: impl Fn(usize) -> &'a [u32]) {
        self.ready.clear();
        let waiting: Vec<u32> = (0..i.ns).flat_map(|s| routes(s).iter().copied()).filter(|&j| !i.after[j as usize].is_empty()).collect();
        if waiting.is_empty() {
            return;
        }
        self.ready.resize(i.nj, -NEVER);
        self.finish.resize(i.nj, -NEVER);
        for _ in 0..waiting.len() + 2 {
            self.finish.iter_mut().for_each(|x| *x = -NEVER);
            for s in 0..i.ns {
                let fin = &mut self.finish;
                walk(i, s, routes(s), &self.ready, |x| fin[x.job as usize] = x.finish);
            }
            let mut moved = false;
            for &j in &waiting {
                let at = i.after[j as usize].iter().map(|&a| self.finish[a as usize]).fold(-NEVER, f64::max);
                if at > self.ready[j as usize] {
                    self.ready[j as usize] = at;
                    moved = true;
                }
            }
            if !moved {
                return;
            }
        }
        self.ready.clear();
    }

    pub fn ready(&self) -> &[f64] {
        &self.ready
    }

    pub fn score<'a>(&mut self, i: &Instance, routes: impl Fn(usize) -> &'a [u32]) -> (Goals, Broken) {
        let (mut g, mut b) = ([0.0; 8], [0.0; 11]);
        let after = i.after.iter().any(|a| !a.is_empty());
        self.ready.clear();
        if after {
            self.settle_waits(i, &routes);
        }
        let groups = i.balance.iter().max().map_or(0, |m| (m + 1) as usize);
        self.group.clear();
        self.group.resize(groups, (f64::NEG_INFINITY, f64::INFINITY));
        self.seen.clear();
        self.seen.resize(i.nj, false);
        if after {
            self.begin.resize(i.nj, 0.0);
            self.finish.resize(i.nj, 0.0);
        }
        for s in 0..i.ns {
            let r = routes(s);
            let mut busy = 0.0;
            if !r.is_empty() {
                let (mut work, mut twice, mut misfit, mut over, mut late, mut delay) = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
                let (seen, begin, finish) = (&mut self.seen, &mut self.begin, &mut self.finish);
                let (end, walked) = walk(i, s, r, &self.ready, |x| {
                    let j = x.job as usize;
                    twice += seen[j] as u8 as f64;
                    seen[j] = true;
                    work += i.work[j];
                    misfit += !i.fit(s, j) as u8 as f64;
                    over += (x.finish - i.latest[j] - EPS).max(0.0);
                    late += (x.finish - i.due[j]).max(0.0);
                    delay += i.value[j] * x.start;
                    if after {
                        begin[j] = x.start;
                        finish[j] = x.finish;
                    }
                });
                b[0] += twice;
                b[1] += misfit; // H3 and H4 too: `fits` holds the three
                b[4] += (end - i.to[s] - EPS).max(0.0);
                b[5] += r.len().saturating_sub(i.max_jobs[s]) as f64;
                b[6] += over;
                let (mut changes, mut falls) = (0, false);
                for w in r.windows(2) {
                    let (a, c) = (w[0] as usize, w[1] as usize);
                    changes += (i.zone[a] != i.zone[c]) as u32;
                    falls |= i.key[c] < i.key[a];
                }
                b[7] += (i.one_zone && changes > 0) as u8 as f64;
                b[8] += falls as u8 as f64;
                b[10] += walked.is_infinite() as u8 as f64;
                busy = walked + work;
                g[USED] += 1.0;
                g[WALK] += walked;
                g[LONGEST] = f64::max(g[LONGEST], end - i.from[s]);
                g[ZONES] += changes as f64;
                g[LATE] += late;
                g[DELAY] += delay;
            }
            if i.balance[s] >= 0 {
                let k = &mut self.group[i.balance[s] as usize];
                *k = (k.0.max(busy), k.1.min(busy));
            }
        }
        for (hi, lo) in &self.group {
            g[IMBALANCE] = g[IMBALANCE].max(hi - lo);
        }
        for j in 0..i.nj {
            if !self.seen[j] {
                g[UNSERVED] += i.value[j];
                b[9] += i.mandatory[j] as u8 as f64;
            } else if after {
                for &a in &i.after[j] {
                    let a = a as usize;
                    b[6] += (!self.seen[a] || self.finish[a] > self.begin[j] + EPS) as u8 as f64;
                }
            }
        }
        (g, b)
    }

    pub fn score_plan(&mut self, i: &Instance, routes: &[Vec<u32>]) -> (Goals, Broken) {
        self.score(i, |s| &routes[s][..])
    }
}

/// `Evaluator.evaluate` of interfaces.py: P plans as flat arrays, on all cores.
pub fn score_batch(i: &Instance, order: &[i32], ptr: &[i32], goals: &mut [f64], broken: &mut [f64], threads: usize) {
    let plans = goals.len() / 8;
    let share = plans.div_ceil(threads.max(1)).max(1);
    let run = |first: usize, goals: &mut [f64], broken: &mut [f64]| {
        let mut sc = Scorer::default();
        for (n, (g, b)) in goals.chunks_mut(8).zip(broken.chunks_mut(11)).enumerate() {
            let p = first + n;
            let (o, q) = (&order[p * i.nj..(p + 1) * i.nj], &ptr[p * (i.ns + 1)..(p + 1) * (i.ns + 1)]);
            // SAFETY: i32 and u32 have the same layout; the caller gives indexes, never negative
            let o = unsafe { std::slice::from_raw_parts(o.as_ptr() as *const u32, o.len()) };
            let (x, y) = sc.score(i, |s| &o[q[s] as usize..q[s + 1] as usize]);
            g.copy_from_slice(&x);
            b.copy_from_slice(&y);
        }
    };
    if threads <= 1 || plans < 2 {
        return run(0, goals, broken);
    }
    std::thread::scope(|t| {
        for (n, (g, b)) in goals.chunks_mut(share * 8).zip(broken.chunks_mut(share * 11)).enumerate() {
            let run = &run;
            t.spawn(move || run(n * share, g, b));
        }
    });
}
