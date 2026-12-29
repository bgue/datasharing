//! Reading messages, and opening books. Both are done a slice at a time, as a big book takes longer than the page can wait
//! before it draws again. The old book stays until the new one is known to be good, and whatever is asked meanwhile waits.
use super::cells::Sheet;
use super::{calc, moving, words, Engine, Graph, Machine, HISTORY};
use crate::book::{Live, Loading};
use crate::c1::*;
use crate::json::Tape;
use std::collections::VecDeque;

/// Smaller messages are read at once.
const BIG: usize = 1 << 14;

/// A book on its way in.
pub(super) enum Opening {
    /// Into the form in which it is held.
    Filling { n: u32, loading: Loading, journal: Vec<JournalEntry>, trusted: bool },
    /// Each sheet's values into the store: how many sheets are done, the one at hand, and how far it is.
    Showing { n: u32, live: Live, trusted: bool, done: usize, sheet: Option<Sheet>, at: (usize, usize) },
}

impl<M: Machine> Engine<M> {
    /// Takes a message in, as JSON. `answers` has what there is to say.
    pub fn ask(&mut self, bytes: impl Into<Box<[u8]>>) { self.hear(bytes.into()) }
    fn hear(&mut self, bytes: Box<[u8]>) {
        if self.reading.is_some() {
            // Its turn comes later, unless it is for now.
            match Tape::read::<Message>(&bytes) { Some(m) if matches!(m.request, Request::Stop {}) => self.take(m), _ => self.later.push_back(bytes) }
            return;
        }
        let big = bytes.len() > BIG;
        self.reading = Some(Tape::new(bytes, big));
        self.read_on();
    }
    /// One slice of reading, and if that was the end, what the message asks for.
    pub(super) fn read_on(&mut self) {
        let Some(mut t) = self.reading.take() else { return };
        let begun = self.machine.now();
        match t.go(&mut || self.late_since(begun)) {
            Some(false) => { self.reading = Some(t); return }
            Some(true) => match t.whole::<Message>() {
                Some(m) => {
                    if !t.cells.is_empty() { self.cells.push((m.n, std::mem::take(&mut t.cells))) }
                    drop(t);
                    self.take(m);
                }
                None => self.unreadable(&t),
            },
            None => { let again = Tape::new(t.into_bytes(), false); self.unreadable_text(again) }
        }
        if self.reading.is_none() { if let Some(next) = self.later.pop_front() { self.hear(next) } }
    }
    /// Something in the cells may be wrong, and yet the number of the message can be read.
    fn unreadable_text(&mut self, mut t: Tape) { if t.go(&mut || false).is_none() { t = Tape::empty() } self.unreadable(&t) }
    fn unreadable(&mut self, t: &Tape) {
        let n = t.number_of("n");
        self.said.push((Answer { n, reply: Reply::Refused { why: Refusal::BadValue, op: None, message: words::UNREADABLE.into() } }, None));
    }
    pub(super) fn late_since(&self, begun: f64) -> bool { !(0.0..self.slice).contains(&(self.machine.now() - begun)) }

    pub(super) fn load(&mut self, n: u32, book: Book, journal: Vec<JournalEntry>, trusted: bool) {
        let cells = self.cells.iter().position(|c| c.0 == n).map_or_else(Vec::new, |i| self.cells.remove(i).1);
        self.opening = Some(Opening::Filling { n, loading: Loading::new(book, cells), journal, trusted });
    }
    /// One slice of opening a book.
    pub(super) fn open_on(&mut self) {
        let begun = self.machine.now();
        while let Some(o) = self.opening.take() {
            self.opening = match o {
                Opening::Filling { n, mut loading, journal, trusted } => match loading.step() {
                    Ok(false) => Some(Opening::Filling { n, loading, journal, trusted }),
                    Ok(true) => self.replayed(n, loading.live(), &journal, trusted).unwrap_or_else(|m| self.bad_book(n, m)),
                    Err(m) => self.bad_book(n, m),
                },
                Opening::Showing { n, live, trusted, mut done, mut sheet, mut at } => {
                    if let Some(s) = &mut sheet {
                        if !self.read_some(&live, s, &mut at) { self.sheets.extend(sheet.take()) }
                        Some(Opening::Showing { n, live, trusted, done, sheet, at })
                    } else if let Some((id, _)) = live.sheets().get(done) {
                        (sheet, at) = (Sheet::new(&live, id), (0, 0));
                        done += 1;
                        Some(Opening::Showing { n, live, trusted, done, sheet, at })
                    } else { self.opened(n, live, trusted); None }
                }
            };
            if self.late_since(begun) { return }
        }
    }
    fn bad_book(&mut self, n: u32, message: String) -> Option<Opening> {
        self.said.push((Answer { n: Some(n), reply: Reply::Refused { why: Refusal::BadValue, op: Some(0), message } }, None));
        None
    }
    /// The book as its journal left it, and room for it in place of the one that was open.
    fn replayed(&mut self, n: u32, mut live: Live, journal: &[JournalEntry], trusted: bool) -> Result<Option<Opening>, String> {
        let (mut undos, mut redos) = (VecDeque::new(), vec![]);
        for e in journal {
            live.replay(e)?;
            match e {
                JournalEntry::Do { tx } => { redos.clear(); if undos.len() == HISTORY { undos.pop_front(); } undos.push_back(moving(tx)) }
                JournalEntry::Undo { .. } => redos.extend(undos.pop_back()),
                JournalEntry::Redo { .. } => undos.extend(redos.pop()),
            }
        }
        (self.undos, self.redos) = (undos, redos);
        self.window = None;
        self.recall(live.region().to_string(), self.machine.now(), self.machine.seed());
        self.interrupt();
        self.dirty.clear();
        self.seeds.clear();
        self.job.again.clear();
        self.spills.clear();
        self.graph = Graph::new();
        self.forms.clear(&mut self.env.store);
        self.live = None;
        for s in std::mem::take(&mut self.sheets) { s.drop(&mut self.env.store) }
        Ok(Some(Opening::Showing { n, live, trusted, done: 0, sheet: None, at: (0, 0) }))
    }
    /// Every sheet is there: now the formulas.
    fn opened(&mut self, n: u32, live: Live, trusted: bool) {
        self.live = Some(live);
        self.changes = calc::Changes { off: true, ..Default::default() };
        self.rebuild();
        self.start();
        self.trusted = trusted;
        self.typed = None;
        self.due.clear();
        self.owed.push((n, None, None));
        if !self.job.active { self.report() }
    }
    /// Work on what is waiting, now that nothing is being opened.
    pub(super) fn go_on(&mut self) {
        if self.opening.is_some() { self.open_on(); if self.opening.is_some() { return } self.serve(); if self.opening.is_some() { return } }
        if self.playing() { self.play_on() } else if self.job.active && self.play.is_none() {
            self.work();
            // What is ready is worth seeing. The rest is marked.
            if self.job.active { self.show() }
        }
    }
}
