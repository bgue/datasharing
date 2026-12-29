//! Packet C. Contracts: C2 sections 4 and 5, C4.
use crate::c1::{ProblemCode, Value};
use crate::ir::How;

/// A value being looked at. Cheap to copy.
#[derive(Clone, Copy)]
pub enum V<'a> { Blank, Number(f64), YesNo(bool), Date(f64), Text(&'a str), Problem(&'a Trouble), Waiting, List(&'a dyn Cells) }
#[derive(Clone, Debug, PartialEq)]
pub struct Trouble { pub code: ProblemCode, pub parts: Vec<String>, /** Sheet, row, column. None: it starts here. */ pub from: Option<(u16, u32, u32)> }
/// An answer.
#[derive(Clone, Debug, PartialEq)]
pub enum Out { Blank, Number(f64), YesNo(bool), Date(f64), Text(String), Problem(Trouble), Waiting, List { rows: u32, cols: u32, items: Vec<Out> } }

pub trait Cells {
    fn size(&self) -> (u32, u32);
    fn get(&self, row: u32, col: u32) -> V<'_>;
    /// True if these come from cells or row-by-row work, false for a value written directly as an input.
    fn from_cells(&self) -> bool { true }
    /// Visits all, row by row. Stores give a faster version.
    fn each(&self, f: &mut dyn FnMut(V<'_>)) { let (r, c) = self.size(); for i in 0..r { for j in 0..c { f(self.get(i, j)) } } }
}
pub struct Now<'a> { pub now: f64, pub region: &'a str, /** Next random number, 0 up to 1. */ pub random: &'a mut dyn FnMut() -> f64 }

/// Conversions, C2 section 4. Problems and waiting pass through.
pub fn number(_v: V) -> Out { todo!("packet C") }
pub fn yes_no(_v: V) -> Out { todo!("packet C") }
pub fn text(_v: V, _region: &str) -> Out { todo!("packet C") }
pub fn date(_v: V) -> Out { todo!("packet C") }
pub fn join(_a: V, _b: V, _region: &str) -> Out { todo!("packet C") }
pub fn compare(_how: How, _a: V, _b: V, _region: &str) -> Out { todo!("packet C") }
/// For sorting: blanks last and problems before them, whichever way `down` is. Consistent for any mix.
pub fn sort_order(_a: V, _b: V, _down: bool, _region: &str) -> std::cmp::Ordering { todo!("packet C") }
/// What the case-folded form is, for the string table.
pub fn fold(_text: &str) -> String { todo!("packet C") }
/// What a cell displays, with a number format from C2 section 5.2 or none.
pub fn display(_v: V, _format: Option<&str>, _region: &str) -> String { todo!("packet C") }
pub fn sentence(_t: &Trouble) -> String { todo!("packet C") }

pub struct Function { pub name: &'static str, pub takes: &'static [Takes], pub gives: Kind, pub can_where: bool }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind { Number, Text, YesNo, Date, Any, List, Table, Criterion, Lazy }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Takes { pub name: &'static str, pub kind: Kind, pub optional: bool, /** Part of the group that may repeat. */ pub repeats: bool }
/// In the order of contracts/c4-functions.json.
pub fn functions() -> &'static [Function] { todo!("packet C") }
/// By any name it has, capitals ignored.
pub fn find(_name: &str) -> Option<u16> { todo!("packet C") }
/// Works out a function. Single inputs come unconverted; `only` is a list of yes-or-no beside the first list input.
/// Not called for functions with lazy inputs (IF, IFS, SWITCH, CHOOSE, IFERROR, IFNA).
pub fn call(_func: u16, _args: &[Option<V>], _only: Option<&dyn Cells>, _now: &mut Now) -> Out { todo!("packet C") }
