//! Packet E: names, dependencies, recalculation, requests. Contracts: C1 sections 9 and 10, C2 sections 3 to 6.
//!
//! - `bind` turns a formula into steps, and `form` gets a compiled kernel for them.
//! - `cells` holds each sheet's calculated values by position. The book itself is packet B's.
//! - `graph` knows who depends on whom; `calc` works things out again, a slice at a time; `tangle` sorts out formulas
//!   that lead back to each other.
//! - `edit` carries the book's changes over to all of these.
//! - `play` runs scripts on the sheet.
//! - `ask` answers requests, and `view` makes what the screen shows. `glue` joins this to the page.
//!
//! **Nothing here works out a formula itself** (D6): every answer comes from compiled WebAssembly, which a `Machine` runs.
mod ask;
pub mod bind;
mod calc;
mod cells;
mod edit;
pub mod form;
mod glue;
mod graph;
mod library;
mod open;
mod play;
mod questions;
mod tangle;
mod view;
mod words;

pub use library::library;

use crate::book::{Live, Refused};
use crate::c1::*;
use crate::store::{Column, Store};
use bind::World;
use cells::{Map, Sheet};
use ask::{moving, HISTORY};
use form::Forms;
use graph::Graph;

/// What runs compiled modules: the browser, or a WebAssembly runner in tests.
pub trait Machine {
    /// Loads a module exporting k0, k1, …, and gives the number of k0; the others follow it. None if it isn't valid.
    fn compile(&mut self, bytes: &[u8], count: u32) -> Option<u32>;
    fn release(&mut self, first: u32, count: u32);
    /// Whether it finished. If not, it has run out of fuel and done nothing.
    fn call(&mut self, kernel: u32, frame: u32, rows: u32) -> bool;
    fn refuel(&mut self);
    /// Calls a function of a compiled script with this much fuel, and gives its answer: packet S.
    fn script(&mut self, function: u32, frame: u32, base: u32, fuel: i32) -> i32;
    fn fuel(&mut self) -> i32;
    fn set_fuel(&mut self, n: i32);
    /// Days since 1899-12-30 by the clock on the wall.
    fn now(&self) -> f64;
    fn seed(&self) -> u32;
}

/// An answer, and the buffer that goes with a view.
pub type Said = (Answer, Option<Vec<u8>>);

pub struct Engine<M: Machine> {
    pub machine: M,
    env: Box<library::Env>,
    /// Where random numbers in formulas start.
    seed: u32,
    live: Option<Live>,
    sheets: Vec<Sheet>,
    world: World,
    forms: Forms,
    graph: Graph,
    /// Always blank, for columns that hold nothing.
    blank: Column,
    /// Always a `gone` problem, for references off the sheet.
    gone: u32,
    /// For answers that go in no cell.
    scratch: Column,
    spills: Map<u32, calc::Spill>,
    loops: tangle::Loops,
    job: calc::Job,
    /// Cells whose values have changed since their readers were told: sheet, column, first and last row.
    seeds: Vec<(u16, u32, u32, u32)>,
    /// Points to work out again.
    dirty: Vec<u32>,
    changes: calc::Changes,
    // For each step that can be undone or redone, the sheets whose rows or columns it moves.
    undos: std::collections::VecDeque<Vec<Id>>,
    redos: Vec<Vec<Id>>,
    /// Transactions made here, for their ids.
    made: u32,
    /// Requests whose values are still being worked out: the transaction, or why it came to nothing.
    owed: Vec<(u32, Option<String>, Option<Refused>)>,
    /// The script that is running or waiting, if any. Then nothing else changes the sheet.
    play: Option<play::Play>,
    /// The script that waits while a check of its rows runs.
    under: Option<play::Play>,
    /// The last change was typed by a person, so scripts may want to know. Its id.
    typed: Option<String>,
    /// Scripts that a change should start, not begun yet.
    due: std::collections::VecDeque<play::Due>,
    /// The last transaction that was made or undone.
    latest: String,
    desk: play::Desk,
    /// Scripts of a book from someone else stay off.
    trusted: bool,
    /// Checks that depend on other cells count.
    questions: bool,
    /// Who is signed in, for scripts.
    user: String,
    queue: std::collections::VecDeque<Message>,
    /// The cells of books still to be opened, by the number of their message.
    cells: Vec<(u32, Vec<Vec<Vec<crate::book::Filled>>>)>,
    /// A message that isn't read to its end, and those that came after it.
    reading: Option<crate::json::Tape>,
    later: std::collections::VecDeque<Box<[u8]>>,
    opening: Option<open::Opening>,
    window: Option<view::Window>,
    said: Vec<Said>,
    /// How long one slice of work may take, in days.
    pub slice: f64,
}

impl<M: Machine> Engine<M> {
    pub fn new(machine: M) -> Engine<M> {
        let mut store = Store::new();
        let (blank, scratch, gone) = (store.column(), store.column(), store.alloc(16));
        store.answer(gone, &crate::values::Out::Problem(crate::values::Trouble { code: ProblemCode::Gone, parts: vec![], from: None }));
        Engine {
            machine, env: Box::new(library::Env::new(store)), seed: 0, live: None, sheets: vec![], world: World::default(), forms: Forms::default(), graph: Graph::new(),
            blank, gone, scratch, spills: Map::default(), loops: Default::default(), job: calc::Job::default(), seeds: vec![], dirty: vec![], changes: calc::Changes::default(),
            undos: Default::default(), redos: vec![], made: 0, owed: vec![], play: None, under: None, typed: None, due: Default::default(), latest: String::new(), desk: Default::default(), questions: false, user: String::new(), trusted: true, queue: Default::default(), cells: vec![], reading: None, later: Default::default(), opening: None, window: None, said: vec![],
            slice: 8.0 / 86_400_000.0,
        }
    }
    /// What has been answered since the last time.
    pub fn answers(&mut self) -> Vec<Said> { std::mem::take(&mut self.said) }
    /// How many kernels have been compiled so far, for tests of sharing.
    pub fn compiled(&self) -> u32 { self.forms.compiled }
    pub fn store(&mut self) -> &mut Store { &mut self.env.store }
    fn sheet_at(&self, id: &str) -> Option<u16> { self.sheets.iter().position(|s| s.id == id).map(|i| i as u16) }
}
