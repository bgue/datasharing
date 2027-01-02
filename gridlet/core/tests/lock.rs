//! Sheets that only scripts and the host change, and who is signed in.
mod engine_help;
use engine_help::{book, T};
use gridlet_core::c1::Reply;
use serde_json::{json, Value as Json};

fn two() -> T {
    let mut b = book(json!({"columns": [{"id": 0, "name": "step"}, {"id": 1, "name": "who"}]}));
    let mut other = b["sheets"][0].clone();
    (other["id"], other["name"]) = (json!("s2"), json!("Other"));
    b["sheets"].as_array_mut().unwrap().push(other);
    b["scripts"] = json!([{"id": "x", "source": "on click of [Go]\ninsert row in Shop with step: 7, who: user()\nend\non click of [Else]\nset Other!a1 to 3\nend"}]);
    T::open(b)
}
fn tx(by: &str, id: &str, ops: Json) -> Json { json!({"ask": "apply", "tx": {"id": id, "by": by, "label": "x", "ops": ops, "now": 46384.5, "seed": 1}}) }
fn refused(t: &mut T, request: Json) -> String {
    match t.say(request.clone()) { Reply::Refused { why, message, .. } => { assert_eq!(serde_json::to_value(why).unwrap(), "locked", "{request}"); message } r => panic!("{request} gave {r:?}") }
}
fn at(sheet: &str) -> Json { json!({"sheet": sheet, "row": 0, "col": 0, "rows": 1, "cols": 1}) }

#[test]
fn people_change_nothing_on_a_locked_sheet() {
    let mut t = two();
    t.typed("A1", "1");
    refused(&mut t, tx("user", "no", json!([{"op": "lock", "sheet": "s1", "on": true}])));
    t.ask(tx("api", "lock", json!([{"op": "lock", "sheet": "s1", "on": true}])));
    let cell = json!({"sheet": "s1", "row": 0, "col": 0});
    for r in [
        json!({"ask": "type", "at": cell, "text": "5"}), json!({"ask": "paste", "at": cell, "cells": [["5"]]}), json!({"ask": "copy", "from": at("s2"), "to": cell, "what": "all"}),
        json!({"ask": "undo"}),
        tx("user", "a", json!([{"op": "clear", "at": at("s1"), "what": "all"}])), tx("user", "b", json!([{"op": "move", "from": at("s1"), "to": {"sheet": "s2", "row": 3, "col": 0}}])),
        tx("user", "c", json!([{"op": "delete", "sheet": "s1", "axis": "row", "at": 0, "count": 1, "ids": [{"from": 1048576, "count": 1}]}])),
        tx("user", "d", json!([{"op": "sheet", "do": "remove", "id": "s1"}])), tx("user", "e", json!([{"op": "name", "target": {"target": "column", "sheet": "s1", "column": 0}, "to": "x"}])),
        tx("user", "f", json!([{"op": "rule", "sheet": "s1", "column": 0, "src": {"text": "1", "dialect": "patter"}}])), tx("user", "g", json!([{"op": "lock", "sheet": "s1", "on": false}])),
        // What came before it in the same step goes back too.
        tx("user", "h", json!([{"op": "set", "at": at("s2"), "cells": [[{"t": "number", "v": 9}]]}, {"op": "set", "at": at("s1"), "cells": [[{"t": "number", "v": 9}]]}])),
    ] { refused(&mut t, r); }
    assert_eq!(t.show("A1"), "1");
    assert_eq!(t.read(at("s2")), json!([[{"t": "blank"}]]));
    // How it looks from outside is anyone's.
    t.ask(tx("user", "i", json!([{"op": "size", "sheet": "s1", "axis": "column", "at": 0, "count": 1, "px": 50}])));
    t.ask(json!({"ask": "undo"}));
    assert_eq!(t.ask(json!({"ask": "save"}))["book"]["sheets"][0]["locked"], true);
    t.ask(tx("api", "off", json!([{"op": "lock", "sheet": "s1", "on": false}])));
    t.typed("A1", "5");
    assert!(t.ask(json!({"ask": "save"}))["book"]["sheets"][0].get("locked").is_none());
}

#[test]
fn a_script_writes_there_for_good_and_knows_who_is_signed_in() {
    let mut t = two();
    t.ask(tx("api", "lock", json!([{"op": "lock", "sheet": "s1", "on": true}])));
    let b = t.ask(json!({"ask": "save"}))["book"].clone();
    t.ask(json!({"ask": "load", "book": b, "journal": [], "trusted": true, "user": "Ann"}));
    let run = |what: &str| json!({"ask": "run", "script": "x", "handler": format!("click of [{what}]")});
    t.ask(run("Go"));
    assert_eq!((t.show("A1"), t.show("B1")), ("7".into(), "\"Ann\"".into()));
    assert!(refused(&mut t, json!({"ask": "undo"})).contains("history"));
    // Something else after it can be undone, and then it is the last again.
    t.ask(run("Else"));
    t.ask(json!({"ask": "undo"}));
    refused(&mut t, json!({"ask": "undo"}));
    assert_eq!(t.show("A1"), "7");
    // After a reload the journal says the same.
    let journal: Vec<Json> = t.news.iter().filter_map(|r| if let Reply::Journal { entry } = r { Some(serde_json::to_value(entry).unwrap()) } else { None }).skip(1).collect();
    t.ask(json!({"ask": "load", "book": b, "journal": journal, "trusted": true}));
    assert_eq!(t.show("B1"), "\"Ann\"");
    refused(&mut t, json!({"ask": "undo"}));
    // Nobody is signed in now, and a formula never knows.
    t.ask(run("Go"));
    assert_eq!(t.show("B2"), "");
    t.ask(tx("api", "f", json!([{"op": "set", "at": at("s1"), "cells": [[{"t": "formula", "src": {"text": "user()", "dialect": "patter"}}]]}])));
    assert!(t.show("A1").starts_with('!'), "{}", t.show("A1"));
}

fn only(t: &mut T, row: u32, col: u32, rows: Json, cols: Json, style: Json, by: &str, id: &str) -> Reply { t.say(tx(by, id, json!([{"op": "style", "at": {"sheet": "s1", "row": row, "col": col, "rows": rows, "cols": cols}, "style": style}]))) }
#[test]
fn a_locked_cell_stays_as_it_is_and_the_others_do_not() {
    let mut t = two();
    t.typed("A1", "1"); t.typed("A2", "2"); t.typed("B1", "x");
    only(&mut t, 0, 0, json!(1), json!(1), json!({"locked": true}), "user", "lock");
    let cell = |row: u32| json!({"sheet": "s1", "row": row, "col": 0});
    assert_eq!(refused(&mut t, json!({"ask": "type", "at": cell(0), "text": "5"})), "This cell is locked.");
    for r in [
        tx("user", "a", json!([{"op": "clear", "at": {"sheet": "s1", "row": 0, "col": 0, "rows": null, "cols": 1}, "what": "content"}])), tx("user", "b", json!([{"op": "move", "from": at("s1"), "to": {"sheet": "s2", "row": 3, "col": 0}}])), tx("user", "b2", json!([{"op": "move", "from": at("s2"), "to": cell(0)}])),
        tx("user", "c", json!([{"op": "delete", "sheet": "s1", "axis": "row", "at": 0, "count": 1, "ids": [{"from": 1048576, "count": 1}]}])), tx("user", "c2", json!([{"op": "delete", "sheet": "s1", "axis": "column", "at": 0, "count": 1, "ids": [{"from": 16384, "count": 1}]}])),
        tx("user", "d", json!([{"op": "style", "at": at("s1"), "style": {"bold": true, "locked": false}}])), json!({"ask": "sort_by", "sheet": "s1", "by": [{"column": 0, "down": true}]}), json!({"ask": "paste", "at": cell(0), "cells": [["5"], ["6"]]}),
        tx("user", "e", json!([{"op": "rule", "sheet": "s1", "column": 0, "src": {"text": "1", "dialect": "patter"}}])),
    ] { refused(&mut t, r); }
    t.typed("A2", "3"); t.ask(json!({"ask": "undo"})); t.ask(tx("user", "f", json!([{"op": "insert", "sheet": "s1", "axis": "row", "at": 0, "count": 1, "ids": [{"from": 1048576, "count": 1}]}])));
    refused(&mut t, json!({"ask": "type", "at": cell(1), "text": "5"}));
    // The program and scripts may, and who made it can open it again.
    t.ask(tx("api", "g", json!([{"op": "set", "at": {"sheet": "s1", "row": 1, "col": 0, "rows": 1, "cols": 1}, "cells": [[{"t": "number", "v": 8}]]}])));
    only(&mut t, 1, 0, json!(1), json!(1), json!({"locked": null}), "user", "open"); t.typed("A2", "9");
}
#[test]
fn on_a_locked_sheet_people_fill_in_what_is_open() {
    let mut t = two();
    t.typed("B1", "x"); t.typed("A1", "1");
    only(&mut t, 0, 0, Json::Null, Json::Null, json!({"locked": false}), "api", "all"); only(&mut t, 0, 1, json!(1), json!(1), json!({"locked": true}), "api", "one");
    let outline = |t: &mut T| t.ask(json!({"ask": "outline"}))["outline"]["sheets"][0].clone();
    assert!(outline(&mut t).get("open").is_none());
    t.ask(tx("api", "lock", json!([{"op": "lock", "sheet": "s1", "on": true}])));
    assert_eq!(outline(&mut t)["open"], true);
    t.typed("A1", "2"); t.typed("A2", "1/2/2026"); t.ask(json!({"ask": "undo"})); t.typed("A3", "12%");
    assert_eq!(refused(&mut t, json!({"ask": "type", "at": {"sheet": "s1", "row": 0, "col": 1}, "text": "5"})), "This cell is locked.");
    for r in [
        tx("user", "a", json!([{"op": "style", "at": at("s1"), "style": {"bold": true}}])), tx("user", "b", json!([{"op": "style", "at": {"sheet": "s1", "row": 0, "col": 1, "rows": 1, "cols": 1}, "style": {"locked": false}}])), tx("user", "c", json!([{"op": "lock", "sheet": "s1", "on": false}])),
        tx("user", "d", json!([{"op": "insert", "sheet": "s1", "axis": "row", "at": 0, "count": 1, "ids": [{"from": 1048576, "count": 1}]}])), json!({"ask": "paste", "at": {"sheet": "s1", "row": 0, "col": 0}, "cells": [["5", "6"]]}), tx("user", "e", json!([{"op": "clear", "at": at("s1"), "what": "all"}])),
    ] { refused(&mut t, r); }
    t.ask(json!({"ask": "copy", "from": {"sheet": "s1", "row": 0, "col": 1, "rows": 1, "cols": 1}, "to": {"sheet": "s1", "row": 4, "col": 0}, "what": "all"})); t.typed("A5", "again");
    t.ask(json!({"ask": "fill", "from": at("s1"), "to": {"sheet": "s1", "row": 0, "col": 0, "rows": 3, "cols": 1}})); assert_eq!(t.show("A3"), "2");
}
