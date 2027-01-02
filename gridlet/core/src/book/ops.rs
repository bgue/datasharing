//! What each operation does, C1 section 4. Checks come first and in the contract's order; every change goes through
//! `Live::go`, which remembers it.
use super::change::Change;
use super::order::{ids, length, runs_of};
use super::sheet::{bare_column, bare_row, says_column, says_row, Data, Page, COLS, ROWS};
use super::{refs, style, words, Live, Refused, Touched};
use crate::c1::*;
use crate::patter::{Change as Edit, Place};
use crate::pattern::Pattern;

/// Why something can't be done. The sentence for it is only looked up at the end.
#[derive(Clone, Copy)]
pub(super) struct No { why: Refusal, /** For a bad name: it reads as a cell. */ cellish: bool }
impl No {
    pub fn at(self, op: u32) -> Refused {
        Refused { why: self.why, op, message: if self.cellish { words::LOOKS_LIKE_A_CELL } else { words::sentence(self.why) }.into() }
    }
}
pub(super) type R<T> = Result<T, No>;
pub(super) fn no<T>(why: Refusal) -> R<T> { Err(refusal(why)) }
pub(super) fn refusal(why: Refusal) -> No { No { why, cellish: false } }
pub(super) fn check(ok: bool, why: Refusal) -> R<()> { if ok { Ok(()) } else { no(why) } }

/// The most cells one operation may touch.
pub(super) const MANY: u64 = 1_000_000;
const TEXT_LIMIT: usize = 32_767;
const FORMULA_LIMIT: usize = 8_192;
const SCRIPT_LIMIT: usize = 1_000_000;
const REGIONS: [&str; 13] = ["en-US", "en-GB", "en-AU", "en-CA", "ja-JP", "de-DE", "es-ES", "it-IT", "pt-BR", "nl-NL", "fr-FR", "pl-PL", "sv-SE"];

/// What one transaction has done so far.
#[derive(Default)]
pub(super) struct Log {
    pub changes: Vec<Change>,
    pub touched: Touched,
    /// Sheet, whether rows, and the next id before: put back only if the transaction is refused.
    pub nexts: Vec<(u32, bool, u32)>,
    pub new_ids: Vec<Id>,
}

/// A range that has been found to be on the sheet.
#[derive(Clone, Copy)]
pub(super) struct Area { pub page: usize, pub row: u32, pub rows: u32, pub col: u32, pub cols: u32, pub all_rows: bool, pub all_cols: bool }
impl Area {
    pub fn size(&self) -> u64 { u64::from(self.rows) * u64::from(self.cols) }
    pub fn holds(&self, row: u32, col: u32) -> bool {
        row >= self.row && row - self.row < self.rows && col >= self.col && col - self.col < self.cols
    }
    /// Whether all of another range on the same sheet is inside.
    fn covers(&self, r: &Range) -> bool {
        let (rows, cols) = (r.rows.unwrap_or(ROWS), r.cols.unwrap_or(COLS));
        self.holds(r.row, r.col) && self.holds(r.row + rows - 1, r.col + cols - 1)
    }
}

// Where a formula is kept.
enum Spot<'a> { Cell(u32, u32), Column, When(&'a When) }

fn utf16(s: &str, limit: usize) -> bool { s.len() <= limit || s.encode_utf16().count() <= limit }
fn check_source(s: &Source) -> R<()> { check(utf16(&s.text, FORMULA_LIMIT), Refusal::Limit) }
fn check_length(c: &Content) -> R<()> {
    match c {
        Content::Text { v } => check(utf16(v, TEXT_LIMIT), Refusal::Limit),
        Content::Formula { src } => check_source(src),
        _ => Ok(()),
    }
}
fn finite(c: &Content) -> bool { !matches!(c, Content::Number { v } | Content::Date { v } if !v.is_finite()) }
fn contents(c: &Condition) -> Vec<&Content> {
    match c {
        Condition::OneOf { values } => values.iter().collect(),
        Condition::Equal { to } | Condition::NotEqual { to } => vec![to],
        Condition::More { than } | Condition::Less { than } | Condition::AtLeast { than } | Condition::AtMost { than } => vec![than],
        Condition::Between { low, high } => vec![low, high],
        _ => Vec::new(),
    }
}
fn check_condition_length(c: &Condition) -> R<()> {
    if let Condition::Formula { src } = c { check_source(src)?; }
    contents(c).into_iter().try_for_each(check_length)
}
fn sources(c: &mut Condition) -> Vec<&mut Source> {
    fn of(c: &mut Content) -> Option<&mut Source> { match c { Content::Formula { src } => Some(src), _ => None } }
    match c {
        Condition::Formula { src } => vec![src],
        Condition::OneOf { values } => values.iter_mut().filter_map(of).collect(),
        Condition::Equal { to } | Condition::NotEqual { to } => of(to).into_iter().collect(),
        Condition::More { than } | Condition::Less { than } | Condition::AtLeast { than } | Condition::AtMost { than } => of(than).into_iter().collect(),
        Condition::Between { low, high } => of(low).into_iter().chain(of(high)).collect(),
        _ => Vec::new(),
    }
}
/// The formula of a check that has one.
fn asked(c: &mut Check) -> Option<&mut Source> { match c { Check::Needed { when: Some(s) } | Check::Show { when: s } | Check::Change { when: s } => Some(s), _ => None } }
/// The rule every name keeps. It is all a sheet's name or a named style's has to keep.
fn plain_name(n: &str) -> bool {
    !n.is_empty() && n.chars().count() <= 100 && !n.contains(['[', ']', '"', '!', '\'', '\n', '\r']) && n.trim() == n
}
fn check_word(n: &str) -> R<()> {
    if refs::good_name(n) { return Ok(()); }
    let cellish = plain_name(n) && n.chars().next().is_some_and(|c| c.is_ascii_alphabetic()) && n.ends_with(|c: char| c.is_ascii_digit());
    Err(No { why: Refusal::BadName, cellish })
}
fn chosen_id(id: &str) -> bool { !id.is_empty() && id.len() <= 40 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') }
fn same(a: &str, b: &str) -> bool { a.to_lowercase() == b.to_lowercase() }

/// A stored range after rows or columns come or go. None when nothing is left of it.
fn shifted(r: &Range, rows: bool, delete: bool, at: u32, count: u32) -> Option<Range> {
    let (start, len, max) = if rows { (r.row, r.rows, ROWS) } else { (r.col, r.cols, COLS) };
    let Some(len) = len else { return Some(r.clone()) };
    let (mut a, mut b) = (start, start + len - 1);
    if delete {
        let q = at + count - 1;
        if a >= at && b <= q { return None; }
        a = if a < at { a } else if a > q { a - count } else { at };
        b = if b < at { b } else if b > q { b - count } else { at - 1 };
    } else {
        if at <= a { a += count; b += count; } else if at <= b { b += count; }
        if a >= max { return None; }
        b = b.min(max - 1);
    }
    let mut out = r.clone();
    if rows { (out.row, out.rows) = (a, Some(b - a + 1)); } else { (out.col, out.cols) = (a, Some(b - a + 1)); }
    Some(out)
}

impl Live {
    pub(super) fn go(&mut self, mut change: Change, log: &mut Log) {
        self.swap(&mut change, &mut log.touched);
        log.changes.push(change);
    }
    pub(super) fn index(&self, sheet: &str) -> R<usize> { self.pages.iter().position(|p| p.id == sheet).ok_or(refusal(Refusal::Unknown)) }
    fn column(&self, sheet: &str, col: ColId) -> R<usize> {
        let i = self.index(sheet)?;
        check(self.pages[i].cols.pos_of(col).is_some(), Refusal::Unknown)?;
        Ok(i)
    }
    pub(super) fn area(&self, r: &Range) -> R<Area> {
        let page = self.index(&r.sheet)?;
        let side = |at: u32, n: Option<u32>, max: u32| match n {
            None => check(at == 0, Refusal::BadRange).map(|()| (0, max, true)),
            Some(n) => check(n >= 1 && u64::from(at) + u64::from(n) <= u64::from(max), Refusal::BadRange).map(|()| (at, n, false)),
        };
        let (row, rows, all_rows) = side(r.row, r.rows, ROWS)?;
        let (col, cols, all_cols) = side(r.col, r.cols, COLS)?;
        Ok(Area { page, row, rows, col, cols, all_rows, all_cols })
    }

    fn set_cell(&mut self, page: usize, row: RowId, col: ColId, new: Option<Data>, log: &mut Log) {
        let p = &self.pages[page];
        if p.cell(row, col) != new.as_ref() { self.go(Change::Cell { page: p.key, row, col, other: new }, log); }
    }
    fn set_column(&mut self, page: usize, col: ColId, edit: impl FnOnce(&mut Column), log: &mut Log) {
        let p = &self.pages[page];
        let old = p.columns.get(&col);
        let mut new = old.cloned().unwrap_or_else(|| bare_column(col));
        edit(&mut new);
        let new = says_column(&new).then_some(new);
        if old != new.as_ref() { self.go(Change::Column { page: p.key, col, other: new.map(Box::new) }, log); }
    }
    fn set_row(&mut self, page: usize, row: RowId, edit: impl FnOnce(&mut Row), log: &mut Log) {
        let p = &self.pages[page];
        let old = p.row_meta.get(&row);
        let mut new = old.cloned().unwrap_or_else(|| bare_row(row));
        edit(&mut new);
        let new = says_row(&new).then_some(new);
        if old != new.as_ref() { self.go(Change::Row { page: p.key, row, other: new.map(Box::new) }, log); }
    }
    fn set_hidden(&mut self, page: usize, hidden: Vec<Run>, log: &mut Log) {
        let p = &self.pages[page];
        if p.hidden != hidden { self.go(Change::Hidden { page: p.key, other: hidden }, log); }
    }
    fn set_names(&mut self, names: Vec<NamedRange>, log: &mut Log) {
        if self.names != names { self.go(Change::Names(names), log); }
    }
    fn set_whens(&mut self, page: usize, whens: Vec<When>, log: &mut Log) {
        let p = &self.pages[page];
        if p.whens != whens { self.go(Change::Whens { page: p.key, other: whens }, log); }
    }

    /// Passes every formula in the book through `edit`, which says what happened as seen from where that formula is kept;
    /// None leaves it alone.
    fn rewrite_all(&mut self, log: &mut Log, edit: impl Fn(&Page, &Spot) -> Option<Edit>) {
        let columns: Vec<(String, Vec<(u32, String)>)> = self.pages.iter().map(|p| {
            let mut named: Vec<(u32, String)> = p.columns.values().filter_map(|c| Some((p.cols.pos_of(c.id)?, c.name.clone()?))).collect();
            crate::sort::by_number(&mut named, |c| c.0.into());
            (p.name.to_lowercase(), named)
        }).collect();
        let columns = |sheet: &str| {
            let sheet = sheet.to_lowercase();
            columns.iter().find(|c| c.0 == sheet).map(|c| c.1.clone())
        };
        let mut changes = Vec::new();
        for p in &self.pages {
            let run = |src: &Source, spot: Spot, row: u32, col: u32, in_rule: bool| -> Option<Source> {
                let change = edit(p, &spot)?;
                let place = Place { sheet: &p.name, row, col, in_rule, columns: &columns };
                let text = refs::rewrite(&src.text, &place, &change)?;
                (text != src.text).then_some(Source { text, dialect: src.dialect })
            };
            for (r, c) in p.formulas() {
                let Some(data) = p.cell(r, c) else { continue };
                let Some(Content::Formula { src }) = &data.content else { continue };
                let (Some(row), Some(col)) = (p.rows.pos_of(r), p.cols.pos_of(c)) else { continue };
                if let Some(src) = run(src, Spot::Cell(row, col), row, col, false) {
                    let data = Data { content: Some(Content::Formula { src }), style: data.style.clone() };
                    changes.push(Change::Cell { page: p.key, row: r, col: c, other: Some(data) });
                }
            }
            for (&id, column) in p.columns.iter() {
                if column.rule.is_none() && column.total.is_none() && column.keep.is_none() && column.checks.is_none() { continue; }
                let col = p.cols.pos_of(id).unwrap_or(0);
                let mut new = column.clone();
                for (slot, in_rule) in [(&mut new.rule, true), (&mut new.total, false)] {
                    let changed = slot.as_ref().and_then(|s| run(s, Spot::Column, p.headings, col, in_rule));
                    if changed.is_some() { *slot = changed; }
                }
                for s in new.checks.iter_mut().flatten().filter_map(asked) {
                    if let Some(changed) = run(s, Spot::Column, p.headings, col, false) { *s = changed; }
                }
                if let Some(keep) = &mut new.keep {
                    for s in sources(keep) {
                        if let Some(changed) = run(s, Spot::Column, p.headings, col, false) { *s = changed; }
                    }
                }
                if &new != column { changes.push(Change::Column { page: p.key, col: id, other: Some(Box::new(new)) }); }
            }
            if let Some(src) = p.find.as_ref().and_then(|s| run(s, Spot::Column, p.headings, 0, false)) { changes.push(Change::Find { page: p.key, other: Some(src) }); }
            let mut whens = p.whens.clone();
            for (w, new) in p.whens.iter().zip(&mut whens) {
                for s in sources(&mut new.test) {
                    if let Some(changed) = run(s, Spot::When(w), w.at.row, w.at.col, false) { *s = changed; }
                }
            }
            if whens != p.whens { changes.push(Change::Whens { page: p.key, other: whens }); }
        }
        for c in changes { self.go(c, log); }
    }

    pub(super) fn op(&mut self, op: &Op, log: &mut Log) -> R<()> {
        match op {
            Op::Set { at, cells } => self.set(at, cells, log),
            Op::Clear { at, what } => self.clear(at, *what, log),
            Op::Style { at, style } => self.style_range(at, style, log),
            Op::Rule { sheet, column, src } => {
                let i = self.column(sheet, *column)?;
                if let Some(src) = src { check_source(src)?; }
                self.set_column(i, *column, |c| c.rule = src.clone(), log);
                if src.is_none() {
                    // Stored blanks only mean something beside a rule.
                    let p = &self.pages[i];
                    let blanks: Vec<(RowId, Option<Data>)> = p.cells.column(*column, 0, u32::MAX).filter_map(|(r, d)| {
                        matches!(d.content, Some(Content::Blank {})).then(|| (r, Data::new(None, d.style.as_deref().cloned())))
                    }).collect();
                    for (r, data) in blanks { self.set_cell(i, r, *column, data, log); }
                }
                Ok(())
            }
            Op::Total { sheet, column, src } => {
                let i = self.column(sheet, *column)?;
                if let Some(src) = src { check_source(src)?; }
                self.set_column(i, *column, |c| c.total = src.clone(), log);
                Ok(())
            }
            Op::Name { target, to } => self.name_op(target, to.as_deref(), log),
            Op::Insert { sheet, axis, at, count, ids } => self.structure(sheet, *axis == OpInsertAxis::Row, false, *at, *count, ids, log),
            Op::Delete { sheet, axis, at, count, ids } => self.structure(sheet, *axis == OpDeleteAxis::Row, true, *at, *count, ids, log),
            Op::Move { from, to } => self.move_range(from, to, log),
            Op::Sort { sheet, order, .. } => self.sort(sheet, order, log),
            Op::Filter { sheet, column, keep, hidden } => self.filter(sheet, *column, keep.as_ref(), hidden, log),
            Op::Find { sheet, src, hidden } => {
                let i = self.index(sheet)?;
                if let Some(src) = src { check_source(src)?; }
                let hidden = self.data_rows(i, hidden)?;
                if &self.pages[i].find != src { self.go(Change::Find { page: self.pages[i].key, other: src.clone() }, log); }
                self.set_hidden(i, hidden, log);
                Ok(())
            }
            Op::Freeze { sheet, rows, cols } => {
                let i = self.index(sheet)?;
                check(*rows <= 1000 && *cols <= 1000, Refusal::BadRange)?;
                let p = &self.pages[i];
                if (p.frozen_rows, p.frozen_cols) != (*rows, *cols) { self.go(Change::Freeze { page: p.key, rows: *rows, cols: *cols }, log); }
                Ok(())
            }
            Op::Headings { sheet, rows } => {
                let i = self.index(sheet)?;
                check(*rows <= 100, Refusal::BadRange)?;
                let (key, old) = (self.pages[i].key, self.pages[i].headings);
                if old != *rows {
                    let by = i64::from(*rows) - i64::from(old);
                    // Only column rules count their rows from the first data row, so only this sheet's rules change.
                    let columns: Vec<Column> = self.pages[i].columns.values().filter(|c| c.rule.is_some()).cloned().collect();
                    for c in columns {
                        let p = &self.pages[i];
                        let none = |_: &str| None;
                        let col = p.cols.pos_of(c.id).unwrap_or(0);
                        let place = Place { sheet: &p.name, row: p.headings, col, in_rule: true, columns: &none };
                        let Some(src) = &c.rule else { continue };
                        if let Some(text) = refs::rewrite(&src.text, &place, &Edit::Headings { by }) {
                            let dialect = src.dialect;
                            self.set_column(i, c.id, |c| c.rule = Some(Source { text, dialect }), log);
                        }
                    }
                    let (p, none) = (&self.pages[i], |_: &str| None);
                    let place = Place { sheet: &p.name, row: p.headings, col: 0, in_rule: true, columns: &none };
                    let find = p.find.as_ref().and_then(|src| Some(Source { text: refs::rewrite(&src.text, &place, &Edit::Headings { by })?, dialect: src.dialect }));
                    if find.is_some() { self.go(Change::Find { page: key, other: find }, log); }
                    self.go(Change::Headings { page: key, other: *rows }, log);
                }
                Ok(())
            }
            Op::Lock { sheet, on } => {
                let i = self.index(sheet)?;
                let (key, was) = (self.pages[i].key, self.pages[i].locked);
                if was != *on { self.go(Change::Lock { page: key, other: *on }, log); }
                Ok(())
            }
            Op::Size { sheet, axis, at, count, px } => self.size(sheet, *axis == OpSizeAxis::Row, *at, *count, *px, log),
            Op::Beside { sheet, at, count, how } => {
                let i = self.index(sheet)?;
                check(*count >= 1 && u64::from(*at) + u64::from(*count) <= u64::from(COLS), Refusal::BadRange)?;
                check(*count <= 100, Refusal::Limit)?;
                let how = how.map(|h| if h == OpBesideHow::Folded { ColumnBeside::Folded } else { ColumnBeside::Open });
                let columns: Vec<u32> = ids(&self.pages[i].cols.slice(*at, *count)).collect();
                for c in columns { self.set_column(i, c, |m| m.beside = how, log); }
                Ok(())
            }
            Op::Sheet { r#do, id, name, to } => self.sheet_op(*r#do, id, name.as_deref(), *to, log),
            Op::Looks { name, style } => self.looks_op(name, style.as_ref(), log),
            Op::When { id, at, test, style } => self.when(id, at.as_ref(), test.as_ref(), style.as_ref(), log),
            Op::Check { sheet, column, checks } => {
                let i = self.column(sheet, *column)?;
                for c in checks {
                    if let Check::Needed { when: Some(s) } | Check::Show { when: s } | Check::Change { when: s } = c { check_source(s)?; }
                    if let Check::Pattern { regex } = c {
                        // Alone first, so that brackets can't close the anchoring group early.
                        let good = Pattern::new(regex).is_some() && Pattern::new(&format!("^(?:{regex})$")).is_some();
                        check(good, Refusal::BadValue)?;
                    }
                }
                let checks = (!checks.is_empty()).then(|| checks.clone());
                self.set_column(i, *column, |c| c.checks = checks, log);
                Ok(())
            }
            Op::Button { sheet, id, label, to } => self.button(sheet, id, label.as_deref(), *to, log),
            Op::Script { id, source } => {
                let found = self.scripts.iter().position(|s| &s.id == id);
                match source {
                    None => {
                        let at = found.ok_or(refusal(Refusal::Unknown))?;
                        self.go(Change::Script { at, other: None }, log);
                    }
                    Some(source) => {
                        check(source.chars().count() <= SCRIPT_LIMIT, Refusal::Limit)?;
                        check(chosen_id(id), Refusal::BadValue)?;
                        if found.is_some_and(|i| &self.scripts[i].source == source) { return Ok(()); }
                        let other = Some(Box::new(Script { id: id.clone(), source: source.clone() }));
                        self.go(Change::Script { at: found.unwrap_or(self.scripts.len()), other }, log);
                    }
                }
                Ok(())
            }
            Op::Setting { key, value } => {
                match key {
                    OpSettingKey::Name => if &self.name != value { self.go(Change::BookName(value.clone()), log); },
                    OpSettingKey::Region => {
                        check(REGIONS.contains(&value.as_str()), Refusal::BadValue)?;
                        if &self.region != value { self.go(Change::Region(value.clone()), log); }
                    }
                }
                Ok(())
            }
        }
    }

    fn set(&mut self, at: &Range, cells: &[Vec<Content>], log: &mut Log) -> R<()> {
        let a = self.area(at)?;
        check(!a.all_rows && !a.all_cols && a.size() <= MANY, Refusal::Limit)?;
        cells.iter().flatten().try_for_each(check_length)?;
        check(cells.len() == a.rows as usize && cells.iter().all(|l| l.len() == a.cols as usize), Refusal::Shape)?;
        check(cells.iter().flatten().all(finite), Refusal::BadValue)?;
        let p = &self.pages[a.page];
        let rows: Vec<RowId> = ids(&p.rows.slice(a.row, a.rows)).collect();
        let cols: Vec<(ColId, bool)> = ids(&p.cols.slice(a.col, a.cols)).map(|c| (c, p.has_rule(c))).collect();
        log.changes.reserve(a.size() as usize);
        for (&row, line) in rows.iter().zip(cells) {
            for (&(col, ruled), value) in cols.iter().zip(line) {
                let style = self.pages[a.page].cell(row, col).and_then(|d| d.style.as_deref().cloned());
                let content = (ruled || !matches!(value, Content::Blank {})).then(|| value.clone());
                self.set_cell(a.page, row, col, Data::new(content, style), log);
            }
        }
        Ok(())
    }

    // The stored columns or rows within a span of positions.
    fn columns_in(&self, a: &Area) -> Vec<ColId> {
        let p = &self.pages[a.page];
        p.columns.keys().copied().filter(|&c| p.cols.pos_of(c).is_some_and(|x| x >= a.col && x - a.col < a.cols)).collect()
    }
    fn rows_in(&self, a: &Area) -> Vec<RowId> {
        let p = &self.pages[a.page];
        p.row_meta.keys().copied().filter(|&r| p.rows.pos_of(r).is_some_and(|x| x >= a.row && x - a.row < a.rows)).collect()
    }
    fn stored_in(&self, a: &Area) -> Vec<(RowId, ColId)> { self.pages[a.page].cells_in(a.row, a.rows, a.col, a.cols) }

    fn clear(&mut self, at: &Range, what: OpClearWhat, log: &mut Log) -> R<()> {
        let a = self.area(at)?;
        let (content, styles) = (what != OpClearWhat::Style, what != OpClearWhat::Content);
        for (r, c) in self.stored_in(&a) {
            let Some(d) = self.pages[a.page].cell(r, c) else { continue };
            let new = Data::new(d.content.clone().filter(|_| !content), d.style.as_deref().cloned().filter(|_| !styles));
            self.set_cell(a.page, r, c, new, log);
        }
        if styles {
            if a.all_rows { for c in self.columns_in(&a) { self.set_column(a.page, c, |m| m.style = None, log); } }
            if a.all_cols { for r in self.rows_in(&a) { self.set_row(a.page, r, |m| m.style = None, log); } }
            if a.all_rows && a.all_cols && self.pages[a.page].style.is_some() {
                self.go(Change::SheetStyle { page: self.pages[a.page].key, other: None }, log);
            }
        }
        Ok(())
    }

    pub(super) fn check_style(&self, s: &Style) -> R<()> {
        let colour = |c: &str| c.len() == 7 && c.starts_with('#') && c[1..].bytes().all(|b| b.is_ascii_hexdigit());
        let good = s.look.iter().flatten().all(|l| self.look(l).is_some())
            && s.size.flatten().is_none_or(|n| (1.0..=400.0).contains(&n))
            && [&s.ink, &s.fill].into_iter().all(|c| c.iter().flatten().all(|c| colour(c)))
            && [&s.top, &s.right, &s.bottom, &s.left].into_iter().all(|e| e.iter().flatten().all(|e| colour(&e.colour)));
        check(good, Refusal::BadValue)
    }

    fn restyle_cell(&mut self, page: usize, r: RowId, c: ColId, edit: impl FnOnce(&mut Style), log: &mut Log) {
        let d = self.pages[page].cell(r, c);
        let content = d.and_then(|d| d.content.clone());
        let new = style::changed(d.and_then(|d| d.style.as_deref()), edit);
        self.set_cell(page, r, c, Data::new(content, new), log);
    }
    fn restyle_column(&mut self, page: usize, c: ColId, edit: impl FnOnce(&mut Style), log: &mut Log) {
        self.set_column(page, c, |m| m.style = style::changed(m.style.as_ref(), edit), log);
    }
    fn restyle_row(&mut self, page: usize, r: RowId, edit: impl FnOnce(&mut Style), log: &mut Log) {
        self.set_row(page, r, |m| m.style = style::changed(m.style.as_ref(), edit), log);
    }

    fn style_range(&mut self, at: &Range, s: &Style, log: &mut Log) -> R<()> {
        let a = self.area(at)?;
        let i = a.page;
        let p = &self.pages[i];
        // What the crossing rows or columns already say, and how many cells that makes.
        let held: Vec<(u32, Style)> = match (a.all_rows, a.all_cols) {
            (true, false) => p.row_meta.values().filter_map(|r| Some((r.id, style::crossing(s, r.style.as_ref()?)?))).collect(),
            (false, true) => p.columns.values().filter_map(|c| Some((c.id, style::crossing(s, c.style.as_ref()?)?))).collect(),
            _ => Vec::new(),
        };
        let stores = match (a.all_rows, a.all_cols) {
            (true, false) => held.len() as u64 * u64::from(a.cols),
            (false, true) => u64::from(a.rows).max(held.len() as u64 * u64::from(a.rows)),
            (false, false) => a.size(),
            (true, true) => 0,
        };
        check(stores <= MANY, Refusal::Limit)?;
        self.check_style(s)?;
        let strip = |x: &mut Style| style::strip(x, s);
        match (a.all_rows, a.all_cols) {
            (false, false) => {
                let p = &self.pages[i];
                let rows: Vec<RowId> = ids(&p.rows.slice(a.row, a.rows)).collect();
                let cols: Vec<ColId> = ids(&p.cols.slice(a.col, a.cols)).collect();
                for &r in &rows { for &c in &cols { self.restyle_cell(i, r, c, |x| style::merge(x, s), log); } }
            }
            (true, true) => {
                let old = self.pages[i].style.as_ref();
                let new = style::changed(old, |x| style::merge(x, s));
                if old != new.as_ref() { self.go(Change::SheetStyle { page: self.pages[i].key, other: new.map(Box::new) }, log); }
                for (r, c) in self.stored_in(&a) { self.restyle_cell(i, r, c, strip, log); }
                for c in self.columns_in(&a) { self.restyle_column(i, c, strip, log); }
                for r in self.rows_in(&a) { self.restyle_row(i, r, strip, log); }
            }
            (true, false) => {
                for (r, c) in self.stored_in(&a) { self.restyle_cell(i, r, c, strip, log); }
                let cols: Vec<ColId> = ids(&self.pages[i].cols.slice(a.col, a.cols)).collect();
                for &c in &cols { self.restyle_column(i, c, |x| style::merge(x, s), log); }
                for (r, both) in held { for &c in &cols { self.restyle_cell(i, r, c, |x| style::merge(x, &both), log); } }
            }
            (false, true) => {
                for (r, c) in self.stored_in(&a) { self.restyle_cell(i, r, c, strip, log); }
                let rows: Vec<RowId> = ids(&self.pages[i].rows.slice(a.row, a.rows)).collect();
                for &r in &rows { self.restyle_row(i, r, |x| style::merge(x, s), log); }
                for (c, both) in held { for &r in &rows { self.restyle_cell(i, r, c, |x| style::merge(x, &both), log); } }
            }
        }
        Ok(())
    }

    fn name_op(&mut self, target: &Target, to: Option<&str>, log: &mut Log) -> R<()> {
        match target {
            Target::Sheet { sheet } => {
                let i = self.index(sheet)?;
                let to = to.ok_or(refusal(Refusal::BadName))?;
                check(plain_name(to), Refusal::BadName)?;
                let taken = self.pages.iter().enumerate().any(|(j, p)| j != i && same(&p.name, to)) || self.names.iter().any(|n| same(&n.name, to));
                check(!taken, Refusal::NameTaken)?;
                let from = self.pages[i].name.clone();
                if from != to {
                    let change = Edit::RenameSheet { from, to: to.to_string() };
                    self.rewrite_all(log, |_, _| Some(change.clone()));
                    self.go(Change::SheetName { page: self.pages[i].key, other: to.to_string() }, log);
                }
            }
            Target::Column { sheet, column } => {
                let i = self.column(sheet, *column)?;
                if let Some(to) = to {
                    check_word(to)?;
                    let taken = self.pages[i].columns.values().any(|c| c.id != *column && c.name.as_deref().is_some_and(|n| same(n, to)));
                    check(!taken, Refusal::NameTaken)?;
                    if let Some(from) = self.pages[i].columns.get(column).and_then(|c| c.name.clone()) {
                        if from != to {
                            let change = Edit::RenameColumn { sheet: self.pages[i].name.clone(), from, to: to.to_string() };
                            self.rewrite_all(log, |_, _| Some(change.clone()));
                        }
                    }
                }
                self.set_column(i, *column, |c| c.name = to.map(String::from), log);
            }
            Target::Range { name, at } => {
                if let Some(at) = at { self.index(&at.sheet)?; }
                let found = if name.is_empty() { None } else {
                    Some(self.names.iter().position(|n| same(&n.name, name)).ok_or(refusal(Refusal::Unknown))?)
                };
                if let Some(at) = at { self.area(at)?; }
                let mut names = self.names.clone();
                let Some(to) = to else {
                    names.remove(found.ok_or(refusal(Refusal::Unknown))?);
                    self.set_names(names, log);
                    return Ok(());
                };
                check_word(to)?;
                let taken = self.pages.iter().any(|p| same(&p.name, to))
                    || self.names.iter().enumerate().any(|(j, n)| Some(j) != found && same(&n.name, to));
                check(!taken, Refusal::NameTaken)?;
                match found {
                    Some(j) => {
                        let from = names[j].name.clone();
                        if from != to {
                            let change = Edit::RenameRange { from, to: to.to_string() };
                            self.rewrite_all(log, |_, _| Some(change.clone()));
                        }
                        names[j].name = to.to_string();
                        if let Some(at) = at { names[j].at = at.clone(); }
                    }
                    None => names.push(NamedRange { name: to.to_string(), at: at.clone().ok_or(refusal(Refusal::BadValue))? }),
                }
                self.set_names(names, log);
            }
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn structure(&mut self, sheet: &str, rows: bool, delete: bool, at: u32, count: u32, given: &[Run], log: &mut Log) -> R<()> {
        let i = self.index(sheet)?;
        let max = if rows { ROWS } else { COLS };
        check(count >= 1 && u64::from(at) + u64::from(count) <= u64::from(max), Refusal::BadRange)?;
        let p = &self.pages[i];
        let next = if rows { p.next_row } else { p.next_col };
        let after = next.checked_add(count).ok_or(refusal(Refusal::Limit))?;
        let mut expected = u64::from(next);
        let exact = given.iter().all(|r| {
            let fits = u64::from(r.from) == expected;
            expected += u64::from(r.count);
            fits
        });
        check(exact && expected == u64::from(after), Refusal::BadValue)?;

        // The positions that leave the sheet.
        let gone_at = if delete { at } else { max - count };
        let area = if rows {
            Area { page: i, row: gone_at, rows: count, col: 0, cols: COLS, all_rows: false, all_cols: true }
        } else {
            Area { page: i, row: 0, rows: ROWS, col: gone_at, cols: count, all_rows: true, all_cols: false }
        };
        let cells = self.stored_in(&area);
        let meta = if rows { self.rows_in(&area) } else { self.columns_in(&area) };
        check(delete || (cells.is_empty() && meta.is_empty()), Refusal::NotBlank)?;

        let name = p.name.clone();
        let change = if delete {
            Edit::Delete { sheet: name, rows, at, count }
        } else {
            Edit::Insert { sheet: name, rows, at, count }
        };
        self.rewrite_all(log, |_, _| Some(change.clone()));

        for (r, c) in cells { self.set_cell(i, r, c, None, log); }
        for id in meta {
            let p = &self.pages[i];
            let change = if rows { Change::Row { page: p.key, row: id, other: None } } else { Change::Column { page: p.key, col: id, other: None } };
            self.go(change, log);
        }
        let p = &self.pages[i];
        if rows && !p.hidden.is_empty() {
            let kept = runs_of(ids(&p.hidden).filter(|&r| p.rows.pos_of(r).is_some_and(|x| x < gone_at || x - gone_at >= count)));
            self.set_hidden(i, kept, log);
        }
        let key = self.pages[i].key;
        log.nexts.push((key, rows, next));
        if rows { self.pages[i].next_row = after } else { self.pages[i].next_col = after }
        let new = Run { from: next, count };
        self.go(Change::Splice { page: key, rows, at: gone_at, len: count, other: Vec::new() }, log);
        self.go(Change::Splice { page: key, rows, at: if delete { max - count } else { at }, len: 0, other: vec![new] }, log);

        let id = &self.pages[i].id;
        let shift = |r: &Range| if &r.sheet == id { shifted(r, rows, delete, at, count) } else { Some(r.clone()) };
        let names = self.names.iter().filter_map(|n| Some(NamedRange { name: n.name.clone(), at: shift(&n.at)? })).collect();
        let whens: Vec<When> = self.pages[i].whens.iter().filter_map(|w| Some(When { at: shift(&w.at)?, ..w.clone() })).collect();
        self.set_names(names, log);
        self.set_whens(i, whens, log);
        Ok(())
    }

    fn move_range(&mut self, from: &Range, to: &CellRef, log: &mut Log) -> R<()> {
        self.index(&from.sheet)?;
        let j = self.index(&to.sheet)?;
        let a = self.area(from)?;
        check(u64::from(to.row) + u64::from(a.rows) <= u64::from(ROWS) && u64::from(to.col) + u64::from(a.cols) <= u64::from(COLS), Refusal::BadRange)?;
        check(!a.all_rows && !a.all_cols && a.size() <= MANY, Refusal::Limit)?;
        let i = a.page;
        if i == j && to.row == a.row && to.col == a.col { return Ok(()); }

        let (from_id, to_id) = (self.pages[i].id.clone(), self.pages[j].id.clone());
        let (from_key, from_name, to_name) = (self.pages[i].key, self.pages[i].name.clone(), self.pages[j].name.clone());
        self.rewrite_all(log, |p, spot| {
            let moved = p.key == from_key && match spot {
                Spot::Cell(row, col) => a.holds(*row, *col),
                Spot::When(w) => a.covers(&w.at),
                Spot::Column => false,
            };
            Some(Edit::Move {
                from_sheet: from_name.clone(), row: a.row, col: a.col, rows: a.rows, cols: a.cols,
                to_sheet: to_name.clone(), to_row: to.row, to_col: to.col, moved,
            })
        });

        let p = &self.pages[i];
        let lifted: Vec<(RowId, ColId, u32, u32, Data)> = self.stored_in(&a).into_iter()
            .filter_map(|(r, c)| Some((r, c, p.rows.pos_of(r)? - a.row, p.cols.pos_of(c)? - a.col, p.cell(r, c)?.clone()))).collect();
        for &(r, c, ..) in &lifted { self.set_cell(i, r, c, None, log); }
        let landing = Area { page: j, row: to.row, col: to.col, ..a };
        for (r, c) in self.stored_in(&landing) { self.set_cell(j, r, c, None, log); }
        for (_, _, down, right, mut data) in lifted {
            let p = &self.pages[j];
            let (r, c) = (p.rows.id_at(to.row + down), p.cols.id_at(to.col + right));
            if matches!(data.content, Some(Content::Blank {})) && !p.has_rule(c) { data.content = None; }
            let new = (data.content.is_some() || data.style.is_some()).then_some(data);
            self.set_cell(j, r, c, new, log);
        }

        // Stored ranges wholly inside the source go too.
        let follow = |r: &Range| (r.sheet == from_id && a.covers(r)).then(|| Range {
            sheet: to_id.clone(), row: r.row - a.row + to.row, col: r.col - a.col + to.col, rows: r.rows, cols: r.cols,
        });
        let names = self.names.iter().map(|n| NamedRange { name: n.name.clone(), at: follow(&n.at).unwrap_or_else(|| n.at.clone()) }).collect();
        let mut stay = Vec::new();
        let mut gone = Vec::new();
        for w in &self.pages[i].whens {
            match follow(&w.at) {
                Some(at) if i != j => gone.push(When { at, ..w.clone() }),
                Some(at) => stay.push(When { at, ..w.clone() }),
                None => stay.push(w.clone()),
            }
        }
        self.set_names(names, log);
        self.set_whens(i, stay, log);
        if !gone.is_empty() {
            let mut whens = self.pages[j].whens.clone();
            whens.extend(gone);
            self.set_whens(j, whens, log);
        }
        Ok(())
    }

    fn sort(&mut self, sheet: &str, order: &[Run], log: &mut Log) -> R<()> {
        let i = self.index(sheet)?;
        let p = &self.pages[i];
        let (first, count) = p.data();
        check(length(order) == u64::from(count), Refusal::BadValue)?;
        // New position of each data row, by its old one.
        let mut new_pos = vec![u32::MAX; count as usize];
        let mut q = first;
        for r in order {
            for k in 0..r.count {
                let old = r.from.checked_add(k).and_then(|id| p.rows.pos_of(id)).filter(|&x| x >= first && x - first < count);
                let old = old.ok_or(refusal(Refusal::BadValue))?;
                check(new_pos[(old - first) as usize] == u32::MAX, Refusal::BadValue)?;
                new_pos[(old - first) as usize] = q;
                q += 1;
            }
        }
        if new_pos.iter().enumerate().all(|(k, &q)| q == first + k as u32) { return Ok(()); }
        let (key, name) = (p.key, p.name.clone());
        let none = |_: &str| None;
        let mut changes = Vec::new();
        for (r, c) in p.formulas() {
            let (Some(from), Some(col), Some(data)) = (p.rows.pos_of(r), p.cols.pos_of(c), p.cell(r, c)) else { continue };
            let Some(Content::Formula { src }) = &data.content else { continue };
            if from < first || from - first >= count { continue; }
            let to = new_pos[(from - first) as usize];
            if to == from { continue; }
            let place = Place { sheet: &name, row: from, col, in_rule: false, columns: &none };
            if let Some(text) = refs::rewrite(&src.text, &place, &Edit::SortRow { from, to }) {
                let content = Some(Content::Formula { src: Source { text, dialect: src.dialect } });
                changes.push(Change::Cell { page: key, row: r, col: c, other: Some(Data { content, style: data.style.clone() }) });
            }
        }
        for c in changes { self.go(c, log); }
        self.go(Change::Splice { page: key, rows: true, at: first, len: count, other: order.to_vec() }, log);
        Ok(())
    }

    fn filter(&mut self, sheet: &str, column: ColId, keep: Option<&Condition>, hidden: &[Run], log: &mut Log) -> R<()> {
        let i = self.column(sheet, column)?;
        if let Some(keep) = keep { check_condition_length(keep)?; }
        let hidden = self.data_rows(i, hidden)?;
        self.set_column(i, column, |c| c.keep = keep.cloned(), log);
        self.set_hidden(i, hidden, log);
        Ok(())
    }
    /// Rows to hide, in order and each once. Only data rows may be.
    fn data_rows(&self, page: usize, hidden: &[Run]) -> R<Vec<Run>> {
        let p = &self.pages[page];
        let (first, count) = p.data();
        check(length(hidden) <= u64::from(count), Refusal::BadValue)?;
        let mut rows = Vec::new();
        for r in hidden {
            for k in 0..r.count {
                let id = r.from.checked_add(k);
                let is_data = id.and_then(|id| p.rows.pos_of(id)).is_some_and(|x| x >= first && x - first < count);
                check(is_data, Refusal::BadValue)?;
                rows.extend(id);
            }
        }
        crate::sort::numbers(&mut rows);
        rows.dedup();
        Ok(runs_of(rows))
    }

    fn size(&mut self, sheet: &str, rows: bool, at: u32, count: u32, px: Option<u32>, log: &mut Log) -> R<()> {
        let i = self.index(sheet)?;
        let max = if rows { ROWS } else { COLS };
        check(count >= 1 && u64::from(at) + u64::from(count) <= u64::from(max), Refusal::BadRange)?;
        check(px.is_none() || u64::from(count) <= MANY, Refusal::Limit)?;
        check(px.is_none_or(|x| (4..=2000).contains(&x)), Refusal::BadValue)?;
        let p = &self.pages[i];
        let order = if rows { &p.rows } else { &p.cols };
        let targets: Vec<u32> = if px.is_some() {
            ids(&order.slice(at, count)).collect()
        } else {
            // Removing only concerns what is stored.
            let stored: Vec<u32> = if rows { p.row_meta.keys().copied().collect() } else { p.columns.keys().copied().collect() };
            stored.into_iter().filter(|&id| order.pos_of(id).is_some_and(|x| x >= at && x - at < count)).collect()
        };
        for id in targets {
            if rows { self.set_row(i, id, |m| m.px = px, log); } else { self.set_column(i, id, |m| m.px = px, log); }
        }
        Ok(())
    }

    fn sheet_op(&mut self, what: OpSheetDo, id: &str, name: Option<&str>, to: Option<u32>, log: &mut Log) -> R<()> {
        let to = to.map(|t| t as usize);
        match what {
            OpSheetDo::Add => {
                check(self.pages.len() < 256, Refusal::Limit)?;
                let name = name.filter(|n| plain_name(n)).ok_or(refusal(Refusal::BadName))?;
                let taken = self.pages.iter().any(|p| same(&p.name, name)) || self.names.iter().any(|n| same(&n.name, name));
                check(!taken, Refusal::NameTaken)?;
                let at = to.unwrap_or(self.pages.len());
                check(chosen_id(id) && !self.used_ids.contains(id) && at <= self.pages.len(), Refusal::BadValue)?;
                let page = Page::new(self.next_key, id.to_string(), name.to_string());
                self.next_key += 1;
                self.used_ids.insert(id.to_string());
                log.new_ids.push(id.to_string());
                self.go(Change::Page { at, other: Some(Box::new(page)) }, log);
            }
            OpSheetDo::Remove => {
                let i = self.index(id)?;
                check(self.pages.len() > 1, Refusal::Limit)?;
                let (key, name) = (self.pages[i].key, self.pages[i].name.clone());
                let change = Edit::RemoveSheet { name };
                self.rewrite_all(log, |p, _| (p.key != key).then(|| change.clone()));
                let names = self.names.iter().filter(|n| n.at.sheet != id).cloned().collect();
                self.set_names(names, log);
                self.go(Change::Page { at: i, other: None }, log);
            }
            OpSheetDo::Reorder => {
                let i = self.index(id)?;
                let to = to.filter(|&t| t < self.pages.len()).ok_or(refusal(Refusal::BadValue))?;
                if to != i { self.go(Change::Reorder { from: i, to }, log); }
            }
        }
        Ok(())
    }

    fn looks_op(&mut self, name: &str, s: Option<&Style>, log: &mut Log) -> R<()> {
        let found = self.looks.iter().position(|l| same(&l.name, name));
        let mut looks = self.looks.clone();
        match s {
            Some(s) => {
                check(plain_name(name), Refusal::BadName)?;
                check(s.look.is_none(), Refusal::BadValue)?;
                self.check_style(s)?;
                match found {
                    Some(i) => style::merge(&mut looks[i].style, s),
                    None => looks.push(NamedStyle { name: name.to_string(), style: style::clean(s) }),
                }
            }
            None => {
                looks.remove(found.ok_or(refusal(Refusal::Unknown))?);
                self.drop_look(name, log);
            }
        }
        if self.looks != looks { self.go(Change::Looks(looks), log); }
        Ok(())
    }
    // Takes `look` fields naming a removed style out of everything that holds a style.
    fn drop_look(&mut self, name: &str, log: &mut Log) {
        let name = name.to_lowercase();
        let uses = |s: &Style| s.look.iter().flatten().any(|l| l.to_lowercase() == name);
        let unlook = |x: &mut Style| x.look = None;
        for i in 0..self.pages.len() {
            let p = &self.pages[i];
            let mut cells: Vec<(RowId, ColId)> = Vec::new();
            p.cells.each(&mut |r, c, d| if d.style.as_deref().is_some_and(&uses) { cells.push((r, c)) });
            let columns: Vec<ColId> = p.columns.values().filter(|c| c.style.as_ref().is_some_and(&uses)).map(|c| c.id).collect();
            let rows: Vec<RowId> = p.row_meta.values().filter(|r| r.style.as_ref().is_some_and(&uses)).map(|r| r.id).collect();
            for (r, c) in cells { self.restyle_cell(i, r, c, unlook, log); }
            for c in columns { self.restyle_column(i, c, unlook, log); }
            for r in rows { self.restyle_row(i, r, unlook, log); }
            let p = &self.pages[i];
            if p.style.as_ref().is_some_and(&uses) {
                let other = style::changed(p.style.as_ref(), unlook).map(Box::new);
                self.go(Change::SheetStyle { page: p.key, other }, log);
            }
            let mut whens = self.pages[i].whens.clone();
            for w in &mut whens { if uses(&w.style) { w.style.look = None; } }
            self.set_whens(i, whens, log);
        }
    }

    fn when(&mut self, id: &str, at: Option<&Range>, test: Option<&Condition>, s: Option<&Style>, log: &mut Log) -> R<()> {
        let found = self.pages.iter().enumerate().find_map(|(i, p)| Some((i, p.whens.iter().position(|w| w.id == id)?)));
        let Some(s) = s else {
            let (i, k) = found.ok_or(refusal(Refusal::Unknown))?;
            let mut whens = self.pages[i].whens.clone();
            whens.remove(k);
            self.set_whens(i, whens, log);
            return Ok(());
        };
        if let Some(at) = at { self.area(at)?; }
        if let Some(test) = test { check_condition_length(test)?; }
        check(chosen_id(id), Refusal::BadValue)?;
        self.check_style(s)?;
        let old = found.map(|(i, k)| &self.pages[i].whens[k]);
        let (Some(at), Some(test)) = (at.or(old.map(|w| &w.at)), test.or(old.map(|w| &w.test))) else { return no(Refusal::BadValue) };
        let new = When { id: id.to_string(), at: at.clone(), test: test.clone(), style: style::clean(s) };
        let j = self.index(&new.at.sheet)?;
        let mut whens = self.pages[j].whens.clone();
        match found {
            Some((i, k)) if i == j => whens[k] = new,
            _ => {
                if let Some((i, k)) = found {
                    let mut others = self.pages[i].whens.clone();
                    others.remove(k);
                    self.set_whens(i, others, log);
                }
                whens.push(new);
            }
        }
        self.set_whens(j, whens, log);
        Ok(())
    }

    fn button(&mut self, sheet: &str, id: &str, label: Option<&str>, to: Option<u32>, log: &mut Log) -> R<()> {
        let i = self.index(sheet)?;
        let mut buttons = self.pages[i].buttons.clone();
        let found = buttons.iter().position(|b| b.id == id);
        match label {
            None => { buttons.remove(found.ok_or(refusal(Refusal::Unknown))?); }
            Some(label) => {
                check(chosen_id(id), Refusal::BadValue)?;
                if let Some(k) = found { buttons.remove(k); }
                let at = to.map(|t| t as usize).or(found).unwrap_or(buttons.len());
                check(at <= buttons.len(), Refusal::BadValue)?;
                buttons.insert(at, Button { id: id.to_string(), label: label.to_string() });
            }
        }
        let p = &self.pages[i];
        if p.buttons != buttons { self.go(Change::Buttons { page: p.key, other: buttons }, log); }
        Ok(())
    }
}
