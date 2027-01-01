//! The only ways the book changes. Each change holds "the other value": making it swaps that with what is there, so
//! making it again puts things back. Undo and redo are nothing but that, and hold only what was touched.
use super::sheet::{Data, Page};
use super::{Live, Touched};
use crate::c1::*;

pub(super) enum Change {
    Cell { page: u32, row: RowId, col: ColId, other: Option<Data> },
    Row { page: u32, row: RowId, other: Option<Box<Row>> },
    Column { page: u32, col: ColId, other: Option<Box<Column>> },
    /// `len` positions from `at` swap places with `other`.
    Splice { page: u32, rows: bool, at: u32, len: u32, other: Vec<Run> },
    Hidden { page: u32, other: Vec<Run> },
    Find { page: u32, other: Option<Source> },
    SheetName { page: u32, other: String },
    Headings { page: u32, other: u32 },
    Freeze { page: u32, rows: u32, cols: u32 },
    Lock { page: u32, other: bool },
    SheetStyle { page: u32, other: Option<Box<Style>> },
    Whens { page: u32, other: Vec<When> },
    Buttons { page: u32, other: Vec<Button> },
    /// A sheet taken out of the book, or waiting to go back in.
    Page { at: usize, other: Option<Box<Page>> },
    Reorder { from: usize, to: usize },
    Names(Vec<NamedRange>),
    Looks(Vec<NamedStyle>),
    Script { at: usize, other: Option<Box<Script>> },
    BookName(String),
    Region(String),
}

impl Live {
    fn page_by_key(&mut self, key: u32) -> &mut Page {
        // Changes are only made back in the reverse of the order they happened, so the sheet is there.
        self.pages.iter_mut().find(|p| p.key == key).expect("the history names a sheet that is in the book")
    }
    pub(super) fn swap(&mut self, change: &mut Change, touched: &mut Touched) {
        match change {
            Change::Cell { page, row, col, other } => {
                let p = self.page_by_key(*page);
                let new = other.take();
                let (content, style) = {
                    let old = p.cell(*row, *col);
                    let content = old.and_then(|d| d.content.as_ref()) != new.as_ref().and_then(|d| d.content.as_ref());
                    (content, old.and_then(|d| d.style.as_ref()) != new.as_ref().and_then(|d| d.style.as_ref()))
                };
                if content { touched.cells.push((p.id.clone(), *row, *col)); }
                touched.looks |= style;
                *other = p.put(*row, *col, new);
            }
            Change::Row { page, row, other } => {
                let p = self.page_by_key(*page);
                let new = other.take();
                let old = match new { Some(r) => p.row_meta.insert(*row, *r), None => p.row_meta.remove(row) };
                *other = old.map(Box::new);
                touched.looks = true;
            }
            Change::Column { page, col, other } => {
                let p = self.page_by_key(*page);
                let new = other.take();
                {
                    let (a, b) = (p.columns.get(col), new.as_deref());
                    touched.meaning |= a.and_then(|c| c.name.as_ref()) != b.and_then(|c| c.name.as_ref())
                        || a.and_then(|c| c.rule.as_ref()) != b.and_then(|c| c.rule.as_ref())
                        || a.and_then(|c| c.total.as_ref()) != b.and_then(|c| c.total.as_ref());
                }
                let old = match new { Some(c) => p.columns.insert(*col, *c), None => p.columns.remove(col) };
                *other = old.map(Box::new);
                touched.looks = true;
            }
            Change::Splice { page, rows, at, len, other } => {
                let p = self.page_by_key(*page);
                let new_len = super::order::length(other) as u32;
                let order = if *rows { &mut p.rows } else { &mut p.cols };
                *other = order.splice(*at, *len, other);
                *len = new_len;
                p.forget_last();
                touched.meaning = true;
            }
            Change::Hidden { page, other } => {
                std::mem::swap(&mut self.page_by_key(*page).hidden, other);
                touched.looks = true;
            }
            Change::Find { page, other } => { std::mem::swap(&mut self.page_by_key(*page).find, other); touched.looks = true }
            Change::SheetName { page, other } => {
                std::mem::swap(&mut self.page_by_key(*page).name, other);
                touched.meaning = true;
            }
            Change::Headings { page, other } => {
                std::mem::swap(&mut self.page_by_key(*page).headings, other);
                touched.meaning = true;
            }
            Change::Freeze { page, rows, cols } => {
                let p = self.page_by_key(*page);
                std::mem::swap(&mut p.frozen_rows, rows);
                std::mem::swap(&mut p.frozen_cols, cols);
                touched.looks = true;
            }
            Change::Lock { page, other } => { std::mem::swap(&mut self.page_by_key(*page).locked, other); touched.looks = true }
            Change::SheetStyle { page, other } => {
                let p = self.page_by_key(*page);
                let old = p.style.take();
                p.style = other.take().map(|s| *s);
                *other = old.map(Box::new);
                touched.looks = true;
            }
            Change::Whens { page, other } => {
                std::mem::swap(&mut self.page_by_key(*page).whens, other);
                touched.looks = true;
            }
            Change::Buttons { page, other } => std::mem::swap(&mut self.page_by_key(*page).buttons, other),
            Change::Page { at, other } => {
                match other.take() {
                    Some(p) => self.pages.insert(*at, *p),
                    None => *other = Some(Box::new(self.pages.remove(*at))),
                }
                touched.meaning = true;
            }
            Change::Reorder { from, to } => {
                let p = self.pages.remove(*from);
                self.pages.insert(*to, p);
                std::mem::swap(from, to);
                touched.meaning = true;
            }
            Change::Names(other) => {
                std::mem::swap(&mut self.names, other);
                touched.meaning = true;
            }
            Change::Looks(other) => {
                std::mem::swap(&mut self.looks, other);
                touched.looks = true;
            }
            Change::Script { at, other } => {
                let new = other.take();
                // Replacing keeps the place; adding and removing shift those after it.
                *other = match new {
                    Some(s) if self.scripts.get(*at).is_some_and(|old| old.id == s.id) => Some(Box::new(std::mem::replace(&mut self.scripts[*at], *s))),
                    Some(s) => { self.scripts.insert(*at, *s); None }
                    None => Some(Box::new(self.scripts.remove(*at))),
                };
            }
            Change::BookName(other) => std::mem::swap(&mut self.name, other),
            Change::Region(other) => {
                std::mem::swap(&mut self.region, other);
                touched.meaning = true;
                touched.looks = true;
            }
        }
    }
}
