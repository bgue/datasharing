//! Running a compiled script: its memory, its undo log, and what it wants from outside.
use super::code::{base, status, Layout};
use super::read::{Event, Kind, Script};
use super::steps::{Area, Op, Plan, Request};
use super::{own, pack, places, unpack, words, At, Book, Old, ROW};
use crate::c1::{ProblemCode, Value};
use crate::ir::How;
use crate::store::{tag, Place, Store};
use crate::values::{self, Out, Trouble, V};
use std::cell::Cell;
use crate::maps::{HashMap, HashSet};
use std::rc::Rc;

/// A compiled script.
pub struct Program {
    pub bytes: Vec<u8>,
    /// How many functions the module exports, handlers included.
    pub functions: u32,
    /// When each handler runs, and its line.
    pub handlers: Vec<(Event, u32)>,
    funcs: Vec<Meta>, consts: Vec<Value>, requests: Vec<Request>, areas: Vec<Area>,
}
struct Meta { name: String, layout: Layout, vars: u32, /** States that mean "in a call". */ calls: HashSet<u32> }
impl Program {
    pub(super) fn new(script: &Script, plan: Plan, bytes: Vec<u8>, layouts: Vec<Layout>) -> Program {
        let funcs: Vec<Meta> = plan.funcs.into_iter().zip(layouts).map(|(f, layout)| {
            let calls = f.ops.iter().filter_map(|d| if let Op::Call { resume, .. } = d.op { Some(f.states[resume as usize]) } else { None }).collect();
            Meta { name: f.name, layout, vars: f.vars, calls }
        }).collect();
        Program { bytes, functions: funcs.len() as u32, handlers: script.handlers.iter().map(|h| (h.event.clone(), h.line)).collect(), funcs, consts: plan.consts, requests: plan.requests, areas: plan.areas }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Question { pub text: String, pub kind: Kind, /** Blanks left out. */ pub choices: Option<Vec<Out>>, /** Any number of the choices. */ pub several: bool, pub start: Option<Out> }
/// What a script wants next.
#[derive(Clone, Debug, PartialEq)]
pub enum Want {
    /// Its slice is over: `go` again when others have had their turn.
    More,
    /// Show this, and `go` when the person says OK.
    Tell { text: String },
    /// `answer`, then `go`.
    Ask(Question),
    /// `go` after this long.
    Wait { seconds: f64 },
    /// It has finished. These cells were changed, each named once: one step to undo.
    Kept { changed: Vec<At> },
    /// It failed, and every cell is as it was. `function` is empty in a handler.
    Failed { line: u32, function: String, sentence: String, code: Option<ProblemCode> },
    /// Someone pressed Stop, and every cell is as it was.
    Stopped,
}

/// One cell in the undo log: `pack`, with the kind of the old content in the top 8 bits, and its payload.
type Entry = (u64, u64);
const MOST_CHANGES: usize = 8_000_000;
/// As many as there are rows.
const MOST_ITEMS: u64 = 1 << 20;
/// Notices wait here until someone looks. They go away by themselves, so old ones may be lost.
const MOST_NOTES: usize = 100;

/// A list's header, and what belongs to it.
struct Held { at: u32, size: u32, /** Slots of its own, else the sheet's cells. */ items: Option<u32> }
struct State {
    program: Rc<Program>,
    base: u32,
    log: Vec<Entry>,
    failure: Option<Want>,
    said: String,
    want: Option<Want>,
    notes: Vec<String>,
    lists: HashMap<u32, Held>,
    items: Vec<Out>,
}

pub struct Run { state: Box<State>, entry: u32, stack: (u32, u32), /** Lists left after the last sweep. */ kept: usize, over: Option<Want> }

impl Run {
    /// Begins handler number `handler`. `row`: the row it is about, if any, by sheet and position.
    pub fn start(program: Rc<Program>, handler: usize, row: Option<(u16, u32)>, book: &mut dyn Book) -> Run {
        let entry = program.funcs.len() - program.handlers.len() + handler;
        let main = &program.funcs[entry];
        let most = if main.calls.is_empty() { 0 } else { program.funcs.iter().map(|f| f.layout.size).max().unwrap_or(0) };
        let store = book.store();
        let stack = (0, main.layout.size + 150 * most);
        let stack = (store.alloc(stack.1), stack.1);
        let base = store.alloc(base::CONSTS + 16 * program.consts.len() as u32);
        for (i, v) in program.consts.iter().enumerate() { store.constant(base + base::CONSTS + 16 * i as u32, &plain(v)) }
        store.write_u32(stack.0, entry as u32);
        store.write_u32(stack.0 + 12, 1);
        store.write_u32(stack.0 + main.layout.strings, store.strings_home());
        if let Some((sheet, row)) = row { write_raw(store, stack.0 + main.layout.var(0), ROW, pack(At { sheet, row, col: 0 })) }
        let state = State { program, base, log: vec![], failure: None, said: String::new(), want: None, notes: vec![], lists: HashMap::default(), items: vec![] };
        Run { state: Box::new(state), entry: entry as u32, stack, kept: 0, over: None }
    }

    /// Runs until the script wants something, is finished, or has used its fuel. Until a question has been answered, that
    /// question is all it gives.
    pub fn go(&mut self, book: &mut dyn Book, call: &mut dyn FnMut(u32, u32, u32) -> i32) -> Want {
        if let Some(over) = &self.over { return over.clone() }
        if let Some(Want::Ask(q)) = &self.state.want { return Want::Ask(q.clone()) }
        let state: *mut State = &mut *self.state;
        // SAFETY: only the lifetime is changed, and `CURRENT` is emptied before this function returns.
        let there = unsafe { std::mem::transmute::<*mut (dyn Book + '_), *mut (dyn Book + 'static)>(&mut *book as *mut dyn Book) };
        let before = CURRENT.replace(Some((state, there)));
        let _back = Restore(before);
        // From here until it returns, only `help` touches the state and the book.
        let status = call(self.entry, self.stack.0, self.state.base);
        drop(_back);
        match status {
            status::DONE | status::STOPPED => self.keep(book),
            status::FUEL => { self.tidy(book); Want::More }
            status::PAUSED => {
                self.tidy(book);
                match self.state.want.clone() {
                    Some(w @ Want::Ask(_)) => w,
                    Some(w) => { self.state.want = None; w }
                    None => self.undo(book, crashed()),
                }
            }
            _ => { let why = self.state.failure.take().unwrap_or_else(crashed); self.undo(book, why) }
        }
    }
    /// The answer to the question `go` gave. Blank if the person closed it. A sentence if it won't do: ask again.
    pub fn answer(&mut self, book: &mut dyn Book, v: &Out) -> Result<(), String> {
        let Some(Want::Ask(q)) = &self.state.want else { return Ok(()) };
        let v = fitting(q, v)?;
        let at = self.state.base + base::ANSWER;
        match v {
            Out::List { items, .. } => { let h = self.state.list(book.store(), &items); book.store().write_list(at, h) }
            v => book.store().answer(at, &v),
        }
        self.state.want = None;
        Ok(())
    }
    /// The Stop button. It works at any moment between two calls of `go`.
    pub fn stop(&mut self, book: &mut dyn Book) -> Want { match &self.over { Some(w) => w.clone(), None => self.undo(book, Want::Stopped) } }
    /// Notices since the last time, from `tell … quietly`.
    pub fn notes(&mut self) -> Vec<String> { std::mem::take(&mut self.state.notes) }
    /// Cells changed so far, counted each time.
    pub fn changes(&self) -> usize { self.state.log.len() }

    /// Slots that hold values from one `go` to the next, for `Store::tidy`.
    pub fn slots(&self, store: &Store) -> Vec<u32> {
        if self.over.is_some() { return vec![] }
        let s = &self.state;
        let mut out: Vec<u32> = (0..s.program.consts.len() as u32).map(|i| s.base + base::CONSTS + 16 * i).collect();
        out.push(s.base + base::ANSWER);
        self.variables(store, &mut |at| out.push(at));
        for l in s.lists.values() { if let Some(items) = l.items { out.extend((0..l.size / 16).map(|i| items + 16 * i)) } }
        out
    }
    fn variables(&self, store: &Store, f: &mut dyn FnMut(u32)) {
        let mut at = self.stack.0;
        loop {
            let m = &self.state.program.funcs[store.read_u32(at) as usize];
            for v in 0..m.vars { f(at + m.layout.var(v)) }
            if !m.calls.contains(&store.read_u32(at + 4)) { return }
            at += m.layout.size;
        }
    }
    /// Gives back what no variable holds any more, if that is worth the walk.
    fn tidy(&mut self, book: &mut dyn Book) {
        let store = book.store();
        let untidy = store.untidy();
        if !untidy && self.state.lists.len() < 2 * self.kept + 256 { return }
        let mut used = HashSet::default();
        let mut look = |at: u32| if store.read_u32(at) == tag::LIST as u32 { used.insert(store.read_u32(at + 8)); };
        look(self.state.base + base::ANSWER);
        self.variables(store, &mut look);
        for (h, l) in std::mem::take(&mut self.state.lists) { if used.contains(&h) { self.state.lists.insert(h, l); } else { l.free(h, store) } }
        self.kept = self.state.lists.len();
        if untidy {
            let mut slots = self.slots(store);
            slots.extend(book.slots());
            book.store().tidy(&slots);
        }
    }

    fn keep(&mut self, book: &mut dyn Book) -> Want {
        let mut seen = HashSet::default();
        let mut changed = vec![];
        for (cell, payload) in std::mem::take(&mut self.state.log) {
            let (at, old) = entry(cell, payload);
            if seen.insert(at) { changed.push(at) }
            book.forget(at, old);
        }
        self.end(book, Want::Kept { changed })
    }
    fn undo(&mut self, book: &mut dyn Book, why: Want) -> Want { self.state.undo(book, 0); self.end(book, why) }
    fn end(&mut self, book: &mut dyn Book, why: Want) -> Want {
        let store = book.store();
        for (h, l) in std::mem::take(&mut self.state.lists) { l.free(h, store) }
        let count = self.state.program.consts.len() as u32;
        for i in 0..count { store.forget(self.state.base + base::CONSTS + 16 * i) }
        store.free(self.state.base, base::CONSTS + 16 * count);
        store.free(self.stack.0, self.stack.1);
        self.over = Some(why.clone());
        why
    }
}

fn crashed() -> Want { Want::Failed { line: 0, function: String::new(), sentence: words::CRASHED.into(), code: None } }
fn entry(cell: u64, payload: u64) -> (At, Old) { (unpack(cell & ((1 << 56) - 1)), Old { kind: (cell >> 56) as u8, payload }) }
fn write_raw(store: &Store, slot: u32, t: u8, payload: u64) {
    store.write_u32(slot, t as u32);
    store.write_u32(slot + 4, 0);
    store.write_u32(slot + 8, payload as u32);
    store.write_u32(slot + 12, (payload >> 32) as u32);
}
fn read_raw(store: &Store, slot: u32) -> (u8, u64) { (store.read_u32(slot) as u8, store.read_u32(slot + 8) as u64 | (store.read_u32(slot + 12) as u64) << 32) }
/// Constants of scripts are plain values and problems.
fn plain(v: &Value) -> Out {
    match v {
        Value::Number { v } => Out::Number(*v),
        Value::Text { v } => Out::Text(v.clone()),
        Value::Bool { v } => Out::YesNo(*v),
        Value::Date { v } => Out::Date(*v),
        Value::Problem { code, parts, .. } => Out::Problem(Trouble { code: *code, parts: parts.clone().unwrap_or_default(), from: None }),
        _ => Out::Blank,
    }
}
fn view(v: &Out) -> V<'_> {
    match v {
        Out::Blank => V::Blank, Out::Number(n) => V::Number(*n), Out::YesNo(b) => V::YesNo(*b), Out::Date(d) => V::Date(*d), Out::Text(s) => V::Text(s),
        Out::Problem(t) => V::Problem(t), Out::Waiting | Out::List { .. } => V::Waiting,
    }
}
/// The answer as the kind the question asked for.
fn fitting(q: &Question, v: &Out) -> Result<Out, String> {
    if let Some(choices) = &q.choices {
        let choice = |v: &Out| {
            choices.iter().find(|c| values::compare(How::Same, view(c), view(v), "en-US") == Out::YesNo(true)).cloned().ok_or_else(|| words::NOT_A_CHOICE.to_string())
        };
        return match v {
            Out::Blank => Ok(Out::Blank),
            Out::List { items, .. } if q.several => { let items = items.iter().map(choice).collect::<Result<Vec<_>, _>>()?; Ok(Out::List { rows: items.len() as u32, cols: 1, items }) }
            v if q.several => Ok(Out::List { rows: 1, cols: 1, items: vec![choice(v)?] }),
            v => choice(v),
        };
    }
    let v = match (v, q.kind) {
        (Out::Blank, _) => Out::Blank,
        (Out::Text(s), Kind::Number | Kind::Date | Kind::YesNo) if s.trim().is_empty() => Out::Blank,
        (v, Kind::Number) => values::number(view(v)),
        (v, Kind::Date) => values::date(view(v)),
        (v, Kind::YesNo) => values::yes_no(view(v)),
        (v, _) => values::text(view(v), "en-US"),
    };
    match v { Out::Problem(t) => Err(values::sentence(&t)), Out::Waiting => Err(words::NOT_A_CHOICE.into()), v => Ok(v) }
}

impl Held {
    fn free(&self, header: u32, store: &mut Store) { store.free(self.at, self.size); store.free(header, 16) }
}

type Current = (*mut State, *mut (dyn Book + 'static));
thread_local!(static CURRENT: Cell<Option<Current>> = const { Cell::new(None) });
struct Restore(Option<Current>);
impl Drop for Restore { fn drop(&mut self) { CURRENT.set(self.0) } }

/// What compiled scripts call, by its place in `g.lib`.
pub fn help(place: u32, args: u32, count: u32, out: u32) {
    let Some((state, book)) = CURRENT.get() else { return };
    // SAFETY: `Run::go` put them there and is waiting for the compiled code that called this.
    let (state, book) = unsafe { (&mut *state, &mut *book) };
    state.help(book, place, args, count, out);
}

impl State {
    fn help(&mut self, book: &mut dyn Book, place: u32, args: u32, count: u32, out: u32) {
        match place {
            places::READ => {
                let at = unpack(read_raw(book.store(), args).1);
                let v = book.read(at);
                self.cost(book.store(), if let Out::Text(s) = &v { s.len() >> 8 } else { 0 });
                book.store().answer(out, &v);
            }
            places::WRITE => {
                let at = unpack(read_raw(book.store(), args).1);
                let v = match book.store().value(Place::slot(count)) { Out::List { .. } => Out::Problem(group()), v => v };
                if let Out::Problem(_) = v { return book.store().answer(out, &v) }
                if self.log.len() >= MOST_CHANGES { return write_raw(book.store(), out, tag::EMPTY, own::TOO_MANY_CHANGES) }
                match book.write(at, &v) {
                    Ok(old) => { self.log.push((pack(at) | (old.kind as u64) << 56, old.payload)); write_raw(book.store(), out, tag::BLANK, 0) }
                    Err(sentence) => self.say(book, sentence, out),
                }
            }
            places::FIND => {
                let (t, row) = read_raw(book.store(), args);
                if t != ROW { return write_raw(book.store(), out, tag::EMPTY, own::NO_ROW) }
                let Out::Text(name) = book.store().value(Place::slot(count)) else { return };
                match book.column(unpack(row).sheet, &name) {
                    Some(col) => write_raw(book.store(), out, tag::NUMBER, row | col as u64),
                    None => self.say(book, words::no_column(&name), out),
                }
            }
            places::FAIL => {
                let store = book.store();
                let (t, payload) = read_raw(store, args);
                let (sentence, code) = match (t, payload) {
                    (tag::EMPTY, own::SAID) => (std::mem::take(&mut self.said), None),
                    (tag::EMPTY, own::TOO_DEEP) => (words::TOO_DEEP.into(), None),
                    (tag::EMPTY, own::WHOLE_ROW) => (words::WHOLE_ROW.into(), None),
                    (tag::EMPTY, own::TOO_LONG) => (words::TOO_MANY_ITEMS.into(), None),
                    (tag::EMPTY, own::NO_ROW) => (words::NO_ROW.into(), None),
                    (tag::EMPTY, _) => (words::TOO_MANY_CHANGES.into(), None),
                    (tag::PROBLEM, _) => match store.value(Place::slot(args)) { Out::Problem(t) => (values::sentence(&t), Some(t.code)), _ => (words::CRASHED.into(), None) },
                    _ => (words::WAITING.into(), None),
                };
                let function = self.program.funcs[store.read_u32(out) as usize].name.clone();
                self.failure = Some(Want::Failed { line: count, function, sentence, code });
            }
            places::MARK => book.store().write_u32(args, self.log.len() as u32),
            places::CATCH => {
                let to = book.store().read_u32(args) as usize;
                self.undo(book, to);
                if let (Some(Want::Failed { sentence, .. }), true) = (self.failure.take(), out != 0) { book.store().answer(out, &Out::Text(sentence)) }
            }
            places::HOLD => {
                let store = book.store();
                let header = store.read_u32(args + 8);
                // Lists never change, so two variables can share one.
                if self.lists.get(&header).is_some_and(|l| l.items.is_some()) { return self.cost(store, 0) }
                let cells = store.read_u32(header + 4) as u64 * store.read_u32(header + 8) as u64;
                if cells > MOST_ITEMS { return self.too_long(store, args) }
                let Out::List { rows, cols, items } = store.value(Place::slot(args)) else { return };
                let own = self.list(store, &items);
                // The same shape, which looking things up by row and column needs.
                store.write_u32(own + 4, rows);
                store.write_u32(own + 8, cols);
                store.write_list(args, own);
                self.cost(store, items.len() / 64 + 16);
            }
            places::GROUP => {
                let area = self.program.areas[args as usize];
                let (row, rows) = area.rows.unwrap_or_else(|| { let (a, b) = book.data(area.sheet); (a, b.saturating_sub(a)) });
                let columns = book.columns(area.sheet, area.col, area.cols, (row, rows));
                let store = book.store();
                let n = columns.len() as u32;
                let (header, at) = (store.alloc(16), store.alloc(4 * n + 4));
                for (i, c) in columns.iter().enumerate() { store.write_u32(at + 4 * i as u32, c.0) }
                store.write_u32(at + 4 * n, row);
                for (i, v) in [1, rows, n, at].into_iter().enumerate() { store.write_u32(header + 4 * i as u32, v) }
                self.lists.insert(header, Held { at, size: 4 * n + 4, items: None });
                store.write_list(out, header);
                // As kernels do, one for each 1,024 rows, and for making the list.
                self.cost(store, (rows as usize / 1024 + 1) * n as usize + 16);
            }
            places::ITEM => { if count == 0 { self.items.clear() } let v = book.store().value(Place::slot(args)); self.items.push(v) }
            places::LIST => {
                let items = std::mem::take(&mut self.items);
                let store = book.store();
                let h = self.list(store, &items[..count as usize]);
                store.write_list(out, h);
                self.cost(store, items.len() / 64 + 16);
            }
            places::ROWS => {
                let (first, end) = book.data(args as u16);
                Self::turns(book.store(), out, count, first, end.max(first));
            }
            places::ITEMS => {
                let store = book.store();
                self.cost(store, 0);
                let n = match store.read_u32(args) as u8 {
                    tag::LIST => { let h = store.read_u32(args + 8); store.read_u32(h + 4) * store.read_u32(h + 8) }
                    // A question that was closed.
                    tag::BLANK => 0,
                    _ => { let v = store.value(Place::slot(args)); let h = self.list(store, &[v]); store.write_list(args, h); self.cost(store, 16); 1 }
                };
                Self::turns(store, out, count, 0, n);
            }
            places::NOTE => {
                if self.notes.len() == MOST_NOTES { self.notes.remove(0); }
                if let Out::Text(s) = book.store().value(Place::slot(args)) { self.notes.push(s) }
            }
            places::ASK => {
                let frame = &self.program.funcs[book.store().read_u32(out) as usize].layout;
                let value = |v: u32| book.store().value(Place::slot(out + frame.var(v)));
                self.want = Some(asked(&self.program.requests[args as usize], value));
            }
            _ => {}
        }
    }
    fn cost(&self, store: &Store, n: usize) { store.write_u32(self.base + base::COST, n as u32) }
    fn say(&mut self, book: &mut dyn Book, sentence: String, out: u32) { self.said = sentence; write_raw(book.store(), out, tag::EMPTY, own::SAID) }
    fn too_long(&mut self, store: &mut Store, slot: u32) {
        self.cost(store, 0);
        store.answer(slot, &Out::Problem(Trouble { code: ProblemCode::Limit, parts: vec![], from: None }));
    }
    /// The turns from `first` up to `end`, as numbers for `Op::Next`.
    fn turns(store: &mut Store, at: u32, last: u32, first: u32, end: u32) {
        store.answer(at, &Out::Number(first as f64 - 1.0));
        store.answer(last, &Out::Number(end as f64 - 1.0));
    }
    /// A list of the run's own.
    fn list(&mut self, store: &mut Store, items: &[Out]) -> u32 {
        let n = items.len() as u32;
        let (header, at) = (store.alloc(16), store.alloc(16 * n));
        for (i, v) in items.iter().enumerate() { store.answer(at + 16 * i as u32, if matches!(v, Out::List { .. }) { &GROUP } else { v }) }
        for (i, v) in [0, n, 1, at].into_iter().enumerate() { store.write_u32(header + 4 * i as u32, v) }
        self.lists.insert(header, Held { at, size: 16 * n, items: Some(at) });
        header
    }
    fn undo(&mut self, book: &mut dyn Book, to: usize) {
        while self.log.len() > to {
            let Some((cell, payload)) = self.log.pop() else { return };
            let (at, old) = entry(cell, payload);
            book.put_back(at, old);
        }
    }
}
static GROUP: Out = Out::Problem(Trouble { code: ProblemCode::Group, parts: vec![], from: None });
fn group() -> Trouble { Trouble { code: ProblemCode::Group, parts: vec![], from: None } }

fn asked(r: &Request, mut value: impl FnMut(u32) -> Out) -> Want {
    let text = |v: Out| if let Out::Text(s) = v { s } else { String::new() };
    match r {
        Request::Tell(v) => Want::Tell { text: text(value(*v)) },
        Request::Wait(v) => Want::Wait { seconds: match value(*v) { Out::Number(n) => n.max(0.0), _ => 0.0 } },
        Request::Ask { text: t, kind, several, from, start } => Want::Ask(Question {
            text: text(value(*t)), kind: *kind, several: *several,
            choices: from.map(|v| match value(v) { Out::List { items, .. } => items, v => vec![v] }.into_iter().filter(|v| !matches!(v, Out::Blank | Out::Problem(_))).collect()),
            start: start.map(value).filter(|v| *v != Out::Blank),
        }),
    }
}
