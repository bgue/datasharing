//! Packet C. Contracts: C2 sections 4 and 5, C4.
use crate::c1::ProblemCode;

mod call;
mod compare;
mod convert;
mod dates;
mod find;
mod format;
mod region;
mod table;
mod words;

pub use call::call;
pub use compare::{compare, sort_order};

/// A value being looked at. Cheap to copy.
#[derive(Clone, Copy)]
pub enum V<'a> { Blank, Number(f64), YesNo(bool), Date(f64), Text(&'a str), Problem(&'a Trouble), Waiting, List(&'a dyn Cells) }
#[derive(Clone, Debug, PartialEq)]
pub struct Trouble { pub code: ProblemCode, pub parts: Vec<String>, /** Sheet, row, column. None: it starts here. */ pub from: Option<(u16, u32, u32)> }
/// An answer.
#[derive(Clone, Debug, PartialEq)]
pub enum Out { Blank, Number(f64), YesNo(bool), Date(f64), Text(String), Problem(Trouble), Waiting, List { rows: u32, cols: u32, items: Vec<Out> } }

#[allow(clippy::wrong_self_convention)] // the name is the contract's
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
pub fn number(v: V) -> Out { convert::to_number(v).map_or_else(|e| e, Out::Number) }
pub fn yes_no(v: V) -> Out { convert::to_yes_no(v).map_or_else(|e| e, Out::YesNo) }
pub fn text(v: V, region: &str) -> Out { convert::to_text(v, region).map_or_else(|e| e, |s| Out::Text(s.into_owned())) }
pub fn date(v: V) -> Out { convert::to_date(v).map_or_else(|e| e, Out::Date) }

pub fn join(a: V, b: V, region: &str) -> Out {
    // A problem on either side comes before waiting on the other.
    for v in [a, b] { if let V::Problem(t) = v { return Out::Problem(t.clone()); } }
    if matches!(a, V::Waiting) || matches!(b, V::Waiting) { return Out::Waiting; }
    match (convert::to_text(a, region), convert::to_text(b, region)) {
        (Ok(x), Ok(y)) => {
            let s = [&*x, &*y].concat();
            if s.len() > convert::TEXT_MAX && s.encode_utf16().count() > convert::TEXT_MAX { return convert::named(ProblemCode::Input, "&"); }
            Out::Text(s)
        }
        (Err(e), _) | (_, Err(e)) => e,
    }
}

/// What the case-folded form is, for the string table.
pub fn fold(text: &str) -> String { compare::folded(text).collect() }

/// What a cell displays, with a number format from C2 section 5.2 or none. A format that can't be used is left aside.
pub fn display(v: V, format: Option<&str>, region: &str) -> String {
    match v {
        V::Problem(t) => return sentence(t),
        V::Waiting => return words::WAITING.into(),
        // A spilling answer shows its first item in its own cell.
        V::List(c) => {
            let (rows, cols) = c.size();
            return match (rows > 0 && cols > 0).then(|| c.get(0, 0)) { Some(V::List(_)) | None => String::new(), Some(first) => display(first, format, region) };
        }
        V::Blank => return String::new(),
        _ => {}
    }
    if let Some(Ok(s)) = format.map(|f| format::apply(v, f, region, false)) { return s; }
    match v {
        V::Number(x) => convert::show_number(x, region),
        V::Date(x) => dates::short(x, region).unwrap_or_else(|| convert::show_number(x, region)),
        v => convert::to_text(v, region).map(|s| s.into_owned()).unwrap_or_default(),
    }
}

pub fn sentence(t: &Trouble) -> String {
    find::split(words::template(t.code), "{0}").join(t.parts.first().map_or("", String::as_str))
}

pub struct Function { pub name: &'static str, pub takes: &'static [Takes], pub gives: Kind, pub can_where: bool }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind { Number, Text, YesNo, Date, Any, List, Table, Criterion, Lazy }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Takes { pub name: &'static str, pub kind: Kind, pub optional: bool, /** Part of the group that may repeat. */ pub repeats: bool }
/// In the order of contracts/c4-functions.json.
pub fn functions() -> &'static [Function] { &table::FUNCTIONS }
/// By any name it has, capitals ignored.
pub fn find(name: &str) -> Option<u16> {
    let name = table::ALSO_CALLED.iter().find(|(other, _)| other.eq_ignore_ascii_case(name)).map_or(name, |(_, n)| n);
    functions().iter().position(|f| f.name.eq_ignore_ascii_case(name)).map(|i| i as u16)
}
