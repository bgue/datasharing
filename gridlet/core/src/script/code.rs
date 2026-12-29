//! Script steps to WebAssembly: C2 section 7. Expressions are packet D's code, which finds a variable's slot in the frame
//! just as it finds a cell.
//!
//! **A function is `f(frame, base) -> status`**, exported as `k0`, `k1`, … in the plan's order. The place to go on is in its
//! frame, so calling it again after a pause continues it. It begins with a jump table over the states where it can be
//! resumed. Code follows in the order of the steps, each such place, and each label, being the end of a WebAssembly
//! block, so that jumping forwards is one branch. Jumping back goes through the table, except in a loop in which nothing
//! can pause or call: that stays a WebAssembly loop, which can only be left for fuel at its head.
//!
//! **After its variables a frame also holds** the address of the string table's home, and room for library calls.
//!
//! **`base`** is the address of what a run shares: the slots in `BASE`, then the plan's constants, a slot each.
use super::steps::{self, Arg, Catch, Do, Func, Label, H, Op, Place, Plan, Turn, Var};
use super::{own, places as help, ROW};
use crate::c1::Value;
use crate::codegen::emit::{self, own as shared, Gen, Tags, COUNTS, KERNEL, LIBRARY, STUCK};
use crate::codegen::{lower::lower, Source, Use};
use crate::ir::Steps;
use crate::store::tag;
use crate::maps::{HashMap, HashSet};
use wasm_encoder::{
    BlockType, CodeSection, EntityType, ExportKind, ExportSection, Function, FunctionSection, GlobalType, Ieee64, ImportSection, InstructionSink, MemoryType,
    Module, RefType, TableType, TypeSection, ValType,
};
use ValType::{F64, I32};

/// What a function gives back. 0 and 1 are as for kernels.
pub mod status { pub const DONE: i32 = 0; pub const FUEL: i32 = 1; pub const PAUSED: i32 = 2; pub const FAILED: i32 = 3; pub const STOPPED: i32 = 4; }
/// Slots at `base`, before the constants.
pub mod base {
    pub const ANSWER: u32 = 0;
    /// What a function gives, or the problem being reported.
    pub const RESULT: u32 = 16;
    /// How much fuel the last helper used, u32.
    pub const COST: u32 = 32;
    /// Not 0 after a helper that failed, u32. It has kept the sentence.
    pub const WRONG: u32 = 36;
    /// A yes or no from a helper, u32.
    pub const FLAG: u32 = 40;
    pub const CONSTS: u32 = 48;
}
/// Frames inside each other.
const DEEPEST: i32 = 150;

const TRIP: u32 = emit::OWN;
const KEEP: u32 = TRIP + 1;
const FIRST: u32 = KEEP + 1;
const TRIP_TYPE: u32 = KERNEL + 1;
const KEEP_TYPE: u32 = TRIP_TYPE + 1;

#[derive(Clone, Copy, Debug)]
pub struct Layout { pub vars: u32, pub strings: u32, pub work: u32, pub size: u32 }
impl Layout {
    fn new(f: &Func) -> Layout {
        let vars = 16 + 8 * f.tries;
        let strings = vars + 16 * f.vars;
        // The answer and three inputs do for every helper; library functions may need more.
        let slots = f.ops.iter().map(|d| match &d.op { Op::Set { steps, .. } | Op::Unless { steps, .. } => lower(steps).slots, _ => 4 }).max().unwrap_or(4) as u32;
        Layout { vars, strings, work: strings + 8, size: (strings + 8 + 16 * slots).next_multiple_of(16) }
    }
    pub fn var(&self, v: Var) -> u32 { self.vars + 16 * v }
}

pub fn module(plan: &mut Plan) -> (Vec<u8>, Vec<Layout>) {
    let mut consts = Consts::new(plan);
    let layouts: Vec<Layout> = plan.funcs.iter().map(Layout::new).collect();
    let (mut types, mut imports, mut functions, mut exports, mut code) = (TypeSection::new(), ImportSection::new(), FunctionSection::new(), ExportSection::new(), CodeSection::new());
    // The same as in packet D's modules, whose shared functions come first here too.
    types.ty().function([I32; 3], []);
    types.ty().function([I32, I32, I32, F64], [I32, F64]);
    types.ty().function([I32, I32, I32, I32, F64, I32, F64], [I32, F64]);
    types.ty().function([I32, F64, F64], [I32]);
    types.ty().function([I32, I32, F64, F64], [I32]);
    types.ty().function([I32, I32, I32, I32, F64, I32, F64], [I32, F64]);
    types.ty().function([I32, I32, I32, F64, I32, F64], [I32, F64]);
    types.ty().function([I32, I32, I32, I32, F64], []);
    types.ty().function([I32, I32], [I32]);
    types.ty().function([I32, I32, I32, I32, F64], []);
    types.ty().function([I32, I32, I32, I32, F64], []);
    imports.import("g", "memory", EntityType::Memory(MemoryType { minimum: 1, maximum: None, memory64: false, shared: false, page_size_log2: None }));
    imports.import("g", "fuel", EntityType::Global(GlobalType { val_type: I32, mutable: true, shared: false }));
    imports.import("g", "lib", EntityType::Table(TableType { element_type: RefType::FUNCREF, table64: false, minimum: 0, maximum: None, shared: false }));
    for f in shared() { functions.function(functions.len() + 1); code.function(&f); }
    functions.function(TRIP_TYPE).function(KEEP_TYPE);
    code.function(&trip()).function(&keep());
    for (i, f) in plan.funcs.iter().enumerate() {
        functions.function(KERNEL);
        exports.export(&format!("k{i}"), ExportKind::Func, FIRST + i as u32);
        code.function(&Coder::new(f, layouts[i], &layouts, &mut consts).function());
    }
    plan.consts = consts.list;
    let mut m = Module::new();
    m.section(&types).section(&imports).section(&functions).section(&exports).section(&code);
    (m.finish(), layouts)
}

/// Two values with the same text are the same.
fn key(v: &Value) -> String { String::from_utf8(crate::json::written(v)).unwrap_or_default() }
struct Consts { list: Vec<Value>, find: HashMap<String, u32> }
impl Consts {
    fn new(plan: &Plan) -> Consts { Consts { list: plan.consts.clone(), find: plan.consts.iter().enumerate().map(|(i, v)| (key(v), i as u32)).collect() } }
    fn at(&mut self, v: &Value) -> u32 {
        let next = self.list.len() as u32;
        let i = *self.find.at(key(v), || next);
        if i == next { self.list.push(v.clone()) }
        base::CONSTS + 16 * i
    }
}

/// trip(base, frame, line, tag, payload): tells the runner what went wrong and where.
fn trip() -> Function {
    let mut f = Function::new([]);
    f.instructions().local_get(1).local_get(2).i32_store(emit::mem(8, 2))
        .local_get(0).local_get(3).i64_extend_i32_u().i64_store(emit::mem(base::RESULT, 3)).local_get(0).local_get(4).f64_store(emit::mem(base::RESULT + 8, 3))
        .local_get(0).i32_const(base::RESULT as i32).i32_add().local_get(2).local_get(1).i32_const(help::FAIL as i32).call_indirect(0, LIBRARY).end();
    f
}
/// keep(base, home of the string table, slot, tag, payload): puts a value that isn't a number in a variable. Table text is
/// kept as loose text, since a use isn't counted here. Text and lists use up memory until the next pause, so they cost fuel.
fn keep() -> Function {
    let mut f = Function::new([]);
    let is = |f: &mut InstructionSink, t: u8| { f.local_get(3).i32_const(t as i32).i32_eq().if_(BlockType::Empty); };
    let mut s = f.instructions();
    is(&mut s, tag::TEXT);
    s.local_get(1).i32_load(emit::mem(0, 2)).local_get(4).i64_reinterpret_f64().i32_wrap_i64().i32_const(4).i32_shl().i32_add().i64_load(emit::mem(0, 2)).f64_reinterpret_i64().local_set(4)
        .i32_const(tag::LOOSE as i32).local_set(3).end();
    s.local_get(2).local_get(4).f64_store(emit::mem(8, 3)).local_get(2).local_get(3).i64_extend_i32_u().i64_store(emit::mem(0, 3));
    is(&mut s, tag::LOOSE);
    s.global_get(0).local_get(4).i64_reinterpret_f64().i64_const(40).i64_shr_u().i32_wrap_i64().i32_sub().global_set(0).end();
    is(&mut s, tag::LIST);
    s.local_get(2).i32_const(0).local_get(2).i32_const(help::HOLD as i32).call_indirect(0, LIBRARY)
        .global_get(0).local_get(0).i32_load(emit::mem(base::COST, 2)).i32_sub().global_set(0).end().end();
    f
}

/// What branches can go to, from the outside in.
#[derive(Clone, Copy, PartialEq)]
enum Ctl { Again, Point(Label), Plain(Label), If }

struct Coder<'a> {
    f: &'a Func, at: Layout, all: &'a [Layout], consts: &'a mut Consts,
    code: Vec<u8>, locals: Vec<ValType>, ints: Vec<u32>, floats: Vec<u32>,
    ctl: Vec<Ctl>,
    /// Loops that stay loops: head, and the step that jumps back.
    plain: HashMap<Label, usize>,
    line: u32, caught: Option<Catch>,
}
// Parameters, then locals of our own.
const FRAME: u32 = 0;
const SHARED: u32 = 1;
const STATE: u32 = 2;
const T: u32 = 3;
const NEW: u32 = 4;
const P: u32 = 5;

fn m4(at: u32) -> wasm_encoder::MemArg { emit::mem(at, 2) }
fn m8(at: u32) -> wasm_encoder::MemArg { emit::mem(at, 3) }

impl<'a> Coder<'a> {
    fn new(f: &'a Func, at: Layout, all: &'a [Layout], consts: &'a mut Consts) -> Self {
        Coder { f, at, all, consts, code: vec![], locals: vec![I32, I32, I32, F64], ints: vec![], floats: vec![], ctl: vec![], plain: HashMap::default(), line: 0, caught: None }
    }
    fn s(&mut self) -> InstructionSink<'_> { InstructionSink::new(&mut self.code) }

    fn function(mut self) -> Function {
        let ops = &self.f.ops;
        // Find the loops nothing can pause or leave the table for: the innermost ones without calls and questions.
        let heads: HashMap<Label, usize> = ops.iter().enumerate().filter_map(|(i, d)| if let Op::Label(l) = d.op { Some((l, i)) } else { None }).collect();
        for (i, d) in ops.iter().enumerate() {
            let Op::Jump(l) = d.op else { continue };
            let head = heads[&l];
            if head < i && ops[head..i - 1].iter().all(|d| !matches!(d.op, Op::Fuel(_) | Op::Call { .. } | Op::Pause { .. })) { self.plain.insert(l, i); }
        }
        let resumes = steps::resumes(self.f);
        let mut points = vec![];
        let mut i = 0;
        while i < ops.len() {
            match ops[i].op {
                Op::Label(l) => { points.push(l); if let Some(&back) = self.plain.get(&l) { i = back } }
                Op::Call { resume, .. } | Op::Pause { resume, .. } => points.push(resume),
                _ => {}
            }
            i += 1;
        }
        if resumes.is_empty() { self.open(&points) } else { self.table(&points, &resumes) }
        for (i, d) in ops.iter().enumerate() { self.op(i, d) }
        // The last step gives an answer, so nothing gets here.
        self.s().unreachable();
        if !resumes.is_empty() { self.ctl.pop(); self.s().end().unreachable(); }
        debug_assert!(self.ctl.is_empty());
        self.s().end();
        let mut f = Function::new_with_locals_types(self.locals);
        f.raw(self.code);
        f
    }
    fn open(&mut self, points: &[Label]) { for &l in points.iter().rev() { self.s().block(BlockType::Empty); self.ctl.push(Ctl::Point(l)) } }
    fn table(&mut self, points: &[Label], resumes: &HashSet<Label>) {
        self.s().local_get(FRAME).i32_load(m4(4)).local_set(STATE).loop_(BlockType::Empty);
        self.ctl.push(Ctl::Again);
        self.open(points);
        // From the inside: 0 is for states that can't be resumed in this build, 1 for the start.
        let mut to = vec![0; self.f.last_state as usize + 1];
        to[0] = 1;
        for (i, l) in points.iter().enumerate() { if resumes.contains(l) { to[self.f.states[*l as usize] as usize] = i as u32 + 2 } }
        self.s().block(BlockType::Empty).block(BlockType::Empty).local_get(STATE).br_table(to, 0).end().unreachable().end();
    }
    /// How far out a branch goes to reach a label.
    fn depth(&self, c: Ctl) -> Option<u32> { self.ctl.iter().rev().position(|x| *x == c).map(|i| i as u32) }
    fn jump(&mut self, l: Label) {
        if let Some(d) = self.depth(Ctl::Point(l)).or_else(|| self.depth(Ctl::Plain(l))) { self.s().br(d); return }
        let (state, d) = (self.f.states[l as usize], self.depth(Ctl::Again).unwrap_or(0));
        self.s().i32_const(state as i32).local_set(STATE).br(d);
    }
    fn arrive(&mut self, l: Label) {
        let top = self.ctl.pop();
        debug_assert!(top == Some(Ctl::Point(l)));
        self.s().end();
    }
    /// Does something if the i32 on the stack isn't 0.
    fn when(&mut self, f: impl FnOnce(&mut Self)) {
        self.s().if_(BlockType::Empty);
        self.ctl.push(Ctl::If);
        f(self);
        self.ctl.pop();
        self.s().end();
    }
    fn jump_when(&mut self, l: Label) { match self.depth(Ctl::Point(l)) { Some(d) => { self.s().br_if(d); } None => self.when(|c| c.jump(l)) } }

    fn var(&self, v: Var) -> u32 { self.at.var(v) }
    fn address(&mut self, at: u32) { self.s().local_get(FRAME).i32_const(at as i32).i32_add(); }
    fn call(&mut self, place: u32) { self.s().i32_const(place as i32).call_indirect(0, LIBRARY); }
    fn pay_cost(&mut self) { self.s().global_get(0).local_get(SHARED).i32_load(m4(base::COST)).i32_sub().global_set(0); }

    // Problems

    /// The tag in T and the payload in P say what went wrong.
    fn fail(&mut self) {
        let line = self.line as i32;
        self.s().local_get(SHARED).local_get(FRAME).i32_const(line).local_get(T).local_get(P).call(TRIP);
        self.failed();
    }
    fn fail_with(&mut self, why: u64) { self.s().i32_const(tag::EMPTY as i32).local_set(T).f64_const(Ieee64::new(why)).local_set(P); self.fail() }
    /// The runner knows what went wrong already.
    fn failed(&mut self) {
        let Some(c) = self.caught else { self.s().i32_const(status::FAILED).return_(); return };
        self.address(16 + 8 * c.level);
        self.s().i32_const(0);
        match c.says { Some(v) => { let at = self.var(v); self.address(at) } None => { self.s().i32_const(0); } }
        self.call(help::CATCH);
        self.jump(c.to);
    }
    fn fail_if_stuck(&mut self) { self.s().local_get(T).i32_const(-2).i32_and().i32_const(tag::PROBLEM as i32).i32_eq(); self.when(Self::fail) }

    // Expressions

    /// Has packet D write an expression. `f` puts its answer in T and P.
    fn work(&mut self, steps: &Steps, f: impl FnOnce(&mut Gen) -> Tags) -> Tags {
        let mut shape = lower(steps);
        let mut tags = vec![];
        let mut places = vec![];
        for i in &mut shape.inputs {
            i.fixed = true;
            let (t, p) = match &i.source {
                Source::Row { col } => (emit::ANY, (FRAME, self.at.var(*col))),
                Source::Const(v) => (emit::is(tag_of(v)), (SHARED, self.consts.at(v))),
                Source::Cell(_) | Source::List(_) => unreachable!("cells are fetched first"),
            };
            tags.push(t);
            places.push(p);
        }
        let take = std::mem::take::<Vec<u32>>;
        let mut g = Gen {
            code: std::mem::take(&mut self.code), locals: std::mem::take(&mut self.locals), ints: take(&mut self.ints), floats: take(&mut self.floats), next: (0, 0),
            shape: &shape, read: vec![None; tags.len()], tags, at: vec![], strings: self.at.strings, slots: self.at.work, what: Use::List,
        };
        for (from, at) in places {
            let (t, p) = (g.int(), g.int());
            g.s().local_get(from).i32_const(at as i32).i32_add().local_tee(t).i32_const(8).i32_add().local_set(p);
            g.at.push((t, p));
        }
        let tags = f(&mut g);
        (self.code, self.locals, self.ints, self.floats) = (g.code, g.locals, g.ints, g.floats);
        tags
    }
    fn set(&mut self, to: Var, steps: &Steps, keep: bool) {
        let tags = self.work(steps, |g| {
            let shape = g.shape;
            let v = g.list(&shape.nodes);
            let v = g.settle(v);
            g.tag(v);
            g.s().local_set(T);
            g.pay(v);
            g.s().local_set(P);
            v.tags
        });
        if !keep && tags & STUCK != 0 { self.fail_if_stuck() }
        let at = self.var(to);
        let easy = tags & !COUNTS & if keep { !0 } else { !STUCK } == 0;
        let store = |c: &mut Self| { c.s().local_get(FRAME).local_get(P).f64_store(m8(at + 8)).local_get(FRAME).local_get(T).i64_extend_i32_u().i64_store(m8(at)); };
        if easy { return store(self) }
        let home = self.at.strings;
        self.s().local_get(T).i32_const(4).i32_lt_u().if_(BlockType::Empty);
        store(self);
        self.s().else_().local_get(SHARED).local_get(FRAME).i32_load(m4(home));
        self.address(at);
        self.s().local_get(T).local_get(P).call(KEEP).end();
        // A list that is too long to hold became a problem on the way.
        if !keep && tags & emit::is(tag::LIST) != 0 {
            self.s().local_get(FRAME).i32_load(m4(at)).i32_const(tag::PROBLEM as i32).i32_eq();
            self.when(|c| c.fail_with(own::TOO_LONG));
        }
    }
    fn unless(&mut self, steps: &Steps, to: Label) {
        let tags = self.work(steps, |g| {
            let shape = g.shape;
            let v = g.list(&shape.nodes);
            let v = g.yes_no(v);
            if v.only(emit::BOOLS) { g.truth(v); g.s().local_set(STATE); } else { g.tag(v); g.s().local_set(T); g.pay(v); g.s().local_set(P); }
            v.tags
        });
        if tags & STUCK != 0 { self.fail_if_stuck(); self.s().local_get(P).f64_const(Ieee64::from(0.0)).f64_eq(); } else { self.s().local_get(STATE).i32_eqz(); }
        self.jump_when(to);
    }

    // Steps

    /// Puts a cell's place in the first input slot.
    fn place(&mut self, p: Place) {
        let at = self.at.work + 16;
        match p {
            Place::Cell(c) => { self.s().local_get(FRAME).i64_const(c as i64).i64_store(m8(at + 8)); }
            Place::Column { row, col } => { let row = self.var(row); self.s().local_get(FRAME).local_get(FRAME).i64_load(m8(row + 8)).i64_const(col as i64).i64_or().i64_store(m8(at + 8)); }
        }
    }
    fn copy(&mut self, from: (u32, u32), to: (u32, u32)) {
        self.s().local_get(to.0).local_get(from.0).f64_load(m8(from.1 + 8)).f64_store(m8(to.1 + 8)).local_get(to.0).local_get(from.0).i64_load(m8(from.1)).i64_store(m8(to.1));
    }

    fn op(&mut self, i: usize, d: &Do) {
        (self.line, self.caught) = (d.line, d.caught);
        let line = d.line as i32;
        let answer = self.at.work;
        match &d.op {
            // The normal build only needs the line when something goes wrong.
            Op::Line | Op::Keep(_) => {}
            Op::Set { to, steps, keep } => self.set(*to, steps, *keep),
            Op::Unless { steps, to } => self.unless(steps, *to),
            Op::Given { input, to } => {
                let at = self.var(*input);
                self.s().local_get(FRAME).i32_load(m4(at)).i32_const(tag::EMPTY as i32).i32_ne();
                self.jump_when(*to);
            }
            Op::Plain(v) => {
                let at = self.var(*v);
                self.s().local_get(FRAME).i32_load(m4(at)).i32_const(ROW as i32).i32_eq();
                self.when(|c| c.fail_with(own::WHOLE_ROW));
                self.s().local_get(FRAME).i32_load(m4(at)).i32_const(tag::RECORD as i32).i32_eq();
                self.when(|c| c.fail_with(own::WHOLE_RECORD));
            }
            Op::Same { to, from } => {
                let (to, from) = (self.var(*to), self.var(*from));
                self.s().local_get(FRAME).i32_load(m4(from)).i32_const(ROW as i32).i32_eq();
                self.when(|c| c.fail_with(own::WHOLE_ROW));
                self.copy((FRAME, from), (FRAME, to));
            }
            Op::Listy { v, to } => {
                let at = self.var(*v);
                self.s().local_get(FRAME).i32_load(m4(at)).i32_const(tag::LIST as i32).i32_eq();
                self.jump_when(*to);
            }
            Op::Gone { row, to } => {
                let at = self.var(*row);
                self.address(at);
                self.s().i32_const(0).i32_const(0);
                self.call(help::GONE);
                self.s().local_get(SHARED).i32_load(m4(base::FLAG));
                self.jump_when(*to);
            }
            Op::Help { place, args } => {
                for a in args { match *a { H::No => { self.s().i32_const(0); } H::Num(n) => { self.s().i32_const(n as i32); } H::Frame => { self.s().local_get(FRAME); } H::Var(v) => { let at = self.var(v); self.address(at) } } }
                self.call(*place);
                self.pay_cost();
                self.s().local_get(SHARED).i32_load(m4(base::WRONG));
                self.when(|c| { c.s().local_get(SHARED).i32_const(0).i32_store(m4(base::WRONG)); c.fail_with(own::SAID) });
            }
            Op::Sound(v) => {
                let at = self.var(*v);
                self.s().local_get(FRAME).i32_load(m4(at)).local_set(T).local_get(FRAME).f64_load(m8(at + 8)).local_set(P);
                self.fail_if_stuck();
            }
            Op::Read { to, place } => {
                self.place(*place);
                let to = self.var(*to);
                self.address(answer + 16);
                self.s().i32_const(0);
                self.address(to);
                self.call(help::READ);
                self.pay_cost();
            }
            Op::Write { place, from } => {
                self.place(*place);
                let from = self.var(*from);
                self.address(answer + 16);
                self.address(from);
                self.address(answer);
                self.call(help::WRITE);
                self.s().local_get(FRAME).i32_load(m4(answer)).local_tee(T);
                self.when(|c| { c.s().local_get(FRAME).f64_load(m8(answer + 8)).local_set(P); c.fail() });
            }
            Op::Group { to, area } => {
                let to = self.var(*to);
                self.s().i32_const(*area as i32).i32_const(0);
                self.address(to);
                self.call(help::GROUP);
                self.pay_cost();
            }
            Op::List { to, items } => {
                // Any number of items: the runner is told which variables, one at a time.
                let to = self.var(*to);
                for (n, v) in items.iter().enumerate() { let v = self.var(*v); self.address(v); self.s().i32_const(n as i32); self.address(to); self.call(help::ITEM); }
                self.address(to);
                self.s().i32_const(items.len() as i32);
                self.address(to);
                self.call(help::LIST);
                self.pay_cost();
            }
            Op::Rows { sheet, at, last } => {
                let (at, last) = (self.var(*at), self.var(*last));
                self.s().i32_const(*sheet as i32);
                self.address(last);
                self.address(at);
                self.call(help::ROWS);
            }
            Op::Items { list, at, last } => {
                let (list, at, last) = (self.var(*list), self.var(*at), self.var(*last));
                self.address(list);
                self.address(last);
                self.address(at);
                self.call(help::ITEMS);
                self.pay_cost();
            }
            Op::Next { turn, at, last, x, end } => {
                let (at, last) = (self.var(*at), self.var(*last));
                self.s().local_get(FRAME).f64_load(m8(at + 8)).f64_const(Ieee64::from(1.0)).f64_add().local_tee(P).local_get(FRAME).f64_load(m8(last + 8)).f64_le().i32_eqz();
                self.jump_when(*end);
                self.s().local_get(FRAME).local_get(P).f64_store(m8(at + 8));
                let Some(x) = x.map(|x| self.var(x)) else { return };
                match turn {
                    Turn::Count => {}
                    Turn::Row(sheet) => {
                        self.s().local_get(FRAME).local_get(P).i64_trunc_sat_f64_u().i64_const(20).i64_shl().i64_const((*sheet as i64) << 40).i64_or().i64_store(m8(x + 8))
                            .local_get(FRAME).i64_const(ROW as i64).i64_store(m8(x));
                    }
                    Turn::Item(list) => {
                        let list = self.var(*list);
                        // The fourth word of a list's header is where its items are.
                        self.s().local_get(FRAME).i32_load(m4(list + 8)).i32_load(m4(12)).local_get(P).i32_trunc_sat_f64_u().i32_const(4).i32_shl().i32_add().local_set(NEW);
                        self.copy((NEW, 0), (FRAME, x));
                    }
                }
            }
            Op::Label(l) => {
                self.arrive(*l);
                let Some(&back) = self.plain.get(l) else { return };
                self.s().loop_(BlockType::Empty);
                self.ctl.push(Ctl::Plain(*l));
                let ops = &self.f.ops;
                let inner: Vec<Label> = ops[i + 1..back].iter().filter_map(|d| if let Op::Label(l) = d.op { Some(l) } else { None }).collect();
                self.open(&inner);
            }
            Op::Jump(l) => {
                self.jump(*l);
                if self.plain.get(l) == Some(&i) { self.ctl.pop(); self.s().end(); }
            }
            Op::Fuel(l) => {
                let state = self.f.states[*l as usize] as i32;
                self.s().global_get(0).i32_const(0).i32_le_s().if_(BlockType::Empty).local_get(FRAME).i32_const(state).i32_store(m4(4))
                    .local_get(FRAME).i32_const(line).i32_store(m4(8)).i32_const(status::FUEL).return_().end()
                    .global_get(0).i32_const(1).i32_sub().global_set(0);
            }
            Op::Call { func, args, to, resume } => self.own(*func, args, *to, *resume),
            Op::Note(v) => { let at = self.var(*v); self.address(at); self.s().i32_const(0).i32_const(0); self.call(help::NOTE) }
            Op::Pause { ask, to, resume } => {
                self.s().i32_const(*ask as i32).i32_const(0).local_get(FRAME);
                self.call(help::ASK);
                self.leave_at(*resume);
                self.s().i32_const(status::PAUSED).return_();
                self.arrive(*resume);
                if let Some(to) = to { let to = self.var(*to); self.copy((SHARED, base::ANSWER), (FRAME, to)) }
            }
            Op::Mark(level) => { self.address(16 + 8 * level); self.s().i32_const(0).i32_const(0); self.call(help::MARK) }
            Op::Give(v) => {
                match v {
                    Some(v) => { let at = self.var(*v); self.copy((FRAME, at), (SHARED, base::RESULT)) }
                    None => { self.s().local_get(SHARED).i64_const(0).i64_store(m8(base::RESULT)).local_get(SHARED).i64_const(0).i64_store(m8(base::RESULT + 8)); }
                }
                self.s().i32_const(status::DONE).return_();
            }
            Op::Stop => { self.s().i32_const(status::STOPPED).return_(); }
        }
    }
    fn leave_at(&mut self, l: Label) {
        let (state, line) = (self.f.states[l as usize] as i32, self.line as i32);
        self.s().local_get(FRAME).i32_const(state).i32_store(m4(4)).local_get(FRAME).i32_const(line).i32_store(m4(8));
    }
    fn own(&mut self, func: u32, args: &[Arg], to: Var, resume: Label) {
        self.s().local_get(FRAME).i32_load(m4(12)).i32_const(DEEPEST).i32_ge_s();
        self.when(|c| c.fail_with(own::TOO_DEEP));
        let (size, there, home) = (self.at.size, self.all[func as usize], self.at.strings);
        self.address(size);
        self.s().local_tee(NEW).i32_const(func as i32).i32_store(m4(0)).local_get(NEW).i32_const(0).i32_store(m4(4)).local_get(NEW).i32_const(0).i32_store(m4(8))
            .local_get(NEW).local_get(FRAME).i32_load(m4(12)).i32_const(1).i32_add().i32_store(m4(12))
            .local_get(NEW).local_get(FRAME).i32_load(m4(home)).i32_store(m4(there.strings));
        for (i, a) in args.iter().enumerate() {
            let at = there.var(i as u32);
            match a {
                Arg::Var(v) => { let v = self.var(*v); self.copy((FRAME, v), (NEW, at)) }
                Arg::Blank | Arg::LeftOut => {
                    let t = if *a == Arg::Blank { tag::BLANK } else { tag::EMPTY };
                    self.s().local_get(NEW).i64_const(t as i64).i64_store(m8(at)).local_get(NEW).i64_const(0).i64_store(m8(at + 8));
                }
            }
        }
        let rest = there.var(args.len() as u32);
        if rest < there.strings { self.s().local_get(NEW).i32_const(rest as i32).i32_add().i32_const(0).i32_const((there.strings - rest) as i32).memory_fill(0); }
        self.leave_at(resume);
        self.arrive(resume);
        self.address(size);
        self.s().local_get(SHARED).call(FIRST + func).local_tee(T);
        self.when(|c| {
            c.s().local_get(T).i32_const(status::FAILED).i32_eq();
            c.when(Self::failed);
            // Paused, or ended for good. This frame already says to come back here.
            c.s().local_get(T).return_();
        });
        let to = self.var(to);
        self.copy((SHARED, base::RESULT), (FRAME, to));
    }
}

fn tag_of(v: &Value) -> u8 {
    match v {
        Value::Blank {} => tag::BLANK, Value::Number { .. } => tag::NUMBER, Value::Text { .. } => tag::TEXT, Value::Bool { .. } => tag::YES_NO,
        Value::Date { .. } => tag::DATE, Value::Problem { .. } => tag::PROBLEM, Value::Waiting {} => tag::WAITING, Value::List { .. } => tag::LIST,
    }
}
