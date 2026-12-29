//! From a formula's tree, and the place it stands in, to steps: C2 sections 3 and 6.
//!
//! A name or function that isn't known becomes a constant problem where it stands, so `if`, `otherwise` and the like
//! treat it as any other problem.
use crate::c1::{ProblemCode, Value};
use crate::codegen::EMPTY;
use crate::ir::{Axis, CellAt, How, Step, Steps};
use crate::patter::{self, BinOp, Cell, Input, Kind, Line, Node, ParseError, Role, Why, N};
use crate::values::{self, Kind as Takes};
use std::collections::HashMap;

pub const ROWS: u32 = 1_048_576;
pub const COLS: u32 = 16_384;

/// What names mean. Sheets by position; names in small letters.
#[derive(Default, Debug)]
pub struct World { pub sheets: Vec<SheetNames>, pub ranges: HashMap<String, Block> }
#[derive(Default, Debug)]
pub struct SheetNames { pub name: String, pub columns: HashMap<String, u32> }
/// Cells side by side on one sheet.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Block { pub sheet: u16, pub row: u32, pub col: u32, pub rows: u32, pub cols: u32 }

/// Where a formula stands. For a rule, `row` is the first data row, from which its rows count.
#[derive(Clone, Copy, Debug)]
pub struct Spot { pub sheet: u16, pub row: u32, pub col: u32, pub total: bool }

/// Which row a column's name means.
#[derive(Clone, Copy, PartialEq)]
enum Rows { Own, /** A total has none. */ Nowhere, /** Row by row over the data rows of a sheet. */ Each(u16) }
enum Named { Column(u16, u32), Block(Block), Nothing }

/// Longest chain of `otherwise`, `IFS` and the like. Each link is a list inside the one before.
const CHAIN: usize = 254;

pub fn bind(text: &str, world: &World, spot: Spot) -> Steps {
    let mut out = vec![];
    match patter::parse(text) {
        Ok(tree) => {
            let b = Binder { nodes: &tree.nodes, world, spot };
            let root = tree.nodes.len() as N - 1;
            let rows = if spot.total { Rows::Nowhere } else { Rows::Own };
            if b.listy(root) { b.list(root, rows, &mut out); } else { b.value(root, rows, &mut out); }
        }
        Err(e) => { problem(&mut out, ProblemCode::Parse, &near(text, &e)); }
    }
    out
}

/// The token at the error, or the last one if the text ended.
fn near(text: &str, e: &ParseError) -> String {
    let units: Vec<u16> = text.encode_utf16().collect();
    let (at, end) = (units.len().min(e.at as usize), units.len().min(e.end as usize));
    if e.why != Why::Ended && at < end { return String::from_utf16_lossy(&units[at..end]) }
    let text = text.trim_end();
    let word = |c: char| c.is_alphanumeric() || matches!(c, '_' | '.' | '$');
    let start = text.char_indices().rev().take_while(|&(_, c)| word(c)).last().or(text.char_indices().last()).map_or(0, |c| c.0);
    text[start..].to_string()
}

fn push(out: &mut Steps, s: Step) -> usize { out.push(s); out.len() - 1 }
fn constant(out: &mut Steps, v: Value) -> usize { push(out, Step::Const(v)) }
fn number(out: &mut Steps, v: f64) -> usize { constant(out, Value::Number { v }) }
fn yes_no(out: &mut Steps, v: bool) -> usize { constant(out, Value::Bool { v }) }
fn problem(out: &mut Steps, code: ProblemCode, part: &str) -> usize {
    let parts = (!part.is_empty()).then(|| vec![part.chars().take(40).collect()]);
    constant(out, Value::Problem { code, from: None, parts })
}
fn group(out: &mut Steps) -> usize { problem(out, ProblemCode::Group, "") }

struct Binder<'a> { nodes: &'a [Node], world: &'a World, spot: Spot }

impl Binder<'_> {
    fn kind(&self, n: N) -> &Kind { &self.nodes[n as usize].kind }
    fn sheet(&self, name: &str) -> Option<u16> {
        let name = name.to_lowercase();
        self.world.sheets.iter().position(|s| s.name == name).map(|i| i as u16)
    }
    /// What a name, or a name after a sheet's, stands for. None for other kinds of nodes.
    fn named(&self, n: N) -> Option<(Named, &str)> {
        let column = |sheet: u16, name: &str| self.world.sheets.get(sheet as usize)?.columns.get(&name.to_lowercase()).map(|&c| Named::Column(sheet, c));
        Some(match self.kind(n) {
            Kind::Name(name) => {
                let found = column(self.spot.sheet, name).or_else(|| self.world.ranges.get(&name.to_lowercase()).map(|&b| Named::Block(b)));
                (found.unwrap_or(Named::Nothing), name)
            }
            Kind::Dot(x, name) => match self.kind(*x) {
                Kind::Name(sheet) => match self.sheet(sheet) { Some(s) => (column(s, name).unwrap_or(Named::Nothing), name), None => (Named::Nothing, sheet) },
                _ => (Named::Nothing, name),
            },
            _ => return None,
        })
    }
    /// Whether a node is cells side by side, or a function giving a list.
    fn listy(&self, n: N) -> bool {
        match self.kind(n) {
            Kind::Range(..) | Kind::Cols(..) | Kind::Rows(..) => true,
            Kind::On(_, x) => !matches!(self.kind(*x), Kind::Cell(_)),
            Kind::Name(_) => matches!(self.named(n), Some((Named::Block(b), _)) if (b.rows, b.cols) != (1, 1)),
            Kind::Call(f, _) => values::find(f).is_some_and(|f| values::functions()[f as usize].gives == Takes::List),
            _ => false,
        }
    }

    fn cell(&self, sheet: Option<u16>, c: &Cell) -> CellAt {
        CellAt { sheet: sheet.filter(|&s| s != self.spot.sheet), row: axis(c.row, c.fixed_row, self.spot.row), col: axis(c.col, c.fixed_col, self.spot.col) }
    }
    fn block(&self, b: &Block) -> (CellAt, CellAt) {
        let at = |row, col| CellAt { sheet: Some(b.sheet).filter(|&s| s != self.spot.sheet), row: Axis::At(row), col: Axis::At(col) };
        (at(b.row, b.col), at(b.row + b.rows - 1, b.col + b.cols - 1))
    }
    /// The corners of a node that is an address.
    fn corners(&self, sheet: Option<u16>, k: &Kind) -> Option<(CellAt, CellAt)> {
        let end = |row, col| Cell { row, col, fixed_row: true, fixed_col: true };
        let col = |l: &Line, row| Cell { row, col: l.at, fixed_row: true, fixed_col: l.fixed };
        let row = |l: &Line, col| Cell { row: l.at, fixed_row: l.fixed, ..end(0, col) };
        let (a, b) = match k {
            Kind::Cell(c) => (*c, *c),
            Kind::Range(a, b) => (*a, *b),
            Kind::Cols(a, b) => (col(a, 0), col(b, ROWS - 1)),
            Kind::Rows(a, b) => (row(a, 0), row(b, COLS - 1)),
            _ => return None,
        };
        Some((self.cell(sheet, &a), self.cell(sheet, &b)))
    }

    /// A list of its own, for one side of a choice.
    fn sub(&self, n: Option<N>, rows: Rows) -> Steps {
        let mut out = vec![];
        // An input left empty gives 0 as the answer of a choice.
        match n { Some(n) => { self.value(n, rows, &mut out); } None => { number(&mut out, 0.0); } }
        out
    }

    /// One value.
    fn value(&self, n: N, rows: Rows, out: &mut Steps) -> usize {
        // Long chains lean to the left, so that side is walked without recursion.
        let (mut chain, mut at) = (vec![], n);
        loop {
            match self.kind(at) {
                Kind::Bin(BinOp::Contains, a, _) if self.listy(*a) => break,
                Kind::Bin(_, a, _) | Kind::Neg(a) | Kind::Percent(a) | Kind::Not(a) => { chain.push(at); at = *a; }
                _ => break,
            }
        }
        let mut v = self.simple(at, rows, out);
        for &n in chain.iter().rev() {
            let step = match self.kind(n) {
                Kind::Neg(_) => Step::Neg(v),
                Kind::Not(_) => Step::Not(v),
                Kind::Percent(_) => { let hundred = number(out, 100.0); Step::Div(v, hundred) }
                Kind::Bin(op @ (BinOp::And | BinOp::Or), _, b) => {
                    let (mut rest, mut known) = (vec![], vec![]);
                    let b = self.value(*b, rows, &mut rest);
                    rest.push(Step::YesNo(b));
                    yes_no(&mut known, *op == BinOp::Or);
                    if *op == BinOp::And { Step::Pick { test: v, yes: rest, no: known } } else { Step::Pick { test: v, yes: known, no: rest } }
                }
                Kind::Bin(op, _, b) => { let b = self.value(*b, rows, out); operation(*op, v, b) }
                _ => continue,
            };
            v = push(out, step);
        }
        v
    }

    fn simple(&self, n: N, rows: Rows, out: &mut Steps) -> usize {
        match self.kind(n) {
            Kind::Number(v) => number(out, *v),
            Kind::Text(v) => constant(out, Value::Text { v: v.clone() }),
            Kind::YesNo(v) => yes_no(out, *v),
            Kind::Blank => constant(out, Value::Blank {}),
            Kind::Gone => problem(out, ProblemCode::Gone, ""),
            Kind::Cell(c) => push(out, Step::Cell(self.cell(None, c))),
            Kind::On(name, x) => match (self.sheet(name), self.kind(*x)) {
                (None, _) => problem(out, ProblemCode::Name, name),
                (Some(s), Kind::Cell(c)) => push(out, Step::Cell(self.cell(Some(s), c))),
                _ => group(out),
            },
            Kind::Range(..) | Kind::Cols(..) | Kind::Rows(..) => group(out),
            Kind::Name(_) | Kind::Dot(..) => match self.named(n) {
                Some((Named::Column(sheet, col), _)) => {
                    let here = match rows { Rows::Own => sheet == self.spot.sheet, Rows::Nowhere => false, Rows::Each(s) => s == sheet };
                    if here { push(out, Step::Row { col }) } else { group(out) }
                }
                Some((Named::Block(b), _)) if (b.rows, b.cols) == (1, 1) => { let at = self.block(&b).0; push(out, Step::Cell(at)) }
                Some((Named::Block(_), _)) => group(out),
                Some((Named::Nothing, name)) => problem(out, ProblemCode::Name, name),
                None => group(out),
            },
            Kind::Call(name, inputs) => self.call(name, inputs, rows, out),
            Kind::If(a, b, c) => {
                let test = self.value(*a, rows, out);
                push(out, Step::Pick { test, yes: self.sub(Some(*b), rows), no: self.sub(Some(*c), rows) })
            }
            Kind::Otherwise(..) => {
                // `a otherwise b otherwise c` is a, else what `b otherwise c` gives.
                let (mut parts, mut at) = (vec![], n);
                while let Kind::Otherwise(a, b) = self.kind(at) { parts.push(*b); at = *a; }
                if parts.len() > CHAIN { return problem(out, ProblemCode::Limit, "") }
                let mut other = self.sub(Some(parts[0]), rows);
                for &p in &parts[1..] { other = vec![Step::Catch { attempt: self.sub(Some(p), rows), other, only_none: false }]; }
                push(out, Step::Catch { attempt: self.sub(Some(at), rows), other, only_none: false })
            }
            // Only a list on the left of `contains` gets here.
            Kind::Bin(op, a, b) => { let a = self.list(*a, rows, out); let b = self.value(*b, rows, out); push(out, operation(*op, a, b)) }
            Kind::Neg(_) | Kind::Percent(_) | Kind::Not(_) => self.value(n, rows, out),
        }
    }

    /// An input that takes a list. Calculations with columns are done row by row.
    fn list(&self, n: N, rows: Rows, out: &mut Steps) -> usize {
        let k = self.kind(n);
        if let Kind::On(name, x) = k {
            let Some(s) = self.sheet(name) else { return problem(out, ProblemCode::Name, name) };
            if let Some((a, b)) = self.corners(Some(s), self.kind(*x)) { return push(out, Step::Area(a, b)) }
        }
        if let Some((a, b)) = self.corners(None, k) { return push(out, Step::Area(a, b)) }
        match self.named(n) {
            Some((Named::Column(sheet, col), _)) => return push(out, Step::Column { sheet, col }),
            Some((Named::Block(b), _)) => { let (a, b) = self.block(&b); return push(out, Step::Area(a, b)) }
            _ => {}
        }
        match self.over(n)[..] {
            [] => self.value(n, rows, out),
            [sheet] => push(out, Step::Each { sheet, steps: self.sub(Some(n), Rows::Each(sheet)) }),
            _ => group(out),
        }
    }
    /// The sheets whose columns are read row by row in an expression. Columns inside its list inputs are whole lists.
    fn over(&self, n: N) -> Vec<u16> {
        let (mut found, mut todo) = (vec![], vec![n]);
        while let Some(n) = todo.pop() {
            match self.kind(n) {
                Kind::Name(_) | Kind::Dot(..) => if let Some((Named::Column(s, _), _)) = self.named(n) { if !found.contains(&s) { found.push(s) } },
                Kind::Neg(a) | Kind::Percent(a) | Kind::Not(a) => todo.push(*a),
                Kind::Bin(_, a, b) | Kind::Otherwise(a, b) => todo.extend([*a, *b]),
                Kind::If(a, b, c) => todo.extend([*a, *b, *c]),
                Kind::Call(name, inputs) => if let Some((f, args, _)) = self.arguments(name, inputs) {
                    for (i, a) in args.iter().enumerate() { if !matches!(takes(f, i), Takes::List | Takes::Table) { todo.extend(*a) } }
                },
                _ => {}
            }
        }
        found
    }

    /// A function with its inputs in order, and its `where`. None if they can't be matched up.
    fn arguments(&self, name: &str, inputs: &[Input]) -> Option<(u16, Vec<Option<N>>, Option<N>)> {
        let func = values::find(name)?;
        let f = &values::functions()[func as usize];
        let (mut args, mut only): (Vec<Option<Option<N>>>, _) = (vec![], None);
        for i in inputs {
            let wanted: &[&str] = match &i.role {
                Role::Where if f.can_where && only.is_none() && i.value.is_some() => { only = i.value; continue }
                Role::Where => return None,
                Role::Plain => {
                    match args.iter().position(Option::is_none) { Some(gap) => args[gap] = Some(i.value), None => args.push(Some(i.value)) }
                    continue;
                }
                Role::In => &["in", "where"],
                Role::Give => &["give"],
                Role::Named(n) => &[n.as_str()],
            };
            let at = f.takes.iter().position(|t| !t.repeats && wanted.iter().any(|w| t.name.eq_ignore_ascii_case(w)))?;
            if args.len() <= at { args.resize(at + 1, None) }
            if args[at].is_some() { return None }
            args[at] = Some(i.value);
        }
        Some((func, args.into_iter().map(Option::flatten).collect(), only))
    }

    fn call(&self, name: &str, inputs: &[Input], rows: Rows, out: &mut Steps) -> usize {
        let Some(func) = values::find(name) else { return problem(out, ProblemCode::Function, name) };
        let f = &values::functions()[func as usize];
        let bad = |out: &mut Steps| problem(out, ProblemCode::Input, f.name);
        let Some((_, args, only)) = self.arguments(name, inputs) else { return bad(out) };
        let n = args.len();
        // An input left empty is blank where a value is looked at.
        let one = |i: usize, out: &mut Steps| match args[i] { Some(a) => self.value(a, rows, out), None => constant(out, Value::Blank {}) };
        match f.name {
            "IF" if n == 2 || n == 3 => {
                let test = one(0, out);
                let no = if n == 3 { self.sub(args[2], rows) } else { let mut no = vec![]; yes_no(&mut no, false); no };
                return push(out, Step::Pick { test, yes: self.sub(args[1], rows), no });
            }
            "IFERROR" | "IFNA" if n == 2 => {
                let mut attempt = vec![];
                one(0, &mut attempt);
                return push(out, Step::Catch { attempt, other: self.sub(args[1], rows), only_none: f.name == "IFNA" });
            }
            "IFS" if n >= 2 && n.is_multiple_of(2) && n <= 2 * CHAIN => {
                let mut rest = vec![];
                problem(&mut rest, ProblemCode::None, "");
                for i in (0..n).step_by(2).rev() {
                    let mut list = vec![];
                    let test = one(i, &mut list);
                    list.push(Step::Pick { test, yes: self.sub(args[i + 1], rows), no: rest });
                    rest = list;
                }
                return join(out, rest);
            }
            "SWITCH" if (3..=2 * CHAIN).contains(&n) => {
                let mut rest = vec![];
                if n.is_multiple_of(2) { rest = self.sub(args[n - 1], rows) } else { problem(&mut rest, ProblemCode::None, "") ; }
                // A list can't see the one around it, so each works out the value again.
                for i in (1..n - 1).step_by(2).filter(|i| i + 1 < n).collect::<Vec<_>>().into_iter().rev() {
                    let mut list = vec![];
                    let (a, b) = (one(0, &mut list), one(i, &mut list));
                    let test = push(&mut list, Step::Cmp(How::Same, a, b));
                    list.push(Step::Pick { test, yes: self.sub(args[i + 1], rows), no: rest });
                    rest = list;
                }
                return join(out, rest);
            }
            "CHOOSE" if (2..=CHAIN).contains(&n) => {
                let mut rest = vec![];
                bad(&mut rest);
                for i in (0..n).rev() {
                    // Below 1, below 2 for the first, and so on: decimals are dropped.
                    let mut list = vec![];
                    let which = one(0, &mut list);
                    let (which, limit) = (push(&mut list, Step::Num(which)), number(&mut list, (i + 1) as f64));
                    let test = push(&mut list, Step::Cmp(How::Less, which, limit));
                    let yes = if i > 0 { self.sub(args[i], rows) } else { let mut below = vec![]; bad(&mut below); below };
                    list.push(Step::Pick { test, yes, no: rest });
                    rest = list;
                }
                return join(out, rest);
            }
            "IF" | "IFERROR" | "IFNA" | "IFS" | "SWITCH" | "CHOOSE" => return bad(out),
            _ => {}
        }
        let list: Vec<usize> = args.iter().enumerate().map(|(i, a)| match a {
            None => EMPTY,
            Some(a) => match takes(func, i) {
                Takes::List | Takes::Table => self.list(*a, rows, out),
                Takes::YesNo if matches!(f.name, "AND" | "OR") && self.listy(*a) => self.list(*a, rows, out),
                _ => self.value(*a, rows, out),
            },
        }).collect();
        let only = match only {
            None => None,
            Some(w) => {
                let mut sheets: Vec<u16> = list.iter().filter_map(|&i| match out.get(i)? {
                    Step::Column { sheet, .. } | Step::Each { sheet, .. } => Some(*sheet),
                    Step::Area(a, _) => Some(a.sheet.unwrap_or(self.spot.sheet)),
                    _ => None,
                }).chain(self.over(w)).collect();
                sheets.dedup();
                if sheets.iter().any(|&s| s != sheets[0]) || self.listy(w) { return group(out) }
                let sheet = sheets.first().copied().unwrap_or(self.spot.sheet);
                Some(push(out, Step::Each { sheet, steps: self.sub(Some(w), Rows::Each(sheet)) }))
            }
        };
        push(out, Step::Lib { func, args: list, only })
    }
}

fn axis(at: u32, fixed: bool, from: u32) -> Axis { if fixed { Axis::At(at) } else { Axis::By(at as i32 - from as i32) } }

/// What input `i` of a function is for.
fn takes(func: u16, i: usize) -> Takes {
    let t = values::functions()[func as usize].takes;
    let head = t.iter().take_while(|t| !t.repeats).count();
    let group = t.iter().filter(|t| t.repeats).count();
    match t.get(i) {
        Some(t) if i < head => t.kind,
        _ if group > 0 => t[head + (i - head) % group].kind,
        _ => Takes::Any,
    }
}

fn operation(op: BinOp, a: usize, b: usize) -> Step {
    match op {
        BinOp::Add => Step::Add(a, b), BinOp::Sub => Step::Sub(a, b), BinOp::Mul => Step::Mul(a, b), BinOp::Div => Step::Div(a, b),
        BinOp::Pow => Step::Pow(a, b), BinOp::Join => Step::Join(a, b),
        BinOp::Same => Step::Cmp(How::Same, a, b), BinOp::Differs => Step::Cmp(How::Differs, a, b),
        BinOp::Less => Step::Cmp(How::Less, a, b), BinOp::More => Step::Cmp(How::More, a, b),
        BinOp::AtMost => Step::Cmp(How::AtMost, a, b), BinOp::AtLeast => Step::Cmp(How::AtLeast, a, b),
        // `and` and `or` never get here: their right side may not run.
        BinOp::Contains | BinOp::And | BinOp::Or => Step::Cmp(How::Contains, a, b),
    }
}

/// Adds a list whose steps count from 0 to the end of another.
fn join(out: &mut Steps, list: Steps) -> usize {
    let by = out.len();
    let m = |a: usize| if a == EMPTY { EMPTY } else { a + by };
    for s in list {
        out.push(match s {
            Step::Num(a) => Step::Num(m(a)), Step::YesNo(a) => Step::YesNo(m(a)), Step::Text(a) => Step::Text(m(a)), Step::Date(a) => Step::Date(m(a)),
            Step::Neg(a) => Step::Neg(m(a)), Step::ToDate(a) => Step::ToDate(m(a)), Step::Not(a) => Step::Not(m(a)), Step::IsProblem(a) => Step::IsProblem(m(a)),
            Step::Add(a, b) => Step::Add(m(a), m(b)), Step::Sub(a, b) => Step::Sub(m(a), m(b)), Step::Mul(a, b) => Step::Mul(m(a), m(b)),
            Step::Div(a, b) => Step::Div(m(a), m(b)), Step::Pow(a, b) => Step::Pow(m(a), m(b)), Step::Join(a, b) => Step::Join(m(a), m(b)),
            Step::Cmp(how, a, b) => Step::Cmp(how, m(a), m(b)),
            Step::Pick { test, yes, no } => Step::Pick { test: m(test), yes, no },
            Step::Lib { func, args, only } => Step::Lib { func, args: args.into_iter().map(m).collect(), only: only.map(m) },
            s @ (Step::Const(_) | Step::Cell(_) | Step::Row { .. } | Step::Area(..) | Step::Column { .. } | Step::Each { .. } | Step::Catch { .. }) => s,
        });
    }
    out.len() - 1
}
