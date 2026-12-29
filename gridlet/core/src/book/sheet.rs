//! One sheet as it is held: cells by row id, everything else beside them.
use super::order::{ids, Order};
use crate::c1::*;
use std::collections::{BTreeSet, HashMap};
use std::hash::{BuildHasherDefault, Hasher};

pub(super) const ROWS: u32 = 1_048_576;
pub(super) const COLS: u32 = 16_384;

/// Ids are small and ours, so a multiplication spreads them well enough and costs far less than the usual hasher.
#[derive(Default)]
pub(super) struct IdHasher(u64);
impl Hasher for IdHasher {
    fn finish(&self) -> u64 { self.0 ^ (self.0 >> 32) }
    fn write(&mut self, bytes: &[u8]) { for &b in bytes { self.write_u32(u32::from(b)); } }
    fn write_u32(&mut self, n: u32) { self.0 = (self.0.rotate_left(5) ^ u64::from(n)).wrapping_mul(0x9E37_79B9_7F4A_7C15); }
}
pub(super) type ById<V> = HashMap<u32, V, BuildHasherDefault<IdHasher>>;

#[derive(Clone, Debug, PartialEq)]
pub(super) struct Data { pub content: Option<Content>, pub style: Option<Box<Style>> }
impl Data {
    pub fn new(content: Option<Content>, style: Option<Style>) -> Option<Data> {
        (content.is_some() || style.is_some()).then(|| Data { content, style: style.map(Box::new) })
    }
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
    pub style: Option<Style>,
    pub columns: ById<Column>,
    pub row_meta: ById<Row>,
    pub hidden: Vec<Run>,
    /// By row id, each row in order of column id.
    pub cells: ById<Vec<(ColId, Data)>>,
    pub formulas: BTreeSet<(RowId, ColId)>,
    pub whens: Vec<When>,
    pub buttons: Vec<Button>,
    // The last row with content, if known.
    last: std::cell::Cell<Option<Option<u32>>>,
}

pub(super) fn says_column(c: &Column) -> bool {
    c.name.is_some() || c.px.is_some() || c.style.is_some() || c.rule.is_some() || c.total.is_some() || c.checks.is_some() || c.keep.is_some()
}
pub(super) fn says_row(r: &Row) -> bool { r.px.is_some() || r.style.is_some() }
pub(super) fn bare_column(id: ColId) -> Column { Column { id, name: None, px: None, style: None, rule: None, total: None, checks: None, keep: None } }
pub(super) fn bare_row(id: RowId) -> Row { Row { id, px: None, style: None } }

impl Page {
    pub fn new(key: u32, id: Id, name: String) -> Page {
        Page::with(key, id, name, Order::new(vec![Run { from: 0, count: ROWS }]), Order::new(vec![Run { from: 0, count: COLS }]))
    }
    pub fn with(key: u32, id: Id, name: String, rows: Order, cols: Order) -> Page {
        Page {
            key, id, name, rows, cols, next_row: ROWS, next_col: COLS, headings: 0, frozen_rows: 0, frozen_cols: 0, style: None,
            columns: ById::default(), row_meta: ById::default(), hidden: Vec::new(), cells: ById::default(), formulas: BTreeSet::new(),
            whens: Vec::new(), buttons: Vec::new(), last: std::cell::Cell::new(None),
        }
    }
    pub fn cell(&self, row: RowId, col: ColId) -> Option<&Data> {
        let line = self.cells.get(&row)?;
        line.binary_search_by_key(&col, |c| c.0).ok().map(|i| &line[i].1)
    }
    /// Stores or removes a cell and returns what was there.
    pub fn put(&mut self, row: RowId, col: ColId, new: Option<Data>) -> Option<Data> {
        let formula = matches!(new.as_ref().and_then(|d| d.content.as_ref()), Some(Content::Formula { .. }));
        let fills = new.as_ref().is_some_and(|d| d.content.is_some());
        let old = match new {
            Some(data) => {
                let line = self.cells.entry(row).or_default();
                match line.binary_search_by_key(&col, |c| c.0) {
                    Ok(i) => Some(std::mem::replace(&mut line[i].1, data)),
                    Err(i) => {
                        line.reserve_exact(usize::from(line.is_empty()));
                        line.insert(i, (col, data));
                        None
                    }
                }
            }
            None => match self.cells.get_mut(&row) {
                Some(line) => {
                    let found = line.binary_search_by_key(&col, |c| c.0).ok().map(|i| line.remove(i).1);
                    if line.is_empty() { self.cells.remove(&row); }
                    found
                }
                None => None,
            },
        };
        if formula { self.formulas.insert((row, col)); } else { self.formulas.remove(&(row, col)); }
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
    fn row_has_content(&self, row: RowId) -> bool { self.cells.get(&row).is_some_and(|l| l.iter().any(|c| c.1.content.is_some())) }
    // Usually the row just above, which saves looking at every row again.
    fn nearby_last(&self, below: u32) -> Option<u32> {
        (below.saturating_sub(64)..below).rev().find(|&p| self.row_has_content(self.rows.id_at(p)))
    }
    pub fn forget_last(&mut self) { self.last.set(None); }
    pub fn last_content_row(&self) -> Option<u32> {
        if let Some(known) = self.last.get() { return known; }
        let found = self.cells.iter().filter(|(_, l)| l.iter().any(|c| c.1.content.is_some())).filter_map(|(&r, _)| self.rows.pos_of(r)).max();
        self.last.set(Some(found));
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
    /// The stored cells within a block of positions, as ids. Looks at whichever is fewer: the block's rows or all rows.
    pub fn cells_in(&self, row: u32, rows: u32, col: u32, cols: u32) -> Vec<(RowId, ColId)> {
        let inside = |c: ColId| cols == COLS || self.cols.pos_of(c).is_some_and(|p| p >= col && p - col < cols);
        let mut out = Vec::new();
        let mut take = |r: RowId, line: &[(ColId, Data)]| out.extend(line.iter().filter(|c| inside(c.0)).map(|c| (r, c.0)));
        if (rows as usize) < self.cells.len() {
            for r in ids(&self.rows.slice(row, rows)) {
                if let Some(line) = self.cells.get(&r) { take(r, line); }
            }
        } else {
            for (&r, line) in &self.cells {
                if rows == ROWS || self.rows.pos_of(r).is_some_and(|p| p >= row && p - row < rows) { take(r, line); }
            }
        }
        out
    }
}
