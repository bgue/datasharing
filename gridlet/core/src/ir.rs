//! Steps, as in contracts/c2-formulas.md section 6. A number `usize` names an earlier step in the same list.
//! Nested lists (`Pick`, `Catch`, `Each`) count their own steps from 0 and can't see the list around them.
//! `IF`, `IFS`, `SWITCH`, `CHOOSE`, `IFERROR` and `IFNA` arrive as `Pick` and `Catch`, never as `Lib`.
use crate::c1::Value;
use crate::json::{Json, Writer};

pub type Steps = Vec<Step>;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Axis { /** Distance from the formula's cell. */ By(i32), /** Fixed position. */ At(u32) }

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct CellAt { /** By position; None is the formula's own sheet. */ pub sheet: Option<u16>, pub row: Axis, pub col: Axis }

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum How { Same, Differs, Less, More, AtMost, AtLeast, Contains }

#[derive(Clone, Debug, PartialEq)]
pub enum Step {
    Const(Value),
    Cell(CellAt),
    /// The formula's own row in a column of its own sheet, by column id. Inside `Each`, the current row.
    Row { col: u32 },
    /// List inputs. Only ever used as an argument of `Lib`, or as the last step (the answer spills).
    Area(CellAt, CellAt),
    Column { sheet: u16, col: u32 },
    Each { sheet: u16, steps: Steps },
    Num(usize), YesNo(usize), Text(usize), Date(usize),
    Add(usize, usize), Sub(usize, usize), Mul(usize, usize), Div(usize, usize), Pow(usize, usize), Neg(usize),
    ToDate(usize),
    Join(usize, usize),
    Cmp(How, usize, usize),
    Not(usize),
    Pick { test: usize, yes: Steps, no: Steps },
    Catch { attempt: Steps, other: Steps, /** Only the `none` problem, as IFNA. */ only_none: bool },
    /// `func` is the place in contracts/c4-functions.json.
    Lib { func: u16, args: Vec<usize>, only: Option<usize> },
    /// Whether the value is a problem (ISERROR and the IS functions need this before problems pass on).
    IsProblem(usize),
}

/// The steps as text: the same for the same steps and for no others. Without `constants`, only the type of each counts,
/// but for those inside `Each`, whose list is one input as a whole.
pub fn key(steps: &Steps, constants: bool) -> String {
    let mut w = Writer::default();
    list(&mut w, steps, constants);
    String::from_utf8(w.0).unwrap_or_default()
}
fn numbers(w: &mut Writer, name: &str, list: &[usize]) { w.raw(name); for &n in list { w.whole(n as u64); w.raw(" ") } }
fn cell(w: &mut Writer, c: &CellAt) {
    if let Some(s) = c.sheet { numbers(w, "!", &[s as usize]) }
    for a in [c.row, c.col] { match a { Axis::By(n) => { w.raw("~"); n.write(w) } Axis::At(n) => numbers(w, "$", &[n as usize]) } }
}
fn list(w: &mut Writer, steps: &Steps, constants: bool) {
    w.raw("[");
    for s in steps {
        match s {
            Step::Const(v) if constants => v.write(w),
            Step::Const(v) => w.raw(match v {
                Value::Blank {} => "'b", Value::Number { .. } => "'n", Value::Text { .. } => "'t", Value::Bool { .. } => "'y", Value::Date { .. } => "'d",
                Value::Problem { .. } => "'p", Value::Waiting {} => "'w", Value::List { .. } => "'l",
            }),
            Step::Cell(c) => { w.raw("C"); cell(w, c) }
            Step::Row { col } => numbers(w, "R", &[*col as usize]),
            Step::Area(a, b) => { w.raw("A"); cell(w, a); cell(w, b) }
            Step::Column { sheet, col } => numbers(w, "L", &[*sheet as usize, *col as usize]),
            Step::Each { sheet, steps } => { numbers(w, "E", &[*sheet as usize]); list(w, steps, true) }
            Step::Num(a) => numbers(w, "n", &[*a]),
            Step::YesNo(a) => numbers(w, "y", &[*a]),
            Step::Text(a) => numbers(w, "t", &[*a]),
            Step::Date(a) => numbers(w, "d", &[*a]),
            Step::Add(a, b) => numbers(w, "+", &[*a, *b]),
            Step::Sub(a, b) => numbers(w, "-", &[*a, *b]),
            Step::Mul(a, b) => numbers(w, "*", &[*a, *b]),
            Step::Div(a, b) => numbers(w, "/", &[*a, *b]),
            Step::Pow(a, b) => numbers(w, "^", &[*a, *b]),
            Step::Neg(a) => numbers(w, "m", &[*a]),
            Step::ToDate(a) => numbers(w, "D", &[*a]),
            Step::Join(a, b) => numbers(w, "&", &[*a, *b]),
            Step::Cmp(how, a, b) => numbers(w, "?", &[*how as usize, *a, *b]),
            Step::Not(a) => numbers(w, "N", &[*a]),
            Step::Pick { test, yes, no } => { numbers(w, "P", &[*test]); list(w, yes, constants); list(w, no, constants) }
            Step::Catch { attempt, other, only_none } => { numbers(w, "T", &[*only_none as usize]); list(w, attempt, constants); list(w, other, constants) }
            // First how many there are, as the test by row may follow.
            Step::Lib { func, args, only } => { numbers(w, "F", &[*func as usize, args.len()]); numbers(w, "", args); if let Some(only) = only { numbers(w, "w", &[*only]) } }
            Step::IsProblem(a) => numbers(w, "X", &[*a]),
        }
    }
    w.raw("]");
}
