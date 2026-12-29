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
use crate::json::{Any, Writer};
use crate::patter;
use crate::script::{self, At, Event, Kind, Old, Question, Run, Want};
use crate::store::{tag, Column, Store};
use crate::values::Out;
use crate::maps::HashSet;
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

/// What `Book` needs to know while a script runs.
#[derive(Default)]
pub(super) struct Desk {
    home: u16,
    /// Cells that hold a value of the script's instead of the book's.
    wrote: HashSet<At>,
    /// Texts of its own that it has written over.
    texts: Vec<String>,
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
}
/// A script that has begun.
pub(super) struct Play {
    n: u32,
    pub run: Run,
    kernels: (u32, u32),
    label: String,
    /// What it waits for.
    asked: Option<(String, Option<Kind>)>,
    shown: f64,
}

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
/// What the page needs to ask it.
fn question(q: &Question) -> Any {
    let kind = match q.kind { Kind::Text => "text", Kind::LongText => "long text", Kind::Number => "number", Kind::Date => "date", Kind::YesNo => "yes no" };
    wanted("ask", |w| {
        w.put("text", &q.text);
        w.name("kind");
        w.text(kind);
        if let Some(c) = &q.choices { w.put("choices", &c.iter().map(told).collect::<Vec<_>>()); w.put("several", &q.several) }
        if let Some(s) = &q.start { w.put("start", &told(s)) }
    })
}

impl<M: Machine> Engine<M> {
    /// Begins a script, or with no handler only looks for mistakes. Without an id, whichever script has the handler.
    pub(super) fn begin_script(&mut self, n: u32, id: &str, handler: &str) -> R<Option<Reply>> {
        if !self.trusted { return no(Refusal::Locked, words::NOT_TRUSTED) }
        let Some(live) = &self.live else { return no(Refusal::Unknown, words::NOTHING_OPEN) };
        let sources: Vec<String> = live.scripts().iter().filter(|s| id.is_empty() || s.id == id).map(|s| s.source.clone()).collect();
        if sources.is_empty() && !id.is_empty() { return no(Refusal::Unknown, words::NO_SCRIPT) }
        let (sheets, shown) = (live.outline(&|_| 0).sheets, self.window.as_ref().and_then(|w| self.sheet_at(&w.sheet)));
        self.desk.home = shown.unwrap_or(0);
        if handler.is_empty() {
            for s in &sources { if let Err(m) = script::compile(s, self) { return no(Refusal::BadValue, words::mistakes(&m)) } }
            return Ok(Some(super::ask::done()));
        }
        let Some(event) = script::event(handler) else { return no(Refusal::Unknown, words::no_handler(handler)) };
        let Some((source, place)) = sources.iter().find_map(|s| Some((s, script::handler(s, &event)?))) else { return no(Refusal::Unknown, words::no_handler(handler)) };
        let mut label = words::SCRIPT.to_string();
        if let Event::Click(name) = &event {
            // The one on the sheet that is shown, if there are more.
            let has = |i: &usize| sheets[*i].buttons.iter().find(|b| b.label.to_lowercase() == name.to_lowercase());
            let found = shown.map(usize::from).filter(|i| has(i).is_some()).or_else(|| (0..sheets.len()).find(|i| has(i).is_some()));
            if let Some(i) = found { self.desk.home = i as u16; label = has(&i).map_or(label, |b| b.label.clone()) }
        }
        let program = match script::compile(source, self) { Ok(p) => Rc::new(p), Err(m) => return no(Refusal::BadValue, words::mistakes(&m)) };
        let Some(first) = self.machine.compile(&program.bytes, program.functions) else { return no(Refusal::Limit, words::TOO_BIG) };
        self.open_desk();
        self.changes = calc::Changes { kept: true, ..Default::default() };
        let kernels = (first, program.functions);
        let run = Run::start(program, place, None, self);
        self.play = Some(Play { n, run, kernels, label, asked: None, shown: self.machine.now() });
        Ok(None)
    }
    fn open_desk(&mut self) {
        let d = &mut self.desk;
        d.wrote.clear();
        d.texts.clear();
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
        for text in play.run.notes() { let id = self.pause_id(); self.wants(id, wanted("note", |w| w.put("text", &text))) }
        self.play = Some(play);
        Some(want)
    }
    fn pause_id(&mut self) -> String { self.desk.pauses += 1; format!("p{}", self.desk.pauses) }
    fn wants(&mut self, pause: String, wants: Any) { self.said.push((Answer { n: None, reply: Reply::Pause { pause, wants } }, None)) }
    fn pause(&mut self, wants: Any, kind: Option<Kind>) {
        let id = self.pause_id();
        if let Some(p) = &mut self.play { p.asked = Some((id.clone(), kind)) }
        self.wants(id, wants);
        // While it waits, everything can be worked out.
        self.start();
    }
    pub(super) fn answer_script(&mut self, pause: &str, v: Value) -> R<Option<Reply>> {
        let Some(mut play) = self.play.take_if(|p| p.asked.as_ref().is_some_and(|a| a.0 == pause)) else { return no(Refusal::Unknown, words::NOT_ASKED) };
        self.interrupt();
        let kind = play.asked.as_ref().and_then(|a| a.1);
        let mut v = heard(v);
        // Typed text is read the way a cell would read it, so with the region's own decimal mark.
        if let (Out::Text(text), Some(Kind::Number | Kind::Date)) = (&v, kind) {
            match patter::read_typed(text, &self.env.region, self.machine.now()).content {
                Content::Number { v: x } if kind == Some(Kind::Number) => v = Out::Number(x),
                Content::Date { v: x } if kind == Some(Kind::Date) => v = Out::Date(x),
                _ => {}
            }
        }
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
    }

    fn end_script(&mut self, over: Want) {
        let Some(play) = self.play.take() else { return };
        self.machine.release(play.kernels.0, play.kernels.1);
        let refused = match over {
            Want::Kept { changed } => match self.keep(&play, changed) { Ok(true) => return, Ok(false) => None, Err(r) => Some(r) },
            Want::Failed { line, function, sentence, .. } => Some(Refused { why: Refusal::BadValue, op: 0, message: words::failed(line, &function, &sentence) }),
            _ => Some(Refused { why: Refusal::Locked, op: 0, message: words::STOPPED.into() }),
        };
        self.owed.push((play.n, None, refused));
        // Everything that followed from the script's values goes back too, and the answer comes after that.
        self.start();
    }
    /// Makes one transaction of what a script changed. False if in the end that is nothing.
    fn keep(&mut self, play: &Play, mut changed: Vec<At>) -> R<bool> {
        let Some(live) = &self.live else { return Ok(false) };
        crate::sort::by_number(&mut changed, |a| u64::from(a.sheet) << 48 | u64::from(a.col) << 24 | u64::from(a.row));
        // Stretches down a column, and then those side by side that are as long as each other.
        let mut blocks: Vec<(At, Vec<Vec<Content>>)> = vec![];
        for &at in &changed {
            let sheet = &self.sheets[at.sheet as usize];
            let new = content(self.env.store.get(self.column(at.sheet, at.col), at.row));
            let same = match live.content(&sheet.id, at.row, at.col) { Some(old) => *old == new, None => matches!(new, Content::Blank {}) && !sheet.ruled(at.col) };
            if same { continue }
            match blocks.last_mut() {
                Some((a, l)) if (a.sheet, a.col, a.row + l.len() as u32) == (at.sheet, at.col, at.row) && l.len() < CELLS => l.push(vec![new]),
                _ => blocks.push((at, vec![vec![new]])),
            }
        }
        if blocks.is_empty() { return Ok(false) }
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
        self.made += 1;
        let seed = self.machine.seed();
        let tx = Transaction { id: format!("{seed:08x}-{}", self.made), by: By::Script, label: play.label.clone(), ops, now: self.machine.now(), seed };
        match self.apply(play.n, tx) {
            Ok(_) => Ok(true),
            Err(r) => { for at in changed { self.from_book(at) } Err(r) }
        }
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
        (self.play.is_some() && self.desk.wrote.contains(&At { sheet: s, row, col })).then(|| content(self.env.store.get(self.column(s, col), row)))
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
        let old = if self.desk.wrote.insert(at) { Old { kind: BOOK, payload: 0 } } else {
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
            WORDS => self.desk.texts.pop().map_or(Out::Blank, Out::Text),
            k => match k - VALUE { tag::NUMBER => Out::Number(f64::from_bits(old.payload)), tag::DATE => Out::Date(f64::from_bits(old.payload)), tag::YES_NO => Out::YesNo(old.payload != 0), _ => Out::Blank },
        };
        self.from_script(at, v);
    }
    fn forget(&mut self, _: At, _: Old) {}
}
