//! Packet B. Contract: C1. Holds everything that is saved, and nothing that is calculated.
use crate::c1::*;
use crate::maps::HashSet;
use std::collections::VecDeque;

mod change;
mod load;
mod ops;
mod order;
mod refs;
mod requests;
mod sheet;
mod style;
mod words;

#[doc(hidden)]
pub use refs::{use_stand_in, StandIn};
pub use requests::{ops_for_copy, ops_for_fill, ops_for_type_all};

pub use load::Loading;

use change::Change;
use order::runs_of;
use sheet::{Data, Page, COLS, ROWS};

/// How many steps can be undone.
const HISTORY: usize = 200;

pub struct Refused { pub why: Refusal, pub op: u32, pub message: String }
/// What a transaction touched, for recalculation. Cells by sheet id, row id, column id.
#[derive(Default, Debug)]
pub struct Touched {
    pub cells: Vec<(Id, RowId, ColId)>,
    /// Anything that can change what formulas mean: names, rules, headings, row or column order, sheets, region.
    pub meaning: bool,
    pub looks: bool,
}
/// A `Cell` that takes little room without a style.
pub struct Filled { pub row: RowId, pub col: ColId, pub content: Option<Content>, pub style: Option<Box<Style>> }
/// The book with its undo history. Inner structure is up to packet B: fast for 1,000,000 cells and for finding a cell by
/// position or by id. Never copy the whole book for undo.
pub struct Live {
    name: String,
    region: String,
    pages: Vec<Page>,
    names: Vec<NamedRange>,
    looks: Vec<NamedStyle>,
    scripts: Vec<Script>,
    ext: Option<crate::json::Named<crate::json::Any>>,
    next_key: u32,
    /// Every sheet id there has been, since none may be used twice.
    used_ids: HashSet<Id>,
    undos: VecDeque<Step>,
    redos: Vec<Step>,
}
struct Step { id: String, changes: Vec<Change>, /** It changed a locked sheet, or a lock. */ locked: bool }

impl Live {
    pub fn new(book: Book) -> Result<Live, String> {
        let mut l = Loading::new(book, vec![]);
        while !l.step()? {}
        Ok(l.live())
    }

    /// Canonical form, C1 section 1.
    pub fn save(&self) -> Book {
        let mut names = self.names.clone();
        crate::sort::by_name(&mut names, |n| &n.name);
        let mut looks = self.looks.clone();
        crate::sort::by_name(&mut looks, |n| &n.name);
        Book {
            gridlet: BookGridlet::V0_1, name: self.name.clone(), region: self.region.clone(),
            sheets: self.pages.iter().map(save_page).collect(), names, looks, scripts: self.scripts.clone(), ext: self.ext.clone(),
        }
    }

    pub fn apply(&mut self, tx: &Transaction) -> Result<Touched, Refused> {
        let mut log = ops::Log::default();
        // Looked at before and after each, since either may be what locks or unlocks it.
        let mut locked = false;
        for (i, op) in tx.ops.iter().enumerate() {
            let kept = self.locks(op);
            locked |= kept;
            if tx.by == By::User {
                if let Some(why) = if kept { Some(self.why_locked(op)) } else { self.holds_locked(op) } { self.roll_back(log); return Err(Refused { why: Refusal::Locked, op: i as u32, message: why.into() }) }
            }
            if let Err(no) = self.op(op, &mut log) {
                self.roll_back(log);
                return Err(no.at(i as u32));
            }
        }
        self.redos.clear();
        if self.undos.len() == HISTORY { self.undos.pop_front(); }
        self.undos.push_back(Step { id: tx.id.clone(), changes: log.changes, locked });
        Ok(log.touched)
    }

    /// Whether this is about what a locked sheet holds, or about a lock.
    fn locks(&self, op: &Op) -> bool {
        let on = |id: &str| self.page(id).is_some_and(|p| p.locked);
        match op {
            Op::Lock { .. } => true,
            // Cells that are open there are for everyone to fill in.
            Op::Set { at, .. } | Op::Clear { at, what: OpClearWhat::Content } => on(&at.sheet) && !self.all_open(at),
            Op::Style { at, style } => on(&at.sheet) && !(style::only_format(style) && self.all_open(at)),
            Op::Clear { at, .. } | Op::When { at: Some(at), .. } => on(&at.sheet),
            Op::Rule { sheet, .. } | Op::Total { sheet, .. } | Op::Insert { sheet, .. } | Op::Delete { sheet, .. } | Op::Sort { sheet, .. } | Op::Headings { sheet, .. } | Op::Check { sheet, .. } => on(sheet),
            Op::Name { target: Target::Sheet { sheet } | Target::Column { sheet, .. }, .. } => on(sheet),
            Op::Move { from, to } => on(&from.sheet) || on(&to.sheet),
            Op::Sheet { r#do: OpSheetDo::Remove, id, .. } => on(id),
            _ => false,
        }
    }
    fn all_open(&self, at: &Range) -> bool {
        self.cells_of(at).is_some_and(|mut all| all.all(|(r, c)| self.style(&at.sheet, r, c).locked == Some(Some(false))))
    }
    /// The places in it, unless there are too many to look at each.
    fn cells_of(&self, at: &Range) -> Option<impl Iterator<Item = (u32, u32)>> {
        let (row, col, rows, cols) = (at.row, at.col, at.rows?, at.cols?);
        (u64::from(rows) * u64::from(cols) <= 10_000).then(|| (row..row.saturating_add(rows)).flat_map(move |r| (col..col.saturating_add(cols)).map(move |c| (r, c))))
    }
    /// Whether a cell in it is marked as locked. In a big one, whether anything there says so.
    fn any_locked(&self, at: &Range) -> bool {
        let yes = |s: &Option<Style>| s.as_ref().is_some_and(|s| s.locked == Some(Some(true)));
        if let Some(mut all) = self.cells_of(at) { return all.any(|(r, c)| self.style(&at.sheet, r, c).locked == Some(Some(true))) }
        let Some(p) = self.page(&at.sheet) else { return false };
        let (rows, cols) = (at.rows.unwrap_or(ROWS), at.cols.unwrap_or(COLS));
        let (row, col) = (if at.rows.is_none() { 0 } else { at.row }, if at.cols.is_none() { 0 } else { at.col });
        yes(&p.style) || p.columns.values().any(|c| yes(&c.style) && p.cols.pos_of(c.id).is_some_and(|x| x >= col && x - col < cols))
            || p.row_meta.values().any(|r| yes(&r.style) && p.rows.pos_of(r.id).is_some_and(|x| x >= row && x - row < rows))
            || p.cells_in(row.min(ROWS), rows.min(ROWS - row.min(ROWS)), col, cols).into_iter().any(|(r, c)| p.cell(r, c).and_then(|d| d.style.as_deref()).is_some_and(|s| s.locked == Some(Some(true))))
    }
    /// For a person, on a sheet that isn't locked: whether this would change a cell that is.
    fn holds_locked(&self, op: &Op) -> Option<&'static str> {
        let of = |sheet: &str, row: bool, at: u32, count: u32| if row { Range { sheet: sheet.into(), row: at, col: 0, rows: Some(count), cols: None } } else { Range { sheet: sheet.into(), row: 0, col: at, rows: None, cols: Some(count) } };
        let (at, yes) = match op {
            Op::Style { style, .. } if style::only_lock(style) => return None,
            Op::Set { at, .. } | Op::Clear { at, .. } | Op::Style { at, .. } => (at.clone(), self.any_locked(at)),
            Op::Move { from, to } => (from.clone(), self.any_locked(from) || self.any_locked(&Range { sheet: to.sheet.clone(), row: to.row, col: to.col, rows: from.rows, cols: from.cols })),
            Op::Delete { sheet, axis, at, count, .. } => { let r = of(sheet, *axis == OpDeleteAxis::Row, *at, *count); let yes = self.any_locked(&r); (r, yes) }
            Op::Rule { sheet, column, .. } => { let r = of(sheet, false, self.col_at(sheet, *column)?, 1); let yes = self.any_locked(&r); (r, yes) }
            Op::Sort { sheet, .. } => { let r = of(sheet, false, 0, COLS); let yes = self.any_locked(&r); (r, yes) }
            _ => return None,
        };
        yes.then_some(if at.rows == Some(1) && at.cols == Some(1) { words::LOCKED_CELL } else { words::LOCKED_CELLS })
    }
    fn why_locked(&self, op: &Op) -> &'static str {
        match op {
            Op::Set { at, .. } | Op::Clear { at, .. } | Op::Style { at, .. } if self.page(&at.sheet).is_some_and(|p| p.has_open()) => if at.rows == Some(1) && at.cols == Some(1) { words::LOCKED_CELL } else { words::LOCKED_CELLS },
            _ => words::LOCKED,
        }
    }
    /// Whether the last step may not be undone.
    pub fn stays(&self) -> bool { self.undos.back().is_some_and(|s| s.locked) }

    fn roll_back(&mut self, mut log: ops::Log) {
        let mut ignored = Touched::default();
        for change in log.changes.iter_mut().rev() { self.swap(change, &mut ignored); }
        // Ids handed out by a refused transaction were never used: it isn't journalled, so replay must not see them.
        for &(key, rows, old) in log.nexts.iter().rev() {
            if let Some(p) = self.pages.iter_mut().find(|p| p.key == key) {
                if rows { p.next_row = old } else { p.next_col = old }
            }
        }
        for id in &log.new_ids { self.used_ids.remove(id); }
    }

    /// The transaction undone, or None if there is none.
    pub fn undo(&mut self) -> Option<(String, Touched)> {
        let mut step = self.undos.pop_back()?;
        let mut touched = Touched::default();
        for change in step.changes.iter_mut().rev() { self.swap(change, &mut touched); }
        let id = step.id.clone();
        self.redos.push(step);
        Some((id, touched))
    }
    pub fn redo(&mut self) -> Option<(String, Touched)> {
        let mut step = self.redos.pop()?;
        let mut touched = Touched::default();
        for change in step.changes.iter_mut() { self.swap(change, &mut touched); }
        let id = step.id.clone();
        self.undos.push_back(step);
        Some((id, touched))
    }
    pub fn replay(&mut self, entry: &JournalEntry) -> Result<(), String> {
        match entry {
            JournalEntry::Do { tx } => self.apply(tx).map(drop).map_err(|r| format!("{} (operation {} of {})", r.message, r.op, tx.id)),
            // Looked at first, so that a journal that doesn't fit changes nothing.
            JournalEntry::Undo { tx } => match self.undos.back() {
                Some(s) if &s.id == tx => { self.undo(); Ok(()) }
                _ => Err(format!("the journal undoes {tx}, which is not the last step")),
            },
            JournalEntry::Redo { tx } => match self.redos.last() {
                Some(s) if &s.id == tx => { self.redo(); Ok(()) }
                _ => Err(format!("the journal redoes {tx}, which is not the next step")),
            },
        }
    }

    fn page(&self, sheet: &str) -> Option<&Page> { self.pages.iter().find(|p| p.id == sheet) }

    pub fn sheets(&self) -> Vec<(Id, String)> { self.pages.iter().map(|p| (p.id.clone(), p.name.clone())).collect() }
    pub fn sheet_info(&self, sheet: &str) -> Option<SheetInfo> {
        let p = self.page(sheet)?;
        let mut columns: Vec<(u32, Column)> = p.columns.values()
            .filter(|c| c.name.is_some() || c.rule.is_some() || c.total.is_some() || c.checks.is_some() || c.keep.is_some())
            .filter_map(|c| Some((p.cols.pos_of(c.id)?, c.clone()))).collect();
        crate::sort::by_number(&mut columns, |c| c.0.into());
        Some(SheetInfo {
            name: p.name.clone(), headings: p.headings, data: p.data(), next_row: p.next_row, next_col: p.next_col,
            hidden: p.hidden.clone(), find: p.find.clone(), whens: p.whens.clone(), columns,
        })
    }
    /// `SheetInfo::data` alone, which changes with every cell typed below the others.
    pub fn data(&self, sheet: &str) -> Option<(u32, u32)> { self.page(sheet).map(Page::data) }
    /// C1 section 9. The caller knows how far to the right there is content.
    pub fn outline(&self, used_cols: &dyn Fn(&str) -> u32) -> Outline {
        let sheet = |p: &Page| {
            let mut columns: Vec<OutlineColumn> = p.columns.values().filter_map(|c| Some(OutlineColumn {
                at: p.cols.pos_of(c.id)?, id: c.id, name: c.name.clone(), px: c.px, rule: c.rule.clone(), total: c.total.clone(), checks: c.checks.clone(), keep: c.keep.clone(),
                beside: c.beside.map(|b| if b == ColumnBeside::Folded { OutlineColumnBeside::Folded } else { OutlineColumnBeside::Open }),
            })).filter(|c| c.name.is_some() || c.px.is_some() || c.rule.is_some() || c.total.is_some() || c.checks.is_some() || c.keep.is_some() || c.beside.is_some()).collect();
            crate::sort::by_number(&mut columns, |c| c.at.into());
            let (first, count) = p.data();
            let mut hidden: Vec<u32> = order::ids(&p.hidden).filter_map(|r| p.rows.pos_of(r)).collect();
            crate::sort::numbers(&mut hidden);
            let mut heights: Vec<RowHeight> = p.row_meta.values().filter_map(|r| Some(RowHeight { at: p.rows.pos_of(r.id)?, px: r.px? })).collect();
            crate::sort::by_number(&mut heights, |r| r.at.into());
            OutlineSheet {
                id: p.id.clone(), name: p.name.clone(), headings: p.headings, frozenRows: p.frozen_rows, frozenCols: p.frozen_cols, find: p.find.clone(), locked: p.locked.then_some(true), open: (p.locked && p.has_open()).then_some(true),
                dataRows: first + count, shownRows: ROWS - hidden.len() as u32, nextRow: p.next_row, nextCol: p.next_col,
                hidden: runs_of(hidden), heights, usedRows: p.last_content_row().map_or(0, |r| r + 1), usedCols: used_cols(&p.id),
                columns, buttons: p.buttons.clone(),
            }
        };
        let mut looks: Vec<String> = self.looks.iter().map(|l| l.name.clone()).collect();
        crate::sort::by_name(&mut looks, |n| n);
        Outline {
            name: self.name.clone(), region: self.region.clone(), sheets: self.pages.iter().map(sheet).collect(), names: self.names(), looks,
            canUndo: !self.undos.is_empty(), canRedo: !self.redos.is_empty(), listens: None,
        }
    }
    /// Puts a conditional style on top of one from `style`.
    pub fn add_style(&self, into: &mut Style, with: &Style) {
        if let Some(Some(look)) = &with.look { if let Some(named) = self.look(look) { style::merge(into, &named.style) } }
        style::merge(into, with);
    }
    pub fn content(&self, sheet: &str, row: u32, col: u32) -> Option<&Content> {
        let p = self.page(sheet)?;
        if row >= ROWS || col >= COLS { return None; }
        p.cell(p.rows.id_at(row), p.cols.id_at(col))?.content.as_ref()
    }
    /// Some of the cells with content, by position: row, column. `at` starts as (0, 0). False when there are no more.
    pub fn some_content(&self, sheet: &str, at: &mut (usize, usize), f: &mut dyn FnMut(u32, u32, &Content)) -> bool {
        let Some(p) = self.page(sheet) else { return false };
        let mut last = (u32::MAX, None);
        p.cells.some(at, &mut |r, c, d| {
            if last.0 != c { last = (c, p.cols.pos_of(c)) }
            if let (Some(content), Some(row), Some(col)) = (&d.content, p.rows.pos_of(r), last.1) { f(row, col, content) }
        })
    }
    /// All of them, row by row.
    pub fn each_content(&self, sheet: &str, f: &mut dyn FnMut(u32, u32, &Content)) {
        for (at, _, _, d) in self.page(sheet).map(in_order).unwrap_or_default() { if let Some(content) = &d.content { f((at >> 32) as u32, at as u32, content) } }
    }
    pub fn row_id(&self, sheet: &str, row: u32) -> Option<RowId> { self.page(sheet).filter(|_| row < ROWS).map(|p| p.rows.id_at(row)) }
    /// Where a sheet's formulas are.
    pub fn formulas(&self, sheet: &str) -> Vec<(u32, u32)> {
        let Some(p) = self.page(sheet) else { return vec![] };
        p.formulas().filter_map(|(r, c)| Some((p.rows.pos_of(r)?, p.cols.pos_of(c)?))).collect()
    }
    /// The id that the next new row will have.
    pub fn new_row(&self, sheet: &str) -> RowId { self.page(sheet).map_or(0, |p| p.next_row) }
    pub fn row_at(&self, sheet: &str, id: RowId) -> Option<u32> { self.page(sheet)?.rows.pos_of(id) }
    pub fn col_id(&self, sheet: &str, col: u32) -> Option<ColId> { self.page(sheet).filter(|_| col < COLS).map(|p| p.cols.id_at(col)) }
    pub fn col_at(&self, sheet: &str, id: ColId) -> Option<u32> { self.page(sheet)?.cols.pos_of(id) }
    /// Stored style, all levels combined except host CSS and conditional styles. `look` is the strongest level's, for the
    /// host's `::part(style-…)` rules.
    pub fn style(&self, sheet: &str, row: u32, col: u32) -> Style {
        let mut out = style::empty();
        let Some(p) = self.page(sheet).filter(|_| row < ROWS && col < COLS) else { return out };
        let (r, c) = (p.rows.id_at(row), p.cols.id_at(col));
        let levels = [
            p.style.as_ref(), p.columns.get(&c).and_then(|m| m.style.as_ref()), p.row_meta.get(&r).and_then(|m| m.style.as_ref()),
            p.cell(r, c).and_then(|d| d.style.as_deref()),
        ];
        for level in levels.into_iter().flatten() {
            if let Some(Some(look)) = &level.look {
                if let Some(named) = self.look(look) { style::merge(&mut out, &named.style); }
            }
            style::merge(&mut out, level);
        }
        out
    }
    fn look(&self, name: &str) -> Option<&NamedStyle> {
        let name = name.to_lowercase();
        self.looks.iter().find(|l| l.name.to_lowercase() == name)
    }
    pub fn region(&self) -> &str { &self.region }
    pub fn scripts(&self) -> &[Script] { &self.scripts }
    pub fn names(&self) -> Vec<NamedRange> {
        let mut names = self.names.clone();
        crate::sort::by_name(&mut names, |n| &n.name);
        names
    }
}

/// The cells row by row: the position as row and column in one number, the ids, and what is there.
fn in_order(p: &Page) -> Vec<(u64, RowId, ColId, &Data)> {
    let mut found = Vec::new();
    for c in p.cells.columns() {
        let Some(col) = p.cols.pos_of(c) else { continue };
        found.extend(p.cells.column(c, 0, u32::MAX).filter_map(|(r, d)| Some((u64::from(p.rows.pos_of(r)?) << 32 | u64::from(col), r, c, d))));
    }
    crate::sort::by_number(&mut found, |c| c.0);
    found
}
fn save_page(p: &Page) -> Sheet {
    let mut columns: Vec<(u32, &Column)> = p.columns.values().filter_map(|c| Some((p.cols.pos_of(c.id)?, c))).collect();
    crate::sort::by_number(&mut columns, |c| c.0.into());
    let mut rows: Vec<(u32, &Row)> = p.row_meta.values().filter_map(|r| Some((p.rows.pos_of(r.id)?, r))).collect();
    crate::sort::by_number(&mut rows, |r| r.0.into());
    let cells = in_order(p).into_iter().map(|(_, row, col, d)| Cell { row, col, content: d.content.clone(), style: d.style.as_deref().cloned(), last: None }).collect();
    Sheet {
        id: p.id.clone(), name: p.name.clone(), rowOrder: p.rows.runs().to_vec(), colOrder: p.cols.runs().to_vec(),
        nextRow: p.next_row, nextCol: p.next_col, headings: p.headings, frozenRows: p.frozen_rows, frozenCols: p.frozen_cols, find: p.find.clone(), locked: p.locked.then_some(true),
        style: p.style.clone(), columns: columns.into_iter().map(|c| c.1.clone()).collect(),
        rows: rows.into_iter().map(|r| r.1.clone()).collect(), hidden: p.hidden.clone(), cells,
        whens: p.whens.clone(), buttons: p.buttons.clone(),
    }
}

pub struct SheetInfo {
    pub name: String, pub headings: u32, /** First data row and how many, C1 section 1. */ pub data: (u32, u32),
    pub next_row: u32, pub next_col: u32, pub hidden: Vec<Run>, pub find: Option<Source>, pub whens: Vec<When>,
    /// Columns with a name, rule, total, checks or filter, by position.
    pub columns: Vec<(u32, Column)>,
}
