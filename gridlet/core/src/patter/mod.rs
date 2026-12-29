//! Packet A. Contracts: LANGUAGE section 5, C2 sections 1 and 2, C1 section 8 (references).
use crate::c1;

pub(crate) mod lex;
pub(crate) mod names;
mod parse;
mod rewrite;
mod typed;
mod words;
mod write;

#[derive(Clone, Debug, PartialEq)]
pub struct ParseError { pub at: u32, pub end: u32, pub why: Why }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Why { Ended, Unexpected, Character, TooLong, TooDeep, TooBig }

/// Nodes live in one list, children before parents; the last is the whole formula.
#[derive(Clone, Debug, PartialEq)]
pub struct Tree { pub nodes: Vec<Node> }
#[derive(Clone, Debug, PartialEq)]
pub struct Node { pub kind: Kind, /** UTF-16 offsets. */ pub at: u32, pub end: u32 }
pub type N = u32;
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Cell { pub row: u32, pub col: u32, pub fixed_row: bool, pub fixed_col: bool }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Line { pub at: u32, pub fixed: bool }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BinOp { Or, And, Same, Differs, Less, More, AtMost, AtLeast, Contains, Join, Add, Sub, Mul, Div, Pow }
#[derive(Clone, Debug, PartialEq)]
pub enum Kind {
    Number(f64), Text(String), YesNo(bool), Blank, Gone,
    Cell(Cell), Range(Cell, Cell), Cols(Line, Line), Rows(Line, Line),
    /// A sheet's name around Cell, Range, Cols or Rows.
    On(String, N),
    Name(String), Dot(N, String),
    /// Name in small letters.
    Call(String, Vec<Input>),
    Neg(N), Percent(N), Not(N), Bin(BinOp, N, N),
    If(N, N, N), Otherwise(N, N),
}
#[derive(Clone, Debug, PartialEq)]
pub struct Input { pub role: Role, pub value: Option<N> }
#[derive(Clone, Debug, PartialEq)]
pub enum Role { Plain, Where, In, Give, Named(String) }

pub fn parse(text: &str) -> Result<Tree, ParseError> { parse::parse(text).map(|(tree, _)| tree) }
impl Tree { /** The written form in C2 section 2. */ pub fn written(&self) -> String { write::written(self) } }

pub struct Typed { pub content: c1::Content, pub format: Option<String> }
/// Text typed into a cell. `now` is days since 1899-12-30. `region` is one from C1 section 11.
pub fn read_typed(text: &str, region: &str, now: f64) -> Typed { typed::read_typed(text, region, now) }
/// A formula in neutral form, as shown in the editor for a region, without `=`. The reverse of what read_typed does.
pub fn show_formula(text: &str, region: &str) -> String { typed::show_formula(text, region) }

/// Where a formula stands and what names mean there. All positions count from 0.
#[allow(clippy::type_complexity)] // the signature is fixed by the skeleton
pub struct Place<'a> {
    pub sheet: &'a str, pub row: u32, pub col: u32,
    /// Column rules treat rows without `$` differently: C1 section 8.
    pub in_rule: bool,
    /// Column names of a sheet, by position. None if there is no such sheet.
    pub columns: &'a dyn Fn(&str) -> Option<Vec<(u32, String)>>,
}
#[derive(Clone, Debug, PartialEq)]
pub enum Change {
    Insert { sheet: String, rows: bool, at: u32, count: u32 },
    Delete { sheet: String, rows: bool, at: u32, count: u32 },
    /// `moved`: the formula itself is in the source, and now stands on `to_sheet`.
    Move { from_sheet: String, row: u32, col: u32, rows: u32, cols: u32, to_sheet: String, to_row: u32, to_col: u32, moved: bool },
    Copy { down: i64, right: i64 },
    SortRow { from: u32, to: u32 },
    Headings { by: i64 },
    RenameColumn { sheet: String, from: String, to: String },
    RenameSheet { from: String, to: String },
    RenameRange { from: String, to: String },
    RemoveSheet { name: String },
}
/// The formula after a change, everything else kept as typed. None if nothing in it changes. Text that doesn't parse is
/// never changed. `Place` describes the time before the change.
pub fn rewrite(text: &str, place: &Place, change: &Change) -> Option<String> { rewrite::rewrite(text, place, change) }
/// Whether a word can name a column or range (C1 section 7), and how it is written in a formula, with `[ ]` if needed.
pub fn good_name(name: &str) -> bool { names::good_name(name) }
pub fn write_name(name: &str) -> String { names::write_name(name) }
