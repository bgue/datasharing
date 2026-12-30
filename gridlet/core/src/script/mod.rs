//! Packet S: scripts that change cells, ask, wait, fail and can be stopped. Contracts: LANGUAGE sections 4 and 5, C2 section 7.
//!
//! `read` turns text into statements, `steps` looks up names and makes the steps of C2 section 7, `code` compiles those,
//! and `run` runs them. What a script needs from the rest of the core is `Book`.
//!
//! **For packet E's glue**, in the order it is used:
//!
//! 1. `compile(text, book)` gives a `Program`, or every mistake with its line. Compile again when names, columns or sheets
//!    have changed. `Program::bytes` is a module like a kernel's, exporting `functions` of them from `k0` on.
//! 2. `g.lib` needs `HELPS` more entries from place `HELP`, each calling `help` with its place.
//! 3. `Run::start`, then `Run::go` again and again, doing what its answer says. `call(k, frame, base)` must set `g.fuel` to
//!    about `FUEL`, call export `k` with the two addresses, and give back what that gives.
//! 4. Between two calls of `go`, anything that calls `Store::tidy` must pass it `Run::slots` too.
mod code;
mod item;
mod read;
mod run;
mod steps;
mod words;

pub use read::{Event, Kind};
pub use item::{Item, Record};
pub use run::{help, Asking, Note, Program, Question, Run, Showing, View, Want};

use crate::store::{Column, Store};
use crate::values::Out;
pub use steps::Area;

/// Where the helpers of compiled scripts start in `g.lib`, and how many there are. Same signature as library functions.
pub const HELP: u32 = 640;
pub const HELPS: u32 = 35;
/// A good slice: turns of loops and calls before a script lets others have a go.
pub const FUEL: i32 = 20_000;

/// A mistake in a script's text. Columns count UTF-16 units; both 0 for a whole line.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Mistake { /** From 1. */ pub line: u32, pub at: u32, pub end: u32, pub sentence: String }

/// A cell by position.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct At { pub sheet: u16, pub row: u32, pub col: u32 }
/// What a cell held, in the book's own terms: a script keeps it in its undo log and hands it back.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Old { pub kind: u8, pub payload: u64 }

/// What scripts need from the rest of the core. Names are looked up when a script is compiled, capitals ignored.
///
/// While `Run::go` runs, these are called from inside compiled code. So they may run kernels and `Store::end`, but not
/// `Store::tidy`, which moves text that compiled code may hold.
pub trait Book {
    fn store(&mut self) -> &mut Store;
    /// Slots of its own that `Store::tidy` must know of.
    fn slots(&self) -> Vec<u32> { vec![] }
    /// The sheet that `b2` is on.
    fn home(&self) -> u16;
    /// Who is signed in, or nothing.
    fn user(&self) -> &str { "" }
    fn sheet(&self, name: &str) -> Option<u16>;
    /// By position.
    fn column(&self, sheet: u16, name: &str) -> Option<u32>;
    /// The first data row, and the one after the last.
    fn data(&self, sheet: u16) -> (u32, u32);
    /// The cell's value now, with everything the script changed already worked out.
    fn read(&mut self, at: At) -> Out;
    /// The columns from `first`, with these rows worked out. A blank one stands for a column without cells.
    fn columns(&mut self, sheet: u16, first: u32, count: u32, rows: (u32, u32)) -> Vec<Column>;
    /// Puts a value in a cell; blank clears it. A sentence if it can't be done, and then nothing has changed.
    fn write(&mut self, at: At, v: &Out) -> Result<Old, String>;
    /// Undoes one `write`. They come in reverse order.
    fn put_back(&mut self, at: At, old: Old);
    /// How many columns from the first may hold something.
    fn width(&self, sheet: u16) -> u32;
    /// Sorts a sheet's data rows by a column. `changed`: cells written since the last time; `gone`: rows of any sheet that
    /// are deleted, of which those of this sheet go now, leaving blank ones at the end. Gives how many cells changed.
    fn sort(&mut self, changed: Vec<At>, gone: &[(u16, u32)], sheet: u16, col: u32, down: bool) -> usize;
    /// Undoes the last `sort`, once every `write` after it is undone.
    fn unsort(&mut self);
    /// The script keeps its changes, so this isn't needed any more.
    fn forget(&mut self, at: At, old: Old);
}

/// The tag of a whole row in a variable. Expressions never see it. Its payload is `pack` of the row's first cell.
const ROW: u8 = 9;
/// A cell in one number: sheet, 20 bits of row, 20 bits of column.
fn pack(at: At) -> u64 { (at.sheet as u64) << 40 | (at.row as u64) << 20 | at.col as u64 }
fn unpack(v: u64) -> At { At { sheet: (v >> 40) as u16, row: (v >> 20) as u32 & 0xF_FFFF, col: v as u32 & 0xF_FFFF } }

/// Places of helpers.
mod places {
    use super::HELP;
    /// (slot of the problem, line, frame)
    pub const FAIL: u32 = HELP;
    /// (mark, 0, variable for the message or 0): undoes to the mark
    pub const CATCH: u32 = HELP + 1;
    /// (variable, 0, variable): makes a list the run's own
    pub const HOLD: u32 = HELP + 2;
    /// (slot with a place, 0, variable)
    pub const READ: u32 = HELP + 3;
    /// (slot with a place, variable, slot for a problem)
    pub const WRITE: u32 = HELP + 4;
    /// (variable with a row or a record, number of a path, variable)
    pub const FIND: u32 = HELP + 5;
    /// (number of an area, 0, variable)
    pub const GROUP: u32 = HELP + 6;
    /// (variable, its place in the list, 0), and then (0, count, variable)
    pub const ITEM: u32 = HELP + 7;
    pub const LIST: u32 = HELP + 8;
    /// (sheet, variable for the last, variable for the one before the first)
    pub const ROWS: u32 = HELP + 9;
    /// (variable with a list, then as ROWS)
    pub const ITEMS: u32 = HELP + 10;
    /// (variable with text, 0, 0)
    pub const NOTE: u32 = HELP + 11;
    /// (number of a request, 0, frame)
    pub const ASK: u32 = HELP + 12;
    /// (mark, 0, 0)
    pub const MARK: u32 = HELP + 13;

    // These say in `base::WRONG` whether they failed.
    /// (variable with a row or a record, variable, number of a path)
    pub const PUT: u32 = HELP + 14;
    /// (number of a path that has the names, their count, variable), after `ITEM` for each value
    pub const RECORD: u32 = HELP + 15;
    /// (list, number, variable)
    pub const PICK: u32 = HELP + 16;
    /// (list, item, variable)
    pub const APPEND: u32 = HELP + 17;
    pub const REMOVE: u32 = HELP + 18;
    /// (sheet, 0, variable for the new row)
    pub const INSERT: u32 = HELP + 19;
    /// (variable with a row, 0, 0)
    pub const DELETE: u32 = HELP + 20;
    /// (variable with a row, 0, 0): says in `base::FLAG` whether it is deleted
    pub const GONE: u32 = HELP + 21;
    /// (sheet, column, whether the biggest come first)
    pub const SORT: u32 = HELP + 22;
    /// (number of an area, 0, 0)
    pub const GO: u32 = HELP + 23;
    /// (variable with a row, number of a path or `ALL`, 0)
    pub const GO_ROW: u32 = HELP + 24;
    pub const ALL: u32 = u32::MAX;
    /// (variable, variable, 0)
    pub const PROGRESS: u32 = HELP + 25;
    /// The change that started the script is to be undone, with all that the script did. It stops right after.
    pub const UNDO: u32 = HELP + 26;
    /// Before every pause: a check of `on check of …` can't make one.
    pub const MAY: u32 = HELP + 27;
    /// (variable with a row, or the number of an area; which of them, 1 for an area; 0): the rows for the `Request::Send` that follows
    pub const FIT: u32 = HELP + 28;
    /// Whether they were right, once the page has answered.
    pub const SENT: u32 = HELP + 29;
    /// (variable with a row, text, number of a path or `ALL`)
    pub const FAULT: u32 = HELP + 30;
    /// (variable with a dialog's record, variable with the values it is opened with, variable for its number)
    pub const BEGIN: u32 = HELP + 31;
    /// (1 or 0, 0, frame): from here on it may only look
    pub const LOOK: u32 = HELP + 32;
    /// (variable with a dialog's number, a field's place among the parts or one of the two below, variable for the answer): whether that is what the person did
    pub const DONE: u32 = HELP + 33;
    /// The first button, with nothing wrong in any field.
    pub const FIRST: u32 = u32::MAX;
    /// It is over: another button, the first with nothing marked, or closed.
    pub const OVER: u32 = u32::MAX - 1;
    /// (variable with a dialog's record, 0, variable with its number): the record as the answer
    pub const SHUT: u32 = HELP + 34;
}
/// Problems of scripts alone, as the payload of a slot with tag 255.
mod own {
    /// The runner has the sentence.
    pub const SAID: u64 = 0;
    pub const TOO_DEEP: u64 = 1;
    pub const WHOLE_ROW: u64 = 2;
    pub const NO_ROW: u64 = 3;
    pub const TOO_LONG: u64 = 5;
    pub const WHOLE_RECORD: u64 = 6;
}

/// The cells that a handler's place stands for, all of a sheet if it is one. `home` is the book's.
pub fn area(place: &str, book: &dyn Book) -> Option<Area> {
    if let Some(sheet) = book.sheet(place) { return Some(Area { sheet, col: 0, cols: u32::MAX, rows: None }) }
    if let Some(col) = book.column(book.home(), place) { return Some(Area { sheet: book.home(), col, cols: 1, rows: None }) }
    let (script, wrong) = read::read(&format!("on open\ngo to {place}\nend"));
    if !wrong.is_empty() { return None }
    steps::plan(&script, book).ok()?.areas.first().copied()
}
/// The handlers of a script that wait for changes in cells that aren't there.
pub fn nowhere(text: &str, book: &dyn Book) -> Vec<Mistake> {
    read::read(text).0.handlers.iter().filter_map(|h| match &h.event { Event::Change(place) if area(place, book).is_none() => Some(Mistake { line: h.line, at: 0, end: 0, sentence: words::nowhere(place) }), _ => None }).collect()
}
/// The handlers that the page starts by itself, written as it should ask for them.
pub fn listens(text: &str) -> Vec<String> {
    read::read(text).0.handlers.into_iter().filter_map(|h| Some(match &h.event {
        Event::Open => "open".into(), Event::Online => "online".into(), Event::Offline => "offline".into(),
        Event::Select(p) | Event::Check(p) | Event::Reply(p) => {
            let before = match h.event { Event::Select(_) => "select of", Event::Check(_) => "check of", _ => "reply from" };
            let plain = format!("{before} {p}");
            // A name of several words needs its brackets again.
            if event(&plain).is_some_and(|e| e.same(&h.event)) { plain } else { format!("{before} [{p}]") }
        }
        _ => return None,
    })).collect()
}
/// The places in `on change of …`, each with its number.
pub fn on_change(text: &str) -> Vec<(usize, String)> { read::read(text).0.handlers.into_iter().enumerate().filter_map(|(i, h)| if let Event::Change(place) = h.event { Some((i, place)) } else { None }).collect() }
/// A value from JSON.
pub fn parsed(text: &str) -> Option<Item> { crate::json::Tape::read(text.as_bytes()) }
/// When something runs, from the words after `on`.
pub fn event(text: &str) -> Option<Event> { read::read(&format!("on {}\nend", text.lines().next()?)).0.handlers.pop().map(|h| h.event) }
/// The number of the handler for this in a script, mistakes elsewhere aside. Capitals are ignored.
pub fn handler(text: &str, event: &Event) -> Option<usize> { read::read(text).0.handlers.iter().position(|h| h.event.same(event)) }

fn in_order(mistakes: &mut [Mistake]) { crate::sort::by_number(mistakes, |m| u64::from(m.line) << 32 | u64::from(m.at)) }
/// Reads and compiles a script, or gives every mistake found, in the order of the lines.
pub fn compile(text: &str, book: &dyn Book) -> Result<Program, Vec<Mistake>> {
    let (script, mut mistakes) = read::read(text);
    // Names can't be judged while some lines are missing.
    if !mistakes.is_empty() { in_order(&mut mistakes); return Err(mistakes) }
    let mut plan = steps::plan(&script, book)?;
    let (bytes, layouts) = code::module(&mut plan);
    Ok(Program::new(&script, plan, bytes, layouts))
}
