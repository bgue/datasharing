//! Packet B's tests.
//!
//! Reference rewriting and name checks belong to packet A, so a small stand-in (single A1 references, plain names) takes
//! their place here. Every case in operations.json needs only what the stand-in can do. Once `patter` is finished, run
//! `GRIDLET_REAL_PATTER=1 cargo test --test book` to use the real thing instead. Typed text in the fixtures' sketches is
//! always read by the stand-in below.
//!
//! Speeds: `cargo test --release --test book -- --ignored --nocapture`.
use gridlet_core::book::*;
use gridlet_core::c1::*;
use gridlet_core::patter::{Change, Place};
use serde_json::{json, Value as Json};
use std::collections::BTreeMap;

const ROWS: u32 = 1_048_576;
const COLS: u32 = 16_384;

// ---- the stand-in for packet A

fn stand_in() {
    let real = std::env::var_os("GRIDLET_REAL_PATTER").is_some();
    use_stand_in((!real).then_some(StandIn { rewrite, good_name }));
}

fn good_name(n: &str) -> bool {
    let reserved = "and or not is if then else otherwise yes no true false blank contains";
    let side = |s: &str, f: fn(char) -> bool| { let s = s.trim_start_matches('$'); !s.is_empty() && s.chars().all(f) };
    let pair = n.split_once(':').is_some_and(|(a, b)| {
        (side(a, |c| c.is_ascii_alphabetic()) && side(b, |c| c.is_ascii_alphabetic())) || (side(a, |c| c.is_ascii_digit()) && side(b, |c| c.is_ascii_digit()))
    });
    !n.is_empty() && n.chars().count() <= 100 && n.trim() == n && !n.contains(['[', ']', '"', '!', '\'', '\n'])
        && !n.starts_with(|c: char| c.is_ascii_digit()) && a1(n).is_none() && !pair && !reserved.split(' ').any(|r| r.eq_ignore_ascii_case(n))
}
fn write_name(n: &str) -> String {
    let plain = n.chars().all(|c| c.is_alphanumeric() || c == '_');
    if plain { n.to_string() } else { format!("[{n}]") }
}

#[derive(Clone, Copy)]
struct Ref { row: i64, col: i64, fix_row: bool, fix_col: bool }
fn a1(s: &str) -> Option<Ref> {
    let (fix_col, s) = match s.strip_prefix('$') { Some(r) => (true, r), None => (false, s) };
    let letters: String = s.chars().take_while(char::is_ascii_alphabetic).collect();
    let s = &s[letters.len()..];
    let (fix_row, s) = match s.strip_prefix('$') { Some(r) => (true, r), None => (false, s) };
    if letters.is_empty() || letters.len() > 3 || s.is_empty() || !s.chars().all(|c| c.is_ascii_digit()) { return None; }
    let col = letters.chars().fold(0i64, |n, c| n * 26 + i64::from(c.to_ascii_uppercase() as u8 - b'A') + 1) - 1;
    let row = s.parse::<i64>().ok()? - 1;
    (col < i64::from(COLS) && row >= 0 && row < i64::from(ROWS)).then_some(Ref { row, col, fix_row, fix_col })
}
fn letters(mut col: i64) -> String {
    let mut out = String::new();
    loop {
        out.insert(0, (b'A' + (col % 26) as u8) as char);
        col = col / 26 - 1;
        if col < 0 { return out; }
    }
}
fn written(r: Ref) -> String {
    if r.row < 0 || r.col < 0 || r.row >= i64::from(ROWS) || r.col >= i64::from(COLS) { return "#REF!".into(); }
    format!("{}{}{}{}", if r.fix_col { "$" } else { "" }, letters(r.col), if r.fix_row { "$" } else { "" }, r.row + 1)
}

fn rewrite(text: &str, place: &Place, change: &Change) -> Option<String> {
    let column_of = |sheet: &str, name: &str| {
        (place.columns)(sheet).and_then(|c| c.into_iter().find(|c| c.1.eq_ignore_ascii_case(name)).map(|c| c.0))
    };
    let mut out = String::new();
    let mut rest = text;
    let mut sheet: Option<String> = None;
    while let Some(c) = rest.chars().next() {
        let word_like = |c: char| c.is_alphanumeric() || c == '_' || c == '$';
        let len = if c == '"' || c == '\'' || c == '[' {
            let close = if c == '[' { ']' } else { c };
            rest[1..].find(close).map_or(rest.len(), |i| i + 2)
        } else if rest.starts_with("#REF!") {
            5
        } else if word_like(c) {
            rest.find(|c| !word_like(c)).unwrap_or(rest.len())
        } else {
            c.len_utf8()
        };
        let (token, tail) = rest.split_at(len);
        rest = tail;
        let name = if c == '[' { Some(&token[1..token.len() - 1]) } else if word_like(c) { Some(token) } else { None };
        let Some(name) = name else { out.push_str(token); continue };
        if let Some(after) = rest.strip_prefix('!') {
            sheet = Some(name.to_string());
            rest = after;
            continue;
        }
        let prefix = sheet.take();
        let on = prefix.clone().unwrap_or_else(|| place.sheet.to_string());
        let is = |other: &str| on.eq_ignore_ascii_case(other);
        let call = rest.trim_start().starts_with('(');
        let cell = if c == '[' { None } else { a1(token) };
        let mut shown = prefix.clone();
        let mut new = token.to_string();
        match (cell, change) {
            (Some(mut r), Change::Insert { sheet, rows, at, count }) if is(sheet) => {
                let x = if *rows { &mut r.row } else { &mut r.col };
                if *x >= i64::from(*at) { *x += i64::from(*count); new = written(r); }
            }
            (Some(mut r), Change::Delete { sheet, rows, at, count }) if is(sheet) => {
                let x = if *rows { &mut r.row } else { &mut r.col };
                let (p, n) = (i64::from(*at), i64::from(*count));
                if *x >= p + n { *x -= n; new = written(r); } else if *x >= p { new = "#REF!".into(); shown = None; }
            }
            (Some(r), Change::Move { from_sheet, row, col, rows, cols, to_sheet, to_row, to_col, moved }) => {
                let inside = is(from_sheet) && r.row >= i64::from(*row) && r.row < i64::from(row + rows)
                    && r.col >= i64::from(*col) && r.col < i64::from(col + cols);
                if inside {
                    let mut r = r;
                    r.row += i64::from(*to_row) - i64::from(*row);
                    r.col += i64::from(*to_col) - i64::from(*col);
                    new = written(r);
                    // The sheet is named only where it has to be.
                    let host = if *moved { to_sheet.as_str() } else { place.sheet };
                    if prefix.is_some() || !to_sheet.eq_ignore_ascii_case(host) { shown = Some(to_sheet.clone()); }
                } else if *moved && prefix.is_none() && !from_sheet.eq_ignore_ascii_case(to_sheet) {
                    shown = Some(from_sheet.clone());
                }
            }
            (Some(mut r), Change::Copy { down, right }) => {
                if !r.fix_row { r.row += down; }
                if !r.fix_col { r.col += right; }
                new = written(r);
                if new == "#REF!" { shown = None; }
            }
            (Some(mut r), Change::SortRow { from, to }) if is(place.sheet) && !r.fix_row && r.row == i64::from(*from) => {
                r.row = i64::from(*to);
                new = written(r);
            }
            (Some(mut r), Change::Headings { by }) if place.in_rule && !r.fix_row => {
                r.row += by;
                new = written(r);
            }
            (None, Change::Delete { sheet, rows: false, at, count }) if !call && is(sheet) => {
                if column_of(sheet, name).is_some_and(|p| p >= *at && p < at + count) { new = "#REF!".into(); shown = None; }
            }
            (None, Change::Move { from_sheet, to_sheet, moved: true, .. }) if !call && prefix.is_none() => {
                if !from_sheet.eq_ignore_ascii_case(to_sheet) && column_of(from_sheet, name).is_some() { shown = Some(from_sheet.clone()); }
            }
            (None, Change::RenameColumn { sheet, from, to }) if !call && is(sheet) && name.eq_ignore_ascii_case(from) => new = write_name(to),
            (None, Change::RenameRange { from, to }) if !call && prefix.is_none() && name.eq_ignore_ascii_case(from)
                && column_of(place.sheet, name).is_none() => new = write_name(to),
            _ => {}
        }
        match change {
            Change::RenameSheet { from, to } if shown.as_deref().is_some_and(|s| s.eq_ignore_ascii_case(from)) => shown = Some(to.clone()),
            Change::RemoveSheet { name } if shown.as_deref().is_some_and(|s| s.eq_ignore_ascii_case(name)) => {
                new = "#REF!".into();
                shown = None;
            }
            _ => {}
        }
        if let Some(s) = shown { out.push_str(&s); out.push('!'); }
        out.push_str(&new);
    }
    (out != text).then_some(out)
}

fn typed(text: &str) -> Content {
    if let Some(f) = text.strip_prefix('=').filter(|f| !f.is_empty()) {
        return Content::Formula { src: Source { text: f.into(), dialect: SourceDialect::Patter } };
    }
    if let Some(t) = text.strip_prefix('\'') { return Content::Text { v: t.into() }; }
    if let Ok(v) = text.parse::<f64>() { return Content::Number { v }; }
    if text.eq_ignore_ascii_case("true") || text.eq_ignore_ascii_case("false") { return Content::Bool { v: text.eq_ignore_ascii_case("true") }; }
    Content::Text { v: text.into() }
}

// ---- books for tests

fn book(sheets: &[(&str, &str)]) -> Book {
    let sheets: Vec<Json> = sheets.iter().map(|(id, name)| json!({
        "id": id, "name": name, "rowOrder": [{"from": 0, "count": ROWS}], "colOrder": [{"from": 0, "count": COLS}],
        "nextRow": ROWS, "nextCol": COLS, "headings": 0, "frozenRows": 0, "frozenCols": 0,
        "columns": [], "rows": [], "hidden": [], "cells": [], "whens": [], "buttons": []
    })).collect();
    serde_json::from_value(json!({"gridlet": "0.1", "name": "Book", "region": "en-US", "sheets": sheets, "names": [], "looks": [], "scripts": []})).unwrap()
}
fn live(book: Book) -> Live { Live::new(book).unwrap() }

/// A fixture's sketch as a book. Row and column ids are their positions.
fn sketched(s: &Json) -> Book {
    let mut b = book(&[("s1", "Shop")]);
    let sheet = &mut b.sheets[0];
    let object = |k: &str| s.get(k).and_then(Json::as_object).cloned().unwrap_or_default();
    let spot = |a: &str| { let r = a1(a).unwrap(); (r.row as u32, r.col as u32) };
    let column = |letter: &str| a1(&format!("{letter}1")).unwrap().col as u32;
    let style = |j: &Json| serde_json::from_value::<Style>(j.clone()).unwrap();
    let source = |t: &str| Source { text: t.into(), dialect: SourceDialect::Patter };
    let mut cells: BTreeMap<(u32, u32), Cell> = BTreeMap::new();
    let cell = |cells: &mut BTreeMap<(u32, u32), Cell>, at: (u32, u32), f: &dyn Fn(&mut Cell)| {
        f(cells.entry(at).or_insert(Cell { row: at.0, col: at.1, content: None, style: None, last: None }));
    };
    for (a, v) in object("cells") { cell(&mut cells, spot(&a), &|c| c.content = Some(typed(v.as_str().unwrap()))); }
    for a in s.get("blanks").and_then(Json::as_array).into_iter().flatten() {
        cell(&mut cells, spot(a.as_str().unwrap()), &|c| c.content = Some(Content::Blank {}));
    }
    for (a, v) in object("styles") { let st = style(&v); cell(&mut cells, spot(&a), &|c| c.style = Some(st.clone())); }
    sheet.cells = cells.into_values().collect();
    let mut columns: BTreeMap<u32, Column> = BTreeMap::new();
    let mut col = |l: &str| -> u32 {
        let id = column(l);
        columns.entry(id).or_insert(Column { id, name: None, px: None, style: None, rule: None, total: None, checks: None, keep: None, beside: None });
        id
    };
    let rules: Vec<(u32, String)> = object("rules").iter().map(|(l, v)| (col(l), v.as_str().unwrap().into())).collect();
    let names: Vec<(u32, String)> = object("columns").iter().map(|(l, v)| (col(l), v.as_str().unwrap().into())).collect();
    let styles: Vec<(u32, Style)> = object("colStyles").iter().map(|(l, v)| (col(l), style(v))).collect();
    let keeps: Vec<(u32, Condition)> = object("keep").iter().map(|(l, v)| (col(l), serde_json::from_value(v.clone()).unwrap())).collect();
    for (i, t) in rules { columns.get_mut(&i).unwrap().rule = Some(source(&t)); }
    for (i, n) in names { columns.get_mut(&i).unwrap().name = Some(n); }
    for (i, st) in styles { columns.get_mut(&i).unwrap().style = Some(st); }
    for (i, k) in keeps { columns.get_mut(&i).unwrap().keep = Some(k); }
    sheet.columns = columns.into_values().collect();
    sheet.rows = object("rowStyles").iter().map(|(r, v)| Row { id: r.parse::<u32>().unwrap() - 1, px: None, style: Some(style(v)) }).collect();
    sheet.hidden = s.get("hidden").and_then(Json::as_array).into_iter().flatten().map(|h| Run { from: h.as_u64().unwrap() as u32, count: 1 }).collect();
    sheet.headings = s.get("headings").and_then(Json::as_u64).unwrap_or(0) as u32;
    sheet.style = s.get("sheetStyle").map(style);
    b.names = object("names").iter().map(|(n, a)| {
        let (row, col) = spot(a.as_str().unwrap());
        NamedRange { name: n.clone(), at: Range { sheet: "s1".into(), row, col, rows: Some(1), cols: Some(1) } }
    }).collect();
    b
}

fn without_next(mut b: Book) -> Book {
    for s in &mut b.sheets { s.nextRow = 0; s.nextCol = 0; }
    b
}
/// The book with ids turned into positions, to compare with a sketch.
fn by_position(live: &Live) -> Book {
    let mut b = without_next(live.save());
    for s in &mut b.sheets {
        let row = |id| live.row_at(&s.id, id).unwrap();
        let col = |id| live.col_at(&s.id, id).unwrap();
        for c in &mut s.cells { c.row = row(c.row); c.col = col(c.col); }
        for r in &mut s.rows { r.id = row(r.id); }
        for c in &mut s.columns { c.id = col(c.id); }
        s.rowOrder = vec![Run { from: 0, count: ROWS }];
        s.colOrder = vec![Run { from: 0, count: COLS }];
    }
    b
}
fn tx(id: &str, ops: Vec<Op>) -> Transaction { Transaction { id: id.into(), by: By::User, label: String::new(), ops, now: 46000.0, seed: 1 } }
fn ops(j: Json) -> Vec<Op> { serde_json::from_value(j).unwrap() }
fn apply(l: &mut Live, id: &str, o: Vec<Op>) -> Touched {
    match l.apply(&tx(id, o)) { Ok(t) => t, Err(e) => panic!("refused: {:?} at {}: {}", e.why, e.op, e.message) }
}
fn refused(l: &mut Live, o: Json) -> Refusal {
    let before = l.save();
    let why = l.apply(&tx("no", ops(o))).expect_err("should be refused").why;
    assert_eq!(l.save(), before, "a refusal changed the book");
    why
}
fn range(sheet: &str, row: u32, col: u32, rows: u32, cols: u32) -> Range { Range { sheet: sheet.into(), row, col, rows: Some(rows), cols: Some(cols) } }
fn number(v: f64) -> Content { Content::Number { v } }
fn text(v: &str) -> Content { Content::Text { v: v.into() } }
fn set(l: &mut Live, sheet: &str, a: &str, t: &str) {
    let r = a1(a).unwrap();
    apply(l, "set", vec![Op::Set { at: range(sheet, r.row as u32, r.col as u32, 1, 1), cells: vec![vec![typed(t)]] }]);
}
/// What a cell holds, as typed.
fn get(l: &Live, sheet: &str, a: &str) -> String {
    let r = a1(a).unwrap();
    match l.content(sheet, r.row as u32, r.col as u32) {
        None => String::new(),
        Some(Content::Blank {}) => "(blank)".into(),
        Some(Content::Number { v }) | Some(Content::Date { v }) => v.to_string(),
        Some(Content::Text { v }) => v.clone(),
        Some(Content::Bool { v }) => v.to_string(),
        Some(Content::Formula { src }) => format!("={}", src.text),
    }
}

// ---- the fixtures

#[test]
fn operation_fixtures() {
    stand_in();
    let file: Json = serde_json::from_str(include_str!("../../contracts/fixtures/operations.json")).unwrap();
    let cases = file["cases"].as_array().unwrap();
    let mut failed = Vec::new();
    for case in cases {
        let name = case["name"].as_str().unwrap();
        let run = std::panic::catch_unwind(|| one_case(case));
        if run.is_err() { failed.push(name); }
    }
    assert!(failed.is_empty(), "failed: {failed:?}");
    println!("{} fixture cases", cases.len());
}
fn one_case(case: &Json) {
    let base = sketched(&case["start"]);
    let mut l = live(base.clone());
    let start = l.save();
    let t = tx("t1", ops(case["ops"].clone()));
    if let Some(why) = case.get("refused") {
        let e = l.apply(&t).expect_err("should be refused");
        assert_eq!(serde_json::to_value(e.why).unwrap(), *why);
        assert_eq!(u64::from(e.op), case.get("op").and_then(Json::as_u64).unwrap_or(0));
        assert!(!e.message.is_empty());
        assert_eq!(l.save(), start);
        assert!(l.undo().is_none());
        return;
    }
    l.apply(&t).map_err(|e| e.message).unwrap();
    assert_eq!(by_position(&l), by_position(&live(sketched(&case["end"]))));
    if let Some(ids) = case.get("rowIds") {
        for (row, id) in ids.as_array().unwrap().iter().enumerate() {
            assert_eq!(l.row_id("s1", row as u32), id.as_u64().map(|i| i as u32));
        }
    }
    let end = l.save();
    assert_eq!(l.undo().unwrap().0, "t1");
    assert_eq!(without_next(l.save()), without_next(start.clone()));
    assert_eq!(l.redo().unwrap().0, "t1");
    assert_eq!(l.save(), end);

    let mut again = live(base);
    for e in [JournalEntry::Do { tx: t }, JournalEntry::Undo { tx: "t1".into() }, JournalEntry::Redo { tx: "t1".into() }] {
        again.replay(&e).unwrap();
    }
    assert_eq!(again.save(), end);
    again.undo().unwrap();
    assert_eq!(without_next(again.save()), without_next(start));
}

// ---- what the fixtures don't reach

#[test]
fn refusals() {
    stand_in();
    let mut l = live(book(&[("s1", "Shop"), ("s2", "Other")]));
    set(&mut l, "s1", "A1", "1");
    let at = |rows: Json, cols: Json| json!({"sheet": "s1", "row": 0, "col": 0, "rows": rows, "cols": cols});
    let one = at(json!(1), json!(1));
    use Refusal::*;
    for (o, why) in [
        (json!({"op": "set", "at": at(json!(null), json!(1)), "cells": []}), Limit),
        (json!({"op": "set", "at": at(json!(0), json!(1)), "cells": []}), BadRange),
        (json!({"op": "set", "at": one, "cells": [[{"t": "text", "v": "x".repeat(32768)}]]}), Limit),
        (json!({"op": "style", "at": one, "style": {"size": 401}}), BadValue),
        (json!({"op": "style", "at": one, "style": {"ink": "red"}}), BadValue),
        (json!({"op": "style", "at": one, "style": {"look": "nope"}}), BadValue),
        (json!({"op": "rule", "sheet": "s1", "column": COLS, "src": null}), Unknown),
        (json!({"op": "name", "target": {"target": "sheet", "sheet": "s1"}, "to": null}), BadName),
        (json!({"op": "name", "target": {"target": "sheet", "sheet": "s1"}, "to": "OTHER"}), NameTaken),
        (json!({"op": "name", "target": {"target": "range", "name": "gone"}, "to": "x"}), Unknown),
        (json!({"op": "freeze", "sheet": "s1", "rows": 1001, "cols": 0}), BadRange),
        (json!({"op": "headings", "sheet": "s1", "rows": 101}), BadRange),
        (json!({"op": "size", "sheet": "s1", "axis": "row", "at": 0, "count": 1, "px": 3}), BadValue),
        (json!({"op": "sheet", "do": "add", "id": "s1", "name": "New"}), BadValue),
        (json!({"op": "sheet", "do": "add", "id": "s3"}), BadName),
        (json!({"op": "sheet", "do": "add", "id": "s3", "name": "shop"}), NameTaken),
        (json!({"op": "looks", "name": "a", "style": null}), Unknown),
        (json!({"op": "when", "id": "w", "style": {}}), BadValue),
        (json!({"op": "check", "sheet": "s1", "column": 0, "checks": [{"check": "pattern", "regex": "a)|(b"}]}), BadValue),
        (json!({"op": "button", "sheet": "s1", "id": "b", "label": null}), Unknown),
        (json!({"op": "script", "id": "m", "source": "x".repeat(1_000_001)}), Limit),
        (json!({"op": "setting", "key": "region", "value": "xx-XX"}), BadValue),
        (json!({"op": "move", "from": one, "to": {"sheet": "s1", "row": ROWS, "col": 0}}), BadRange),
    ] {
        assert_eq!(refused(&mut l, json!([o.clone()])), why, "{o:.200}");
    }
    // Ids handed out by a refused transaction are handed out again, or replay would not match.
    let insert = json!({"op": "insert", "sheet": "s1", "axis": "row", "at": 0, "count": 1, "ids": [{"from": ROWS, "count": 1}]});
    let add = json!({"op": "sheet", "do": "add", "id": "s3", "name": "Three"});
    assert_eq!(refused(&mut l, json!([insert.clone(), add.clone(), {"op": "headings", "sheet": "zz", "rows": 0}])), Unknown);
    apply(&mut l, "a", ops(json!([insert, add])));
    // But not after an undo.
    l.undo().unwrap();
    assert_eq!(l.sheet_info("s1").unwrap().next_row, ROWS + 1);
    assert_eq!(refused(&mut l, json!([{"op": "sheet", "do": "add", "id": "s3", "name": "Three"}])), BadValue);
}

#[test]
fn columns_beside_the_sheet_stay_what_they_are() {
    let mut l = live(book(&[("s1", "Shop")]));
    let beside = |l: &Live| l.outline(&|_| 0).sheets[0].columns.iter().filter_map(|c| Some((c.at, c.beside? == OutlineColumnBeside::Folded))).collect::<Vec<_>>();
    apply(&mut l, "t1", ops(json!([{"op": "beside", "sheet": "s1", "at": 2, "count": 2, "how": "folded"}])));
    assert_eq!(beside(&l), [(2, true), (3, true)]);
    // They move with their columns, go with them, and come back.
    apply(&mut l, "t2", ops(json!([{"op": "insert", "sheet": "s1", "axis": "column", "at": 0, "count": 1, "ids": [{"from": 16384, "count": 1}]}])));
    assert_eq!(beside(&l), [(3, true), (4, true)]);
    apply(&mut l, "t3", ops(json!([{"op": "delete", "sheet": "s1", "axis": "column", "at": 3, "count": 1, "ids": [{"from": 16385, "count": 1}]}])));
    assert_eq!(beside(&l), [(3, true)]);
    l.undo();
    assert_eq!(beside(&l), [(3, true), (4, true)]);
    apply(&mut l, "t4", ops(json!([{"op": "beside", "sheet": "s1", "at": 3, "count": 1, "how": "open"}, {"op": "beside", "sheet": "s1", "at": 4, "count": 1, "how": null}])));
    assert_eq!(beside(&l), [(3, false)]);
    assert_eq!(beside(&live(l.save())), [(3, false)]);
    assert_eq!(refused(&mut l, json!([{"op": "beside", "sheet": "s1", "at": 0, "count": 101, "how": "open"}])), Refusal::Limit);
    assert_eq!(refused(&mut l, json!([{"op": "beside", "sheet": "s1", "at": 16383, "count": 2, "how": "open"}])), Refusal::BadRange);
}
#[test]
fn history_holds_200_steps_and_the_journal_must_fit() {
    stand_in();
    let mut l = live(book(&[("s1", "Shop")]));
    for i in 0..205 { apply(&mut l, &format!("t{i}"), vec![Op::Set { at: range("s1", i, 0, 1, 1), cells: vec![vec![number(1.0)]] }]); }
    let mut undone = 0;
    while l.undo().is_some() { undone += 1; }
    assert_eq!(undone, 200);
    assert_eq!(l.sheet_info("s1").unwrap().data, (0, 5));
    let before = l.save();
    assert!(l.replay(&JournalEntry::Undo { tx: "t0".into() }).is_err());
    assert!(l.replay(&JournalEntry::Redo { tx: "t9".into() }).is_err());
    assert_eq!(l.save(), before);
}

#[test]
fn styles_cross_and_combine() {
    stand_in();
    let mut l = live(book(&[("s1", "Shop")]));
    let column = json!({"sheet": "s1", "row": 0, "col": 1, "rows": null, "cols": 1});
    let row = json!({"sheet": "s1", "row": 2, "col": 0, "rows": 1, "cols": null});
    apply(&mut l, "a", ops(json!([
        {"op": "looks", "name": "Head", "style": {"bold": true, "ink": "#ff0000"}},
        {"op": "style", "at": row, "style": {"look": "head", "italic": true}},
        {"op": "style", "at": column, "style": {"italic": false, "underline": null}},
    ])));
    // The latest change shows where they cross.
    assert_eq!(l.style("s1", 2, 1).italic, Some(Some(false)));
    assert_eq!(l.style("s1", 2, 0).italic, Some(Some(true)));
    assert_eq!(l.style("s1", 2, 0).bold, Some(Some(true)));
    assert_eq!(l.save().sheets[0].cells.len(), 1);
    let with_look = l.save();
    apply(&mut l, "b", ops(json!([{"op": "looks", "name": "HEAD", "style": null}])));
    assert_eq!(l.style("s1", 2, 0).bold, None);
    assert!(l.save().sheets[0].rows[0].style.as_ref().unwrap().look.is_none());
    l.undo().unwrap();
    assert_eq!(l.save(), with_look);
}

#[test]
fn delete_and_remove_drop_and_bring_back_everything() {
    stand_in();
    let mut l = live(book(&[("s1", "Shop"), ("s2", "Other")]));
    set(&mut l, "s2", "A1", "=Shop!B2+1");
    set(&mut l, "s1", "B2", "5");
    let b2 = range("s1", 1, 1, 1, 1);
    apply(&mut l, "a", ops(json!([
        {"op": "name", "target": {"target": "column", "sheet": "s1", "column": 1}, "to": "price"},
        {"op": "rule", "sheet": "s1", "column": 1, "src": {"text": "A1", "dialect": "patter"}},
        {"op": "total", "sheet": "s1", "column": 1, "src": {"text": "sum(price)", "dialect": "patter"}},
        {"op": "check", "sheet": "s1", "column": 1, "checks": [{"check": "needed"}]},
        {"op": "size", "sheet": "s1", "axis": "column", "at": 1, "count": 1, "px": 90},
        {"op": "size", "sheet": "s1", "axis": "row", "at": 1, "count": 1, "px": 40},
        {"op": "filter", "sheet": "s1", "column": 1, "keep": {"is": "blank"}, "hidden": [{"from": 1, "count": 1}]},
        {"op": "name", "target": {"target": "range", "name": "", "at": b2}, "to": "tax"},
        {"op": "when", "id": "w", "at": b2, "test": {"is": "more", "than": {"t": "formula", "src": {"text": "B2", "dialect": "patter"}}}, "style": {"bold": true}},
    ])));
    let full = l.save();
    for gone in [
        json!({"op": "delete", "sheet": "s1", "axis": "column", "at": 1, "count": 1, "ids": [{"from": COLS, "count": 1}]}),
        json!({"op": "delete", "sheet": "s1", "axis": "row", "at": 1, "count": 1, "ids": [{"from": ROWS, "count": 1}]}),
        json!({"op": "sheet", "do": "remove", "id": "s1"}),
    ] {
        apply(&mut l, "d", ops(json!([gone])));
        assert_eq!(get(&l, "s2", "A1"), "=#REF!+1");
        assert!(l.names().is_empty());
        let after = l.save();
        l.undo().unwrap();
        assert_eq!(without_next(l.save()), without_next(full.clone()));
        l.redo().unwrap();
        assert_eq!(without_next(l.save()), without_next(after));
        l.undo().unwrap();
    }
}

#[test]
fn moving_to_another_sheet() {
    stand_in();
    let mut l = live(book(&[("s1", "Shop"), ("s2", "Other")]));
    set(&mut l, "s1", "A1", "=B1+C9");
    set(&mut l, "s1", "B1", "2");
    set(&mut l, "s1", "D1", "=A1+B1");
    let at = range("s1", 0, 0, 1, 2);
    apply(&mut l, "a", ops(json!([{"op": "name", "target": {"target": "range", "name": "", "at": at}, "to": "pair"}])));
    apply(&mut l, "b", vec![
        Op::When { id: "w".into(), at: Some(at.clone()), test: Some(Condition::Blank {}), style: Some(serde_json::from_value(json!({"bold": true})).unwrap()) },
        Op::Move { from: at, to: CellRef { sheet: "s2".into(), row: 4, col: 0 } },
    ]);
    assert_eq!(get(&l, "s2", "A5"), "=B5+Shop!C9");
    assert_eq!(get(&l, "s1", "D1"), "=Other!A5+Other!B5");
    assert_eq!(l.names()[0].at, range("s2", 4, 0, 1, 2));
    assert_eq!(l.sheet_info("s2").unwrap().whens[0].at.row, 4);
    assert!(l.sheet_info("s1").unwrap().whens.is_empty());
}

#[test]
fn copy() {
    stand_in();
    let mut l = live(book(&[("s1", "Shop")]));
    set(&mut l, "s1", "A1", "1");
    set(&mut l, "s1", "B1", "=A1+$A$1");
    set(&mut l, "s1", "A2", "hidden");
    set(&mut l, "s1", "A3", "3");
    set(&mut l, "s1", "D2", "old");
    apply(&mut l, "s", ops(json!([
        {"op": "style", "at": {"sheet": "s1", "row": 0, "col": 0, "rows": 1, "cols": 1}, "style": {"bold": true}},
        {"op": "rule", "sheet": "s1", "column": 4, "src": {"text": "A1", "dialect": "patter"}},
        {"op": "filter", "sheet": "s1", "column": 0, "keep": {"is": "blank"}, "hidden": [{"from": 1, "count": 1}]},
    ])));
    let o = ops_for_copy(&l, &range("s1", 0, 0, 3, 2), &CellRef { sheet: "s1".into(), row: 0, col: 3 }, "all").ok().unwrap();
    apply(&mut l, "c", o);
    assert_eq!((get(&l, "s1", "D1"), get(&l, "s1", "E1"), get(&l, "s1", "D2")), ("1".into(), "=D1+$A$1".into(), "3".into()));
    // The blank cell beside A3 arrives as nothing, so the rule fills it.
    assert_eq!(get(&l, "s1", "E2"), "");
    assert_eq!(l.style("s1", 0, 3).bold, Some(Some(true)));
    assert!(ops_for_copy(&l, &range("s1", 0, 0, 1, 1), &CellRef { sheet: "zz".into(), row: 0, col: 0 }, "all").is_err());
}

#[test]
fn fill() {
    stand_in();
    let cases: &[(&[&str], &[&str])] = &[
        (&["1"], &["1", "1"]),
        (&["1", "3"], &["5", "7"]),
        (&["0.1", "0.2"], &["0.3", "0.4"]),
        (&["1", "2", "4"], &["1", "2", "4", "1"]),
        (&["Item 1"], &["Item 2", "Item 3"]),
        (&["a07", "a09"], &["a11", "a13"]),
        (&["Mon"], &["Tue", "Wed"]),
        (&["SATURDAY"], &["SUNDAY", "MONDAY"]),
        (&["november", "december"], &["january"]),
        (&["x", "y"], &["x", "y", "x"]),
        (&["=B1", ""], &["=B3", "", "=B5"]),
    ];
    for (from, then) in cases {
        let mut l = live(book(&[("s1", "Shop")]));
        for (i, v) in from.iter().enumerate() { if !v.is_empty() { set(&mut l, "s1", &format!("A{}", i + 1), v); } }
        let n = from.len() as u32;
        let o = ops_for_fill(&l, &range("s1", 0, 0, n, 1), &range("s1", 0, 0, n + then.len() as u32, 1)).ok().unwrap();
        apply(&mut l, "f", o);
        for (i, v) in then.iter().enumerate() { assert_eq!(get(&l, "s1", &format!("A{}", from.len() + i + 1)), *v, "{from:?}"); }
    }
    // Upwards and to the left, a series runs backwards; dates go by days.
    let mut l = live(book(&[("s1", "Shop")]));
    apply(&mut l, "d", vec![Op::Set { at: range("s1", 5, 5, 1, 1), cells: vec![vec![Content::Date { v: 100.0 }]] }]);
    let o = ops_for_fill(&l, &range("s1", 5, 5, 1, 1), &range("s1", 3, 5, 3, 1)).ok().unwrap();
    apply(&mut l, "u", o);
    assert_eq!((get(&l, "s1", "F4"), get(&l, "s1", "F5")), ("98".into(), "99".into()));
    let o = ops_for_fill(&l, &range("s1", 5, 5, 1, 1), &range("s1", 5, 4, 1, 2)).ok().unwrap();
    apply(&mut l, "l", o);
    assert_eq!(get(&l, "s1", "E6"), "99");
    assert!(ops_for_fill(&l, &range("s1", 5, 5, 1, 1), &range("s1", 5, 5, 2, 2)).is_err());
}

#[test]
fn type_all() {
    stand_in();
    let mut l = live(book(&[("s1", "Shop")]));
    set(&mut l, "s1", "B1", "x");
    set(&mut l, "s1", "B4", "x");
    apply(&mut l, "h", ops(json!([{"op": "filter", "sheet": "s1", "column": 1, "keep": {"is": "blank"}, "hidden": [{"from": 1, "count": 1}]}])));
    let from = CellRef { sheet: "s1".into(), row: 2, col: 2 };
    let o = ops_for_type_all(&l, &[range("s1", 0, 2, 4, 1)], &from, &typed("=A3")).ok().unwrap();
    apply(&mut l, "t", o);
    assert_eq!([1, 2, 3, 4].map(|r| get(&l, "s1", &format!("C{r}"))), ["=A1", "", "=A3", "=A4"]);
}

#[test]
fn reads_agree_after_a_long_sort() {
    stand_in();
    let mut l = live(book(&[("s1", "Shop")]));
    let n = 20_000;
    apply(&mut l, "a", vec![Op::Set { at: range("s1", 0, 0, n, 1), cells: (0..n).map(|i| vec![number(f64::from(i))]).collect() }]);
    // Far more runs than the point where the lookup table changes kind.
    let order: Vec<Run> = (0..n).map(|i| Run { from: (i * 7919) % n, count: 1 }).collect();
    apply(&mut l, "s", vec![Op::Sort { sheet: "s1".into(), by: vec![], order }]);
    for row in [0, 1, 500, n - 1] {
        let id = l.row_id("s1", row).unwrap();
        assert_eq!(id, (row * 7919) % n);
        assert_eq!(l.row_at("s1", id), Some(row));
        assert_eq!(l.content("s1", row, 0), Some(&number(f64::from(id))));
    }
    let mut seen = 0;
    l.each_content("s1", &mut |row, _, _| { assert_eq!(row, seen); seen += 1; });
    l.undo().unwrap();
    assert_eq!(l.content("s1", 500, 0), Some(&number(500.0)));
}

// ---- random transactions

struct Random(u64);
impl Random {
    fn up_to(&mut self, n: u32) -> u32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % u64::from(n)) as u32
    }
    fn chance(&mut self, percent: u32) -> bool { self.up_to(100) < percent }
    fn pick<T: Clone>(&mut self, list: &[T]) -> T { list[self.up_to(list.len() as u32) as usize].clone() }
}

fn formula(r: &mut Random) -> Source {
    let t = r.pick(&["A1+B2", "$C$3*price", "Other!B2", "Shop!A1 + tax", "sum(B2) & \"B2\"", "[unit price]*2", "XFD1048576", "1+"]);
    Source { text: t.into(), dialect: SourceDialect::Patter }
}
fn content(r: &mut Random) -> Content {
    match r.up_to(6) {
        0 => Content::Blank {},
        1 => number(f64::from(r.up_to(9))),
        2 => text(r.pick(&["a", "Item 1", "Monday"])),
        3 => Content::Bool { v: r.chance(50) },
        _ => Content::Formula { src: formula(r) },
    }
}
fn some_style(r: &mut Random) -> Style {
    let mut j = serde_json::Map::new();
    for _ in 0..1 + r.up_to(3) {
        let (k, v) = r.pick(&[("bold", json!(true)), ("italic", json!(false)), ("locked", json!(true)), ("ink", json!("#00ff00")), ("look", json!("Head")), ("size", json!(12)), ("top", json!({"width": "thin", "colour": "#000000"}))]);
        j.insert(k.into(), if r.chance(30) { Json::Null } else { v });
    }
    if r.chance(3) { j.insert("size".into(), json!(900)); }
    serde_json::from_value(Json::Object(j)).unwrap()
}
fn sheet_id(r: &mut Random, l: &Live) -> String {
    if r.chance(3) { return "nope".into(); }
    let sheets = l.sheets();
    sheets[r.up_to(sheets.len() as u32) as usize].0.clone()
}
fn position(r: &mut Random, max: u32) -> u32 { if r.chance(4) { max - 1 - r.up_to(3) } else { r.up_to(8) } }
fn some_range(r: &mut Random, l: &Live, whole: bool) -> Range {
    let sheet = sheet_id(r, l);
    let mut out = Range { sheet, row: position(r, ROWS), col: position(r, COLS), rows: Some(1 + r.up_to(3)), cols: Some(1 + r.up_to(3)) };
    if whole && r.chance(10) { out.row = 0; out.rows = None; }
    if whole && r.chance(10) { out.col = 0; out.cols = None; }
    out
}
fn column_id(r: &mut Random, l: &Live, sheet: &str) -> ColId { l.col_id(sheet, position(r, COLS)).unwrap_or(0) }
fn data_ids(l: &Live, sheet: &str) -> Vec<RowId> {
    let Some(info) = l.sheet_info(sheet) else { return Vec::new() };
    // Rows far down make very long lists; a short one that doesn't match is refused, which is worth seeing too.
    (info.data.0..info.data.0 + info.data.1.min(40)).map(|row| l.row_id(sheet, row).unwrap()).collect()
}

fn random_op(r: &mut Random, l: &Live) -> Op {
    let sheet = sheet_id(r, l);
    let column = column_id(r, l, &sheet);
    let row_axis = r.chance(60);
    match r.up_to(24) {
        0..=3 => {
            let at = some_range(r, l, false);
            let tall = if r.chance(3) { 1 } else { 0 };
            let cells = (0..at.rows.unwrap() + tall).map(|_| (0..at.cols.unwrap()).map(|_| content(r)).collect()).collect();
            Op::Set { at, cells }
        }
        4 => Op::Clear { at: some_range(r, l, true), what: r.pick(&[OpClearWhat::Content, OpClearWhat::Style, OpClearWhat::All]) },
        5 | 6 => {
            let mut at = some_range(r, l, true);
            // All columns of every row would be a great many cells.
            if at.rows.is_none() && at.cols.is_some() { at.cols = Some(1 + r.up_to(3)); }
            Op::Style { at, style: some_style(r) }
        }
        7 => Op::Rule { sheet, column, src: r.chance(70).then(|| formula(r)) },
        8 => Op::Total { sheet, column, src: r.chance(70).then(|| formula(r)) },
        9 => {
            let to = r.chance(85).then(|| r.pick(&["price", "unit price", "tax", "Price", "Shop", "Other", "b2", "Third"]).to_string());
            let target = match r.up_to(3) {
                0 => Target::Sheet { sheet },
                1 => Target::Column { sheet, column },
                _ => {
                    let name = l.names().first().filter(|_| r.chance(60)).map_or(String::new(), |n| n.name.clone());
                    Target::Range { name, at: r.chance(70).then(|| some_range(r, l, true)) }
                }
            };
            Op::Name { target, to }
        }
        10 | 11 => {
            let max = if row_axis { ROWS } else { COLS };
            let (at, count) = (position(r, max), 1 + r.up_to(2));
            let info = l.sheet_info(&sheet);
            let next = info.map_or(0, |i| if row_axis { i.next_row } else { i.next_col });
            let ids = vec![Run { from: next + if r.chance(3) { 1 } else { 0 }, count }];
            if r.chance(50) {
                Op::Insert { sheet, axis: if row_axis { OpInsertAxis::Row } else { OpInsertAxis::Column }, at, count, ids }
            } else {
                Op::Delete { sheet, axis: if row_axis { OpDeleteAxis::Row } else { OpDeleteAxis::Column }, at, count, ids }
            }
        }
        12 => {
            let from = some_range(r, l, false);
            Op::Move { from, to: CellRef { sheet, row: position(r, ROWS), col: position(r, COLS) } }
        }
        13 => {
            let mut ids = data_ids(l, &sheet);
            for i in (1..ids.len()).rev() { ids.swap(i, r.up_to(i as u32 + 1) as usize); }
            if r.chance(5) { ids.pop(); }
            Op::Sort { sheet, by: vec![], order: ids.into_iter().map(|from| Run { from, count: 1 }).collect() }
        }
        14 => {
            let hidden = data_ids(l, &sheet).into_iter().filter(|_| r.chance(30)).map(|from| Run { from, count: 1 }).collect();
            Op::Filter { sheet, column, keep: r.chance(70).then(|| Condition::Formula { src: formula(r) }), hidden }
        }
        15 => if r.chance(50) { Op::Freeze { sheet, rows: r.up_to(3), cols: r.up_to(3) } } else { Op::Headings { sheet, rows: r.up_to(3) } },
        16 if r.chance(40) => Op::Beside {
            sheet, at: position(r, COLS), count: 1 + r.up_to(3), how: r.chance(70).then(|| r.pick(&[OpBesideHow::Folded, OpBesideHow::Open])),
        },
        16 => Op::Size {
            sheet, axis: if row_axis { OpSizeAxis::Row } else { OpSizeAxis::Column }, at: position(r, if row_axis { ROWS } else { COLS }),
            count: 1 + r.up_to(3), px: r.chance(70).then(|| 2 + r.up_to(60)),
        },
        17 => Op::Sheet {
            r#do: r.pick(&[OpSheetDo::Add, OpSheetDo::Remove, OpSheetDo::Reorder]),
            id: if r.chance(50) { sheet } else { format!("n{}", r.up_to(100_000)) },
            name: r.chance(90).then(|| r.pick(&["Shop", "Other", "Third", "2026", "tax", "Fourth"]).to_string()),
            to: r.chance(60).then(|| r.up_to(4)),
        },
        18 => Op::Looks { name: r.pick(&["Head", "head", "Foot"]).into(), style: r.chance(70).then(|| { let mut s = some_style(r); s.look = None; s }) },
        19 => Op::When {
            id: r.pick(&["w1", "w2", "w3"]).into(), at: r.chance(60).then(|| some_range(r, l, true)),
            test: r.chance(60).then(|| Condition::Equal { to: content(r) }), style: r.chance(80).then(|| some_style(r)),
        },
        20 => Op::Check { sheet, column, checks: if r.chance(60) { vec![Check::Needed { when: None }, Check::Pattern { regex: r.pick(&["a+", "("]).into() }] } else { vec![] } },
        21 => Op::Button { sheet, id: r.pick(&["b1", "b2", "b3"]).into(), label: r.chance(70).then(|| r.pick(&["Go", "Stop"]).into()), to: r.chance(40).then(|| r.up_to(3)) },
        22 => Op::Script { id: r.pick(&["m1", "m2", "m3"]).into(), source: r.chance(70).then(|| r.pick(&["say 1", "say 2"]).into()) },
        _ => {
            if r.chance(50) { Op::Setting { key: OpSettingKey::Name, value: r.pick(&["Book", "Accounts"]).into() } }
            else { Op::Setting { key: OpSettingKey::Region, value: r.pick(&["en-US", "de-DE", "xx"]).into() } }
        }
    }
}

/// The reading methods must tell the same story as the saved book.
fn check_reads(l: &Live, saved: &Book) {
    assert_eq!(l.sheets().len(), saved.sheets.len());
    for s in &saved.sheets {
        let mut want: Vec<(u32, u32, &Content)> = Vec::new();
        for c in &s.cells {
            let (row, col) = (l.row_at(&s.id, c.row).unwrap(), l.col_at(&s.id, c.col).unwrap());
            assert_eq!(l.content(&s.id, row, col), c.content.as_ref());
            if let Some(v) = &c.content { want.push((row, col, v)); }
        }
        let mut got = Vec::new();
        l.each_content(&s.id, &mut |r, c, v| got.push((r, c, v.clone())));
        assert_eq!(got, want.iter().map(|w| (w.0, w.1, w.2.clone())).collect::<Vec<_>>());
        let last = want.last().map(|w| w.0).filter(|&r| r >= s.headings);
        assert_eq!(l.sheet_info(&s.id).unwrap().data, (s.headings, last.map_or(0, |r| r - s.headings + 1)));
    }
}

#[test]
fn random_undo_redo_and_replay() {
    stand_in();
    let started = std::time::Instant::now();
    let (mut applied, mut refusals) = (0, 0);
    let mut kinds = std::collections::HashSet::new();
    let mut seed = 0u64;
    while seed < 2000 && started.elapsed().as_secs() < 12 {
        seed += 1;
        let mut r = Random(u64::wrapping_mul(seed, 0x2545_F491_4F6C_DD1D));
        let base = book(&[("s1", "Shop"), ("s2", "Other")]);
        let mut l = live(base.clone());
        let mut journal = Vec::new();
        // The book before each step that can be undone, and after each that can be redone.
        let mut past: Vec<Book> = Vec::new();
        let mut future: Vec<Book> = Vec::new();
        for step in 0..60 {
            let now = l.save();
            if r.chance(15) {
                match l.undo() {
                    Some((id, _)) => {
                        assert_eq!(without_next(l.save()), without_next(past.pop().unwrap()), "seed {seed} step {step}: undo");
                        future.push(now);
                        journal.push(JournalEntry::Undo { tx: id });
                    }
                    None => assert!(past.is_empty()),
                }
            } else if r.chance(12) {
                match l.redo() {
                    Some((id, _)) => {
                        assert_eq!(without_next(l.save()), without_next(future.pop().unwrap()), "seed {seed} step {step}: redo");
                        past.push(now);
                        journal.push(JournalEntry::Redo { tx: id });
                    }
                    None => assert!(future.is_empty()),
                }
            } else {
                // Later operations are made from the book as it was, so longer transactions are refused more often.
                let count = 1 + if r.chance(25) { r.up_to(4) } else { 0 };
                let list: Vec<Op> = (0..count).map(|_| random_op(&mut r, &l)).collect();
                let t = tx(&format!("t{step}"), list);
                match l.apply(&t) {
                    Ok(_) => {
                        applied += 1;
                        for o in &t.ops { kinds.insert(serde_json::to_value(o).unwrap()["op"].as_str().unwrap().to_string()); }
                        past.push(now);
                        future.clear();
                        journal.push(JournalEntry::Do { tx: t });
                    }
                    Err(e) => {
                        refusals += 1;
                        assert_eq!(l.save(), now, "seed {seed} step {step}: refusal {:?} of {:?}", e.why, t.ops);
                    }
                }
            }
            if step % 7 == 0 { check_reads(&l, &l.save()); }
        }
        let end = l.save();
        check_reads(&l, &end);
        assert_eq!(live(end.clone()).save(), end, "seed {seed}: saving and loading");
        let mut again = live(base);
        for e in &journal { again.replay(e).unwrap_or_else(|why| panic!("seed {seed}: {why}")); }
        assert_eq!(again.save(), end, "seed {seed}: replay");
        // The same history too: unwind both to the start, then wind forward.
        loop {
            let (a, b) = (l.undo().map(|u| u.0), again.undo().map(|u| u.0));
            assert_eq!(a, b);
            assert_eq!(l.save(), again.save(), "seed {seed}: history");
            if a.is_none() { break; }
            assert_eq!(without_next(l.save()), without_next(past.pop().unwrap()), "seed {seed}: unwinding");
        }
        while l.redo().is_some() { again.redo().unwrap(); }
        assert!(again.redo().is_none());
        assert_eq!(l.save(), again.save());
    }
    println!("{seed} books, {applied} applied, {refusals} refused, kinds {}", kinds.len());
    assert_eq!(kinds.len(), 22, "an operation was never accepted: {kinds:?}");
}

#[test]
fn random_copy_and_fill_give_operations_that_apply() {
    stand_in();
    let mut r = Random(99);
    let mut l = live(book(&[("s1", "Shop"), ("s2", "Other")]));
    for i in 0..600 {
        if i % 3 == 0 {
            let op = random_op(&mut r, &l);
            let _ = l.apply(&tx("r", vec![op]));
        }
        let from = some_range(&mut r, &l, false);
        let made = if r.chance(50) {
            let to = CellRef { sheet: sheet_id(&mut r, &l), row: r.up_to(8), col: r.up_to(8) };
            ops_for_copy(&l, &from, &to, r.pick(&["content", "style", "all"]))
        } else {
            let mut to = from.clone();
            if r.chance(50) { to.rows = from.rows.map(|n| n + r.up_to(4)); } else { to.cols = from.cols.map(|n| n + r.up_to(4)); }
            ops_for_fill(&l, &from, &to)
        };
        if let Ok(o) = made {
            if let Err(e) = l.apply(&tx("m", o.clone())) { if e.why == Refusal::Locked { continue } panic!("{:?} {} {o:?}", e.why, e.message); }
        }
    }
}

// ---- speed

#[test]
#[ignore = "a measurement, for a release build"]
fn speed() {
    use std::time::Instant;
    stand_in();
    let n = 1_000_000u32;
    // A hundred columns of ten thousand rows, then one long column.
    for (rows, cols) in [(10_000, 100), (n, 1)] {
        let mut l = live(book(&[("s1", "Shop")]));
        let cells = (0..rows).map(|i| (0..cols).map(|c| number(f64::from(i + c))).collect()).collect();
        let t = Instant::now();
        apply(&mut l, "a", vec![Op::Set { at: range("s1", 0, 0, rows, cols), cells }]);
        println!("{rows} x {cols}: set all {:?}", t.elapsed());
        l.sheet_info("s1");

        let times = 10_000u32;
        let t = Instant::now();
        for i in 0..times {
            let row = i.wrapping_mul(7919) % rows;
            let tx = tx("one", vec![Op::Set { at: range("s1", row, 0, 1, 1), cells: vec![vec![number(0.5)]] }]);
            assert!(l.apply(&tx).is_ok());
        }
        println!("  set one cell {:?}", t.elapsed() / times);
        let looks = 1_000_000u32;
        let t = Instant::now();
        let mut found = 0;
        for i in 0..looks { found += u32::from(l.content("s1", i.wrapping_mul(7919) % rows, i % cols).is_some()); }
        assert_eq!(found, looks);
        println!("  look up by position {:?}", t.elapsed() / looks);
        let insert = |l: &mut Live| {
            let next = l.sheet_info("s1").unwrap().next_row;
            let op = Op::Insert { sheet: "s1".into(), axis: OpInsertAxis::Row, at: 5, count: 1, ids: vec![Run { from: next, count: 1 }] };
            let t = Instant::now();
            apply(l, "i", vec![op]);
            println!("  insert a row {:?}", t.elapsed());
        };
        insert(&mut l);
        let t = Instant::now();
        l.undo().unwrap();
        println!("  undo it {:?}", t.elapsed());
        let t = Instant::now();
        let data = l.sheet_info("s1").unwrap().data;
        let order = (0..data.1).map(|i| Run { from: l.row_id("s1", (u64::from(i) * 7919 % u64::from(data.1)) as u32).unwrap(), count: 1 }).collect();
        apply(&mut l, "s", vec![Op::Sort { sheet: "s1".into(), by: vec![], order }]);
        println!("  sort (shuffle) {:?}", t.elapsed());
        insert(&mut l);
        insert(&mut l);
        let t = Instant::now();
        for i in 0..looks { found += u32::from(l.content("s1", i.wrapping_mul(7919) % rows, i % cols).is_some()); }
        println!("  look up after sorting {:?} ({found})", t.elapsed() / looks);
    }
}
