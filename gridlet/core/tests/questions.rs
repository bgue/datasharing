//! Checks that depend on other cells: what is asked, needed and may be changed, and choices from another sheet.
mod engine_help;
use engine_help::{book, T};
use gridlet_core::c1::Reply;
use serde_json::{json, Value as Json};

fn src(t: &str) -> Json { json!({"text": t, "dialect": "patter"}) }
fn at(sheet: &str, row: u32, col: u32, rows: u32, cols: u32) -> Json { json!({"sheet": sheet, "row": row, "col": col, "rows": rows, "cols": cols}) }
/// state, date (once approved), number (locked unless draft), item (from Products).
fn shop() -> Json {
    let mut b = book(json!({"columns": [
        {"id": 0, "name": "state"},
        {"id": 1, "name": "date", "checks": [{"check": "show", "when": src("state is \"approved\"")}, {"check": "needed"}]},
        {"id": 2, "name": "number", "checks": [{"check": "change", "when": src("state is \"draft\"")}, {"check": "needed", "when": src("state is \"sent\"")}]},
        {"id": 3, "name": "item", "checks": [{"check": "from", "sheet": "s2", "column": 0}, {"check": "question", "text": "What?", "help": "Any"}]}],
        "cells": [
            {"row": 0, "col": 0, "content": {"t": "text", "v": "draft"}}, {"row": 0, "col": 3, "content": {"t": "text", "v": "tea"}},
            {"row": 1, "col": 0, "content": {"t": "text", "v": "approved"}}, {"row": 1, "col": 3, "content": {"t": "text", "v": "Coal"}},
            {"row": 2, "col": 0, "content": {"t": "text", "v": "sent"}}]}));
    let mut other = book(json!({"columns": [{"id": 0, "name": "name"}], "cells": [{"row": 0, "col": 0, "content": {"t": "text", "v": "Tea"}}, {"row": 1, "col": 0, "content": {"t": "text", "v": "Milk"}}]}))["sheets"][0].clone();
    (other["id"], other["name"]) = (json!("s2"), json!("Products"));
    b["sheets"].as_array_mut().unwrap().push(other);
    b
}
fn open(on: bool) -> T {
    let mut t = T::open(book(json!({})));
    t.ask(json!({"ask": "load", "book": shop(), "journal": [], "trusted": true, "questions": on}));
    t
}
fn tx(by: &str, id: &str, ops: Json) -> Json { json!({"ask": "apply", "tx": {"id": id, "by": by, "label": "x", "ops": ops, "now": 46384.5, "seed": 1}}) }
fn refused(t: &mut T, request: Json) -> (String, String) {
    match t.say(request.clone()) { Reply::Refused { why, message, .. } => (serde_json::to_value(why).unwrap().as_str().unwrap().into(), message), r => panic!("{request} gave {r:?}") }
}
fn check(t: &mut T) -> (Vec<(u64, u64, String)>, Vec<(u64, u64, String)>) {
    let r = t.ask(json!({"ask": "check", "at": at("s1", 0, 0, 3, 4)}));
    let list = |l: &Json, f: &dyn Fn(&Json) -> String| l.as_array().map(|l| l.iter().map(|x| (x["row"].as_u64().unwrap(), x["col"].as_u64().unwrap(), f(x))).collect()).unwrap_or_default();
    (list(&r["failed"], &|x| x["check"]["check"].as_str().unwrap().into()), list(&r["asked"], &|x| x["is"].as_str().unwrap().into()))
}
fn all(l: &[(u64, u64, &str)]) -> Vec<(u64, u64, String)> { l.iter().map(|x| (x.0, x.1, x.2.to_string())).collect() }

#[test]
fn each_row_is_asked_what_it_needs() {
    let mut t = open(true);
    assert_eq!(check(&mut t), (all(&[(1, 1, "needed"), (1, 3, "from"), (2, 2, "needed")]), all(&[(0, 1, "hidden"), (1, 2, "fixed"), (2, 1, "hidden"), (2, 2, "fixed")])));
    // It follows the cells and the list.
    t.typed("A1", "approved"); t.typed("A3", "draft");
    t.ask(tx("user", "p", json!([{"op": "set", "at": at("s2", 1, 0, 1, 1), "cells": [[{"t": "text", "v": "Coal"}]]}])));
    assert_eq!(check(&mut t), (all(&[(0, 1, "needed"), (1, 1, "needed")]), all(&[(0, 2, "fixed"), (1, 2, "fixed"), (2, 1, "hidden")])));
}

#[test]
fn it_is_off_until_it_is_switched_on() {
    let mut t = open(false);
    assert_eq!(check(&mut t), (all(&[(0, 1, "needed"), (1, 1, "needed"), (2, 1, "needed")]), vec![]));
    t.typed("C2", "5");
    let kept = t.ask(json!({"ask": "save"}))["book"]["sheets"][0]["columns"].clone();
    assert_eq!(kept[2]["checks"], shop()["sheets"][0]["columns"][2]["checks"]);
    assert_eq!(kept[3]["checks"], shop()["sheets"][0]["columns"][3]["checks"]);
}

#[test]
fn people_change_only_what_may_change_now() {
    let mut t = open(true);
    t.typed("C1", "5");
    let cell = |row: u32, col: u32| json!({"sheet": "s1", "row": row, "col": col});
    for r in [
        json!({"ask": "type", "at": cell(1, 2), "text": "5"}), json!({"ask": "paste", "at": cell(0, 2), "cells": [["5"], ["6"]]}), json!({"ask": "copy", "from": at("s1", 0, 0, 1, 1), "to": cell(1, 2), "what": "all"}),
        tx("user", "a", json!([{"op": "clear", "at": {"sheet": "s1", "row": 0, "col": 2, "rows": null, "cols": 1}, "what": "all"}])),
        tx("user", "b", json!([{"op": "move", "from": at("s1", 0, 0, 1, 1), "to": cell(1, 2)}])), tx("user", "b2", json!([{"op": "move", "from": at("s1", 1, 2, 1, 1), "to": cell(9, 9)}])),
        tx("user", "c", json!([{"op": "delete", "sheet": "s1", "axis": "row", "at": 1, "count": 1, "ids": [{"from": 1048576, "count": 1}]}])),
    ] { assert_eq!(refused(&mut t, r), ("locked".into(), "number can't be changed at the moment.".into())); }
    t.ask(tx("user", "d", json!([{"op": "clear", "at": at("s1", 0, 2, 1, 1), "what": "all"}])));
    // The host and scripts may, and undo goes back whatever the rule says now.
    t.ask(tx("api", "e", json!([{"op": "set", "at": at("s1", 1, 2, 1, 1), "cells": [[{"t": "number", "v": 9}]]}])));
    assert_eq!(t.show("C2"), "9");
    t.ask(json!({"ask": "undo"}));
    assert_eq!(t.show("C2"), "");
    t.typed("A2", "draft"); t.typed("C2", "7");
    assert_eq!(t.show("C2"), "7");
}

#[test]
fn formulas_of_checks_follow_the_sheet_and_must_be_readable() {
    let mut t = open(true);
    t.ask(tx("user", "n", json!([{"op": "name", "target": {"target": "column", "sheet": "s1", "column": 0}, "to": "step"}])));
    let b = t.ask(json!({"ask": "save"}))["book"]["sheets"][0]["columns"].clone();
    assert_eq!((&b[1]["checks"][0]["when"]["text"], &b[2]["checks"][1]["when"]["text"]), (&json!("step is \"approved\""), &json!("step is \"sent\"")));
    assert_eq!(check(&mut t).1.len(), 4);
    let set = |by: &str, id: &str, text: &str| tx(by, id, json!([{"op": "check", "sheet": "s1", "column": 1, "checks": [{"check": "show", "when": src(text)}]}]));
    for (i, (text, part)) in [("colour is 3", "colour"), ("step is", "is"), ("(", "(")].iter().enumerate() {
        let (why, message) = refused(&mut t, set("user", &format!("w{i}"), text));
        assert!(why == "bad_value" && message.contains(part), "{text}: {message}");
    }
    // One that has a problem doesn't count, so nothing disappears by mistake.
    t.ask(set("api", "bad", "colour is 3"));
    assert!(!check(&mut t).1.iter().any(|x| x.1 == 1));
    // The list is gone: anything goes.
    t.ask(tx("user", "gone", json!([{"op": "sheet", "do": "remove", "id": "s2"}])));
    assert!(!check(&mut t).0.iter().any(|x| x.1 == 3));
}

#[test]
fn several_from_a_list() {
    let list = |more: Json| { let mut c = json!({"check": "list", "values": ["Tea", "Milk", "Milk, warm", "1.5"]}); for (k, v) in more.as_object().unwrap() { c[k] = v.clone() } c };
    let mut b = book(json!({"columns": [{"id": 0, "checks": [list(json!({"many": true, "texts": ["A", "B", "C", "D"]}))]}, {"id": 1, "checks": [list(json!({}))]}]}));
    b["region"] = json!("de-DE");
    let mut t = T::open(b);
    let mut fails = |cell: &str, text: Json| {
        t.ask(tx("api", cell, json!([{"op": "set", "at": at("s1", 0, if cell == "A1" { 0 } else { 1 }, 1, 1), "cells": [[text]]}])));
        !t.ask(json!({"ask": "check", "at": at("s1", 0, 0, 1, 2)}))["failed"].as_array().unwrap().is_empty()
    };
    for (text, bad) in [("tea", false), ("Milk, Tea", false), ("milk, warm, Tea,Milk", false), ("Tea, Coal", true), ("Tea,", true), (", Tea", true), ("warm", true), ("Tea Milk", true)] {
        assert_eq!(fails("A1", json!({"t": "text", "v": text})), bad, "{text}");
    }
    assert!(!fails("A1", json!({"t": "text", "v": "Tea"})) && fails("B1", json!({"t": "text", "v": "Tea, Milk"})) && !fails("B1", json!({"t": "number", "v": 1.5})));
}
