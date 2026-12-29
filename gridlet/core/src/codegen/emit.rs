//! Nodes to WebAssembly.
use super::lower::{live, lower, numeric, Lowered, Math, Node, Nodes};
use super::{Source, Use, EMPTY, HELPERS, ONLY};
use crate::c1::{ProblemCode, Value};
use crate::ir::{How, Steps};
use crate::store::{problem, tag};
use wasm_encoder::{
    BlockType, CodeSection, EntityType, ExportKind, ExportSection, Function, FunctionSection, GlobalType, Ieee64, ImportSection, InstructionSink, MemArg,
    MemArgTarget,     MemoryType, Module, RefType, TableType, TypeSection, ValType,
};
use ValType::{F64, I32, I64};

// Functions every module has, before its kernels. They keep the rare cases out of the loops.
const ONE: u32 = 0;
const TWO: u32 = 1;
const SAME: u32 = 2;
const CLOSE: u32 = 3;
const ORDER: u32 = 4;
const MATH: u32 = 5;
const FINISH: u32 = 6;
pub(crate) const OWN: u32 = 7;
// Types: the first is a library function, then those above, then a kernel.
pub(crate) const LIBRARY: u32 = 0;
pub(crate) const KERNEL: u32 = OWN + 1;
const NUMBER: u32 = HELPERS;
const YES_NO: u32 = HELPERS + 1;
const TEXT: u32 = HELPERS + 2;
const DATE: u32 = HELPERS + 3;
const JOIN: u32 = HELPERS + 4;
const COMPARE: u32 = HELPERS + 5;
const POWER: u32 = HELPERS + 6;

/// Beyond this many steps the body isn't written twice.
const TWICE: usize = 48;
/// Two numbers further apart than this, times their sizes added, can't round to the same 15 digits.
const APART: f64 = 1e-14;

pub(crate) fn mem(offset: u32, align: u32) -> MemArg { MemArg { offset: offset as u64, align, target: MemArgTarget::Memory(0), ordering: None } }
fn bits(b: u64) -> Ieee64 { Ieee64::new(b) }
fn num(n: f64) -> Ieee64 { Ieee64::new(n.to_bits()) }

pub fn module<'a>(shapes: impl Iterator<Item = (&'a Steps, Use)>) -> Vec<u8> {
    let (mut types, mut imports, mut functions, mut exports, mut code) = (TypeSection::new(), ImportSection::new(), FunctionSection::new(), ExportSection::new(), CodeSection::new());
    types.ty().function([I32; 3], []);
    types.ty().function([I32, I32, I32, F64], [I32, F64]);
    types.ty().function([I32, I32, I32, I32, F64, I32, F64], [I32, F64]);
    types.ty().function([I32, F64, F64], [I32]);
    types.ty().function([I32, I32, F64, F64], [I32]);
    types.ty().function([I32, I32, I32, I32, F64, I32, F64], [I32, F64]);
    types.ty().function([I32, I32, I32, F64, I32, F64], [I32, F64]);
    types.ty().function([I32, I32, I32, I32, F64], []);
    types.ty().function([I32, I32], [I32]);
    imports.import("g", "memory", EntityType::Memory(MemoryType { minimum: 1, maximum: None, memory64: false, shared: false, page_size_log2: None }));
    imports.import("g", "fuel", EntityType::Global(GlobalType { val_type: I32, mutable: true, shared: false }));
    imports.import("g", "lib", EntityType::Table(TableType { element_type: RefType::FUNCREF, table64: false, minimum: 0, maximum: None, shared: false }));
    for f in own() { functions.function(functions.len() + 1); code.function(&f); }
    for (i, (steps, what)) in shapes.enumerate() {
        functions.function(KERNEL);
        exports.export(&format!("k{i}"), ExportKind::Func, OWN + i as u32);
        code.function(&kernel(&lower(steps), what));
    }
    let mut m = Module::new();
    m.section(&types).section(&imports).section(&functions).section(&exports).section(&code);
    m.finish()
}

/// `slots` is the address of the answer's slot; the inputs follow it. `tag, payload` is also what most of these give.
pub(crate) fn own() -> [Function; OWN as usize] {
    let at = |i: u32| 16 + 16 * i;
    // one(slots, place, tag, payload). A date read from text and used as a number is a number.
    let mut one = Function::new([(1, I32)]);
    one.instructions().local_get(0).local_get(2).i64_extend_i32_u().i64_store(mem(at(0), 3)).local_get(0).local_get(3).f64_store(mem(at(0) + 8, 3))
        .local_get(0).i32_const(16).i32_add().i32_const(1).local_get(0).local_get(1).call_indirect(0, LIBRARY)
        .i32_const(tag::NUMBER as i32).local_get(0).i32_load8_u(mem(0, 0)).local_tee(4)
        .local_get(4).i32_const(tag::DATE as i32).i32_eq().local_get(1).i32_const(NUMBER as i32).i32_eq().i32_and().select().local_get(0).f64_load(mem(8, 3)).end();
    // two(slots, place, how, tag, payload, tag, payload)
    let mut two = Function::new([]);
    two.instructions().local_get(0).local_get(3).i64_extend_i32_u().i64_store(mem(at(0), 3)).local_get(0).local_get(4).f64_store(mem(at(0) + 8, 3))
        .local_get(0).local_get(5).i64_extend_i32_u().i64_store(mem(at(1), 3)).local_get(0).local_get(6).f64_store(mem(at(1) + 8, 3))
        .local_get(0).i64_const(tag::NUMBER as i64).i64_store(mem(at(2), 3)).local_get(0).local_get(2).f64_convert_i32_u().f64_store(mem(at(2) + 8, 3))
        .local_get(0).i32_const(16).i32_add().i32_const(2).local_get(1).i32_const(COMPARE as i32).i32_eq().i32_add().local_get(0).local_get(1).call_indirect(0, LIBRARY)
        .local_get(0).i32_load8_u(mem(0, 0)).local_get(0).f64_load(mem(8, 3)).end();
    // same(home of the string table, payload, payload) -> whether two table strings differ at most in capitals
    let mut same = Function::new([(3, I32)]);
    let folded = |f: &mut InstructionSink, id: u32| { f.local_get(5).local_get(id).i32_const(4).i32_shl().i32_add().i32_load(mem(8, 2)); };
    let mut f = same.instructions();
    f.local_get(1).i64_reinterpret_f64().i32_wrap_i64().local_tee(3).local_get(2).i64_reinterpret_f64().i32_wrap_i64().local_tee(4).i32_eq()
        .if_(BlockType::Empty).i32_const(1).return_().end().local_get(0).i32_load(mem(0, 2)).local_set(5);
    folded(&mut f, 3);
    folded(&mut f, 4);
    f.i32_eq().end();
    // close(slots, how, a, b) -> the comparison of two numbers that `apart` can't tell apart: equal, or for the helper
    // that rounds.
    let mut close = Function::new([]);
    close.instructions().local_get(2).local_get(3).f64_eq().if_(BlockType::Empty)
        .local_get(1).i32_eqz().local_get(1).i32_const(How::AtMost as i32).i32_ge_u().i32_or().return_().end()
        .local_get(0).i32_const(COMPARE as i32).local_get(1).i32_const(1).local_get(2).i32_const(1).local_get(3).call(TWO)
        .f64_const(num(0.0)).f64_ne().local_set(1).drop().local_get(1).end();
    // order(slots, home of the string table, how, tag, payload, tag, payload): compares anything, the quick cases here
    let mut order = Function::new([]);
    let mut f = order.instructions();
    f.local_get(3).local_get(5).i32_or().i32_const(4).i32_lt_u().local_get(2).i32_const(How::Contains as i32).i32_ne().i32_and();
    // Yes and no only compare as numbers with each other.
    for t in [3, 5] { f.local_get(t).i32_const(tag::YES_NO as i32).i32_eq(); }
    f.i32_eq().i32_and().if_(BlockType::Empty).i32_const(tag::YES_NO as i32);
    apart(&mut f, 4, 6);
    // From How's order: Same 0, Differs 1, Less 2, More 3, AtMost 4, AtLeast 5.
    f.if_(BlockType::Result(I32)).local_get(2).local_get(4).local_get(6).f64_lt().local_get(2).i32_const(1).i32_and().i32_xor().local_get(2).i32_const(2).i32_lt_u().select()
        .else_().local_get(0).local_get(2).local_get(4).local_get(6).call(CLOSE).end().f64_convert_i32_u().return_().end()
        .local_get(2).i32_const(2).i32_lt_u();
    for t in [3, 5] { f.local_get(t).i32_const(tag::TEXT as i32).i32_eq().i32_and(); }
    f.if_(BlockType::Empty).i32_const(tag::YES_NO as i32).local_get(1).local_get(4).local_get(6).call(SAME).local_get(2).i32_xor().f64_convert_i32_u().return_().end()
        .local_get(0).i32_const(COMPARE as i32);
    for l in 2..=6 { f.local_get(l); }
    f.call(TWO).end();
    // math(slots, operation, tag, payload, tag, payload), for when one may not be a number
    let mut math = Function::new([(1, F64)]);
    let mut f = math.instructions();
    f.local_get(2).local_get(4).i32_or().i32_const(4).i32_lt_u().if_(BlockType::Empty)
        .local_get(1).i32_const(Math::Pow as i32).i32_eq().if_(BlockType::Empty)
        .local_get(0).i32_const(POWER as i32).i32_const(0).i32_const(1).local_get(3).i32_const(1).local_get(5).call(TWO).return_().end();
    for how in [Math::Add, Math::Sub, Math::Mul] { f.local_get(1).i32_const(how as i32).i32_eq().if_(BlockType::Result(F64)).local_get(3).local_get(5); work(&mut f, how); f.else_(); }
    f.local_get(3).local_get(5);
    work(&mut f, Math::Div);
    f.end().end().end().local_tee(6).f64_abs().f64_const(num(f64::INFINITY)).f64_lt().if_(BlockType::Empty);
    // Tag 3 if one is a date when adding, or only the first when subtracting.
    let date = |f: &mut InstructionSink, l: u32| { f.local_get(l).i32_const(tag::DATE as i32).i32_eq(); };
    date(&mut f, 2); date(&mut f, 4);
    f.i32_ne().local_get(1).i32_const(Math::Add as i32).i32_eq().i32_and();
    date(&mut f, 2); date(&mut f, 4);
    f.i32_gt_u().local_get(1).i32_const(Math::Sub as i32).i32_eq().i32_and().i32_or().i32_const(1).i32_shl().i32_const(1).i32_or().local_get(6).return_().end()
        .i32_const(tag::PROBLEM as i32).f64_const(bits(problem::here(ProblemCode::Div0))).f64_const(bits(problem::here(ProblemCode::Number)))
        .local_get(1).i32_const(Math::Div as i32).i32_eq().local_get(5).f64_const(num(0.0)).f64_eq().i32_and().select().return_().end();
    // The leftmost problem, else waiting.
    for (t, p) in [(2, 3), (4, 5)] { f.local_get(t).i32_const(tag::PROBLEM as i32).i32_eq().if_(BlockType::Empty).local_get(t).local_get(p).return_().end(); }
    f.i32_const(tag::WAITING as i32).f64_const(num(0.0)).end();
    // finish(frame, home of the string table, row, tag, payload): writes table text as loose text, and
    // gives a problem its place. A problem that began elsewhere is written as it is.
    let mut finish = Function::new([(1, I64)]);
    let here = problem::HERE as i64;
    let mut f = finish.instructions();
    f.local_get(4).i64_reinterpret_f64().local_set(5).local_get(3).i32_const(tag::TEXT as i32).i32_eq().if_(BlockType::Empty)
        // The address and length of an entry are its first eight bytes, just as in loose text.
        .local_get(1).i32_load(mem(0, 2)).local_get(5).i32_wrap_i64().i32_const(4).i32_shl().i32_add().i64_load(mem(0, 2)).local_set(5)
        .i32_const(tag::LOOSE as i32).local_set(3)
        .else_().local_get(5).i64_const(here).i64_and().i64_const(here).i64_eq().if_(BlockType::Empty)
        .local_get(5).i64_const(!here).i64_and()
        .local_get(0).i64_load32_u(mem(0, 2)).local_get(2).i64_extend_i32_u().i64_add().i64_const(30).i64_shl().i64_or()
        .local_get(0).i64_load32_u(mem(4, 2)).i64_const(0x3FFF).i64_and().i64_const(16).i64_shl().i64_or()
        .local_get(0).i64_load8_u(mem(7, 0)).i64_const(8).i64_shl().i64_or().local_set(5).end().end()
        .local_get(0).i32_load(mem(12, 2)).local_get(2).i32_const(3).i32_shl().i32_add().local_get(5).i64_store(mem(0, 3))
        .local_get(0).i32_load(mem(8, 2)).local_get(2).i32_add().local_get(3).i32_store8(mem(0, 0)).end();
    [one, two, same, close, order, math, finish]
}
/// Whether two numbers are so far apart that rounding both to 15 digits can't change how they compare.
fn apart(f: &mut InstructionSink, x: u32, y: u32) {
    f.local_get(x).local_get(y).f64_sub().f64_abs().local_get(x).f64_abs().local_get(y).f64_abs().f64_add().f64_const(num(APART)).f64_mul().f64_gt();
}
/// On the two numbers on the stack. Adding 0 makes minus zero plain; sums don't need it, as no input is minus zero.
fn work(f: &mut InstructionSink, how: Math) {
    match how {
        Math::Add => f.f64_add(),
        Math::Sub => f.f64_sub(),
        Math::Mul => f.f64_mul().f64_const(num(0.0)).f64_add(),
        _ => f.f64_div().f64_const(num(0.0)).f64_add(),
    };
}

/// A set of tags, one bit each.
pub(crate) type Tags = u16;
pub(crate) const fn is(t: u8) -> Tags { 1 << t }
const BLANKS: Tags = is(tag::BLANK);
const NUMBERS: Tags = is(tag::NUMBER);
pub(crate) const BOOLS: Tags = is(tag::YES_NO);
const DATES: Tags = is(tag::DATE);
pub(crate) const COUNTS: Tags = BLANKS | NUMBERS | BOOLS | DATES;
const TEXTS: Tags = is(tag::TEXT) | is(tag::LOOSE);
const PROBLEMS: Tags = is(tag::PROBLEM);
const WAITS: Tags = is(tag::WAITING);
pub(crate) const STUCK: Tags = PROBLEMS | WAITS;
pub(crate) const ANY: Tags = COUNTS | TEXTS | STUCK | is(tag::LIST);

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Tag { Known(u8), Local(u32) }
#[derive(Clone, Copy, Debug)]
pub(crate) enum Pay {
    /// Any payload in an f64 local, whose bits WebAssembly never changes on the way.
    F(u32),
    /// Yes or no in an i32 local. Only with the tag known.
    B(u32),
    /// Read from input `j` each time: the browser merges repeated reads.
    In(usize),
    K(u64),
}
/// Whether it was a date before it became a number. `Num` gives a number, but adding must still know (C2 section 4).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Dated { No, Yes, /** If this tag local is 3. */ If(u32) }
#[derive(Clone, Copy, Debug)]
pub(crate) struct Val {
    pub(crate) tags: Tags,
    tag: Tag,
    /// Tags below 4 in the local stand for this one.
    seen: Option<u8>,
    pay: Pay,
    dated: Dated,
    /// A number that may have become infinite or not-a-number, which nobody has checked. Only with number tags.
    /// Adding, subtracting and multiplying can't turn such a number back into a good one, so one check at the end will do.
    loose: bool,
}
impl Val {
    fn new(tags: Tags, tag: Tag, pay: Pay) -> Val {
        let tag = if tags.count_ones() == 1 { Tag::Known(tags.trailing_zeros() as u8) } else { tag };
        let dated = match tag { _ if tags & DATES == 0 => Dated::No, Tag::Known(_) => Dated::Yes, Tag::Local(l) => Dated::If(l) };
        Val { tags, tag, seen: None, pay, dated, loose: false }
    }
    pub(crate) fn only(&self, tags: Tags) -> bool { self.tags & !tags == 0 }
}

pub(crate) struct Gen<'a> {
    pub(crate) code: Vec<u8>,
    pub(crate) locals: Vec<ValType>,
    /// Locals of each type, used again once a branch is over.
    pub(crate) ints: Vec<u32>,
    pub(crate) floats: Vec<u32>,
    pub(crate) next: (usize, usize),
    pub(crate) shape: &'a Lowered,
    /// Tags each input can have in the version being written.
    pub(crate) tags: Vec<Tags>,
    /// Locals already holding an input's tag.
    pub(crate) read: Vec<Option<u32>>,
    /// Locals with the addresses of an input's first tag and payload.
    pub(crate) at: Vec<(u32, u32)>,
    pub(crate) strings: u32,
    pub(crate) slots: u32,
    pub(crate) what: Use,
}
// Parameters, then the locals every kernel has.
const FRAME: u32 = 0;
const N: u32 = 1;
const ROW: u32 = 2;
const ROW8: u32 = 3;
const OUT_TAG: u32 = 4;
const OUT_PAY: u32 = 5;

fn kernel(shape: &Lowered, what: Use) -> Function {
    let known = |v: &Value| is(match v {
        Value::Blank {} => tag::BLANK, Value::Number { .. } => tag::NUMBER, Value::Text { .. } => tag::TEXT, Value::Bool { .. } => tag::YES_NO,
        Value::Date { .. } => tag::DATE, Value::Problem { .. } => tag::PROBLEM, Value::Waiting {} => tag::WAITING, Value::List { .. } => tag::LIST,
    });
    let tags: Vec<Tags> = shape.inputs.iter().map(|i| match &i.source { Source::Const(v) => known(v), Source::List(_) => is(tag::LIST), _ => ANY }).collect();
    let frame = shape.frame();
    let mut g = Gen {
        code: vec![], locals: vec![I32; 4], ints: vec![], floats: vec![], next: (0, 0), shape, read: vec![None; tags.len()], tags, at: vec![],
        strings: frame.strings, slots: frame.strings + 8, what,
    };
    g.s().global_get(0).i32_const(0).i32_le_s().if_(BlockType::Empty).i32_const(1).return_().end().global_get(0).i32_const(1).i32_sub().global_set(0);
    g.s().local_get(FRAME).i32_load(mem(8, 2)).local_set(OUT_TAG).local_get(FRAME).i32_load(mem(12, 2)).local_set(OUT_PAY);
    for (j, input) in shape.inputs.iter().enumerate() {
        let (t, p, at) = (g.fresh(I32), g.fresh(I32), 16 + 8 * j as u32);
        g.at.push((t, p));
        g.s().local_get(FRAME).i32_load(mem(at, 2)).local_set(t).local_get(FRAME).i32_load(mem(at + 4, 2));
        if input.fixed { g.s().i32_const(-2).i32_and(); }
        g.s().local_set(p);
    }
    g.s().loop_(BlockType::Empty);
    let mut marks = vec![false; g.tags.len()];
    if shape.steps <= TWICE { numeric(&shape.nodes, false, &shape.inputs, &mut marks) }
    let quick: Vec<usize> = (0..marks.len()).filter(|&j| marks[j] && g.tags[j] == ANY).collect();
    if quick.is_empty() {
        g.row();
    } else {
        // Blank and number are tags 0 and 1, so one test covers all inputs.
        for (k, &j) in quick.iter().enumerate() { let t = g.input_tag(j); g.s().local_get(t); if k > 0 { g.s().i32_or(); } }
        g.s().i32_const(2).i32_lt_u().if_(BlockType::Empty);
        let (next, read, all) = (g.next, g.read.clone(), g.tags.clone());
        for &j in &quick { g.tags[j] = BLANKS | NUMBERS }
        g.row();
        g.s().else_();
        (g.next, g.read, g.tags) = (next, read, all);
        g.row();
        g.s().end();
    }
    g.s().local_get(ROW8).i32_const(8).i32_add().local_set(ROW8).local_get(ROW).i32_const(1).i32_add().local_tee(ROW).local_get(N).i32_lt_u().br_if(0).end().i32_const(0).end();
    let mut f = Function::new_with_locals_types(g.locals);
    f.raw(g.code);
    f
}

impl Gen<'_> {
    pub(crate) fn s(&mut self) -> InstructionSink<'_> { InstructionSink::new(&mut self.code) }
    fn fresh(&mut self, t: ValType) -> u32 { self.locals.push(t); self.locals.len() as u32 + 1 }
    pub(crate) fn int(&mut self) -> u32 {
        if self.next.0 == self.ints.len() { let l = self.fresh(I32); self.ints.push(l) }
        self.next.0 += 1;
        self.ints[self.next.0 - 1]
    }
    fn float(&mut self) -> u32 {
        if self.next.1 == self.floats.len() { let l = self.fresh(F64); self.floats.push(l) }
        self.next.1 += 1;
        self.floats[self.next.1 - 1]
    }

    // Putting parts of a value on the stack

    fn input_tag(&mut self, j: usize) -> u32 {
        if let Some(l) = self.read[j] { return l }
        let (l, at) = (self.int(), self.at[j].0);
        self.s().local_get(at);
        if !self.shape.inputs[j].fixed { self.s().local_get(ROW).i32_add(); }
        self.s().i32_load8_u(mem(0, 0)).local_set(l);
        self.read[j] = Some(l);
        l
    }
    /// The tag as others see it.
    pub(crate) fn tag(&mut self, v: Val) {
        match (v.tag, v.seen) {
            (Tag::Known(k), _) => { self.s().i32_const(k as i32); }
            (Tag::Local(l), None) => { self.s().local_get(l); }
            (Tag::Local(l), Some(k)) => { self.s().i32_const(k as i32).local_get(l).local_get(l).i32_const(4).i32_lt_u().select(); }
        }
    }
    /// The tag as it is, which is enough to tell numbers from the rest.
    fn raw(&mut self, v: Val) { self.tag(Val { seen: None, ..v }) }
    pub(crate) fn pay(&mut self, v: Val) {
        match v.pay {
            Pay::F(l) => { self.s().local_get(l); }
            Pay::B(l) => { self.s().local_get(l).f64_convert_i32_u(); }
            Pay::K(b) => { self.s().f64_const(bits(b)); }
            Pay::In(j) => {
                let at = self.at[j].1;
                self.s().local_get(at);
                if !self.shape.inputs[j].fixed { self.s().local_get(ROW8).i32_add(); }
                self.s().f64_load(mem(0, 3));
            }
        }
    }
    /// For a value whose tag is yes or no.
    pub(crate) fn truth(&mut self, v: Val) {
        if let Pay::B(l) = v.pay { self.s().local_get(l); return }
        self.pay(v);
        self.s().f64_const(num(0.0)).f64_ne();
    }
    fn problem(&mut self, code: ProblemCode) { self.s().f64_const(bits(problem::here(code))); }
    fn finite(&mut self, p: u32) { self.s().local_get(p).f64_abs().f64_const(num(f64::INFINITY)).f64_lt(); }
    fn slots(&mut self) { let at = self.slots; self.s().local_get(FRAME).i32_const(at as i32).i32_add(); }

    // Library calls

    fn answer(&mut self, r: u32, p: u32) {
        let at = self.slots;
        self.s().local_get(FRAME).i32_load8_u(mem(at, 0)).local_set(r).local_get(FRAME).f64_load(mem(at + 8, 3)).local_set(p);
    }
    fn one(&mut self, place: u32, r: u32, p: u32) {
        self.slots();
        self.s().i32_const(place as i32).local_get(r).local_get(p).call(ONE).local_set(p).local_set(r);
    }
    /// Calls `f` for `a` and `b` with what is on the stack before them, and gives the locals of the answer.
    fn both(&mut self, f: u32, a: Val, b: Val) -> (u32, u32) {
        self.tag(a); self.pay(a); self.tag(b); self.pay(b);
        let (r, p) = (self.int(), self.float());
        self.s().call(f).local_set(p).local_set(r);
        (r, p)
    }

    // Values

    /// Copies the tag and payload to locals that may be changed.
    fn locals(&mut self, v: Val) -> (u32, u32) {
        let (r, p) = (self.int(), self.float());
        self.tag(v); self.s().local_set(r);
        self.pay(v); self.s().local_set(p);
        (r, p)
    }
    /// Turns a number nobody has checked into a number or a problem.
    pub(crate) fn settle(&mut self, v: Val) -> Val {
        if !v.loose { return v }
        let (r, p) = self.locals(v);
        self.finite(p);
        self.s().i32_eqz().if_(BlockType::Empty).i32_const(tag::PROBLEM as i32).local_set(r);
        self.problem(ProblemCode::Number);
        self.s().local_set(p).end();
        Val { dated: v.dated, ..Val::new(v.tags | PROBLEMS, Tag::Local(r), Pay::F(p)) }
    }
    /// A number, a problem or waiting.
    fn number(&mut self, v: Val) -> Val {
        if v.only(COUNTS) { return Val { tags: NUMBERS, tag: Tag::Known(tag::NUMBER), seen: None, ..v } }
        if v.only(STUCK) { return v }
        let tags = NUMBERS | v.tags & STUCK;
        if v.only(COUNTS | STUCK) { return Val { tags, seen: Some(tag::NUMBER), ..v } }
        let (r, p) = self.locals(v);
        // Not a number, a problem or waiting: text or a list.
        self.s().local_get(r).i32_const(4).i32_ge_u();
        if v.tags & STUCK != 0 { self.s().local_get(r).i32_const(-2).i32_and().i32_const(6).i32_ne().i32_and(); }
        self.s().if_(BlockType::Empty);
        self.one(NUMBER, r, p);
        self.s().end();
        Val { tags: tags | PROBLEMS, tag: Tag::Local(r), seen: Some(tag::NUMBER), pay: Pay::F(p), dated: v.dated, loose: false }
    }
    pub(crate) fn yes_no(&mut self, v: Val) -> Val {
        let v = self.settle(v);
        if v.only(BOOLS) || v.only(STUCK) { return v }
        let truth = |g: &mut Self| {
            g.pay(v);
            g.s().f64_const(num(0.0)).f64_ne();
            if v.tags & DATES != 0 { g.tag(v); g.s().i32_const(tag::DATE as i32).i32_eq().i32_or(); }
        };
        if v.only(COUNTS) {
            let b = self.int();
            truth(self);
            self.s().local_set(b);
            return Val::new(BOOLS, Tag::Known(tag::YES_NO), Pay::B(b));
        }
        let (r, p) = self.locals(v);
        let ask = !v.only(COUNTS | STUCK);
        self.s().local_get(r).i32_const(4).i32_lt_u().if_(BlockType::Empty);
        truth(self);
        self.s().f64_convert_i32_u().local_set(p).i32_const(tag::YES_NO as i32).local_set(r);
        if ask {
            self.s().else_().local_get(r).i32_const(-2).i32_and().i32_const(6).i32_ne().if_(BlockType::Empty);
            self.one(YES_NO, r, p);
            self.s().end();
        }
        self.s().end();
        Val::new(BOOLS | v.tags & STUCK | if ask { PROBLEMS } else { 0 }, Tag::Local(r), Pay::F(p))
    }
    fn text(&mut self, v: Val) -> Val {
        let v = self.settle(v);
        if v.only(TEXTS | STUCK) { return v }
        let (r, p) = self.locals(v);
        // Tags 4 to 7 stay.
        self.s().local_get(r).i32_const(4).i32_sub().i32_const(4).i32_ge_u().if_(BlockType::Empty);
        self.one(TEXT, r, p);
        self.s().end();
        Val::new(TEXTS | PROBLEMS | v.tags & STUCK, Tag::Local(r), Pay::F(p))
    }
    fn date(&mut self, v: Val) -> Val {
        let v = self.settle(v);
        if v.only(DATES) || v.only(STUCK) { return v }
        if v.only(BLANKS | NUMBERS | DATES) { return Val::new(DATES, Tag::Known(tag::DATE), v.pay) }
        let (r, p) = self.locals(v);
        self.s().local_get(r).i32_const(4).i32_lt_u().local_get(r).i32_const(tag::YES_NO as i32).i32_ne().i32_and().if_(BlockType::Empty)
            .i32_const(tag::DATE as i32).local_set(r).else_().local_get(r).i32_const(-2).i32_and().i32_const(6).i32_ne().if_(BlockType::Empty);
        self.one(DATE, r, p);
        self.s().end().end();
        Val::new(DATES | PROBLEMS | v.tags & STUCK, Tag::Local(r), Pay::F(p))
    }
    /// `a` as a number, seen as a date.
    fn as_date(&mut self, v: Val) -> Val {
        let v = self.number(v);
        if v.only(STUCK) { return v }
        let tags = v.tags & !NUMBERS | DATES;
        let tag = if tags == DATES { Tag::Known(tag::DATE) } else { v.tag };
        Val { tags, tag, seen: Some(tag::DATE), dated: Dated::Yes, ..v }
    }

    /// Whether adding or subtracting gives a date: known, or on the stack.
    fn dated(&mut self, how: Math, a: Dated, b: Dated) -> Option<bool> {
        let test = |g: &mut Self, d| match d { Dated::If(l) => { g.s().local_get(l).i32_const(tag::DATE as i32).i32_eq(); } d => { g.s().i32_const((d == Dated::Yes) as i32); } };
        let (yes, no) = (Dated::Yes, Dated::No);
        match how {
            Math::Add if a == no && b == no || a == yes && b == yes => Some(false),
            Math::Add if a == no && b == yes || a == yes && b == no => Some(true),
            Math::Add => { test(self, a); test(self, b); self.s().i32_ne(); None }
            Math::Sub if a == no || b == yes => Some(false),
            Math::Sub if a == yes && b == no => Some(true),
            Math::Sub => { test(self, a); test(self, b); self.s().i32_gt_u(); None }
            _ => Some(false),
        }
    }
    fn math(&mut self, how: Math, a: Val, b: Val) -> Val {
        let (mut a, mut b) = (self.number(a), self.number(b));
        // An infinite divisor would give a good-looking 0.
        if how == Math::Div { b = self.settle(b) }
        let p = if a.only(NUMBERS) && b.only(NUMBERS) && how != Math::Pow {
            let p = self.float();
            self.pay(a); self.pay(b);
            work(&mut self.s(), how);
            self.s().local_set(p);
            p
        } else {
            (a, b) = (self.settle(a), self.settle(b));
            self.slots();
            self.s().i32_const(how as i32);
            // A number that was a date goes as one.
            let as_was = |v: Val| match (v.dated, v.tag) {
                (Dated::If(_), _) => Val { seen: None, ..v },
                (Dated::Yes, Tag::Known(_)) => Val { tag: Tag::Known(tag::DATE), ..v },
                (Dated::Yes, _) => Val { seen: Some(tag::DATE), ..v },
                _ => v,
            };
            let (r, p) = self.both(MATH, as_was(a), as_was(b));
            let dates = matches!(how, Math::Add | Math::Sub) && (a.dated, b.dated) != (Dated::No, Dated::No);
            return Val::new(NUMBERS | PROBLEMS | if dates { DATES } else { 0 } | (a.tags | b.tags) & WAITS, Tag::Local(r), Pay::F(p));
        };
        if how != Math::Div {
            let v = match self.dated(how, a.dated, b.dated) {
                Some(d) => Val::new(if d { DATES } else { NUMBERS }, Tag::Known(0), Pay::F(p)),
                None => { let r = self.int(); self.s().i32_const(1).i32_shl().i32_const(1).i32_or().local_set(r); Val::new(NUMBERS | DATES, Tag::Local(r), Pay::F(p)) }
            };
            return Val { loose: true, ..v };
        }
        // Dividing by zero never gives a finite number, so one test finds both problems.
        let r = self.int();
        self.s().i32_const(tag::NUMBER as i32).local_set(r);
        self.finite(p);
        self.s().i32_eqz().if_(BlockType::Empty).i32_const(tag::PROBLEM as i32).local_set(r);
        self.problem(ProblemCode::Div0);
        self.problem(ProblemCode::Number);
        self.pay(b);
        self.s().f64_const(num(0.0)).f64_eq();
        if a.loose { self.pay(a); self.s().f64_abs().f64_const(num(f64::INFINITY)).f64_lt().i32_and(); }
        self.s().select().local_set(p).end();
        Val::new(NUMBERS | PROBLEMS, Tag::Local(r), Pay::F(p))
    }
    fn neg(&mut self, v: Val) -> Val {
        let v = self.number(v);
        if v.only(STUCK) { return v }
        let p = self.float();
        // 0 - x, unlike -x, never gives minus zero.
        if v.only(NUMBERS) {
            self.s().f64_const(num(0.0));
            self.pay(v);
            self.s().f64_sub().local_set(p);
            return Val { pay: Pay::F(p), dated: Dated::No, ..v };
        }
        self.pay(v);
        self.s().local_set(p);
        self.raw(v);
        self.s().i32_const(4).i32_lt_u().if_(BlockType::Empty).f64_const(num(0.0)).local_get(p).f64_sub().local_set(p).end();
        Val { pay: Pay::F(p), dated: Dated::No, ..v }
    }
    fn not(&mut self, v: Val) -> Val {
        let v = self.yes_no(v);
        if v.only(STUCK) { return v }
        if v.only(BOOLS) {
            let b = self.int();
            self.truth(v);
            self.s().i32_eqz().local_set(b);
            return Val::new(BOOLS, v.tag, Pay::B(b));
        }
        let p = self.float();
        self.pay(v);
        self.s().local_set(p);
        self.tag(v);
        self.s().i32_const(tag::YES_NO as i32).i32_eq().if_(BlockType::Empty).f64_const(num(1.0)).local_get(p).f64_sub().local_set(p).end();
        Val { pay: Pay::F(p), ..v }
    }
    fn is_problem(&mut self, v: Val) -> Val {
        let v = self.settle(v);
        let b = self.int();
        self.tag(v);
        self.s().i32_const(tag::PROBLEM as i32).i32_eq().local_set(b);
        if v.tags & WAITS == 0 { return Val::new(BOOLS, Tag::Known(tag::YES_NO), Pay::B(b)) }
        let (r, p) = (self.int(), self.float());
        self.s().local_get(b).f64_convert_i32_u().local_set(p).i32_const(tag::WAITING as i32).i32_const(tag::YES_NO as i32);
        self.tag(v);
        self.s().i32_const(tag::WAITING as i32).i32_eq().select().local_set(r);
        Val::new(BOOLS | WAITS, Tag::Local(r), Pay::F(p))
    }

    fn compare(&mut self, how: How, a: Val, b: Val) -> Val {
        let (a, b) = (self.settle(a), self.settle(b));
        // Numbers, dates and blanks compare as numbers.
        if how != How::Contains && (a.only(COUNTS & !BOOLS) && b.only(COUNTS & !BOOLS) || a.only(BOOLS) && b.only(BOOLS)) {
            let (x, y, t) = (self.float(), self.float(), self.int());
            self.pay(a); self.s().local_set(x);
            self.pay(b); self.s().local_set(y);
            apart(&mut self.s(), x, y);
            self.s().if_(BlockType::Result(I32));
            match how {
                How::Same => self.s().i32_const(0),
                How::Differs => self.s().i32_const(1),
                How::Less | How::AtMost => self.s().local_get(x).local_get(y).f64_lt(),
                _ => self.s().local_get(x).local_get(y).f64_gt(),
            };
            self.s().else_();
            self.slots();
            self.s().i32_const(how as i32).local_get(x).local_get(y).call(CLOSE).end().local_set(t);
            return Val::new(BOOLS, Tag::Known(tag::YES_NO), Pay::B(t));
        }
        self.slots();
        let home = self.strings;
        self.s().local_get(FRAME).i32_load(mem(home, 2)).i32_const(how as i32);
        let (r, p) = self.both(ORDER, a, b);
        Val::new(BOOLS | PROBLEMS | (a.tags | b.tags) & WAITS, Tag::Local(r), Pay::F(p))
    }
    fn join(&mut self, a: Val, b: Val) -> Val {
        let (a, b) = (self.settle(a), self.settle(b));
        self.slots();
        self.s().i32_const(JOIN as i32).i32_const(0);
        let (r, p) = self.both(TWO, a, b);
        Val::new(TEXTS | PROBLEMS | (a.tags | b.tags) & WAITS, Tag::Local(r), Pay::F(p))
    }
    fn library(&mut self, func: u16, args: &[Option<Val>], only: Option<Val>) -> Val {
        let args: Vec<Option<Val>> = args.iter().chain(&only.map(Some)).map(|a| a.map(|v| self.settle(v))).collect();
        for (i, a) in args.iter().enumerate() {
            let at = self.slots + 16 * (i as u32 + 1);
            self.s().local_get(FRAME);
            match a { Some(v) => { self.tag(*v); self.s().i64_extend_i32_u(); } None => { self.s().i64_const(tag::EMPTY as i64); } }
            self.s().i64_store(mem(at, 3)).local_get(FRAME);
            match a { Some(v) => self.pay(*v), None => { self.s().f64_const(num(0.0)); } }
            self.s().f64_store(mem(at + 8, 3));
        }
        let count = if only.is_some() { args.len() as u32 - 1 + ONLY } else { args.len() as u32 };
        self.slots();
        self.s().i32_const(16).i32_add().i32_const(count as i32);
        self.slots();
        self.s().i32_const(func as i32).call_indirect(0, LIBRARY);
        let (r, p) = (self.int(), self.float());
        self.answer(r, p);
        Val::new(ANY, Tag::Local(r), Pay::F(p))
    }

    // Branches

    /// Writes nodes to a piece of code of their own.
    fn branch(&mut self, nodes: &Nodes) -> (Vec<u8>, Val) {
        let (code, read) = (std::mem::take(&mut self.code), self.read.clone());
        let v = self.list(nodes);
        self.read = read;
        (std::mem::replace(&mut self.code, code), v)
    }
    /// Adds to a piece of code.
    fn onto(&mut self, code: Vec<u8>, f: impl FnOnce(&mut Self)) -> Vec<u8> {
        let mine = std::mem::replace(&mut self.code, code);
        f(self);
        std::mem::replace(&mut self.code, mine)
    }
    fn pick(&mut self, test: Val, yes: &Nodes, no: &Nodes) -> Val {
        let test = self.yes_no(test);
        let start = self.next;
        let (y_code, mut y) = self.branch(yes);
        let after = self.next;
        self.next = start;
        let (n_code, mut n) = self.branch(no);
        // The answer's locals must not be ones that either side's answer is still in.
        self.next = (after.0.max(self.next.0), after.1.max(self.next.1));
        let stuck = test.tags & STUCK;
        let mut loose = y.loose || n.loose;
        let (mut y_code, mut n_code) = (y_code, n_code);
        if loose && (stuck != 0 || !(y.only(COUNTS) && n.only(COUNTS))) {
            y_code = self.onto(y_code, |g| y = g.settle(y));
            n_code = self.onto(n_code, |g| n = g.settle(n));
            loose = false;
        }
        let tags = y.tags | n.tags | stuck;
        let r = if tags.count_ones() > 1 { Some(self.int()) } else { None };
        let pay = if tags == BOOLS { Pay::B(self.int()) } else { Pay::F(self.float()) };
        let to = |g: &mut Self, v: Val| {
            match pay { Pay::B(l) => { g.truth(v); g.s().local_set(l); } Pay::F(l) => { g.pay(v); g.s().local_set(l); } _ => unreachable!() }
            if let Some(r) = r { g.tag(v); g.s().local_set(r); }
        };
        y_code = self.onto(y_code, |g| to(g, y));
        n_code = self.onto(n_code, |g| to(g, n));
        if stuck != 0 { self.tag(test); self.s().i32_const(tag::YES_NO as i32).i32_eq().if_(BlockType::Empty); }
        self.truth(test);
        self.s().if_(BlockType::Empty);
        self.code.extend(y_code);
        self.s().else_();
        self.code.extend(n_code);
        self.s().end();
        if stuck != 0 { self.s().else_(); to(self, test); self.s().end(); }
        Val { loose, ..Val::new(tags, Tag::Local(r.unwrap_or(0)), pay) }
    }
    fn catch(&mut self, attempt: &Nodes, other: &Nodes, only_none: bool) -> Val {
        // The attempt always runs, so what it has read stays read.
        let a = self.list(attempt);
        let a = self.settle(a);
        // A nested list hands over its answer as seen, not what it was before.
        if a.tags & PROBLEMS == 0 { return Val { dated: if a.tags & DATES == 0 { Dated::No } else { a.dated }, ..a } }
        let (r, p) = self.locals(a);
        let next = self.next;
        self.s().local_get(r).i32_const(tag::PROBLEM as i32).i32_eq();
        if only_none { self.s().local_get(p).i64_reinterpret_f64().i32_wrap_i64().i32_const(0xFF).i32_and().i32_const(ProblemCode::None as i32).i32_eq().i32_and(); }
        self.s().if_(BlockType::Empty);
        let (code, o) = self.branch(other);
        self.code.extend(code);
        let o = self.settle(o);
        self.pay(o); self.s().local_set(p);
        self.tag(o); self.s().local_set(r).end();
        self.next = next;
        let kept = if only_none { a.tags } else { a.tags & !PROBLEMS };
        Val::new(kept | o.tags, Tag::Local(r), Pay::F(p))
    }

    /// Writes nodes and gives the answer of the last.
    pub(crate) fn list(&mut self, nodes: &Nodes) -> Val {
        let live = live(nodes);
        let mut vals: Vec<Option<Val>> = vec![None; nodes.len()];
        let mut last = Val::new(BLANKS, Tag::Known(tag::BLANK), Pay::K(0));
        for (i, node) in nodes.iter().enumerate() {
            if !live[i] { continue }
            let val = |a: usize| vals[a].expect("a step uses only earlier ones");
            last = match node {
                Node::In(j) => {
                    let tags = self.tags[*j];
                    let t = if tags.count_ones() == 1 { Tag::Known(0) } else { Tag::Local(self.input_tag(*j)) };
                    Val::new(tags, t, Pay::In(*j))
                }
                Node::Num(a) => self.number(val(*a)),
                Node::YesNo(a) => self.yes_no(val(*a)),
                Node::Text(a) => self.text(val(*a)),
                Node::Date(a) => self.date(val(*a)),
                Node::ToDate(a) => self.as_date(val(*a)),
                Node::Neg(a) => self.neg(val(*a)),
                Node::Not(a) => self.not(val(*a)),
                Node::IsProblem(a) => self.is_problem(val(*a)),
                Node::Math(how, a, b) => self.math(*how, val(*a), val(*b)),
                Node::Join(a, b) => self.join(val(*a), val(*b)),
                Node::Cmp(how, a, b) => self.compare(*how, val(*a), val(*b)),
                Node::Pick { test, yes, no } => self.pick(val(*test), yes, no),
                Node::Catch { attempt, other, only_none } => self.catch(attempt, other, *only_none),
                Node::Lib { func, args, only } => {
                    let args: Vec<Option<Val>> = args.iter().map(|&a| (a != EMPTY).then(|| val(a))).collect();
                    self.library(*func, &args, only.map(val))
                }
            };
            vals[i] = Some(last);
        }
        last
    }

    /// Works out one row and writes it, the payload before the tag.
    fn row(&mut self) {
        let shape = self.shape;
        let v = self.list(&shape.nodes);
        let cell = self.what == Use::Cell;
        let store = |g: &mut Self, v: Val| {
            g.s().local_get(OUT_PAY).local_get(ROW8).i32_add();
            g.pay(v);
            g.s().f64_store(mem(0, 3)).local_get(OUT_TAG).local_get(ROW).i32_add();
            g.tag(v);
            // A formula whose whole answer is blank gives 0.
            if cell && v.tags & BLANKS != 0 { if v.tags == BLANKS { g.s().drop().i32_const(1); } else { let t = g.int(); g.s().local_tee(t).local_get(t).i32_eqz().i32_add(); } }
            g.s().i32_store8(mem(0, 0));
        };
        let home = self.strings;
        let finish = |g: &mut Self| { g.s().local_get(FRAME).local_get(FRAME).i32_load(mem(home, 2)).local_get(ROW); };
        if v.loose {
            let p = self.float();
            self.pay(v); self.s().local_set(p);
            self.finite(p);
            self.s().if_(BlockType::Empty);
            store(self, Val { pay: Pay::F(p), ..v });
            self.s().else_();
            let bad = Val::new(PROBLEMS, Tag::Known(tag::PROBLEM), Pay::K(problem::here(ProblemCode::Number)));
            if cell { finish(self); self.tag(bad); self.pay(bad); self.s().call(FINISH); } else { store(self, bad) }
            self.s().end();
            return;
        }
        let rare = v.tags & (is(tag::TEXT) | if cell { PROBLEMS } else { 0 });
        if rare == 0 { return store(self, v) }
        if v.tags != rare {
            self.tag(v);
            // Table text is tag 4 and a problem 6: apart from one bit, the same.
            self.s().i32_const(if rare & PROBLEMS != 0 && rare != PROBLEMS { -3 } else { -1 }).i32_and()
                .i32_const(if rare == PROBLEMS { tag::PROBLEM } else { tag::TEXT } as i32).i32_eq().if_(BlockType::Empty);
        }
        finish(self);
        self.tag(v); self.pay(v);
        self.s().call(FINISH);
        if v.tags != rare { self.s().else_(); store(self, v); self.s().end(); }
    }
}
