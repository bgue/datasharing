//! Steps, as in contracts/c2-formulas.md section 6. A number `usize` names an earlier step in the same list.
//! Nested lists (`Pick`, `Catch`, `Each`) count their own steps from 0 and can't see the list around them.
//! `IF`, `IFS`, `SWITCH`, `CHOOSE`, `IFERROR` and `IFNA` arrive as `Pick` and `Catch`, never as `Lib`.
use crate::c1::Value;
use serde::Serialize;

pub type Steps = Vec<Step>;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize)]
pub enum Axis { /** Distance from the formula's cell. */ By(i32), /** Fixed position. */ At(u32) }

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize)]
pub struct CellAt { /** By position; None is the formula's own sheet. */ pub sheet: Option<u16>, pub row: Axis, pub col: Axis }

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize)]
pub enum How { Same, Differs, Less, More, AtMost, AtLeast, Contains }

#[derive(Clone, Debug, PartialEq, Serialize)]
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
