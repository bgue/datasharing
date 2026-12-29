//! Packet D: memory, and steps compiled to WebAssembly, against a direct evaluator over random steps and cells.
//! The library functions and helpers here are stand-ins; packet C's own are tested by packet C.
use gridlet_core::c1::{ProblemCode, Value};
use gridlet_core::codegen::{compile, compile_for, frame, shape, Source, Use, EMPTY, HELPERS, ONLY};
use gridlet_core::ir::{Axis, CellAt, How, Step, Steps};
use gridlet_core::store::{out, problem, tag, Column, Place, Reader, Store, CHUNK_ROWS};
use gridlet_core::values::{Cells, Out, Trouble, V};
use std::time::Instant;
use wasmi::{Caller, Engine, Extern, Func, Global, Instance, Linker, Memory, MemoryType, Module, Mutability, Nullable, Ref, RefType, Table, TableType, Val};

// Stand-ins for packet C

fn trouble(code: ProblemCode, part: &str) -> Out { Out::Problem(Trouble { code, parts: if part.is_empty() { vec![] } else { vec![part.to_string()] }, from: None }) }
fn finite(n: f64) -> Out { if n.is_finite() { Out::Number(n + 0.0) } else { trouble(ProblemCode::Number, "") } }
fn stuck(v: &Out) -> bool { matches!(v, Out::Problem(_) | Out::Waiting) }
fn number(v: &Out) -> Out {
    match v {
        Out::Blank => Out::Number(0.0),
        Out::Number(n) | Out::Date(n) => Out::Number(*n),
        Out::YesNo(b) => Out::Number(*b as u8 as f64),
        Out::Text(s) => match s.parse::<f64>() { Ok(n) if n.is_finite() => Out::Number(n + 0.0), _ => trouble(ProblemCode::NotNumber, s) },
        Out::List { .. } => trouble(ProblemCode::Group, ""),
        v => v.clone(),
    }
}
fn yes_no(v: &Out) -> Out {
    match v {
        Out::Blank => Out::YesNo(false),
        Out::Number(n) => Out::YesNo(*n != 0.0),
        Out::Date(_) => Out::YesNo(true),
        Out::Text(s) => match s.to_lowercase().as_str() { "yes" | "true" => Out::YesNo(true), "no" | "false" => Out::YesNo(false), _ => trouble(ProblemCode::NotYesNo, s) },
        Out::List { .. } => trouble(ProblemCode::Group, ""),
        v => v.clone(),
    }
}
fn text(v: &Out) -> Out {
    match v {
        Out::Blank => Out::Text(String::new()),
        Out::Number(n) => Out::Text(format!("{n}")),
        Out::Date(n) => Out::Text(format!("day {n}")),
        Out::YesNo(b) => Out::Text(if *b { "TRUE" } else { "FALSE" }.into()),
        Out::List { .. } => trouble(ProblemCode::Group, ""),
        v => v.clone(),
    }
}
fn date(v: &Out) -> Out {
    match v {
        Out::YesNo(b) => trouble(ProblemCode::NotDate, if *b { "TRUE" } else { "FALSE" }),
        Out::Text(s) => match number(v) { Out::Number(n) => Out::Date(n), _ => trouble(ProblemCode::NotDate, s) },
        v => match number(v) { Out::Number(n) => Out::Date(n), p => p },
    }
}
/// The leftmost problem, else waiting.
fn first_stuck(vs: &[&Out]) -> Option<Out> { vs.iter().find(|v| matches!(v, Out::Problem(_))).or(vs.iter().find(|v| stuck(v))).map(|v| (*v).clone()) }
fn join(a: &Out, b: &Out) -> Out {
    let (a, b) = (text(a), text(b));
    first_stuck(&[&a, &b]).unwrap_or_else(|| match (a, b) { (Out::Text(a), Out::Text(b)) => Out::Text(a + &b), _ => unreachable!() })
}
fn round15(n: f64) -> f64 { format!("{n:.14e}").parse().unwrap() }
fn compare(how: How, a: &Out, b: &Out) -> Out {
    use std::cmp::Ordering::*;
    if let Some(p) = first_stuck(&[a, b]) { return p }
    if matches!(a, Out::List { .. }) || matches!(b, Out::List { .. }) { return trouble(ProblemCode::Group, "") }
    if how == How::Contains {
        return match (text(a), text(b)) { (Out::Text(a), Out::Text(b)) => Out::YesNo(a.to_lowercase().contains(&b.to_lowercase())), _ => unreachable!() };
    }
    let like = |x: &Out, y: &Out| match (x, y) {
        (Out::Blank, Out::Text(_)) => Out::Text(String::new()),
        (Out::Blank, Out::YesNo(_)) => Out::YesNo(false),
        (Out::Blank, _) => Out::Number(0.0),
        (Out::Text(_), Out::YesNo(_)) => match yes_no(x) { Out::Problem(_) => x.clone(), v => v },
        _ => x.clone(),
    };
    let (a, b) = (like(a, b), like(b, a));
    let rank = |v: &Out| match v { Out::Number(_) | Out::Date(_) => 0, Out::Text(_) => 1, _ => 2 };
    let order = match (&a, &b) {
        (Out::Number(x) | Out::Date(x), Out::Number(y) | Out::Date(y)) => round15(*x).total_cmp(&round15(*y)),
        (Out::Text(x), Out::Text(y)) => x.to_lowercase().cmp(&y.to_lowercase()),
        (Out::YesNo(x), Out::YesNo(y)) => x.cmp(y),
        _ => rank(&a).cmp(&rank(&b)),
    };
    Out::YesNo(match how { How::Same => order == Equal, How::Differs => order != Equal, How::Less => order == Less, How::More => order == Greater, How::AtMost => order != Greater, _ => order != Less })
}
fn power(a: f64, b: f64) -> Out { if a == 0.0 && b == 0.0 { trouble(ProblemCode::Number, "") } else { finite(a.powf(b)) } }

/// Functions that show whether inputs arrive whole.
fn library(func: u16, args: &[Option<Out>], only: Option<&Out>) -> Out {
    match func {
        0 => {
            let (mut sum, mut bad) = (0.0, None);
            let keep: Option<Vec<bool>> = only.map(|o| match o { Out::List { items, .. } => items.iter().map(|v| yes_no(v) == Out::YesNo(true)).collect(), v => vec![yes_no(v) == Out::YesNo(true)] });
            for a in args.iter().flatten() {
                let one = [a.clone()];
                let items = if let Out::List { items, .. } = a { &items[..] } else { &one };
                for (i, v) in items.iter().enumerate() {
                    if keep.as_ref().is_some_and(|k| !k.get(i).copied().unwrap_or(true)) { continue }
                    match v { Out::Number(n) | Out::Date(n) => sum += n, v if stuck(v) => { bad.get_or_insert(v.clone()); } _ => {} }
                }
            }
            bad.unwrap_or_else(|| finite(sum))
        }
        1 => Out::Text(format!("{args:?} {only:?}")),
        2 => args[0].clone().unwrap_or(Out::Blank),
        3 => trouble(ProblemCode::Input, "FAKE"),
        4 => Out::List { rows: 1, cols: 2, items: vec![args[0].clone().filter(|v| !matches!(v, Out::List { .. })).unwrap_or(Out::Blank), Out::Text("é".into())] },
        5 => Out::Waiting,
        6 => Out::Date(args.len() as f64),
        _ => trouble(ProblemCode::None, ""),
    }
}
const FUNCS: u64 = 8;

// The direct evaluator

struct Env<'a> { list: &'a dyn Fn(&Step) -> Out, cell: &'a dyn Fn(&Step) -> Out }
fn value(v: &Value) -> Out {
    match v {
        Value::Blank {} => Out::Blank,
        Value::Number { v } => Out::Number(*v),
        Value::Text { v } => Out::Text(v.clone()),
        Value::Bool { v } => Out::YesNo(*v),
        Value::Date { v } => Out::Date(*v),
        Value::Problem { code, parts, .. } => Out::Problem(Trouble { code: *code, parts: parts.clone().unwrap_or_default(), from: None }),
        Value::Waiting {} => Out::Waiting,
        Value::List { rows, cols, v } => Out::List { rows: *rows, cols: *cols, items: v.iter().map(value).collect() },
    }
}
fn eval(steps: &Steps, env: &Env) -> Out {
    let mut vals: Vec<Out> = vec![];
    for s in steps {
        // Whether step `i`, before it became a number, was a date.
        fn dated(steps: &Steps, vals: &[Out], i: usize) -> bool { if let Step::Num(x) = steps[i] { dated(steps, vals, x) } else { matches!(vals[i], Out::Date(_)) } }
        let math = |a: usize, b: usize, f: &dyn Fn(f64, f64) -> Out| {
            let (x, y) = (number(&vals[a]), number(&vals[b]));
            first_stuck(&[&x, &y]).unwrap_or_else(|| match (x, y) { (Out::Number(x), Out::Number(y)) => f(x, y), _ => unreachable!() })
        };
        let mark = |v: Out, d: bool| match v { Out::Number(n) if d => Out::Date(n), v => v };
        let d = |i| dated(steps, &vals, i);
        let v = match s {
            Step::Const(v) => value(v),
            Step::Cell(_) | Step::Row { .. } => (env.cell)(s),
            Step::Area(..) | Step::Column { .. } | Step::Each { .. } => (env.list)(s),
            Step::Num(a) => number(&vals[*a]),
            Step::YesNo(a) => yes_no(&vals[*a]),
            Step::Text(a) => text(&vals[*a]),
            Step::Date(a) => date(&vals[*a]),
            Step::Add(a, b) => mark(math(*a, *b, &|x, y| finite(x + y)), d(*a) != d(*b)),
            Step::Sub(a, b) => mark(math(*a, *b, &|x, y| finite(x - y)), d(*a) && !d(*b)),
            Step::Mul(a, b) => math(*a, *b, &|x, y| finite(x * y)),
            Step::Div(a, b) => math(*a, *b, &|x, y| if y == 0.0 { trouble(ProblemCode::Div0, "") } else { finite(x / y) }),
            Step::Pow(a, b) => math(*a, *b, &power),
            Step::Neg(a) => match number(&vals[*a]) { Out::Number(n) => finite(-n), v => v },
            Step::ToDate(a) => mark(number(&vals[*a]), true),
            Step::Join(a, b) => join(&vals[*a], &vals[*b]),
            Step::Cmp(how, a, b) => compare(*how, &vals[*a], &vals[*b]),
            Step::Not(a) => match yes_no(&vals[*a]) { Out::YesNo(b) => Out::YesNo(!b), v => v },
            Step::Pick { test, yes, no } => match yes_no(&vals[*test]) { Out::YesNo(b) => eval(if b { yes } else { no }, env), v => v },
            Step::Catch { attempt, other, only_none } => match eval(attempt, env) {
                Out::Problem(t) if !only_none || t.code == ProblemCode::None => eval(other, env),
                v => v,
            },
            Step::Lib { func, args, only } => {
                let args: Vec<Option<Out>> = args.iter().map(|&a| (a != EMPTY).then(|| vals[a].clone())).collect();
                library(*func, &args, only.map(|o| &vals[o]))
            }
            Step::IsProblem(a) => match &vals[*a] { Out::Waiting => Out::Waiting, v => Out::YesNo(matches!(v, Out::Problem(_))) },
        };
        vals.push(v);
    }
    vals.pop().unwrap()
}

// Running compiled code on a store's own memory

const PLACE: (u16, u32) = (3, 700); // sheet and column the formulas are in
struct Bench { ctx: wasmi::Store<*mut Store>, linker: Linker<*mut Store>, fuel: Global, store: *mut Store, columns: Vec<Column>, out: Column }
type Kernel = wasmi::TypedFunc<(i32, i32), i32>;

fn host(caller: Caller<*mut Store>, place: u32, args: i32, count: i32, answer: i32) {
    // SAFETY: one thread, and the compiled code that called holds no Rust reference.
    let store = unsafe { &mut **caller.data() };
    let (args, count) = (args as u32, count as u32);
    let n = count & (ONLY - 1);
    let result = {
        let r = Reader::new(store);
        let slot = |i: u32| r.slot(args + 16 * i).map(out);
        let a = |i| slot(i).expect("helpers have no empty inputs");
        let num = |i| match a(i) { Out::Number(n) => n, v => panic!("power was given {v:?}") };
        let fixed = |want| assert_eq!(count, want);
        match place.checked_sub(HELPERS) {
            None => { let v: Vec<_> = (0..n).map(slot).collect(); let only = (count >= ONLY).then(|| a(n)); library(place as u16, &v, only.as_ref()) }
            Some(0) => { fixed(1); number(&a(0)) }
            Some(1) => { fixed(1); yes_no(&a(0)) }
            Some(2) => { fixed(1); text(&a(0)) }
            Some(3) => { fixed(1); date(&a(0)) }
            Some(4) => { fixed(2); join(&a(0), &a(1)) }
            Some(5) => {
                fixed(3);
                let how = [How::Same, How::Differs, How::Less, How::More, How::AtMost, How::AtLeast, How::Contains][num(2) as usize];
                compare(how, &a(0), &a(1))
            }
            Some(_) => { fixed(2); power(num(0), num(1)) }
        }
    };
    store.answer(answer as u32, &result);
}

impl Bench {
    fn new() -> Bench {
        let store = Box::into_raw(Box::new(Store::with_fold(|s| s.to_lowercase())));
        // SAFETY: made just now, and never freed: the runner keeps its memory for good.
        let st = unsafe { &mut *store };
        // Enough for these tests. The runner clears what it is lent, so what is there already is put back.
        let (base, size) = (st.whole().0, 64 << 20);
        let begun = unsafe { std::slice::from_raw_parts(base, 1 << 20) }.to_vec();
        let engine = Engine::default();
        let mut ctx = wasmi::Store::new(&engine, store);
        let memory = Memory::new_static(&mut ctx, MemoryType::new((size >> 16) as u32, None), unsafe { std::slice::from_raw_parts_mut(base, size) }).unwrap();
        unsafe { base.copy_from_nonoverlapping(begun.as_ptr(), begun.len()) };
        let table = Table::new(&mut ctx, TableType::new(RefType::Func, HELPERS + 7, None), Ref::Func(Nullable::Null)).unwrap();
        for place in (0..FUNCS as u32).chain(HELPERS..HELPERS + 7) {
            let f = Func::wrap(&mut ctx, move |c: Caller<*mut Store>, args: i32, count: i32, answer: i32| host(c, place, args, count, answer));
            table.set(&mut ctx, place as u64, Ref::Func(Nullable::Val(f))).unwrap();
        }
        let fuel = Global::new(&mut ctx, Val::I32(i32::MAX), Mutability::Var);
        let mut linker = Linker::new(&engine);
        for (name, e) in [("memory", Extern::Memory(memory)), ("lib", Extern::Table(table)), ("fuel", Extern::Global(fuel))] { linker.define("g", name, e).unwrap(); }
        let columns = (0..COLUMNS).map(|_| st.column()).collect();
        let out = st.column();
        Bench { ctx, linker, fuel, store, columns, out }
    }
    // SAFETY: it is never freed, and each test uses it from one thread, one step at a time.
    fn store(&self) -> &'static mut Store { unsafe { &mut *self.store } }
    fn load(&mut self, bytes: &[u8]) -> Instance {
        wasmparser::validate(bytes).expect("a valid module");
        let module = Module::new(self.linker.engine(), bytes).unwrap();
        self.linker.instantiate_and_start(&mut self.ctx, &module).unwrap()
    }
    fn kernel(&self, i: &Instance, k: usize) -> Kernel { i.get_typed_func(&self.ctx, &format!("k{k}")).unwrap() }
    fn column(&self, s: &Step) -> Column {
        match s {
            Step::Row { col } => self.columns[*col as usize],
            Step::Cell(c) => self.columns[match c.col { Axis::By(d) => d as usize, Axis::At(c) => c as usize }],
            _ => unreachable!(),
        }
    }
    fn row(s: &Step, row: u32) -> u32 { match s { Step::Cell(CellAt { row: Axis::At(r), .. }) => *r, Step::Cell(CellAt { row: Axis::By(d), .. }) => row.wrapping_add_signed(*d), _ => row } }
    fn list(&self, s: &Step) -> u32 {
        match s {
            Step::Column { col, .. } => self.store().cells(&[self.columns[*col as usize]], 1000, 60),
            Step::Area(..) => self.store().cells(&self.columns[..2], 1020, 8),
            _ => self.store().items(2, 1, &[Out::Number(1.5), Out::Text("x".into())]),
        }
    }
    /// Fills rows, splitting the work as the contract asks: every input and the output stay inside a chunk.
    fn run(&mut self, k: &Kernel, steps: &Steps, first: u32, n: u32) {
        let (sh, f) = (shape(steps), frame(steps));
        let st = self.store();
        let at = st.alloc(f.bytes);
        let mut slots = vec![];
        let sources: Vec<(Option<Step>, Option<u32>, bool)> = sh.inputs.iter().map(|i| {
            let mut slot = |fill: &dyn Fn(&mut Store, u32)| { let s = st.alloc(16); fill(self.store(), s); slots.push(s); Some(s) };
            match &i.source {
                Source::Cell(c) => (Some(Step::Cell(*c)), None, i.fixed),
                Source::Row { col } => (Some(Step::Row { col: *col }), None, i.fixed),
                Source::Const(v) => (None, slot(&|st, s| st.constant(s, &value(v))), i.fixed),
                Source::List(l) => { let h = self.list(l); (None, slot(&|st, s| st.write_list(s, h)), i.fixed) }
            }
        }).collect();
        let (mut row, end) = (first, first + n);
        while row < end {
            let left = |r: u32| CHUNK_ROWS - r % CHUNK_ROWS;
            let mut n = (end - row).min(left(row));
            for (s, _, fixed) in &sources { if let (Some(s), false) = (s, fixed) { n = n.min(left(Self::row(s, row))) } }
            let output = st.output(self.out, row, n);
            let inputs: Vec<(Place, bool)> = sources.iter().map(|(s, slot, fixed)| (match s { Some(s) => st.input(self.column(s), Self::row(s, row)), None => Place::slot(slot.unwrap()) }, *fixed)).collect();
            f.fill(st, at, (PLACE.0, row, PLACE.1), output, inputs);
            assert_eq!(k.call(&mut self.ctx, (at as i32, n as i32)).unwrap(), 0);
            row += n;
        }
        for s in slots { st.forget(s); st.free(s, 16) }
        st.free(at, f.bytes);
    }
    fn expect(&self, steps: &Steps, row: u32, what: Use) -> Out {
        let list = |s: &Step| { let slot = self.store().alloc(16); self.store().write_list(slot, self.list(s)); let v = self.store().value(Place::slot(slot)); self.store().free(slot, 16); v };
        let v = eval(steps, &Env { list: &list, cell: &|s| self.store().get(self.column(s), Self::row(s, row)) });
        match v {
            Out::Blank if what == Use::Cell => Out::Number(0.0),
            Out::Problem(t) if what == Use::Cell && t.from.is_none() => Out::Problem(Trouble { from: Some((PLACE.0, row, PLACE.1)), ..t }),
            v => v,
        }
    }
    fn check(&mut self, k: &Kernel, steps: &Steps, first: u32, n: u32, what: Use) {
        self.run(k, steps, first, n);
        for row in first..first + n {
            let (got, want) = (self.store().get(self.out, row), self.expect(steps, row, what));
            assert!(same(&got, &want), "row {row}\n got {got:?}\nwant {want:?}\nsteps {steps:?}");
            assert_ne!(self.store().tag(self.out, row), tag::TEXT, "compiled code only writes loose text");
        }
        self.store().end();
    }
    /// One list of steps, from the first row on.
    fn answers(&mut self, steps: Steps, n: u32) -> Vec<Out> {
        let i = self.load(&compile(&[&steps]));
        let k = self.kernel(&i, 0);
        self.check(&k, &steps, 0, n, Use::Cell);
        (0..n).map(|r| self.store().get(self.out, r)).collect()
    }
}
/// Equal, down to the sign of a zero.
fn same(a: &Out, b: &Out) -> bool {
    match (a, b) {
        (Out::Number(x), Out::Number(y)) | (Out::Date(x), Out::Date(y)) => x.to_bits() == y.to_bits(),
        (Out::List { rows, cols, items }, Out::List { rows: r, cols: c, items: i }) => rows == r && cols == c && items.len() == i.len() && items.iter().zip(i).all(|(a, b)| same(a, b)),
        _ => a == b,
    }
}

// Random steps and cells

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; self.0.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 16 }
    fn below(&mut self, n: u64) -> u64 { self.next() % n }
    fn of<T: Copy>(&mut self, all: &[T]) -> T { all[self.below(all.len() as u64) as usize] }
}
const COLUMNS: usize = 7;
const ROWS: u32 = 3 * CHUNK_ROWS;
const NUMBERS: [f64; 22] = [0.0, 1.0, 2.0, -1.0, 0.5, 10.0, -7.25, 0.1 + 0.2, 0.3, 0.1, 1e308, -1e308, 1e-308, 5e-324, 1.0 + 1e-14, 1.0 + 4e-15, 1.0 + 5e-15, 123456789012345.6, 123456789012345.7, 1e15, 46384.0, 3.0];
const TEXTS: [&str; 10] = ["", "a", "A", "Tea", "TEA", "12", "yes", "NO", "Étude", "étude"];
fn any(r: &mut Rng, kind: u64) -> Out {
    match kind {
        0 => Out::Blank,
        1 => Out::Number(r.of(&NUMBERS)),
        2 => Out::YesNo(r.below(2) == 1),
        3 => Out::Date(r.of(&[46384.0, 1.0, 0.0, 46384.5])),
        4 | 5 => Out::Text(r.of(&TEXTS).into()),
        6 => Out::Problem(Trouble { code: r.of(&problem::CODES), parts: if r.below(2) == 0 { vec![] } else { vec![r.of(&TEXTS).into()] }, from: Some((r.below(9) as u16, r.below(1 << 20) as u32, r.below(1 << 14) as u32)) }),
        _ => Out::Waiting,
    }
}
fn fill(b: &Bench, r: &mut Rng) {
    for c in 0..COLUMNS {
        // The last column stays blank, all in the shared chunk.
        for row in 0..if c == COLUMNS - 1 { 0 } else { ROWS } {
            let kind = match c { 0 => r.below(8), 1 | 2 => if r.below(20) == 0 { r.below(8) } else { 1 }, 3 => 4 + r.below(2), 4 => r.of(&[2, 2, 2, 0, 1]), _ => r.of(&[3, 3, 3, 1, 0]) };
            let v = any(r, kind);
            if kind == 5 { b.store().set_answer(b.columns[c], row, &v) } else { b.store().set(b.columns[c], row, &v) }
        }
    }
}
fn constant(r: &mut Rng) -> Step {
    let kind = r.of(&[0, 1, 1, 1, 1, 2, 3, 4, 4, 4, 6, 7]);
    Step::Const(match any(r, kind) {
        Out::Blank => Value::Blank {},
        Out::Number(v) => Value::Number { v },
        Out::YesNo(v) => Value::Bool { v },
        Out::Date(v) => Value::Date { v },
        Out::Text(v) => Value::Text { v },
        Out::Problem(t) => Value::Problem { code: t.code, from: None, parts: (!t.parts.is_empty()).then_some(t.parts) },
        _ => Value::Waiting {},
    })
}
fn random_steps(r: &mut Rng, depth: u32) -> Steps {
    let n = 1 + r.below(if depth == 0 { 9 } else { 4 }) as usize;
    let (mut steps, mut lists): (Steps, Vec<usize>) = (vec![], vec![]);
    for i in 0..n {
        // Mostly values that aren't lists, and rather the latest.
        let pick = |r: &mut Rng| { let back = if r.below(2) == 0 { 1 + r.below(2.min(i as u64)) } else { 1 + r.below(i as u64) } as usize; let a = i - back; if lists.contains(&a) && r.below(8) > 0 { (0..i).find(|x| !lists.contains(x)).unwrap_or(a) } else { a } };
        let kind = if i == 0 { r.below(4) } else { r.below(26) };
        let cell = |r: &mut Rng| {
            let col = r.below(COLUMNS as u64) as u32;
            if r.below(3) == 0 { return Step::Row { col } }
            let row = match r.below(5) { 0 => Axis::At(r.of(&[0, 5, 1023, 1024, 2047])), 1 => Axis::By(r.below(3) as i32 - 1), _ => Axis::By(0) };
            Step::Cell(CellAt { sheet: None, row, col: if r.below(2) == 0 { Axis::By(col as i32) } else { Axis::At(col) } })
        };
        let s = match kind {
            0..=2 => cell(r),
            3 | 4 => constant(r),
            5 => { lists.push(i); r.of(&[0, 1, 2]).pipe(|k| match k { 0 => Step::Column { sheet: 0, col: 1 }, 1 => Step::Area(CellAt { sheet: None, row: Axis::At(1), col: Axis::At(0) }, CellAt { sheet: None, row: Axis::At(9), col: Axis::At(1) }), _ => Step::Each { sheet: 0, steps: vec![Step::Row { col: 1 }] } }) }
            6 => Step::Num(pick(r)),
            7 => Step::YesNo(pick(r)),
            8 => Step::Text(pick(r)),
            9 => Step::Date(pick(r)),
            10 | 11 => Step::Add(pick(r), pick(r)),
            12 => Step::Sub(pick(r), pick(r)),
            13 | 14 => Step::Mul(pick(r), pick(r)),
            15 => Step::Div(pick(r), pick(r)),
            16 => Step::Pow(pick(r), pick(r)),
            17 => Step::Neg(pick(r)),
            18 => Step::ToDate(pick(r)),
            19 => Step::Join(pick(r), pick(r)),
            20 | 21 => Step::Cmp(r.of(&[How::Same, How::Differs, How::Less, How::More, How::AtMost, How::AtLeast, How::Contains]), pick(r), pick(r)),
            22 => if r.below(2) == 0 { Step::Not(pick(r)) } else { Step::IsProblem(pick(r)) },
            23 if depth < 3 => Step::Pick { test: pick(r), yes: random_steps(r, depth + 1), no: random_steps(r, depth + 1) },
            24 if depth < 3 => Step::Catch { attempt: random_steps(r, depth + 1), other: random_steps(r, depth + 1), only_none: r.below(3) == 0 },
            _ => {
                let args = (0..1 + r.below(3)).map(|_| if r.below(6) == 0 { EMPTY } else if !lists.is_empty() && r.below(2) == 0 { lists[0] } else { pick(r) }).collect();
                Step::Lib { func: r.below(FUNCS) as u16, args, only: (r.below(3) == 0).then(|| pick(r)) }
            }
        };
        steps.push(s);
    }
    steps
}
trait Pipe: Sized { fn pipe<T>(self, f: impl FnOnce(Self) -> T) -> T { f(self) } }
impl Pipe for i32 {}

fn c(v: f64) -> Step { Step::Const(Value::Number { v }) }
fn t(v: &str) -> Step { Step::Const(Value::Text { v: v.into() }) }
fn at(col: u32) -> Step { Step::Row { col } }

#[test]
fn random_steps_agree_with_the_evaluator() {
    let mut r = Rng(0x9E37_79B9_7F4A_7C15);
    let mut b = Bench::new();
    fill(&b, &mut r);
    let started = Instant::now();
    let (mut lists, mut rows) = (0, 0);
    while lists < 6000 && started.elapsed().as_secs() < 14 {
        let all: Vec<(Steps, Use)> = (0..60).map(|_| (random_steps(&mut r, 0), if r.below(4) == 0 { Use::List } else { Use::Cell })).collect();
        let i = b.load(&compile_for(&all.iter().map(|(s, u)| (s, *u)).collect::<Vec<_>>()));
        for (j, (steps, what)) in all.iter().enumerate() {
            let k = b.kernel(&i, j);
            let first = if r.below(3) == 0 { 1 + r.below(ROWS as u64 - 80) as u32 } else { r.of(&[1u32, 1000, 1023, 1024, 2040]) };
            let n = 1 + r.below(30) as u32;
            b.check(&k, steps, first, n, *what);
            rows += n;
        }
        lists += all.len();
        if lists % 600 == 0 { let st = b.store(); st.clear(b.out, 0, ROWS); st.tidy(&[]) }
    }
    println!("{lists} random step lists, {rows} rows, all the same as the evaluator");
    assert!(lists >= 2000, "too slow to mean much: {lists}");
}

#[test]
fn every_size_of_call() {
    let mut r = Rng(77);
    let mut b = Bench::new();
    fill(&b, &mut r);
    let steps: Steps = vec![at(1), at(2), Step::Mul(0, 1), c(7.0), Step::Add(2, 3), Step::Catch { attempt: vec![at(0), Step::Num(0)], other: vec![t("?")], only_none: false }, Step::Join(4, 5)];
    let plain: Steps = vec![at(1), at(0), Step::Add(0, 1)];
    let i = b.load(&compile(&[&steps, &plain]));
    for j in 0..2 {
        let (k, s) = (b.kernel(&i, j), if j == 0 { &steps } else { &plain });
        for n in (1..=1024).step_by(31).chain([2, 1023, 1024]) {
            // Whatever is around the output must stay.
            let mark = Out::Number(-99.0);
            for row in [0, n + 1] { b.store().set(b.out, row, &mark) }
            b.check(&k, s, 1, n, Use::Cell);
            for row in [0, n + 1] { assert_eq!(b.store().get(b.out, row), mark, "n {n}") }
        }
        b.check(&k, s, 0, ROWS, Use::Cell);
    }
}

#[test]
fn every_tag_through_every_step() {
    let mut r = Rng(5);
    let mut b = Bench::new();
    // Every pair of kinds, over the values of each.
    let mut row = 0;
    for x in 0..8 { for y in 0..8 { for _ in 0..12 { for (c, k) in [(0, x), (1, y)] {
        let v = any(&mut r, k);
        if k == 5 { b.store().set_answer(b.columns[c], row, &v) } else { b.store().set(b.columns[c], row, &v) }
    } row += 1 } } }
    let mut all: Vec<Steps> = vec![vec![at(0)]];
    for s in [Step::Num(0), Step::YesNo(0), Step::Text(0), Step::Date(0), Step::Neg(0), Step::ToDate(0), Step::Not(0), Step::IsProblem(0)] { all.push(vec![at(0), s]) }
    for f in [Step::Add, Step::Sub, Step::Mul, Step::Div, Step::Pow, Step::Join] {
        all.push(vec![at(0), at(1), f(0, 1)]);
        all.push(vec![at(0), at(1), Step::Num(0), Step::Num(1), f(2, 3)]);
    }
    for how in [How::Same, How::Differs, How::Less, How::More, How::AtMost, How::AtLeast, How::Contains] {
        all.push(vec![at(0), at(1), Step::Cmp(how, 0, 1)]);
        for x in [c(1.0), t("tea"), Step::Const(Value::Bool { v: false }), Step::Const(Value::Blank {})] { all.push(vec![at(0), x, Step::Cmp(how, 0, 1)]) }
    }
    let i = b.load(&compile(&all.iter().collect::<Vec<_>>()));
    for (j, s) in all.iter().enumerate() { let k = b.kernel(&i, j); b.check(&k, s, 0, row, Use::Cell) }
}

#[test]
fn numbers_at_the_edges() {
    let mut b = Bench::new();
    let vals = [0.0, 5.0, 1e308, -5.0];
    for (i, v) in vals.iter().enumerate() { b.store().set(b.columns[0], i as u32, &Out::Number(*v)) }
    let bad = |code, row| Out::Problem(Trouble { code, parts: vec![], from: Some((PLACE.0, row, PLACE.1)) });
    // x / 0
    let got = b.answers(vec![at(0), c(0.0), Step::Div(0, 1)], 4);
    for (i, g) in got.iter().enumerate() { assert_eq!(*g, bad(ProblemCode::Div0, i as u32)) }
    // Minus zero, which === would hide.
    let got = b.answers(vec![at(0), c(0.0), Step::Neg(1), Step::Mul(0, 2), Step::Neg(3)], 4);
    for g in &got { assert!(same(g, &Out::Number(0.0)), "{g:?}") }
    let got = b.answers(vec![at(0), c(-5.0), Step::Mul(0, 1)], 1);
    assert!(same(&got[0], &Out::Number(0.0)));
    // Too big on the way, though the answer would look fine: 1 / (x * 1e10) and x * 1e10 - x * 1e10
    let got = b.answers(vec![at(0), c(1e10), Step::Mul(0, 1), c(1.0), Step::Div(3, 2)], 3);
    assert_eq!(got[2], bad(ProblemCode::Number, 2));
    let got = b.answers(vec![at(0), c(1e10), Step::Mul(0, 1), Step::Sub(2, 2)], 3);
    assert_eq!(got[2], bad(ProblemCode::Number, 2));
    // The left problem wins, also over dividing by zero.
    let got = b.answers(vec![at(0), c(1e10), Step::Mul(0, 1), c(0.0), Step::Div(2, 3)], 3);
    assert_eq!((&got[1], &got[2]), (&bad(ProblemCode::Div0, 1), &bad(ProblemCode::Number, 2)));
    assert_eq!(b.answers(vec![c(0.1), c(0.2), Step::Add(0, 1), c(0.3), Step::Cmp(How::Same, 2, 3)], 1), [Out::YesNo(true)]);
    assert_eq!(b.answers(vec![c(1.0), c(1.00000000000001), Step::Cmp(How::Same, 0, 1)], 1), [Out::YesNo(false)]);
    assert_eq!(b.answers(vec![Step::Const(Value::Blank {})], 1), [Out::Number(0.0)]);
}

#[test]
fn a_column_can_build_on_itself() {
    let mut b = Bench::new();
    // Each row is the one above plus 1, all in one call.
    b.columns[0] = b.out;
    let steps = vec![Step::Cell(CellAt { sheet: None, row: Axis::By(-1), col: Axis::By(0) }), c(1.0), Step::Add(0, 1)];
    let i = b.load(&compile(&[&steps]));
    let k = b.kernel(&i, 0);
    b.store().set(b.out, 0, &Out::Number(1.0));
    b.run(&k, &steps, 1, 2999);
    assert_eq!(b.store().get(b.out, 2999), Out::Number(3000.0));
}

#[test]
fn fuel_runs_out() {
    let mut b = Bench::new();
    let steps = vec![c(1.0), at(0), Step::Add(0, 1)];
    let (f, i) = (frame(&steps), b.load(&compile(&[&steps])));
    let k = b.kernel(&i, 0);
    let st = b.store();
    let (at, slot) = (st.alloc(f.bytes), st.alloc(16));
    st.constant(slot, &Out::Number(1.0));
    let (output, input) = (st.output(b.out, 0, 10), st.input(b.columns[0], 0));
    f.fill(st, at, (0, 0, 0), output, [(Place::slot(slot), true), (input, false)]);
    for (fuel, done, left) in [(0, 1, 0), (-3, 1, -3), (2, 0, 1), (1, 0, 0), (0, 1, 0)] {
        st.clear(b.out, 1, 10);
        st.set(b.out, 0, &Out::YesNo(true));
        b.fuel.set(&mut b.ctx, Val::I32(fuel)).unwrap();
        assert_eq!(k.call(&mut b.ctx, (at as i32, 10)).unwrap(), done);
        assert!(matches!(b.fuel.get(&b.ctx), Val::I32(l) if l == left));
        assert_eq!(st.get(b.out, 0), if done == 0 { Out::Number(1.0) } else { Out::YesNo(true) });
    }
}

#[test]
fn shapes_share_kernels() {
    let f = |x: f64, y: Step| vec![at(0), c(x), Step::Mul(0, 1), y, Step::Pick { test: 2, yes: vec![c(x)], no: vec![t("a")] }];
    let (a, b) = (f(2.0, c(9.0)), f(3.0, c(3.0)));
    assert_eq!(shape(&a).key, shape(&b).key);
    assert_eq!(compile(&[&a]), compile(&[&b]));
    assert_ne!(shape(&a).key, shape(&f(2.0, t("b"))).key);
    let s = shape(&vec![at(4), c(1.0), at(4), c(1.0), Step::Cell(CellAt { sheet: Some(2), row: Axis::At(3), col: Axis::By(1) }), Step::Column { sheet: 1, col: 5 }]);
    let kinds: Vec<(bool, bool)> = s.inputs.iter().map(|i| (matches!(i.source, Source::Const(_)), i.fixed)).collect();
    assert_eq!(kinds, [(false, false), (true, true), (true, true), (false, true), (false, true)]);
    // Two lists that differ only inside must not look like one list used twice.
    let each = |v| Step::Each { sheet: 0, steps: vec![at(0), c(v), Step::Cmp(How::More, 0, 1)] };
    let pair = |x, y| vec![each(x), each(y), Step::Lib { func: 0, args: vec![0, 1], only: None }];
    assert_ne!(shape(&pair(1.0, 1.0)).key, shape(&pair(1.0, 2.0)).key);
}

#[test]
fn many_shapes_quickly() {
    // As the spike: `if b > n.5 then a * b * 0.n else a * b + n`, but each with a different path of steps.
    let ops = [Step::Add as fn(usize, usize) -> Step, Step::Sub, Step::Mul, Step::Div];
    let how = [How::Less, How::More, How::AtMost, How::AtLeast, How::Same];
    let all: Vec<Steps> = (0..1000usize).map(|i| {
        let (o, p, q) = (ops[i % 4], ops[i / 4 % 4], ops[i / 16 % 4]);
        vec![at(1), c(10.0), Step::Cmp(how[i / 64 % 5], 0, 1), Step::Pick { test: 2, yes: vec![at(0), at(1), o(0, 1), c(0.9), p(2, 3)], no: vec![at(0), at((i / 320) as u32), q(0, 1)] }]
    }).collect();
    let keys: std::collections::HashSet<String> = all.iter().map(|s| shape(s).key).collect();
    assert_eq!(keys.len(), 1000);
    let refs: Vec<&Steps> = all.iter().collect();
    let mut times: Vec<f64> = (0..5).map(|_| { let t = Instant::now(); std::hint::black_box(compile(&refs)); t.elapsed().as_secs_f64() * 1000.0 }).collect();
    times.sort_by(f64::total_cmp);
    let bytes = compile(&refs);
    wasmparser::validate(&bytes).unwrap();
    println!("1,000 different shapes: {:.2} ms (median), {} bytes; one alone: {} bytes", times[2], bytes.len(), compile(&refs[..1]).len());
}

#[test]
fn long_chains_dont_run_out_of_stack() {
    // As deep as 8,192 characters allow: `a otherwise a otherwise …` nests to the left.
    let mut steps: Steps = vec![at(0)];
    for _ in 0..680 { steps = vec![Step::Catch { attempt: steps, other: vec![at(1)], only_none: false }] }
    let mut sum: Steps = vec![at(0)];
    for i in 0..4000 { sum.push(c(i as f64)); let n = sum.len(); sum.push(Step::Add(n - 2, n - 1)) }
    wasmparser::validate(&compile(&[&steps, &sum])).unwrap();
}

// Memory

#[test]
fn layout_is_as_the_contract_says() {
    let mut st = Store::new();
    let (col, other) = (st.column(), st.column());
    st.set(col, 1026, &Out::Number(2.5));
    let p = st.input(col, 1026);
    let chunk = st.read_u32(col.0 + 4);
    assert_eq!((chunk % 8, p.tags, p.pays), (0, chunk + 2, chunk + 1024 + 16));
    assert_eq!((st.read_u32(p.pays), st.read_u32(p.pays + 4)), (0, 0x4004_0000));
    assert_eq!((st.read_u32(col.0), st.input(col, 5)), (st.read_u32(col.0 + 8), st.input(other, 5)), "blank chunks are one and the same");
    let div0 = Trouble { code: ProblemCode::Div0, parts: vec![], from: Some((0, 5, 2)) };
    st.set(col, 0, &Out::Problem(div0));
    let p = st.input(col, 0);
    assert_eq!((st.read_u32(p.pays), st.read_u32(p.pays + 4)), (0x4002_0000, 0x0000_0001), "C3 section 3");
    assert_eq!(problem::stamp(problem::here(ProblemCode::Div0), 0, 5, 2), 0x1_4002_0000);
    for (i, c) in problem::CODES.iter().enumerate() { assert_eq!(*c as usize, i) }
    st.clear(col, 0, 2048);
    assert_eq!(st.read_u32(col.0), st.read_u32(col.0 + 8));
}

#[test]
fn strings_are_counted_and_folded() {
    let mut st = Store::with_fold(|s| s.to_lowercase());
    let col = st.column();
    for (row, s) in ["Tea", "TEA", "tea", "Tea", "", "Étude"].iter().enumerate() { st.set(col, row as u32, &Out::Text(s.to_string())) }
    let (a, b, e) = (st.intern("Tea"), st.intern("TEA"), st.intern("Étude"));
    assert_eq!((st.folded(a), st.folded(b)), (st.intern("tea"), st.intern("tea")));
    assert_eq!((st.uses(a), st.uses(b), st.intern("")), (2, 1, 0));
    let f = st.folded(e);
    assert_eq!(st.string(f), "étude");
    assert_eq!(st.strings(), 6);
    st.set(col, 0, &Out::Number(1.0));
    st.clear(col, 1, 10);
    st.tidy(&[]);
    assert_eq!(st.strings(), 1, "only the empty string is left");
    // Growing moves the table, and ids are used again.
    let ids: Vec<u32> = (0..5000).map(|i| { let id = st.intern(&format!("Item {i}")); st.keep(id); id }).collect();
    for (i, id) in ids.iter().enumerate() { assert_eq!(st.string(*id), format!("Item {i}")); assert_eq!(st.intern(&format!("Item {i}")), *id) }
    for id in ids { st.release(id) }
    st.tidy(&[]);
    assert_eq!(st.strings(), 1);
}

#[test]
fn tidying_keeps_what_is_used() {
    let mut b = Bench::new();
    let st = b.store();
    let slot = st.alloc(16);
    let gone = Out::Problem(Trouble { code: ProblemCode::Name, parts: vec!["price".into()], from: Some((1, 2, 3)) });
    st.constant(slot, &gone);
    for row in 0..2000 { st.set(b.columns[0], row, &Out::Text(format!("Name {row}"))) }
    // Passing text on points at the table's bytes. Then the text it came from goes.
    let got = b.answers(vec![at(0)], 1024);
    st.clear(b.columns[0], 0, 2000);
    st.set(b.columns[1], 0, &Out::Problem(Trouble { code: ProblemCode::Name, parts: vec!["gone soon".into()], from: None }));
    st.clear(b.columns[1], 0, 1);
    st.tidy(&[slot]);
    for i in 0..3000 { st.set(b.columns[2], i, &Out::Text(format!("Other {i}"))) }
    st.set(b.columns[1], 0, &Out::Problem(Trouble { code: ProblemCode::Name, parts: vec!["other".into()], from: None }));
    for (row, g) in got.iter().enumerate() { assert_eq!(st.get(b.out, row as u32), *g) }
    assert_eq!(st.value(Place::slot(slot)), gone);
}

#[test]
fn lists_read_the_same_both_ways() {
    let mut r = Rng(11);
    let b = Bench::new();
    fill(&b, &mut r);
    let st = b.store();
    let header = st.cells(&[b.columns[0], b.columns[6], b.columns[3]], 1000, 1100);
    let nested = Out::List { rows: 2, cols: 2, items: vec![Out::Number(1.0), Out::Text("é".into()), trouble(ProblemCode::None, "x"), Out::Blank] };
    let slot = st.alloc(16);
    for (h, size) in [(header, (1100, 3)), { st.answer(slot, &nested); (st.read_u32(slot + 8), (2, 2)) }] {
        let l = gridlet_core::store::List::new(b.store(), h);
        assert_eq!(l.size(), size);
        let mut all = vec![];
        l.each(&mut |v| all.push(out(v)));
        assert_eq!(all.len() as u32, size.0 * size.1);
        for (i, v) in all.iter().enumerate() { assert_eq!(out(l.get(i as u32 / size.1, i as u32 % size.1)), *v) }
        if h == header { for row in 0..1100 { assert_eq!(all[row * 3 + 2], b.store().get(b.columns[3], 1000 + row as u32)) } }
    }
    let r = Reader::new(b.store());
    assert!(matches!(r.slot(slot), Some(V::List(_))));
    assert_eq!(b.store().value(Place::slot(slot)), nested);
    b.store().write_empty(slot);
    assert!(Reader::new(b.store()).slot(slot).is_none());
}

#[test]
fn rows_can_be_put_in_another_order() {
    let mut r = Rng(3);
    let b = Bench::new();
    fill(&b, &mut r);
    let (st, col) = (b.store(), b.columns[0]);
    let before: Vec<Out> = (0..ROWS).map(|i| st.get(col, i)).collect();
    // Delete rows 10 to 19, then turn everything after round.
    st.reorder(col, 10, ROWS - 10, &mut |i| (i + 20 < ROWS).then_some(i + 20));
    st.reorder(col, 0, ROWS, &mut |i| Some(ROWS - 1 - i));
    st.tidy(&[]);
    for i in 0..ROWS {
        let old = ROWS - 1 - i;
        let want = if old < 10 { before[old as usize].clone() } else if old + 10 < ROWS { before[old as usize + 10].clone() } else { Out::Blank };
        assert_eq!(st.get(col, i), want);
    }
}
