//! Recalculation. First everything that could be affected is found, then each point is worked out once all it needs is
//! done, and only if something it uses really changed. What is left waiting for itself goes to `tangle`.
use super::bind::{Block, COLS, ROWS};
use super::cells::{self, put, Raw};
use super::form::{block, In, List, Ref};
use super::graph::{Kind, Own};
use super::tangle::Tangle;
use super::{library, Engine, Machine};
use crate::c1::{CellRef, ProblemCode, Value};
use crate::script;
use crate::store::{tag, Column, Place, Reader, CHUNK_ROWS};
use crate::values::{Out, Trouble};

/// Beyond this an answer leaves the changes out: C1 section 10.
pub const CHANGES: usize = 10_000;
/// A list input longer than this isn't looked through.
const LONG: u64 = 40_000_000;
/// Rows a kernel does in one call are cut so that it looks at no more than about this many cells of its lists.
const PER_CALL: u64 = 2_000_000;
/// A list that spills into cells another list reads needs another round. Lists that keep chasing each other stop here.
const ROUNDS: u32 = 60;

/// Where a list answer goes, from the formula's cell down and to the right.
#[derive(Clone, Copy, Debug)]
pub struct Spill { pub rows: u32, pub cols: u32, /** False if there was no room. */ pub held: bool, /** It fills cells that it needs itself. */ pub looped: bool }

#[derive(Default)]
pub struct Changes { pub list: Vec<(u16, u32, u32, Value)>, pub over: bool, /** Nobody asked. */ pub off: bool, /** From a script, so they last until it is done, with each cell once. */ pub kept: bool, pub seen: crate::maps::HashSet<(u16, u32, u32)> }

#[derive(Default)]
pub struct Job {
    pub active: bool,
    pub round: u32,
    rounds: u32,
    /// Who comes after whom: point, and the next of the same point's entries.
    pub edges: super::cells::Fast<(u32, u32)>,
    pub marked: Vec<u32>,
    ready: Vec<u32>,
    /// Lists that fill other cells than before, and may be in the way of what they need.
    pub again: Vec<u32>,
    left: usize,
    pub rule: Option<u32>,
    pub order: Option<Vec<Vec<u32>>>,
    pub tangle: Option<Tangle>,
    /// Set while `tangle` is taken out to be worked on.
    pub tangled: bool,
    /// Row-by-row answers used by more than one formula.
    temps: Vec<(u32, Column)>,
    spent: Vec<Column>,
    // Kept only to save making them again.
    found: Vec<(u32, u32, u32)>,
    places: Vec<(Place, bool)>,
    tags: Vec<u8>,
    pays: Vec<u64>,
}

pub fn problem(code: ProblemCode) -> Out { Out::Problem(Trouble { code, parts: vec![], from: None }) }

impl<M: Machine> Engine<M> {
    // Finding what is affected

    /// Marks a point, or these rows of a rule, to be worked out.
    pub(super) fn soil(&mut self, p: u32, lo: u32, hi: u32) {
        let (first, last) = self.graph.rows_of(p);
        let pt = &mut self.graph.points[p as usize];
        let known = pt.dirty;
        pt.dirty = true;
        let late = pt.round != self.job.round || pt.done || !self.job.active;
        if pt.kind == Kind::Rule {
            let rule = self.graph.rule_of(p);
            let (lo, hi) = (lo.max(first), hi.min(last));
            if first > last || lo > hi { return }
            match rule.own { Own::Above => rule.dirty.add(lo, last), Own::Below => rule.dirty.add(first, hi), _ => rule.dirty.add(lo, hi) }
        }
        if late && !(known && self.dirty.last() == Some(&p)) { self.dirty.push(p) }
    }
    pub(super) fn soil_all(&mut self, p: u32) { let (a, b) = self.graph.rows_of(p); self.soil(p, a, b) }
    /// These cells have new values.
    pub(super) fn tell(&mut self, sheet: u16, col: u32, lo: u32, hi: u32) {
        let mut found = std::mem::take(&mut self.job.found);
        found.clear();
        self.graph.readers(sheet, col, lo, hi, &mut |p, a, b| found.push((p, a, b)));
        for &(p, a, b) in &found { self.soil(p, a, b) }
        self.job.found = found;
    }

    /// Starts working out whatever `seeds` and `dirty` say.
    pub(super) fn start(&mut self) {
        self.job.rounds = 0;
        self.begin();
    }
    fn begin(&mut self) {
        self.job.active = false;
        self.forms.compile(&mut self.machine);
        self.drop_temps();
        let mut seeds = std::mem::take(&mut self.seeds);
        crate::sort::by_number(&mut seeds, |&(s, c, lo, _)| u64::from(s) << 48 | u64::from(c) << 24 | u64::from(lo));
        let mut i = 0;
        while i < seeds.len() {
            let (s, c, lo, mut hi) = seeds[i];
            i += 1;
            while i < seeds.len() && (seeds[i].0, seeds[i].1) == (s, c) && seeds[i].2 <= hi + 1 { hi = hi.max(seeds[i].3); i += 1; }
            self.tell(s, c, lo, hi);
        }
        for p in std::mem::take(&mut self.job.again) { self.soil(p, 0, 0) }
        if self.job.rounds == 0 {
            // A list that was in its own way may fit now.
            let looped: Vec<u32> = self.spills.iter().filter(|s| s.1.looped).map(|s| *s.0).collect();
            for p in looped {
                let pt = self.graph.points[p as usize];
                self.break_loop((pt.sheet, pt.row, pt.col));
                self.spills.remove(&p);
                self.soil(p, 0, 0);
            }
        }
        self.job.round += 1;
        self.job.active = true;
        self.job.edges.clear();
        self.job.edges.push((0, 0));
        self.job.marked.clear();
        self.job.order = None;
        let mut todo = vec![];
        for p in std::mem::take(&mut self.dirty) {
            if self.graph.points[p as usize].kind == Kind::Free { continue }
            let (a, b) = match self.graph.points[p as usize].kind {
                Kind::Rule => { let d = &self.graph.rule_of(p).dirty.0; match (d.first(), d.last()) { (Some(a), Some(b)) => (a.0, b.1), _ => continue } }
                _ => (0, 0),
            };
            self.reach(p, a, b, &mut todo);
        }
        let mut found = std::mem::take(&mut self.job.found);
        let mut users = vec![];
        while let Some((p, lo, hi)) = todo.pop() {
            let pt = self.graph.points[p as usize];
            found.clear();
            match pt.kind {
                Kind::Cell => {
                    self.graph.readers(pt.sheet, pt.col, pt.row, pt.row, &mut |q, a, b| put(&mut found, (q, a, b)));
                    if let Some(b) = self.outputs(p) { for c in b.col..b.col + b.cols { self.graph.readers(b.sheet, c, b.row, b.row + b.rows - 1, &mut |q, a, b| put(&mut found, (q, a, b))) } }
                }
                Kind::Rule => {
                    let skip = if self.graph.rule_of(p).own == Own::Mixed { 0 } else { p };
                    self.graph.readers(pt.sheet, pt.col, lo, hi, &mut |q, a, b| if q != skip { put(&mut found, (q, a, b)) });
                }
                _ => {
                    users.clear();
                    self.graph.users(p, &mut users);
                    for &q in &users { let (a, b) = self.graph.rows_of(q); if a <= b { put(&mut found, (q, a, b)) } }
                }
            }
            for &(q, a, b) in &found {
                self.reach(q, a, b, &mut todo);
                self.graph.points[q as usize].before += 1;
                let from = &mut self.graph.points[p as usize].after;
                self.job.edges.push((q, *from));
                *from = self.job.edges.len() as u32 - 1;
            }
        }
        self.job.found = found;
        self.job.left = self.job.marked.len();
        self.job.ready.clear();
        let points = &self.graph.points;
        self.job.ready.extend(self.job.marked.iter().copied().filter(|&p| points[p as usize].before == 0));
    }
    fn reach(&mut self, p: u32, lo: u32, hi: u32, todo: &mut Vec<(u32, u32, u32)>) {
        let round = self.job.round;
        let (first, last) = self.graph.rows_of(p);
        let pt = &mut self.graph.points[p as usize];
        let new = pt.round != round;
        if new { (pt.round, pt.done, pt.before, pt.after, pt.comp) = (round, false, 0, 0, 0); put(&mut self.job.marked, p); }
        if pt.kind != Kind::Rule { if new { put(todo, (p, 0, 0)) } return }
        let rule = self.graph.rule_of(p);
        let (lo, hi) = match rule.own { Own::No => (lo, hi), Own::Above => (lo, last), Own::Below => (first, hi), Own::Mixed => (first, last) };
        if new { rule.reached = (lo, hi); put(todo, (p, lo, hi)); return }
        let (a, b) = rule.reached;
        if lo < a { rule.reached.0 = lo; put(todo, (p, lo, a - 1)) }
        if hi > b { rule.reached.1 = hi; put(todo, (p, b + 1, hi)) }
    }
    /// The cells a list answer fills, its own included, or fills only to be in its own way.
    fn outputs(&self, p: u32) -> Option<Block> { self.spills.get(&p).filter(|s| s.held || s.looped).and_then(|_| self.spilled(p)) }
    pub(super) fn spilled(&self, p: u32) -> Option<Block> {
        let (s, pt) = (self.spills.get(&p)?, self.graph.points[p as usize]);
        Some(Block { sheet: pt.sheet, row: pt.row, col: pt.col, rows: s.rows.min(ROWS - pt.row), cols: s.cols.min(COLS - pt.col) })
    }

    // Going through them

    /// Works for one slice. True if there is more to do.
    pub(super) fn slice(&mut self) -> bool {
        self.machine.refuel();
        let (begun, mut units) = (self.machine.now(), 0);
        while self.job.active {
            units += self.step();
            if units >= 4096 {
                units = 0;
                // A clock that was set back must not keep a slice going.
                if !(0.0..self.slice).contains(&(self.machine.now() - begun)) { break }
            }
        }
        self.job.active
    }
    /// One piece of work, and about how much it was.
    pub(super) fn step(&mut self) -> u32 {
        if self.job.tangle.is_some() { return self.untangle() }
        if let Some(p) = self.job.rule { return self.rule_piece(p) }
        if let Some(p) = self.job.ready.pop() { return self.visit(p) }
        if self.job.left == 0 {
            if (self.seeds.is_empty() && self.dirty.is_empty() && self.job.again.is_empty()) || self.job.rounds == ROUNDS { self.finish_job(); return 1 }
            self.job.rounds += 1;
            self.begin();
            return 4096;
        }
        match self.job.order.as_mut() {
            None => { self.order(); 4096 }
            Some(order) => match order.pop() {
                None => { self.job.left = 0; 1 }
                Some(comp) => {
                    let one = comp.len() == 1 && !self.after(comp[0]).contains(&comp[0]);
                    if one { self.visit(comp[0]) } else { self.enter_tangle(comp); 1 }
                }
            },
        }
    }
    /// Those waiting for this point.
    pub(super) fn after(&self, p: u32) -> Vec<u32> {
        let (mut out, mut i) = (vec![], self.graph.points[p as usize].after);
        while i != 0 { let (q, next) = self.job.edges[i as usize]; out.push(q); i = next; }
        out
    }
    pub(super) fn finish(&mut self, p: u32) {
        let pt = &mut self.graph.points[p as usize];
        (pt.done, pt.dirty) = (true, false);
        self.job.left -= 1;
        if self.job.order.is_some() { return }
        let mut i = pt.after;
        while i != 0 {
            let (q, next) = self.job.edges[i as usize];
            let before = &mut self.graph.points[q as usize].before;
            *before -= 1;
            if *before == 0 { put(&mut self.job.ready, q) }
            i = next;
        }
    }
    fn visit(&mut self, p: u32) -> u32 {
        let pt = self.graph.points[p as usize];
        if !pt.dirty { self.finish(p); return 1 }
        match pt.kind {
            Kind::Rule => { self.job.rule = Some(p); 1 }
            Kind::Cell => {
                let cost = self.cost(pt.form, pt.sheet);
                if self.cell(p) { self.pass_on(p) }
                self.finish(p);
                cost
            }
            _ => { self.pass_on(p); self.finish(p); 1 }
        }
    }
    /// Tells those after a point that it changed.
    pub(super) fn pass_on(&mut self, p: u32) {
        let pt = self.graph.points[p as usize];
        let mut i = pt.after;
        let mut rules = false;
        while i != 0 {
            let (q, next) = self.job.edges[i as usize];
            i = next;
            let to = &mut self.graph.points[q as usize];
            if to.kind == Kind::Rule { if pt.kind == Kind::Cell { rules = true } else { self.soil_all(q) } } else if to.done { self.soil(q, 0, 0) } else { to.dirty = true }
        }
        if rules { self.tell(pt.sheet, pt.col, pt.row, pt.row) }
    }
    fn cost(&self, form: u32, sheet: u16) -> u32 {
        let f = self.forms.get(form);
        if !f.lists { return 64 }
        64 + f.inputs.iter().map(|(i, _)| match i {
            In::List(_, List::Area { a, b, .. }) => block(a, b, (sheet, 0, 0)).map_or(256, |b| b.rows.min(self.sheets[b.sheet as usize].used).saturating_mul(b.cols.min(64)) / 16),
            In::List(_, List::Column { sheet, .. } | List::Each { sheet, .. }) => self.sheets[*sheet as usize].info.data.1 / 16,
            _ => 0,
        }).fold(0, u32::saturating_add)
    }
    fn finish_job(&mut self) {
        self.job.active = false;
        self.dirty.clear();
        self.seeds.clear();
        self.drop_temps();
        self.env.store.end();
        if self.env.store.untidy() && !self.desk_in_use() {
            let mut slots = script::Book::slots(self);
            for p in self.play.iter().chain(&self.under) { slots.extend(p.run.slots(&self.env.store)) }
            self.env.store.tidy(&slots);
        }
    }
    /// Stops in the middle, remembering what is still to do.
    pub(super) fn interrupt(&mut self) {
        if !self.job.active { return }
        if let Some(t) = self.job.tangle.take() {
            // Some of it may have changed already, so all that follows has to look again.
            for &p in &t.members { for q in self.after(p) { self.soil_all(q) } self.soil_all(p) }
        }
        self.job.rule = None;
        self.job.active = false;
        for p in std::mem::take(&mut self.job.marked) {
            let pt = self.graph.points[p as usize];
            if pt.dirty && !pt.done { self.dirty.push(p) }
        }
        self.drop_temps();
        self.env.store.end();
    }
    fn drop_temps(&mut self) {
        for (_, c) in std::mem::take(&mut self.job.temps) { self.env.store.drop_column(c) }
        for c in std::mem::take(&mut self.job.spent) { self.env.store.drop_column(c) }
    }
    /// Whether a cell's value is still being worked out.
    pub(super) fn stale(&self, sheet: u16, row: u32, col: u32) -> bool {
        if !self.job.active { return false }
        let waits = |p: u32| { let pt = &self.graph.points[p as usize]; pt.round == self.job.round && !pt.done };
        let p = self.graph.cells.get(sheet, row, col);
        if p != 0 { return waits(p) }
        self.graph.rule(sheet, col).is_some_and(|p| {
            let (a, b) = self.graph.rules[self.graph.points[p as usize].aux as usize].reached;
            waits(p) && row >= a && row <= b && self.sheets[sheet as usize].by_rule(row, col)
        })
    }

    // Working out

    pub(super) fn column(&self, sheet: u16, col: u32) -> Column { self.sheets.get(sheet as usize).and_then(|s| s.col(col)).map_or(self.blank, |c| c.cells) }
    /// Whether a formula reads its own column by name, where its own cell must look blank.
    fn reads_own(refs: &[Ref], sheet: u16, col: u32) -> bool { refs.iter().any(|r| matches!(r, Ref::Column { sheet: s, col: c } if (*s, *c) == (sheet, col))) }

    /// Works out one cell's formula. Whether its value changed.
    pub(super) fn cell(&mut self, p: u32) -> bool {
        let pt = self.graph.points[p as usize];
        let col = self.column(pt.sheet, pt.col);
        let form = self.forms.get(pt.form).clone();
        let before = cells::raw(&self.env.store, self.env.store.input(col, pt.row));
        let at = self.env.store.output(col, pt.row, 1);
        if Self::reads_own(&form.refs, pt.sheet, pt.col) { cells::set_raw(&self.env.store, at, (tag::BLANK, 0)) }
        if form.random { self.shuffle(pt.sheet, pt.row, pt.col) }
        self.run(pt.form, (pt.sheet, pt.row, pt.col), None, col, pt.row, 1);
        if cells::raw(&self.env.store, at).0 == tag::LIST { self.spread(p, at) } else if !self.spills.is_empty() { self.fold(p) }
        self.env.store.end();
        let after = cells::raw(&self.env.store, at);
        if cells::same(&self.env.store, before, after) { return false }
        self.note(pt.sheet, pt.row, pt.col, before);
        true
    }
    /// Random numbers depend on the cell, not on the order of work.
    fn shuffle(&mut self, sheet: u16, row: u32, col: u32) {
        let mut state = self.seed as u64 | (row as u64) << 32 | (col as u64) << 52;
        state ^= (sheet as u64) << 20;
        library::random(&mut state);
        self.env.random = self.seed as u64 | (state.wrapping_mul(0x9E37_79B9_7F4A_7C15) & !0xFFFF_FFFF);
    }

    /// Works out up to one chunk of a rule's rows.
    fn rule_piece(&mut self, p: u32) -> u32 {
        let rule = self.graph.rule_of(p);
        let below = rule.own == Own::Below;
        let spans = &mut rule.dirty.0;
        let Some(&(lo, hi)) = (if below { spans.last() } else { spans.first() }) else { self.job.rule = None; self.finish(p); return 1 };
        let (a, b) = if below { (lo.max(hi & !(CHUNK_ROWS - 1)), hi) } else { (lo, hi.min(lo | (CHUNK_ROWS - 1))) };
        if below { if a == lo { spans.pop(); } else if let Some(s) = spans.last_mut() { s.1 = a - 1 } } else if b == hi { spans.remove(0); } else { spans[0].0 = b + 1 }
        let pt = self.graph.points[p as usize];
        let mut runs = vec![];
        if let Some(c) = self.sheets[pt.sheet as usize].col(pt.col) { c.filled.runs(a, b + 1, false, |x, y| runs.push((x, y - 1))) }
        if below { runs.reverse() }
        for (x, y) in runs { if let Some((lo, hi)) = self.rule_rows(p, x, y) { self.tell(pt.sheet, pt.col, lo, hi) } }
        let f = self.forms.get(pt.form);
        if f.lists { (b - a + 1).saturating_mul(self.cost(pt.form, pt.sheet)) } else { 1024 }
    }
    /// Works out rows `a` to `b` of a rule, all in one chunk and none with content. The first and last that changed.
    pub(super) fn rule_rows(&mut self, p: u32, a: u32, b: u32) -> Option<(u32, u32)> {
        let pt = self.graph.points[p as usize];
        let n = b - a + 1;
        let form = self.forms.get(pt.form).clone();
        let col = self.column(pt.sheet, pt.col);
        let (mut tags, mut pays) = (std::mem::take(&mut self.job.tags), std::mem::take(&mut self.job.pays));
        cells::copy(&self.env.store, self.env.store.input(col, a), n, &mut tags, &mut pays);
        let at = self.env.store.output(col, a, n);
        if n == 1 && Self::reads_own(&form.refs, pt.sheet, pt.col) { cells::set_raw(&self.env.store, at, (tag::BLANK, 0)) }
        let one = |i: u32| Place { tags: at.tags + i, pays: at.pays + 8 * i };
        let below = self.graph.rule_of(p).own == Own::Below;
        // One row at a time if rows need each other from below or must each have their own random numbers, or if an
        // answer may have to be replaced before the next row reads it.
        if below || form.random || form.listy {
            for i in 0..n {
                let i = if below { n - 1 - i } else { i };
                if form.random { self.shuffle(pt.sheet, a + i, pt.col) }
                self.run(pt.form, (pt.sheet, a + i, pt.col), None, col, a + i, 1);
                if cells::raw(&self.env.store, one(i)).0 != tag::LIST { continue }
                // The rule fills the cells around, so there is only room for a single value.
                let v = match self.env.store.value(one(i)) {
                    Out::List { items, .. } if items.is_empty() => Out::Number(0.0),
                    Out::List { items, .. } if items.len() == 1 => items.into_iter().next().map_or(Out::Blank, |v| if v == Out::Blank { Out::Number(0.0) } else { v }),
                    _ => problem(ProblemCode::Spill),
                };
                self.write(pt.sheet, a + i, pt.col, col, v);
            }
        } else {
            self.run(pt.form, (pt.sheet, a, pt.col), None, col, a, n);
        }
        self.env.store.end();
        let mut changed: Option<(u32, u32)> = None;
        if self.changes.off { changed = Some((a, b)) } else {
            let (tags, pays, mut next) = (&tags[..], &pays[..], 0);
            while let Some(k) = cells::differs(&self.env.store, at, tags, pays, next) {
                next = k + 1;
                let (i, before) = (k as u32, (tags[k], pays[k]));
                if cells::same(&self.env.store, before, cells::raw(&self.env.store, one(i))) { continue }
                changed = Some((changed.map_or(a + i, |c| c.0), a + i));
                if !self.changes.over { self.note(pt.sheet, a + i, pt.col, before) }
            }
        }
        (self.job.tags, self.job.pays) = (tags, pays);
        changed
    }
    /// Puts a calculated value in a cell. A problem that starts "here" gets the cell's place.
    pub(super) fn write(&mut self, sheet: u16, row: u32, col: u32, cells: Column, mut v: Out) {
        if let Out::Problem(t) = &mut v { t.from.get_or_insert((sheet, row, col)); }
        self.env.store.set_answer(cells, row, &v);
    }

    /// Runs a form for `n` rows from `home` down, or, with `over`, for `n` rows of another sheet and always the same home.
    /// Answers go to `out` from `to` on.
    pub(super) fn run(&mut self, form: u32, home: (u16, u32, u32), over: Option<(u16, u32)>, out: Column, to: u32, n: u32) {
        let f = self.forms.get(form).clone();
        let Some(kernel) = self.forms.kernel(&mut self.machine, f.kernel) else {
            let v = Out::Problem(Trouble { code: ProblemCode::Limit, parts: vec![], from: Some(home) });
            for i in 0..n { self.env.store.set_answer(out, to + i, &v) }
            return;
        };
        let (mut done, mut looks) = (0, 1u64);
        while done < n {
            let home = if over.is_some() { home } else { (home.0, home.1 + done, home.2) };
            if f.lists && (done == 0 || f.moving && over.is_none()) { looks = self.prepare(&f, home) }
            let mut m = (n - done).min(CHUNK_ROWS - (to + done) % CHUNK_ROWS);
            if f.lists { if f.moving && over.is_none() { m = 1 } else { m = m.min((PER_CALL / looks.max(1)).max(1) as u32) } }
            let mut places = std::mem::take(&mut self.job.places);
            places.clear();
            for (input, fixed) in &f.inputs {
                let place = match input {
                    In::Fixed(s) | In::List(s, _) => Place::slot(*s),
                    In::Row { col } => {
                        let (sheet, row) = match over { Some((s, r)) => (s, r + done), None => (home.0, home.1) };
                        m = m.min(CHUNK_ROWS - row % CHUNK_ROWS);
                        self.env.store.input(self.column(sheet, *col), row)
                    }
                    In::Cell(c) => match block(c, c, home) {
                        Some(b) => {
                            if !fixed { m = m.min(CHUNK_ROWS - b.row % CHUNK_ROWS) }
                            self.env.store.input(self.column(b.sheet, b.col), b.row)
                        }
                        None => { m = 1; Place::slot(self.gone) }
                    },
                };
                put(&mut places, (place, *fixed));
            }
            let output = self.env.store.output(out, to + done, m);
            f.frame.fill(&self.env.store, f.at, home, output, places.iter().copied());
            self.job.places = places;
            let env: *mut library::Env = &mut *self.env;
            library::enter(env);
            while !self.machine.call(kernel, f.at, m) { self.machine.refuel() }
            done += m;
        }
        if !self.job.spent.is_empty() { for c in std::mem::take(&mut self.job.spent) { self.env.store.drop_column(c) } }
    }
    /// Makes the list inputs of a form ready. About how many cells they have.
    fn prepare(&mut self, f: &super::form::Form, home: (u16, u32, u32)) -> u64 {
        let mut looks = 0;
        for (input, _) in &f.inputs {
            let In::List(slot, list) = input else { continue };
            let header = match list {
                List::Area { a, b, clip } => {
                    let Some(mut b) = block(a, b, home) else { self.env.store.answer(*slot, &problem(ProblemCode::Gone)); continue };
                    let sheet = &self.sheets[b.sheet as usize];
                    if *clip { b.rows = b.rows.min(sheet.used.saturating_sub(b.row)).max(1); b.cols = b.cols.min((sheet.cols.len() as u32).saturating_sub(b.col)).max(1) }
                    let size = b.rows as u64 * b.cols as u64;
                    looks += size;
                    if size > LONG { self.env.store.answer(*slot, &problem(ProblemCode::Limit)); continue }
                    let cols: Vec<Column> = (b.col..b.col + b.cols).map(|c| self.column(b.sheet, c)).collect();
                    self.env.store.cells(&cols, b.row, b.rows)
                }
                List::Column { sheet, col } => {
                    let (first, n) = self.sheets[*sheet as usize].info.data;
                    looks += n as u64;
                    self.env.store.cells(&[self.column(*sheet, *col)], first, n)
                }
                List::Each { sheet, form } => {
                    let (first, n) = self.sheets[*sheet as usize].info.data;
                    looks += n as u64;
                    let each = self.forms.get(*form).clone();
                    let shared = !each.moving && !each.random && !Self::reads_own(&each.refs, home.0, home.2);
                    let known = self.job.temps.iter().find(|t| shared && t.0 == *form).map(|t| t.1);
                    let col = known.unwrap_or_else(|| self.env.store.column());
                    if known.is_none() {
                        let spent = std::mem::take(&mut self.job.spent);
                        self.run(*form, home, Some((*sheet, first)), col, first, n);
                        self.job.spent = spent;
                        if !shared || !self.job.active { self.job.spent.push(col) } else {
                            if self.job.temps.len() == 8 { let old = self.job.temps.remove(0).1; self.job.spent.push(old) }
                            self.job.temps.push((*form, col));
                        }
                    }
                    self.env.store.cells(&[col], first, n)
                }
            };
            self.env.store.write_list(*slot, header);
        }
        looks
    }

    // Lists that spill

    /// Puts a list answer in the cells around, if they are free.
    fn spread(&mut self, p: u32, at: Place) {
        let pt = self.graph.points[p as usize];
        let col = self.column(pt.sheet, pt.col);
        let header = cells::raw(&self.env.store, at).1 as u32;
        let (rows, cols) = (self.env.store.read_u32(header + 4), self.env.store.read_u32(header + 8));
        if rows as u64 * cols as u64 <= 1 {
            self.fold(p);
            let v = match self.env.store.value(at) { Out::List { items, .. } => items.into_iter().next().unwrap_or(Out::Blank), v => v };
            return self.write(pt.sheet, pt.row, pt.col, col, if v == Out::Blank { Out::Number(0.0) } else { v });
        }
        let fits = pt.row as u64 + rows as u64 <= ROWS as u64 && pt.col as u64 + cols as u64 <= COLS as u64 && rows as u64 * cols as u64 <= ROWS as u64;
        let area = Block { sheet: pt.sheet, row: pt.row, col: pt.col, rows: rows.min(ROWS - pt.row), cols: cols.min(COLS - pt.col) };
        let mut free = fits;
        if fits {
            let sheet = &self.sheets[pt.sheet as usize];
            let (d0, d1) = sheet.data();
            for c in area.col..area.col + area.cols {
                let (from, end) = (if c == pt.col { pt.row + 1 } else { pt.row }, pt.row + rows);
                if sheet.ruled(c) && from.max(d0) < end.min(d1) && sheet.col(c).is_none_or(|x| x.filled.next(from.max(d0), end.min(d1), false) < end.min(d1)) { free = false }
                if sheet.col(c).is_some_and(|x| x.filled.next(from, end, true) < end) { free = false }
            }
        }
        // Where two lists want the same cells, the one that starts first gets them.
        let mut evicted = vec![];
        if free {
            for &q in self.spills.keys() {
                if q == p || !self.spills[&q].held { continue }
                let Some(b) = self.spilled(q) else { continue };
                if !meet(&b, &area) { continue }
                if (b.row, b.col) < (pt.row, pt.col) { free = false } else { evicted.push(q) }
            }
        }
        if !free {
            self.gather(p, None);
            self.spills.insert(p, Spill { rows, cols, held: false, looped: false });
            return self.write(pt.sheet, pt.row, pt.col, col, problem(ProblemCode::Spill));
        }
        let Out::List { items, .. } = self.env.store.value(at) else { return };
        for q in evicted { self.gather(q, None); if let Some(s) = self.spills.get_mut(&q) { s.held = false } self.soil(q, 0, 0); }
        if self.outputs(p) != Some(area) { self.job.again.push(p) }
        self.gather(p, Some(area));
        self.spills.insert(p, Spill { rows, cols, held: true, looped: false });
        let mut items = items.into_iter();
        let (mut low, mut high) = (vec![u32::MAX; cols as usize], vec![0; cols as usize]);
        for r in pt.row..pt.row + rows {
            for c in pt.col..pt.col + cols {
                let v = items.next().unwrap_or(Out::Blank);
                let c0 = (c - pt.col) as usize;
                if (r, c) == (pt.row, pt.col) { self.write(pt.sheet, r, c, col, v); continue }
                let sheet = &mut self.sheets[pt.sheet as usize];
                sheet.used = sheet.used.max(r + 1);
                let x = sheet.col_mut(&mut self.env.store, c);
                x.derived = true;
                let cells = x.cells;
                let before = cells::raw(&self.env.store, self.env.store.input(cells, r));
                self.write(pt.sheet, r, c, cells, v);
                let after = cells::raw(&self.env.store, self.env.store.input(cells, r));
                if !cells::same(&self.env.store, before, after) { self.note(pt.sheet, r, c, before); low[c0] = low[c0].min(r); high[c0] = high[c0].max(r); }
            }
        }
        for c in 0..cols { if low[c as usize] <= high[c as usize] {
            let (c, lo, hi) = (pt.col + c, low[c as usize], high[c as usize]);
            self.tell(pt.sheet, c, lo, hi);
            // In a tangle, cells reading these may have been done before anyone knew.
            if self.job.tangled { self.seeds.push((pt.sheet, c, lo, hi)) }
        } }
    }
    /// This formula's answer is no list any more.
    pub(super) fn fold(&mut self, p: u32) { if self.spills.contains_key(&p) { self.gather(p, None); self.spills.remove(&p); } }
    /// Takes back the cells a list filled, but for its own and those in `keep`.
    pub(super) fn gather(&mut self, p: u32, keep: Option<Block>) {
        let Some(b) = self.outputs(p).filter(|_| self.spills[&p].held) else { return };
        for c in b.col..b.col + b.cols {
            for r in b.row..b.row + b.rows {
                if (r, c) == (b.row, b.col) || keep.is_some_and(|k| r < k.row + k.rows && c < k.col + k.cols) { continue }
                self.wipe(b.sheet, r, c);
            }
        }
        if keep.is_none_or(|k| k.rows < b.rows || k.cols < b.cols) { self.wake(p, &b) }
    }
    /// Makes a cell blank that no content or rule fills.
    pub(super) fn wipe(&mut self, sheet: u16, row: u32, col: u32) {
        let s = &self.sheets[sheet as usize];
        let Some(x) = s.col(col).filter(|x| !x.filled.get(row)) else { return };
        if s.by_rule(row, col) { return }
        let cells = x.cells;
        let before = cells::raw(&self.env.store, self.env.store.input(cells, row));
        if before.0 == tag::BLANK { return }
        self.note(sheet, row, col, before);
        self.env.store.clear(cells, row, 1);
        if self.job.active { self.tell(sheet, col, row, row) } else { self.seeds.push((sheet, col, row, row)) }
    }
    /// Lists that wanted some of these cells may look again.
    pub(super) fn wake(&mut self, but: u32, b: &Block) {
        let wanted: Vec<u32> = self.spills.keys().copied().filter(|&q| q != but && self.spilled(q).is_some_and(|x| meet(&x, b))).collect();
        for q in wanted { self.soil(q, 0, 0) }
    }

    // What changed

    pub(super) fn value_of(&self, v: Raw) -> Value { self.shown_value(&crate::store::out(Reader::new(&self.env.store).view(v.0, v.1))) }
    pub(super) fn shown_value(&self, v: &Out) -> Value {
        match v {
            Out::Blank => Value::Blank {},
            Out::Number(v) => Value::Number { v: *v },
            Out::YesNo(v) => Value::Bool { v: *v },
            Out::Date(v) => Value::Date { v: *v },
            Out::Text(v) => Value::Text { v: v.clone() },
            Out::Waiting => Value::Waiting {},
            Out::Problem(t) => Value::Problem {
                code: t.code, parts: (!t.parts.is_empty()).then(|| t.parts.clone()),
                from: t.from.and_then(|(s, row, col)| Some(CellRef { sheet: self.sheets.get(s as usize)?.id.clone(), row, col })),
            },
            Out::List { rows, cols, items } => Value::List { rows: *rows, cols: *cols, v: items.iter().map(|v| self.shown_value(v)).collect() },
        }
    }
    /// Remembers what a cell held before it changed.
    pub(super) fn note(&mut self, sheet: u16, row: u32, col: u32, before: Raw) {
        if self.changes.off || self.changes.over { return }
        if self.changes.kept && !self.changes.seen.insert((sheet, row, col)) { return }
        // A cell may be noted more than once, so there is some room to spare.
        if self.changes.list.len() >= 2 * CHANGES { self.changes.over = true; (self.changes.list, self.changes.seen) = Default::default(); return }
        let v = self.value_of(before);
        put(&mut self.changes.list, (sheet, row, col, v));
    }
}
fn meet(a: &Block, b: &Block) -> bool { a.sheet == b.sheet && a.row < b.row + b.rows && b.row < a.row + a.rows && a.col < b.col + b.cols && b.col < a.col + a.cols }
