//! Running a compiled script: its memory, its undo log, and what it wants from outside.
use super::code::{base, status, Layout};
use super::read::{Event, Kind, Script};
use super::item::{self, Item, Record};
use super::steps::{self, Area, Op, Plan, Request};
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
    funcs: Vec<Meta>, consts: Vec<Value>, requests: Vec<Request>, areas: Vec<Area>, paths: Vec<Vec<String>>,
}
struct Meta { name: String, layout: Layout, vars: u32, /** States that mean "in a call". */ calls: HashSet<u32> }
impl Program {
    pub(super) fn new(script: &Script, plan: Plan, bytes: Vec<u8>, layouts: Vec<Layout>) -> Program {
        let funcs: Vec<Meta> = plan.funcs.into_iter().zip(layouts).map(|(f, layout)| {
            let calls = f.ops.iter().filter_map(|d| if let Op::Call { resume, .. } = d.op { Some(f.states[resume as usize]) } else { None }).collect();
            Meta { name: f.name, layout, vars: f.vars, calls }
        }).collect();
        Program { bytes, functions: funcs.len() as u32, handlers: script.handlers.iter().map(|h| (h.event.clone(), h.line)).collect(), funcs, consts: plan.consts, requests: plan.requests, areas: plan.areas, paths: plan.paths }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Question { pub text: String, pub kind: Kind, /** Blanks left out. */ pub choices: Option<Vec<Out>>, /** Any number of the choices. */ pub several: bool, pub start: Option<Out> }
/// A web call, with what to send.
#[derive(Clone, Debug, PartialEq)]
pub struct Asking { /** A name that the host has given a service, or an address. */ pub to: Result<String, String>, pub using: Option<String>, pub with: Rc<Record>, pub within: Option<f64> }
/// Something to show that nobody waits for.
#[derive(Clone, Debug, PartialEq)]
pub enum Note {
    Say(String),
    /// Select this.
    Go(Area),
    Progress { at: f64, of: f64 },
    /// The dialog that was shown is over.
    Shut,
    /// Something wrong with a row, or with one cell of it.
    Mark { sheet: u16, row: u32, col: Option<u32>, text: String },
}
/// A dialog as it should look now.
#[derive(Clone, Debug, PartialEq)]
pub struct View {
    pub id: u32,
    /// It wasn't the one that was shown before, so everything is told.
    pub fresh: bool,
    pub title: String, pub parts: Vec<Showing>, pub buttons: Vec<String>,
    /// What is wrong, and in which field if it is about one.
    pub marks: Vec<(Option<String>, String)>,
}
#[derive(Clone, Debug, PartialEq)]
pub enum Showing {
    Hidden, Text(String),
    Field {
        name: String, label: String, kind: Kind, several: bool, needed: bool,
        choices: Option<Rc<Vec<Out>>>, /** They are as they were. */ same: bool, /** By their places. */ chosen: Vec<u32>,
        /// None: as the person left it.
        value: Option<Out>,
    },
}
/// A dialog that is open.
struct Opened { id: u32, frame: u32, did: Act, marks: Vec<(Option<String>, String)>, /** The fields as the person left them. */ left: Record, choices: HashMap<String, Rc<Vec<Out>>>, hidden: Vec<String>, button: Option<String> }
/// What the person did in a dialog.
#[derive(Clone, Copy, PartialEq)]
enum Act { Nothing, Changed(u32), First, Other }
/// What a script wants next.
#[derive(Clone, Debug, PartialEq)]
pub enum Want {
    /// Its slice is over: `go` again when others have had their turn.
    More,
    /// Show this, and `go` when the person says OK.
    Tell { text: String },
    /// `answer`, then `go`.
    Ask(Question),
    /// `reply`, then `go`.
    Call(Asking),
    /// `done_in`, then `go`.
    Dialog(Rc<View>),
    /// `sent`, then `go`: check these rows, and if there is a service, have them sent once the script's changes are kept.
    Send { to: Option<String>, sheet: u16, row: u32, rows: u32 },
    /// `go` after this long.
    Wait { seconds: f64 },
    /// It has finished. These cells were changed, each named once, since the last `sort` if there was one, and these rows
    /// deleted: one step to undo.
    Kept { changed: Vec<At>, gone: Vec<(u16, u32)> },
    /// It said `undo`: everything it did is undone, and what started it should be too.
    Undone,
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
/// Of one `submit` or `check`.
const MOST_ROWS: u32 = 1000;
/// Bytes of new lists before it is worth looking for old ones.
const HEAVY: usize = 32 << 20;
/// The kind of an entry that isn't about a cell. No `Book` uses it.
const EVENT: u8 = 255;
/// What else can be undone.
enum Did { Deleted, /** With the rows that were gone then. */ Sorted(Vec<(u16, u32)>) }

/// A list's header, and what belongs to it.
struct Held { at: u32, size: u32, /** Slots of its own, else the sheet's cells. */ items: Option<u32> }
struct State {
    program: Rc<Program>,
    base: u32,
    log: Vec<Entry>,
    failure: Option<Want>,
    said: String,
    want: Option<Want>,
    notes: Vec<Note>,
    lists: HashMap<u32, Held>,
    /// Bytes of lists made since the last sweep.
    heavy: usize,
    records: HashMap<u32, Rc<Record>>,
    next: u32,
    items: Vec<Item>,
    did: Vec<Did>,
    /// Whether a change started this, and whether that is to be undone.
    by_change: bool, undone: bool,
    /// It may only look and mark.
    looks: bool,
    /// The frame of the dialog that said so, if one did. A problem that is caught further out ends it.
    looking: u32,
    dialogs: Vec<Opened>,
    /// The number of the dialog that is shown.
    shown: u32, numbers: u32,
    sending: (u16, u32, u32), refused: Option<String>,
    /// Rows that are deleted. The cells they had are blank until the end.
    gone: Vec<(u16, u32)>,
}

pub struct Run { state: Box<State>, entry: u32, stack: (u32, u32), /** Lists and records left after the last sweep. */ kept: usize, over: Option<Want> }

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
        let state = State { program, base, log: vec![], failure: None, said: String::new(), want: None, notes: vec![], lists: HashMap::default(), heavy: 0, records: HashMap::default(), next: 0, items: vec![], did: vec![], by_change: false, undone: false, looks: false, looking: 0, dialogs: vec![], shown: 0, numbers: 0, sending: (0, 0, 0), refused: None, gone: vec![] };
        Run { state: Box::new(state), entry: entry as u32, stack, kept: 0, over: None }
    }

    /// Runs until the script wants something, is finished, or has used its fuel. Until a question has been answered, that
    /// question is all it gives.
    pub fn go(&mut self, book: &mut dyn Book, call: &mut dyn FnMut(u32, u32, u32) -> i32) -> Want {
        if let Some(over) = &self.over { return over.clone() }
        if let Some(w @ (Want::Ask(_) | Want::Call(_) | Want::Dialog(_) | Want::Send { .. })) = &self.state.want { return w.clone() }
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
                    Some(w @ (Want::Ask(_) | Want::Call(_) | Want::Dialog(_) | Want::Send { .. })) => w,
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
    /// A change started this, so it can be undone.
    pub fn by_change(&mut self) { self.state.by_change = true }
    /// This is a check: it changes nothing, and only then may it mark.
    pub fn only_looks(&mut self) { self.state.looks = true }
    /// The `reply` of an `on reply from …`, before the first `go`.
    pub fn give(&mut self, book: &mut dyn Book, v: &Item) {
        let store = book.store();
        let at = self.stack.0 + self.state.program.funcs[self.entry as usize].layout.var(1);
        self.state.put(store, at, v);
    }
    /// What came of `Want::Send`: what is wrong with the rows, if something is.
    pub fn sent(&mut self, wrong: Option<String>) { if let Some(Want::Send { .. }) = &self.state.want { (self.state.refused, self.state.want) = (wrong, None) } }
    /// What the person did in the dialog `go` gave, as `{do, field, button, values}`: `do` is `type`, `change`, `press` or `close`.
    /// Values are as typed, dates as `2027-01-05`, and choices by their places. `typed` reads numbers and dates.
    pub fn done_in(&mut self, book: &mut dyn Book, r: &Record, typed: &dyn Fn(&str, Kind) -> Out) {
        let Some(Want::Dialog(view)) = self.state.want.clone() else { return };
        let Some(i) = self.state.dialogs.iter().position(|d| d.id == view.id) else { return };
        let text = |r: &Record, name: &str| match item::find(r, name) { Some(Item::One(Out::Text(s))) => s.clone(), _ => String::new() };
        let values = if let Some(Item::Record(v)) = item::find(r, "values") { v.clone() } else { Rc::default() };
        let open = &mut self.state.dialogs[i];
        let (mut bad, mut now) = (vec![], open.left.clone());
        for p in &view.parts {
            let Showing::Field { name, kind, several, needed, choices, .. } = p else { continue };
            let told = item::find(&values, name);
            let at = |v: &Item| if let (Item::One(Out::Number(n)), Some(c)) = (v, choices) { c.get(*n as usize).cloned() } else { None };
            let v = match (told.unwrap_or(&Item::One(Out::Blank)), choices) {
                _ if told.is_none() => item::find(&now, name).cloned().unwrap_or(Item::One(Out::Blank)),
                (Item::List(l), Some(_)) if *several => { let all: Vec<Item> = l.iter().filter_map(at).map(Item::One).collect(); if all.is_empty() { Item::One(Out::Blank) } else { Item::List(Rc::new(all)) } }
                (v, Some(_)) => Item::One(at(v).unwrap_or(Out::Blank)),
                (Item::One(Out::Text(s)), _) if s.trim().is_empty() => Item::One(Out::Blank),
                (Item::One(Out::Text(s)), None) if matches!(kind, Kind::Number | Kind::Date) => match fit(*kind, &typed(s, *kind)) { Ok(v) => Item::One(v), Err(said) => { bad.push((Some(name.clone()), said)); Item::One(Out::Blank) } },
                (Item::One(v @ Out::Number(_)), None) if *kind == Kind::Number => Item::One(v.clone()),
                (Item::One(v @ (Out::Text(_) | Out::YesNo(_))), None) => Item::One(v.clone()),
                _ => Item::One(Out::Blank),
            };
            let empty = matches!(v, Item::One(Out::Blank)) || *kind == Kind::YesNo && choices.is_none() && v != Item::One(Out::YesNo(true));
            if *needed && empty && !bad.iter().any(|b| b.0.as_ref() == Some(name)) { bad.push((Some(name.clone()), if choices.is_some() { words::CHOOSE } else if *kind == Kind::YesNo { words::TICK } else { words::FILL_IN }.into())) }
            if let Some(slot) = now.iter_mut().find(|x| x.0 == *name) { slot.1 = v }
        }
        open.button = None;
        open.did = match text(r, "do").as_str() {
            "close" => { open.marks.clear(); Act::Other }
            "press" => {
                let button = if let Some(Item::One(Out::Number(n))) = item::find(r, "button") { *n as usize } else { 0 };
                open.button = view.buttons.get(button).cloned();
                open.marks.clear();
                if button > 0 { Act::Other } else if bad.is_empty() { Act::First } else { open.marks = bad; Act::Nothing }
            }
            _ => {
                let field = text(r, "field");
                open.marks.retain(|m| m.0.as_ref().is_some_and(|m| *m != field));
                if text(r, "do") != "change" { Act::Nothing } else { view.parts.iter().position(|p| matches!(p, Showing::Field { name, .. } if *name == field)).map_or(Act::Nothing, |i| Act::Changed(i as u32)) }
            }
        };
        open.left = now.clone();
        let at = self.state.base + base::ANSWER;
        self.state.put(book.store(), at, &Item::Record(Rc::new(now)));
        self.state.want = None;
    }
    /// What came of the call `go` gave: a record.
    pub fn reply(&mut self, book: &mut dyn Book, v: Record) {
        let Some(Want::Call(_)) = &self.state.want else { return };
        let at = self.state.base + base::ANSWER;
        self.state.put(book.store(), at, &Item::Record(Rc::new(v)));
        self.state.want = None;
    }
    /// The Stop button. It works at any moment between two calls of `go`.
    pub fn stop(&mut self, book: &mut dyn Book) -> Want { match &self.over { Some(w) => w.clone(), None => self.undo(book, Want::Stopped) } }
    /// Notices since the last time, from `tell … quietly`, `go to` and `progress`.
    pub fn notes(&mut self) -> Vec<Note> { std::mem::take(&mut self.state.notes) }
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
        if !untidy && self.state.heavy < HEAVY && self.state.lists.len() + self.state.records.len() < 2 * self.kept + 256 { return }
        let (mut used, mut records) = (HashSet::default(), HashSet::default());
        let mut look = |at: u32| match store.read_u32(at) as u8 { tag::LIST => { used.insert(store.read_u32(at + 8)); } tag::RECORD => { records.insert(store.read_u32(at + 8)); } _ => {} };
        look(self.state.base + base::ANSWER);
        self.variables(store, &mut look);
        for (h, l) in std::mem::take(&mut self.state.lists) { if used.contains(&h) { self.state.lists.insert(h, l); } else { l.free(h, store) } }
        // Lists may hold records, but not the other way: what is in a record is its own.
        for l in self.state.lists.values() { if let Some(at) = l.items { for i in 0..l.size / 16 { if store.read_u32(at + 16 * i) as u8 == tag::RECORD { records.insert(store.read_u32(at + 16 * i + 8)); } } } }
        for (id, r) in std::mem::take(&mut self.state.records) { if records.contains(&id) { self.state.records.insert(id, r); } }
        self.kept = self.state.lists.len() + self.state.records.len();
        self.state.heavy = 0;
        if untidy {
            let mut slots = self.slots(store);
            slots.extend(book.slots());
            book.store().tidy(&slots);
        }
    }

    fn keep(&mut self, book: &mut dyn Book) -> Want {
        if self.state.undone { self.state.undo(book, 0); return self.end(book, Want::Undone) }
        let (changed, gone) = (self.state.changed(), std::mem::take(&mut self.state.gone));
        for (cell, payload) in std::mem::take(&mut self.state.log) { let (at, old) = entry(cell, payload); if old.kind != EVENT { book.forget(at, old) } }
        self.end(book, Want::Kept { changed, gone })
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
    fit(q.kind, v)
}
fn fit(kind: Kind, v: &Out) -> Result<Out, String> {
    let v = match (v, kind) {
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
        self.cost(book.store(), 0);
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
                match self.write(book, at, &v) { Ok(()) => write_raw(book.store(), out, tag::BLANK, 0), Err(sentence) => self.say(book, sentence, out) }
            }
            places::FIND => {
                let program = self.program.clone();
                let path = &program.paths[count as usize];
                let (t, payload) = read_raw(book.store(), args);
                if t == ROW {
                    return match Self::column(book, payload, path) {
                        Ok(at) => { let v = book.read(at); self.cost(book.store(), if let Out::Text(s) = &v { s.len() >> 8 } else { 0 }); book.store().answer(out, &v) }
                        Err(sentence) => self.wrong(book.store(), sentence),
                    };
                }
                let Some(r) = self.records.get(&(payload as u32)).filter(|_| t == tag::RECORD) else {
                    let blank = matches!(t, tag::BLANK | tag::EMPTY) && self.records.is_empty();
                    return self.wrong(book.store(), if blank { words::NO_ROW } else { words::NO_PARTS }.into());
                };
                let mut v = Ok(Item::Record(r.clone()));
                for name in path { v = v.and_then(|v| if let Item::Record(r) = v { item::find(&r, name).cloned().ok_or(name) } else { Err(name) }) }
                match v {
                    Ok(v) => self.put(book.store(), out, &v),
                    // Not a failure yet, as `otherwise` may follow.
                    Err(name) => book.store().answer(out, &Out::Problem(Trouble { code: ProblemCode::Name, parts: vec![name.clone()], from: None })),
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
                    (tag::EMPTY, own::WHOLE_RECORD) => (words::WHOLE_RECORD.into(), None),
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
                // A dialog that was open further in is over.
                self.dialogs.retain(|d| d.frame <= args);
                let shown = self.shown;
                if shown > 0 && !self.dialogs.iter().any(|d| d.id == shown) { self.shown = 0; self.note(Note::Shut) }
                if args < self.looking { (self.looks, self.looking) = (false, 0) }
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
            places::ITEM => { if count == 0 { self.items.clear() } let v = self.item(book.store(), args); self.items.push(v) }
            places::LIST => {
                let items = std::mem::take(&mut self.items);
                let store = book.store();
                let h = self.items(store, &items[..count as usize]);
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
                if let Out::Text(s) = book.store().value(Place::slot(args)) { self.note(Note::Say(s)) }
            }
            places::ASK => {
                let frame = &self.program.funcs[book.store().read_u32(out) as usize].layout;
                let slot = |v: u32| out + frame.var(v);
                let request = &self.program.requests[args as usize];
                if let Request::Send(to) = request { let (sheet, row, rows) = self.sending; self.want = Some(Want::Send { to: to.clone(), sheet, row, rows }); return }
                if let Request::Dialog { with, id, title, parts, buttons } = request {
                    let slots = [*with, *id, *title].map(slot);
                    let of: Vec<_> = parts.iter().map(|p| (slot(p.text), p.when.map(slot), p.field.as_ref().and_then(|f| f.from).map(slot))).collect();
                    let program = self.program.clone();
                    let Request::Dialog { parts, .. } = &program.requests[args as usize] else { return };
                    let view = self.view(book.store(), slots, parts, &of, buttons.clone());
                    self.want = Some(Want::Dialog(Rc::new(view)));
                    return;
                }
                let Request::Call { to, using, with, within } = request else { self.want = Some(asked(request, |v| book.store().value(Place::slot(slot(v))))); return };
                let store = book.store();
                let with = match self.item(store, slot(*with)) { Item::Record(r) => r, _ => Rc::default() };
                let to = match to { Ok(name) => Ok(name.clone()), Err(v) => Err(if let Out::Text(s) = store.value(Place::slot(slot(*v))) { s } else { String::new() }) };
                let within = within.and_then(|v| if let Out::Number(n) = store.value(Place::slot(slot(v))) { Some(n) } else { None });
                self.want = Some(Want::Call(Asking { to, using: using.clone(), with, within }));
            }
            places::PUT => {
                let program = self.program.clone();
                let path = &program.paths[out as usize];
                let (t, payload) = read_raw(book.store(), args);
                if t == ROW {
                    let v = match book.store().value(Place::slot(count)) { Out::List { .. } => Out::Problem(group()), v => v };
                    let done = if let Out::Problem(t) = &v { Err(values::sentence(t)) } else { Self::column(book, payload, path).and_then(|at| self.write(book, at, &v)) };
                    if let Err(sentence) = done { self.wrong(book.store(), sentence) }
                    return;
                }
                let v = self.item(book.store(), count);
                let new = self.records.get(&(payload as u32)).filter(|_| t == tag::RECORD).and_then(|r| item::with(r, path, v));
                match new {
                    Some(r) => self.put(book.store(), args, &Item::Record(Rc::new(r))),
                    None => { let none = matches!(t, tag::BLANK | tag::EMPTY) && self.records.is_empty(); self.wrong(book.store(), if none { words::NO_ROW } else { words::NOT_A_RECORD }.into()) }
                }
            }
            places::RECORD => {
                let items = std::mem::take(&mut self.items);
                let r: Record = self.program.paths[args as usize].iter().cloned().zip(items.into_iter().take(count as usize)).collect();
                self.cost(book.store(), r.len() / 8);
                self.put(book.store(), out, &Item::Record(Rc::new(r)));
            }
            places::PICK => {
                let store = book.store();
                let (Out::Number(n), tag::LIST) = (store.value(Place::slot(count)), store.read_u32(args) as u8) else { return self.wrong(store, words::NOT_A_LIST.into()) };
                let h = store.read_u32(args + 8);
                let size = store.read_u32(h + 4) * store.read_u32(h + 8);
                if n < 1.0 || n >= size as f64 + 1.0 { return self.wrong(store, words::not_there(n, size)) }
                let v = self.item(store, store.read_u32(h + 12) + 16 * (n as u32 - 1));
                self.put(store, out, &v);
            }
            places::APPEND | places::REMOVE => {
                let store = book.store();
                if store.read_u32(args) as u8 != tag::LIST { return self.wrong(store, words::NOT_A_LIST.into()) }
                let mut slots = self.slots(store, args);
                if place == places::APPEND {
                    // Adding a list adds what is in it.
                    if store.read_u32(count) as u8 == tag::LIST { slots.extend(self.slots(store, count)) } else { slots.push(count) }
                    if slots.len() as u64 > MOST_ITEMS { return self.wrong(store, words::TOO_MANY_ITEMS.into()) }
                } else {
                    let what = self.item(store, count);
                    slots.retain(|&s| match (&what, self.item(store, s)) {
                        (Item::One(a), Item::One(b)) => values::compare(How::Same, view(a), view(&b), "en-US") != Out::YesNo(true),
                        (a, b) => *a != b,
                    });
                }
                let h = self.raw_list(store, &slots);
                store.write_list(out, h);
                self.cost(store, slots.len() / 64 + 16);
            }
            places::INSERT => {
                let sheet = args as u16;
                let row = self.gone.iter().filter(|g| g.0 == sheet).map(|g| g.1 + 1).fold(book.data(sheet).1, u32::max);
                if row >> 20 != 0 { return self.wrong(book.store(), words::FULL.into()) }
                write_raw(book.store(), out, ROW, pack(At { sheet, row, col: 0 }));
            }
            places::DELETE => {
                let (t, row) = read_raw(book.store(), args);
                if t != ROW { return self.wrong(book.store(), words::NO_ROW.into()) }
                let At { sheet, row, .. } = unpack(row);
                if self.gone.contains(&(sheet, row)) { return }
                for col in 0..book.width(sheet) { if let Err(s) = self.write(book, At { sheet, row, col }, &Out::Blank) { return self.wrong(book.store(), s) } }
                self.gone.push((sheet, row));
                self.did(Did::Deleted);
            }
            places::GONE => {
                let gone = match read_raw(book.store(), args) { (ROW, p) => { let at = unpack(p); self.gone.contains(&(at.sheet, at.row)) } _ => false };
                book.store().write_u32(self.base + base::FLAG, gone.into());
            }
            places::SORT => {
                if self.looks { return self.wrong(book.store(), words::LOOKING.into()) }
                if self.log.len() >= MOST_CHANGES { return self.wrong(book.store(), words::TOO_MANY_CHANGES.into()) }
                let cells = book.sort(self.changed(), &self.gone, args as u16, count, out != 0);
                self.cost(book.store(), cells / 8);
                let before = self.gone.clone();
                self.gone.retain(|g| g.0 != args as u16);
                self.did(Did::Sorted(before));
            }
            places::GO => { let a = self.program.areas[args as usize]; self.note(Note::Go(a)) }
            places::GO_ROW => {
                let (t, row) = read_raw(book.store(), args);
                if t != ROW { return self.wrong(book.store(), words::NO_ROW.into()) }
                let to = if count == places::ALL { Ok(unpack(row)) } else { Self::column(book, row, &self.program.paths[count as usize]) };
                match to { Ok(at) => self.note(Note::Go(Area { sheet: at.sheet, col: at.col, cols: 1, rows: Some((at.row, 1)) })), Err(s) => self.wrong(book.store(), s) }
            }
            places::MAY => if self.looks { self.wrong(book.store(), words::LOOKING.into()) },
            places::FIT => {
                let (sheet, row, rows) = if count == 1 {
                    let a = self.program.areas[args as usize];
                    let (row, rows) = a.rows.unwrap_or_else(|| { let (first, end) = book.data(a.sheet); (first, end.saturating_sub(first)) });
                    (a.sheet, row, rows)
                } else {
                    let (t, row) = read_raw(book.store(), args);
                    if t != ROW { return self.wrong(book.store(), words::NO_ROW.into()) }
                    let at = unpack(row);
                    (at.sheet, at.row, 1)
                };
                let wrong = if self.did.iter().any(|d| matches!(d, Did::Sorted(_))) { words::AFTER_SORT } else if rows > MOST_ROWS { words::TOO_MANY_ROWS }
                    else if self.gone.iter().any(|g| g.0 == sheet && g.1 >= row && g.1 - row < rows) { words::ROW_GONE } else { self.sending = (sheet, row, rows); return };
                self.wrong(book.store(), wrong.into())
            }
            places::SENT => if let Some(s) = self.refused.take() { self.wrong(book.store(), s) },
            places::FAULT => {
                if !self.looks { return self.wrong(book.store(), words::MARK_WHERE.into()) }
                let (t, row) = read_raw(book.store(), args);
                let text = if let Out::Text(s) = book.store().value(Place::slot(count)) { s } else { String::new() };
                if t == tag::RECORD {
                    let field = if out == places::ALL { None } else { self.program.paths[out as usize].first().cloned() };
                    let shown = self.shown;
                    if let Some(d) = self.dialogs.iter_mut().find(|d| d.id == shown) {
                        let field = field.and_then(|f| d.left.iter().find(|x| x.0.to_lowercase() == f.to_lowercase()).map(|x| x.0.clone()));
                        if !d.marks.iter().any(|m| m.0 == field) { d.marks.push((field, text)) }
                    }
                    return;
                }
                if t != ROW { return self.wrong(book.store(), words::NO_ROW.into()) }
                let at = if out == places::ALL { Ok((unpack(row), None)) } else { Self::column(book, row, &self.program.paths[out as usize]).map(|at| (at, Some(at.col))) };
                match at { Ok((at, col)) => self.note(Note::Mark { sheet: at.sheet, row: at.row, col, text }), Err(s) => self.wrong(book.store(), s) }
            }
            places::BEGIN => {
                let (Item::Record(r), given) = (self.item(book.store(), args), self.item(book.store(), count)) else { return };
                let mut r = (*r).clone();
                if let Item::Record(g) = given { for (n, v) in g.iter() { if let Some(x) = r.iter_mut().find(|x| x.0.to_lowercase() == n.to_lowercase()) { x.1 = v.clone() } } }
                self.numbers += 1;
                self.dialogs.push(Opened { id: self.numbers, frame: 0, did: Act::Nothing, marks: vec![], left: r.clone(), choices: HashMap::default(), hidden: vec![], button: None });
                self.put(book.store(), args, &Item::Record(Rc::new(r)));
                book.store().answer(out, &Out::Number(self.numbers.into()));
            }
            places::LOOK => {
                if let (Some(d), 1) = (self.dialogs.last_mut(), args) { d.frame = out }
                (self.looks, self.looking) = if args == 1 { (true, out) } else { (false, 0) }
            }
            places::DONE => {
                let id = Self::number(book.store(), args);
                let yes = self.dialogs.iter().find(|d| d.id == id).is_none_or(|d| match (count, d.did) {
                    (places::FIRST, did) => did == Act::First,
                    (places::OVER, did) => did == Act::Other || did == Act::First && d.marks.is_empty(),
                    (n, did) => did == Act::Changed(n),
                });
                book.store().answer(out, &Out::YesNo(yes));
            }
            places::SHUT => {
                let id = Self::number(book.store(), out);
                let (Some(i), Item::Record(r)) = (self.dialogs.iter().position(|d| d.id == id), self.item(book.store(), args)) else { return };
                let d = self.dialogs.remove(i);
                let mut r = (*r).clone();
                for x in r.iter_mut().filter(|x| d.hidden.contains(&x.0)) { x.1 = Item::One(Out::Blank) }
                r.push(("button".into(), Item::One(d.button.map_or(Out::Blank, Out::Text))));
                self.put(book.store(), args, &Item::Record(Rc::new(r)));
                self.shown = 0;
                self.note(Note::Shut);
            }
            places::UNDO => if self.by_change { self.undone = true } else { self.wrong(book.store(), words::UNDO.into()) },
            places::PROGRESS => {
                let mut number = |at: u32| if let Out::Number(n) = book.store().value(Place::slot(at)) { n } else { 0.0 };
                let new = Note::Progress { at: number(args), of: number(count) };
                // Only the last one is of any use.
                if let Some(Note::Progress { .. }) = self.notes.last() { self.notes.pop(); }
                self.note(new);
            }
            _ => {}
        }
    }
    fn number(store: &mut Store, at: u32) -> u32 { if let Out::Number(n) = store.value(Place::slot(at)) { n as u32 } else { 0 } }
    /// `of`: for each part, where its text, its `when` and its choices are.
    fn view(&mut self, store: &mut Store, [with, id, title]: [u32; 3], parts: &[steps::Line], of: &[(u32, Option<u32>, Option<u32>)], buttons: Vec<String>) -> View {
        let text = |store: &mut Store, at| if let Out::Text(s) = store.value(Place::slot(at)) { s } else { String::new() };
        let id = Self::number(store, id);
        let now = if let Item::Record(r) = self.item(store, with) { r } else { Rc::default() };
        let fresh = std::mem::replace(&mut self.shown, id) != id;
        let title = text(store, title);
        let Some(d) = self.dialogs.iter_mut().find(|d| d.id == id) else { return View { id, fresh, title, parts: vec![], buttons, marks: vec![] } };
        let was = std::mem::take(&mut d.hidden);
        let parts = parts.iter().zip(of).map(|(p, &(says, when, from))| {
            if when.is_some_and(|w| store.value(Place::slot(w)) != Out::YesNo(true)) { if let Some(f) = &p.field { d.hidden.push(f.name.clone()) } return Showing::Hidden }
            let label = text(store, says);
            let Some(f) = &p.field else { return Showing::Text(label) };
            let v = item::find(&now, &f.name).cloned().unwrap_or(Item::One(Out::Blank));
            let choices = from.map(|at| match store.value(Place::slot(at)) { Out::List { items, .. } => items, v => vec![v] }.into_iter().filter(|v| !matches!(v, Out::Blank | Out::Problem(_) | Out::Waiting)).collect::<Vec<_>>()).map(Rc::new);
            let same = !fresh && choices.is_some() && d.choices.get(&f.name) == choices.as_ref();
            if let (false, Some(c)) = (same, &choices) { d.choices.insert(f.name.clone(), c.clone()); }
            let place = |v: &Item| if let (Item::One(v), Some(c)) = (v, &choices) { c.iter().position(|c| *v != Out::Blank && values::compare(How::Same, view(c), view(v), "en-US") == Out::YesNo(true)).map(|i| i as u32) } else { None };
            let chosen = match &v { Item::List(l) if f.several => l.iter().filter_map(place).collect(), v => place(v).into_iter().collect() };
            let told = fresh || was.contains(&f.name) || item::find(&d.left, &f.name) != Some(&v);
            let value = (told && choices.is_none()).then(|| if let Item::One(v) = &v { fit(f.kind, v).unwrap_or(Out::Blank) } else { Out::Blank });
            Showing::Field { name: f.name.clone(), label, kind: f.kind, several: f.several, needed: f.needed, choices, same, chosen, value }
        }).collect();
        View { id, fresh, title, parts, buttons, marks: d.marks.clone() }
    }
    fn cost(&self, store: &Store, n: usize) { store.write_u32(self.base + base::COST, n as u32) }
    fn wrong(&mut self, store: &Store, sentence: String) { self.said = sentence; store.write_u32(self.base + base::WRONG, 1) }
    fn note(&mut self, n: Note) { if self.notes.len() == MOST_NOTES { self.notes.remove(0); } self.notes.push(n) }
    fn did(&mut self, d: Did) { self.did.push(d); self.log.push(((EVENT as u64) << 56, 0)) }
    /// The cell of a row that a path names.
    fn column(book: &dyn Book, row: u64, path: &[String]) -> Result<At, String> {
        let [name] = path else { return Err(words::NO_PARTS.into()) };
        let at = unpack(row);
        book.column(at.sheet, name).map(|col| At { col, ..at }).ok_or_else(|| words::no_column(name))
    }
    fn write(&mut self, book: &mut dyn Book, at: At, v: &Out) -> Result<(), String> {
        if !self.gone.is_empty() && self.gone.contains(&(at.sheet, at.row)) { return Err(words::ROW_GONE.into()) }
        self.set(book, at, v)
    }
    fn set(&mut self, book: &mut dyn Book, at: At, v: &Out) -> Result<(), String> {
        if self.looks { return Err(words::LOOKING.into()) }
        if self.log.len() >= MOST_CHANGES { return Err(words::TOO_MANY_CHANGES.into()) }
        let old = book.write(at, v)?;
        self.log.push((pack(at) | (old.kind as u64) << 56, old.payload));
        Ok(())
    }
    /// Cells written since the last `sort`, each once, but for those in rows that are gone.
    fn changed(&self) -> Vec<At> {
        let mut left = self.did.len();
        let last = self.log.iter().rposition(|e| (e.0 >> 56) as u8 == EVENT && { left -= 1; matches!(self.did[left], Did::Sorted(_)) });
        let from = last.map_or(0, |i| i + 1);
        let gone: HashSet<(u16, u32)> = self.gone.iter().copied().collect();
        let mut seen = HashSet::default();
        self.log[from..].iter().map(|&(cell, payload)| entry(cell, payload)).filter(|(at, old)| old.kind != EVENT && !gone.contains(&(at.sheet, at.row)) && seen.insert(*at)).map(|e| e.0).collect()
    }
    fn item(&self, store: &Store, slot: u32) -> Item {
        match read_raw(store, slot) {
            (tag::RECORD, id) => self.records.get(&(id as u32)).map_or(Item::One(Out::Blank), |r| Item::Record(r.clone())),
            (tag::LIST, h) if self.lists.get(&(h as u32)).is_some_and(|l| l.items.is_some()) => Item::List(Rc::new(self.slots(store, slot).into_iter().map(|s| self.item(store, s)).collect())),
            (ROW, _) => Item::One(GROUP.clone()),
            _ => match store.value(Place::slot(slot)) { Out::List { items, .. } => Item::List(Rc::new(items.into_iter().map(Item::One).collect())), v => Item::One(v) },
        }
    }
    fn put(&mut self, store: &mut Store, slot: u32, v: &Item) {
        match v {
            Item::One(v) => store.answer(slot, v),
            Item::Record(r) => { self.next += 1; self.records.insert(self.next, r.clone()); write_raw(store, slot, tag::RECORD, self.next.into()) }
            Item::List(l) => { let h = self.items(store, l); self.cost(store, l.len() / 16 + 16); store.write_list(slot, h) }
        }
    }
    /// Where the items of a list of the run's own are.
    fn slots(&self, store: &Store, list: u32) -> Vec<u32> {
        let h = store.read_u32(list + 8);
        let at = store.read_u32(h + 12);
        (0..store.read_u32(h + 4) * store.read_u32(h + 8)).map(|i| at + 16 * i).collect()
    }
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
        let (header, at) = self.room(store, items.len() as u32);
        for (i, v) in items.iter().enumerate() { store.answer(at + 16 * i as u32, if matches!(v, Out::List { .. }) { &GROUP } else { v }) }
        header
    }
    fn items(&mut self, store: &mut Store, items: &[Item]) -> u32 {
        let (header, at) = self.room(store, items.len() as u32);
        for (i, v) in items.iter().enumerate() { let slot = at + 16 * i as u32; if let Item::List(_) = v { store.answer(slot, &GROUP) } else { self.put(store, slot, v) } }
        header
    }
    /// Copies of these slots, none of which holds a list.
    fn raw_list(&mut self, store: &mut Store, slots: &[u32]) -> u32 {
        let (header, at) = self.room(store, slots.len() as u32);
        for (i, s) in slots.iter().enumerate() { let (t, p) = read_raw(store, *s); write_raw(store, at + 16 * i as u32, t, p) }
        header
    }
    fn room(&mut self, store: &mut Store, n: u32) -> (u32, u32) {
        let (header, at) = (store.alloc(16), store.alloc(16 * n));
        self.heavy += 16 * n as usize;
        for (i, v) in [0, n, 1, at].into_iter().enumerate() { store.write_u32(header + 4 * i as u32, v) }
        self.lists.insert(header, Held { at, size: 16 * n, items: Some(at) });
        (header, at)
    }
    fn undo(&mut self, book: &mut dyn Book, to: usize) {
        while self.log.len() > to {
            let Some((cell, payload)) = self.log.pop() else { return };
            let (at, old) = entry(cell, payload);
            if old.kind != EVENT { book.put_back(at, old); continue }
            match self.did.pop() { Some(Did::Sorted(gone)) => { self.gone = gone; book.unsort() } Some(Did::Deleted) => { self.gone.pop(); } None => {} }
        }
    }
}
static GROUP: Out = Out::Problem(Trouble { code: ProblemCode::Group, parts: vec![], from: None });
fn group() -> Trouble { Trouble { code: ProblemCode::Group, parts: vec![], from: None } }

fn asked(r: &Request, mut value: impl FnMut(u32) -> Out) -> Want {
    let text = |v: Out| if let Out::Text(s) = v { s } else { String::new() };
    match r {
        Request::Tell(v) => Want::Tell { text: text(value(*v)) },
        Request::Call { .. } | Request::Send(_) | Request::Dialog { .. } => Want::More,
        Request::Wait(v) => Want::Wait { seconds: match value(*v) { Out::Number(n) => n.max(0.0), _ => 0.0 } },
        Request::Ask { text: t, kind, several, from, start } => Want::Ask(Question {
            text: text(value(*t)), kind: *kind, several: *several,
            choices: from.map(|v| match value(v) { Out::List { items, .. } => items, v => vec![v] }.into_iter().filter(|v| !matches!(v, Out::Blank | Out::Problem(_))).collect()),
            start: start.map(value).filter(|v| *v != Out::Blank),
        }),
    }
}
