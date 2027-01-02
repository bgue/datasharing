//! One sheet as it is held: cells by row id, everything else beside them.
use super::order::Order;
use crate::c1::*;
use crate::maps::HashMap;
use std::collections::BTreeSet;

pub(super) const ROWS: u32 = 1_048_576;
pub(super) const COLS: u32 = 16_384;

pub(super) type ById<V> = HashMap<u32, V>;

#[derive(Clone, Debug, PartialEq)]
pub(super) struct Data { pub content: Option<Content>, pub style: Option<Box<Style>> }
impl Data {
    pub fn new(content: Option<Content>, style: Option<Style>) -> Option<Data> {
        (content.is_some() || style.is_some()).then(|| Data { content, style: style.map(Box::new) })
    }
}

/// The cells by id: for each column that has any, its rows in order, in blocks of 64 ids. A block is one list, so a full
/// column costs little more than what its cells hold.
#[derive(Default)]
pub(super) struct Cells { cols: Vec<(ColId, Vec<Block>)> }
struct Block { at: u32, cells: Vec<(RowId, Data)> }
/// How far `Cells::some` has come: column and block, by their places in the lists.
pub type Cursor = (usize, usize);

impl Cells {
    fn blocks(&self, col: ColId) -> &[Block] { self.cols.binary_search_by_key(&col, |c| c.0).map_or(&[], |i| &self.cols[i].1) }
    pub fn get(&self, row: RowId, col: ColId) -> Option<&Data> {
        let blocks = self.blocks(col);
        let cells = &blocks[blocks.binary_search_by_key(&(row / 64), |b| b.at).ok()?].cells;
        cells.binary_search_by_key(&row, |c| c.0).ok().map(|i| &cells[i].1)
    }
    pub fn put(&mut self, row: RowId, col: ColId, new: Option<Data>) -> Option<Data> {
        let c = match self.cols.binary_search_by_key(&col, |c| c.0) {
            Ok(c) => c,
            Err(c) => { new.as_ref()?; self.cols.insert(c, (col, vec![])); c }
        };
        let blocks = &mut self.cols[c].1;
        // A book's cells come in order, so the last block is often the one.
        let b = match blocks.last() {
            Some(last) if last.at < row / 64 => Err(blocks.len()),
            Some(last) if last.at == row / 64 => Ok(blocks.len() - 1),
            _ => blocks.binary_search_by_key(&(row / 64), |b| b.at),
        };
        let b = match b { Ok(b) => b, Err(b) => { new.as_ref()?; blocks.insert(b, Block { at: row / 64, cells: vec![] }); b } };
        let cells = &mut blocks[b].cells;
        let i = if cells.last().is_none_or(|l| l.0 < row) { Err(cells.len()) } else { cells.binary_search_by_key(&row, |c| c.0) };
        match (i, new) {
            (Ok(i), Some(data)) => Some(std::mem::replace(&mut cells[i].1, data)),
            (Err(i), Some(data)) => { cells.insert(i, (row, data)); None }
            (Err(_), None) => None,
            (Ok(i), None) => {
                let old = cells.remove(i).1;
                if cells.is_empty() { blocks.remove(b); }
                if blocks.is_empty() { self.cols.remove(c); }
                Some(old)
            }
        }
    }
    pub fn columns(&self) -> impl Iterator<Item = ColId> + '_ { self.cols.iter().map(|c| c.0) }
    /// The cells of a column with a row id from `from` on, but below `end`.
    pub fn column(&self, col: ColId, from: RowId, end: RowId) -> impl DoubleEndedIterator<Item = (RowId, &Data)> {
        let blocks = self.blocks(col);
        let (a, b) = (blocks.partition_point(|b| b.at < from / 64), blocks.partition_point(|b| b.at < end.div_ceil(64)));
        blocks[a..b.max(a)].iter().flat_map(|b| &b.cells).filter(move |c| c.0 >= from && c.0 < end).map(|c| (c.0, &c.1))
    }
    /// The cells of about 64 blocks from `at` on. False when there are no more.
    pub fn some(&self, at: &mut Cursor, f: &mut dyn FnMut(RowId, ColId, &Data)) -> bool {
        for _ in 0..64 {
            let Some((col, blocks)) = self.cols.get(at.0) else { return false };
            match blocks.get(at.1) {
                Some(b) => { for (row, data) in &b.cells { f(*row, *col, data) } at.1 += 1 }
                None => *at = (at.0 + 1, 0),
            }
        }
        true
    }
    pub fn each(&self, f: &mut dyn FnMut(RowId, ColId, &Data)) { let mut at = (0, 0); while self.some(&mut at, f) {} }
}

pub(super) struct Page {
    /// Stays with the sheet through renaming and reordering, for the undo history.
    pub key: u32,
    pub id: Id,
    pub name: String,
    pub rows: Order,
    pub cols: Order,
    pub next_row: u32,
    pub next_col: u32,
    pub headings: u32,
    pub frozen_rows: u32,
    pub frozen_cols: u32,
    /// Only scripts and the host change it.
    pub locked: bool,
    pub style: Option<Style>,
    pub columns: ById<Column>,
    pub row_meta: ById<Row>,
    pub hidden: Vec<Run>,
    /// Yes for the rows that the search shows.
    pub find: Option<Source>,
    pub cells: Cells,
    formulas: BTreeSet<u64>,
    pub whens: Vec<When>,
    pub buttons: Vec<Button>,
    // The last row with content, if known.
    last: std::cell::Cell<Option<Option<u32>>>,
}

pub(super) fn says_column(c: &Column) -> bool {
    c.name.is_some() || c.px.is_some() || c.style.is_some() || c.rule.is_some() || c.total.is_some() || c.checks.is_some() || c.keep.is_some() || c.beside.is_some()
}
pub(super) fn says_row(r: &Row) -> bool { r.px.is_some() || r.style.is_some() }
pub(super) fn bare_column(id: ColId) -> Column { Column { id, name: None, px: None, style: None, rule: None, total: None, checks: None, keep: None, beside: None } }
pub(super) fn bare_row(id: RowId) -> Row { Row { id, px: None, style: None } }

impl Page {
    pub fn new(key: u32, id: Id, name: String) -> Page {
        Page::with(key, id, name, Order::new(vec![Run { from: 0, count: ROWS }]), Order::new(vec![Run { from: 0, count: COLS }]))
    }
    pub fn with(key: u32, id: Id, name: String, rows: Order, cols: Order) -> Page {
        Page {
            key, id, name, rows, cols, next_row: ROWS, next_col: COLS, headings: 0, frozen_rows: 0, frozen_cols: 0, locked: false, style: None,
            columns: ById::default(), row_meta: ById::default(), hidden: Vec::new(), find: None, cells: Cells::default(), formulas: BTreeSet::new(),
            whens: Vec::new(), buttons: Vec::new(), last: std::cell::Cell::new(None),
        }
    }
    pub fn cell(&self, row: RowId, col: ColId) -> Option<&Data> { self.cells.get(row, col) }
    /// The cells that hold a formula, by row and then by column.
    pub fn formulas(&self) -> impl Iterator<Item = (RowId, ColId)> + '_ { self.formulas.iter().map(|&n| ((n >> 32) as u32, n as u32)) }
    /// Stores or removes a cell and returns what was there.
    pub fn put(&mut self, row: RowId, col: ColId, new: Option<Data>) -> Option<Data> {
        let is_formula = |d: &Option<Data>| matches!(d.as_ref().and_then(|d| d.content.as_ref()), Some(Content::Formula { .. }));
        let formula = is_formula(&new);
        let fills = new.as_ref().is_some_and(|d| d.content.is_some());
        let old = self.cells.put(row, col, new);
        let both = u64::from(row) << 32 | u64::from(col);
        if formula { self.formulas.insert(both); } else if is_formula(&old) { self.formulas.remove(&both); }
        let filled = old.as_ref().is_some_and(|d| d.content.is_some());
        if let Some(known) = self.last.get() {
            if fills && !filled {
                self.last.set(Some(known.max(self.rows.pos_of(row))));
            } else if filled && !fills && known.is_some() && self.rows.pos_of(row) == known && !self.row_has_content(row) {
                self.last.set(self.nearby_last(known.unwrap_or(0)).map(Some));
            }
        }
        old
    }
    fn row_has_content(&self, row: RowId) -> bool { self.cells.columns().any(|c| self.cells.get(row, c).is_some_and(|d| d.content.is_some())) }
    // Usually the row just above, which saves looking at every row again.
    fn nearby_last(&self, below: u32) -> Option<u32> {
        (below.saturating_sub(64)..below).rev().find(|&p| self.row_has_content(self.rows.id_at(p)))
    }
    pub fn forget_last(&mut self) { self.last.set(None); }
    pub fn last_content_row(&self) -> Option<u32> {
        if let Some(known) = self.last.get() { return known; }
        let runs = self.rows.runs();
        let mut found = None;
        if runs.len() <= 64 {
            // Within a run, a later row has a larger id, so its last cells tell.
            let mut end = ROWS;
            for r in runs.iter().rev() {
                end -= r.count;
                let last = |c| self.cells.column(c, r.from, r.from + r.count).rev().find(|c| c.1.content.is_some()).map(|c| c.0);
                if let Some(id) = self.cells.columns().filter_map(last).max() { found = Some(end + (id - r.from)); break; }
            }
        } else {
            self.cells.each(&mut |r, _, d| if d.content.is_some() { found = found.max(self.rows.pos_of(r)) });
        }
        self.last.set(Some(found));
        found
    }
    /// Whether any of its cells is open to people while the sheet is locked.
    pub fn has_open(&self) -> bool {
        let yes = |s: Option<&Style>| s.is_some_and(|s| s.locked == Some(Some(false)));
        if yes(self.style.as_ref()) || self.columns.values().any(|c| yes(c.style.as_ref())) || self.row_meta.values().any(|r| yes(r.style.as_ref())) { return true }
        let (mut at, mut found) = ((0, 0), false);
        while !found && self.cells.some(&mut at, &mut |_, _, d| found |= yes(d.style.as_deref())) {}
        found
    }
    /// First data row and how many.
    pub fn data(&self) -> (u32, u32) {
        match self.last_content_row() {
            Some(last) if last >= self.headings => (self.headings, last - self.headings + 1),
            _ => (self.headings, 0),
        }
    }
    pub fn has_rule(&self, col: ColId) -> bool { self.columns.get(&col).is_some_and(|c| c.rule.is_some()) }
    /// The stored cells within a block of positions, as ids.
    pub fn cells_in(&self, row: u32, rows: u32, col: u32, cols: u32) -> Vec<(RowId, ColId)> {
        let runs = self.rows.slice(row, rows);
        let mut out = Vec::new();
        for c in self.cells.columns() {
            if !self.cols.pos_of(c).is_some_and(|p| p >= col && p - col < cols) { continue; }
            for r in &runs { out.extend(self.cells.column(c, r.from, r.from + r.count).map(|x| (x.0, c))); }
        }
        out
    }
}
