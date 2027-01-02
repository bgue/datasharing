//! Requests that need no calculated values, C1 section 9, turned into operations.
use super::ops::{check, refusal, Area, No, MANY, R};
use super::order::ids;
use super::sheet::{Page, COLS, ROWS};
use super::{refs, words, Live, Refused};
use crate::c1::*;
use crate::patter::{Change as Edit, Place};

fn refused(no: No) -> Refused { no.at(0) }

/// The formula as it reads `down` rows and `right` columns away from where it stands.
fn shifted(content: &Content, p: &Page, row: u32, col: u32, down: i64, right: i64) -> Content {
    let Content::Formula { src } = content else { return content.clone() };
    if down == 0 && right == 0 { return content.clone(); }
    let none = |_: &str| None;
    let place = Place { sheet: &p.name, row, col, in_rule: false, columns: &none };
    match refs::rewrite(&src.text, &place, &Edit::Copy { down, right }) {
        Some(text) => Content::Formula { src: Source { text, dialect: src.dialect } },
        None => content.clone(),
    }
}
/// Positions of the rows in a span that a filter hasn't hidden.
fn visible(p: &Page, row: u32, rows: u32) -> Vec<u32> {
    if p.hidden.is_empty() { return (row..row + rows).collect(); }
    let mut hidden: Vec<u32> = ids(&p.hidden).filter_map(|r| p.rows.pos_of(r)).collect();
    crate::sort::numbers(&mut hidden);
    (row..row + rows).filter(|r| hidden.binary_search(r).is_err()).collect()
}
/// Splits ascending positions into stretches without gaps: where each starts in the list, and its length.
fn stretches(positions: &[u32]) -> Vec<(usize, usize)> {
    let mut out: Vec<(usize, usize)> = Vec::new();
    for i in 0..positions.len() {
        match out.last_mut() {
            Some(last) if positions[i] == positions[i - 1] + 1 => last.1 += 1,
            _ => out.push((i, 1)),
        }
    }
    out
}
/// Blocks (row, column, height, width) covering the places that hold something, so that each block is alike.
fn blocks<T: PartialEq>(rows: usize, cols: usize, at: impl Fn(usize, usize) -> Option<T>) -> Vec<(usize, usize, usize, usize)> {
    let mut out: Vec<(usize, usize, usize, usize)> = Vec::new();
    // Blocks ending on the row above, which the next row may continue.
    let mut open: Vec<usize> = Vec::new();
    for i in 0..rows {
        let mut now = Vec::new();
        let mut j = 0;
        while j < cols {
            let Some(value) = at(i, j) else { j += 1; continue };
            let start = j;
            j += 1;
            while j < cols && at(i, j).is_some_and(|v| v == value) { j += 1; }
            let above = open.iter().copied().find(|&b| {
                let (top, left, _, width) = out[b];
                left == start && width == j - start && at(top, left).is_some_and(|v| v == value)
            });
            match above {
                Some(b) => { out[b].2 += 1; now.push(b); }
                None => { now.push(out.len()); out.push((i, start, 1, j - start)); }
            }
        }
        open = now;
    }
    out
}

struct Target<'a> { sheet: &'a str, rows: &'a [u32], col: u32, cols: usize }
impl Target<'_> {
    fn range(&self, row: usize, col: usize, height: usize, width: usize) -> Range {
        Range { sheet: self.sheet.to_string(), row: self.rows[row], col: self.col + col as u32, rows: Some(height as u32), cols: Some(width as u32) }
    }
    /// Operations that make these cells hold exactly `content(i, j)`; None is nothing at all, so that a rule fills it.
    fn contents(&self, content: &[Vec<Option<Content>>], ops: &mut Vec<Op>) {
        for (start, len) in stretches(self.rows) {
            let lines = &content[start..start + len];
            let complete = lines.iter().all(|l| l.iter().all(Option::is_some));
            if !complete { ops.push(Op::Clear { at: self.range(start, 0, len, self.cols), what: OpClearWhat::Content }); }
            for (i, j, h, w) in blocks(len, self.cols, |i, j| lines[i][j].is_some().then_some(())) {
                let cells = lines[i..i + h].iter().map(|l| l[j..j + w].iter().flatten().cloned().collect()).collect();
                ops.push(Op::Set { at: self.range(start + i, j, h, w), cells });
            }
        }
    }
    /// The same for the cells' own styles.
    fn styles(&self, styles: &[Vec<Option<&Style>>], ops: &mut Vec<Op>) {
        for (start, len) in stretches(self.rows) {
            ops.push(Op::Clear { at: self.range(start, 0, len, self.cols), what: OpClearWhat::Style });
            let lines = &styles[start..start + len];
            for (i, j, h, w) in blocks(len, self.cols, |i, j| lines[i][j]) {
                if let Some(style) = lines[i][j] { ops.push(Op::Style { at: self.range(start + i, j, h, w), style: style.clone() }); }
            }
        }
    }
}

fn bounded(a: &Area) -> R<()> { check(!a.all_rows && !a.all_cols && a.size() <= MANY, Refusal::Limit) }

pub fn ops_for_copy(live: &Live, from: &Range, to: &CellRef, what: &str) -> Result<Vec<Op>, Refused> { copy(live, from, to, what).map_err(refused) }

fn copy(live: &Live, from: &Range, to: &CellRef, what: &str) -> R<Vec<Op>> {
    live.index(&from.sheet)?;
    live.index(&to.sheet)?;
    let a = live.area(from)?;
    check(to.row < ROWS && u64::from(to.col) + u64::from(a.cols) <= u64::from(COLS), Refusal::BadRange)?;
    bounded(&a)?;
    check(matches!(what, "content" | "style" | "all"), Refusal::BadValue)?;
    let p = &live.pages[a.page];
    let lines = visible(p, a.row, a.rows);
    check(u64::from(to.row) + lines.len() as u64 <= u64::from(ROWS), Refusal::BadRange)?;
    let rows: Vec<u32> = (to.row..to.row + lines.len() as u32).collect();
    let target = Target { sheet: &to.sheet, rows: &rows, col: to.col, cols: a.cols as usize };
    let cols: Vec<ColId> = ids(&p.cols.slice(a.col, a.cols)).collect();
    let right = i64::from(to.col) - i64::from(a.col);
    let mut contents = Vec::with_capacity(lines.len());
    let mut styles = Vec::with_capacity(lines.len());
    for (i, &row) in lines.iter().enumerate() {
        let id = p.rows.id_at(row);
        let down = i64::from(to.row) + i as i64 - i64::from(row);
        contents.push(cols.iter().enumerate().map(|(j, &c)| {
            p.cell(id, c).and_then(|d| d.content.as_ref()).map(|v| shifted(v, p, row, a.col + j as u32, down, right))
        }).collect::<Vec<_>>());
        styles.push(cols.iter().map(|&c| p.cell(id, c).and_then(|d| d.style.as_deref())).collect::<Vec<_>>());
    }
    let mut ops = Vec::new();
    if what != "style" { target.contents(&contents, &mut ops); }
    // Where people may only fill in, only what is in the cells comes along.
    let shut = live.page(&to.sheet).is_some_and(|p| p.locked);
    if what != "content" && !(shut && what == "all") { target.styles(&styles, &mut ops); }
    Ok(ops)
}

/// How one line of cells carries on. Index 0 is its first cell; before it is negative.
enum Series {
    Number { first: f64, step: f64, date: bool },
    Numbered { prefix: String, first: i64, step: i64, width: usize },
    Named { list: Vec<&'static str>, first: i64, step: i64, shape: fn(&str) -> String },
    Repeat,
}

fn equal_steps<T: Copy, D: Copy>(values: &[T], between: impl Fn(T, T) -> D, same: impl Fn(D, D) -> bool) -> Option<D> {
    let step = between(values[0], values[1]);
    values.windows(2).all(|w| same(between(w[0], w[1]), step)).then_some(step)
}
fn as_written(s: &str) -> String { s.to_string() }
fn small(s: &str) -> String { s.to_lowercase() }
fn capitals(s: &str) -> String { s.to_uppercase() }

fn series(line: &[Option<&Content>], region: &str) -> Series {
    let n = line.len();
    let numbers: Option<Vec<f64>> = line.iter().map(|c| match c { Some(Content::Number { v }) => Some(*v), _ => None }).collect();
    let dates: Option<Vec<f64>> = line.iter().map(|c| match c { Some(Content::Date { v }) => Some(*v), _ => None }).collect();
    let near = |a: f64, b: f64| (a - b).abs() <= 1e-9 * a.abs().max(b.abs()).max(1.0);
    for (values, date) in [(numbers, false), (dates, true)] {
        let Some(values) = values else { continue };
        if n == 1 { return if date { Series::Number { first: values[0], step: 1.0, date } } else { Series::Repeat }; }
        return match equal_steps(&values, |a, b| b - a, near) {
            Some(_) => Series::Number { first: values[0], step: (values[n - 1] - values[0]) / (n - 1) as f64, date },
            None => Series::Repeat,
        };
    }
    let Some(texts) = line.iter().map(|c| match c { Some(Content::Text { v }) => Some(v.as_str()), _ => None }).collect::<Option<Vec<&str>>>() else {
        return Series::Repeat;
    };
    if texts.is_empty() { return Series::Repeat; }

    // Day and month names. The lists are tried in turn, so a single "May" is taken as a full name.
    let calendar = words::calendar(region);
    for k in [0, 2, 1, 3] {
        let list: Vec<&'static str> = calendar.lists[k].split(' ').collect();
        let found: Option<Vec<i64>> = texts.iter()
            .map(|t| list.iter().position(|w| w.to_lowercase() == t.to_lowercase()).map(|i| i as i64)).collect();
        let Some(found) = found else { continue };
        let len = list.len() as i64;
        let step = if n == 1 { Some(1) } else { equal_steps(&found, |a, b| (b - a).rem_euclid(len), |a, b| a == b) };
        let first = texts[0];
        let shape = if first == small(first) && first != capitals(first) { small }
            else if first == capitals(first) && first != small(first) { capitals }
            else { as_written };
        return match step { Some(step) => Series::Named { list, first: found[0], step, shape }, None => Series::Repeat };
    }

    // Text ending in a whole number.
    let split = |t: &str| {
        let prefix = t.trim_end_matches(|c: char| c.is_ascii_digit());
        let digits = &t[prefix.len()..];
        (!digits.is_empty() && digits.len() <= 15).then(|| (prefix.to_string(), digits.to_string()))
    };
    let Some(parts) = texts.iter().map(|t| split(t)).collect::<Option<Vec<_>>>() else { return Series::Repeat };
    if parts.iter().any(|p| p.0 != parts[0].0) { return Series::Repeat; }
    let values: Vec<i64> = parts.iter().filter_map(|p| p.1.parse().ok()).collect();
    let step = if n == 1 { Some(1) } else { equal_steps(&values, |a, b| b - a, |a, b| a == b) };
    let width = if parts[0].1.starts_with('0') { parts[0].1.len() } else { 0 };
    match step {
        Some(step) => Series::Numbered { prefix: parts[0].0.clone(), first: values[0], step, width },
        None => Series::Repeat,
    }
}
impl Series {
    fn value(&self, i: i64) -> Option<Content> {
        match self {
            // Fifteen figures, so that steps of 0.1 don't show their binary leftovers.
            Series::Number { first, step, date } => {
                let exact = first + step * i as f64;
                let v = if exact.is_finite() { crate::num::rounded(exact, 0) } else { exact };
                Some(if *date { Content::Date { v } } else { Content::Number { v } })
            }
            Series::Numbered { prefix, first, step, width } => {
                // In two parts of which one has nine digits, as so many large steps may not fit in one number.
                const NINE: i64 = 1_000_000_000;
                let low = first % NINE + step % NINE * i;
                let (mut high, mut low) = (first / NINE + step / NINE * i + low.div_euclid(NINE), low.rem_euclid(NINE));
                if high < 0 { (high, low) = if low == 0 { (-high, 0) } else { (-high - 1, NINE - low) } }
                let digits = if high > 0 { format!("{high}{low:09}") } else { low.to_string() };
                Some(Content::Text { v: format!("{prefix}{digits:0>width$}") })
            }
            Series::Named { list, first, step, shape } => {
                let k = (first + step * i).rem_euclid(list.len() as i64);
                Some(Content::Text { v: shape(list[k as usize]) })
            }
            Series::Repeat => None,
        }
    }
}

pub fn ops_for_fill(live: &Live, from: &Range, to: &Range) -> Result<Vec<Op>, Refused> { fill(live, from, to).map_err(refused) }

fn fill(live: &Live, from: &Range, to: &Range) -> R<Vec<Op>> {
    live.index(&from.sheet)?;
    live.index(&to.sheet)?;
    let (a, b) = (live.area(from)?, live.area(to)?);
    let (a_end, b_end) = ((a.row + a.rows, a.col + a.cols), (b.row + b.rows, b.col + b.cols));
    let holds = a.page == b.page && b.row <= a.row && b.col <= a.col && b_end.0 >= a_end.0 && b_end.1 >= a_end.1;
    check(holds, Refusal::BadRange)?;
    let same_cols = a.col == b.col && a.cols == b.cols;
    let same_rows = a.row == b.row && a.rows == b.rows;
    if same_cols && same_rows { return Ok(Vec::new()); }
    let down = same_cols && (a.row == b.row || a_end.0 == b_end.0);
    let across = same_rows && (a.col == b.col || a_end.1 == b_end.1);
    check(down || across, Refusal::BadRange)?;
    bounded(&b)?;
    let p = &live.pages[a.page];
    let back = if down { b.row < a.row } else { b.col < a.col };

    // Positions along the fill and beside it.
    let along: Vec<u32> = if down { visible(p, a.row, a.rows) } else { (a.col..a_end.1).collect() };
    let beside: Vec<u32> = if down { (a.col..a_end.1).collect() } else { visible(p, a.row, a.rows) };
    let goal: Vec<u32> = match (down, back) {
        (true, false) => visible(p, a_end.0, b_end.0 - a_end.0),
        (true, true) => visible(p, b.row, a.row - b.row),
        (false, false) => (a_end.1..b_end.1).collect(),
        (false, true) => (b.col..a.col).collect(),
    };
    let n = along.len() as i64;
    if n == 0 || goal.is_empty() || beside.is_empty() { return Ok(Vec::new()); }

    let cell = |i: u32, k: u32| {
        let (row, col) = if down { (i, k) } else { (k, i) };
        p.cell(p.rows.id_at(row), p.cols.id_at(col))
    };
    // lines[k][g]: what the g-th goal position of line k gets.
    let lines: Vec<Vec<(Option<Content>, Option<&Style>)>> = beside.iter().map(|&k| {
        let source: Vec<Option<&Content>> = along.iter().map(|&i| cell(i, k).and_then(|d| d.content.as_ref())).collect();
        let series = series(&source, live.region());
        goal.iter().enumerate().map(|(g, &at)| {
            // Which place in the line this is, counting on from the source.
            let index = if back { g as i64 - goal.len() as i64 } else { n + g as i64 };
            let s = index.rem_euclid(n) as usize;
            let content = series.value(index).or_else(|| source[s].map(|v| {
                let moved = i64::from(at) - i64::from(along[s]);
                if down { shifted(v, p, along[s], k, moved, 0) } else { shifted(v, p, k, along[s], 0, moved) }
            }));
            (content, cell(along[s], k).and_then(|d| d.style.as_deref()))
        }).collect()
    }).collect();

    let (rows, cols) = if down { (&goal, &beside) } else { (&beside, &goal) };
    let target = Target { sheet: &to.sheet, rows, col: cols[0], cols: cols.len() };
    let at = |i: usize, j: usize| if down { &lines[j][i] } else { &lines[i][j] };
    let contents: Vec<Vec<_>> = (0..rows.len()).map(|i| (0..cols.len()).map(|j| at(i, j).0.clone()).collect()).collect();
    let styles: Vec<Vec<_>> = (0..rows.len()).map(|i| (0..cols.len()).map(|j| at(i, j).1).collect()).collect();
    let mut ops = Vec::new();
    target.contents(&contents, &mut ops);
    if !live.page(&to.sheet).is_some_and(|p| p.locked) { target.styles(&styles, &mut ops); }
    Ok(ops)
}

pub fn ops_for_type_all(live: &Live, at: &[Range], from: &CellRef, content: &Content) -> Result<Vec<Op>, Refused> {
    type_all(live, at, from, content).map_err(refused)
}

fn type_all(live: &Live, at: &[Range], from: &CellRef, content: &Content) -> R<Vec<Op>> {
    let home = live.index(&from.sheet)?;
    for r in at { live.index(&r.sheet)?; }
    let areas: Vec<Area> = at.iter().map(|r| live.area(r)).collect::<R<_>>()?;
    check(from.row < ROWS && from.col < COLS, Refusal::BadRange)?;
    areas.iter().try_for_each(bounded)?;
    if areas.iter().map(Area::size).sum::<u64>() > MANY { return Err(refusal(Refusal::Limit)); }
    let p = &live.pages[home];
    let typed = |row: u32, col: u32| {
        shifted(content, p, from.row, from.col, i64::from(row) - i64::from(from.row), i64::from(col) - i64::from(from.col))
    };
    let mut ops = Vec::new();
    for (a, range) in areas.iter().zip(at) {
        let rows = visible(&live.pages[a.page], a.row, a.rows);
        for (start, len) in stretches(&rows) {
            let cells = rows[start..start + len].iter().map(|&r| (a.col..a.col + a.cols).map(|c| typed(r, c)).collect()).collect();
            let at = Range { sheet: range.sheet.clone(), row: rows[start], col: a.col, rows: Some(len as u32), cols: Some(a.cols) };
            ops.push(Op::Set { at, cells });
        }
    }
    // The cell that was typed in gets the text even if nothing selected covers it.
    let covered = areas.iter().any(|a| a.page == home && a.holds(from.row, from.col) && !visible(p, from.row, 1).is_empty());
    if !covered {
        let at = Range { sheet: from.sheet.clone(), row: from.row, col: from.col, rows: Some(1), cols: Some(1) };
        ops.push(Op::Set { at, cells: vec![vec![content.clone()]] });
    }
    Ok(ops)
}
