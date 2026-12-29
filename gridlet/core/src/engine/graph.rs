//! Who depends on whom. A point is a formula in a cell, a column's rule, an area that formulas read as a list, or a
//! column's data rows read as a list. However many formulas read an area, it is one point, and so is a rule however many
//! rows it fills.
//!
//! Points are never taken out of the lists that name them. They get a new `age` instead, and old entries are passed over.
use super::bind::{Block, COLS};
use super::cells::{Fast, Grid, Map};
use super::form::{Ref, NO_COLUMN};
use crate::ir::{Axis, CellAt};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind { Free, Cell, /** `aux` is its place in `rules`. */ Rule, /** `aux`: in `areas`. */ Area, /** `aux`: in `lists`. */ List }
#[derive(Clone, Copy, Debug)]
pub struct Point {
    pub kind: Kind,
    pub sheet: u16,
    pub row: u32,
    pub col: u32,
    pub form: u32,
    pub aux: u32,
    age: u32,
    /// Something it uses has changed.
    pub dirty: bool,
    // For the recalculation going on.
    pub done: bool,
    pub round: u32,
    pub before: u32,
    pub after: u32,
    pub comp: u32,
}
#[derive(Clone, Copy, Debug)]
pub struct Link { point: u32, age: u32 }

/// How a rule reads its own column.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Own { No, /** Only rows above. */ Above, /** Only rows below. */ Below, /** In a way that has to be looked at cell by cell. */ Mixed }
#[derive(Debug)]
pub struct Rule {
    pub own: Own,
    /// Rows to work out, in order and apart.
    pub dirty: Spans,
    /// Rows reached in the recalculation going on, first and last.
    pub reached: (u32, u32),
}
#[derive(Debug)]
struct Area { at: Block, users: Vec<Link> }
#[derive(Clone, Copy, Debug)]
struct RuleRef { rule: Link, a: Axis, b: Axis, cols: (u32, u32) }

/// Stretches of rows, first and last, in order and not touching.
#[derive(Clone, Default, Debug)]
pub struct Spans(pub Vec<(u32, u32)>);
impl Spans {
    pub fn add(&mut self, lo: u32, hi: u32) {
        if let Some(last) = self.0.last_mut() {
            if lo > last.1 + 1 { self.0.push((lo, hi)) } else if lo >= last.0 { last.1 = last.1.max(hi); return } else {
                let i = self.0.partition_point(|s| s.1 + 1 < lo);
                let j = self.0.partition_point(|s| s.0 <= hi.saturating_add(1));
                let new = if i < j { (lo.min(self.0[i].0), hi.max(self.0[j - 1].1)) } else { (lo, hi) };
                self.0.splice(i..j, [new]);
            }
        } else { self.0.push((lo, hi)) }
        // Many small stretches cost more to look after than the rows between them.
        if self.0.len() > 512 {
            let mut joined = Spans::default();
            for pair in self.0.chunks(4) { joined.0.push((pair[0].0, pair[pair.len() - 1].1)) }
            *self = joined;
        }
    }
    /// Leaves out rows before `lo`, and from `end` on.
    pub fn clip(&mut self, lo: u32, end: u32) { self.0 = self.0.iter().filter(|s| s.0 < end && s.1 >= lo).map(|s| (s.0.max(lo), s.1.min(end - 1))).collect() }
    pub fn has(&self, r: u32) -> bool { let i = self.0.partition_point(|s| s.1 < r); self.0.get(i).is_some_and(|s| s.0 <= r) }
}

/// Areas reaching over more than this many blocks of 1,024 rows, or this many columns, are kept in one list.
const TALL: u32 = 32;
const WIDE: u32 = 64;

pub struct Graph {
    pub points: Fast<Point>,
    vacant: Vec<u32>,
    pub rules: Vec<Rule>,
    areas: Vec<Area>,
    by_block: crate::maps::HashMap<Block, u32>,
    lists: Vec<Vec<Link>>,
    by_list: Map<(u16, u32), u32>,
    /// The formula in each cell.
    pub cells: Grid,
    /// The first of `links` for those reading just that cell.
    singles: Grid,
    links: Fast<(Link, u32)>,
    /// Areas by sheet, column and block of rows.
    short: Map<(u16, u32, u32), Vec<u32>>,
    tall: Map<(u16, u32), Vec<u32>>,
    wide: Map<u16, Vec<u32>>,
    rule_at: Map<(u16, u32), u32>,
    rule_refs: Map<(u16, u32), Vec<RuleRef>>,
    wide_refs: Map<u16, Vec<RuleRef>>,
    /// Data rows of each sheet: first and one after the last.
    pub data: Vec<(u32, u32)>,
    pub volatile: Vec<Link>,
    /// Entries left behind by formulas that have gone.
    pub left: usize,
}
impl Default for Graph { fn default() -> Self { Graph::new() } }

impl Graph {
    pub fn new() -> Graph {
        let mut g = Graph {
            points: Fast::default(), vacant: vec![], rules: vec![], areas: vec![], by_block: Default::default(), lists: vec![], by_list: Map::default(),
            cells: Grid::default(), singles: Grid::default(), links: Fast::default(), short: Map::default(), tall: Map::default(), wide: Map::default(),
            rule_at: Map::default(), rule_refs: Map::default(), wide_refs: Map::default(), data: vec![], volatile: vec![], left: 0,
        };
        // Number 0 stands for none.
        g.points.push(Point { kind: Kind::Free, sheet: 0, row: 0, col: 0, form: 0, aux: 0, age: 0, dirty: false, done: false, round: 0, before: 0, after: 0, comp: 0 });
        g.links.push((Link { point: 0, age: 1 }, 0));
        g
    }
    fn point(&mut self, kind: Kind, sheet: u16, row: u32, col: u32, form: u32, aux: u32) -> u32 {
        let new = Point { kind, sheet, row, col, form, aux, age: 0, dirty: false, done: false, round: 0, before: 0, after: 0, comp: 0 };
        match self.vacant.pop() {
            Some(p) => { let age = self.points[p as usize].age; self.points[p as usize] = Point { age, ..new }; p }
            None => { self.points.push(new); self.points.len() as u32 - 1 }
        }
    }
    pub fn link(&self, p: u32) -> Link { Link { point: p, age: self.points[p as usize].age } }
    #[inline(always)]
    pub fn live(&self, l: Link) -> Option<u32> { let p = self.points.get(l.point as usize)?; (p.age == l.age && p.kind != Kind::Free).then_some(l.point) }
    pub fn rule(&self, sheet: u16, col: u32) -> Option<u32> { self.rule_at.get(&(sheet, col)).copied() }
    pub fn rule_of(&mut self, p: u32) -> &mut Rule { let a = self.points[p as usize].aux; &mut self.rules[a as usize] }

    pub fn remove_cell(&mut self, sheet: u16, row: u32, col: u32) {
        let slot = self.cells.slot(sheet, row, col);
        let p = std::mem::take(slot);
        if p == 0 { return }
        self.points[p as usize].age += 1;
        self.points[p as usize].kind = Kind::Free;
        self.vacant.push(p);
        self.left += 1;
    }
    pub fn add_cell(&mut self, sheet: u16, row: u32, col: u32, form: u32, refs: &[Ref], volatile: bool) -> u32 {
        let p = self.point(Kind::Cell, sheet, row, col, form, 0);
        *self.cells.slot(sheet, row, col) = p;
        let link = self.link(p);
        if volatile { self.volatile.push(link) }
        for r in refs {
            match r {
                Ref::Cell(c) => if let Some(b) = super::form::block(c, c, (sheet, row, col)) { self.read(b, link) },
                Ref::Area(a, b) => if let Some(b) = super::form::block(a, b, (sheet, row, col)) { self.read(b, link) },
                Ref::Column { sheet, col } => self.read_list(*sheet, *col, link),
            }
        }
        p
    }
    pub fn add_rule(&mut self, sheet: u16, col: u32, form: u32, refs: &[Ref], volatile: bool) -> u32 {
        self.rules.push(Rule { own: Own::No, dirty: Spans::default(), reached: (0, 0) });
        let p = self.point(Kind::Rule, sheet, 0, col, form, self.rules.len() as u32 - 1);
        self.rule_at.insert((sheet, col), p);
        let link = self.link(p);
        if volatile { self.volatile.push(link) }
        let mut own = Own::No;
        for r in refs {
            let (a, b) = match r {
                Ref::Column { sheet: s, col: c } => { if (*s, *c) == (sheet, col) { own = Own::Mixed } self.read_list(*s, *c, link); continue }
                Ref::Cell(c) => (c, c),
                Ref::Area(a, b) => (a, b),
            };
            let s = a.sheet.unwrap_or(sheet);
            let at = |x: &CellAt| match x.col { Axis::At(c) => c as i64, Axis::By(d) => col as i64 + d as i64 };
            let (c0, c1) = (at(a).min(at(b)).max(0) as u32, at(a).max(at(b)).clamp(0, COLS as i64 - 1) as u32);
            if s == sheet && (c0..=c1).contains(&col) {
                let this = match (a.row, b.row) { (Axis::By(x), Axis::By(y)) if x < 0 && y < 0 => Own::Above, (Axis::By(x), Axis::By(y)) if x > 0 && y > 0 => Own::Below, _ => Own::Mixed };
                own = if own == Own::No || own == this { this } else { Own::Mixed };
            }
            if let (Axis::At(r0), Axis::At(r1)) = (a.row, b.row) {
                self.read(Block { sheet: s, row: r0.min(r1), rows: r0.abs_diff(r1) + 1, col: c0, cols: c1 - c0 + 1 }, link);
                continue;
            }
            let entry = RuleRef { rule: link, a: a.row, b: b.row, cols: (c0, c1) };
            if c1 - c0 >= WIDE { self.wide_refs.at(s, Default::default).push(entry) } else { for c in c0..=c1 { self.rule_refs.at((s, c), Default::default).push(entry) } }
        }
        self.rule_of(p).own = own;
        p
    }
    fn read(&mut self, b: Block, by: Link) {
        if (b.rows, b.cols) == (1, 1) {
            let slot = self.singles.slot(b.sheet, b.row, b.col);
            self.links.push((by, *slot));
            *slot = self.links.len() as u32 - 1;
            return;
        }
        if let Some(&p) = self.by_block.get(&b) { let a = self.points[p as usize].aux; self.areas[a as usize].users.push(by); return }
        self.areas.push(Area { at: b, users: vec![by] });
        let p = self.point(Kind::Area, b.sheet, b.row, b.col, 0, self.areas.len() as u32 - 1);
        self.by_block.insert(b, p);
        let (k0, k1) = (b.row >> 10, (b.row + b.rows - 1) >> 10);
        if b.cols > WIDE { self.wide.at(b.sheet, Default::default).push(p); return }
        for c in b.col..b.col + b.cols {
            if k1 - k0 >= TALL { self.tall.at((b.sheet, c), Default::default).push(p) } else { for k in k0..=k1 { self.short.at((b.sheet, c, k), Default::default).push(p) } }
        }
    }
    fn read_list(&mut self, sheet: u16, col: u32, by: Link) {
        let p = match self.by_list.get(&(sheet, col)) {
            Some(&p) => p,
            None => {
                self.lists.push(vec![]);
                let p = self.point(Kind::List, sheet, 0, col, 0, self.lists.len() as u32 - 1);
                self.by_list.insert((sheet, col), p);
                p
            }
        };
        let a = self.points[p as usize].aux;
        self.lists[a as usize].push(by);
    }

    /// Those reading an area or list. Old entries are dropped on the way.
    pub fn users(&mut self, p: u32, out: &mut Vec<u32>) {
        let Point { kind, aux, .. } = self.points[p as usize];
        let points = &self.points;
        let users = match kind { Kind::Area => &mut self.areas[aux as usize].users, Kind::List => &mut self.lists[aux as usize], _ => return };
        users.retain(|l| { let p = &points[l.point as usize]; let live = p.age == l.age && p.kind != Kind::Free; if live { out.push(l.point) } live });
    }

    /// What reads rows `lo` to `hi` of a column directly, with the rows of a rule that do.
    pub fn readers(&self, sheet: u16, col: u32, lo: u32, hi: u32, f: &mut impl FnMut(u32, u32, u32)) {
        self.singles.each(sheet, col, lo, hi, |_, head| {
            let mut i = head;
            while i != 0 {
                let (l, next) = self.links[i as usize];
                if let Some(p) = self.live(l) { let (a, b) = self.rows_of(p); if a <= b { f(p, a, b) } }
                i = next;
            }
        });
        let mut area = |p: u32| { let b = &self.areas[self.points[p as usize].aux as usize].at; if b.row <= hi && b.row + b.rows > lo && col >= b.col && col < b.col + b.cols { f(p, 0, 0) } };
        if !self.short.is_empty() { for k in lo >> 10..=hi >> 10 { if let Some(v) = self.short.get(&(sheet, col, k)) { v.iter().for_each(|&p| area(p)) } } }
        if let Some(v) = self.tall.get(&(sheet, col)) { v.iter().for_each(|&p| area(p)) }
        if let Some(v) = self.wide.get(&sheet) { v.iter().for_each(|&p| area(p)) }
        if let Some(v) = self.rule_refs.get(&(sheet, col)) { self.rule_readers(v, col, lo, hi, f) }
        if let Some(v) = self.wide_refs.get(&sheet) { self.rule_readers(v, col, lo, hi, f) }
        if let Some(&(a, b)) = self.data.get(sheet as usize) {
            if lo < b && hi >= a { if let Some(&p) = self.by_list.get(&(sheet, col)) { f(p, 0, 0) } }
        }
    }
    fn rule_readers(&self, refs: &[RuleRef], col: u32, lo: u32, hi: u32, f: &mut impl FnMut(u32, u32, u32)) {
        for r in refs {
            if col < r.cols.0 || col > r.cols.1 { continue }
            let Some(p) = self.live(r.rule) else { continue };
            let (first, last) = self.rows_of(p);
            if first > last { continue }
            let (lo, hi, first, last) = (lo as i64, hi as i64, first as i64, last as i64);
            let (a, b) = match (r.a, r.b) {
                (Axis::By(x), Axis::By(y)) => (lo - x.max(y) as i64, hi - x.min(y) as i64),
                // From a fixed row to a moving one: whatever has that end past the change.
                (Axis::At(x), Axis::By(d)) | (Axis::By(d), Axis::At(x)) => {
                    if lo >= x as i64 { (lo - d as i64, last) } else if hi <= x as i64 { (first, hi - d as i64) } else { (first, last) }
                }
                _ => (first, last),
            };
            let (a, b) = (a.max(first), b.min(last));
            if a <= b { f(p, a as u32, b as u32) }
        }
    }
    pub fn area_at(&self, b: &Block) -> Option<u32> { self.by_block.get(b).copied() }
    pub fn list_at(&self, sheet: u16, col: u32) -> Option<u32> { self.by_list.get(&(sheet, col)).copied() }
    /// The cells of an area or list.
    pub fn block_of(&self, p: u32) -> Option<Block> {
        let pt = &self.points[p as usize];
        match pt.kind {
            Kind::Area => Some(self.areas[pt.aux as usize].at),
            Kind::List if pt.col != NO_COLUMN => { let (a, b) = self.data[pt.sheet as usize]; (a < b).then(|| Block { sheet: pt.sheet, row: a, rows: b - a, col: pt.col, cols: 1 }) }
            _ => None,
        }
    }
    /// The rows a rule fills, first and last; first is after last if there are none. (0, 0) for others.
    pub fn rows_of(&self, p: u32) -> (u32, u32) {
        let p = &self.points[p as usize];
        if p.kind != Kind::Rule { return (0, 0) }
        let (a, b) = self.data[p.sheet as usize];
        if b > a { (a, b - 1) } else { (1, 0) }
    }
    /// Every point that depends on how many data rows a sheet has.
    pub fn sized(&self, sheet: u16) -> Vec<u32> { self.by_list.iter().filter(|(k, _)| k.0 == sheet).map(|(_, &p)| p).collect() }

    /// The cells another point needs, one block at a time, in the order they are read. For a rule, those of one row.
    pub fn needs(&self, sheet: u16, row: u32, col: u32, refs: &[Ref], out: &mut Vec<Block>) {
        for r in refs {
            match r {
                Ref::Cell(c) => out.extend(super::form::block(c, c, (sheet, row, col))),
                Ref::Area(a, b) => out.extend(super::form::block(a, b, (sheet, row, col))),
                Ref::Column { col: NO_COLUMN, .. } => {}
                Ref::Column { sheet: s, col: c } => {
                    let (a, b) = self.data[*s as usize];
                    // A column's name leaves out the formula's own cell.
                    let mut part = |a: u32, b: u32| if a < b { out.push(Block { sheet: *s, row: a, rows: b - a, col: *c, cols: 1 }) };
                    if (*s, *c) == (sheet, col) && row >= a && row < b { part(a, row); part(row + 1, b) } else { part(a, b) }
                }
            }
        }
    }
}
