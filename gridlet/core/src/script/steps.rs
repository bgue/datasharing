//! From statements to the steps of C2 section 7, with names looked up. What is wrong is said here, before anything runs.
//!
//! - Expressions become the steps of section 6. There `Step::Row { col }` reads variable `col`: nothing else in a script
//!   is "this row in a column".
//! - Section 6 steps can't change anything or pause, so cells, groups of cells and calls of own functions are fetched into
//!   hidden variables first, in the order they are written. Where a call may not be needed, as after `and`, the choice
//!   becomes a jump.
use super::read::{Block, Dialog, Expr, Function, Kind as Asked, Script, Shows, Stmt, What};
use super::{places as help, words, Book, Mistake};
use crate::c1::{ProblemCode, Value};
use crate::codegen::EMPTY;
use crate::ir::{How, Step, Steps};
use crate::patter::{BinOp, Input, Kind, Role, N};
use crate::values::{self, Kind as Takes};
use crate::maps::{HashMap, HashSet};

pub type Var = u32;
pub type Label = u32;
/// Cells side by side. `rows`: none for the data rows, whatever they are when it is used.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Area { pub sheet: u16, pub col: u32, pub cols: u32, pub rows: Option<(u32, u32)> }
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Place {
    /// See `super::pack`.
    Cell(u64),
    /// A column of the row in a variable, known to be on that column's sheet.
    Column { row: Var, col: u32 },
}
/// An input of a helper.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum H { No, Num(u32), Var(Var), Frame }
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Arg { Var(Var), Blank, /** The function uses its own value. */ LeftOut }
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Turn { Count, Row(u16), Item(Var) }
#[derive(Clone, Debug, PartialEq)]
pub enum Op {
    Line,
    /// `keep`: a problem is an answer like any other. Without it the script fails there.
    Set { to: Var, steps: Steps, keep: bool },
    /// Jumps if the answer is no.
    Unless { steps: Steps, to: Label },
    /// Jumps if this input was given.
    Given { input: Var, to: Label },
    /// Fails if this is a whole row.
    Plain(Var),
    /// Fails if this is a problem, which only an item of a list can be.
    Sound(Var),
    /// The same value under another name. Fails if it is a whole row.
    Same { to: Var, from: Var },
    /// Jumps if this is a list.
    Listy { v: Var, to: Label },
    /// Jumps if this row has been deleted.
    Gone { row: Var, to: Label },
    /// Has the runner do something, and fails if it says so.
    Help { place: u32, args: [H; 3] },
    Read { to: Var, place: Place },
    Write { place: Place, from: Var },
    /// A group of cells as a list that lives in the sheet itself. Only for hidden variables.
    Group { to: Var, area: u32 },
    List { to: Var, items: Vec<Var> },
    /// The first and last row to visit, the first less one.
    Rows { sheet: u16, at: Var, last: Var },
    /// The same for items. One value becomes a list of one, and blank an empty one.
    Items { list: Var, at: Var, last: Var },
    /// The next turn of a `repeat`, or on to `end`.
    Next { turn: Turn, at: Var, last: Var, x: Option<Var>, end: Label },
    Label(Label), Jump(Label),
    /// Takes one. Out of fuel, it pauses, to go on at the label.
    Fuel(Label),
    Call { func: u32, args: Vec<Arg>, to: Var, resume: Label },
    Note(Var),
    /// Hands request number `ask` to the outside.
    Pause { ask: u32, to: Option<Var>, resume: Label },
    Mark(u32), Keep(u32),
    Give(Option<Var>), Stop,
}
/// Where a problem goes: which `try`, its `otherwise`, and the variable for the message.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Catch { pub level: u32, pub to: Label, pub says: Option<Var> }
#[derive(Clone, Debug)]
pub struct Do { pub op: Op, pub line: u32, pub caught: Option<Catch> }
/// What a pause asks for. The variables are in the frame of the function that paused.
#[derive(Clone, Debug, PartialEq)]
pub enum Request {
    Tell(Var), Wait(Var), Ask { text: Var, kind: Asked, several: bool, from: Option<Var>, start: Option<Var> },
    /// The rows that `help::FIT` was given.
    Send(Option<String>),
    /// A service by its name, or an address.
    Call { to: Result<String, Var>, using: Option<String>, with: Var, within: Option<Var> },
    /// `with` is its record, and `id` its number.
    Dialog { with: Var, id: Var, title: Var, parts: Vec<Line>, buttons: Vec<String> },
}
/// A line of a dialog, with the variables that hold what it says now.
#[derive(Clone, Debug, PartialEq)]
pub struct Line { pub text: Var, pub when: Option<Var>, pub field: Option<Box<Field>> }
#[derive(Clone, Debug, PartialEq)]
pub struct Field { pub name: String, pub kind: Asked, pub several: bool, pub needed: bool, pub from: Option<Var> }
#[derive(Clone, Debug)]
pub struct Func {
    pub name: String, pub vars: u32, pub tries: u32, pub ops: Vec<Do>,
    /// The state of each label. Every build numbers states alike: the start is 0, then in order each label, line, call,
    /// and what follows a pause.
    pub states: Vec<u32>, pub last_state: u32,
}
#[derive(Default)]
pub struct Plan { pub funcs: Vec<Func>, pub consts: Vec<Value>, pub requests: Vec<Request>, pub areas: Vec<Area>, /** Names one after another, as in `answer.data.price`, or side by side in a record. */ pub paths: Vec<Vec<String>> }

/// Variables of one function, hidden ones included. 150 frames of them must fit in memory.
const MOST_VARS: u32 = 2000;
const MOST_OPS: usize = 20_000;
/// Links of `otherwise`, `ifs` and the like, each a list inside the one before.
const CHAIN: usize = 100;
const DOUBTFUL: [&str; 11] = ["colour", "color", "font", "size", "style", "format", "fill", "ink", "bold", "italic", "look"];

struct Sig { index: u32, name: String, inputs: Vec<(String, bool)> }

pub fn plan(script: &Script, book: &dyn Book) -> Result<Plan, Vec<Mistake>> {
    let mut m = vec![];
    let mut sigs: HashMap<&str, Sig> = HashMap::default();
    for (i, f) in script.functions.iter().enumerate() {
        let wrong = |sentence| Mistake { line: f.line, at: 0, end: 0, sentence };
        if values::find(&f.name).is_some() || matches!(f.name.as_str(), "list" | "record" | "user") { m.push(wrong(words::built_in(&f.name))) }
        let sig = Sig { index: i as u32, name: f.name.clone(), inputs: f.inputs.iter().map(|(n, d)| (n.clone(), d.is_some())).collect() };
        if sigs.insert(&f.name, sig).is_some() { m.push(wrong(words::same_name(&f.name))) }
    }
    let mut plan = Plan::default();
    for f in &script.functions { let f = Maker::new(book, &sigs, &mut plan, &mut m, Some(f), script).func(&f.name, f.line, &f.inputs, &f.body); plan.funcs.push(f) }
    for (i, d) in script.dialogs.iter().enumerate() {
        if script.dialogs[..i].iter().any(|x| x.name.to_lowercase() == d.name.to_lowercase()) { m.push(Mistake { line: d.line, at: 0, end: 0, sentence: words::same_name(&d.name) }) }
        let f = Maker::new(book, &sigs, &mut plan, &mut m, None, script).dialog(d);
        plan.funcs.push(f)
    }
    for h in &script.handlers { let f = Maker::new(book, &sigs, &mut plan, &mut m, None, script).func("", h.line, &if let super::read::Event::Reply(_) = h.event { vec![("reply".to_string(), None)] } else { vec![] }, &h.body); plan.funcs.push(f) }
    if m.is_empty() { Ok(plan) } else {
        super::in_order(&mut m);
        // `add` looks at its place twice.
        m.dedup();
        Err(m)
    }
}

/// What a variable holds when it is a row.
#[derive(Clone, Copy, PartialEq)]
enum Rowy { Never, Maybe, On(u16) }
/// What an expression names, when it is more than a value.
enum Named { Var(Var, Rowy), /** In a row or a record that is only known when it runs. */ Path(Var, u32), Place(Place), Area(Area), Problem }

struct Maker<'a> {
    book: &'a dyn Book, sigs: &'a HashMap<&'a str, Sig>, plan: &'a mut Plan, mistakes: &'a mut Vec<Mistake>,
    /// Else a handler.
    function: bool,
    vars: HashMap<String, Var>, rowy: Vec<Rowy>, /** Those of a `repeat for each`. */ items: HashSet<Var>,
    ops: Vec<Do>, labels: u32,
    /// Hidden variables in use, and the most there have been.
    next: Var, most: Var,
    level: u32, tries: u32, catch: Option<Catch>, problem: Option<Var>,
    /// Variables of the `repeat for each` around this. Inside, it is known whether they hold rows, and of which sheet.
    turning: Vec<Var>,
    /// Where `stop repeating` goes, and inside how many `try`.
    loops: Vec<(Label, u32)>,
    line: u32,
    /// As in `Script`.
    records: bool, deletes: bool,
    script: &'a Script,
    /// The fields of the dialog this is.
    fields: Option<Vec<String>>,
}
/// An expression being worked on, with the nodes that call own functions marked.
struct Ex<'e> { x: &'e Expr, calls: Vec<bool> }

/// None: a mistake has been noted.
type Maybe<T> = Option<T>;

fn push(out: &mut Steps, s: Step) -> usize { out.push(s); out.len() - 1 }
fn constant(out: &mut Steps, v: Value) -> usize { push(out, Step::Const(v)) }
fn number(v: f64) -> Step { Step::Const(Value::Number { v }) }
fn yes_no(v: bool) -> Step { Step::Const(Value::Bool { v }) }

/// Every name a block gives a value to. The second list has those that are rows of a sheet at some point.
fn names<'b>(b: &'b Block, set: &mut Vec<&'b str>, each: &mut Vec<&'b str>) {
    fn target(x: &Expr) -> Option<&str> { match x.tree.nodes.last().map(|n| &n.kind) { Some(Kind::Name(n)) => Some(n), _ => None } }
    for s in b {
        match &s.what {
            What::Set(p, _) | What::Ask { into: p, .. } | What::Call { into: Some(p), .. } | What::Open { into: Some(p), .. } => set.extend(target(p)),
            What::If(parts, other) => { for (_, b) in parts { names(b, set, each) } names(other, set, each) }
            What::Times(_, b) | What::While(_, b) => names(b, set, each),
            What::Each(x, _, b) => { each.push(x); names(b, set, each) }
            What::Try(a, b) => { names(a, set, each); names(b, set, each) }
            _ => {}
        }
    }
}

impl<'a> Maker<'a> {
    fn new(book: &'a dyn Book, sigs: &'a HashMap<&'a str, Sig>, plan: &'a mut Plan, mistakes: &'a mut Vec<Mistake>, f: Option<&Function>, script: &'a Script) -> Self {
        Maker {
            book, sigs, plan, mistakes, function: f.is_some(), vars: HashMap::default(), rowy: vec![], items: HashSet::default(), ops: vec![], labels: 0, next: 0, most: 0,
            level: 0, tries: 0, catch: None, problem: None, turning: vec![], loops: vec![], line: f.map_or(0, |f| f.line), records: script.records, deletes: script.deletes, script, fields: None,
        }
    }
    fn func(mut self, name: &str, line: u32, inputs: &[(String, Option<Expr>)], body: &Block) -> Func {
        self.line = line;
        let (mut set, mut each) = (vec![], vec![]);
        names(body, &mut set, &mut each);
        // Variable 0 of a handler is the row the runner was given. Then comes a reply, if it is about one.
        if !self.function { self.declare("row", Rowy::Maybe) }
        for (i, _) in inputs { self.declare(i, Rowy::Maybe) }
        for n in set { self.declare(n, Rowy::Never) }
        for n in each { self.declare(n, Rowy::Maybe); let v = self.vars[&n.to_lowercase()]; self.rowy[v as usize] = Rowy::Maybe; self.items.insert(v); }
        self.next = self.rowy.len() as Var;
        self.most = self.next;
        for (i, (_, other)) in inputs.iter().enumerate() {
            let Some(x) = other else { continue };
            let given = self.label();
            self.op(Op::Given { input: i as Var, to: given });
            self.set(x, i as Var);
            self.op(Op::Label(given));
        }
        self.block(body);
        self.op(Op::Give(None));
        self.finish(name, line)
    }
    fn finish(self, name: &str, line: u32) -> Func {
        if self.ops.len() > MOST_OPS || self.most > MOST_VARS { self.mistakes.push(Mistake { line, at: 0, end: 0, sentence: words::TOO_LONG.into() }) }
        let (mut states, mut last_state) = (vec![0; self.labels as usize], 0);
        for d in &self.ops {
            match &d.op {
                Op::Label(l) | Op::Call { resume: l, .. } | Op::Pause { resume: l, .. } => { last_state += 1; states[*l as usize] = last_state }
                Op::Line => last_state += 1,
                _ => {}
            }
        }
        Func { name: name.into(), vars: self.most, tries: self.tries, ops: self.ops, states, last_state }
    }
    /// A dialog is a function: it shows itself, waits for the person to do something, does what belongs to that, and shows
    /// itself again, until a button ends it. Its input is a record of values to begin with, its answer one of all fields.
    fn dialog(mut self, d: &Dialog) -> Func {
        self.function = true;
        self.fields = Some(d.fields().map(str::to_lowercase).collect());
        self.line = d.line;
        self.declare(" given", Rowy::Maybe);
        self.declare("dialog", Rowy::Never);
        let (mut set, mut each) = (vec![], vec![]);
        for b in d.changes.iter().map(|c| &c.1).chain([&d.check]) { names(b, &mut set, &mut each) }
        for n in set { self.declare(n, Rowy::Never) }
        for n in each { self.declare(n, Rowy::Maybe); let v = self.vars[&n.to_lowercase()]; self.rowy[v as usize] = Rowy::Maybe; self.items.insert(v); }
        self.next = self.rowy.len() as Var;
        self.most = self.next;
        let (given, me) = (0, 1);
        let (id, title) = (self.temp(), self.temp());
        let (mut values, mut lines) = (vec![], vec![]);
        for p in &d.parts {
            self.line = p.line;
            let (text, when) = (self.temp(), p.when.as_ref().map(|_| self.temp()));
            let field = if let Shows::Field { name, kind, several, needed, from, start, .. } = &p.what {
                let v = self.temp();
                self.op(Op::Line);
                match start { Some(x) => self.set(x, v), None => self.op(Op::Set { to: v, steps: vec![if *kind == Asked::YesNo && from.is_none() { yes_no(false) } else { Step::Const(Value::Blank {}) }], keep: false }) }
                values.push(v);
                Some(Box::new(Field { name: name.clone(), kind: *kind, several: *several, needed: *needed, from: from.as_ref().map(|_| self.temp()) }))
            } else { None };
            lines.push(Line { text, when, field });
        }
        self.line = d.line;
        self.record(d.fields().map(str::to_string).collect(), values, me);
        self.help(help::BEGIN, [H::Var(me), H::Var(given), H::Var(id)]);
        let head = self.label();
        self.op(Op::Label(head));
        self.op(Op::Line);
        self.help(help::LOOK, [H::Num(1), H::No, H::Frame]);
        let blank = |m: &mut Self, to| m.op(Op::Set { to, steps: vec![Step::Const(Value::Blank {})], keep: false });
        // What can't be worked out yet, as a field is still blank, is left out.
        match &d.title { Some(x) => self.attempt(None, |m| m.convert(x, title, Step::Text), |m| blank(m, title)), None => blank(&mut self, title) }
        for (p, l) in d.parts.iter().zip(&lines) {
            self.line = p.line;
            let x = match &p.what { Shows::Text(x) => x, Shows::Field { label, .. } => label };
            self.attempt(None, |m| m.convert(x, l.text, Step::Text), |m| blank(m, l.text));
            if let (Some(x), Some(to)) = (&p.when, l.when) {
                let say = |m: &mut Self, v| m.op(Op::Set { to, steps: vec![yes_no(v)], keep: false });
                self.attempt(None, |m| { let end = m.label(); say(m, false); m.unless(x, end); say(m, true); m.op(Op::Label(end)) }, |m| say(m, false));
            }
            if let (Shows::Field { from: Some(x), .. }, Some(Some(to))) = (&p.what, l.field.as_ref().map(|f| f.from)) { self.attempt(None, |m| m.set(x, to), |m| blank(m, to)) }
        }
        self.line = d.line;
        self.help(help::LOOK, [H::Num(0), H::No, H::Frame]);
        let buttons = if d.buttons.is_empty() { vec!["OK".into(), "Cancel".into()] } else { d.buttons.clone() };
        let places: Vec<(String, u32)> = lines.iter().enumerate().filter_map(|(i, l)| Some((l.field.as_ref()?.name.to_lowercase(), i as u32))).collect();
        self.pause(Request::Dialog { with: me, id, title, parts: lines, buttons }, Some(me));
        let did = self.temp();
        for (name, b) in &d.changes {
            let Some((_, at)) = places.iter().find(|p| p.0 == *name) else { continue };
            let no = self.label();
            self.help(help::DONE, [H::Var(id), H::Num(*at), H::Var(did)]);
            self.op(Op::Unless { steps: vec![Step::Row { col: did }], to: no });
            self.block(b);
            self.op(Op::Label(no));
        }
        if !d.check.is_empty() {
            let no = self.label();
            self.help(help::DONE, [H::Var(id), H::Num(help::FIRST), H::Var(did)]);
            self.op(Op::Unless { steps: vec![Step::Row { col: did }], to: no });
            self.help(help::LOOK, [H::Num(1), H::No, H::Frame]);
            self.block(&d.check);
            self.help(help::LOOK, [H::Num(0), H::No, H::Frame]);
            self.op(Op::Label(no));
        }
        self.line = d.line;
        self.help(help::DONE, [H::Var(id), H::Num(help::OVER), H::Var(did)]);
        let again = self.label();
        self.op(Op::Unless { steps: vec![Step::Row { col: did }], to: again });
        self.help(help::SHUT, [H::Var(me), H::No, H::Var(id)]);
        self.op(Op::Give(Some(me)));
        self.op(Op::Label(again));
        self.op(Op::Fuel(head));
        self.op(Op::Jump(head));
        self.finish(&d.name, d.line)
    }
    fn declare(&mut self, name: &str, rowy: Rowy) {
        let next = self.rowy.len() as Var;
        let name = name.to_lowercase();
        if !self.vars.contains_key(&name) { self.vars.insert(name, next); self.rowy.push(rowy) }
    }

    fn op(&mut self, op: Op) { self.ops.push(Do { op, line: self.line, caught: self.catch }) }
    fn label(&mut self) -> Label { self.labels += 1; self.labels - 1 }
    fn temp(&mut self) -> Var { self.next += 1; self.most = self.most.max(self.next); self.next - 1 }
    fn wrong<T>(&mut self, e: &Ex, n: N, sentence: impl Into<String>) -> Maybe<T> {
        let node = &e.x.tree.nodes[n as usize];
        self.mistakes.push(Mistake { line: e.x.line, at: e.x.at + node.at, end: e.x.at + node.end, sentence: sentence.into() });
        None
    }
    fn wrong_line(&mut self, sentence: &str) { self.mistakes.push(Mistake { line: self.line, at: 0, end: 0, sentence: sentence.into() }) }

    // Statements

    fn block(&mut self, b: &Block) { for s in b { self.statement(s) } }
    fn statement(&mut self, s: &Stmt) {
        self.line = s.line;
        let next = self.next;
        self.statement_with(s);
        self.next = next;
    }
    fn statement_with(&mut self, s: &Stmt) {
        if !matches!(s.what, What::Times(..) | What::While(..) | What::Each(..)) { self.op(Op::Line) }
        match &s.what {
            What::Set(place, x) => { self.assign(place, |m, to| m.set(x, to)); }
            What::If(parts, other) => {
                let end = self.label();
                for (i, (test, b)) in parts.iter().enumerate() {
                    if i > 0 { self.line = test.line; self.op(Op::Line) }
                    let no = self.label();
                    self.unless(test, no);
                    self.block(b);
                    self.op(Op::Jump(end));
                    self.op(Op::Label(no));
                }
                self.block(other);
                self.op(Op::Label(end));
            }
            What::Times(n, b) => {
                let (at, last) = (self.temp(), self.temp());
                let mut steps = vec![];
                let Some(v) = self.value(&Ex::new(n, self.sigs), n.root(), &mut steps) else { return self.block(b) };
                steps.push(Step::Num(v));
                self.op(Op::Set { to: last, steps, keep: false });
                self.op(Op::Set { to: at, steps: vec![number(0.0)], keep: false });
                self.turns(b, None, |m, end| m.op(Op::Next { turn: Turn::Count, at, last, x: None, end }));
            }
            What::While(test, b) => self.turns(b, None, |m, end| m.unless(test, end)),
            What::Each(x, y, b) => self.each(x, y, b),
            What::Leave => match self.loops.last() {
                Some(&(end, level)) => { self.leave(level); self.op(Op::Jump(end)) }
                None => self.wrong_line(words::LEAVE_WHERE),
            },
            What::Undo => { self.help(help::UNDO, [H::No, H::No, H::No]); self.leave(0); self.op(Op::Stop) }
            What::Stop => { self.leave(0); self.op(Op::Stop) }
            What::Give(x) => {
                if !self.function || self.fields.is_some() { self.wrong_line(words::GIVE_WHERE) }
                let t = self.temp();
                self.set(x, t);
                self.leave(0);
                self.op(Op::Give(Some(t)));
            }
            What::Do(x) => {
                let e = Ex::new(x, self.sigs);
                let Kind::Call(name, inputs) = e.kind(x.root()) else { return };
                if self.sigs.contains_key(name.as_str()) { self.own(&e, x.root(), name, inputs); } else { let t = self.temp(); self.set(x, t) }
            }
            What::Try(a, b) => {
                let says = self.temp();
                self.attempt(Some(says), |m| m.block(a), |m| { let outer = m.problem.replace(says); m.block(b); m.problem = outer; });
            }
            What::Tell { text, quietly } => {
                let t = self.temp();
                self.convert(text, t, Step::Text);
                if *quietly { self.op(Op::Note(t)) } else { self.pause(Request::Tell(t), None) }
            }
            What::Wait(n) => { let t = self.temp(); self.convert(n, t, Step::Num); self.pause(Request::Wait(t), None) }
            What::Ask { text, kind, several, from, start, into } => {
                let t = self.temp();
                self.convert(text, t, Step::Text);
                let mut also = |x: &Option<Expr>| x.as_ref().map(|x| { let v = self.temp(); self.set(x, v); v });
                let (from, start) = (also(from), also(start));
                let ask = Request::Ask { text: t, kind: kind.unwrap_or(Asked::Text), several: *several, from, start };
                self.assign(into, |m, to| m.pause(ask, Some(to)));
            }
            What::Add(x, place) => {
                let item = self.temp();
                self.set(x, item);
                self.assign(place, |m, to| {
                    let (now, list, end) = (m.temp(), m.label(), m.label());
                    m.set(place, now);
                    m.op(Op::Listy { v: now, to: list });
                    if m.records { m.op(Op::Plain(now)); m.op(Op::Plain(item)) }
                    m.op(Op::Set { to, steps: vec![Step::Row { col: now }, Step::Row { col: item }, Step::Add(0, 1)], keep: false });
                    m.op(Op::Jump(end));
                    m.op(Op::Label(list));
                    m.help(help::APPEND, [H::Var(now), H::Var(item), H::Var(to)]);
                    m.op(Op::Label(end));
                });
            }
            What::Remove(x, place) => {
                let item = self.temp();
                self.set(x, item);
                self.assign(place, |m, to| { let now = m.temp(); m.set(place, now); m.help(help::REMOVE, [H::Var(now), H::Var(item), H::Var(to)]) });
            }
            What::Insert { sheet, at, end, with } => {
                let on = self.on(sheet, *at, *end);
                // What the new row says is worked out before it is there.
                let values: Vec<Var> = with.iter().map(|(_, x)| { let v = self.temp(); self.set(x, v); v }).collect();
                let Some(sheet) = on else { return };
                let row = self.temp();
                self.help(help::INSERT, [H::Num(sheet.into()), H::No, H::Var(row)]);
                for ((name, _), from) in with.iter().zip(values) {
                    match self.book.column(sheet, name) { Some(col) => self.op(Op::Write { place: Place::Column { row, col }, from }), None => self.wrong_line(&words::no_column(name)) }
                }
            }
            What::Delete(x) => {
                let e = Ex::new(x, self.sigs);
                let known = match e.kind(x.root()) { Kind::Name(n) => self.vars.get(&n.to_lowercase()).copied(), _ => None };
                match known.filter(|&v| self.rowy[v as usize] != Rowy::Never) { Some(v) => self.help(help::DELETE, [H::Var(v), H::No, H::No]), None => { self.wrong::<()>(&e, x.root(), words::DELETE_ROW); } }
            }
            What::Sort { sheet, by, at, end, down } => {
                let Some(on) = self.on(sheet, *at, *end) else { return };
                match self.book.column(on, by) { Some(col) => self.help(help::SORT, [H::Num(on.into()), H::Num(col), H::Num((*down).into())]), None => self.wrong_line(&words::no_column(by)) }
            }
            What::Submit(x, to) => {
                let e = Ex::new(x, self.sigs);
                let n = x.root();
                let rows = |sheet, rows| Area { sheet, col: 0, cols: 1, rows };
                let args = match e.kind(n) {
                    Kind::Name(name) => match (self.vars.get(&name.to_lowercase()), self.book.sheet(name)) {
                        (Some(&v), _) if self.rowy[v as usize] != Rowy::Never => [H::Var(v), H::Num(0), H::No],
                        (None, Some(sheet)) => { let a = self.area(rows(sheet, None)); [H::Num(a), H::Num(1), H::No] }
                        _ => { self.wrong::<()>(&e, n, words::ROWS_WHAT); return }
                    },
                    Kind::Cell(_) | Kind::On(..) | Kind::Range(..) | Kind::Rows(..) => match self.named(&e, n) {
                        Some(Named::Area(a)) => { let a = self.area(rows(a.sheet, a.rows)); [H::Num(a), H::Num(1), H::No] }
                        Some(Named::Place(Place::Cell(c))) => { let at = super::unpack(c); let a = self.area(rows(at.sheet, Some((at.row, 1)))); [H::Num(a), H::Num(1), H::No] }
                        Some(_) => { self.wrong::<()>(&e, n, words::ROWS_WHAT); return }
                        None => return,
                    },
                    _ => { self.wrong::<()>(&e, n, words::ROWS_WHAT); return }
                };
                self.help(help::FIT, args);
                self.pause(Request::Send(to.clone()), None);
                self.help(help::SENT, [H::No, H::No, H::No]);
            }
            What::Mark(x, text) => {
                let said = self.temp();
                self.convert(text, said, Step::Text);
                let e = Ex::new(x, self.sigs);
                let n = x.root();
                let what = if self.fields.is_some() { words::MARK_FIELD } else { words::MARK_WHAT };
                let (row, path) = match e.kind(n) {
                    Kind::Name(name) if self.fields.is_some() && name.eq_ignore_ascii_case("dialog") => (self.vars["dialog"], help::ALL),
                    Kind::Name(name) => match self.vars.get(&name.to_lowercase()) { Some(&v) if self.rowy[v as usize] != Rowy::Never => (v, help::ALL), _ => { self.wrong::<()>(&e, n, if self.is_field(name) { words::field(name) } else { what.into() }); return } },
                    Kind::Dot(_, name) => match self.named(&e, n) {
                        Some(Named::Place(Place::Column { row, .. })) => { let p = self.path(vec![name.clone()]); (row, p) }
                        Some(Named::Path(row, path)) => (row, path),
                        Some(_) => { self.wrong::<()>(&e, n, what); return }
                        None => return,
                    },
                    _ => { self.wrong::<()>(&e, n, what); return }
                };
                self.help(help::FAULT, [H::Var(row), H::Var(said), H::Num(path)]);
            }
            What::Open { name, at, end, with, into } => {
                let script = self.script;
                let wrong = |sentence| Mistake { line: s.line, at: *at, end: *end, sentence };
                let Some(i) = script.dialogs.iter().position(|d| d.name.to_lowercase() == name.to_lowercase()) else { self.mistakes.push(wrong(words::no_dialog(name))); return };
                if let Some((x, _)) = with.iter().find(|(x, _)| !script.dialogs[i].fields().any(|f| f.to_lowercase() == x.to_lowercase())) { self.mistakes.push(wrong(words::no_field(x))) }
                let values = with.iter().map(|(_, x)| { let v = self.temp(); self.set(x, v); v }).collect();
                let given = self.temp();
                self.record(with.iter().map(|(n, _)| n.clone()).collect(), values, given);
                let (func, to, before, resume) = ((script.functions.len() + i) as u32, self.temp(), self.label(), self.label());
                self.op(Op::Fuel(before));
                self.op(Op::Label(before));
                self.op(Op::Call { func, args: vec![Arg::Var(given)], to, resume });
                if let Some(into) = into { self.assign(into, |m, x| m.op(Op::Same { to: x, from: to })) }
            }
            What::Go(x) => self.go(x),
            What::Progress(x, y) => {
                let (a, b) = (self.temp(), self.temp());
                self.convert(x, a, Step::Num);
                self.convert(y, b, Step::Num);
                self.help(help::PROGRESS, [H::Var(a), H::Var(b), H::No]);
            }
            What::Call { to, using, with, within, into } => {
                let to = match to { Ok(name) => Ok(name.clone()), Err(x) => { let t = self.temp(); self.convert(x, t, Step::Text); Err(t) } };
                let values = with.iter().map(|(_, x)| { let v = self.temp(); self.set(x, v); v }).collect();
                let record = self.temp();
                self.record(with.iter().map(|(n, _)| n.clone()).collect(), values, record);
                let within = within.as_ref().map(|x| { let t = self.temp(); self.convert(x, t, Step::Num); t });
                let call = Request::Call { to, using: using.clone(), with: record, within };
                match into { Some(into) => self.assign(into, |m, to| m.pause(call, Some(to))), None => self.pause(call, None) }
            }
        }
    }
    /// A sheet by the name that stands at this part of the line.
    fn on(&mut self, name: &str, at: u32, end: u32) -> Maybe<u16> {
        let found = self.book.sheet(name);
        if found.is_none() { self.mistakes.push(Mistake { line: self.line, at, end, sentence: words::no_sheet(name) }) }
        found
    }
    fn go(&mut self, x: &Expr) {
        let e = Ex::new(x, self.sigs);
        let n = x.root();
        let area = match e.kind(n) {
            Kind::Name(name) => match self.vars.get(&name.to_lowercase()) {
                Some(&v) if self.rowy[v as usize] != Rowy::Never => return self.help(help::GO_ROW, [H::Var(v), H::Num(help::ALL), H::No]),
                Some(_) => { self.wrong::<()>(&e, n, words::GO_WHERE); return }
                None => match self.book.sheet(name) { Some(sheet) => Area { sheet, col: 0, cols: 1, rows: Some((0, 1)) }, None => { self.wrong::<()>(&e, n, words::no_sheet(name)); return } },
            },
            Kind::Dot(..) | Kind::Cell(_) | Kind::On(..) | Kind::Range(..) | Kind::Cols(..) | Kind::Rows(..) => match self.named(&e, n) {
                Some(Named::Area(a)) => a,
                Some(Named::Place(Place::Cell(c))) => { let at = super::unpack(c); Area { sheet: at.sheet, col: at.col, cols: 1, rows: Some((at.row, 1)) } }
                Some(Named::Place(Place::Column { row, .. })) => {
                    let Kind::Dot(_, name) = e.kind(n) else { return };
                    let path = self.path(vec![name.clone()]);
                    return self.help(help::GO_ROW, [H::Var(row), H::Num(path), H::No]);
                }
                Some(Named::Path(row, path)) => return self.help(help::GO_ROW, [H::Var(row), H::Num(path), H::No]),
                Some(_) => { self.wrong::<()>(&e, n, words::GO_WHERE); return }
                None => return,
            },
            _ => { self.wrong::<()>(&e, n, words::GO_WHERE); return }
        };
        let area = self.area(area);
        self.help(help::GO, [H::Num(area), H::No, H::No]);
    }
    fn help(&mut self, place: u32, args: [H; 3]) { self.op(Op::Help { place, args }) }
    fn path(&mut self, path: Vec<String>) -> u32 {
        let p = &mut self.plan.paths;
        p.iter().position(|x| *x == path).unwrap_or_else(|| { p.push(path); p.len() - 1 }) as u32
    }
    fn area(&mut self, area: Area) -> u32 {
        let a = &mut self.plan.areas;
        a.iter().position(|x| *x == area).unwrap_or_else(|| { a.push(area); a.len() - 1 }) as u32
    }
    fn record(&mut self, names: Vec<String>, values: Vec<Var>, to: Var) {
        let count = names.len() as u32;
        for (i, v) in values.into_iter().enumerate() { self.help(help::ITEM, [H::Var(v), H::Num(i as u32), H::Var(to)]) }
        let path = self.path(names);
        self.help(help::RECORD, [H::Num(path), H::Num(count), H::Var(to)]);
    }
    fn pause(&mut self, ask: Request, to: Option<Var>) {
        self.help(help::MAY, [H::No, H::No, H::No]);
        self.plan.requests.push(ask);
        let (ask, resume) = (self.plan.requests.len() as u32 - 1, self.label());
        self.op(Op::Pause { ask, to, resume });
    }
    /// Leaves every `try` further in than `level`.
    fn leave(&mut self, level: u32) { for l in (level..self.level).rev() { self.op(Op::Keep(l)) } }
    fn attempt(&mut self, says: Option<Var>, body: impl FnOnce(&mut Self), other: impl FnOnce(&mut Self)) {
        let (to, end, level, outer) = (self.label(), self.label(), self.level, self.catch);
        self.op(Op::Mark(level));
        self.level += 1;
        self.tries = self.tries.max(self.level);
        self.catch = Some(Catch { level, to, says });
        body(self);
        self.catch = outer;
        self.level = level;
        self.op(Op::Keep(level));
        self.op(Op::Jump(end));
        self.op(Op::Label(to));
        other(self);
        self.op(Op::Label(end));
    }
    /// `row`: turns where this has been deleted are passed over.
    fn turns(&mut self, b: &Block, row: Option<Var>, next: impl FnOnce(&mut Self, Label)) {
        let (head, end, line) = (self.label(), self.label(), self.line);
        self.op(Op::Label(head));
        // The first line is met before every turn, so stepping shows each one.
        self.op(Op::Line);
        next(self, end);
        let skip = row.map(|row| { let to = self.label(); self.op(Op::Gone { row, to }); to });
        self.loops.push((end, self.level));
        self.block(b);
        self.loops.pop();
        self.line = line;
        if let Some(l) = skip { self.op(Op::Label(l)) }
        self.op(Op::Fuel(head));
        self.op(Op::Jump(head));
        self.op(Op::Label(end));
    }
    fn each(&mut self, name: &str, y: &Expr, b: &Block) {
        let x = self.vars[&name.to_lowercase()];
        let (at, last) = (self.temp(), self.temp());
        if self.turning.contains(&x) { return self.wrong_line(words::SAME_TURN) }
        // A sheet's name on its own means its rows, unless a variable has that name.
        let sheet = match &y.tree.nodes[y.root() as usize].kind { Kind::Name(n) if !self.vars.contains_key(&n.to_lowercase()) => self.book.sheet(n), _ => None };
        let turn = if let Some(sheet) = sheet {
            self.op(Op::Rows { sheet, at, last });
            self.rowy[x as usize] = Rowy::On(sheet);
            Turn::Row(sheet)
        } else {
            let list = self.temp();
            self.set(y, list);
            self.op(Op::Items { list, at, last });
            self.rowy[x as usize] = Rowy::Never;
            Turn::Item(list)
        };
        self.turning.push(x);
        let row = (self.deletes && sheet.is_some()).then_some(x);
        self.turns(b, row, |m, end| m.op(Op::Next { turn, at, last, x: Some(x), end }));
        self.turning.pop();
        self.rowy[x as usize] = Rowy::Maybe;
    }

    /// Finds the place, has `make` put a value in a variable, and puts it in the place.
    fn assign(&mut self, place: &Expr, make: impl FnOnce(&mut Self, Var)) {
        let e = Ex::new(place, self.sigs);
        let n = place.root();
        let place = match e.kind(n) {
            Kind::Name(_) | Kind::Dot(..) | Kind::Cell(_) | Kind::On(..) => match self.named(&e, n) {
                Some(Named::Var(_, Rowy::On(_))) => self.wrong(&e, n, words::LOOP_ROW),
                Some(Named::Var(v, _)) => return make(self, v),
                Some(Named::Path(root, path)) => { let from = self.temp(); make(self, from); return self.help(help::PUT, [H::Var(root), H::Var(from), H::Num(path)]) }
                Some(Named::Place(p)) => Some(p),
                Some(Named::Area(a)) => self.wrong(&e, n, if a.rows.is_none() { words::SET_COLUMN } else { words::SET_GROUP }),
                Some(Named::Problem) => self.wrong(&e, n, words::CANT_SET),
                None => None,
            },
            Kind::Range(..) | Kind::Cols(..) | Kind::Rows(..) => self.wrong(&e, n, words::SET_GROUP),
            _ => self.wrong(&e, n, words::CANT_SET),
        };
        let from = self.temp();
        make(self, from);
        if let Some(place) = place { self.op(Op::Write { place, from }) }
    }
    fn set(&mut self, x: &Expr, to: Var) {
        self.put(&Ex::new(x, self.sigs), x.root(), to);
    }
    /// The same for a part of an expression. Only here can a record go from one place to another.
    fn put(&mut self, e: &Ex, n: N, to: Var) -> Maybe<()> {
        if self.records {
            match e.kind(n) {
                Kind::Name(_) => if let Named::Var(from, r) = self.named(e, n)? {
                    if let Rowy::On(_) = r { return self.wrong(e, n, words::WHOLE_ROW) }
                    self.op(Op::Sound(from));
                    self.op(Op::Same { to, from });
                    return Some(());
                },
                Kind::Dot(..) => if let Named::Path(root, path) = self.named(e, n)? {
                    // Through another, so that a variable keeps its value if this fails.
                    let t = self.temp();
                    self.help(help::FIND, [H::Var(root), H::Num(path), H::Var(t)]);
                    self.op(Op::Sound(t));
                    self.op(Op::Same { to, from: t });
                    return Some(());
                },
                Kind::Call(name, inputs) => {
                    if self.sigs.contains_key(name.as_str()) { let from = self.own(e, n, name, inputs)?; self.op(Op::Same { to, from }); return Some(()) }
                    if name == "record" {
                        let (mut names, mut values, mut ok) = (vec![], vec![], true);
                        for i in inputs {
                            let (Role::Named(name), Some(v)) = (&i.role, i.value) else { return self.wrong(e, i.value.unwrap_or(n), words::RECORD_INPUTS) };
                            if names.iter().any(|x: &String| x.to_lowercase() == name.to_lowercase()) { return self.wrong(e, v, words::same_name(name)) }
                            let t = self.temp();
                            ok &= self.put(e, v, t).is_some();
                            names.push(name.clone());
                            values.push(t);
                        }
                        if ok { self.record(names, values, to) }
                        return ok.then_some(());
                    }
                    if let ("item", [Input { role: Role::Plain, value: Some(list) }, Input { role: Role::Plain, value: Some(at) }]) = (name.as_str(), &inputs[..]) {
                        let held = match e.kind(*list) { Kind::Name(_) => true, Kind::Dot(..) => matches!(self.named(e, *list)?, Named::Path(..)), _ => false };
                        if held {
                            let (l, i, mut steps) = (self.temp(), self.temp(), vec![]);
                            self.put(e, *list, l)?;
                            let v = self.value(e, *at, &mut steps)?;
                            steps.push(Step::Num(v));
                            self.op(Op::Set { to: i, steps, keep: false });
                            self.help(help::PICK, [H::Var(l), H::Var(i), H::Var(to)]);
                            return Some(());
                        }
                    }
                }
                _ => {}
            }
        }
        let mut steps = vec![];
        self.any(e, n, &mut steps)?;
        self.op(Op::Set { to, steps, keep: false });
        Some(())
    }
    fn convert(&mut self, x: &Expr, to: Var, step: fn(usize) -> Step) {
        let mut steps = vec![];
        if let Some(v) = self.value(&Ex::new(x, self.sigs), x.root(), &mut steps) { steps.push(step(v)); self.op(Op::Set { to, steps, keep: false }) }
    }
    fn unless(&mut self, x: &Expr, to: Label) {
        let mut steps = vec![];
        if self.value(&Ex::new(x, self.sigs), x.root(), &mut steps).is_some() { self.op(Op::Unless { steps, to }) }
    }

    // Names

    fn is_field(&self, name: &str) -> bool { self.fields.as_ref().is_some_and(|f| f.contains(&name.to_lowercase())) }
    fn named(&mut self, e: &Ex, n: N) -> Maybe<Named> {
        match e.kind(n) {
            Kind::Name(name) => {
                let low = name.to_lowercase();
                if let Some(&v) = self.vars.get(&low) { return Some(Named::Var(v, self.rowy[v as usize])) }
                match low.as_str() {
                    "dialog" => self.wrong(e, n, words::DIALOG_WHERE),
                    "cell" | "reply" => self.wrong(e, n, words::later(&low)),
                    "problem" => self.wrong(e, n, words::PROBLEM_WHERE),
                    _ if self.is_field(name) => self.wrong(e, n, words::field(name)),
                    _ => self.wrong(e, n, words::unknown(name)),
                }
            }
            Kind::Dot(x, name) => {
                let low = name.to_lowercase();
                let looks = DOUBTFUL.contains(&low.as_str());
                // `answer.data.price`: a name, and what is in it.
                let (mut path, mut root) = (vec![name.clone()], *x);
                while let Kind::Dot(x, name) = e.kind(root) { path.push(name.clone()); root = *x }
                if let (Kind::Name(first), true) = (e.kind(root), path.len() > 1) {
                    let known = self.vars.get(&first.to_lowercase()).copied();
                    if let Some(v) = known.filter(|&v| self.records && !matches!(self.rowy[v as usize], Rowy::On(_))) {
                        path.reverse();
                        return Some(Named::Path(v, self.path(path)));
                    }
                }
                if let (Kind::Name(first), Some(fields), Some(field)) = (e.kind(root), &self.fields, path.last()) {
                    if first.eq_ignore_ascii_case("dialog") && !fields.contains(&field.to_lowercase()) { let field = field.clone(); return self.wrong(e, n, words::no_field(&field)) }
                }
                match e.kind(*x) {
                    Kind::Name(first) => {
                        if let Some(&v) = self.vars.get(&first.to_lowercase()) {
                            return match self.rowy[v as usize] {
                                Rowy::On(sheet) => match self.book.column(sheet, name) {
                                    Some(col) => Some(Named::Place(Place::Column { row: v, col })),
                                    None => self.wrong(e, n, if looks { words::LOOKS.into() } else { words::no_column(name) }),
                                },
                                _ if looks && !self.records => self.wrong(e, n, words::LOOKS),
                                Rowy::Never if !self.records => self.wrong(e, n, words::NO_PARTS),
                                _ => Some(Named::Path(v, self.path(path))),
                            };
                        }
                        if first.eq_ignore_ascii_case("problem") {
                            if self.problem.is_none() || low != "message" { return self.wrong(e, n, words::PROBLEM_WHERE) }
                            return Some(Named::Problem);
                        }
                        let Some(sheet) = self.book.sheet(first) else {
                            let low = first.to_lowercase();
                            let known = matches!(low.as_str(), "cell" | "reply" | "dialog");
                            return self.wrong(e, *x, if low == "dialog" { words::DIALOG_WHERE.into() } else if low == "row" && self.is_field(name) { words::field(name) } else if known { words::later(&low) } else { words::no_sheet(first) });
                        };
                        match self.book.column(sheet, name) { Some(col) => Some(Named::Area(Area { sheet, col, cols: 1, rows: None })), None => self.wrong(e, n, words::no_column(name)) }
                    }
                    Kind::Cell(_) | Kind::On(..) | Kind::Range(..) | Kind::Dot(..) if looks => self.wrong(e, n, words::LOOKS),
                    _ => self.wrong(e, n, words::NO_PARTS),
                }
            }
            Kind::On(name, x) => {
                let Some(sheet) = self.book.sheet(name) else { return self.wrong(e, n, words::no_sheet(name)) };
                Some(address(sheet, e.kind(*x)))
            }
            k => Some(address(self.book.home(), k)),
        }
    }

    // Expressions

    fn read(&mut self, place: Place, out: &mut Steps) -> usize { let to = self.temp(); self.op(Op::Read { to, place }); push(out, Step::Row { col: to }) }
    /// A value or a list from a row or a record.
    fn find(&mut self, root: Var, path: u32, out: &mut Steps) -> usize {
        let to = self.temp();
        self.help(help::FIND, [H::Var(root), H::Num(path), H::Var(to)]);
        if self.records { self.op(Op::Plain(to)) }
        push(out, Step::Row { col: to })
    }
    fn group(&mut self, area: Area, out: &mut Steps) -> usize {
        let to = self.temp();
        let area = self.area(area);
        self.op(Op::Group { to, area });
        push(out, Step::Row { col: to })
    }
    /// A value or a group of cells.
    fn any(&mut self, e: &Ex, n: N, out: &mut Steps) -> Maybe<usize> {
        if matches!(e.kind(n), Kind::Range(..) | Kind::Cols(..) | Kind::Rows(..) | Kind::On(..) | Kind::Dot(..)) {
            return match self.named(e, n)? {
                Named::Area(a) => Some(self.group(a, out)),
                Named::Place(p) => Some(self.read(p, out)),
                Named::Path(root, path) => Some(self.find(root, path, out)),
                Named::Problem => self.value(e, n, out),
                Named::Var(..) => None,
            };
        }
        self.value(e, n, out)
    }
    /// For an input that takes a list, where a single cell counts as a group too.
    fn listed(&mut self, e: &Ex, n: N, out: &mut Steps) -> Maybe<usize> {
        if matches!(e.kind(n), Kind::Cell(_) | Kind::On(..)) {
            if let Named::Place(Place::Cell(c)) = self.named(e, n)? {
                let at = super::unpack(c);
                return Some(self.group(Area { sheet: at.sheet, col: at.col, cols: 1, rows: Some((at.row, 1)) }, out));
            }
        }
        self.any(e, n, out)
    }

    /// Puts what has been worked out so far in a hidden variable.
    fn park(&mut self, out: &Steps, v: usize, to: Var) { self.op(Op::Set { to, steps: out[..=v].to_vec(), keep: true }) }

    /// One value.
    fn value(&mut self, e: &Ex, n: N, out: &mut Steps) -> Maybe<usize> {
        // Long chains lean to the left, so that side is walked without recursion.
        let (mut chain, mut at) = (vec![], n);
        while let Kind::Bin(_, a, _) | Kind::Neg(a) | Kind::Percent(a) | Kind::Not(a) = e.kind(at) { chain.push(at); at = *a; }
        let mut v = self.simple(e, at, out);
        for &n in chain.iter().rev() {
            // Goes on after a mistake, to find the others.
            let step = match e.kind(n) {
                Kind::Neg(_) => v.map(Step::Neg),
                Kind::Not(_) => v.map(Step::Not),
                Kind::Percent(_) => { let hundred = push(out, number(100.0)); v.map(|v| Step::Div(v, hundred)) }
                Kind::Bin(op @ (BinOp::And | BinOp::Or), _, b) => {
                    let and = *op == BinOp::And;
                    if e.calls[*b as usize] {
                        let (t, other, end) = (self.temp(), self.label(), self.label());
                        if let Some(v) = v { let test = push(out, Step::YesNo(v)); self.op(Op::Set { to: t, steps: out[..=test].to_vec(), keep: false }) }
                        self.op(Op::Unless { steps: vec![Step::Row { col: t }], to: if and { end } else { other } });
                        if !and { self.op(Op::Jump(end)) }
                        self.op(Op::Label(other));
                        let mut rest = vec![];
                        let b = self.value(e, *b, &mut rest);
                        if let Some(b) = b { rest.push(Step::YesNo(b)); self.op(Op::Set { to: t, steps: rest, keep: false }) }
                        self.op(Op::Label(end));
                        v.and(b).map(|_| Step::Row { col: t })
                    } else {
                        let mut rest = vec![];
                        let b = self.value(e, *b, &mut rest);
                        v.zip(b).map(|(test, b)| {
                            rest.push(Step::YesNo(b));
                            let known = vec![yes_no(!and)];
                            if and { Step::Pick { test, yes: rest, no: known } } else { Step::Pick { test, yes: known, no: rest } }
                        })
                    }
                }
                Kind::Bin(op, _, b) => { let b = self.value(e, *b, out); v.zip(b).map(|(a, b)| operation(*op, a, b)) }
                _ => None,
            };
            v = step.map(|s| push(out, s));
        }
        v
    }
    /// A list of steps of its own, for one side of a choice.
    fn sub(&mut self, e: &Ex, n: Option<N>) -> Maybe<Steps> {
        let mut out = vec![];
        // An input left empty gives 0 as the answer of a choice.
        match n { Some(n) => { self.value(e, n, &mut out)?; } None => out.push(number(0.0)) }
        Some(out)
    }
    /// The same, as steps that run now and leave the answer in `to`.
    fn sub_now(&mut self, e: &Ex, n: Option<N>, to: Var) -> Maybe<()> {
        let steps = self.sub(e, n)?;
        self.op(Op::Set { to, steps, keep: false });
        Some(())
    }
    fn choose(&mut self, e: &Ex, test: Option<N>, yes: Option<N>, no: Result<Option<N>, bool>, out: &mut Steps) -> Maybe<usize> {
        let calls = |n: Option<N>| n.is_some_and(|n| e.calls[n as usize]);
        if calls(yes) || calls(no.ok().flatten()) {
            let (t, other, end) = (self.temp(), self.label(), self.label());
            let test = self.sub(e, test);
            if let Some(steps) = test.clone() { self.op(Op::Unless { steps, to: other }) }
            let a = self.sub_now(e, yes, t);
            self.op(Op::Jump(end));
            self.op(Op::Label(other));
            let b = match no { Ok(n) => self.sub_now(e, n, t), Err(v) => { self.op(Op::Set { to: t, steps: vec![yes_no(v)], keep: false }); Some(()) } };
            self.op(Op::Label(end));
            test.and(a).and(b)?;
            return Some(push(out, Step::Row { col: t }));
        }
        let test = match test { Some(n) => self.value(e, n, out), None => Some(constant(out, Value::Blank {})) };
        let yes = self.sub(e, yes);
        let no = match no { Ok(n) => self.sub(e, n), Err(v) => Some(vec![yes_no(v)]) };
        Some(push(out, Step::Pick { test: test?, yes: yes?, no: no? }))
    }
    fn catching(&mut self, e: &Ex, a: Option<N>, b: Option<N>, only_none: bool, out: &mut Steps) -> Maybe<usize> {
        let calls = |n: Option<N>| n.is_some_and(|n| e.calls[n as usize]);
        if !calls(a) && !calls(b) {
            let mut attempt = vec![];
            let a = match a { Some(a) => self.value(e, a, &mut attempt), None => Some(constant(&mut attempt, Value::Blank {})) };
            let other = self.sub(e, b);
            a?;
            return Some(push(out, Step::Catch { attempt, other: other?, only_none }));
        }
        if only_none { return a.or(b).and_then(|n| self.wrong(e, n, words::LAZY_CALL)) }
        // A function that fails is caught as in `try`: what it changed is put back.
        let t = self.temp();
        let (mut x, mut y) = (None, None);
        self.attempt(None, |m| x = m.sub_now(e, a, t), |m| y = m.sub_now(e, b, t));
        x.and(y)?;
        Some(push(out, Step::Row { col: t }))
    }

    fn simple(&mut self, e: &Ex, n: N, out: &mut Steps) -> Maybe<usize> {
        Some(match e.kind(n) {
            Kind::Number(v) => push(out, number(*v)),
            Kind::Text(v) => constant(out, Value::Text { v: v.clone() }),
            Kind::YesNo(v) => push(out, yes_no(*v)),
            Kind::Blank => constant(out, Value::Blank {}),
            Kind::Gone => return self.wrong(e, n, words::GONE),
            Kind::Name(_) | Kind::Dot(..) | Kind::Cell(_) | Kind::On(..) | Kind::Range(..) | Kind::Cols(..) | Kind::Rows(..) => match self.named(e, n)? {
                Named::Var(_, Rowy::On(_)) => return self.wrong(e, n, words::WHOLE_ROW),
                Named::Var(v, r) => { if r == Rowy::Maybe || self.records { self.op(Op::Plain(v)) } push(out, Step::Row { col: v }) }
                Named::Place(p) => self.read(p, out),
                Named::Path(root, path) => self.find(root, path, out),
                Named::Area(_) => return self.wrong(e, n, words::GROUP),
                Named::Problem => push(out, Step::Row { col: self.problem? }),
            },
            Kind::Call(name, inputs) => return self.call(e, n, name, inputs, out),
            Kind::If(a, b, c) => return self.choose(e, Some(*a), Some(*b), Ok(Some(*c)), out),
            Kind::Otherwise(a, b) => {
                let (mut links, mut at) = (1, *a);
                while let Kind::Otherwise(a, _) = e.kind(at) { links += 1; at = *a }
                if links > CHAIN { return self.wrong(e, n, words::CHAIN) }
                return self.catching(e, Some(*a), Some(*b), false, out);
            }
            // `value` walks these.
            Kind::Bin(..) | Kind::Neg(_) | Kind::Percent(_) | Kind::Not(_) => return self.value(e, n, out),
        })
    }

    /// A call of a function from the script. Gives the variable its answer is in.
    fn own(&mut self, e: &Ex, n: N, name: &str, inputs: &[Input]) -> Maybe<Var> {
        let sigs = self.sigs;
        let sig = &sigs[name];
        let mut args = vec![Arg::LeftOut; sig.inputs.len()];
        let mut ok = true;
        let mut next = 0;
        for i in inputs {
            let at = match &i.role {
                Role::Plain => { next += 1; next - 1 }
                r => {
                    let input = match r { Role::Named(x) => x.as_str(), Role::Where => "where", Role::In => "in", _ => "give" };
                    let Some(at) = sig.inputs.iter().position(|(x, _)| *x == input.to_lowercase()) else { return self.wrong(e, i.value.unwrap_or(n), words::no_input(&sig.name, input)) };
                    at
                }
            };
            if at >= args.len() { return self.wrong(e, i.value.unwrap_or(n), words::too_many(&sig.name, args.len())) }
            if args[at] != Arg::LeftOut { return self.wrong(e, i.value.unwrap_or(n), words::TWICE) }
            args[at] = match i.value {
                None => Arg::Blank,
                // Handed over as it is, since it may be a row.
                Some(v) => match e.kind(v) {
                    Kind::Name(_) => match self.named(e, v) { Some(Named::Var(v, _)) => { if self.items.contains(&v) { self.op(Op::Sound(v)) } Arg::Var(v) } _ => { ok = false; Arg::Blank } },
                    _ => {
                        let to = self.temp();
                        ok &= self.put(e, v, to).is_some();
                        Arg::Var(to)
                    }
                },
            };
        }
        if let Some((_, (input, _))) = args.iter().zip(&sig.inputs).find(|(a, (_, other))| **a == Arg::LeftOut && !other) { return self.wrong(e, n, words::needs(&sig.name, input)) }
        if !ok { return None }
        let (func, to, before, resume) = (sig.index, self.temp(), self.label(), self.label());
        self.op(Op::Fuel(before));
        self.op(Op::Label(before));
        self.op(Op::Call { func, args, to, resume });
        Some(to)
    }

    /// A function's inputs in order. None if they can't be matched up.
    fn arguments(f: &values::Function, inputs: &[Input]) -> Maybe<Vec<Option<N>>> {
        let mut args: Vec<Option<Option<N>>> = vec![];
        for i in inputs {
            let wanted: &[&str] = match &i.role {
                Role::Plain => { match args.iter().position(Option::is_none) { Some(gap) => args[gap] = Some(i.value), None => args.push(Some(i.value)) } continue }
                Role::Where => &["where"], Role::In => &["in", "where"], Role::Give => &["give"], Role::Named(n) => &[n.as_str()],
            };
            let at = f.takes.iter().position(|t| !t.repeats && wanted.iter().any(|w| t.name.eq_ignore_ascii_case(w)))?;
            if args.len() <= at { args.resize(at + 1, None) }
            if args[at].replace(i.value).is_some() { return None }
        }
        Some(args.into_iter().map(Option::flatten).collect())
    }
    fn call(&mut self, e: &Ex, n: N, name: &str, inputs: &[Input], out: &mut Steps) -> Maybe<usize> {
        if self.sigs.contains_key(name) { let t = self.own(e, n, name, inputs)?; if self.records { self.op(Op::Plain(t)) } return Some(push(out, Step::Row { col: t })) }
        if name == "list" {
            let mut items = vec![];
            for i in inputs {
                let (to, mut steps) = (self.temp(), vec![]);
                match i.value {
                    // Lists have no lists inside, but may have records.
                    Some(v) if self.records && !matches!(e.kind(v), Kind::Range(..) | Kind::Cols(..) | Kind::Rows(..)) => self.put(e, v, to)?,
                    Some(v) => { self.value(e, v, &mut steps)?; }
                    None => { constant(&mut steps, Value::Blank {}); }
                }
                if !steps.is_empty() { self.op(Op::Set { to, steps, keep: false }) }
                items.push(to);
            }
            let to = self.temp();
            self.op(Op::List { to, items });
            return Some(push(out, Step::Row { col: to }));
        }
        if name == "user" {
            if !inputs.is_empty() { return self.wrong(e, n, words::bad_inputs(name)) }
            let v = match self.book.user() { "" => Value::Blank {}, who => Value::Text { v: who.into() } };
            return Some(constant(out, v));
        }
        if name == "record" { return self.wrong(e, n, words::WHOLE_RECORD) }
        let Some(func) = values::find(name) else { return self.wrong(e, n, words::no_function(name)) };
        let f = &values::functions()[func as usize];
        if f.can_where && inputs.iter().any(|i| i.role == Role::Where) { return self.wrong(e, n, words::ROW_BY_ROW) }
        let Some(args) = Self::arguments(f, inputs) else { return self.wrong(e, n, words::bad_inputs(name)) };
        let count = args.len();
        let lazy_calls = |from: usize| args[from.min(count)..].iter().flatten().any(|&a| e.calls[a as usize]);
        match f.name {
            "IF" if count == 2 || count == 3 => return self.choose(e, args[0], args[1], if count == 3 { Ok(args[2]) } else { Err(false) }, out),
            "IFERROR" | "IFNA" if count == 2 => return self.catching(e, args[0], args[1], f.name == "IFNA", out),
            "ISERROR" if count == 1 && lazy_calls(0) => {
                let (t, mut x) = (self.temp(), None);
                let answer = |m: &mut Self, v| m.op(Op::Set { to: t, steps: vec![yes_no(v)], keep: false });
                self.attempt(None, |m| { x = m.sub_now(e, args[0], t); answer(m, false) }, |m| answer(m, true));
                x?;
                return Some(push(out, Step::Row { col: t }));
            }
            "IFS" | "SWITCH" | "CHOOSE" if lazy_calls(1) => return self.wrong(e, n, words::LAZY_CALL),
            "IFS" if count >= 2 && count.is_multiple_of(2) && count <= 2 * CHAIN => {
                let mut rest = vec![problem(ProblemCode::None, "")];
                for i in (0..count).step_by(2).rev() {
                    let mut list = self.sub(e, args[i])?;
                    let test = list.len() - 1;
                    list.push(Step::Pick { test, yes: self.sub(e, args[i + 1])?, no: rest });
                    rest = list;
                }
                return Some(join(out, rest));
            }
            "SWITCH" | "CHOOSE" if (if f.name == "SWITCH" { 3 } else { 2 }..=2 * CHAIN).contains(&count) => {
                // Worked out once, as it may be a random number.
                let (t, first) = (self.temp(), self.sub(e, args[0])?);
                self.park(&first, first.len() - 1, t);
                let switch = f.name == "SWITCH";
                let mut rest = if !switch { vec![problem(ProblemCode::Input, f.name)] } else if count.is_multiple_of(2) { self.sub(e, args[count - 1])? } else { vec![problem(ProblemCode::None, "")] };
                let first: Vec<usize> = if switch { (1..count - 1).step_by(2).collect() } else { (0..count).collect() };
                for i in first.into_iter().rev() {
                    // For CHOOSE: below 1, below 2 for the first answer, and so on, which drops decimals.
                    let mut list = if switch { self.sub(e, args[i])? } else { vec![number((i + 1) as f64)] };
                    let b = list.len() - 1;
                    let v = push(&mut list, Step::Row { col: t });
                    let a = if switch { v } else { push(&mut list, Step::Num(v)) };
                    let test = push(&mut list, Step::Cmp(if switch { How::Same } else { How::Less }, a, b));
                    let yes = if switch { self.sub(e, args[i + 1])? } else if i > 0 { self.sub(e, args[i])? } else { vec![problem(ProblemCode::Input, f.name)] };
                    list.push(Step::Pick { test, yes, no: rest });
                    rest = list;
                }
                return Some(join(out, rest));
            }
            "IF" | "IFERROR" | "IFNA" | "IFS" | "SWITCH" | "CHOOSE" => return self.wrong(e, n, words::bad_inputs(name)),
            _ => {}
        }
        let mut list = vec![];
        for (i, a) in args.iter().enumerate() {
            list.push(match a {
                None => Some(EMPTY),
                Some(a) => match takes(f, i) {
                    Takes::List | Takes::Table => self.listed(e, *a, out),
                    Takes::YesNo if matches!(f.name, "AND" | "OR") => self.any(e, *a, out),
                    _ => self.value(e, *a, out),
                },
            });
        }
        let args = list.into_iter().collect::<Maybe<Vec<usize>>>()?;
        Some(push(out, Step::Lib { func, args, only: None }))
    }
}

impl Expr { pub fn root(&self) -> N { self.tree.nodes.len() as N - 1 } }
impl<'e> Ex<'e> {
    fn new(x: &'e Expr, sigs: &HashMap<&str, Sig>) -> Self {
        // Children come before their parents.
        let mut calls: Vec<bool> = Vec::with_capacity(x.tree.nodes.len());
        for n in &x.tree.nodes {
            let c = |n: &N| calls[*n as usize];
            let v = match &n.kind {
                Kind::Call(name, inputs) => sigs.contains_key(name.as_str()) || inputs.iter().filter_map(|i| i.value.as_ref()).any(c),
                Kind::Neg(a) | Kind::Percent(a) | Kind::Not(a) | Kind::On(_, a) | Kind::Dot(a, _) => c(a),
                Kind::Bin(_, a, b) | Kind::Otherwise(a, b) => c(a) || c(b),
                Kind::If(a, b, d) => c(a) || c(b) || c(d),
                _ => false,
            };
            calls.push(v);
        }
        Ex { x, calls }
    }
    fn kind(&self, n: N) -> &'e Kind { &self.x.tree.nodes[n as usize].kind }
}

fn address(sheet: u16, k: &Kind) -> Named {
    let area = |row: u32, end_row: u32, col: u32, end_col: u32| {
        let (r, s, c, d) = (row.min(end_row), row.max(end_row), col.min(end_col), col.max(end_col));
        Named::Area(Area { sheet, col: c, cols: d - c + 1, rows: Some((r, s - r + 1)) })
    };
    match k {
        Kind::Cell(c) => Named::Place(Place::Cell(super::pack(super::At { sheet, row: c.row, col: c.col }))),
        Kind::Range(a, b) => area(a.row, b.row, a.col, b.col),
        Kind::Cols(a, b) => area(0, crate::patter::names::MAX_ROWS - 1, a.at, b.at),
        Kind::Rows(a, b) => area(a.at, b.at, 0, crate::patter::names::MAX_COLS - 1),
        _ => Named::Problem,
    }
}
fn problem(code: ProblemCode, part: &str) -> Step { Step::Const(Value::Problem { code, from: None, parts: (!part.is_empty()).then(|| vec![part.to_string()]) }) }

/// What input `i` of a function is for.
fn takes(f: &values::Function, i: usize) -> Takes {
    let head = f.takes.iter().take_while(|t| !t.repeats).count();
    let group = f.takes.iter().filter(|t| t.repeats).count();
    match f.takes.get(i) { Some(t) if i < head => t.kind, _ if group > 0 => f.takes[head + (i - head) % group].kind, _ => Takes::Any }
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
/// A list of its own as one step of another. Being picked by a constant costs nothing.
fn join(out: &mut Steps, list: Steps) -> usize { let test = push(out, yes_no(true)); push(out, Step::Pick { test, yes: list, no: vec![yes_no(false)] }) }

/// Labels that some step jumps to or goes on at.
pub fn resumes(f: &Func) -> HashSet<Label> {
    f.ops.iter().filter_map(|d| match d.op { Op::Fuel(l) | Op::Call { resume: l, .. } | Op::Pause { resume: l, .. } => Some(l), _ => None }).collect()
}
