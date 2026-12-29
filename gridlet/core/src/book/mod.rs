//! Packet B. Contract: C1. Holds everything that is saved, and nothing that is calculated.
use crate::c1::*;
use std::collections::{HashSet, VecDeque};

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

use change::Change;
use order::runs_of;
use sheet::{Page, COLS, ROWS};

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
    ext: Option<std::collections::BTreeMap<String, serde_json::Value>>,
    next_key: u32,
    /// Every sheet id there has been, since none may be used twice.
    used_ids: HashSet<Id>,
    undos: VecDeque<Step>,
    redos: Vec<Step>,
}
struct Step { id: String, changes: Vec<Change> }

impl Live {
    pub fn new(book: Book) -> Result<Live, String> { load::load(book, vec![]) }
    /// The same, with the cells of each sheet beside the book instead of in it.
    pub fn with_cells(book: Book, cells: Vec<Vec<Filled>>) -> Result<Live, String> { load::load(book, cells) }

    /// Canonical form, C1 section 1.
    pub fn save(&self) -> Book {
        let mut names = self.names.clone();
        names.sort_by_cached_key(|n| (n.name.to_lowercase(), n.name.clone()));
        let mut looks = self.looks.clone();
        looks.sort_by_cached_key(|n| (n.name.to_lowercase(), n.name.clone()));
        Book {
            gridlet: BookGridlet::V0_1, name: self.name.clone(), region: self.region.clone(),
            sheets: self.pages.iter().map(save_page).collect(), names, looks, scripts: self.scripts.clone(), ext: self.ext.clone(),
        }
    }

    pub fn apply(&mut self, tx: &Transaction) -> Result<Touched, Refused> {
        let mut log = ops::Log::default();
        for (i, op) in tx.ops.iter().enumerate() {
            if let Err((why, message)) = self.op(op, &mut log) {
                self.roll_back(log);
                return Err(Refused { why, op: i as u32, message });
            }
        }
        self.redos.clear();
        if self.undos.len() == HISTORY { self.undos.pop_front(); }
        self.undos.push_back(Step { id: tx.id.clone(), changes: log.changes });
        Ok(log.touched)
    }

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
        columns.sort_unstable_by_key(|c| c.0);
        Some(SheetInfo {
            name: p.name.clone(), headings: p.headings, data: p.data(), next_row: p.next_row, next_col: p.next_col,
            hidden: p.hidden.clone(), whens: p.whens.clone(), columns,
        })
    }
    /// `SheetInfo::data` alone, which changes with every cell typed below the others.
    pub fn data(&self, sheet: &str) -> Option<(u32, u32)> { self.page(sheet).map(Page::data) }
    /// C1 section 9. The caller knows how far to the right there is content.
    pub fn outline(&self, used_cols: &dyn Fn(&str) -> u32) -> Outline {
        let sheet = |p: &Page| {
            let mut columns: Vec<OutlineColumn> = p.columns.values().filter_map(|c| Some(OutlineColumn {
                at: p.cols.pos_of(c.id)?, id: c.id, name: c.name.clone(), px: c.px, rule: c.rule.clone(), total: c.total.clone(), keep: c.keep.clone(),
            })).filter(|c| c.name.is_some() || c.px.is_some() || c.rule.is_some() || c.total.is_some() || c.keep.is_some()).collect();
            columns.sort_unstable_by_key(|c| c.at);
            let (first, count) = p.data();
            let mut hidden: Vec<u32> = order::ids(&p.hidden).filter_map(|r| p.rows.pos_of(r)).collect();
            hidden.sort_unstable();
            let mut heights: Vec<RowHeight> = p.row_meta.values().filter_map(|r| Some(RowHeight { at: p.rows.pos_of(r.id)?, px: r.px? })).collect();
            heights.sort_unstable_by_key(|r| r.at);
            OutlineSheet {
                id: p.id.clone(), name: p.name.clone(), headings: p.headings, frozenRows: p.frozen_rows, frozenCols: p.frozen_cols,
                dataRows: first + count, shownRows: ROWS - hidden.len() as u32, nextRow: p.next_row, nextCol: p.next_col,
                hidden: runs_of(hidden), heights, usedRows: p.last_content_row().map_or(0, |r| r + 1), usedCols: used_cols(&p.id),
                columns, buttons: p.buttons.clone(),
            }
        };
        let mut looks: Vec<String> = self.looks.iter().map(|l| l.name.clone()).collect();
        looks.sort_by_cached_key(|n| (n.to_lowercase(), n.clone()));
        Outline {
            name: self.name.clone(), region: self.region.clone(), sheets: self.pages.iter().map(sheet).collect(), names: self.names(), looks,
            canUndo: !self.undos.is_empty(), canRedo: !self.redos.is_empty(),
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
    /// Every cell with content, by position: row, column.
    pub fn each_content(&self, sheet: &str, f: &mut dyn FnMut(u32, u32, &Content)) {
        let Some(p) = self.page(sheet) else { return };
        let mut lines: Vec<_> = p.cells.iter().filter_map(|(&r, line)| Some((p.rows.pos_of(r)?, line))).collect();
        let end = lines.iter().map(|l| l.0 as usize + 1).max().unwrap_or(0);
        if end < 4 * lines.len() {
            // Mostly without gaps, so each has its place, which is quicker than sorting.
            let mut places = vec![None; end];
            for (row, line) in lines { places[row as usize] = Some(line); }
            lines = places.into_iter().enumerate().filter_map(|(row, line)| Some((row as u32, line?))).collect();
        } else { lines.sort_unstable_by_key(|l| l.0); }
        let mut across = Vec::new();
        for (row, line) in lines {
            across.clear();
            across.extend(line.iter().filter_map(|(c, d)| Some((p.cols.pos_of(*c)?, d.content.as_ref()?))));
            across.sort_unstable_by_key(|c| c.0);
            for &(col, content) in &across { f(row, col, content); }
        }
    }
    pub fn row_id(&self, sheet: &str, row: u32) -> Option<RowId> { self.page(sheet).filter(|_| row < ROWS).map(|p| p.rows.id_at(row)) }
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
        names.sort_by_cached_key(|n| (n.name.to_lowercase(), n.name.clone()));
        names
    }
}

fn save_page(p: &Page) -> Sheet {
    let mut columns: Vec<(u32, &Column)> = p.columns.values().filter_map(|c| Some((p.cols.pos_of(c.id)?, c))).collect();
    columns.sort_unstable_by_key(|c| c.0);
    let mut rows: Vec<(u32, &Row)> = p.row_meta.values().filter_map(|r| Some((p.rows.pos_of(r.id)?, r))).collect();
    rows.sort_unstable_by_key(|r| r.0);
    let mut lines: Vec<_> = p.cells.iter().filter_map(|(&r, line)| Some((p.rows.pos_of(r)?, r, line))).collect();
    lines.sort_unstable_by_key(|l| l.0);
    let mut cells = Vec::new();
    for (_, row, line) in lines {
        let mut across: Vec<_> = line.iter().filter_map(|(c, d)| Some((p.cols.pos_of(*c)?, *c, d))).collect();
        across.sort_unstable_by_key(|c| c.0);
        cells.extend(across.into_iter().map(|(_, col, d)| Cell {
            row, col, content: d.content.clone(), style: d.style.as_deref().cloned(), last: None,
        }));
    }
    Sheet {
        id: p.id.clone(), name: p.name.clone(), rowOrder: p.rows.runs().to_vec(), colOrder: p.cols.runs().to_vec(),
        nextRow: p.next_row, nextCol: p.next_col, headings: p.headings, frozenRows: p.frozen_rows, frozenCols: p.frozen_cols,
        style: p.style.clone(), columns: columns.into_iter().map(|c| c.1.clone()).collect(),
        rows: rows.into_iter().map(|r| r.1.clone()).collect(), hidden: p.hidden.clone(), cells,
        whens: p.whens.clone(), buttons: p.buttons.clone(),
    }
}

pub struct SheetInfo {
    pub name: String, pub headings: u32, /** First data row and how many, C1 section 1. */ pub data: (u32, u32),
    pub next_row: u32, pub next_col: u32, pub hidden: Vec<Run>, pub whens: Vec<When>,
    /// Columns with a name, rule, total, checks or filter, by position.
    pub columns: Vec<(u32, Column)>,
}
