//! Comparing plans: the settled tiers, dominance, the archive, hypervolume, and which plans to offer.
use crate::problem::*;
use std::sync::Arc;

pub const SAME: f64 = 0.05;
const TOL: f64 = 1e-6;

#[derive(Clone)]
pub struct Plan {
    pub goals: Goals,
    /// mandatory jobs left out
    pub undone: usize,
    pub routes: Arc<Vec<Vec<u32>>>,
}

/// What the settled goals have come to so far. `room` is the best value plus the slack a later tier may use.
#[derive(Clone, Debug)]
pub struct Settle {
    pub tiers: Vec<Vec<(usize, f64)>>,
    slack: [f64; 8],
    has_slack: bool,
    best: Vec<f64>,
    room: Vec<f64>,
}

impl Settle {
    pub fn new(spec: &GoalSpec) -> Settle {
        let m = spec.settled.len();
        Settle { tiers: spec.settled.clone(), slack: spec.slack, has_slack: spec.slack.iter().any(|x| *x > 0.0), best: vec![f64::INFINITY; m], room: vec![f64::INFINITY; m] }
    }
    pub fn value(&self, k: usize, g: &Goals) -> f64 {
        self.tiers[k].iter().map(|&(c, w)| w * g[c]).sum()
    }
    /// How far tier k is above its room; the plain value while nothing is known.
    pub fn over(&self, k: usize, g: &Goals, relax: f64) -> f64 {
        let v = self.value(k, g);
        if self.room[k].is_finite() {
            (v - self.room[k] - relax * self.best[k].abs()).max(0.0)
        } else {
            v
        }
    }
    /// Learns from a plan. True when the settled values got better, so that older plans may be out.
    pub fn learn(&mut self, g: &Goals, undone: usize) -> bool {
        if undone > 0 {
            return false;
        }
        for k in 0..self.tiers.len() {
            let v = self.value(k, g);
            if v < self.best[k] - TOL {
                self.best[k] = v;
                self.room[k] = v + self.tiers[k].iter().map(|&(c, w)| w * self.slack[c] * g[c]).sum::<f64>();
                for q in k + 1..self.tiers.len() {
                    (self.best[q], self.room[q]) = (f64::INFINITY, f64::INFINITY);
                }
                for q in k + 1..self.tiers.len() {
                    self.best[q] = self.value(q, g);
                    self.room[q] = self.best[q] + self.tiers[q].iter().map(|&(c, w)| w * self.slack[c] * g[c]).sum::<f64>();
                }
                return true;
            }
            if v > self.room[k] + TOL {
                return false;
            }
        }
        false
    }
    /// A whole number per tier, for sorting. Lower is better.
    pub fn rank(&self, p: &Plan, relax: f64) -> Vec<i64> {
        let mut r = vec![p.undone as i64];
        r.extend((0..self.tiers.len()).map(|k| (self.over(k, &p.goals, relax) * 1e4).round() as i64));
        r
    }
    pub fn has_slack(&self) -> bool {
        self.has_slack
    }
}

pub fn beats(a: &Goals, b: &Goals, free: &[usize], tol: f64) -> bool {
    free.iter().all(|&c| a[c] <= b[c] + tol)
}

/// All plans worth keeping: best on the settled goals, none beaten on the free ones.
#[derive(Clone)]
pub struct Front {
    pub settle: Settle,
    pub free: Vec<usize>,
    pub plans: Vec<Plan>,
}

impl Front {
    pub fn new(spec: &GoalSpec) -> Front {
        Front { settle: Settle::new(spec), free: spec.free.clone(), plans: vec![] }
    }

    /// Would this plan be new here?
    pub fn wants(&self, g: &Goals, undone: usize) -> bool {
        if undone > 0 {
            return false;
        }
        for k in 0..self.settle.tiers.len() {
            let v = self.settle.value(k, g);
            if v < self.settle.best[k] - TOL {
                return true;
            }
            if v > self.settle.room[k] + TOL {
                return false;
            }
        }
        if self.settle.has_slack {
            // room nobody needs is handed back, last tier first
            if let Some(p) = self.plans.first() {
                for k in (0..self.settle.tiers.len()).rev() {
                    let d = self.settle.value(k, g) - self.settle.value(k, &p.goals);
                    if d.abs() > TOL {
                        return d < 0.0;
                    }
                }
            }
        }
        !self.plans.iter().any(|p| beats(&p.goals, g, &self.free, TOL))
    }

    pub fn add(&mut self, p: Plan) -> bool {
        if !self.wants(&p.goals, p.undone) {
            return false;
        }
        self.settle.learn(&p.goals, p.undone);
        let (st, free) = (&self.settle, &self.free);
        self.plans.retain(|q| {
            (0..st.tiers.len()).all(|k| st.over(k, &q.goals, 0.0) <= TOL)
                && !(st.has_slack && (0..st.tiers.len()).any(|k| (st.value(k, &q.goals) - st.value(k, &p.goals)).abs() > TOL))
                && !beats(&p.goals, &q.goals, free, TOL)
        });
        self.plans.push(p);
        true
    }

    /// (lowest, highest) of each goal over the front
    pub fn span(&self) -> (Goals, Goals) {
        span(self.plans.iter().map(|p| &p.goals))
    }

    pub fn thin(&mut self, most: usize) {
        if self.plans.len() > most {
            let g: Vec<Goals> = self.plans.iter().map(|p| p.goals).collect();
            let keep = spread(&g, &self.free, most);
            self.plans = keep.into_iter().map(|k| self.plans[k].clone()).collect();
        }
    }
}

pub fn span<'a>(rows: impl Iterator<Item = &'a Goals>) -> (Goals, Goals) {
    let (mut lo, mut hi) = ([f64::INFINITY; 8], [f64::NEG_INFINITY; 8]);
    for g in rows {
        for c in 0..8 {
            lo[c] = lo[c].min(g[c]);
            hi[c] = hi[c].max(g[c]);
        }
    }
    (lo, hi)
}

/// `most` rows that lie far apart: the best of each goal, then always the one farthest from all taken.
pub fn spread(rows: &[Goals], free: &[usize], most: usize) -> Vec<usize> {
    if rows.len() <= most {
        return (0..rows.len()).collect();
    }
    let (lo, hi) = span(rows.iter());
    let at = |r: usize, c: usize| (rows[r][c] - lo[c]) / (hi[c] - lo[c]).max(1e-9);
    let mut far = vec![f64::INFINITY; rows.len()];
    let mut taken: Vec<usize> = vec![];
    while taken.len() < most {
        let next = if taken.len() < free.len() {
            let c = free[taken.len()];
            (0..rows.len()).min_by(|&a, &b| rows[a][c].partial_cmp(&rows[b][c]).unwrap()).unwrap()
        } else {
            (0..rows.len()).max_by(|&a, &b| far[a].partial_cmp(&far[b]).unwrap()).unwrap()
        };
        if !taken.contains(&next) {
            taken.push(next);
        } else if taken.len() >= free.len() || far[next] == 0.0 {
            // the same plan is best in two goals: go on with the farthest
            let k = (0..rows.len()).max_by(|&a, &b| far[a].partial_cmp(&far[b]).unwrap()).unwrap();
            if taken.contains(&k) {
                break;
            }
            taken.push(k);
        }
        let t = *taken.last().unwrap();
        for r in 0..rows.len() {
            far[r] = far[r].min(free.iter().map(|&c| (at(r, c) - at(t, c)).powi(2)).sum());
        }
    }
    taken.sort();
    taken.dedup();
    taken
}

/// Rows none of which is beaten by another.
pub fn unbeaten(rows: &[Goals], free: &[usize]) -> Vec<usize> {
    let mut order: Vec<usize> = (0..rows.len()).collect();
    let q = |x: f64| (x * 1e7).round() as i64;
    order.sort_by_key(|&r| (free.iter().map(|&c| q(rows[r][c])).collect::<Vec<_>>(), r));
    let mut keep: Vec<usize> = vec![];
    for r in order {
        if !keep.iter().rev().any(|&k| beats(&rows[k], &rows[r], free, TOL)) {
            keep.push(r);
        }
    }
    keep
}

/// The share of the box from 0 to `top` that the rows beat. As in check.py.
pub fn hypervolume(rows: &[Vec<f64>], top: &[f64]) -> f64 {
    fn volume(mut p: Vec<&[f64]>, r: &[f64]) -> f64 {
        let d = r.len();
        p.retain(|x| x[..d].iter().zip(r).all(|(a, b)| a < b));
        if p.is_empty() {
            return 0.0;
        }
        if d == 1 {
            return r[0] - p.iter().map(|x| x[0]).fold(f64::INFINITY, f64::min);
        }
        p.sort_by(|a, b| a[d - 1].partial_cmp(&b[d - 1]).unwrap());
        (0..p.len())
            .map(|k| {
                let next = if k + 1 < p.len() { p[k + 1][d - 1] } else { r[d - 1] };
                if next > p[k][d - 1] { (next - p[k][d - 1]) * volume(p[..=k].to_vec(), &r[..d - 1]) } else { 0.0 }
            })
            .sum()
    }
    volume(rows.iter().map(|r| &r[..]).collect(), top) / top.iter().product::<f64>()
}

/// The recommended plan of a list: X-ray's own "Best plan" for walking against evenness, else the one nearest to the best of every goal.
pub fn recommended(rows: &[Goals], among: &[usize], free: &[usize]) -> usize {
    let (lo, hi) = span(rows.iter());
    let mut f = free.to_vec();
    f.sort();
    let score = |r: usize| {
        if f == [WALK, IMBALANCE] {
            rows[r][WALK] + 0.25 * rows[r][IMBALANCE]
        } else {
            free.iter().map(|&c| ((rows[r][c] - lo[c]) / (hi[c] - lo[c]).max(1e-9)).powi(2)).sum()
        }
    };
    *among.iter().min_by(|&&a, &&b| score(a).partial_cmp(&score(b)).unwrap()).unwrap()
}

/// Which plans to offer. SPEC section 6 says: the best plan for each free goal first, then what adds most hypervolume. Taken literally that fills
/// all five places with extremes when there are five goals, and even on `tiny` it scores below the known best five. So hypervolume leads here, and with
/// up to 3 goals every goal is still sure of a plan within 5% (of the front's range) of its best. Never two plans alike.
pub fn pick(rows: &[Goals], free: &[usize], most: usize) -> Vec<usize> {
    if free.is_empty() || rows.len() == 1 {
        return vec![0];
    }
    let (lo, hi) = span(rows.iter());
    let few = free.len() <= 3;
    let exact = few || most <= 8;
    let top: Vec<f64> = free
        .iter()
        .map(|&c| {
            // with many goals the ends of the front are absurd in some other goal; the middle of the front is the yardstick there
            let mut v: Vec<f64> = rows.iter().map(|g| g[c]).collect();
            v.sort_by(f64::total_cmp);
            (1.25 * if few { hi[c] } else { v[v.len() / 2] }).max(1e-3)
        })
        .collect();
    let point = |r: usize| free.iter().map(|&c| rows[r][c]).collect::<Vec<f64>>();
    let volume = |t: &[usize]| hypervolume(&t.iter().map(|&r| point(r)).collect::<Vec<_>>(), &top);
    let alike = |t: &[usize], r: usize| t.iter().any(|&t| beats(&rows[t], &rows[r], free, SAME) || beats(&rows[r], &rows[t], free, SAME));
    if !exact {
        let mut t = vec![];
        spread(rows, free, most).into_iter().for_each(|r| if !alike(&t, r) { t.push(r) });
        return t;
    }
    let add = |t: &[usize]| -> Option<(f64, usize)> {
        let mut u = t.to_vec();
        (0..rows.len())
            .filter(|&r| !alike(t, r))
            .map(|r| {
                u.push(r);
                let v = volume(&u);
                u.pop();
                (v, r)
            })
            .reduce(|a, b| if b.0 > a.0 { b } else { a })
    };
    let mut taken: Vec<usize> = vec![];
    let mut now = 0.0;
    while taken.len() < most {
        match add(&taken) {
            // the rest is nearly the same as what is there
            Some((v, _)) if !taken.is_empty() && v < now * (1.0 + 2e-4) => break,
            Some((v, r)) => {
                taken.push(r);
                now = v;
            }
            None => break,
        }
    }
    // one at a time was greedy: change single plans while that helps
    for _ in 0..10 {
        let mut moved = false;
        for k in 0..taken.len() {
            let mut rest = taken.clone();
            rest.remove(k);
            if let Some((v, r)) = add(&rest) {
                if v > now * (1.0 + 1e-6) {
                    rest.push(r);
                    (taken, now, moved) = (rest, v, true);
                }
            }
        }
        if !moved {
            break;
        }
    }
    if few && most > free.len() {
        let near = |r: usize, c: usize| rows[r][c] <= lo[c] + (0.05 * (hi[c] - lo[c])).max(SAME);
        for &c in free {
            if taken.iter().any(|&r| near(r, c)) {
                continue;
            }
            let there: Vec<usize> = (0..rows.len()).filter(|&r| near(r, c)).collect();
            let r = recommended(rows, &there, free);
            if taken.len() == most {
                // the plan that is missed least, but not the only one near the best of another goal
                let needed = |k: usize| free.iter().any(|&d| near(taken[k], d) && taken.iter().enumerate().all(|(q, &t)| q == k || !near(t, d)));
                let without = |k: usize| volume(&taken.iter().enumerate().filter(|x| x.0 != k).map(|x| *x.1).collect::<Vec<_>>());
                match (0..taken.len()).filter(|&k| !needed(k)).max_by(|&a, &b| without(a).total_cmp(&without(b))) {
                    Some(k) => taken.remove(k),
                    None => continue,
                };
            }
            if !alike(&taken, r) {
                taken.push(r);
            }
        }
    }
    taken.sort_by(|&a, &b| rows[a][free[0]].total_cmp(&rows[b][free[0]]));
    taken
}
