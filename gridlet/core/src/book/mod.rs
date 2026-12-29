//! Packet B. Contract: C1. Holds everything that is saved, and nothing that is calculated.
use crate::c1::*;

pub struct Refused { pub why: Refusal, pub op: u32, pub message: String }
/// What a transaction touched, for recalculation. Cells by sheet id, row id, column id.
#[derive(Default, Debug)]
pub struct Touched {
    pub cells: Vec<(Id, RowId, ColId)>,
    /// Anything that can change what formulas mean: names, rules, headings, row or column order, sheets, region.
    pub meaning: bool,
    pub looks: bool,
}
/// The book with its undo history. Inner structure is up to packet B: fast for 1,000,000 cells and for finding a cell by
/// position or by id. Never copy the whole book for undo.
pub struct Live { /* packet B */ }

impl Live {
    pub fn new(_book: Book) -> Result<Live, String> { todo!("packet B") }
    /// Canonical form, C1 section 1.
    pub fn save(&self) -> Book { todo!("packet B") }
    pub fn apply(&mut self, _tx: &Transaction) -> Result<Touched, Refused> { todo!("packet B") }
    /// The transaction undone, or None if there is none.
    pub fn undo(&mut self) -> Option<(String, Touched)> { todo!("packet B") }
    pub fn redo(&mut self) -> Option<(String, Touched)> { todo!("packet B") }
    pub fn replay(&mut self, _entry: &JournalEntry) -> Result<(), String> { todo!("packet B") }

    pub fn sheets(&self) -> Vec<(Id, String)> { todo!("packet B") }
    pub fn sheet_info(&self, _sheet: &str) -> Option<SheetInfo> { todo!("packet B") }
    pub fn content(&self, _sheet: &str, _row: u32, _col: u32) -> Option<&Content> { todo!("packet B") }
    /// Every cell with content, by position: row, column.
    pub fn each_content(&self, _sheet: &str, _f: &mut dyn FnMut(u32, u32, &Content)) { todo!("packet B") }
    pub fn row_id(&self, _sheet: &str, _row: u32) -> Option<RowId> { todo!("packet B") }
    pub fn row_at(&self, _sheet: &str, _id: RowId) -> Option<u32> { todo!("packet B") }
    pub fn col_id(&self, _sheet: &str, _col: u32) -> Option<ColId> { todo!("packet B") }
    pub fn col_at(&self, _sheet: &str, _id: ColId) -> Option<u32> { todo!("packet B") }
    /// Stored style, all levels combined except host CSS and conditional styles.
    pub fn style(&self, _sheet: &str, _row: u32, _col: u32) -> Style { todo!("packet B") }
    pub fn region(&self) -> &str { todo!("packet B") }
    pub fn names(&self) -> Vec<NamedRange> { todo!("packet B") }
}
pub struct SheetInfo {
    pub name: String, pub headings: u32, /** First data row and how many, C1 section 1. */ pub data: (u32, u32),
    pub next_row: u32, pub next_col: u32, pub hidden: Vec<Run>, pub whens: Vec<When>,
    /// Columns with a name, rule, total, checks or filter, by position.
    pub columns: Vec<(u32, Column)>,
}
/// Requests that need no calculated values, C1 section 9: the operations they become.
pub fn ops_for_copy(_live: &Live, _from: &Range, _to: &CellRef, _what: &str) -> Result<Vec<Op>, Refused> { todo!("packet B") }
pub fn ops_for_fill(_live: &Live, _from: &Range, _to: &Range) -> Result<Vec<Op>, Refused> { todo!("packet B") }
pub fn ops_for_type_all(_live: &Live, _at: &[Range], _from: &CellRef, _content: &Content) -> Result<Vec<Op>, Refused> { todo!("packet B") }
