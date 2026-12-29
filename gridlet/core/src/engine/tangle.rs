//! Points that lead back to each other. Often no cell really does: a rule reading another rule's row above, or a sum in
//! the same column as what it adds up. So these are gone through cell by cell, each after the cells it needs (Tarjan's
//! way), and cells that do go round in a circle say so.
use super::bind::Block;
use super::cells::Map;
use super::form::{block, Ref, NO_COLUMN};
use super::graph::Kind;
use super::{Engine, Machine};
use crate::c1::ProblemCode;
use crate::ir::Axis;
use crate::values::{Out, Trouble};

/// References looked at before giving up with a `limit` problem.
const WORK: u64 = 30_000_000;
/// A step's worth.
const PIECE: usize = 2048;

/// A cell, or an area or list that several cells read.
#[derive(Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Debug)]
struct Spot(u64);
impl Spot {
    // In order of sheet, row and column, as loops are told.
    fn cell(sheet: u16, row: u32, col: u32) -> Spot { Spot((sheet as u64) << 40 | (row as u64) << 16 | col as u64) }
    fn shared(p: u32) -> Spot { Spot(1 << 63 | p as u64) }
    fn place(self) -> Option<(u16, u32, u32)> { (self.0 >> 63 == 0).then_some(((self.0 >> 40) as u16, (self.0 >> 16) as u32 & 0xFF_FFFF, self.0 as u32 & 0xFFFF)) }
}
struct Seen { low: u32, waiting: bool }
struct Step { spot: Spot, index: u32, needs: Vec<Spot>, at: usize, own: bool }

/// Cells known to go round in a circle. When one of them changes, the others may be free although nothing that they read
/// looks any different: it still says that it goes round.
#[derive(Default)]
pub struct Loops { list: Map<u32, Vec<Spot>>, of: Map<u64, u32>, next: u32 }

pub struct Tangle {
    pub members: Vec<u32>,
    comp: u32,
    /// Next member to begin from, and its next row.
    member: usize,
    row: u32,
    seen: Map<u64, u32>,
    nodes: Vec<Seen>,
    path: Vec<Step>,
    stack: Vec<Spot>,
    /// For a list read by cells in the same column: the first of them. Each of these reads all others.
    readers: Map<u32, u32>,
    spills: Vec<(Block, Spot)>,
    work: u64,
}

impl<M: Machine> Engine<M> {
    pub(super) fn enter_tangle(&mut self, members: Vec<u32>) {
        let comp = self.graph.points[members[0] as usize].comp;
        let spills = members.iter().filter(|p| self.spills.get(p).is_some_and(|s| s.held || s.looped)).filter_map(|&p| {
            let pt = &self.graph.points[p as usize];
            Some((self.spilled(p)?, Spot::cell(pt.sheet, pt.row, pt.col)))
        }).collect();
        self.job.tangle = Some(Tangle {
            members, comp, member: 0, row: 0, seen: Map::default(), nodes: vec![], path: vec![], stack: vec![], readers: Map::default(), spills, work: 0,
        });
    }

    pub(super) fn untangle(&mut self) -> u32 {
        let Some(mut t) = self.job.tangle.take() else { return 1 };
        self.job.tangled = true;
        for _ in 0..PIECE {
            if t.work > WORK { self.give_up(&t); self.leave(t); return 4096 }
            let Some(step) = t.path.last_mut() else {
                match self.next_root(&mut t) { Some(s) => { self.enter(&mut t, s); continue } None => { self.leave(t); return 4096 } }
            };
            if let Some(&next) = step.needs.get(step.at) {
                step.at += 1;
                let me = step.index as usize;
                if next == step.spot { step.own = true; continue }
                match t.seen.get(&next.0) {
                    None => self.enter(&mut t, next),
                    Some(&i) => if t.nodes[i as usize].waiting { t.nodes[me].low = t.nodes[me].low.min(i) },
                }
                continue;
            }
            let Some(step) = t.path.pop() else { continue };
            let low = t.nodes[step.index as usize].low;
            if let Some(above) = t.path.last() { let l = &mut t.nodes[above.index as usize].low; *l = (*l).min(low) }
            if low != step.index { continue }
            let from = t.stack.iter().rposition(|&s| s == step.spot).unwrap_or(0);
            let group = t.stack.split_off(from);
            for s in &group { let i = t.seen[&s.0]; t.nodes[i as usize].waiting = false }
            if group.len() == 1 && !step.own { self.settle(step.spot) } else { self.loop_of(&t, group) }
        }
        self.job.tangled = false;
        self.job.tangle = Some(t);
        4096
    }
    fn next_root(&mut self, t: &mut Tangle) -> Option<Spot> {
        while let Some(&p) = t.members.get(t.member) {
            let pt = self.graph.points[p as usize];
            let spot = match pt.kind {
                Kind::Cell => { t.member += 1; Spot::cell(pt.sheet, pt.row, pt.col) }
                Kind::Rule => {
                    let (lo, hi) = self.graph.rule_of(p).reached;
                    let end = hi + 1;
                    let r = self.sheets[pt.sheet as usize].col(pt.col).map_or(end, |c| c.filled.next(t.row.max(lo), end, false));
                    if r >= end { t.member += 1; t.row = 0; continue }
                    t.row = r + 1;
                    Spot::cell(pt.sheet, r, pt.col)
                }
                _ => { t.member += 1; Spot::shared(p) }
            };
            if !t.seen.contains_key(&spot.0) { return Some(spot) }
        }
        None
    }
    fn enter(&mut self, t: &mut Tangle, spot: Spot) {
        let index = t.nodes.len() as u32;
        t.seen.insert(spot.0, index);
        t.nodes.push(Seen { low: index, waiting: true });
        t.stack.push(spot);
        let needs = self.needs(t, spot, index);
        t.work += 1 + needs.len() as u64;
        t.path.push(Step { spot, index, needs, at: 0, own: false });
    }
    fn within(&self, t: &Tangle, p: u32) -> bool { let pt = &self.graph.points[p as usize]; pt.round == self.job.round && pt.comp == t.comp }
    /// Which point works out a cell, if any.
    pub(super) fn maker(&self, (sheet, row, col): (u16, u32, u32)) -> Option<u32> {
        let p = self.graph.cells.get(sheet, row, col);
        if p != 0 { return Some(p) }
        self.graph.rule(sheet, col).filter(|_| self.sheets[sheet as usize].by_rule(row, col))
    }
    /// What must be done before a cell or shared list, among the points of this tangle.
    fn needs(&mut self, t: &mut Tangle, spot: Spot, index: u32) -> Vec<Spot> {
        let mut out = vec![];
        let Some(home) = spot.place() else {
            if let Some(b) = self.graph.block_of(spot.0 as u32) { self.members_in(t, &b, &mut out) }
            return out;
        };
        let Some(p) = self.maker(home) else { return out };
        let form = self.forms.get(self.graph.points[p as usize].form).clone();
        for r in &form.refs {
            match r {
                Ref::Cell(c) => if let Some(b) = block(c, c, home) { self.members_in(t, &b, &mut out) },
                Ref::Area(a, b) => {
                    let Some(at) = block(a, b, home) else { continue };
                    // A rule's moving areas are no points of their own.
                    let moving = self.graph.points[p as usize].kind == Kind::Rule && [a.row, b.row].iter().any(|r| matches!(r, Axis::By(_)));
                    if moving || (at.rows, at.cols) == (1, 1) { self.members_in(t, &at, &mut out); continue }
                    if let Some(q) = self.graph.area_at(&at).filter(|&q| self.within(t, q)) { out.push(Spot::shared(q)) }
                }
                Ref::Column { col: NO_COLUMN, .. } => {}
                Ref::Column { sheet, col } => {
                    let Some(q) = self.graph.list_at(*sheet, *col).filter(|&q| self.within(t, q)) else { continue };
                    let (a, b) = self.graph.data[*sheet as usize];
                    if (*sheet, *col) != (home.0, home.2) || home.1 < a || home.1 >= b { out.push(Spot::shared(q)); continue }
                    // A column's name leaves out the cell itself. If another such cell is being gone through, it is reading
                    // all of the column too, so the two need each other, and looking at the rest again finds nothing new.
                    match t.readers.get(&q) {
                        Some(&first) if t.nodes[first as usize].waiting => t.nodes[index as usize].low = t.nodes[index as usize].low.min(first),
                        _ => {
                            t.readers.insert(q, index);
                            let part = |a: u32, b: u32| Block { sheet: *sheet, row: a, rows: b - a, col: *col, cols: 1 };
                            if a < home.1 { self.members_in(t, &part(a, home.1), &mut out) }
                            if home.1 + 1 < b { self.members_in(t, &part(home.1 + 1, b), &mut out) }
                        }
                    }
                }
            }
        }
        out
    }
    fn members_in(&self, t: &Tangle, b: &Block, out: &mut Vec<Spot>) {
        let from = out.len();
        let end = b.row + b.rows;
        let used = (self.sheets[b.sheet as usize].cols.len() as u32).min(b.col + b.cols);
        for c in b.col..used {
            self.graph.cells.each(b.sheet, c, b.row, end - 1, |r, p| if self.within(t, p) { out.push(Spot::cell(b.sheet, r, c)) });
            if let Some(p) = self.graph.rule(b.sheet, c).filter(|&p| self.within(t, p)) {
                let (lo, hi) = self.graph.rules[self.graph.points[p as usize].aux as usize].reached;
                if let Some(x) = self.sheets[b.sheet as usize].col(c) {
                    x.filled.runs(lo.max(b.row), end.min(hi + 1), false, |x, y| out.extend((x..y).map(|r| Spot::cell(b.sheet, r, c))));
                }
            }
        }
        for (area, spot) in &t.spills {
            let meet = area.sheet == b.sheet && area.row < end && b.row < area.row + area.rows && area.col < b.col + b.cols && b.col < area.col + area.cols;
            if meet && !out[from..].contains(spot) { out.push(*spot) }
        }
        crate::sort::by_number(&mut out[from..], |s| s.0);
    }

    /// Everything this needs is done.
    fn settle(&mut self, spot: Spot) {
        let Some(home) = spot.place() else {
            let p = spot.0 as u32;
            if self.graph.points[p as usize].dirty { self.tell_users(p) }
            return;
        };
        let Some(p) = self.maker(home) else { return };
        let pt = self.graph.points[p as usize];
        let form = self.forms.get(pt.form).clone();
        // Lists read without the cell itself aren't gone through as lists, so they haven't told this cell.
        let lists = form.refs.iter().any(|r| matches!(r, Ref::Column { sheet, col } if self.graph.list_at(*sheet, *col).is_some_and(|q| self.graph.points[q as usize].dirty)));
        if pt.kind == Kind::Cell { if (pt.dirty || lists) && self.cell(p) { self.tell(home.0, home.2, home.1, home.1) } return }
        let row = home.1;
        if (lists || self.graph.rule_of(p).dirty.has(row)) && self.rule_rows(p, row, row).is_some() { self.tell(home.0, home.2, row, row) }
    }
    fn tell_users(&mut self, p: u32) {
        let mut users = vec![];
        self.graph.users(p, &mut users);
        for q in users { self.soil_all(q) }
    }

    fn loop_of(&mut self, t: &Tangle, mut group: Vec<Spot>) {
        crate::sort::by_number(&mut group, |s| s.0);
        let Some(first) = group.first().and_then(|s| s.place()) else { return };
        let inside: crate::maps::HashSet<u64> = group.iter().map(|s| s.0).collect();
        // From the first cell, along the first reference that stays in the circle.
        let mut round = vec![Spot::cell(first.0, first.1, first.2)];
        let mut more = false;
        while let Some(next) = self.along(t, *round.last().unwrap_or(&group[0]), &inside) {
            if round.contains(&next) { break }
            if round.len() == 5 { more = true; break }
            round.push(next);
        }
        let mut names: Vec<String> = round.iter().filter_map(|s| s.place()).map(|(sheet, row, col)| {
            let at = format!("{}{}", letters(col), row + 1);
            if sheet == first.0 { at } else { format!("{}!{at}", self.sheets[sheet as usize].info.name) }
        }).collect();
        if more { names.push("…".into()) }
        let trouble = Out::Problem(Trouble { code: ProblemCode::Loop, parts: vec![names.join(", ").chars().take(40).collect()], from: Some(first) });
        for s in &group { if let Some(home) = s.place() { self.put(home, &trouble) } }
        // It may be the same circle as before, whole or in parts.
        for s in &group { if let Some(old) = self.loops.of.get(&s.0) { self.loops.list.remove(old); } }
        self.loops.next += 1;
        for s in group.iter().filter(|s| s.place().is_some()) { self.loops.of.insert(s.0, self.loops.next); }
        for s in &group { if s.place().is_none() && self.graph.points[s.0 as u32 as usize].dirty { self.tell_users(s.0 as u32) } }
        group.retain(|s| s.place().is_some());
        self.loops.list.insert(self.loops.next, group);
    }
    /// Has everything in the circle through this cell worked out again.
    pub(super) fn break_loop(&mut self, (sheet, row, col): (u16, u32, u32)) {
        if self.loops.list.is_empty() { return }
        let Some(cells) = self.loops.of.get(&Spot::cell(sheet, row, col).0).and_then(|i| self.loops.list.remove(i)) else { return };
        for s in cells {
            self.loops.of.remove(&s.0);
            if let Some(home) = s.place() { if let Some(p) = self.maker(home) { self.soil(p, home.1, home.1) } }
        }
    }
    pub(super) fn break_loops(&mut self) {
        let firsts: Vec<(u16, u32, u32)> = self.loops.list.values().filter_map(|l| l.first()?.place()).collect();
        for f in firsts { self.break_loop(f) }
    }
    fn along(&mut self, t: &Tangle, from: Spot, inside: &crate::maps::HashSet<u64>) -> Option<Spot> {
        let home = from.place()?;
        let p = self.maker(home)?;
        let form = self.forms.get(self.graph.points[p as usize].form).clone();
        let mut blocks = vec![];
        let mut found = vec![];
        self.graph.needs(home.0, home.1, home.2, &form.refs, &mut blocks);
        for b in blocks {
            self.members_in(t, &b, &mut found);
            if let Some(s) = found.drain(..).find(|s| inside.contains(&s.0)) { return Some(s) }
        }
        None
    }
    /// Gives a cell a problem in place of its answer.
    fn put(&mut self, home: (u16, u32, u32), v: &Out) {
        let (sheet, row, col) = home;
        let p = self.graph.cells.get(sheet, row, col);
        if p != 0 && self.spills.contains_key(&p) {
            self.gather(p, None);
            if let Some(s) = self.spills.get_mut(&p) { (s.held, s.looped) = (false, true) }
        }
        let cells = self.column(sheet, col);
        let before = super::cells::raw(&self.env.store, self.env.store.input(cells, row));
        self.write(sheet, row, col, cells, v.clone());
        let after = super::cells::raw(&self.env.store, self.env.store.input(cells, row));
        if super::cells::same(&self.env.store, before, after) { return }
        self.note(sheet, row, col, before);
        self.tell(sheet, col, row, row);
    }
    fn give_up(&mut self, t: &Tangle) {
        for &p in &t.members {
            let pt = self.graph.points[p as usize];
            let v = super::calc::problem(ProblemCode::Limit);
            match pt.kind {
                Kind::Cell => self.put((pt.sheet, pt.row, pt.col), &v),
                Kind::Rule => { let (lo, hi) = self.graph.rule_of(p).reached; for r in lo..=hi { if self.sheets[pt.sheet as usize].by_rule(r, pt.col) { self.put((pt.sheet, r, pt.col), &v) } } }
                _ => {}
            }
        }
    }
    fn leave(&mut self, t: Tangle) {
        self.job.tangled = false;
        for &p in &t.members {
            let pt = self.graph.points[p as usize];
            if pt.dirty && matches!(pt.kind, Kind::Area | Kind::List) {
                let mut users = vec![];
                self.graph.users(p, &mut users);
                for q in users { if !self.within(&t, q) { self.soil_all(q) } }
            }
        }
        for &p in &t.members {
            if self.graph.points[p as usize].kind == Kind::Rule { self.graph.rule_of(p).dirty.0.clear() }
            self.finish(p);
        }
    }

    /// Puts what is left in order, points that need each other together. The first to do is last.
    pub(super) fn order(&mut self) {
        let round = self.job.round;
        let left: Vec<u32> = self.job.marked.iter().copied().filter(|&p| !self.graph.points[p as usize].done).collect();
        let mut index: Map<u32, u32> = Map::default();
        // The lowest number each can reach, and u32::MAX once its group is complete.
        let mut low: Vec<u32> = vec![];
        let (mut path, mut stack): (Vec<(u32, u32)>, Vec<u32>) = (vec![], vec![]);
        let mut order: Vec<Vec<u32>> = vec![];
        for root in left {
            if index.contains_key(&root) { continue }
            let mut enter = Some(root);
            loop {
                if let Some(p) = enter.take() {
                    index.insert(p, low.len() as u32);
                    low.push(low.len() as u32);
                    stack.push(p);
                    path.push((p, self.graph.points[p as usize].after));
                }
                let Some((p, edge)) = path.last_mut() else { break };
                let me = index[p] as usize;
                if *edge != 0 {
                    let (q, next) = self.job.edges[*edge as usize];
                    *edge = next;
                    let to = &self.graph.points[q as usize];
                    if to.round != round || to.done { continue }
                    match index.get(&q) { None => enter = Some(q), Some(&i) => if low[i as usize] != u32::MAX { low[me] = low[me].min(i) } }
                    continue;
                }
                let p = *p;
                path.pop();
                let mine = low[me];
                if let Some((above, _)) = path.last() { let a = index[above] as usize; low[a] = low[a].min(mine) }
                if mine != me as u32 { continue }
                let from = stack.iter().rposition(|&x| x == p).unwrap_or(0);
                let group = stack.split_off(from);
                for &q in &group { low[index[&q] as usize] = u32::MAX; self.graph.points[q as usize].comp = order.len() as u32 + 1 }
                order.push(group);
            }
        }
        self.job.order = Some(order);
    }
}

/// A column's letters: 0 is A.
pub(super) fn letters(col: u32) -> String {
    let (mut n, mut out) = (col + 1, vec![]);
    while n > 0 { n -= 1; out.push((b'A' + (n % 26) as u8) as char); n /= 26; }
    out.iter().rev().collect()
}
