//! Scripts on the real sheet: C2 section 7. Packet S compiles and steps them; here is the `Book` that they work on.
//!
//! What a script writes goes straight to the calculated cells, as an edit would put it there, but the book itself stays as
//! it was. So a cell can always be put back from the book, formula and all, and saving meanwhile gives the book from
//! before. When the script is done, what it changed becomes one ordinary transaction.
//!
//! Formulas that depend on what was written are only marked, and worked out when the script reads them, when the screen
//! shows them, or at the end.
use super::cells;
use super::{calc, library, words, Engine, Machine};
use crate::book::Refused;
use crate::c1::*;
use crate::json::{Any, Json, Writer};
use crate::patter;
use crate::script::{self, Asking, At, Event, Item, Kind, Note, Old, Question, Run, Showing, View, Want};
use crate::store::{tag, Column, Store};
use crate::values::Out;
use crate::maps::{HashMap, HashSet};
use std::rc::Rc;

/// How often the screen shows what a script has done so far, in days.
const SHOW: f64 = 100.0 / 86_400_000.0;
/// Writes between two looks at the clock.
const LOOK: u32 = 256;
/// The most characters in a cell, and cells in one `set`: C1 section 3.
const TEXT: usize = 32_767;
const CELLS: usize = 1_000_000;

// Kinds of `Old`. Beyond these: an earlier value of the script's own, as its tag and payload.
const BOOK: u8 = 0;
const WORDS: u8 = 1;
const VALUE: u8 = 2;
/// What a `sort` brought there, last of `Desk::taken`.
const GIVEN: u8 = 200;

/// What `Book` needs to know while a script runs.
#[derive(Default)]
pub(super) struct Desk {
    home: u16,
    /// Cells that hold a value of the script's instead of the book's.
    wrote: HashSet<At>,
    /// Texts of its own that it has written over.
    texts: Vec<String>,
    /// Of those cells, the ones with a formula that a `sort` moved there, or that it left to the column's rule.
    given: HashMap<At, Option<Content>>,
    /// The same, written over since.
    taken: Vec<Option<Content>>,
    /// The other pair of clock and random numbers. A formula keeps the ones of the last change, or it would give something
    /// else when the script fails and everything goes back.
    other: (f64, u64),
    /// Compiled code of the script is running, and holds text that `Store::tidy` would move.
    inside: bool,
    /// Some formula can fill the cells around it.
    lists: bool,
    begun: f64,
    writes: u32,
    pauses: u32,
    /// One for each `sort` so far, with what had to be done to the book up to it.
    stages: Vec<Stage>,
}
struct Stage {
    ops: Vec<Op>,
    sheet: u16,
    /// The ids of the sheet's first rows from now on, and how many rows have gone from among them.
    rows: Vec<RowId>, less: u32,
    /// What the cells it changed were before, and whether the script had written them.
    before: Vec<(At, bool, Option<Content>)>,
}
/// A script that has begun.
pub(super) struct Play {
    n: u32,
    pub run: Run,
    kernels: (u32, u32),
    label: String,
    /// What it waits for.
    asked: Option<(String, Option<Kind>)>,
    /// That is a web call.
    calls: bool,
    shown: f64,
    /// For one that a change started: when it began, and that change.
    due: Option<(f64, String)>,
    /// It waits for rows to be checked, and a script that checks may run meanwhile.
    sends: bool,
    /// It waits for a dialog.
    fills: bool,
    /// It is such a script, and this is what it found.
    marks: Option<Vec<Mark>>,
}
/// What a script begins with.
#[derive(Default)]
struct Start { row: Option<(u16, u32)>, /** What started it. */ change: Option<String>, looks: bool, reply: Option<Item> }
/// A script that a change should start, for one row of it.
pub(super) struct Due { script: Id, handler: usize, sheet: Id, row: RowId, tx: String }
/// A change of more rows than this starts nothing, but says so.
const DUE: usize = 1000;
/// How long typing waits for a script that started by itself, in days.
const PATIENCE: f64 = 1.0 / 86_400.0;

type R<T> = Result<T, Refused>;
fn no<T>(why: Refusal, message: impl Into<String>) -> R<T> { Err(Refused { why, op: 0, message: message.into() }) }

fn content(v: Out) -> Content {
    match v { Out::Number(v) => Content::Number { v }, Out::Text(v) => Content::Text { v }, Out::YesNo(v) => Content::Bool { v }, Out::Date(v) => Content::Date { v }, _ => Content::Blank {} }
}
fn told(v: &Out) -> Value {
    match v { Out::Number(v) => Value::Number { v: *v }, Out::Text(v) => Value::Text { v: v.clone() }, Out::YesNo(v) => Value::Bool { v: *v }, Out::Date(v) => Value::Date { v: *v }, _ => Value::Blank {} }
}
fn heard(v: Value) -> Out {
    match v {
        Value::Number { v } => Out::Number(v),
        Value::Text { v } => Out::Text(v),
        Value::Bool { v } => Out::YesNo(v),
        Value::Date { v } => Out::Date(v),
        Value::List { v, .. } => Out::List { rows: v.len() as u32, cols: 1, items: v.into_iter().map(heard).collect() },
        _ => Out::Blank,
    }
}
fn wanted(what: &str, more: impl FnOnce(&mut Writer)) -> Any {
    let mut w = Writer::default();
    w.open("want", what);
    more(&mut w);
    w.close();
    Any(String::from_utf8(w.0).unwrap_or_default())
}
fn kind_name(k: Kind) -> &'static str { match k { Kind::Text => "text", Kind::LongText => "long text", Kind::Number => "number", Kind::Date => "date", Kind::YesNo => "yes no" } }
/// What the page needs to ask it.
fn question(q: &Question) -> Any {
    let kind = kind_name(q.kind);
    wanted("ask", |w| {
        w.put("text", &q.text);
        w.name("kind");
        w.text(kind);
        if let Some(c) = &q.choices { w.put("choices", &c.iter().map(told).collect::<Vec<_>>()); w.put("several", &q.several) }
        if let Some(s) = &q.start { w.put("start", &told(s)) }
    })
}

/// Typed text is read the way a cell would read it, so with the region's own decimal mark.
fn typed(text: &str, kind: Kind, region: &str, now: f64) -> Out {
    match patter::read_typed(text, region, now).content {
        Content::Number { v } if kind == Kind::Number => Out::Number(v),
        Content::Date { v } if kind == Kind::Date => Out::Date(v),
        _ => Out::Text(text.into()),
    }
}
/// A dialog for the page. Lines that aren't shown are `{}`, so that the others keep their places.
fn dialog(v: &View) -> Any {
    wanted("dialog", |w| {
        w.put("id", &v.id);
        w.put("fresh", &v.fresh);
        w.put("title", &v.title);
        w.put("buttons", &v.buttons);
        w.name("parts");
        w.raw("[");
        for (i, p) in v.parts.iter().enumerate() {
            if i > 0 { w.raw(",") }
            w.open("", "");
            match p {
                Showing::Hidden => {}
                Showing::Text(s) => w.put("text", s),
                Showing::Field { name, label, kind, several, needed, choices, same, chosen, value } => {
                    w.put("field", name);
                    w.put("label", label);
                    w.name("kind");
                    w.text(kind_name(*kind));
                    w.put("several", several);
                    w.put("needed", needed);
                    if let Some(c) = choices { if !same { w.put("choices", &c.iter().map(told).collect::<Vec<_>>()) } w.put("chosen", chosen) }
                    if let Some(v) = value { w.put("value", &told(v)) }
                }
            }
            w.close();
        }
        w.raw("]");
        w.name("marks");
        w.raw("[");
        for (i, (field, text)) in v.marks.iter().enumerate() { if i > 0 { w.raw(",") } w.open("", ""); w.maybe("field", field); w.put("text", text); w.close() }
        w.raw("]");
    })
}
/// What the page needs to call a service.
fn calling(c: &Asking) -> Any {
    wanted("call", |w| {
        match &c.to { Ok(name) => w.put("service", name), Err(url) => w.put("url", url) }
        w.maybe("using", &c.using);
        w.name("with");
        Item::Record(c.with.clone()).write(w);
        w.maybe("within", &c.within);
    })
}

impl<M: Machine> Engine<M> {
    /// Begins a script, or with no handler only looks for mistakes. Without an id, whichever script has the handler.
    /// `text`: a script of the host's own, which isn't in the book, and so needs no trust in it.
    pub(super) fn begin_script(&mut self, n: u32, id: &str, handler: &str, at: Option<CellRef>, with: Option<String>, text: Option<String>) -> R<Option<Reply>> {
        if !self.trusted && text.is_none() { return no(Refusal::Locked, words::NOT_TRUSTED) }
        let event = script::event(handler);
        let own = text.is_some();
        if let (Some(Event::Change(_)), false) = (&event, own) { return self.begin_due(n, id) }
        let Some(live) = &self.live else { return no(Refusal::Unknown, words::NOTHING_OPEN) };
        let sources: Vec<String> = text.map_or_else(|| live.scripts().iter().filter(|s| id.is_empty() || s.id == id).map(|s| s.source.clone()).collect(), |t| vec![t]);
        if sources.is_empty() && !id.is_empty() { return no(Refusal::Unknown, words::NO_SCRIPT) }
        let (sheets, shown) = (live.outline(&|_| 0).sheets, self.window.as_ref().and_then(|w| self.sheet_at(&w.sheet)));
        self.desk.home = shown.unwrap_or(0);
        if handler.is_empty() {
            for s in &sources { 
                let m = script::compile(s, self).err().unwrap_or_else(|| script::nowhere(s, self));
                if !m.is_empty() { return no(Refusal::BadValue, words::mistakes(&m)) }
            }
            return Ok(Some(super::ask::done()));
        }
        let Some(event) = event else { return no(Refusal::Unknown, words::no_handler(handler)) };
        let Some((source, place)) = sources.iter().find_map(|s| Some((s, script::handler(s, &event)?))) else { return no(Refusal::Unknown, words::no_handler(handler)) };
        let mut label = words::SCRIPT.to_string();
        // The row it is about, if that is one with data.
        let spot = at.and_then(|c| Some((self.sheet_at(&c.sheet)?, c.row, c.col)));
        let row = spot.filter(|s| s.1 >= self.sheets[s.0 as usize].data().0).map(|s| (s.0, s.1));
        if let Event::Check(p) | Event::Select(p) = &event {
            let Some((sheet, row, col)) = spot else { return Ok(Some(super::ask::done())) };
            self.desk.home = sheet;
            let whole = matches!(event, Event::Check(_));
            // A check is for all of a row, whichever column it names.
            let inside = script::area(p, self).is_some_and(|a| a.sheet == sheet && (whole || col >= a.col && col - a.col < a.cols && a.rows.is_none_or(|(from, n)| row >= from && row - from < n)));
            if !inside { return Ok(Some(super::ask::done())) }
        }
        if own || matches!(event, Event::Reply(_)) { if let Some(s) = spot { self.desk.home = s.0 } }
        let start = Start { row, change: None, looks: matches!(event, Event::Check(_)), reply: with.and_then(|t| script::parsed(&t)) };
        if let Event::Click(name) = &event {
            // The one on the sheet that is shown, if there are more.
            let has = |i: &usize| sheets[*i].buttons.iter().find(|b| b.label.to_lowercase() == name.to_lowercase());
            let found = shown.map(usize::from).filter(|i| has(i).is_some()).or_else(|| (0..sheets.len()).find(|i| has(i).is_some()));
            if let Some(i) = found { self.desk.home = i as u16; label = has(&i).map_or(label, |b| b.label.clone()) }
        }
        let source = source.clone();
        self.set_off(n, &source, place, label, start)
    }
    /// What a person's change should start. The page is told of each, and asks for it to run.
    pub(super) fn find_due(&mut self, tx: String, changes: Option<&[Change]>) {
        let Some(live) = self.live.as_ref().filter(|_| self.trusted) else { return };
        let scripts: Vec<Script> = live.scripts().iter().filter(|s| s.source.to_lowercase().contains("change")).cloned().collect();
        if !scripts.is_empty() { self.seek_due(tx, changes, &scripts) }
    }
    #[inline(never)] // in the part that only scripts need, as is all else that shell/split-core.mjs names
    fn seek_due(&mut self, tx: String, changes: Option<&[Change]>, scripts: &[Script]) {
        let Some(live) = self.live.as_ref() else { return };
        // None: too many to list.
        let mut over = changes.is_none() && scripts.iter().any(|s| !script::on_change(&s.source).is_empty());
        let mut cells = vec![];
        for c in changes.unwrap_or_default() {
            let (Some(s), Some(row), Some(col)) = (self.sheet_at(&c.sheet), live.row_at(&c.sheet, c.row), live.col_at(&c.sheet, c.col)) else { continue };
            // Only what was put there, not what a formula made of it.
            let made = match live.content(&c.sheet, row, col) { Some(x) => matches!(x, Content::Formula { .. }), None => self.sheets[s as usize].by_rule(row, col) };
            if !made { cells.push((s, row, col, c)) }
        }
        let mut found: Vec<(Due, String)> = vec![];
        for s in scripts {
            for (handler, place) in script::on_change(&s.source) {
                let (mut seen, mut last) = (HashSet::default(), None);
                for &(sheet, row, col, c) in &cells {
                    // A name without a sheet is one on the sheet that changed.
                    if last.as_ref().is_none_or(|l: &(u16, _)| l.0 != sheet) { self.desk.home = sheet; last = Some((sheet, script::area(&place, self))) }
                    let Some((_, Some(a))) = last else { continue };
                    let inside = a.sheet == sheet && col >= a.col && col - a.col < a.cols && a.rows.is_none_or(|(from, n)| row >= from && row - from < n);
                    if !inside || !seen.insert((sheet, row)) { continue }
                    found.push((Due { script: s.id.clone(), handler, sheet: c.sheet.clone(), row: c.row, tx: tx.clone() }, place.clone()));
                }
            }
        }
        over |= found.len() + self.due.len() > DUE;
        if over { let id = self.pause_id(); return self.wants(id, wanted("note", |w| w.put("text", &words::TOO_MANY_ROWS.to_string()))) }
        for (d, place) in found {
            let id = self.pause_id();
            self.wants(id, wanted("run", |w| { w.put("script", &d.script); w.put("handler", &format!("change of {place}")) }));
            self.due.push_back(d);
        }
    }
    fn begin_due(&mut self, n: u32, id: &str) -> R<Option<Reply>> {
        let Some(d) = self.due.iter().position(|d| d.script == id).and_then(|i| self.due.remove(i)) else { return no(Refusal::Unknown, words::NOTHING_CHANGED) };
        let Some(live) = &self.live else { return no(Refusal::Unknown, words::NOTHING_OPEN) };
        let source = live.scripts().iter().find(|s| s.id == d.script).map(|s| s.source.clone());
        // The script, sheet or row may have gone meanwhile.
        let (Some(source), Some(sheet), Some(row)) = (source, self.sheet_at(&d.sheet), live.row_at(&d.sheet, d.row)) else { return Ok(Some(super::ask::done())) };
        self.desk.home = sheet;
        self.set_off(n, &source, d.handler, words::SCRIPT.into(), Start { row: Some((sheet, row)), change: Some(d.tx), ..Default::default() })
    }
    /// Whether this is a check of the rows that a script waits to send.
    pub(super) fn may_check(&self, r: &Request) -> bool {
        self.under.is_none() && self.play.as_ref().is_some_and(|p| p.sends && p.asked.is_some()) && matches!(r, Request::Run { handler, .. } if matches!(script::event(handler), Some(Event::Check(_))))
    }
    /// Whether requests wait until a script is done that nobody asked for.
    pub(super) fn keeps_waiting(&self) -> bool {
        let now = self.machine.now();
        self.play.as_ref().is_some_and(|p| p.asked.is_none() && p.due.as_ref().is_some_and(|d| (0.0..PATIENCE).contains(&(now - d.0))))
    }
    fn set_off(&mut self, n: u32, source: &str, place: usize, label: String, start: Start) -> R<Option<Reply>> {
        let program = match script::compile(source, self) { Ok(p) => Rc::new(p), Err(m) => return no(Refusal::BadValue, words::mistakes(&m)) };
        let Some(first) = self.machine.compile(&program.bytes, program.functions) else { return no(Refusal::Limit, words::TOO_BIG) };
        // A check of rows that a script sends shares that script's desk.
        self.under = self.play.take();
        if self.under.is_none() {
            self.open_desk();
            self.changes = calc::Changes { kept: true, ..Default::default() };
        }
        let kernels = (first, program.functions);
        let mut run = Run::start(program, place, start.row, self);
        if start.change.is_some() { run.by_change() }
        if start.looks { run.only_looks() }
        if let Some(v) = &start.reply { run.give(self, v) }
        let due = start.change.map(|tx| (self.machine.now(), tx));
        self.play = Some(Play { n, run, kernels, label, asked: None, calls: false, shown: self.machine.now(), due, sends: false, fills: false, marks: start.looks.then(Vec::new) });
        Ok(None)
    }
    fn open_desk(&mut self) {
        let d = &mut self.desk;
        d.wrote.clear();
        d.texts.clear();
        d.stages.clear();
        d.given.clear();
        d.taken.clear();
        d.other = (self.machine.now(), self.machine.seed() as u64);
        d.lists = self.forms.listy();
    }
    /// Formulas and scripts each have their own clock and random numbers.
    fn trade(&mut self) { std::mem::swap(&mut self.env.now, &mut self.desk.other.0); std::mem::swap(&mut self.env.random, &mut self.desk.other.1) }

    /// Whether compiled code of a script waits for this to be done.
    pub(super) fn desk_in_use(&self) -> bool { self.desk.inside }
    /// Whether a script would like to go on.
    pub(super) fn playing(&self) -> bool { self.play.as_ref().is_some_and(|p| p.asked.is_none()) }
    /// Whether values are behind what a script has written.
    pub(super) fn behind(&self) -> bool { self.play.is_some() && self.pending() }
    fn pending(&self) -> bool { !(self.seeds.is_empty() && self.dirty.is_empty() && self.job.again.is_empty()) }

    /// One slice of a script, or of the values it has changed.
    pub(super) fn play_on(&mut self) {
        if self.job.active && self.slice() { return }
        if !self.playing() { self.show(); return self.serve() }
        // Someone wants to know a value: they get their turn once all of them are right.
        if !self.queue.is_empty() {
            if self.behind() { self.start(); if self.slice() { return } }
            self.serve();
            if !self.playing() { return }
        }
        self.desk.begun = self.machine.now();
        // Even a clock that stands still must let others have a turn.
        for _ in 0..50 {
            let Some(want) = self.go() else { return };
            match want {
                Want::More => {}
                Want::Tell { text } => return self.pause(wanted("tell", |w| w.put("text", &text)), None),
                Want::Wait { seconds } => return self.pause(wanted("wait", |w| w.put("seconds", &seconds)), None),
                Want::Ask(q) => return self.pause(question(&q), Some(q.kind)),
                Want::Call(c) => { self.pause(calling(&c), None); if let Some(p) = &mut self.play { p.calls = true } return }
                Want::Dialog(v) => { self.pause(dialog(&v), None); if let Some(p) = &mut self.play { p.fills = true } return }
                Want::Send { to, sheet, row, rows } => {
                    let at = Range { sheet: self.sheets[sheet as usize].id.clone(), row, col: 0, rows: Some(rows), cols: None };
                    self.pause(wanted("submit", |w| { w.maybe("service", &to); w.put("at", &at) }), None);
                    if let Some(p) = &mut self.play { p.sends = true }
                    return;
                }
                over => return self.end_script(over),
            }
            if self.late() { break }
        }
        let now = self.machine.now();
        let Some(p) = &mut self.play else { return };
        if (0.0..SHOW).contains(&(now - p.shown)) { return }
        p.shown = now;
        // As much as one slice can do. The rest is marked.
        self.start();
        self.slice();
        self.show();
        self.interrupt();
    }
    fn late(&self) -> bool { !(0.0..self.slice).contains(&(self.machine.now() - self.desk.begun)) }
    fn go(&mut self) -> Option<Want> {
        let mut play = self.play.take()?;
        self.desk.other.0 = self.machine.now();
        self.trade();
        self.desk.inside = true;
        let first = play.kernels.0;
        let e: *mut Self = self;
        // SAFETY: `Run::go` uses the book, and compiled code the machine and then the book, one after the other. Whichever
        // is at work, the others wait for it to return, and look at nothing they had read before.
        let want = unsafe {
            play.run.go(&mut *e, &mut |k, frame, base| {
                library::enter(&mut *(*e).env);
                (*e).machine.script(first + k, frame, base, script::FUEL)
            })
        };
        self.desk.inside = false;
        self.trade();
        for note in play.run.notes() {
            let id = self.pause_id();
            let wants = match note {
                Note::Say(text) => wanted("note", |w| w.put("text", &text)),
                Note::Go(a) => {
                    let Some(sheet) = self.sheets.get(a.sheet as usize) else { continue };
                    let all = a.cols >= super::bind::COLS;
                    wanted("go", |w| w.put("at", &Range { sheet: sheet.id.clone(), row: a.rows.map_or(0, |r| r.0), col: a.col, rows: a.rows.map(|r| r.1).filter(|&n| n < super::bind::ROWS), cols: (!all).then_some(a.cols) }))
                }
                Note::Mark { row, col, text, .. } => { if let Some(m) = &mut play.marks { m.push(Mark { row, col, text }) } continue }
                Note::Shut => wanted("shut", |_| {}),
                Note::Progress { at, of } => wanted("progress", |w| { w.put("at", &at); w.put("of", &of) }),
            };
            self.wants(id, wants)
        }
        self.play = Some(play);
        Some(want)
    }
    fn pause_id(&mut self) -> String { self.desk.pauses += 1; format!("p{}", self.desk.pauses) }
    fn wants(&mut self, pause: String, wants: Any) { self.said.push((Answer { n: None, reply: Reply::Pause { pause, wants } }, None)) }
    fn pause(&mut self, wants: Any, kind: Option<Kind>) {
        let id = self.pause_id();
        if let Some(p) = &mut self.play { p.asked = Some((id.clone(), kind)); (p.calls, p.sends, p.fills) = (false, false, false) }
        self.wants(id, wants);
        self.serve();
        // While it waits, everything can be worked out.
        self.start();
    }
    pub(super) fn answer_script(&mut self, pause: &str, v: Value) -> R<Option<Reply>> {
        let Some(mut play) = self.play.take_if(|p| p.asked.as_ref().is_some_and(|a| a.0 == pause)) else { return no(Refusal::Unknown, words::NOT_ASKED) };
        self.interrupt();
        let kind = play.asked.as_ref().and_then(|a| a.1);
        // What came of a call: a record, as JSON.
        let come = match &v { Value::Text { v } => script::parsed(v), _ => None };
        if let (Some(Item::Record(r)), true) = (&come, play.calls) {
            play.run.reply(self, (**r).clone());
            play.asked = None;
            self.play = Some(play);
            return Ok(Some(super::ask::done()));
        }
        if play.fills {
            if let Some(Item::Record(r)) = come {
                let (region, now) = (self.env.region.clone(), self.machine.now());
                play.run.done_in(self, &r, &|text, kind| typed(text, kind, &region, now));
                (play.asked, play.fills) = (None, false);
                self.play = Some(play);
                return Ok(Some(super::ask::done()));
            }
            self.play = Some(play);
            self.start();
            return no(Refusal::BadValue, words::NO_ANSWER);
        }
        if play.sends {
            play.run.sent(if let Value::Text { v } = v { Some(v) } else { None });
            (play.asked, play.sends) = (None, false);
            self.play = Some(play);
            return Ok(Some(super::ask::done()));
        }
        if play.calls { self.play = Some(play); self.start(); return no(Refusal::BadValue, words::NO_ANSWER) }
        let mut v = heard(v);
        if let (Out::Text(text), Some(kind)) = (&v, kind) { v = typed(text, kind, &self.env.region, self.machine.now()) }
        let fits = play.run.answer(self, &v);
        if fits.is_ok() { play.asked = None }
        self.play = Some(play);
        match fits {
            Ok(()) => Ok(Some(super::ask::done())),
            Err(sentence) => { self.start(); no(Refusal::BadValue, sentence) }
        }
    }
    /// Ends whatever script there is, begun or not. Works at any time.
    pub(super) fn stop_script(&mut self) {
        for m in std::mem::take(&mut self.queue) {
            if !matches!(m.request, Request::Run { .. }) { self.queue.push_back(m); continue }
            self.said.push((Answer { n: Some(m.n), reply: Reply::Refused { why: Refusal::Locked, op: None, message: words::STOPPED.into() } }, None));
        }
        let Some(mut play) = self.play.take() else { return };
        self.interrupt();
        let over = play.run.stop(self);
        self.play = Some(play);
        self.end_script(over);
        if self.play.is_some() { self.stop_script() }
    }

    fn end_script(&mut self, over: Want) {
        let Some(play) = self.play.take() else { return };
        self.machine.release(play.kernels.0, play.kernels.1);
        if let Some(marks) = play.marks {
            let reply = match over {
                Want::Failed { line, function, sentence, .. } => Reply::Refused { why: Refusal::BadValue, op: None, message: words::failed(line, &function, &sentence) },
                Want::Stopped => Reply::Refused { why: Refusal::Locked, op: None, message: words::STOPPED.into() },
                _ => { let mut r = super::ask::done(); if let Reply::Done { marks: m, .. } = &mut r { *m = Some(marks) } r }
            };
            self.said.push((Answer { n: Some(play.n), reply }, None));
            self.play = self.under.take();
            return self.serve();
        }
        if let (Want::Undone, Some((_, tx))) = (&over, &play.due) {
            // Rows it submitted aren't to be sent.
            let id = self.pause_id();
            self.said.push((Answer { n: None, reply: Reply::Pause { pause: id, wants: wanted("forget", |_| {}) } }, None));
            // Someone may have changed more since.
            if self.latest == *tx { if self.back(play.n, true).is_none() { return } }
            self.owed.push((play.n, None, Some(Refused { why: Refusal::Locked, op: 0, message: words::CHANGED_SINCE.into() })));
            return self.start();
        }
        let refused = match over {
            Want::Kept { changed, gone } => match self.keep(&play, changed, &gone) { Ok(true) => return, Ok(false) => None, Err(r) => Some(r) },
            Want::Failed { line, function, sentence, .. } => Some(Refused { why: Refusal::BadValue, op: 0, message: words::failed(line, &function, &sentence) }),
            _ => Some(Refused { why: Refusal::Locked, op: 0, message: words::STOPPED.into() }),
        };
        self.owed.push((play.n, None, refused));
        // Everything that followed from the script's values goes back too, and the answer comes after that.
        self.start();
    }
    /// Makes one transaction of what a script changed. False if in the end that is nothing.
    fn keep(&mut self, play: &Play, changed: Vec<At>, gone: &[(u16, u32)]) -> R<bool> {
        let mut ops: Vec<Op> = vec![];
        let stages = std::mem::take(&mut self.desk.stages);
        let moved = !stages.is_empty();
        let last = self.sets(changed, !moved);
        let deletes = self.deletes(gone, None, &stages);
        for s in stages { ops.extend(s.ops) }
        ops.extend(last);
        let moved = moved || !deletes.is_empty();
        ops.extend(deletes);
        if ops.is_empty() { return Ok(false) }
        // Rows can only be moved about when their cells are the book's own again.
        let wrote: Vec<At> = self.desk.wrote.iter().copied().collect();
        if moved { self.desk.given.clear(); for &at in &wrote { self.from_book(at) } }
        self.made += 1;
        let seed = self.machine.seed();
        let tx = Transaction { id: format!("{seed:08x}-{}", self.made), by: By::Script, label: play.label.clone(), ops, now: self.machine.now(), seed };
        match self.apply(play.n, tx) {
            Ok(_) => Ok(true),
            Err(r) => { if !moved { for at in wrote { self.from_book(at) } } Err(r) }
        }
    }
    /// The id of a row where the script has it, after the sorts so far.
    fn row_id(&self, stages: &[Stage], sheet: u16, row: u32) -> RowId {
        let last = stages.iter().rev().find(|s| s.sheet == sheet);
        if let Some(&id) = last.and_then(|s| s.rows.get(row as usize)) { return id }
        self.live.as_ref().and_then(|l| l.row_id(&self.sheets[sheet as usize].id, row + last.map_or(0, |s| s.less))).unwrap_or(0)
    }
    /// Takes these rows away, from the bottom up. `only`: those of one sheet.
    fn deletes(&self, gone: &[(u16, u32)], only: Option<u16>, stages: &[Stage]) -> Vec<Op> {
        let mut rows: Vec<(u16, u32)> = gone.iter().copied().filter(|g| only.is_none_or(|s| g.0 == s)).collect();
        crate::sort::by_number(&mut rows, |g| u64::from(g.0) << 32 | u64::from(g.1));
        let mut out: Vec<Op> = vec![];
        let mut i = rows.len();
        while i > 0 {
            let end = i;
            i -= 1;
            while i > 0 && rows[i - 1] == (rows[i].0, rows[i].1.wrapping_sub(1)) { i -= 1 }
            let (sheet, at) = rows[i];
            let (id, count) = (&self.sheets[sheet as usize].id, (end - i) as u32);
            // As many new ones come in at the sheet's end.
            let made: u32 = stages.iter().flat_map(|s| &s.ops).chain(&out).map(|o| match o { Op::Delete { sheet, count, .. } if sheet == id => *count, _ => 0 }).sum();
            let from = self.live.as_ref().map_or(0, |l| l.new_row(id)) + made;
            out.push(Op::Delete { sheet: id.clone(), axis: OpDeleteAxis::Row, at, count, ids: vec![crate::c1::Run { from, count }] });
        }
        out
    }
    /// Sets these cells to what they hold now. `check`: but not where the book says the same.
    fn sets(&self, mut changed: Vec<At>, check: bool) -> Vec<Op> {
        let Some(live) = &self.live else { return vec![] };
        crate::sort::by_number(&mut changed, |a| u64::from(a.sheet) << 48 | u64::from(a.col) << 24 | u64::from(a.row));
        // Stretches down a column, and then those side by side that are as long as each other.
        let mut blocks: Vec<(At, Vec<Vec<Content>>)> = vec![];
        for &at in &changed {
            let sheet = &self.sheets[at.sheet as usize];
            let new = content(self.env.store.get(self.column(at.sheet, at.col), at.row));
            let same = match live.content(&sheet.id, at.row, at.col) { Some(old) => *old == new, None => matches!(new, Content::Blank {}) && !sheet.ruled(at.col) };
            if check && same { continue }
            match blocks.last_mut() {
                Some((a, l)) if (a.sheet, a.col, a.row + l.len() as u32) == (at.sheet, at.col, at.row) && l.len() < CELLS => l.push(vec![new]),
                _ => blocks.push((at, vec![vec![new]])),
            }
        }
        // By sheet and row, and there by length and column.
        crate::sort::by_number(&mut blocks, |(a, l)| (l.len() as u64) << 32 | u64::from(a.col));
        crate::sort::by_number(&mut blocks, |(a, _)| u64::from(a.sheet) << 32 | u64::from(a.row));
        let mut ops: Vec<Op> = vec![];
        let mut last: Option<(At, Vec<Vec<Content>>)> = None;
        let mut put = |(a, cells): (At, Vec<Vec<Content>>)| {
            let at = Range { sheet: self.sheets[a.sheet as usize].id.clone(), row: a.row, col: a.col, rows: Some(cells.len() as u32), cols: Some(cells[0].len() as u32) };
            ops.push(Op::Set { at, cells });
        };
        for (a, cells) in blocks {
            match &mut last {
                Some((b, before)) if (b.sheet, b.row, b.col + before[0].len() as u32, before.len()) == (a.sheet, a.row, a.col, cells.len()) && before.len() * (before[0].len() + 1) <= CELLS =>
                    for (line, more) in before.iter_mut().zip(cells) { line.extend(more) },
                _ => if let Some(done) = last.replace((a, cells)) { put(done) },
            }
        }
        if let Some(done) = last { put(done) }
        ops
    }

    // Cells

    /// Gives a cell its content from the book again.
    fn from_book(&mut self, at: At) {
        let Some(live) = self.live.take() else { return };
        let content = live.content(&self.sheets[at.sheet as usize].id, at.row, at.col);
        self.hold(at, content);
        self.live = Some(live);
    }
    fn from_script(&mut self, at: At, v: Out) {
        // Where a rule would fill the cell, one without a value holds a blank of its own: C1 section 3.
        let none = v == Out::Blank && !self.sheets[at.sheet as usize].ruled(at.col);
        self.hold(at, (!none).then(|| content(v)).as_ref());
    }
    /// What a cell has while a script runs, its own or the book's.
    fn current(&self, at: At) -> Option<Content> {
        if let Some(c) = self.desk.given.get(&at) { return c.clone() }
        if !self.desk.wrote.contains(&at) { return self.live.as_ref()?.content(&self.sheets[at.sheet as usize].id, at.row, at.col).cloned() }
        let v = self.env.store.get(self.column(at.sheet, at.col), at.row);
        (v != Out::Blank || self.sheets[at.sheet as usize].ruled(at.col)).then(|| content(v))
    }
    /// Gives a cell any content while a script runs.
    fn give(&mut self, at: At, c: Option<Content>) {
        self.desk.wrote.insert(at);
        let plain = match &c { Some(Content::Formula { .. }) => false, Some(_) => true, None => !self.sheets[at.sheet as usize].ruled(at.col) };
        self.hold(at, c.as_ref());
        if plain { self.desk.given.remove(&at); } else { self.desk.given.insert(at, c); }
    }
    fn hold(&mut self, at: At, content: Option<&Content>) {
        self.fill(at.sheet, at.row, at.col, content, false);
        // Many writes to one cell are one seed.
        if let [.., a, b] = self.seeds[..] { if a == b { self.seeds.pop(); } }
        self.nudge(at.sheet, at.row, at.col);
        // How far the data goes, as the book will say when the script is done.
        let sheet = &mut self.sheets[at.sheet as usize];
        let (first, end) = sheet.data();
        let new = if content.is_some() { end.max(at.row + 1) } else if at.row + 1 == end { sheet.cols.iter().flatten().map(|c| c.filled.end()).max().unwrap_or(0) } else { end };
        let new = new.max(first);
        if new != end { sheet.info.data.1 = new - first; self.resize(at.sheet) }
    }
    /// A list that filled this cell, or wanted to, has to look again.
    fn nudge(&mut self, s: u16, row: u32, col: u32) {
        if self.spills.is_empty() { return }
        let all: Vec<u32> = self.spills.keys().copied().collect();
        for p in all { if self.spilled(p).is_some_and(|b| s == b.sheet && row >= b.row && row < b.row + b.rows && col >= b.col && col < b.col + b.cols) { self.soil(p, 0, 0) } }
    }
    /// What the script put in a cell, if it did.
    pub(super) fn scripted(&self, s: u16, row: u32, col: u32) -> Option<Content> {
        let at = At { sheet: s, row, col };
        if self.play.is_none() || !self.desk.wrote.contains(&at) { return None }
        if let Some(c) = self.desk.given.get(&at) { return Some(c.clone().unwrap_or(Content::Blank {})) }
        Some(content(self.env.store.get(self.column(s, col), row)))
    }

    /// Works out formulas that a script is about to read: the points given by `which`, and what they need. For one row of a
    /// rule there is no need for the rows below it.
    fn catch_up(&mut self, row: Option<u32>, which: impl FnOnce(&Self) -> Vec<u32>) {
        if !self.pending() { return }
        let fuel = self.machine.fuel();
        self.trade();
        self.start();
        // A list may appear anywhere, so with those about everything is done.
        let points = if self.desk.lists { None } else { Some(which(self)) };
        while self.job.active {
            if let Some(points) = &points {
                let ready = points.iter().all(|&p| {
                    let pt = &self.graph.points[p as usize];
                    pt.round != self.job.round || pt.done || row.is_some_and(|r| self.job.rule == Some(p) && !self.graph.rules[pt.aux as usize].dirty.has(r))
                });
                // Something marked again after its turn shows that more is going on than going through it once.
                if ready && self.dirty.is_empty() && self.job.again.is_empty() { break }
            }
            self.step();
        }
        self.interrupt();
        self.trade();
        // Long work ends the script's slice at its next turn.
        let left = if self.late() { 0 } else { fuel };
        self.machine.set_fuel(left);
    }
}

impl<M: Machine> script::Book for Engine<M> {
    fn store(&mut self) -> &mut Store { &mut self.env.store }
    fn slots(&self) -> Vec<u32> { let mut all = self.forms.slots().to_vec(); all.push(self.gone); all }
    fn home(&self) -> u16 { self.desk.home }
    fn user(&self) -> &str { &self.user }
    fn sheet(&self, name: &str) -> Option<u16> { let name = name.to_lowercase(); self.world.sheets.iter().position(|s| s.name == name).map(|i| i as u16) }
    fn column(&self, sheet: u16, name: &str) -> Option<u32> {
        let name = name.to_lowercase();
        self.sheets.get(sheet as usize)?.info.columns.iter().find(|c| c.1.name.as_ref().is_some_and(|n| n.to_lowercase() == name)).map(|c| c.0)
    }
    fn data(&self, sheet: u16) -> (u32, u32) { self.sheets.get(sheet as usize).map_or((0, 0), |s| s.data()) }
    fn read(&mut self, at: At) -> Out {
        let At { sheet: s, row, col } = at;
        let Some(sheet) = self.sheets.get(s as usize) else { return calc::problem(ProblemCode::Gone) };
        let own = sheet.col(col).filter(|c| c.filled.get(row));
        let sure = match own { Some(c) => !c.formula.get(row), None => !sheet.by_rule(row, col) && !self.desk.lists };
        if !sure { self.catch_up(Some(row), |e| e.maker((s, row, col)).into_iter().collect()) }
        self.env.store.get(Engine::column(self, s, col), row)
    }
    fn columns(&mut self, sheet: u16, first: u32, count: u32, rows: (u32, u32)) -> Vec<Column> {
        self.catch_up(None, |e| {
            let mut found = vec![];
            for c in first..(first + count).min(e.sheets.get(sheet as usize).map_or(0, |s| s.cols.len() as u32)) {
                if rows.1 > 0 { e.graph.cells.each(sheet, c, rows.0, rows.0 + rows.1 - 1, |_, p| found.push(p)) }
                found.extend(e.graph.rule(sheet, c));
            }
            found
        });
        (first..first + count).map(|c| Engine::column(self, sheet, c)).collect()
    }
    fn write(&mut self, at: At, v: &Out) -> Result<Old, String> {
        if at.sheet as usize >= self.sheets.len() { return Err(words::UNKNOWN.into()) }
        if at.row >= super::bind::ROWS || at.col >= super::bind::COLS { return Err(words::OFF_SHEET.into()) }
        if let Out::Text(t) = v { if t.len() > TEXT && t.encode_utf16().count() > TEXT { return Err(words::LONG_TEXT.into()) } }
        let old = if self.desk.wrote.insert(at) { Old { kind: BOOK, payload: 0 } } else if let Some(c) = self.desk.given.remove(&at) {
            self.desk.taken.push(c);
            Old { kind: GIVEN, payload: 0 }
        } else {
            let cells = Engine::column(self, at.sheet, at.col);
            match cells::raw(&self.env.store, self.env.store.input(cells, at.row)) {
                (tag::TEXT | tag::LOOSE, _) => {
                    if let Out::Text(t) = self.env.store.get(cells, at.row) { self.desk.texts.push(t) }
                    Old { kind: WORDS, payload: 0 }
                }
                (t, payload) => Old { kind: VALUE + t, payload },
            }
        };
        self.from_script(at, v.clone());
        self.desk.writes = self.desk.writes.wrapping_add(1);
        if self.desk.writes % LOOK == 0 && self.late() { self.machine.set_fuel(0) }
        Ok(old)
    }
    fn put_back(&mut self, at: At, old: Old) {
        let v = match old.kind {
            BOOK => { self.desk.wrote.remove(&at); return self.from_book(at) }
            GIVEN => { let c = self.desk.taken.pop().flatten(); return self.give(at, c) }
            WORDS => self.desk.texts.pop().map_or(Out::Blank, Out::Text),
            k => match k - VALUE { tag::NUMBER => Out::Number(f64::from_bits(old.payload)), tag::DATE => Out::Date(f64::from_bits(old.payload)), tag::YES_NO => Out::YesNo(old.payload != 0), _ => Out::Blank },
        };
        self.from_script(at, v);
    }
    fn width(&self, sheet: u16) -> u32 { self.sheets.get(sheet as usize).map_or(0, |s| s.cols.len() as u32) }
    fn sort(&mut self, changed: Vec<At>, gone: &[(u16, u32)], sheet: u16, col: u32, down: bool) -> usize {
        let (first, end) = script::Book::data(self, sheet);
        let width = self.width(sheet).max(col + 1);
        // Everything has to be right, as formulas move with what they give.
        let cells = self.columns(sheet, 0, width, (0, end));
        let mut old: Vec<u32> = (first..end).filter(|&r| !gone.contains(&(sheet, r))).collect();
        // Without the rows that go, the data may end earlier. Blank rows at its end stay where they are.
        let kept = old.len() as u32;
        let mut tail = vec![];
        while let Some(&r) = old.last().filter(|&&r| (0..width).all(|c| !self.sheets[sheet as usize].col(c).is_some_and(|x| x.filled.get(r)))) { tail.push(r); old.pop(); }
        let keys = [(old.iter().map(|&r| self.env.store.get(cells[col as usize], r)).collect::<Vec<_>>(), down)];
        let order: Vec<u32> = self.in_order(&keys, old.len()).into_iter().map(|i| old[i as usize]).collect();
        let stages = std::mem::take(&mut self.desk.stages);
        let mut ops = self.sets(changed, stages.is_empty());
        let deletes = self.deletes(gone, Some(sheet), &stages);
        let away: Vec<(u32, u32)> = deletes.iter().filter_map(|o| if let Op::Delete { at, count, .. } = o { Some((*at, *count)) } else { None }).collect();
        ops.extend(deletes);
        let ids: Vec<RowId> = order.iter().map(|&r| self.row_id(&stages, sheet, r)).collect();
        let column = self.live.as_ref().and_then(|l| l.col_id(&self.sheets[sheet as usize].id, col)).unwrap_or(0);
        if !order.is_empty() { ops.push(Op::Sort { sheet: self.sheets[sheet as usize].id.clone(), by: vec![SortKey { column, down: Some(down) }], order: super::ask::runs(ids.iter().copied()) }) }
        let mut rows: Vec<RowId> = (0..first).map(|r| self.row_id(&stages, sheet, r)).collect();
        rows.extend(ids);
        rows.extend(tail.iter().rev().map(|&r| self.row_id(&stages, sheet, r)));
        let less = stages.iter().rev().find(|s| s.sheet == sheet).map_or(0, |s| s.less) + (end.max(first) - first) - kept;
        self.desk.stages = stages;
        // The rows change places with all they have, formulas too, just as the book will do it.
        let name = self.world.sheets[sheet as usize].name.clone();
        let none = |_: &str| None;
        let without = |s: &str, c: Content, mut row: u32, col: u32| {
            let Content::Formula { mut src } = c else { return c };
            for &(at, count) in &away {
                let place = patter::Place { sheet: s, row, col, in_rule: false, columns: &none };
                if let Some(text) = patter::rewrite(&src.text, &place, &patter::Change::Delete { sheet: name.clone(), rows: true, at, count }) { src.text = text }
                if s == name && row >= at + count { row -= count }
            }
            Content::Formula { src }
        };
        let mut new: Vec<(At, Option<Content>)> = vec![];
        for c in 0..width {
            for r in first..end {
                let i = r - first;
                let moved = order.get(i as usize).and_then(|&from| {
                    let content = without(&name, self.current(At { sheet, row: from, col: c })?, from, c);
                    let Content::Formula { mut src } = content else { return Some(content) };
                    let from = first + old.binary_search(&from).unwrap_or(0) as u32;
                    let place = patter::Place { sheet: &name, row: from, col: c, in_rule: false, columns: &none };
                    if from != r { if let Some(text) = patter::rewrite(&src.text, &place, &patter::Change::SortRow { from, to: r }) { src.text = text } }
                    Some(Content::Formula { src })
                });
                let at = At { sheet, row: r, col: c };
                if moved != self.current(at) { new.push((at, moved)) }
            }
        }
        // Formulas elsewhere follow the rows below those that go.
        if !away.is_empty() {
            for s in 0..self.sheets.len() as u16 {
                let mut cells = self.live.as_ref().map_or(vec![], |l| l.formulas(&self.sheets[s as usize].id));
                cells.extend(self.desk.given.iter().filter(|g| g.0.sheet == s).map(|g| (g.0.row, g.0.col)));
                crate::sort::by_number(&mut cells, |c| u64::from(c.0) << 32 | u64::from(c.1));
                cells.dedup();
                let on = self.world.sheets[s as usize].name.clone();
                for (row, col) in cells {
                    if s == sheet && (first..end).contains(&row) { continue }
                    let at = At { sheet: s, row, col };
                    let Some(now @ Content::Formula { .. }) = self.current(at) else { continue };
                    let next = without(&on, now.clone(), row, col);
                    if next != now { new.push((at, Some(next))) }
                }
            }
        }
        let before = new.iter().map(|(at, _)| (*at, self.desk.wrote.contains(at), self.current(*at))).collect();
        self.desk.stages.push(Stage { ops, sheet, rows, less, before });
        let count = new.len();
        for (at, c) in new { self.give(at, c) }
        count
    }
    fn unsort(&mut self) {
        let Some(stage) = self.desk.stages.pop() else { return };
        for (at, wrote, c) in stage.before.into_iter().rev() {
            if wrote { self.give(at, c); continue }
            self.desk.wrote.remove(&at);
            self.desk.given.remove(&at);
            self.from_book(at);
        }
    }
    fn forget(&mut self, _: At, _: Old) {}
}
