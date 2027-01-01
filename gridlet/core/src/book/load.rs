//! From a saved book to the held one. A book that contradicts itself is turned away; what merely says nothing is dropped.
use super::order::{length, Order};
use super::sheet::{says_column, says_row, Data, Page, COLS, ROWS};
use super::{style, Filled, Live};
use crate::c1::*;
use crate::maps::HashSet;
use std::collections::VecDeque;
use std::vec::IntoIter;

fn order(runs: Vec<Run>, size: u32, next: &mut u32) -> Result<Order, String> {
    let mut sorted: Vec<(u64, u64)> = runs.iter().map(|r| (u64::from(r.from), u64::from(r.from) + u64::from(r.count))).collect();
    // Both fit in 32 bits, and an empty run goes before others from the same id.
    crate::sort::by_number(&mut sorted, |r| r.0 << 32 | r.1 - r.0);
    if length(&runs) != u64::from(size) || sorted.windows(2).any(|w| w[0].1 > w[1].0) {
        return Err("the order of rows or columns isn't complete".into());
    }
    let top = sorted.last().map_or(0, |r| r.1);
    *next = (*next).max(u32::try_from(top).map_err(|_| "an id is too big")?);
    Ok(Order::new(runs))
}
fn cleaned(s: Option<Style>) -> Option<Style> { s.map(|s| style::clean(&s)).filter(|s| !style::is_empty(s)) }

/// A book on its way, a few thousand cells at a time.
pub struct Loading {
    live: Live,
    sheets: IntoIter<Sheet>,
    /// Each sheet's cells if they were read by themselves; the book then has none.
    apart: IntoIter<Vec<Vec<Filled>>>,
    /// The sheet at hand, what is still to be done to it, and its cells.
    page: Option<(Page, Vec<Run>, Vec<When>, IntoIter<Vec<Filled>>)>,
}
impl Loading {
    pub fn new(book: Book, apart: Vec<Vec<Vec<Filled>>>) -> Loading {
        let mut looks = book.looks;
        for l in &mut looks { l.style = style::clean(&l.style); }
        Loading {
            live: Live {
                name: book.name, region: book.region, next_key: 0, pages: Vec::new(), names: book.names, looks,
                scripts: book.scripts, ext: book.ext, used_ids: HashSet::default(), undos: VecDeque::new(), redos: Vec::new(),
            },
            sheets: book.sheets.into_iter(), apart: apart.into_iter(), page: None,
        }
    }
    /// The book, when `step` has said that it is done.
    pub fn live(self) -> Live { self.live }
    /// Does a part of the work. True when there is no more.
    pub fn step(&mut self) -> Result<bool, String> {
        let Some((p, _, _, cells)) = &mut self.page else {
            let Some(s) = self.sheets.next() else { return Ok(true) };
            self.page = Some(self.begin(s)?);
            return Ok(false);
        };
        if let Some(piece) = cells.next() {
            for c in piece {
                if p.rows.pos_of(c.row).is_none() || p.cols.pos_of(c.col).is_none() { return Err("a cell is off the sheet".into()); }
                let content = c.content.filter(|v| !matches!(v, Content::Blank {}) || p.has_rule(c.col));
                if let Some(data) = Data::new(content, cleaned(c.style.map(|s| *s))) { p.put(c.row, c.col, Some(data)); }
            }
            return Ok(false);
        }
        if let Some((p, hidden, whens, _)) = self.page.take() { self.end(p, hidden, whens)? }
        Ok(false)
    }
    /// All but the cells and what is checked after them.
    fn begin(&mut self, s: Sheet) -> Result<(Page, Vec<Run>, Vec<When>, IntoIter<Vec<Filled>>), String> {
        if !self.live.used_ids.insert(s.id.clone()) { return Err(format!("two sheets have the id {}", s.id)); }
        let (mut next_row, mut next_col) = (s.nextRow, s.nextCol);
        let rows = order(s.rowOrder, ROWS, &mut next_row)?;
        let cols = order(s.colOrder, COLS, &mut next_col)?;
        let mut p = Page::with(self.live.next_key, s.id, s.name, rows, cols);
        self.live.next_key += 1;
        (p.next_row, p.next_col) = (next_row, next_col);
        (p.headings, p.frozen_rows, p.frozen_cols) = (s.headings, s.frozenRows, s.frozenCols);
        p.locked = s.locked == Some(true);
        p.find = s.find;
        p.style = cleaned(s.style);
        p.buttons = s.buttons;
        for mut c in s.columns {
            if p.cols.pos_of(c.id).is_none() { return Err(format!("there is no column {}", c.id)); }
            c.style = cleaned(c.style);
            if c.checks.as_ref().is_some_and(Vec::is_empty) { c.checks = None; }
            if says_column(&c) { p.columns.insert(c.id, c); }
        }
        for mut r in s.rows {
            if p.rows.pos_of(r.id).is_none() { return Err(format!("there is no row {}", r.id)); }
            r.style = cleaned(r.style);
            if says_row(&r) { p.row_meta.insert(r.id, r); }
        }
        let mut cells = self.apart.next().unwrap_or_default();
        cells.push(s.cells.into_iter().map(|c| Filled { row: c.row, col: c.col, content: c.content, style: c.style.map(Box::new) }).collect());
        Ok((p, s.hidden, s.whens, cells.into_iter()))
    }
    fn end(&mut self, mut p: Page, runs: Vec<Run>, whens: Vec<When>) -> Result<(), String> {
        let mut hidden: Vec<u32> = Vec::new();
        for r in &runs {
            if u64::from(r.from) + u64::from(r.count) > u64::from(p.next_row) { return Err("a hidden row doesn't exist".into()); }
            hidden.extend(r.from..r.from + r.count);
        }
        crate::sort::numbers(&mut hidden);
        hidden.dedup();
        p.hidden = super::runs_of(hidden);
        for mut w in whens {
            if w.at.sheet != p.id { return Err(format!("the conditional style {} is on another sheet than its cells", w.id)); }
            w.style = style::clean(&w.style);
            p.whens.push(w);
        }
        self.live.pages.push(p);
        Ok(())
    }
}
