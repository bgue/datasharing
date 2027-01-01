//! Packet E: names, dependencies, loops, requests. All formulas run as compiled WebAssembly, here in wasmi.
mod engine_help;
use engine_help::*;
use gridlet_core::c1::{Refusal, Reply};
use serde_json::{json, Value as Json};

#[test]
fn formulas_in_the_fixtures() {
    let f: Json = serde_json::from_str(include_str!("../../contracts/fixtures/values.json")).unwrap();
    let sheet = &f["sheet"];
    let columns: Vec<Json> = sheet["columns"].as_object().unwrap().iter().map(|(c, name)| {
        let id = at_of(&format!("{c}1")).1;
        match sheet["rules"].get(c) { Some(r) => json!({"id": id, "name": name, "rule": {"text": r, "dialect": "patter"}}), None => json!({"id": id, "name": name}) }
    }).collect();
    let mut wrong = vec![];
    for case in f["cases"].as_array().unwrap() {
        let mut t = T::with(json!({"columns": columns}));
        for (at, text) in sheet["cells"].as_object().unwrap() { t.typed(at, text.as_str().unwrap()); }
        let at = case["at"].as_str().unwrap();
        t.typed(at, &format!("={}", case["formula"].as_str().unwrap()));
        let (got, want) = (t.value(at), &case["gives"]);
        let ok = match (got["v"].as_f64(), want["v"].as_f64()) {
            (Some(x), Some(y)) => got["t"] == want["t"] && (x - y).abs() <= 1e-14 * y.abs(),
            _ if want["t"] == "problem" => got["code"] == want["code"],
            _ => got["t"] == want["t"] && short(&got) == short(want),
        };
        if !ok { wrong.push(format!("{} gave {got}, not {want}", case["formula"])) }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[test]
fn only_what_changed_is_worked_out_again() {
    let mut t = T::new();
    t.typed("A1", "1");
    for i in 2..=50 { t.typed(&format!("A{i}"), &format!("=A{}+1", i - 1)); }
    t.typed("C1", "=A50*2");
    t.typed("D1", "=if A1 > 0 then 1 else 2");
    t.typed("E1", "=D1+1");
    assert_eq!(t.show("C1"), "100");
    let calls = t.e.machine.calls;
    let r = t.typed("A25", "0");
    // Twenty-five below and one beside.
    assert_eq!(t.e.machine.calls - calls, 26);
    assert_eq!(r["changes"].as_array().unwrap().len(), 27);
    assert_eq!(t.show("C1"), "50");
    // D1 stays the same, so E1 isn't looked at.
    let calls = t.e.machine.calls;
    t.typed("A1", "5");
    assert_eq!(t.e.machine.calls - calls, 24);
}

#[test]
fn kernels_are_shared_and_compiled_together() {
    let mut t = T::new();
    let cells: Vec<Json> = (0..200).map(|r| json!([{"t": "formula", "src": {"text": format!("A{}*{}", r + 1, r + 2), "dialect": "patter"}}])).collect();
    t.apply(json!([{"op": "set", "at": {"sheet": "s1", "row": 0, "col": 1, "rows": 200, "cols": 1}, "cells": cells}]));
    assert_eq!(t.e.compiled(), 1);
    t.typed("A7", "10");
    assert_eq!(t.show("B7"), "80");
}

fn s(x: &str) -> String { x.into() }

#[test]
fn rules_and_exceptions() {
    let mut t = T::with(json!({"headings": 1, "columns": [{"id": 0, "name": "price"}, {"id": 1, "name": "count"}, {"id": 2, "name": "total"}]}));
    for (at, v) in [("A1", "Price"), ("A2", "2"), ("A3", "3"), ("A4", "4"), ("B2", "10"), ("B3", "20"), ("B4", "30")] { t.typed(at, v); }
    t.rule("C", "price * count");
    t.typed("E1", "=sum(total)");
    assert_eq!([t.show("C1"), t.show("C2"), t.show("C4"), t.show("C5"), t.show("E1")], [s(""), s("20"), s("120"), s(""), s("200")]);
    t.typed("C3", "1");
    assert_eq!(t.show("E1"), "141");
    t.typed("C3", "");
    assert_eq!([t.show("C3"), t.show("E1")], [s(""), s("140")]);
    t.apply(json!([{"op": "clear", "at": {"sheet": "s1", "row": 2, "col": 2, "rows": 1, "cols": 1}, "what": "content"}]));
    assert_eq!(t.show("E1"), "200");
    // One more data row, and one fewer.
    t.typed("B5", "1");
    t.typed("A5", "7");
    assert_eq!([t.show("C5"), t.show("E1")], [s("7"), s("207")]);
    t.typed("A5", "");
    t.typed("B5", "");
    assert_eq!([t.show("C5"), t.show("E1")], [s(""), s("200")]);
    // Rows without `$` count from the first data row.
    t.rule("D", "C2 + D1");
    assert_eq!([t.show("D2"), t.show("D3"), t.show("D4")], [s("20"), s("80"), s("200")]);
    t.apply(json!([{"op": "rule", "sheet": "s1", "column": 2, "src": null}]));
    assert_eq!([t.show("C2"), t.show("D4")], [s(""), s("0")]);
}

#[test]
fn rules_that_look_down() {
    let mut t = T::new();
    for r in [1, 500, 1000, 1500, 2000, 2500, 3000] { t.typed(&format!("A{r}"), "1"); }
    t.rule("B", "A1 + B2"); // a running total from the bottom
    assert_eq!([t.show("B1"), t.show("B3000"), t.show("B2999")], [s("7"), s("1"), s("1")]);
    t.typed("A2999", "5");
    assert_eq!([t.show("B1"), t.show("B2999"), t.show("B3000")], [s("12"), s("6"), s("1")]);
}

#[test]
fn rules_taking_turns() {
    let mut t = T::with(json!({"headings": 1}));
    t.typed("A2", "1");
    t.typed("A2100", "1");
    t.rule("B", "C1 + 1");
    t.rule("C", "B2");
    assert_eq!([t.show("B2"), t.show("C2"), t.show("B2100"), t.show("C2100")], [s("1"), s("1"), s("2099"), s("2099")]);
    t.typed("C1000", "0");
    assert_eq!([t.show("B1000"), t.show("B1001"), t.show("C2100")], [s("999"), s("1"), s("1100")]);
    // Now they do go round, but not where a value was typed.
    t.rule("B", "C2 + 1");
    assert_eq!([t.show("B2"), t.show("C2"), t.show("B1000")], [s("!loop B2, C2"), s("!loop B2, C2"), s("1")]);
    t.rule("C", "A2");
    assert_eq!([t.show("B2"), t.show("C2")], [s("2"), s("1")]);
}

#[test]
fn loops() {
    let mut t = T::new();
    t.typed("A1", "=B1+1");
    t.typed("B1", "=C1");
    t.typed("D1", "=A1*2");
    t.typed("C1", "=A1");
    for at in ["A1", "B1", "C1", "D1"] { assert_eq!(t.show(at), "!loop A1, B1, C1", "{at}"); }
    assert_eq!(t.value("D1")["from"], json!({"sheet": "s1", "row": 0, "col": 0}));
    t.typed("C1", "4");
    assert_eq!([t.show("A1"), t.show("D1")], [s("5"), s("10")]);
    for i in 1..=7 { t.typed(&format!("F{i}"), &format!("=F{}", i % 7 + 1)); }
    assert_eq!(t.show("F3"), "!loop F1, F2, F3, F4, F5, …");
    // A sum over a part of its own column, but not over itself.
    t.typed("G1", "1");
    t.typed("G2", "=sum(G1:G1)");
    t.typed("G3", "=sum(G1:G2)");
    t.typed("G4", "=sum(G1:G3)");
    assert_eq!(t.show("G4"), "4");
    t.typed("G1", "=G4");
    assert_eq!(t.show("G3"), "!loop G1, G4");
    t.typed("G1", "2");
    assert_eq!(t.show("G4"), "8");
}

#[test]
fn a_column_by_name_leaves_out_the_cell_itself() {
    let mut t = T::with(json!({"columns": [{"id": 0, "name": "n"}, {"id": 1, "name": "part"}]}));
    for i in 1..=4 { t.typed(&format!("A{i}"), &i.to_string()); }
    t.typed("A5", "=sum(n)");
    t.typed("C1", "=sum(n)");
    assert_eq!([t.show("A5"), t.show("C1")], [s("10"), s("20")]);
    t.typed("A1", "11");
    assert_eq!([t.show("A5"), t.show("C1")], [s("20"), s("40")]);
    t.typed("A6", "=sum(n)");
    for at in ["A5", "A6", "C1"] { assert_eq!(t.show(at), "!loop A5, A6"); }
    t.typed("A6", "");
    t.typed("A5", "0");
    t.rule("B", "n / sum(n)");
    assert_eq!(t.show("B2"), "0.1");
}

#[test]
fn lists_spill() {
    let mut t = T::new();
    for i in 1..=3 { t.typed(&format!("A{i}"), &(4 - i).to_string()); }
    t.typed("C1", "=sorted(A1:A3)");
    t.typed("E1", "=sum(C1:C9)");
    assert_eq!([t.show("C1"), t.show("C2"), t.show("C3"), t.show("E1")], [s("[1 2 3]"), s("2"), s("3"), s("6")]);
    t.typed("C2", "x");
    assert_eq!([t.show("C1"), t.show("C2"), t.show("C3"), t.show("E1")], [s("!spill"), s("\"x\""), s(""), s("!spill")]);
    t.typed("C2", "");
    assert_eq!([t.show("C1"), t.show("E1")], [s("[1 2 3]"), s("6")]);
    // The one that starts first gets the cells.
    t.typed("B2", "=A1:B1");
    assert_eq!([t.show("B2"), t.show("C1")], [s("!spill"), s("[1 2 3]")]);
    t.typed("B2", "");
    t.typed("B1", "=A1:A3");
    t.typed("C1", "");
    assert_eq!([t.show("C1"), t.show("C2"), t.show("B1")], [s(""), s(""), s("[3 2 1]")]);
    // One that fills what it reads.
    t.typed("G1", "=G2:G4");
    assert_eq!([t.show("G1"), t.show("G2")], [s("!loop G1"), s("")]);
    t.typed("G2", "5");
    assert_eq!(t.show("G1"), "!spill");
    t.typed("G1", "");
    assert_eq!(t.show("G2"), "5");
}

#[test]
fn undo_and_redo() {
    let mut t = T::with(json!({"columns": [{"id": 1, "name": "b", "rule": {"text": "A1*2", "dialect": "patter"}}]}));
    for i in 1..=5 { t.typed(&format!("A{i}"), &(6 - i).to_string()); }
    t.typed("D1", "=B3+A3");
    assert_eq!(t.show("D1"), "9");
    t.ask(json!({"ask": "sort_by", "sheet": "s1", "by": [{"column": 0}]}));
    let sorted = [s("1"), s("2"), s("10")];
    assert_eq!([t.show("A1"), t.show("B1"), t.show("B5")], sorted);
    t.apply(json!([{"op": "insert", "sheet": "s1", "axis": "row", "at": 0, "count": 1, "ids": [{"from": 1048576, "count": 1}]}]));
    assert_eq!([t.show("A2"), t.show("B2"), t.show("B6")], sorted);
    t.ask(json!({"ask": "undo"}));
    t.ask(json!({"ask": "undo"}));
    assert_eq!([t.show("A1"), t.show("B1"), t.show("D1")], [s("5"), s("10"), s("9")]);
    t.ask(json!({"ask": "redo"}));
    assert_eq!([t.show("A1"), t.show("B1"), t.show("B5")], sorted);
    for _ in 0..7 { assert!(t.ask(json!({"ask": "undo"})).get("tx").is_some()); }
    assert_eq!([t.ask(json!({"ask": "undo"})).get("tx").is_some(), t.show("A1").is_empty()], [false, true]);
}

#[test]
fn very_long_formulas() {
    let mut t = T::new();
    t.typed("A1", "1");
    for (text, want) in [("+A1".repeat(2700), "2700"), (s("A1") + &"&A1".repeat(9), "\"1111111111\""), (s("A1") + &" otherwise A1".repeat(200), "1"), (s("A1") + &" and A1".repeat(1000), "true"), ((s("A1") + &" and A1".repeat(1100)), "true")] {
        t.typed("B1", &format!("={text}"));
        assert_eq!(t.show("B1"), want, "{}", &text[..20]);
    }
}

struct Dice(u64);
impl Dice {
    fn roll(&mut self, n: u32) -> u32 { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; ((self.0 >> 20) % n as u64) as u32 }
    fn of<'a>(&mut self, list: &[&'a str]) -> &'a str { list[self.roll(list.len() as u32) as usize] }
    fn cell(&mut self) -> String { format!("{}{}", self.of(&["A", "B", "C", "D", "E"]), self.roll(9) + 1) }
    fn formula(&mut self, deep: u32) -> String {
        let (c, d) = (self.cell(), self.cell());
        let col = self.of(&["a", "b", "c"]);
        match self.roll(if deep > 2 { 5 } else { 19 }) {
            0 => c, 1 => col.into(), 2 => self.roll(5).to_string(), 3 => format!("Two.{}", self.of(&["A1", "B2", "C3"])), 4 => "spot".into(),
            5 | 6 => format!("sum({c}:{d})"), 7 => format!("sum({col})"), 8 => format!("sum({col} * {}, where {} > 1)", self.of(&["a", "b", "c"]), self.of(&["a", "b", "c"])),
            9 | 10 => format!("({}) + ({})", self.formula(deep + 1), self.formula(deep + 1)), 11 => format!("({}) otherwise ({})", self.formula(deep + 1), self.formula(deep + 1)),
            12 => format!("if {c} > 1 then ({}) else ({})", self.formula(deep + 1), self.formula(deep + 1)), 13 => format!("sum({0}:{0})", self.of(&["A", "B", "C", "D"])),
            14 if deep == 0 => format!("{c}:{d}"), 15 if deep == 0 => format!("sorted({c}:{d})"), 16 => format!("count({col} & \"x\")"), 17 => format!("sum(Two.t) + Two!{c}"),
            _ => format!("max({c}:{d}, {col})"),
        }
    }
}
/// Everything both engines hold in the used corner of each sheet.
fn all(t: &mut T) -> Vec<String> {
    let mut out = vec![];
    for sheet in ["s1", "s2"] {
        let v = t.read(json!({"sheet": sheet, "row": 0, "col": 0, "rows": 30, "cols": 12}));
        for (r, l) in v.as_array().unwrap().iter().enumerate() { for (c, v) in l.as_array().unwrap().iter().enumerate() { if v["t"] != "blank" { out.push(format!("{sheet} {}{}: {v}", (b'A' + c as u8) as char, r + 1)) } } }
    }
    out
}

#[test]
fn random_edits_give_what_working_everything_out_gives() {
    let (seeds, steps) = (std::env::var("GRIDLET_SEEDS").ok().and_then(|s| s.parse().ok()).unwrap_or(12u64), 40);
    let first: u64 = std::env::var("GRIDLET_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(1);
    for seed in first..first + seeds {
        let mut d = Dice(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
        for _ in 0..9 { d.roll(2); }
        let mut b = book(json!({"columns": [{"id": 0, "name": "a"}, {"id": 1, "name": "b"}, {"id": 2, "name": "c"}], "headings": d.roll(2)}));
        let mut two = b["sheets"][0].clone();
        two["id"] = json!("s2");
        two["name"] = json!("Two");
        two["columns"] = json!([{"id": 0, "name": "t"}]);
        b["sheets"].as_array_mut().unwrap().push(two);
        b["names"] = json!([{"name": "spot", "at": {"sheet": "s1", "row": 2, "col": 3, "rows": 1, "cols": 1}}]);
        let mut t = T::open(b);
        let (mut next, mut log) = (1048576, vec![]);
        for step in 0..steps {
            let at = d.cell();
            let (row, col) = at_of(&at);
            let sheet = if d.roll(4) == 0 { "s2" } else { "s1" };
            let request = match d.roll(24) {
                0..=5 => json!({"ask": "type", "at": {"sheet": sheet, "row": row, "col": col}, "text": d.of(&["1", "2", "3", "x", "", "0", "5"])}),
                6..=14 => json!({"ask": "type", "at": {"sheet": sheet, "row": row, "col": col}, "text": format!("={}", d.formula(0))}),
                15 | 16 => { let f = d.formula(1); json!([{"op": "rule", "sheet": sheet, "column": d.roll(5), "src": if d.roll(3) == 0 { Json::Null } else { json!({"text": f, "dialect": "patter"}) }}]) }
                17 => { let count = d.roll(2) + 1; if sheet == "s1" { next += count } let from = next - count; if sheet == "s1" { json!([{"op": d.of(&["insert", "delete"]), "sheet": sheet, "axis": "row", "at": row, "count": count, "ids": [{"from": from, "count": count}]}]) } else { continue } }
                18 => json!({"ask": "sort_by", "sheet": sheet, "by": [{"column": d.roll(3), "down": d.roll(2) == 1}]}),
                19 | 20 => json!({"ask": d.of(&["undo", "undo", "redo"])}),
                21 => json!([{"op": "clear", "at": {"sheet": sheet, "row": row, "col": col, "rows": 3, "cols": 2}, "what": "content"}]),
                22 => json!([{"op": "headings", "sheet": sheet, "rows": d.roll(3)}]),
                _ => json!({"ask": "fill", "from": {"sheet": sheet, "row": row, "col": col, "rows": 1, "cols": 1}, "to": {"sheet": sheet, "row": row, "col": col, "rows": 4, "cols": 1}}),
            };
            log.push(request.to_string());
            if std::env::var("GRIDLET_LOUD").is_ok() { println!("{request}") }
            if request.is_array() { t.apply(request); } else { t.ask(request); }
            if step % 4 != 3 { continue }
            let here = all(&mut t);
            if std::env::var("GRIDLET_LOUD").is_ok() { here.iter().for_each(|l| println!("{l}")) }
            let saved = t.ask(json!({"ask": "save"}))["book"].clone();
            let fresh = all(&mut T::open(saved.clone()));
            if here != fresh {
                let wrong: Vec<_> = here.iter().filter(|l| !fresh.contains(l)).map(|l| format!("- {l}")).chain(fresh.iter().filter(|l| !here.contains(l)).map(|l| format!("+ {l}"))).collect();
                panic!("seed {seed}, step {step}\n{}\n{}\n{}", log.join("\n"), wrong.join("\n"), saved["sheets"].as_array().unwrap().iter().map(|s| format!("{} {} {}", s["headings"], s["columns"], s["cells"])).collect::<Vec<_>>().join("\n"));
            }
        }
    }
}

#[test]
fn a_search_shows_the_rows_it_is_yes_for() {
    let mut t = T::with(json!({"headings": 1, "columns": [{"id": 0, "name": "item"}, {"id": 1, "name": "unit price"}]}));
    for (at, v) in [("A1", "item"), ("A2", "tea"), ("A3", "milk"), ("A4", "green tea"), ("A5", "salt"), ("B2", "3"), ("B3", "1"), ("B4", "9"), ("C5", "x")] { t.typed(at, v); }
    let hidden = |t: &mut T| t.ask(json!({"ask": "outline"}))["outline"]["sheets"][0]["hidden"].as_array().unwrap().iter().flat_map(|r| { let (a, n) = (r["from"].as_u64().unwrap(), r["count"].as_u64().unwrap()); a + 1..a + n + 1 }).collect::<Vec<_>>();
    let find = |text: &str| json!({"ask": "find_by", "sheet": "s1", "src": {"text": text, "dialect": "patter"}});
    t.ask(find("item contains \"tea\" and [unit price] > 5 or item is \"salt\""));
    assert_eq!(hidden(&mut t), [2, 3]);
    // With a column's condition, both have to hold, whichever came first.
    t.ask(json!({"ask": "filter_by", "sheet": "s1", "column": 1, "keep": {"is": "not_blank"}}));
    assert_eq!(hidden(&mut t), [2, 3, 5]);
    t.ask(find("item contains \"tea\""));
    assert_eq!(hidden(&mut t), [3, 5]);
    // It follows the columns, as formulas do.
    t.apply(json!([{"op": "name", "target": {"target": "column", "sheet": "s1", "column": 0}, "to": "product"}]));
    let s = t.ask(json!({"ask": "outline"}))["outline"]["sheets"][0]["find"]["text"].clone();
    assert_eq!(s, "product contains \"tea\"");
    assert_eq!(t.ask(json!({"ask": "save"}))["book"]["sheets"][0]["find"]["text"], s);
    // A mistake changes nothing. A problem in some rows leaves those out.
    for text in ["nothing > 5", "item contains", "sum(product) + "] {
        let Reply::Refused { why, message, .. } = t.say(find(text)) else { panic!("{text} was taken") };
        assert!(why == Refusal::BadValue && message.len() > 8, "{text}: {message}");
    }
    assert_eq!(hidden(&mut t), [3, 5]);
    t.ask(json!({"ask": "filter_by", "sheet": "s1", "column": 1, "keep": null}));
    t.ask(find("5 / [unit price] < 2"));
    assert_eq!(hidden(&mut t), [3, 5]);
    // An address is that of the first data row, and goes along with the headings.
    t.ask(find("B2 > 2"));
    assert_eq!(hidden(&mut t), [3, 5]);
    t.apply(json!([{"op": "headings", "sheet": "s1", "rows": 0}]));
    assert_eq!(t.ask(json!({"ask": "outline"}))["outline"]["sheets"][0]["find"]["text"], "B1 > 2");
    t.apply(json!([{"op": "headings", "sheet": "s1", "rows": 1}]));
    t.ask(json!({"ask": "find_by", "sheet": "s1", "src": null}));
    assert_eq!(hidden(&mut t), [0u64; 0]);
    t.ask(json!({"ask": "undo"}));
    assert_eq!(hidden(&mut t), [3, 5]);
}

#[test]
fn a_window_can_have_the_first_rows_and_columns_in_front() {
    let mut t = T::with(json!({"headings": 1, "hidden": [{"from": 1, "count": 1}]}));
    for (at, v) in [("A1", "top"), ("C3", "second"), ("D21", "far"), ("A21", "left")] { t.typed(at, v); }
    let mut view = |row: u32, col: u32| {
        t.e.ask(json!({"n": 900 + row, "request": {"ask": "window", "sheet": "s1", "row": row, "col": col, "rows": 2, "cols": 2, "above": 2, "before": 1}}).to_string().as_bytes());
        while t.e.more() {}
        t.e.answers().into_iter().find_map(|(a, b)| Some((serde_json::to_value(&a.reply).ok().filter(|r| r["say"] == "view")?, b?))).unwrap()
    };
    let (say, buffer) = view(19, 2);
    let at = |i: usize| u32::from_le_bytes(buffer[4 * i..4 * i + 4].try_into().unwrap());
    assert_eq!((&say["rows"], &say["cols"], &say["row"], &say["col"], &say["above"], &say["before"]), (&json!(4), &json!(3), &json!(19), &json!(2), &json!(2), &json!(1)));
    assert_eq!([at(0), at(1), at(2), at(3)], [0, 2, 20, 21], "hidden rows are stepped over");
    assert!(buffer.ends_with(b"topsecondleftfar"));
    // Never twice.
    let (say, buffer) = view(0, 0);
    let at = |i: usize| u32::from_le_bytes(buffer[4 * i..4 * i + 4].try_into().unwrap());
    assert_eq!((&say["row"], &say["col"]), (&json!(2), &json!(1)));
    assert_eq!([at(0), at(1), at(2), at(3)], [0, 2, 3, 4]);
}
