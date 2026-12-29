//! What happens to references, C1 section 8. Only the text of a reference is replaced; all else stays as typed.
use super::lex::{Tok, T};
use super::names::{self, column_letters, same, MAX_COLS, MAX_ROWS};
use super::{parse, Cell, Change, Kind, Line, Node, Place};

/// Rows or columns of one reference, as positions of its two ends (equal for a single cell).
#[derive(Clone, Copy, PartialEq)]
struct Span { a: i64, b: i64, fixed_a: bool, fixed_b: bool }

#[derive(Clone, Copy, PartialEq)]
struct Area { rows: Option<Span>, cols: Option<Span> }

impl Area {
    fn of(kind: &Kind) -> Option<Area> {
        let span = |a: u32, fixed_a, b: u32, fixed_b| Some(Span { a: a.into(), b: b.into(), fixed_a, fixed_b });
        let cells = |a: &Cell, b: &Cell| Area { rows: span(a.row, a.fixed_row, b.row, b.fixed_row), cols: span(a.col, a.fixed_col, b.col, b.fixed_col) };
        let lines = |a: &Line, b: &Line| span(a.at, a.fixed, b.at, b.fixed);
        Some(match kind {
            Kind::Cell(c) => cells(c, c),
            Kind::Range(a, b) => cells(a, b),
            Kind::Cols(a, b) => Area { rows: None, cols: lines(a, b) },
            Kind::Rows(a, b) => Area { rows: lines(a, b), cols: None },
            _ => return None,
        })
    }
}

/// Insert or delete along one axis. None: the reference is gone.
fn resize(s: Span, delete: bool, at: i64, count: i64, max: i64) -> Option<Span> {
    let (lo, hi) = (s.a.min(s.b), s.a.max(s.b));
    let (new_lo, new_hi) = if delete {
        let past = at + count;
        if lo >= at && hi < past { return None; }
        let moved = |x: i64, inside: i64| if x < at { x } else if x < past { inside } else { x - count };
        (moved(lo, at), moved(hi, at - 1))
    } else {
        let lo2 = if at <= lo { lo + count } else { lo };
        if lo2 >= max { return None; }
        (lo2, if at <= hi { (hi + count).min(max - 1) } else { hi })
    };
    // A range typed backwards stays backwards.
    Some(if s.a <= s.b { Span { a: new_lo, b: new_hi, ..s } } else { Span { a: new_hi, b: new_lo, ..s } })
}

/// Adds `by` to the ends that are free to move. None if one leaves the sheet.
fn shift(s: Span, by: i64, max: i64, moves: impl Fn(bool) -> bool) -> Option<Span> {
    let end = |x: i64, fixed: bool| if moves(fixed) { Some(x.saturating_add(by)).filter(|y| (0..max).contains(y)) } else { Some(x) };
    Some(Span { a: end(s.a, s.fixed_a)?, b: end(s.b, s.fixed_b)?, ..s })
}

struct Rewriter<'a> {
    text: &'a str,
    nodes: Vec<Node>,
    toks: Vec<Tok>,
    place: &'a Place<'a>,
    change: &'a Change,
    /// Each node's parent.
    up: Vec<Option<usize>>,
    edits: Vec<(usize, usize, String)>,
}

impl Rewriter<'_> {
    /// Index of the token starting at a UTF-16 offset.
    fn token(&self, at: u32) -> usize { self.toks.partition_point(|t| t.at < at) }
    fn last_token(&self, end: u32) -> usize { self.toks.partition_point(|t| t.end < end) }
    fn put(&mut self, from: usize, to: usize, new: String) { self.edits.push((from, to, new)); }

    /// Replaces a reference with `#REF!`, along with any `.property` read from it, which `#REF!` can't have.
    fn gone(&mut self, mut n: usize) {
        while let Some(p) = self.up[n].filter(|&p| matches!(self.nodes[p].kind, Kind::Dot(..))) { n = p; }
        let from = self.toks[self.token(self.nodes[n].at)].from;
        let to = self.toks[self.last_token(self.nodes[n].end)].to;
        self.put(from, to, "#REF!".into());
    }

    /// Writes a sheet's name over the one at token `i`, in a form its separator allows.
    fn sheet_name(&mut self, i: usize, name: &str) {
        let bang = self.toks.get(i + 1).is_some_and(|t| t.t == T::Bang);
        let new = if bang { names::write_sheet_bang(name) } else { names::write_name(name) };
        let t = self.toks[i];
        self.put(t.from, t.to, new);
    }

    /// Writes the ends of an area that differ, keeping `$` and small letters.
    fn write_area(&mut self, node: usize, old: Area, new: Area) {
        let first = self.token(self.nodes[node].at);
        let last = self.last_token(self.nodes[node].end);
        for (i, second) in [(first, false), (last, true)] {
            if second && first == last { break; }
            let get = |s: Option<Span>| s.map(|s| (if second { s.b } else { s.a }, if second { s.fixed_b } else { s.fixed_a }));
            let (row, col) = (get(new.rows), get(new.cols));
            let (old_row, old_col) = (get(old.rows), get(old.cols));
            if row == old_row && col == old_col { continue; }
            let t = self.toks[i];
            let typed = &self.text[t.from..t.to];
            let mut out = String::new();
            if let Some((c, fixed)) = col {
                if fixed { out.push('$'); }
                let kept: String = typed.chars().filter(char::is_ascii_alphabetic).collect();
                if col == old_col { out.push_str(&kept); }
                else if kept.chars().all(|c| c.is_ascii_lowercase()) { out.push_str(&column_letters(c as u32).to_ascii_lowercase()); }
                else { out.push_str(&column_letters(c as u32)); }
            }
            if let Some((r, fixed)) = row {
                if fixed { out.push('$'); }
                out.push_str(&(r + 1).to_string());
            }
            self.put(t.from, t.to, out);
        }
    }

    /// A cell, range, columns or rows. `on` is the node naming its sheet, if it has one.
    fn area(&mut self, node: usize, on: Option<usize>) {
        let Some(old) = Area::of(&self.nodes[node].kind) else { return };
        let whole = on.unwrap_or(node);
        let sheet = match on.map(|o| &self.nodes[o].kind) { Some(Kind::On(s, _)) => s.clone(), _ => self.place.sheet.to_string() };
        let (max_rows, max_cols) = (i64::from(MAX_ROWS), i64::from(MAX_COLS));
        let in_rule = self.place.in_rule;
        // In a column rule, a row without `$` counts from the first data row, so rows changing around it don't matter.
        let relative = |s: Span| in_rule && !(s.fixed_a && s.fixed_b);
        let mut new = old;
        let change = self.change;
        match change {
            Change::Insert { sheet: s, rows, at, count } | Change::Delete { sheet: s, rows, at, count } => {
                if !same(s, &sheet) { return; }
                let delete = matches!(change, Change::Delete { .. });
                let (at, count) = (i64::from(*at), i64::from(*count));
                let max = if *rows { max_rows } else { max_cols };
                let Some(span) = (if *rows { old.rows } else { old.cols }) else { return };
                let mut result = resize(span, delete, at, count, max);
                if *rows && in_rule {
                    if !span.fixed_a && !span.fixed_b { return; }
                    if relative(span) {
                        // One end is anchored: only it moves. If its row went, it stops at the gap.
                        let got = result.unwrap_or(Span { a: at, b: at, ..span });
                        result = Some(Span { a: if span.fixed_a { got.a } else { span.a }, b: if span.fixed_b { got.b } else { span.b }, ..span });
                    }
                }
                let Some(span) = result else { return self.gone(whole) };
                if *rows { new.rows = Some(span) } else { new.cols = Some(span) }
            }
            Change::Move { from_sheet, row, col, rows, cols, to_sheet, to_row, to_col, moved } => {
                let within = |s: Option<Span>, start: u32, len: u32, max: i64| {
                    let (start, end) = (i64::from(start), i64::from(start) + i64::from(len));
                    match s { Some(s) => s.a.min(s.b) >= start && s.a.max(s.b) < end, None => start == 0 && end >= max }
                };
                let rows_within = match old.rows {
                    Some(s) if relative(s) => within(None, *row, *rows, max_rows),
                    s => within(s, *row, *rows, max_rows),
                };
                let follows = same(from_sheet, &sheet) && rows_within && within(old.cols, *col, *cols, max_cols);
                if follows {
                    let down = i64::from(*to_row) - i64::from(*row);
                    let right = i64::from(*to_col) - i64::from(*col);
                    if let Some(s) = old.rows {
                        let Some(s) = shift(s, down, max_rows, |fixed| !in_rule || fixed) else { return self.gone(whole) };
                        new.rows = Some(s);
                    }
                    if let Some(s) = old.cols {
                        let Some(s) = shift(s, right, max_cols, |_| true) else { return self.gone(whole) };
                        new.cols = Some(s);
                    }
                }
                let target = if follows { to_sheet.as_str() } else { sheet.as_str() };
                match on {
                    Some(o) => if follows && !same(target, &sheet) { self.sheet_name(self.token(self.nodes[o].at), target) },
                    None => {
                        let home = if *moved { to_sheet.as_str() } else { self.place.sheet };
                        if !same(target, home) {
                            let from = self.toks[self.token(self.nodes[node].at)].from;
                            self.put(from, from, format!("{}!", names::write_sheet_bang(target)));
                        }
                    }
                }
            }
            Change::Copy { down, right } => {
                if let Some(s) = old.rows {
                    let Some(s) = shift(s, *down, max_rows, |fixed| !fixed) else { return self.gone(whole) };
                    new.rows = Some(s);
                }
                if let Some(s) = old.cols {
                    let Some(s) = shift(s, *right, max_cols, |fixed| !fixed) else { return self.gone(whole) };
                    new.cols = Some(s);
                }
            }
            Change::SortRow { from, to } => {
                if in_rule || !same(&sheet, self.place.sheet) { return; }
                if let Some(s) = old.rows {
                    if !s.fixed_a && !s.fixed_b && s.a == i64::from(*from) && s.b == s.a {
                        new.rows = Some(Span { a: (*to).into(), b: (*to).into(), ..s });
                    }
                }
            }
            Change::Headings { by } => {
                if let Some(s) = old.rows.filter(|_| in_rule) {
                    let Some(s) = shift(s, *by, max_rows, |fixed| !fixed) else { return self.gone(whole) };
                    new.rows = Some(s);
                }
            }
            Change::RenameSheet { from, to } => {
                if let Some(o) = on { if same(from, &sheet) { self.sheet_name(self.token(self.nodes[o].at), to); } }
                return;
            }
            Change::RemoveSheet { name } => {
                if on.is_some() && same(name, &sheet) { self.gone(whole); }
                return;
            }
            Change::RenameColumn { .. } | Change::RenameRange { .. } => return,
        }
        if new != old { self.write_area(node, old, new); }
    }

    /// A column or range name. `dot` is the node joining it to a sheet's name, if it has one.
    fn name(&mut self, node: usize, dot: Option<usize>) {
        let Kind::Name(first) = &self.nodes[node].kind else { return };
        let first = first.clone();
        // `sheet.column`, or a bare name.
        let (sheet, name, whole) = match dot {
            Some(d) => {
                let Kind::Dot(_, column) = &self.nodes[d].kind else { return };
                // After something that isn't a sheet, a dot reads a property and nothing here applies.
                if (self.place.columns)(&first).is_none() { return; }
                (first, column.clone(), d)
            }
            None => (self.place.sheet.to_string(), first, node),
        };
        let columns = (self.place.columns)(&sheet).unwrap_or_default();
        let column = columns.iter().find(|c| same(&c.1, &name)).map(|c| c.0);
        let name_token = self.last_token(self.nodes[whole].end);
        let change = self.change;
        match change {
            Change::Delete { sheet: s, rows: false, at, count } => {
                if same(s, &sheet) && column.is_some_and(|c| c >= *at && c - *at < *count) { self.gone(whole); }
            }
            Change::RenameColumn { sheet: s, from, to } => {
                if same(s, &sheet) && same(from, &name) {
                    let t = self.toks[name_token];
                    self.put(t.from, t.to, names::write_name(to));
                }
            }
            Change::RenameRange { from, to } => {
                // A column of this sheet wins over a range of the same name.
                if dot.is_none() && column.is_none() && same(from, &name) {
                    let t = self.toks[name_token];
                    self.put(t.from, t.to, names::write_name(to));
                }
            }
            Change::RenameSheet { from, to } => {
                if dot.is_some() && same(from, &sheet) { self.sheet_name(self.token(self.nodes[whole].at), to); }
            }
            Change::RemoveSheet { name } => {
                if dot.is_some() && same(name, &sheet) { self.gone(whole); }
            }
            Change::Move { from_sheet, to_sheet, moved: true, .. }
                if dot.is_none() && column.is_some() && !same(from_sheet, to_sheet) && same(from_sheet, &sheet) =>
            {
                let from = self.toks[self.token(self.nodes[node].at)].from;
                self.put(from, from, format!("{}.", names::write_name(&sheet)));
            }
            _ => {}
        }
    }

    fn apply(mut self) -> Option<String> {
        self.edits.retain(|(a, b, new)| &self.text[*a..*b] != new);
        if self.edits.is_empty() { return None; }
        crate::sort::by_number(&mut self.edits, |e| (e.0 as u64) << 32 | e.1 as u64);
        let mut out = String::with_capacity(self.text.len() + 16);
        let mut done = 0;
        // A new word must not run into the one beside it, as when `if[a b]then` loses its brackets.
        let joins = |left: &str, right: &str| left.ends_with(names::word_char) && right.starts_with(names::word_char);
        for (from, to, new) in &self.edits {
            let (old, after) = (&self.text[*from..*to], &self.text[*to..]);
            out.push_str(&self.text[done..*from]);
            if joins(&out, new) && !joins(&out, old) { out.push(' '); }
            out.push_str(new);
            if joins(new, after) && !joins(old, after) { out.push(' '); }
            done = *to;
        }
        out.push_str(&self.text[done..]);
        Some(out)
    }
}

pub fn rewrite(text: &str, place: &Place, change: &Change) -> Option<String> {
    let (tree, toks) = parse::parse(text).ok()?;
    let nodes = tree.nodes;
    let mut up = vec![None; nodes.len()];
    for (i, n) in nodes.iter().enumerate() {
        // Only these two parents matter here.
        if let Kind::On(_, x) | Kind::Dot(x, _) = n.kind { up[x as usize] = Some(i); }
    }
    let mut w = Rewriter { text, nodes, toks, place, change, up, edits: Vec::new() };
    // Every node is in one list, so no walking is needed.
    for i in 0..w.nodes.len() {
        let parent = w.up[i];
        match w.nodes[i].kind {
            Kind::Cell(_) | Kind::Range(..) | Kind::Cols(..) | Kind::Rows(..) => {
                w.area(i, parent.filter(|&p| matches!(w.nodes[p].kind, Kind::On(..))));
            }
            Kind::Name(_) => w.name(i, parent),
            _ => {}
        }
    }
    w.apply()
}
