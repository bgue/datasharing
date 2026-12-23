//! One plan while it is being changed: routes with their clock cached, so that trying a job in a place costs a few additions.
use crate::problem::*;

/// Facts about the problem that every search thread reads.
pub struct World {
    pub i: Instance,
    /// metres the other way round, so that "walk to j" is one row too
    pub back: Vec<f64>,
    pub slots_of: Vec<Vec<u32>>,
    /// the other jobs, nearest first
    pub near: Vec<Vec<u32>>,
    /// slots that are the same in every way have the same number
    pub class: Vec<u32>,
    pub next: Vec<Vec<u32>>,
    pub has_after: bool,
    pub named: [bool; 8],
    pub groups: usize,
    pub group_slots: Vec<Vec<u32>>,
    /// metres from the start of a slot that fits
    pub far: Vec<f64>,
}

impl World {
    pub fn new(i: Instance) -> World {
        let (n, l) = (i.nj, i.nl);
        let mut back = vec![0.0; l * l];
        for a in 0..l {
            for b in 0..l {
                back[b * l + a] = i.metres[a * l + b];
            }
        }
        let slots_of: Vec<Vec<u32>> = (0..n).map(|j| (0..i.ns as u32).filter(|&s| i.fit(s as usize, j)).collect()).collect();
        let near = (0..n)
            .map(|a| {
                let d = |b: u32| i.metres[i.loc[a] as usize * l + i.loc[b as usize] as usize].min(back[i.loc[a] as usize * l + i.loc[b as usize] as usize]);
                let mut v: Vec<(f64, u32)> = (0..n as u32).filter(|&b| b as usize != a).map(|b| (d(b), b)).collect();
                let k = v.len().min(100);
                if v.len() > k {
                    v.select_nth_unstable_by(k, |x, y| x.partial_cmp(y).unwrap());
                    v.truncate(k);
                }
                v.sort_by(|x, y| x.partial_cmp(y).unwrap());
                v.into_iter().map(|x| x.1).collect()
            })
            .collect();
        let mut class: Vec<u32> = vec![];
        for s in 0..i.ns {
            let same = |q: usize| {
                i.start[q] == i.start[s] && i.end[q] == i.end[s] && i.from[q] == i.from[s] && i.to[q] == i.to[s] && i.max_jobs[q] == i.max_jobs[s]
                    && i.balance[q] == i.balance[s] && i.pace[q] == i.pace[s] && i.fits[q * n..(q + 1) * n] == i.fits[s * n..(s + 1) * n]
            };
            // compare with the first slot of each class only
            let c = (0..s).find(|&q| class[q] == q as u32 && same(q)).unwrap_or(s);
            class.push(c as u32);
        }
        let mut next = vec![vec![]; n];
        for (j, a) in i.after.iter().enumerate() {
            a.iter().for_each(|&x| next[x as usize].push(j as u32));
        }
        let groups = i.balance.iter().max().map_or(0, |m| (m + 1) as usize);
        let group_slots = (0..groups).map(|g| (0..i.ns as u32).filter(|&s| i.balance[s as usize] == g as i32).collect()).collect();
        let far = (0..n).map(|j| slots_of[j].first().map_or(0.0, |&s| i.metres[i.start[s as usize] as usize * l + i.loc[j] as usize]).min(1e9)).collect();
        World { back, near, class, has_after: i.after.iter().any(|a| !a.is_empty()), named: i.goals.named(), next, groups, group_slots, far, slots_of, i }
    }
}

/// One route and its clock.
#[derive(Default)]
pub struct Slot {
    pub r: Vec<u32>,
    pub loc: Vec<u32>,
    pub key: Vec<i32>,
    /// walk into stop k; [n] is the walk to the end
    pub leg: Vec<f64>,
    pub fin: Vec<f64>,
    pub start: Vec<f64>,
    pub wait: Vec<f64>,
    /// how much later one may arrive at stop k without breaking a rule from there on
    pub room: Vec<f64>,
    /// all waiting from stop k on: a delay shrinks by this much on its way to the end
    pub waits: Vec<f64>,
    pub spare: f64,
    pub walk: f64,
    pub work: f64,
    pub end: f64,
    pub late: f64,
    pub delay: f64,
    pub changes: f64,
    pub ok: bool,
}

impl Clone for Slot {
    fn clone(&self) -> Slot {
        let mut x = Slot::default();
        x.clone_from(self);
        x
    }
    /// Keeps the memory it has: this runs for every route a step touches.
    fn clone_from(&mut self, o: &Slot) {
        self.r.clone_from(&o.r);
        self.loc.clone_from(&o.loc);
        self.key.clone_from(&o.key);
        self.leg.clone_from(&o.leg);
        self.fin.clone_from(&o.fin);
        self.start.clone_from(&o.start);
        self.wait.clone_from(&o.wait);
        self.room.clone_from(&o.room);
        self.waits.clone_from(&o.waits);
        (self.spare, self.walk, self.work, self.end) = (o.spare, o.walk, o.work, o.end);
        (self.late, self.delay, self.changes, self.ok) = (o.late, o.delay, o.changes, o.ok);
    }
}

impl Slot {
    pub fn busy(&self) -> f64 {
        self.walk + self.work
    }

    pub fn refresh(&mut self, w: &World, s: usize, ready: &[f64]) {
        let i = &w.i;
        let n = self.r.len();
        self.loc.clear();
        self.key.clear();
        self.leg.clear();
        self.fin.clear();
        self.start.clear();
        self.wait.clear();
        let (mut t, mut at, pace) = (i.from[s], i.start[s] as usize, i.pace[s]);
        (self.walk, self.work, self.late, self.delay, self.changes, self.ok) = (0.0, 0.0, 0.0, 0.0, 0.0, n <= i.max_jobs[s]);
        for k in 0..n {
            let j = self.r[k] as usize;
            let l = i.loc[j];
            let leg = i.metres[at * i.nl + l as usize] * pace;
            let arrive = t + leg;
            let mut begin = arrive.max(i.earliest[j]);
            if w.has_after {
                begin = begin.max(ready[j]);
            }
            t = begin + i.work[j];
            self.ok &= t <= i.latest[j] + 1e-7;
            if k > 0 {
                let p = self.r[k - 1] as usize;
                let other = i.zone[p] != i.zone[j];
                self.changes += other as u8 as f64;
                self.ok &= !(other && i.one_zone) && i.key[p] <= i.key[j];
            }
            self.walk += leg;
            self.work += i.work[j];
            self.late += (t - i.due[j]).max(0.0);
            self.delay += i.value[j] * begin;
            self.loc.push(l);
            self.key.push(i.key[j]);
            self.leg.push(leg);
            self.start.push(begin);
            self.wait.push(begin - arrive);
            self.fin.push(t);
            at = l as usize;
        }
        let home = if n > 0 && i.end[s] != NONE { i.metres[at * i.nl + i.end[s] as usize] * pace } else { 0.0 };
        self.leg.push(home);
        self.walk += home;
        self.end = t + home;
        self.ok &= self.end <= i.to[s] + 1e-7;
        self.room.clear();
        self.room.resize(n + 1, 0.0);
        self.waits.clear();
        self.waits.resize(n + 1, 0.0);
        self.room[n] = i.to[s] - self.end;
        let (mut most, mut longest) = (self.room[n], home);
        for k in (0..n).rev() {
            self.waits[k] = self.waits[k + 1] + self.wait[k];
            self.room[k] = (i.latest[self.r[k] as usize] - (self.fin[k] - self.wait[k])).min(self.wait[k] + self.room[k + 1]);
            most = most.max(self.room[k]);
            longest = longest.max(self.leg[k]);
        }
        self.spare = most + longest;
    }
}

/// The two busiest and the two idlest slots of a balance group: enough to know the rest of the group without any one slot.
#[derive(Clone, Copy)]
pub struct Ends {
    hi: [(f64, u32); 2],
    lo: [(f64, u32); 2],
}

impl Ends {
    pub fn all(&self) -> f64 {
        self.hi[0].0 - self.lo[0].0
    }
    /// (busiest, idlest) of the others
    #[inline]
    pub fn without(&self, s: u32) -> (f64, f64) {
        (if self.hi[0].1 == s { self.hi[1].0 } else { self.hi[0].0 }, if self.lo[0].1 == s { self.lo[1].0 } else { self.lo[0].0 })
    }
}

#[derive(Default)]
pub struct State {
    pub slots: Vec<Slot>,
    pub slot_of: Vec<u32>,
    pub out: Vec<u32>,
    pub ready: Vec<f64>,
    pub ends: Vec<Ends>,
    // for going back
    saved: Vec<Slot>,
    touched: Vec<u32>,
    is_touched: Vec<bool>,
    old_out: Vec<u32>,
    old_ready: Vec<f64>,
    // the clock over all slots
    pointer: Vec<usize>,
    time: Vec<f64>,
    done: Vec<f64>,
}

impl State {
    pub fn new(w: &World, routes: &[Vec<u32>]) -> State {
        let n = w.i.ns;
        let mut st = State {
            slots: vec![Slot::default(); n],
            slot_of: vec![NONE; w.i.nj],
            ready: vec![-NEVER; if w.has_after { w.i.nj } else { 0 }],
            saved: vec![Slot::default(); n],
            is_touched: vec![false; n],
            pointer: vec![0; n],
            time: vec![0.0; n],
            done: vec![NEVER; if w.has_after { w.i.nj } else { 0 }],
            ..Default::default()
        };
        for (s, r) in routes.iter().enumerate() {
            r.iter().for_each(|&j| st.slot_of[j as usize] = s as u32);
            st.slots[s].r.clone_from(r);
        }
        st.out = (0..w.i.nj as u32).filter(|&j| st.slot_of[j as usize] == NONE).collect();
        for s in 0..n {
            st.slots[s].refresh(w, s, &st.ready);
        }
        st.clock(w);
        st.group_ends(w);
        st
    }

    /// Becomes the same plan as `o`, in the memory it has.
    pub fn copy(&mut self, o: &State) {
        self.slots.clone_from(&o.slots);
        self.slot_of.clone_from(&o.slot_of);
        self.out.clone_from(&o.out);
        self.ready.clone_from(&o.ready);
        self.ends.clone_from(&o.ends);
        self.mark();
    }

    pub fn routes(&self) -> Vec<Vec<u32>> {
        self.slots.iter().map(|s| s.r.clone()).collect()
    }

    fn group_ends(&mut self, w: &World) {
        self.ends.clear();
        for g in 0..w.groups {
            self.ends.push(Ends { hi: [(0.0, NONE); 2], lo: [(0.0, NONE); 2] });
            self.group_end(w, g);
        }
    }

    pub fn group_end(&mut self, w: &World, g: usize) {
        let (mut hi, mut lo) = ([(f64::NEG_INFINITY, NONE); 2], [(f64::INFINITY, NONE); 2]);
        for &s in &w.group_slots[g] {
            let b = self.slots[s as usize].busy();
            if b > hi[0].0 {
                hi = [(b, s), hi[0]];
            } else if b > hi[1].0 {
                hi[1] = (b, s);
            }
            if b < lo[0].0 {
                lo = [(b, s), lo[0]];
            } else if b < lo[1].0 {
                lo[1] = (b, s);
            }
        }
        self.ends[g] = Ends { hi, lo };
    }

    /// Marks a point to go back to.
    pub fn mark(&mut self) {
        for &s in &self.touched {
            self.is_touched[s as usize] = false;
        }
        self.touched.clear();
        self.old_out.clone_from(&self.out);
        self.old_ready.clone_from(&self.ready);
    }

    pub fn touch(&mut self, s: usize) {
        if !self.is_touched[s] {
            self.is_touched[s] = true;
            self.touched.push(s as u32);
            self.saved[s].clone_from(&self.slots[s]);
        }
    }

    /// Back to the mark.
    pub fn undo(&mut self, w: &World) {
        for k in 0..self.touched.len() {
            let s = self.touched[k] as usize;
            self.slots[s].r.iter().for_each(|&j| self.slot_of[j as usize] = NONE);
        }
        for k in 0..self.touched.len() {
            let s = self.touched[k] as usize;
            std::mem::swap(&mut self.slots[s], &mut self.saved[s]);
            self.slots[s].r.iter().for_each(|&j| self.slot_of[j as usize] = s as u32);
            self.is_touched[s] = false;
        }
        self.touched.clear();
        std::mem::swap(&mut self.out, &mut self.old_out);
        std::mem::swap(&mut self.ready, &mut self.old_ready);
        self.group_ends(w);
    }

    /// Works out who waits for whom, slot by slot in time. False: two walks wait for each other, or a job waits for one nobody does.
    pub fn clock(&mut self, w: &World) -> bool {
        if !w.has_after {
            return true;
        }
        let i = &w.i;
        let mut left = 0;
        for s in 0..i.ns {
            self.pointer[s] = 0;
            left += self.slots[s].r.len();
        }
        self.done.iter_mut().for_each(|x| *x = NEVER);
        while left > 0 {
            let mut moved = false;
            for s in 0..i.ns {
                while self.pointer[s] < self.slots[s].r.len() {
                    let k = self.pointer[s];
                    let j = self.slots[s].r[k] as usize;
                    let ready = i.after[j].iter().map(|&a| self.done[a as usize]).fold(-NEVER, f64::max);
                    if ready >= NEVER {
                        break;
                    }
                    if ready != self.ready[j] {
                        self.ready[j] = ready;
                    }
                    let before = if k == 0 { i.from[s] } else { self.time[s] };
                    let t = (before + self.slots[s].leg[k]).max(i.earliest[j]).max(ready) + i.work[j];
                    self.time[s] = t;
                    self.done[j] = t;
                    self.pointer[s] += 1;
                    left -= 1;
                    moved = true;
                }
            }
            if !moved {
                return false;
            }
        }
        for s in 0..i.ns {
            let sl = &self.slots[s];
            if sl.r.iter().enumerate().any(|(k, &j)| sl.fin[k] != self.done[j as usize]) {
                self.touch(s);
                self.slots[s].refresh(w, s, &self.ready);
                if i.balance[s] >= 0 && !self.ends.is_empty() {
                    self.group_end(w, i.balance[s] as usize);
                }
            }
        }
        true
    }

    pub fn changed(&mut self, w: &World, s: usize) {
        self.slots[s].refresh(w, s, &self.ready);
        if w.i.balance[s] >= 0 {
            self.group_end(w, w.i.balance[s] as usize);
        }
    }

    pub fn goals(&self, w: &World) -> Goals {
        let mut g = [0.0; 8];
        for (s, x) in self.slots.iter().enumerate() {
            if !x.r.is_empty() {
                g[LATE] += x.late;
                g[LONGEST] = f64::max(g[LONGEST], x.end - w.i.from[s]);
                g[WALK] += x.walk;
                g[ZONES] += x.changes;
                g[USED] += 1.0;
                g[DELAY] += x.delay;
            }
        }
        g[UNSERVED] = self.out.iter().map(|&j| w.i.value[j as usize]).fold(w.i.lost, |a, b| a + b);
        g[IMBALANCE] = self.ends.iter().map(|e| e.all()).fold(0.0, f64::max);
        g
    }

    pub fn undone(&self, w: &World) -> usize {
        self.out.iter().filter(|&&j| w.i.mandatory[j as usize]).count()
    }

    pub fn touched_ok(&self) -> bool {
        self.touched.iter().all(|&s| self.slots[s as usize].ok)
    }

    pub fn all_ok(&self) -> bool {
        self.slots.iter().all(|s| s.ok)
    }

    /// Makes any routes allowed by dropping jobs: for plans from outside and for children of two parents.
    pub fn repair(w: &World, routes: &[Vec<u32>]) -> State {
        let i = &w.i;
        let mut seen = vec![false; i.nj];
        let mut rs: Vec<Vec<u32>> = vec![vec![]; i.ns];
        for (s, r) in routes.iter().enumerate() {
            for &j in r {
                if i.fit(s, j as usize) && !std::mem::replace(&mut seen[j as usize], true) {
                    rs[s].push(j);
                }
            }
            rs[s].sort_by_key(|&j| i.key[j as usize]);
            if i.one_zone && !rs[s].is_empty() {
                let z = i.zone[rs[s][0] as usize];
                rs[s].retain(|&j| i.zone[j as usize] == z);
            }
        }
        loop {
            let mut st = State::new(w, &rs);
            let mut again = false;
            if w.has_after {
                for r in rs.iter_mut() {
                    let n = r.len();
                    r.retain(|&j| i.after[j as usize].iter().all(|&a| st.slot_of[a as usize] != NONE));
                    again |= r.len() < n;
                }
                if !again && !st.clock(w) {
                    let s = rs.iter().position(|r| r.iter().any(|&j| !i.after[j as usize].is_empty())).unwrap();
                    let k = rs[s].iter().position(|&j| !i.after[j as usize].is_empty()).unwrap();
                    rs[s].remove(k);
                    again = true;
                }
            }
            if !again {
                for (s, r) in rs.iter_mut().enumerate() {
                    if !st.slots[s].ok && !r.is_empty() {
                        let price = |j: u32| (i.value[j as usize] + if i.mandatory[j as usize] { 1e9 } else { 0.0 }) / (i.work[j as usize] + 1.0);
                        let k = (0..r.len()).min_by(|&a, &b| price(r[a]).partial_cmp(&price(r[b])).unwrap()).unwrap();
                        r.remove(k);
                        again = true;
                    }
                }
            }
            if !again {
                st.mark();
                return st;
            }
        }
    }
}
