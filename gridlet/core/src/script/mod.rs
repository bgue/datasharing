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
mod read;
mod run;
mod steps;
mod words;

pub use read::{Event, Kind};
pub use run::{help, Program, Question, Run, Want};

use crate::store::{Column, Store};
use crate::values::Out;
pub use steps::Area;

/// Where the helpers of compiled scripts start in `g.lib`, and how many there are. Same signature as library functions.
pub const HELP: u32 = 640;
pub const HELPS: u32 = 14;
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
    /// (variable with a row, slot with a column's name, slot for the place or a problem)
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
}
/// Problems of scripts alone, as the payload of a slot with tag 255.
mod own {
    /// The runner has the sentence.
    pub const SAID: u64 = 0;
    pub const TOO_DEEP: u64 = 1;
    pub const WHOLE_ROW: u64 = 2;
    pub const NO_ROW: u64 = 3;
    pub const TOO_MANY_CHANGES: u64 = 4;
    pub const TOO_LONG: u64 = 5;
}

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
