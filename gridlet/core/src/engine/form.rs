//! Formulas ready to run. Two formulas with the same steps share a form; two forms with the same shape share a kernel.
use super::bind::{Block, COLS, ROWS};
use super::Machine;
use crate::codegen::{self, Source, Use};
use crate::ir::{Axis, CellAt, Step, Steps};
use crate::store::Store;
use crate::values::{self, Out, Trouble};
use crate::c1::Value;
use std::collections::HashMap;
use std::rc::Rc;

/// Where an input's cells are. In steps worked out row by row over a list, `Cell` is the same cell for every row, and
/// `Row` is the current one.
#[derive(Clone, Debug)]
pub enum In { Cell(CellAt), Row { col: u32 }, /** A slot that never changes. */ Fixed(u32), List(u32, List) }
#[derive(Clone, Debug)]
pub enum List {
    /// `clip`: only used by functions that pass over blanks, so blank rows and columns at the end can be left out.
    Area { a: CellAt, b: CellAt, clip: bool },
    Column { sheet: u16, col: u32 },
    Each { sheet: u16, form: u32 },
}
/// What a formula depends on, whether or not it is used this time.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Ref { Cell(CellAt), Area(CellAt, CellAt), /** All data rows; no column for just how many there are. */ Column { sheet: u16, col: u32 } }
pub const NO_COLUMN: u32 = u32::MAX;

pub struct Form {
    pub kernel: u32,
    pub frame: codegen::Frame,
    pub at: u32,
    pub inputs: Vec<(In, bool)>,
    pub refs: Vec<Ref>,
    /// Reads the time or random numbers.
    pub volatile: bool,
    pub random: bool,
    /// Its answer can be a list.
    pub listy: bool,
    /// A list input differs from row to row, or there is one at all.
    pub lists: bool,
    pub moving: bool,
}

enum Ready { No, At(u32), Never }
struct Kernel { steps: Steps, what: Use, ready: Ready }
#[derive(Default)]
pub struct Forms {
    list: Vec<Rc<Form>>,
    /// By whether it is for a list, and the steps as text.
    by_steps: HashMap<(bool, String), u32>,
    kernels: Vec<Kernel>,
    by_shape: HashMap<(bool, String), u32>,
    waiting: Vec<u32>,
    /// First table index and how many, for each module.
    modules: Vec<(u32, u32)>,
    slots: Vec<u32>,
    pub compiled: u32,
}

/// After this many modules the kernels in use are compiled again into one.
const MODULES: usize = 1000;

impl Forms {
    pub fn get(&self, f: u32) -> &Rc<Form> { &self.list[f as usize] }
    pub fn slots(&self) -> &[u32] { &self.slots }
    pub fn count(&self) -> usize { self.list.len() }
    /// Whether any answer can be a list.
    pub fn listy(&self) -> bool { self.list.iter().any(|f| f.listy) }

    /// Forgets every form but keeps the kernels, for when positions or names have changed.
    pub fn clear(&mut self, store: &mut Store) {
        for f in self.list.drain(..) { store.free(f.at, f.frame.bytes) }
        for s in self.slots.drain(..) { store.forget(s); store.free(s, 16) }
        self.by_steps.clear();
    }

    /// `col` finds a column's position by sheet and id.
    pub fn add(&mut self, store: &mut Store, steps: &Steps, what: Use, sheet: u16, col: &dyn Fn(u16, u32) -> u32) -> u32 {
        // Steps name columns by id, which only mean something on one sheet.
        let key = (what == Use::List, format!("{sheet}{}", serde_json::to_string(steps).unwrap_or_default()));
        if let Some(&f) = self.by_steps.get(&key) { return f }

        let mut fixed = vec![];
        let inner;
        let run = if what == Use::List { inner = pin(steps, &mut fixed); &inner } else { steps };
        let shape = codegen::shape(run);
        let kernel = match self.by_shape.get(&(key.0, shape.key.clone())) {
            Some(&k) => k,
            None => {
                self.kernels.push(Kernel { steps: run.clone(), what, ready: Ready::No });
                let k = self.kernels.len() as u32 - 1;
                self.waiting.push(k);
                self.by_shape.insert((key.0, shape.key), k);
                k
            }
        };
        let mut clip = vec![];
        clipping(run, &mut clip);
        let (mut refs, mut volatile, mut random, mut lists, mut moving) = (vec![], false, false, false, false);
        let mut inputs = vec![];
        for i in &shape.inputs {
            let slot = |store: &mut Store, slots: &mut Vec<u32>| { let s = store.alloc(16); slots.push(s); s };
            let input = match &i.source {
                Source::Cell(c) if what == Use::List => In::Cell(match c.row { Axis::At(k) => fixed[k as usize], _ => *c }),
                Source::Cell(c) => In::Cell(*c),
                Source::Row { col: id } => In::Row { col: col(sheet, *id) },
                Source::Const(v) => { let s = slot(store, &mut self.slots); store.constant(s, &out(v)); In::Fixed(s) }
                Source::List(l) => {
                    lists = true;
                    let s = slot(store, &mut self.slots);
                    In::List(s, match l {
                        Step::Area(a, b) => {
                            moving |= [a.row, b.row].iter().any(|r| matches!(r, Axis::By(_)));
                            List::Area { a: *a, b: *b, clip: clip.iter().all(|(x, ok)| x != l || *ok) }
                        }
                        Step::Column { sheet, col: id } => List::Column { sheet: *sheet, col: col(*sheet, *id) },
                        Step::Each { sheet, steps } => {
                            let form = self.add(store, steps, Use::List, *sheet, col);
                            let f = self.get(form);
                            (volatile, random, moving) = (volatile | f.volatile, random | f.random, moving | f.moving);
                            refs.push(Ref::Column { sheet: *sheet, col: NO_COLUMN });
                            refs.extend_from_slice(&f.refs);
                            List::Each { sheet: *sheet, form }
                        }
                        _ => List::Area { a: CellAt { sheet: None, row: Axis::At(0), col: Axis::At(0) }, b: CellAt { sheet: None, row: Axis::At(0), col: Axis::At(0) }, clip: false },
                    })
                }
            };
            match &input {
                In::Cell(c) => { refs.push(Ref::Cell(*c)); if what == Use::List { moving |= matches!(c.row, Axis::By(_)) } }
                In::Row { col } if what == Use::List => refs.push(Ref::Column { sheet, col: *col }),
                In::Row { col } => refs.push(Ref::Cell(CellAt { sheet: None, row: Axis::By(0), col: Axis::At(*col) })),
                In::List(_, List::Area { a, b, .. }) => refs.push(Ref::Area(*a, *b)),
                In::List(_, List::Column { sheet, col }) => refs.push(Ref::Column { sheet: *sheet, col: *col }),
                _ => {}
            }
            inputs.push((input, i.fixed));
        }
        functions(steps, &mut |name| { volatile |= matches!(name, "TODAY" | "NOW" | "RAND" | "RANDBETWEEN" | "RANDOM"); random |= matches!(name, "RAND" | "RANDBETWEEN" | "RANDOM") });
        let mut seen: Vec<Ref> = vec![];
        for r in refs { if !seen.contains(&r) { seen.push(r) } }
        let frame = codegen::frame(run);
        let at = store.alloc(frame.bytes);
        self.list.push(Rc::new(Form { kernel, frame, at, inputs, refs: seen, volatile, random, listy: listy(steps), lists, moving }));
        self.by_steps.insert(key, self.list.len() as u32 - 1);
        self.list.len() as u32 - 1
    }

    /// Compiles what is new, all in one module.
    pub fn compile(&mut self, machine: &mut impl Machine) {
        if self.waiting.is_empty() { return }
        if self.modules.len() >= MODULES {
            let mut used = vec![false; self.kernels.len()];
            for f in &self.list { used[f.kernel as usize] = true }
            for (k, used) in used.iter().enumerate() {
                if let Ready::At(_) = self.kernels[k].ready { self.kernels[k].ready = Ready::No; if *used { self.waiting.push(k as u32) } }
            }
            for (first, n) in self.modules.drain(..) { machine.release(first, n) }
        }
        let all = std::mem::take(&mut self.waiting);
        // Together first. If one can't be compiled, each alone, so that only that one is lost.
        if !self.module(machine, &all) && all.len() > 1 { for k in &all { self.module(machine, &[*k]); } }
    }
    fn module(&mut self, machine: &mut impl Machine, which: &[u32]) -> bool {
        let shapes: Vec<(&Steps, Use)> = which.iter().map(|&k| { let k = &self.kernels[k as usize]; (&k.steps, k.what) }).collect();
        let n = which.len() as u32;
        let first = machine.compile(&codegen::compile_for(&shapes), n);
        for (i, &k) in which.iter().enumerate() { self.kernels[k as usize].ready = first.map_or(Ready::Never, |f| Ready::At(f + i as u32)) }
        if let Some(first) = first { self.modules.push((first, n)); self.compiled += n }
        first.is_some()
    }
    /// The kernel's place in the table, if there is one.
    pub fn kernel(&mut self, machine: &mut impl Machine, k: u32) -> Option<u32> {
        // A kernel left out when modules were joined, and wanted again.
        if let Ready::No = self.kernels[k as usize].ready { if !self.waiting.contains(&k) { self.waiting.push(k) } self.compile(machine) }
        match self.kernels[k as usize].ready { Ready::At(i) => Some(i), _ => None }
    }
}

pub fn out(v: &Value) -> Out {
    match v {
        Value::Blank {} => Out::Blank,
        Value::Number { v } => Out::Number(*v),
        Value::Text { v } => Out::Text(v.clone()),
        Value::Bool { v } => Out::YesNo(*v),
        Value::Date { v } => Out::Date(*v),
        Value::Problem { code, parts, .. } => Out::Problem(Trouble { code: *code, parts: parts.clone().unwrap_or_default(), from: None }),
        Value::Waiting {} => Out::Waiting,
        Value::List { rows, cols, v } => Out::List { rows: *rows, cols: *cols, items: v.iter().map(out).collect() },
    }
}

/// Inside a list a cell is the same one for every row. The compiler only needs to know that, so each gets a fixed place
/// that is its number in `cells`.
fn pin(steps: &Steps, cells: &mut Vec<CellAt>) -> Steps {
    steps.iter().map(|s| match s {
        Step::Cell(c) => {
            let k = cells.iter().position(|x| x == c).unwrap_or_else(|| { cells.push(*c); cells.len() - 1 });
            Step::Cell(CellAt { sheet: None, row: Axis::At(k as u32), col: Axis::At(0) })
        }
        Step::Pick { test, yes, no } => Step::Pick { test: *test, yes: pin(yes, cells), no: pin(no, cells) },
        Step::Catch { attempt, other, only_none } => Step::Catch { attempt: pin(attempt, cells), other: pin(other, cells), only_none: *only_none },
        s => s.clone(),
    }).collect()
}

/// Each use of an area, and whether the function using it passes over blanks.
fn clipping(steps: &Steps, found: &mut Vec<(Step, bool)>) {
    let mut good = vec![false; steps.len()];
    for s in steps {
        match s {
            Step::Lib { func, args, only: None } if matches!(values::functions()[*func as usize].name,
                "SUM" | "AVERAGE" | "COUNT" | "COUNTA" | "MIN" | "MAX" | "MEDIAN" | "PRODUCT" | "STDEV" | "CONCAT" | "JOIN" | "UNIQUE" | "SORTED") => {
                for &a in args { if let Some(g) = good.get_mut(a) { *g = true } }
            }
            Step::Pick { yes, no, .. } => { clipping(yes, found); clipping(no, found) }
            Step::Catch { attempt, other, .. } => { clipping(attempt, found); clipping(other, found) }
            _ => {}
        }
    }
    for (s, ok) in steps.iter().zip(good) { if matches!(s, Step::Area(..)) { found.push((s.clone(), ok)) } }
}
fn functions(steps: &Steps, f: &mut impl FnMut(&str)) {
    for s in steps {
        match s {
            Step::Lib { func, .. } => f(values::functions()[*func as usize].name),
            Step::Pick { yes, no, .. } => { functions(yes, f); functions(no, f) }
            Step::Catch { attempt, other, .. } => { functions(attempt, f); functions(other, f) }
            _ => {}
        }
    }
}
fn listy(steps: &Steps) -> bool {
    match steps.last() {
        Some(Step::Area(..) | Step::Column { .. } | Step::Each { .. }) => true,
        Some(Step::Lib { func, .. }) => matches!(values::functions()[*func as usize].gives, values::Kind::List),
        Some(Step::Pick { yes, no, .. }) => listy(yes) || listy(no),
        Some(Step::Catch { attempt, other, .. }) => listy(attempt) || listy(other),
        _ => false,
    }
}

/// The cells of an area for a formula at a place. None if a corner is off the sheet.
pub fn block(a: &CellAt, b: &CellAt, (sheet, row, col): (u16, u32, u32)) -> Option<Block> {
    let at = |x: Axis, from: u32, max: u32| match x { Axis::At(n) => Some(n), Axis::By(d) => Some(from as i64 + d as i64).filter(|v| (0..max as i64).contains(v)).map(|v| v as u32) };
    let (r0, r1, c0, c1) = (at(a.row, row, ROWS)?, at(b.row, row, ROWS)?, at(a.col, col, COLS)?, at(b.col, col, COLS)?);
    Some(Block { sheet: a.sheet.unwrap_or(sheet), row: r0.min(r1), col: c0.min(c1), rows: r0.abs_diff(r1) + 1, cols: c0.abs_diff(c1) + 1 })
}
