//! Local search: take a few neighbouring jobs out, put them back where they cost least, keep the result when it is good enough.
//! (Slack induction by string removals, Christiaens and Vanden Berghe 2020, with goals, tiers and rules of this problem.)
use crate::config::Config;
use crate::front::{Front, Plan, Settle};
use crate::problem::*;
use crate::rng::Rng;
use crate::state::*;
use std::sync::Arc;

const MUST: f64 = 1e7;

/// The direction one child is pushed in.
#[derive(Clone, Debug)]
pub struct Aim {
    /// price of one unit of each goal, settled goals included
    pub w: Goals,
    /// price of one unit of each settled tier
    pub tier: Vec<f64>,
    /// price of the free goals alone
    pub free: Goals,
    /// Some: judge by the worst goal, measured from these values
    pub worst_from: Option<Goals>,
    pub hot: f64,
}

impl Aim {
    pub fn cost(&self, g: &Goals, undone: usize, st: &Settle) -> f64 {
        let mut c = undone as f64 * MUST;
        for k in 0..self.tier.len() {
            c += self.tier[k] * if st.has_slack() { st.over(k, g, 0.0) + 1e-5 * st.value(k, g) } else { st.value(k, g) };
        }
        let sum: f64 = (0..8).map(|k| self.free[k] * g[k]).sum();
        c + match &self.worst_from {
            None => sum,
            Some(z) => 0.05 * sum + (0..8).map(|k| self.free[k] * (g[k] - z[k])).fold(0.0, f64::max) * self.free.iter().filter(|x| **x > 0.0).count() as f64,
        }
    }
}

#[derive(Default)]
pub struct Scratch {
    list: Vec<(f64, u32)>,
    gone: Vec<u32>,
    cand: Vec<u32>,
    stamp: Vec<u32>,
    empty: Vec<u32>,
    tick: u32,
    tidy: State,
    trial: Slot,
    tried: Vec<u64>,
    best: Vec<(f64, u32, u32)>,
    pub steps: u64,
}

impl Scratch {
    pub fn new(w: &World) -> Scratch {
        let none = vec![vec![]; w.i.ns];
        Scratch { stamp: vec![0; w.i.ns], empty: vec![0; w.i.ns], tidy: State::new(w, &none), tried: vec![0; 1024], ..Default::default() }
    }
}

fn take_out(w: &World, st: &mut State, s: usize, from: usize, len: usize, gone: &mut Vec<u32>) {
    st.touch(s);
    for j in st.slots[s].r.drain(from..from + len) {
        st.slot_of[j as usize] = NONE;
        gone.push(j);
    }
    st.changed(w, s);
}

fn ruin(w: &World, st: &mut State, cfg: &Config, rng: &mut Rng, x: &mut Scratch) {
    let n = w.i.nj;
    x.gone.clear();
    let served = n - st.out.len();
    if served == 0 {
        return;
    }
    let u = rng.f();
    if u < cfg.p_route {
        let mut s = rng.below(w.i.ns);
        while st.slots[s].r.is_empty() {
            s = (s + 1) % w.i.ns;
        }
        let len = st.slots[s].r.len();
        take_out(w, st, s, 0, len, &mut x.gone);
    } else if u < cfg.p_route + cfg.p_random {
        for _ in 0..1 + rng.below(cfg.ruin.max(1.0) as usize) {
            let j = rng.below(n);
            let s = st.slot_of[j];
            if s != NONE {
                let k = st.slots[s as usize].r.iter().position(|&q| q as usize == j).unwrap();
                take_out(w, st, s as usize, k, 1, &mut x.gone);
            }
        }
    } else {
        let used = st.slots.iter().filter(|s| !s.r.is_empty()).count();
        let most = cfg.piece.min(served as f64 / used as f64).max(1.0);
        let strings = (rng.range(1.0, (4.0 * cfg.ruin / (1.0 + most)).max(1.0) + 1.0) as usize).max(1);
        let seed = rng.below(n) as u32;
        x.tick += 1;
        let mut done = 0;
        for &c in std::iter::once(&seed).chain(w.near[seed as usize].iter()) {
            if done >= strings {
                break;
            }
            let s = st.slot_of[c as usize];
            if s == NONE || x.stamp[s as usize] == x.tick {
                continue;
            }
            let s = s as usize;
            x.stamp[s] = x.tick;
            done += 1;
            let len_r = st.slots[s].r.len();
            let len = (rng.range(1.0, (len_r as f64).min(most) + 1.0) as usize).clamp(1, len_r);
            let at = st.slots[s].r.iter().position(|&q| q == c).unwrap();
            let lo = (at + 1).saturating_sub(len);
            let hi = at.min(len_r - len);
            let from = lo + rng.below(hi - lo + 1);
            if len > 1 && len < len_r && rng.f() < 0.3 {
                // leave one of the piece where it is
                let hole = rng.below(len);
                take_out(w, st, s, from, len, &mut x.gone);
                let keep = x.gone.len() - len + hole;
                let j = x.gone.remove(keep);
                st.slots[s].r.insert(from, j);
                st.slot_of[j as usize] = s as u32;
                st.changed(w, s);
            } else {
                take_out(w, st, s, from, len, &mut x.gone);
            }
        }
    }
    if w.has_after {
        // who waits for a job that is gone goes too
        let mut k = 0;
        while k < x.gone.len() {
            for &q in &w.next[x.gone[k] as usize] {
                let s = st.slot_of[q as usize];
                if s != NONE {
                    let at = st.slots[s as usize].r.iter().position(|&z| z == q).unwrap();
                    take_out(w, st, s as usize, at, 1, &mut x.gone);
                }
            }
            k += 1;
        }
        st.clock(w);
    }
    st.out.extend_from_slice(&x.gone);
}

/// Puts jobs that are out back in, each where it costs least. What does not fit, or costs more than it is worth, stays out.
pub fn recreate(w: &World, st: &mut State, cfg: &Config, aim: &Aim, rng: &mut Rng, x: &mut Scratch) {
    let i = &w.i;
    let kinds = [cfg.by_random, cfg.by_value, cfg.by_ratio, cfg.by_work, cfg.by_far, cfg.by_near];
    let mut u = rng.f() * kinds.iter().sum::<f64>();
    let kind = kinds.iter().position(|k| { u -= k; u < 0.0 }).unwrap_or(0);
    let mut list = std::mem::take(&mut x.list);
    list.clear();
    for &j in &st.out {
        let q = j as usize;
        let r = rng.f();
        let k = match kind {
            0 => r,
            1 => -i.value[q] + 0.5 * r * i.value[q].min(1.0),
            2 => -i.value[q] / (i.work[q] + 3.0) * (0.7 + 0.6 * r),
            3 => -i.work[q] + 5.0 * r,
            4 => -w.far[q] * (0.9 + 0.2 * r),
            _ => w.far[q] * (0.9 + 0.2 * r),
        };
        list.push((if i.mandatory[q] { k - 1e12 } else { k }, j));
    }
    list.sort_unstable_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
    let rounds = if w.has_after { 4 } else { 1 };
    for _ in 0..rounds {
        let mut placed = false;
        for e in list.iter_mut() {
            let j = e.1 as usize;
            if e.1 == NONE || (cfg.skip > 0.0 && !i.mandatory[j] && rng.f() < cfg.skip) {
                continue;
            }
            if w.has_after && i.after[j].iter().any(|&a| st.slot_of[a as usize] == NONE) {
                continue;
            }
            if put_in(w, st, cfg, aim, rng, x, j) {
                placed = true;
                e.1 = NONE;
            }
        }
        if !placed {
            break;
        }
    }
    let slot_of = &st.slot_of;
    st.out.retain(|&j| slot_of[j as usize] == NONE);
    x.list = list;
}

fn put_in(w: &World, st: &mut State, cfg: &Config, aim: &Aim, rng: &mut Rng, x: &mut Scratch, j: usize) -> bool {
    let i = &w.i;
    let p = &aim.w;
    let l = i.loc[j] as usize * i.nl;
    let (to_j, from_j) = (&w.back[l..l + i.nl], &i.metres[l..l + i.nl]);
    let (work, kj) = (i.work[j], i.key[j]);
    let ready = if w.has_after { i.after[j].iter().map(|&a| { let s = st.slot_of[a as usize] as usize; let k = st.slots[s].r.iter().position(|&q| q == a).unwrap(); st.slots[s].fin[k] }).fold(-NEVER, f64::max) } else { -NEVER };
    let earliest = i.earliest[j].max(ready);
    x.tick += 1;
    let tick = x.tick;
    let mine = &w.slots_of[j];
    let few = mine.len() > 24 && cfg.neighbours > 0.0;
    if few {
        x.cand.clear();
        let mut left = cfg.neighbours as usize;
        for &q in &w.near[j] {
            let s = st.slot_of[q as usize];
            if s != NONE {
                if x.stamp[s as usize] != tick && i.fit(s as usize, j) {
                    x.stamp[s as usize] = tick;
                    x.cand.push(s);
                }
                left -= 1;
                if left == 0 {
                    break;
                }
            }
        }
        for _ in 0..3 {
            let s = mine[rng.below(mine.len())];
            if x.stamp[s as usize] != tick {
                x.stamp[s as usize] = tick;
                x.cand.push(s);
            }
        }
        if let Some(&s) = mine.iter().find(|&&s| st.slots[s as usize].r.is_empty() && x.stamp[s as usize] != tick) {
            x.cand.push(s);
        }
    }
    let (wi, wl, wz, wt, wd, wu) = (p[IMBALANCE], p[LONGEST], p[ZONES], p[LATE], p[DELAY], p[USED]);
    let (mut long1, mut long2) = ((0.0, NONE), 0.0);
    if wl > 0.0 {
        for (s, q) in st.slots.iter().enumerate() {
            let e = if q.r.is_empty() { 0.0 } else { q.end - i.from[s] };
            if e > long1.0 {
                long2 = long1.0;
                long1 = (e, s as u32);
            } else if e > long2 {
                long2 = e;
            }
        }
    }
    let worth = p[UNSERVED] * i.value[j] + if i.mandatory[j] { MUST } else { 0.0 };
    let mut best = (worth, NONE, 0u32);
    x.best.clear();
    let mut known_other = (-1, 0.0);
    let slots: &[u32] = if few { &x.cand } else { mine };
    for &su in slots {
        let s = su as usize;
        let q = &st.slots[s];
        let n = q.r.len();
        if n >= i.max_jobs[s] || work > q.spare + 1e-9 {
            continue;
        }
        if n == 0 {
            let c = w.class[s] as usize;
            if x.empty[c] == tick {
                continue;
            }
            x.empty[c] = tick;
        } else if i.one_zone && i.zone[q.r[0] as usize] != i.zone[j] {
            continue;
        }
        let pace = i.pace[s];
        let (mut hi, mut lo, mut other, mut uneven): (f64, f64, f64, f64) = (0.0, 0.0, 0.0, 0.0);
        let g = i.balance[s];
        if wi > 0.0 && g >= 0 {
            (hi, lo) = st.ends[g as usize].without(su);
            if known_other.0 != g {
                known_other = (g, st.ends.iter().enumerate().filter(|x| x.0 as i32 != g).map(|x| x.1.all()).fold(0.0, f64::max));
            }
            other = known_other.1;
            uneven = f64::max(other, st.ends[g as usize].all());
        }
        let long = if long1.1 == su { long2 } else { long1.0 };
        for k in 0..=n {
            if k > 0 && q.key[k - 1] > kj {
                break;
            }
            if k < n && q.key[k] < kj {
                continue;
            }
            if cfg.blink > 0.0 && rng.f() < cfg.blink {
                continue;
            }
            let (a, before) = if k == 0 { (i.start[s] as usize, i.from[s]) } else { (q.loc[k - 1] as usize, q.fin[k - 1]) };
            let w1 = to_j[a] * pace;
            let w2 = if k < n { from_j[q.loc[k] as usize] * pace } else if i.end[s] != NONE { from_j[i.end[s] as usize] * pace } else { 0.0 };
            let w0 = q.leg[k];
            let walk = w1 + w2 - w0;
            let mut d = p[WALK] * walk;
            if d - wi * uneven - wz >= best.0 && !w.has_after {
                continue; // walking alone costs more than the best place, even if this one took away all unevenness
            }
            let begin = (before + w1).max(earliest);
            let fin = begin + work;
            if !(fin <= i.latest[j] + 1e-9) {
                continue;
            }
            let shift = fin + w2 - (before + w0);
            if !(shift <= q.room[k] + 1e-9) {
                continue;
            }
            if wi > 0.0 && g >= 0 {
                let b = q.walk + q.work + walk + work;
                d += wi * (f64::max(other, hi.max(b) - lo.min(b)) - uneven);
            }
            if wl > 0.0 {
                let end = if shift >= 0.0 { q.end + (shift - q.waits[k]).max(0.0) } else { q.end };
                d += wl * (long.max(end - i.from[s]) - long1.0);
            }
            if wz > 0.0 {
                let z = i.zone[j];
                let left = k > 0 && i.zone[q.r[k - 1] as usize] != z;
                let right = k < n && i.zone[q.r[k] as usize] != z;
                let was = k > 0 && k < n && i.zone[q.r[k - 1] as usize] != i.zone[q.r[k] as usize];
                d += wz * (left as i32 + right as i32 - was as i32) as f64;
            }
            if n == 0 {
                d += wu;
            }
            if wt > 0.0 || wd > 0.0 {
                d += wt * (fin - i.due[j]).max(0.0) + wd * i.value[j] * begin;
                let mut by = shift;
                for m in k..n {
                    if by >= 0.0 {
                        by = (by - q.wait[m]).max(0.0);
                        if by == 0.0 {
                            break;
                        }
                    }
                    let r = q.r[m] as usize;
                    d += wd * i.value[r] * by + wt * ((q.fin[m] + by - i.due[r]).max(0.0) - (q.fin[m] - i.due[r]).max(0.0));
                }
            }
            if w.has_after {
                if d < worth {
                    x.best.push((d, su, k as u32));
                }
            } else if d < best.0 {
                best = (d, su, k as u32);
            }
        }
    }
    if !w.has_after {
        if best.1 == NONE {
            return false;
        }
        let s = best.1 as usize;
        st.touch(s);
        st.slots[s].r.insert(best.2 as usize, j as u32);
        st.slot_of[j] = best.1;
        st.changed(w, s);
        return true;
    }
    // walks wait for each other: the estimate above took the other walks as they are, so try the best few for real
    x.best.sort_unstable_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)).then(a.2.cmp(&b.2)));
    for q in 0..x.best.len().min(6) {
        let (_, su, k) = x.best[q];
        let s = su as usize;
        st.touch(s);
        st.slots[s].r.insert(k as usize, j as u32);
        st.slot_of[j] = su;
        st.changed(w, s);
        if st.clock(w) && st.all_ok() {
            return true;
        }
        st.slots[s].r.remove(k as usize);
        st.slot_of[j] = NONE;
        st.changed(w, s);
        st.clock(w);
    }
    false
}

/// Shortens every route as far as it costs nothing in the other goals the problem names (SPEC section 4, detours).
/// `thorough`: short routes also by trying every order.
pub fn tidy(w: &World, st: &mut State, trial: &mut Slot, thorough: bool) {
    for s in 0..w.i.ns {
        while st.slots[s].r.len() > 1 && (tidy_once(w, st, trial, s) || (thorough && st.slots[s].r.len() <= 8 && every_order(w, st, trial, s))) {}
    }
}

fn accept_order(w: &World, st: &mut State, trial: &mut Slot, s: usize) -> bool {
    trial.refresh(w, s, &st.ready);
    let (o, c, n) = (&st.slots[s], &*trial, &w.named);
    if w.has_after {
        let before = st.goals(w);
        st.mark();
        st.touch(s);
        st.slots[s].r.clone_from(&trial.r);
        st.changed(w, s);
        if st.clock(w) && st.all_ok() {
            let g = st.goals(w);
            if g[WALK] < before[WALK] - 1e-7 && (0..8).all(|k| k == IMBALANCE || !n[k] || g[k] <= before[k] + 1e-9) {
                st.mark();
                return true;
            }
        }
        st.undo(w);
        return false;
    }
    let fine = c.ok && c.walk < o.walk - 1e-7 && (!n[LATE] || c.late <= o.late + 1e-9) && (!n[ZONES] || c.changes <= o.changes) && (!n[DELAY] || c.delay <= o.delay + 1e-9) && (!n[LONGEST] || c.end <= o.end + 1e-9);
    if fine {
        std::mem::swap(&mut st.slots[s], trial);
        if w.i.balance[s] >= 0 {
            st.group_end(w, w.i.balance[s] as usize);
        }
    }
    fine
}

fn tidy_once(w: &World, st: &mut State, trial: &mut Slot, s: usize) -> bool {
    let i = &w.i;
    let n = st.slots[s].r.len();
    let m = |a: u32, b: u32| if b == NONE { 0.0 } else { i.metres[a as usize * i.nl + b as usize] };
    let place = |q: &Slot, k: isize| if k < 0 { i.start[s] } else if k as usize >= n { i.end[s] } else { q.loc[k as usize] };
    for a in 0..n as isize {
        for len in 1..=3.min(n as isize - a) {
            for turned in [false, true] {
                if turned && len == 1 {
                    continue;
                }
                for b in -1..n as isize {
                    // the piece a..a+len goes between b and b+1
                    if b >= a - 1 && b < a + len {
                        continue;
                    }
                    let q = &st.slots[s];
                    let (f, l) = (place(q, a), place(q, a + len - 1));
                    let (h, t) = if turned { (l, f) } else { (f, l) };
                    let inner = |x: bool| (a..a + len - 1).map(|k| if x { m(place(q, k + 1), place(q, k)) } else { m(place(q, k), place(q, k + 1)) }).sum::<f64>();
                    let (p0, p1, x0, x1) = (place(q, a - 1), place(q, a + len), place(q, b), place(q, b + 1));
                    let d = m(p0, p1) - m(p0, f) - m(l, p1) + m(x0, h) + m(t, x1) - m(x0, x1) + if turned { inner(true) - inner(false) } else { 0.0 };
                    if d < -1e-5 {
                        trial.r.clear();
                        let piece = &q.r[a as usize..(a + len) as usize];
                        let put = |v: &mut Vec<u32>| if turned { v.extend(piece.iter().rev()) } else { v.extend(piece) };
                        if b < 0 {
                            put(&mut trial.r);
                        }
                        for k in 0..n as isize {
                            if k < a || k >= a + len {
                                trial.r.push(q.r[k as usize]);
                            }
                            if k == b {
                                put(&mut trial.r);
                            }
                        }
                        if accept_order(w, st, trial, s) {
                            return true;
                        }
                    }
                }
            }
        }
    }
    for a in 0..n as isize - 1 {
        let (mut there, mut back) = (0.0, 0.0);
        for b in a + 1..n as isize {
            let q = &st.slots[s];
            there += m(place(q, b - 1), place(q, b));
            back += m(place(q, b), place(q, b - 1));
            let (p0, p1) = (place(q, a - 1), place(q, b + 1));
            let d = m(p0, place(q, b)) + back + m(place(q, a), p1) - m(p0, place(q, a)) - there - m(place(q, b), p1);
            if d < -1e-5 {
                trial.r.clone_from(&q.r);
                trial.r[a as usize..=b as usize].reverse();
                if accept_order(w, st, trial, s) {
                    return true;
                }
            }
        }
    }
    false
}

/// All orders of a short route, cut off as soon as they walk more than the route does now, even if every job still to come had
/// its shortest way in. `least`: that way for each job of the route; `rest`: their sum over the jobs still to come, and home.
fn every_order(w: &World, st: &mut State, trial: &mut Slot, s: usize) -> bool {
    fn go(w: &World, st: &mut State, trial: &mut Slot, s: usize, way: &mut Vec<u32>, left: &mut Vec<(u32, f64)>, at: usize, walked: f64, rest: f64, most: f64) -> bool {
        let i = &w.i;
        if left.is_empty() {
            let home = if i.end[s] != NONE { i.metres[at * i.nl + i.end[s] as usize] } else { 0.0 };
            if walked + home >= most - 1e-5 {
                return false;
            }
            trial.r.clone_from(way);
            return accept_order(w, st, trial, s);
        }
        for k in 0..left.len() {
            let (j, least) = left[k];
            let to = i.loc[j as usize] as usize;
            let d = walked + i.metres[at * i.nl + to];
            let after = rest - least;
            if d + after < most - 1e-5 + 1e-7 && way.last().map_or(true, |&p| i.key[p as usize] <= i.key[j as usize]) {
                left.swap_remove(k);
                way.push(j);
                let found = go(w, st, trial, s, way, left, to, d, after, most);
                way.pop();
                left.push((j, least));
                let e = left.len() - 1;
                left.swap(k, e);
                if found {
                    return true;
                }
            }
        }
        false
    }
    let (i, r) = (&w.i, &st.slots[s].r);
    let most = st.slots[s].walk / i.pace[s];
    let m = |a: usize, b: usize| i.metres[a * i.nl + b];
    let place = |j: u32| i.loc[j as usize] as usize;
    let start = i.start[s] as usize;
    let mut left: Vec<(u32, f64)> = r.iter().map(|&j| (j, r.iter().filter(|&&a| a != j).map(|&a| m(place(a), place(j))).fold(m(start, place(j)), f64::min))).collect();
    let home = if i.end[s] != NONE { r.iter().map(|&a| m(place(a), i.end[s] as usize)).fold(f64::INFINITY, f64::min) } else { 0.0 };
    let rest = left.iter().map(|x| x.1).sum::<f64>() + home;
    if !(rest < most) {
        return false;
    }
    let mut way = Vec::with_capacity(left.len());
    go(w, st, trial, s, &mut way, &mut left, start, 0.0, rest, most)
}

/// Runs `steps` steps from `st` towards `aim`. Returns the best plan by the aim. Everything new for the front goes to `found`, tidied.
#[allow(clippy::too_many_arguments)]
pub fn improve(w: &World, st: &mut State, aim: &Aim, cfg: &Config, rng: &mut Rng, known: &Front, found: &mut Front, x: &mut Scratch, steps: usize, stop: &dyn Fn() -> bool) -> Plan {
    // with slack it can pay to leave a job out on purpose
    let slack = Config { skip: cfg.skip.max(0.1), ..cfg.clone() };
    let cfg = if known.settle.has_slack() { &slack } else { cfg };
    let look = if known.free.len() > 3 && w.i.nj > 15 { 8 } else { 1 };
    let mut goals = st.goals(w);
    let mut undone = st.undone(w);
    let mut cost = aim.cost(&goals, undone, &known.settle);
    let mut best = (cost, goals, undone, st.routes());
    offer(w, st, &goals, undone, known, found, x);
    for n in 0..steps {
        if n % 16 == 15 && stop() {
            break;
        }
        x.steps += 1;
        st.mark();
        ruin(w, st, cfg, rng, x);
        recreate(w, st, cfg, aim, rng, x);
        if !st.touched_ok() {
            // without a job the way between its neighbours can be longer, or closed
            st.undo(w);
            continue;
        }
        let g = st.goals(w);
        let u = st.undone(w);
        let c = aim.cost(&g, u, &known.settle);
        // every plan seen may belong to the front, also one this child's direction turns down
        if n % look == 0 || c < best.0 {
            offer(w, st, &g, u, known, found, x);
        }
        if c >= cost - aim.hot * rng.f().max(1e-300).ln() {
            st.undo(w);
            continue;
        }
        (goals, undone, cost) = (g, u, c);
        if cost < best.0 - 1e-9 {
            best.0 = cost;
            best.1 = goals;
            best.2 = undone;
            for (b, s) in best.3.iter_mut().zip(&st.slots) {
                b.clone_from(&s.r);
            }
        }
    }
    Plan { goals: best.1, undone: best.2, routes: Arc::new(best.3) }
}

fn offer(w: &World, st: &State, g: &Goals, undone: usize, known: &Front, found: &mut Front, x: &mut Scratch) {
    if undone > 0 || !known.wants(g, undone) || !found.wants(g, undone) {
        return;
    }
    // a plan whose tidied self was refused before is not tidied again
    let h = g.iter().fold(0u64, |h, v| (h.rotate_left(7) ^ v.to_bits()).wrapping_mul(0x9E3779B97F4A7C15)) | 1;
    let seat = (h >> 54) as usize;
    if x.tried[seat] == h {
        return;
    }
    x.tried[seat] = h;
    x.tidy.copy(st);
    // thoroughly, also here: a hidden detour looks more even, pushes the honest plan out of the front, and is only found out at the end
    tidy(w, &mut x.tidy, &mut x.trial, true);
    let g = x.tidy.goals(w);
    if known.wants(&g, 0) && found.wants(&g, 0) {
        found.add(Plan { goals: g, undone: 0, routes: Arc::new(x.tidy.routes()) });
    }
}

impl Scratch {
    /// Forgets what another task left, so that the answer does not depend on which thread ran it.
    pub fn clean(&mut self) {
        self.tried.iter_mut().for_each(|x| *x = 0);
        self.steps = 0;
    }
}
