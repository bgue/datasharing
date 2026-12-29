//! From a saved book to the held one. A book that contradicts itself is turned away; what merely says nothing is dropped.
use super::order::{length, Order};
use super::sheet::{says_column, says_row, Data, Page, COLS, ROWS};
use super::{style, Filled, Live};
use crate::c1::*;
use std::collections::{HashSet, VecDeque};

fn order(runs: Vec<Run>, size: u32, next: &mut u32) -> Result<Order, String> {
    let mut sorted: Vec<(u64, u64)> = runs.iter().map(|r| (u64::from(r.from), u64::from(r.from) + u64::from(r.count))).collect();
    sorted.sort_unstable();
    if length(&runs) != u64::from(size) || sorted.windows(2).any(|w| w[0].1 > w[1].0) {
        return Err("the order of rows or columns isn't complete".into());
    }
    let top = sorted.last().map_or(0, |r| r.1);
    *next = (*next).max(u32::try_from(top).map_err(|_| "an id is too big")?);
    Ok(Order::new(runs))
}
fn cleaned(s: Option<Style>) -> Option<Style> { s.map(|s| style::clean(&s)).filter(|s| !style::is_empty(s)) }

/// `apart` holds each sheet's cells if they were read by themselves; the book then has none.
pub(super) fn load(book: Book, apart: Vec<Vec<Filled>>) -> Result<Live, String> {
    let mut apart = apart.into_iter();
    let mut pages = Vec::new();
    let mut used_ids = HashSet::new();
    for (key, s) in book.sheets.into_iter().enumerate() {
        if !used_ids.insert(s.id.clone()) { return Err(format!("two sheets have the id {}", s.id)); }
        let (mut next_row, mut next_col) = (s.nextRow, s.nextCol);
        let rows = order(s.rowOrder, ROWS, &mut next_row)?;
        let cols = order(s.colOrder, COLS, &mut next_col)?;
        let mut p = Page::with(key as u32, s.id, s.name, rows, cols);
        (p.next_row, p.next_col) = (next_row, next_col);
        (p.headings, p.frozen_rows, p.frozen_cols) = (s.headings, s.frozenRows, s.frozenCols);
        p.style = cleaned(s.style);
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
        let apart = apart.next().unwrap_or_default();
        // Room for each row, so that the table needn't grow over and over: a big book's cells come in order.
        let ends = apart.last().map(|c| c.row).max(s.cells.last().map(|c| c.row)).map_or(0, |r| r as usize + 1);
        p.cells.reserve(ends.min(apart.len() + s.cells.len()));
        let cells = apart.into_iter().chain(s.cells.into_iter().map(|c| Filled { row: c.row, col: c.col, content: c.content, style: c.style.map(Box::new) }));
        for c in cells {
            if p.rows.pos_of(c.row).is_none() || p.cols.pos_of(c.col).is_none() { return Err("a cell is off the sheet".into()); }
            let ruled = p.has_rule(c.col);
            let content = c.content.filter(|v| ruled || !matches!(v, Content::Blank {}));
            if let Some(data) = Data::new(content, cleaned(c.style.map(|s| *s))) { p.put(c.row, c.col, Some(data)); }
        }
        let mut hidden: Vec<u32> = Vec::new();
        for r in &s.hidden {
            if u64::from(r.from) + u64::from(r.count) > u64::from(next_row) { return Err("a hidden row doesn't exist".into()); }
            hidden.extend(r.from..r.from + r.count);
        }
        hidden.sort_unstable();
        hidden.dedup();
        p.hidden = super::runs_of(hidden);
        for mut w in s.whens {
            if w.at.sheet != p.id { return Err(format!("the conditional style {} is on another sheet than its cells", w.id)); }
            w.style = style::clean(&w.style);
            p.whens.push(w);
        }
        p.buttons = s.buttons;
        pages.push(p);
    }
    let mut looks = book.looks;
    for l in &mut looks { l.style = style::clean(&l.style); }
    Ok(Live {
        name: book.name, region: book.region, next_key: pages.len() as u32, pages, names: book.names, looks,
        scripts: book.scripts, ext: book.ext, used_ids, undos: VecDeque::new(), redos: Vec::new(),
    })
}
