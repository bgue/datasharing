//! Scripts on the real engine: C2 section 7. Compiled code runs in wasmi.
#[allow(dead_code)]
mod engine_help;
use engine_help::*;
use gridlet_core::c1::*;
use serde_json::{json, Value as Json};

/// Items, prices, quantities, and a rule for the total, with sums, a running balance and a list beside them.
fn shop(source: &str) -> T {
    let mut t = T::with(json!({"headings": 1, "columns": [{"id": 0, "name": "item"}, {"id": 1, "name": "price"}, {"id": 2, "name": "quantity"},
        {"id": 3, "name": "total", "rule": {"text": "price * quantity", "dialect": "patter"}}], "buttons": [{"id": "b1", "label": "Go"}]}));
    for (r, (item, price, quantity)) in [("Tea", "2.5", "4"), ("Milk", "1", "12"), ("Bread", "3", "1"), ("Jam", "4.5", "2")].into_iter().enumerate() {
        for (c, text) in [("A", item), ("B", price), ("C", quantity)] { t.typed(&format!("{c}{}", r + 2), text); }
    }
    for (at, text) in [("F1", "=SUM(total)"), ("F2", "=F1*2"), ("G2", "=B2"), ("G3", "=G2+B3"), ("G4", "=G3+B4"), ("G5", "=G4+B5"), ("H1", "=SUM(B2:B5)"), ("I1", "=RAND()+B2*0"), ("J1", "=COUNTA(A2:A9)")] { t.typed(at, text); }
    script(&mut t, source);
    t.news.clear();
    t
}
fn script(t: &mut T, source: &str) { t.apply(json!([{"op": "script", "id": "x1", "source": source}])); }
fn go(t: &mut T) -> Json { serde_json::to_value(t.say(json!({"ask": "run", "script": "x1", "handler": "click of [go]"}))).unwrap() }
/// `on click of [Go]` around some lines.
fn click(lines: &str) -> String { format!("on click of [Go]\n{lines}\nend") }
fn all(t: &mut T) -> Json { t.read(json!({"sheet": "s1", "row": 0, "col": 0, "rows": 40, "cols": 14})) }
fn message(r: &Json) -> &str { r["message"].as_str().unwrap_or_else(|| panic!("not refused: {r}")) }

/// Sends without waiting for the answer, which may never come by itself.
fn send(t: &mut T, n: u32, request: Json) { t.e.ask(json!({"n": n, "request": request}).to_string().as_bytes()); }
fn work(t: &mut T, slices: u32) -> Vec<Json> {
    let mut out = vec![];
    for i in 0..=slices {
        // The clock has to move, or nothing is ever shown.
        t.e.machine.now += 0.02 / 86_400.0;
        let more = i < slices && t.e.more();
        out.extend(t.e.answers().into_iter().map(|a| serde_json::to_value(a.0).unwrap()));
        if !more { break }
    }
    out
}
fn start(t: &mut T) -> Vec<Json> { send(t, 900, json!({"ask": "run", "script": "x1", "handler": "click of [Go]"})); work(t, 1000) }
fn pause(said: &[Json]) -> Json { said.iter().find(|a| a["reply"]["say"] == "pause").unwrap_or_else(|| panic!("no pause in {said:?}"))["reply"].clone() }
fn reply(said: &[Json], n: u32) -> Json { said.iter().find(|a| a["n"] == n).unwrap_or_else(|| panic!("no answer {n} in {said:?}"))["reply"].clone() }
fn answer(t: &mut T, n: u32, pause: &Json, value: Json) -> Vec<Json> { send(t, n, json!({"ask": "answer", "pause": pause["pause"], "value": value})); work(t, 1000) }

#[test]
fn one_step_to_undo() {
    let mut t = shop(&click("repeat for each row in Shop\nset row.price to row.price * 2\nend\nset k1 to f1"));
    let before = all(&mut t);
    let r = go(&mut t);
    assert_eq!(r["say"], "done", "{r}");
    assert_eq!((t.show("B2"), t.show("D3"), t.show("F1"), t.show("K1"), t.show("G5")), ("5".into(), "24".into(), "68".into(), "68".into(), "22".into()));
    let [Reply::Journal { entry: JournalEntry::Do { tx } }] = &t.news[..] else { panic!("{:?}", t.news) };
    assert_eq!((tx.by, tx.label.as_str(), tx.ops.len()), (By::Script, "Go", 2), "{tx:?}");
    let b2 = r["changes"].as_array().unwrap().iter().find(|c| c["row"] == 1 && c["col"] == 1).unwrap();
    assert_eq!((&b2["before"]["v"], &b2["after"]["v"]), (&json!(2.5), &json!(5.0)));
    let after = all(&mut t);
    t.ask(json!({"ask": "undo"}));
    let undone = all(&mut t);
    for (r, line) in before.as_array().unwrap().iter().enumerate() { for (c, v) in line.as_array().unwrap().iter().enumerate() { if (r, c) != (0, 8) { assert_eq!(v, &undone[r][c], "{r} {c}") } } }
    t.ask(json!({"ask": "redo"}));
    assert_eq!(t.show("F1"), "68");
    assert_eq!(after[0][5], all(&mut t)[0][5]);
}

#[test]
fn formulas_are_right_while_it_runs() {
    let mut t = shop(&click("set b2 to 10\nset k1 to f2\nset k2 to d2\nset b3 to 0\nset k3 to g5\nset k4 to sum(Shop.total)\nset a6 to \"Salt\"\nset b6 to 1\nset c6 to 7\nset k5 to d6\nset k6 to j1\nset k7 to sum(Shop.total) & \"\"\nset f1 to 5\nset k8 to f2\nset a6 to \"\"\nset k9 to j1"));
    let r = go(&mut t);
    assert_eq!(r["say"], "done", "{r}");
    let got: Vec<String> = (1..=9).map(|i| t.show(&format!("K{i}"))).collect();
    assert_eq!(got, ["128", "40", "17.5", "52", "7", "5", "\"59\"", "10", "5"], "empty text is still text");
}

#[test]
fn failing_puts_everything_back() {
    for end in ["set z to 1 / 0\nset k1 to z", "set k1 to \"a\" * 2", "set b2 to f1 / 0", "do loop1()"] {
        let functions = "to loop1()\ndo loop1()\nend\n";
        let mut t = shop(&format!("{functions}{}", click(&format!("set f1 to 3\nset g3 to \"x\"\nset d2 to 9\nset a20 to 5\nset b2 to 1\nset b2 to \"a\"\nset b2 to \"b\"\nset a5 to \"\"\nset b5 to \"\"\nset c5 to \"\"\n{end}"))));
        let before = all(&mut t);
        let r = go(&mut t);
        assert!(message(&r).starts_with("Line "), "{r}");
        assert_eq!(before, all(&mut t), "after {end}");
        assert!(t.news.is_empty(), "nothing journalled");
        // Formulas live on.
        t.typed("B2", "4");
        assert_eq!((t.show("D2"), t.show("F1"), t.show("G3")), ("16".into(), "40".into(), "5".into()));
    }
}

#[test]
fn asking_and_telling() {
    let mut t = shop(&click("ask \"How much?\" as number start 3 into much\nset b2 to much\ntell \"Total \" & f1 quietly\nwait 2 seconds\ntell \"Done\"\nask \"Which?\" from Shop.item into which\nset k1 to which\nask \"Sure?\" as yes no into sure\nset k2 to sure"));
    let p = pause(&start(&mut t));
    assert_eq!(p["wants"], json!({"want": "ask", "text": "How much?", "kind": "number", "start": {"t": "number", "v": 3.0}}));
    // Only the script changes the sheet, but looking is free.
    send(&mut t, 901, json!({"ask": "type", "at": {"sheet": "s1", "row": 0, "col": 0}, "text": "hello"}));
    send(&mut t, 902, json!({"ask": "read", "at": {"sheet": "s1", "row": 1, "col": 1, "rows": 1, "cols": 1}}));
    send(&mut t, 903, json!({"ask": "window", "sheet": "s1", "row": 0, "col": 0, "rows": 9, "cols": 9}));
    send(&mut t, 904, json!({"ask": "undo"}));
    let said = work(&mut t, 10);
    assert_eq!((&reply(&said, 901)["why"], &reply(&said, 904)["why"]), (&json!("locked"), &json!("locked")));
    assert_eq!((&reply(&said, 902)["values"][0][0]["v"], &reply(&said, 903)["say"]), (&json!(2.5), &json!("done")));
    let said = answer(&mut t, 905, &p, json!({"t": "text", "v": "lots"}));
    assert_eq!(reply(&said, 905)["why"], "bad_value", "asked again");
    let said = answer(&mut t, 906, &p, json!({"t": "text", "v": "10"}));
    let wants: Vec<&Json> = said.iter().filter(|a| a["reply"]["say"] == "pause").map(|a| &a["reply"]["wants"]).collect();
    assert_eq!(wants, [&json!({"want": "note", "text": "Total 64"}), &json!({"want": "wait", "seconds": 2.0})]);
    let wait = said.iter().rfind(|a| a["reply"]["say"] == "pause").unwrap()["reply"].clone();
    assert_eq!(reply(&answer(&mut t, 907, &p, json!({"t": "blank"})), 907)["why"], "unknown", "already answered");
    let tell = pause(&answer(&mut t, 908, &wait, json!({"t": "blank"})));
    assert_eq!(tell["wants"], json!({"want": "tell", "text": "Done"}));
    let which = pause(&answer(&mut t, 909, &tell, json!({"t": "blank"})));
    assert_eq!(which["wants"]["choices"].as_array().unwrap().len(), 4);
    let sure = pause(&answer(&mut t, 910, &which, json!({"t": "text", "v": "Jam"})));
    assert_eq!(sure["wants"]["kind"], "yes no");
    let said = answer(&mut t, 911, &sure, json!({"t": "bool", "v": true}));
    assert_eq!(reply(&said, 900)["say"], "done");
    assert_eq!((t.show("K1"), t.show("K2"), t.show("B2")), ("\"Jam\"".into(), "true".into(), "10".into()));
}

#[test]
fn stopping_at_any_time() {
    // In a loop without end, with the screen showing how far it is.
    let mut t = shop(&click("repeat while true\nset b2 to b2 + 1\nset n to f1\nend"));
    t.e.machine.since = Some(std::time::Instant::now());
    t.ask(json!({"ask": "window", "sheet": "s1", "row": 0, "col": 0, "rows": 9, "cols": 9}));
    let before = all(&mut t);
    send(&mut t, 900, json!({"ask": "run", "script": "x1", "handler": "click of [Go]"}));
    let said = work(&mut t, 30);
    assert!(said.iter().filter(|a| a["reply"]["say"] == "view").count() > 1, "progress is shown");
    assert!(said.iter().all(|a| a["n"] != 900));
    send(&mut t, 901, json!({"ask": "read", "at": {"sheet": "s1", "row": 1, "col": 1, "rows": 1, "cols": 3}}));
    let line = reply(&work(&mut t, 5), 901)["values"][0].clone();
    assert_eq!(line[0]["v"].as_f64().unwrap() * 4.0, line[2]["v"].as_f64().unwrap(), "values asked for are all right");
    send(&mut t, 902, json!({"ask": "stop"}));
    let said = work(&mut t, 1000);
    assert_eq!((&reply(&said, 902)["say"], message(&reply(&said, 900))), (&json!("done"), "Stopped. Everything is as it was before."));
    assert_eq!(before, all(&mut t));
    // While it waits for an answer.
    script(&mut t, &click("set b2 to 100\nask \"?\" into x"));
    let before = all(&mut t);
    pause(&start(&mut t));
    send(&mut t, 903, json!({"ask": "stop"}));
    assert_eq!(reply(&work(&mut t, 1000), 900)["say"], "refused");
    assert_eq!(before, all(&mut t));
    // With nothing to stop.
    t.ask(json!({"ask": "stop"}));
}

#[test]
fn saving_gives_the_book_from_before() {
    let mut t = shop(&click("set b2 to 100\nset f1 to 1\nask \"?\" into x"));
    let p = pause(&start(&mut t));
    send(&mut t, 901, json!({"ask": "save"}));
    send(&mut t, 902, json!({"ask": "source", "at": {"sheet": "s1", "row": 1, "col": 1}}));
    let said = work(&mut t, 10);
    let book = reply(&said, 901)["book"].clone();
    let cells = book["sheets"][0]["cells"].as_array().unwrap();
    assert!(cells.iter().any(|c| c["content"]["v"] == json!(2.5)) && !cells.iter().any(|c| c["content"]["v"] == json!(100.0)));
    assert_eq!(reply(&said, 902)["text"], "100");
    assert_eq!(reply(&answer(&mut t, 903, &p, json!({"t": "blank"})), 900)["say"], "done");
    assert_eq!(t.show("F1"), "1");
}

#[test]
fn finding_the_script_of_a_button() {
    let mut t = shop("on open\nset k1 to 1\nend");
    t.apply(json!([{"op": "script", "id": "x2", "source": "on click of [Go]\nset k1 to 2\nend"}]));
    let run = |t: &mut T, id: &str, what: &str| serde_json::to_value(t.say(json!({"ask": "run", "script": id, "handler": what}))).unwrap();
    assert_eq!(run(&mut t, "", "click of [GO]")["say"], "done");
    assert_eq!(t.show("K1"), "2");
    assert_eq!(run(&mut t, "x1", "open")["say"], "done");
    assert_eq!(t.show("K1"), "1");
    assert!(message(&run(&mut t, "", "click of [Stop]")).contains("on click of [Stop]"));
    assert_eq!(run(&mut t, "gone", "open")["why"], "unknown");
    // Without a handler nothing runs, and every mistake comes back.
    assert_eq!(run(&mut t, "x1", "")["say"], "done");
    script(&mut t, "on open\nsett k1 to 1\nend\non click of [Go]\nset k1 to\nend");
    let r = run(&mut t, "x1", "");
    let lines: Vec<&str> = message(&r).lines().map(|l| &l[..7]).collect();
    assert_eq!(lines, ["Line 2:", "Line 5:"]);
}

#[test]
fn a_book_from_someone_else_runs_nothing() {
    let mut t = shop(&click("set k1 to 1"));
    let book = t.ask(json!({"ask": "save"}))["book"].clone();
    t.ask(json!({"ask": "load", "book": book, "journal": [], "trusted": false}));
    assert_eq!(go(&mut t)["why"], "locked");
    assert_eq!(t.show("K1"), "");
}

#[test]
fn trying_undoes_only_the_try() {
    let mut t = shop(&click("set b2 to 7\ntry\nset f1 to 1\nset b2 to 8\nset b2 to 9\nset b3 to 1 / 0\notherwise\nset k1 to f1\nend\nset k2 to b2"));
    let r = go(&mut t);
    assert_eq!(r["say"], "done", "{r}");
    assert_eq!((t.show("K1"), t.show("K2"), t.show("F1"), t.show("B2")), ("52".into(), "7".into(), "52".into(), "7".into()));
}

/// The same steps as a script and as edits by hand must leave the same sheet, and a script that fails after them must
/// leave the one from before.
#[test]
fn random_steps_agree_with_edits() {
    let mut seed = 20_261_229u64;
    let mut below = |n: u64| { seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407); (seed >> 33) % n };
    for round in 0..60 {
        let lists = round % 3 == 0;
        let mut hand = shop("");
        if lists { hand.typed("L2", "=FILTER(B2:B5, B2:B5 > 2)"); hand.typed("M1", "=SUM(L1:L9)"); }
        let mut lines = String::new();
        let begun = all(&mut hand);
        for _ in 0..12 {
            let row = below(8) + 1;
            let to = format!("{}{row}", ["b", "c", "d", "f", "g", "a", "l"][below(7) as usize]);
            match below(5) {
                0 | 1 => { let v = below(9); lines += &format!("set {to} to {v}\n"); hand.typed(&to.to_uppercase(), &v.to_string()); }
                2 => { lines += &format!("set {to} to missing\n"); lines = format!("set missing to blank\n{}", lines.replace("set missing to blank\n", "")); clear(&mut hand, &to.to_uppercase()); }
                _ => {
                    let from = ["f1", "f2", "g5", "h1", "d3", "j1", "l3", "m1", "g3", "d6"][below(10) as usize];
                    let v = hand.value(&from.to_uppercase());
                    if v["t"] == "problem" { continue }
                    lines += &format!("set {to} to {from}\n");
                    let (row, col) = at_of(&to.to_uppercase());
                    hand.apply(json!([{"op": "set", "at": {"sheet": "s1", "row": row, "col": col, "rows": 1, "cols": 1}, "cells": [[v]]}]));
                }
            }
        }
        let mut t = shop("");
        if lists { t.typed("L2", "=FILTER(B2:B5, B2:B5 > 2)"); t.typed("M1", "=SUM(L1:L9)"); }
        script(&mut t, &click(&format!("{lines}set z to 1 / 0\nset n1 to z")).replace("missing", "nothing1"));
        let before = all(&mut t);
        assert_eq!(before.as_array().unwrap()[1..], begun.as_array().unwrap()[1..]);
        assert_eq!(go(&mut t)["say"], "refused");
        assert_eq!(all(&mut t), before, "failing: {lines}");
        script(&mut t, &click(&lines).replace("missing", "nothing1"));
        let r = go(&mut t);
        assert_eq!(r["say"], "done", "{r} {lines}");
        // Random numbers aside, which are new after every change.
        let (mut a, mut b) = (all(&mut t), all(&mut hand));
        a[0][8] = Json::Null;
        b[0][8] = Json::Null;
        assert_eq!(a, b, "{lines}");
    }
}
fn clear(t: &mut T, at: &str) { let (row, col) = at_of(at); t.apply(json!([{"op": "set", "at": {"sheet": "s1", "row": row, "col": col, "rows": 1, "cols": 1}, "cells": [[{"t": "blank"}]]}])); }

#[test]
fn many_writes() {
    let mut t = shop(&click("set n to 0\nrepeat 3000 times\nset n to n + 1\nset k1 to \"some text \" & n\nset b2 to n\nset k2 to f1\nend"));
    let r = go(&mut t);
    assert_eq!(r["say"], "done", "{r}");
    assert_eq!((t.show("K1"), t.show("K2")), ("\"some text 3000\"".into(), "12024".into()));
}

/// What is shown, line by line.
fn lines(t: &mut T, rows: u32, cols: u32) -> Vec<String> { (1..=rows).map(|r| (0..cols).map(|c| t.show(&format!("{}{r}", (b'A' + c as u8) as char))).collect::<Vec<_>>().join(" ").replace('"', "")).collect() }
/// Nothing may differ from a book that was opened just now.
fn as_new(t: &mut T) {
    let now = all(t);
    let saved = serde_json::to_value(t.say(json!({"ask": "save"}))).unwrap()["book"].clone();
    let new = all(&mut T::open(saved));
    for (r, (a, b)) in now.as_array().unwrap().iter().zip(new.as_array().unwrap()).enumerate() { for (c, (a, b)) in a.as_array().unwrap().iter().zip(b.as_array().unwrap()).enumerate() { if (r, c) != (0, 8) { assert_eq!(a, b, "row {r} column {c}") } } }
}

#[test]
fn rows_are_added_deleted_and_sorted() {
    let cases = [
        ("insert row in Shop with item: \"Rice\", price: 2, quantity: 3\nset k1 to f1", vec!["Tea 2.5 4 10", "Milk 1 12 12", "Bread 3 1 3", "Jam 4.5 2 9", "Rice 2 3 6"], "40"),
        ("repeat for each row in Shop\nif row.quantity < 3 then\ndelete row\nend\nend\nset k1 to f1", vec!["Tea 2.5 4 10", "Milk 1 12 12"], "22"),
        ("set b7 to 4\nset n to 0\nrepeat for each row in Shop\nadd 1 to n\nif n is 6 then\ndelete row\nend\nend\nsort Shop by total\nset k1 to f1", vec!["Bread 3 1 3", "Jam 4.5 2 9", "Tea 2.5 4 10", "Milk 1 12 12"], "34"),
        ("sort Shop by total\nset k1 to f1", vec!["Bread 3 1 3", "Jam 4.5 2 9", "Tea 2.5 4 10", "Milk 1 12 12"], "34"),
        ("set b2 to 100\nsort Shop by total down\nset c2 to 1\nset k1 to d2", vec!["Tea 100 1 100", "Milk 1 12 12", "Jam 4.5 2 9", "Bread 3 1 3"], "100"),
        ("repeat for each row in Shop\nif row.item is \"Milk\" then\ndelete row\nend\nend\nsort Shop by item\ninsert row in Shop with item: \"Oil\", price: 9, quantity: 1\nrepeat for each row in Shop\nif row.item is \"Jam\" then\ndelete row\nend\nend\nsort Shop by price down\nset a2 to \"Best\"\nset k1 to f1", vec!["Best 9 1 9", "Bread 3 1 3", "Tea 2.5 4 10"], "22"),
    ];
    for (source, want, k1) in cases {
        let mut t = shop(&click(source));
        let before = all(&mut t);
        let r = go(&mut t);
        assert_eq!(r["say"], "done", "{r}\n{source}");
        let got = lines(&mut t, want.len() as u32 + 1, 4);
        assert_eq!(got[1..], want, "{source}");
        assert!(got.len() < 6 || t.show("A7").is_empty());
        // k1 is on row 1, which never moves.
        assert_eq!(t.show("K1"), k1, "{source}");
        assert_eq!(t.news.iter().filter(|n| matches!(n, Reply::Journal { .. })).count(), 1, "one step");
        as_new(&mut t);
        t.ask(json!({"ask": "undo"}));
        same(&before, &all(&mut t));
        t.ask(json!({"ask": "redo"}));
        assert_eq!(lines(&mut t, want.len() as u32 + 1, 4), got);
        // And when it fails instead.
        let mut t = shop(&click(&format!("{source}\nset z to 1 / 0")));
        let before = all(&mut t);
        assert!(message(&go(&mut t)).contains("divide by zero"));
        same(&before, &all(&mut t));
        as_new(&mut t);
    }
}
fn same(a: &Json, b: &Json) {
    for (r, (a, b)) in a.as_array().unwrap().iter().zip(b.as_array().unwrap()).enumerate() { for (c, (a, b)) in a.as_array().unwrap().iter().zip(b.as_array().unwrap()).enumerate() { if (r, c) != (0, 8) { assert_eq!(a, b, "row {r} column {c}") } } }
}

#[test]
fn calls_go_out_and_come_back() {
    let mut t = shop(&click("call stock.price with item: a2, when: date(2027, 1, 5), more: record(tags: list(1, \"b\")) within 9 seconds into answer\nset b2 to answer.data.price\ngo to b2\nprogress 1 of 2"));
    let p = pause(&start(&mut t));
    let w = &p["wants"];
    assert_eq!((&w["want"], &w["service"], &w["within"]), (&json!("call"), &json!("stock.price"), &json!(9.0)));
    assert_eq!(w["with"]["v"], json!({"item": {"t": "text", "v": "Tea"}, "when": {"t": "date", "v": 46392.0}, "more": {"t": "record", "v": {"tags": {"t": "list", "v": [{"t": "number", "v": 1.0}, {"t": "text", "v": "b"}]}}}}));
    // Anything but a record isn't an answer, and it goes on waiting.
    assert_eq!(reply(&answer(&mut t, 7, &p, json!({"t": "text", "v": "[1]"})), 7)["why"], "bad_value");
    let said = answer(&mut t, 8, &p, json!({"t": "text", "v": "{\"ok\": true, \"data\": {\"price\": 7}}"}));
    assert_eq!(reply(&said, 8)["say"], "done");
    assert_eq!(reply(&said, 900)["say"], "done", "{said:?}");
    assert_eq!((t.show("B2"), t.show("D2")), ("7".into(), "28".into()));
    let wants: Vec<&Json> = said.iter().map(|a| &a["reply"]["wants"]).filter(|w| w.is_object()).collect();
    assert_eq!(wants, [&json!({"want": "go", "at": {"sheet": "s1", "row": 1, "col": 1, "rows": 1, "cols": 1}}), &json!({"want": "progress", "at": 1.0, "of": 2.0})]);
}

/// Any mix of changes to rows: what the script sees is what the book then has, and all of it can be undone or fail.
#[test]
fn rows_changed_at_random() {
    let rounds: u64 = std::env::var("GRIDLET_ROUNDS").ok().and_then(|r| r.parse().ok()).unwrap_or(60);
    let first: u64 = std::env::var("GRIDLET_SEED").ok().and_then(|r| r.parse().ok()).unwrap_or(1);
    for seed in first..first + rounds {
        let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
        let mut roll = |n: u64| { state ^= state << 13; state ^= state >> 7; state ^= state << 17; (state >> 20) % n };
        let mut lines: Vec<String> = vec![];
        for i in 0..2 + roll(8) {
            lines.push(match roll(8) {
                0 | 1 => format!("insert row in Shop with item: \"N{i}\", price: {}, quantity: {}", roll(9), roll(9)),
                2 => format!("repeat for each row in Shop\nif row.price < {} then\ndelete row\nend\nend", roll(5)),
                3 => format!("set n to 0\nrepeat for each row in Shop\nadd 1 to n\nif n is {} then\ndelete row\nend\nend", 1 + roll(6)),
                4 | 5 => format!("sort Shop by {}{}", ["item", "price", "quantity", "total"][roll(4) as usize], ["", " down"][roll(2) as usize]),
                6 => format!("set {}{} to {}", ["b", "c"][roll(2) as usize], 2 + roll(6), roll(9)),
                _ => format!("repeat for each row in Shop\nset row.price to row.price + {}\nend", roll(4)),
            });
        }
        let seen = "set seen to \"\"\nrepeat for each row in Shop\nset seen to seen & row.item & \" \" & row.price & \" \" & row.total & \";\"\nend\nset l1 to seen & f1 & \" \" & sum(e2:e40)";
        let source = format!("{}\n{seen}", lines.join("\n"));
        // Formulas of each row's own, as people fill them down.
        let shop = |source: &str| { let mut t = shop(source); for r in 2..6 { t.typed(&format!("E{r}"), &format!("=B{r}*C{r}+1")); } t.news.clear(); t };
        let mut t = shop(&click(&source));
        let before = all(&mut t);
        let r = go(&mut t);
        // By its name, a cell can still be on a row that has been deleted.
        if r["say"] != "done" && message(&r).contains("has been deleted") { same(&before, &all(&mut t)); as_new(&mut t); continue }
        assert_eq!(r["say"], "done", "seed {seed}: {r}\n{source}");
        let after = all(&mut t);
        let cell = |row: &Json, c: usize| if row[c]["t"] == "blank" { String::new() } else { short(&row[c]).replace('"', "") };
        let rows = after.as_array().unwrap();
        let mut end = 40;
        while end > 1 && (0..3).all(|c| rows[end - 1][c]["t"] == "blank") { end -= 1 }
        // Column G to J hold formulas of their own on some rows, which count as data too.
        let told = short(&rows[0][11]).replace('"', "");
        let mut book: String = rows[1..end].iter().map(|r| format!("{} {} {};", cell(r, 0), cell(r, 1), cell(r, 3))).collect();
        let (list, sums) = told.rsplit_once(';').unwrap_or(("", &told));
        let list: Vec<&str> = list.split(';').filter(|l| !l.trim_matches([' ', '0']).is_empty()).collect();
        book.pop();
        let have: Vec<&str> = book.split(';').filter(|l| !l.trim_matches([' ', '0']).is_empty()).collect();
        assert_eq!(list, have, "seed {seed}\n{source}");
        let e: f64 = rows[1..].iter().filter_map(|r| r[4]["v"].as_f64()).sum();
        let sums: Vec<f64> = sums.split(' ').map(|n| n.parse().unwrap()).collect();
        assert_eq!(sums, [cell(&rows[0], 5).parse().unwrap(), e], "seed {seed}\n{source}");
        as_new(&mut t);
        t.ask(json!({"ask": "undo"}));
        same(&before, &all(&mut t));
        t.ask(json!({"ask": "redo"}));
        same(&after, &all(&mut t));
        let mut t = shop(&click(&format!("{source}\nset z to 1 / 0")));
        assert_eq!(go(&mut t)["say"], "refused");
        same(&before, &all(&mut t));
        as_new(&mut t);
    }
}

/// Which scripts want to run, and forgets them.
fn due(t: &mut T) -> Vec<(String, String)> {
    let all: Vec<Reply> = t.news.drain(..).collect();
    all.iter().filter_map(|r| { let r = serde_json::to_value(r).unwrap(); let w = &r["wants"]; (w["want"] == "run").then(|| (w["script"].as_str().unwrap().into(), w["handler"].as_str().unwrap().into())) }).collect()
}
#[test]
fn a_change_starts_scripts() {
    let on = |place: &str, lines: &str| format!("on change of {place}\n{lines}\nend");
    let mut t = shop(&on("quantity", "if row.quantity < 0 then\nundo\nend\nset k1 to k1 & row.item\nset row.price to row.price + 1"));
    let want = vec![("x1".to_string(), "change of quantity".to_string())];
    let start = |t: &mut T| serde_json::to_value(t.say(json!({"ask": "run", "script": "x1", "handler": "change of quantity"}))).unwrap();
    assert!(due(&mut t).is_empty());
    t.typed("C3", "5");
    assert_eq!(due(&mut t), want);
    assert_eq!(start(&mut t)["say"], "done");
    assert_eq!((t.show("K1"), t.show("B3"), t.show("D3")), ("\"Milk\"".into(), "2".into(), "10".into()));
    // Its own changes start nothing, and nor do others, the same again, undoing, a host, or coming and going rows.
    assert!(due(&mut t).is_empty());
    assert_eq!(start(&mut t)["why"], "unknown");
    t.typed("B3", "9");
    t.typed("C3", "5");
    t.ask(json!({"ask": "undo"}));
    t.ask(json!({"ask": "undo"}));
    t.ask(json!({"ask": "apply", "tx": {"id": "h1", "by": "api", "label": "x", "ops": [{"op": "set", "at": {"sheet": "s1", "row": 1, "col": 2, "rows": 1, "cols": 1}, "cells": [[{"t": "number", "v": 77}]]}], "now": 46384.5, "seed": 1}}));
    assert!(due(&mut t).is_empty());
    // What it says no to is as it was, and so are its own changes.
    let before = all(&mut t);
    t.typed("C4", "-1");
    assert_eq!(due(&mut t), want);
    assert_eq!(start(&mut t)["say"], "done");
    same(&before, &all(&mut t));
    as_new(&mut t);
    // Unless someone was quicker.
    t.typed("C4", "-2");
    t.typed("A4", "Bun");
    assert!(message(&start(&mut t)).contains("changed again"));
    assert_eq!((t.show("C4"), t.show("K1")), ("-2".into(), "\"Milk\"".into()));
    // Several rows at once are a run each, and a row that has moved is still the same one.
    t.news.clear();
    t.ask(json!({"ask": "fill", "from": {"sheet": "s1", "row": 1, "col": 2, "rows": 1, "cols": 1}, "to": {"sheet": "s1", "row": 1, "col": 2, "rows": 4, "cols": 1}}));
    let n = due(&mut t).len();
    assert_eq!(n, 3);
    t.ask(json!({"ask": "sort_by", "sheet": "s1", "by": [{"column": 0}]}));
    for _ in 0..n { assert_eq!(start(&mut t)["say"], "done"); }
    assert_eq!(t.show("K1"), "\"MilkMilkBunJam\"");
}
#[test]
fn places_that_scripts_watch() {
    let watch = |place: &str, at: &str| { let mut t = shop(&format!("on change of {place}\ntell 1\nend")); t.typed(at, "42"); due(&mut t).len() };
    for (place, at, n) in [("Shop.price", "B2", 1), ("price", "C2", 0), ("b2:b3", "B3", 1), ("b2:b3", "B4", 0), ("b2", "B2", 1), ("Shop", "M30", 1), ("[total]", "B2", 0), ("nothing", "B2", 0)] { assert_eq!(watch(place, at), n, "{place} {at}"); }
    let mut t = shop("on change of nothing\nend");
    assert!(message(&serde_json::to_value(t.say(json!({"ask": "run", "script": "x1", "handler": ""}))).unwrap()).contains("no cells called nothing"));
    let mut t = shop(&click("undo"));
    assert!(message(&go(&mut t)).contains("on change of"));
}
#[test]
fn typing_waits_for_a_script_that_nobody_asked_for() {
    let mut t = shop("on change of price\nrepeat 3000 times\nset k1 to k1 + 1\nend\nend");
    t.typed("B2", "3");
    send(&mut t, 800, json!({"ask": "run", "script": "x1", "handler": "change of price"}));
    send(&mut t, 801, json!({"ask": "type", "at": {"sheet": "s1", "row": 2, "col": 1}, "text": "8"}));
    let said = work(&mut t, 5000);
    assert_eq!((&reply(&said, 800)["say"], &reply(&said, 801)["say"]), (&json!("done"), &json!("done")));
    assert_eq!((t.show("K1"), t.show("B3")), ("3000".into(), "8".into()));
}

/// Goes on until the script wants something, and gives that.
fn wants(t: &mut T) -> (String, Json) {
    let mut all: Vec<Json> = t.news.drain(..).map(|r| serde_json::to_value(r).unwrap()).collect();
    all.extend(work(t, 200).into_iter().map(|a| a["reply"].clone()));
    all.iter().rev().find(|r| r["say"] == "pause").map(|r| (r["pause"].as_str().unwrap().to_string(), r["wants"].clone())).unwrap_or_else(|| panic!("{all:?}"))
}
#[test]
fn rows_are_submitted_and_checked() {
    let at = |row: u32| json!({"sheet": "s1", "row": row, "col": 1});
    let mut t = shop(&(click("set row.price to 50\nsubmit row to orders.new\nset k1 to \"on\"\ntry\ncheck Shop\notherwise\nset k2 to problem.message\nend\ndelete row\nsubmit 3:3 to orders")
        + "\non check of Shop\nif row.price > 40 then\nmark row.price with \"Dear: \" & row.item\nmark row with \"Both\"\nend\nend\non check of quantity\nset k9 to 1\nend\non check of nothing\ntell 1\nend\non reply from orders.new\nset k3 to reply.data.number & row.item\nend\non select of price\nset k4 to row.item\nend"));
    let before = all(&mut t);
    send(&mut t, 900, json!({"ask": "run", "script": "x1", "handler": "click of Go", "at": at(1)}));
    let (p, w) = wants(&mut t);
    assert_eq!((&w["want"], &w["service"], &w["at"]["row"], &w["at"]["rows"]), (&json!("submit"), &json!("orders.new"), &json!(1), &json!(1)));
    // Meanwhile its rows can be read, and checked by scripts, but nothing else runs.
    let run = |t: &mut T, h: &str, row| serde_json::to_value(t.say(json!({"ask": "run", "script": "x1", "handler": h, "at": at(row)}))).unwrap();
    assert_eq!(run(&mut t, "check of Shop", 1)["marks"], json!([{"row": 1, "col": 1, "text": "Dear: Tea"}, {"row": 1, "text": "Both"}]));
    assert_eq!(run(&mut t, "check of Shop", 2)["marks"], json!([]));
    assert!(message(&run(&mut t, "check of quantity", 1)).contains("only looks"));
    assert_eq!(run(&mut t, "check of nothing", 1)["say"], "done");
    assert_eq!(run(&mut t, "select of price", 1)["why"], "locked");
    t.ask(json!({"ask": "answer", "pause": p, "value": {"t": "blank"}}));
    let (p, w) = wants(&mut t);
    assert_eq!((w.get("service"), &w["at"]["row"], &w["at"]["rows"]), (None, &json!(1), &json!(4)));
    t.ask(json!({"ask": "answer", "pause": p, "value": {"t": "text", "v": "Row 2 is wrong."}}));
    let (p, _) = wants(&mut t);
    // Not caught, a problem ends the script and all is as it was.
    send(&mut t, 901, json!({"ask": "answer", "pause": p, "value": {"t": "text", "v": "Not good."}}));
    let said = work(&mut t, 200);
    assert!(message(&reply(&said, 900)).contains("Not good."));
    same(&before, &all(&mut t));
    as_new(&mut t);
    // What came back, and where the person is.
    t.ask(json!({"ask": "run", "script": "x1", "handler": "reply from Orders.new", "at": at(2), "with": "{\"data\": {\"number\": 7}}"}));
    run(&mut t, "select of price", 3);
    assert_eq!(t.show("K4"), t.show("A4"));
    assert_eq!(t.show("K3"), format!("\"7{}", &t.show("A3")[1..]));
    // Stop, while a check is under way, ends both.
    send(&mut t, 910, json!({"ask": "run", "script": "x1", "handler": "click of Go", "at": at(1)}));
    work(&mut t, 200);
    send(&mut t, 911, json!({"ask": "run", "script": "x1", "handler": "check of Shop", "at": at(1)}));
    send(&mut t, 912, json!({"ask": "stop"}));
    let said = work(&mut t, 200);
    assert_eq!(reply(&said, 910)["why"], "locked");
    as_new(&mut t);
}
#[test]
fn rows_that_can_not_be_submitted() {
    for (lines, says) in [("sort Shop by price\nsubmit 2:2 to x", "before sort"), ("submit row to x", "no row here"), ("repeat for each row in Shop\ndelete row\nsubmit row to x\nend", "deleted"), ("submit 1:2000 to x", "1,000"), ("repeat for each row in Shop\nmark row with \"no\"\nend", "only for on check")] {
        let mut t = shop(&click(lines));
        let r = go(&mut t);
        assert!(message(&r).contains(says), "{lines}: {r}");
        as_new(&mut t);
    }
}

#[test]
fn a_check_inside_a_script() {
    let mut t = shop(&(click("try\ncheck Shop\ntell \"Good.\"\notherwise\ntell problem.message\nend") + "\non check of Shop\nif row.price > 1 and row.item is \"Milk\" then\nmark row.price with \"No more than 10 of \" & row.item & \".\"\nend\nend"));
    for _ in 0..3 {
        send(&mut t, 900, json!({"ask": "run", "script": "x1", "handler": "click of Go"}));
        let (p, w) = wants(&mut t);
        let n = w["at"]["rows"].as_u64().unwrap();
        for row in 1..=n { t.say(json!({"ask": "run", "script": "x1", "handler": "check of Shop", "at": {"sheet": "s1", "row": row, "col": 0}})); }
        t.ask(json!({"ask": "answer", "pause": p, "value": {"t": "text", "v": "Bad."}}));
        let (p, w) = wants(&mut t);
        assert_eq!(w["text"], "Bad.");
        send(&mut t, 901, json!({"ask": "answer", "pause": p, "value": {"t": "blank"}}));
        assert_eq!(reply(&work(&mut t, 200), 900)["say"], "done");
        as_new(&mut t);
    }
}

const FORM: &str = "to cost(item, quantity)
give 2 * quantity
end
dialog [New order]
  title \"New order\"
  field name \"Who?\" needed
  field item \"What?\" from Shop.item
  field quantity \"How many?\" as number start 1
  field gift \"Present?\" as yes no
  field message \"Card\" as long text needed when dialog.gift
  text \"Cost: \" & cost(dialog.item, dialog.quantity)
  buttons \"Add\", \"Cancel\"
  on check
    if dialog.quantity > 100 then
      mark dialog.quantity with \"Too many.\"
      mark dialog with \"Sorry.\"
    end
  end
  on change of item
    set dialog.quantity to 7
  end
end
";
fn act(t: &mut T, pause: &str, what: Json) -> (String, Json) {
    send(t, 950, json!({"ask": "answer", "pause": pause, "value": {"t": "text", "v": what.to_string()}}));
    wants(t)
}
/// What a dialog shows, in short.
fn shown(w: &Json) -> String {
    let parts: Vec<String> = w["parts"].as_array().unwrap_or_else(|| panic!("{w}")).iter().map(|p| if let Some(s) = p["text"].as_str() { s.into() } else { p["field"].as_str().unwrap_or("-").to_string() }).collect();
    parts.join(",")
}
#[test]
fn a_dialog() {
    let mut t = shop(&(FORM.to_string() + &click("open [New order] with name: \"Ann\" into answer\nset k1 to answer.name & answer.item & answer.quantity & \"/\" & answer.message & \"/\" & answer.button\nif answer.button is blank then\nset k2 to \"closed\"\nend")));
    let begin = |t: &mut T| { send(t, 900, json!({"ask": "run", "script": "x1", "handler": "click of Go"})); wants(t) };
    let (p, w) = begin(&mut t);
    assert_eq!((w["want"].as_str(), w["fresh"].as_bool(), w["title"].as_str(), shown(&w).as_str()), (Some("dialog"), Some(true), Some("New order"), "name,item,quantity,gift,-,Cost: 2"), "{w}");
    assert_eq!((&w["buttons"], &w["marks"]), (&json!(["Add", "Cancel"]), &json!([])));
    assert_eq!((&w["parts"][0]["value"], &w["parts"][0]["needed"], &w["parts"][2]["value"], &w["parts"][3]["value"]), (&json!({"t": "text", "v": "Ann"}), &json!(true), &json!({"t": "number", "v": 1.0}), &json!({"t": "bool", "v": false})), "{w}");
    let milk = w["parts"][1]["choices"][0]["v"].as_str().unwrap().to_string();
    // As it is typed.
    let v = |name: &str, item: Json, n: &str, gift: bool, message: &str| json!({"name": name, "item": item, "quantity": n, "gift": gift, "message": message});
    let (p, w) = act(&mut t, &p, json!({"do": "change", "field": "quantity", "values": v("Ann", Json::Null, "3", false, "")}));
    assert_eq!((shown(&w).as_str(), w["fresh"].as_bool()), ("name,item,quantity,gift,-,Cost: 6", Some(false)));
    assert!(w["parts"][2].get("value").is_none() && w["parts"][1].get("choices").is_none(), "what hasn't changed isn't told: {w}");
    let (p, w) = act(&mut t, &p, json!({"do": "change", "field": "item", "values": v("Ann", json!(0), "3", true, "")}));
    assert_eq!((shown(&w).as_str(), &w["parts"][2]["value"], &w["parts"][1]["chosen"]), ("name,item,quantity,gift,message,Cost: 14", &json!({"t": "number", "v": 7.0}), &json!([0])));
    // The first button looks at everything.
    let (p, w) = act(&mut t, &p, json!({"do": "press", "button": 0, "values": v(" ", json!(0), "lots", true, "")}));
    let marks: Vec<&str> = w["marks"].as_array().unwrap().iter().map(|m| m["field"].as_str().unwrap()).collect();
    assert_eq!(marks, ["name", "quantity", "message"], "{w}");
    let (p, w) = act(&mut t, &p, json!({"do": "change", "field": "name", "values": v("Bo", json!(0), "lots", true, "")}));
    assert_eq!(w["marks"].as_array().unwrap().len(), 2, "{w}");
    let (p, w) = act(&mut t, &p, json!({"do": "press", "button": 0, "values": v("Bo", json!(0), "101", true, "Hi")}));
    assert_eq!(w["marks"], json!([{"field": "quantity", "text": "Too many."}, {"text": "Sorry."}]), "{w}");
    // A hidden field has no value.
    let (p, _) = act(&mut t, &p, json!({"do": "change", "field": "gift", "values": v("Bo", json!(0), "100", false, "Hi")}));
    send(&mut t, 960, json!({"ask": "answer", "pause": p, "value": {"t": "text", "v": json!({"do": "press", "button": 0, "values": v("Bo", json!(0), "100", false, "Hi")}).to_string()}}));
    let said = work(&mut t, 200);
    assert_eq!(reply(&said, 900)["say"], "done", "{said:?}");
    assert_eq!(t.show("K1"), format!("\"Bo{milk}100//Add\""));
    // Another button asks for nothing, and so does the cross.
    let (p, _) = begin(&mut t);
    send(&mut t, 961, json!({"ask": "answer", "pause": p, "value": {"t": "text", "v": json!({"do": "press", "button": 1, "values": v("", Json::Null, "x", false, "")}).to_string()}}));
    work(&mut t, 200);
    assert_eq!(t.show("K1"), "\"//Cancel\"");
    let (p, _) = begin(&mut t);
    send(&mut t, 962, json!({"ask": "answer", "pause": p, "value": {"t": "text", "v": "{\"do\": \"close\"}"}}));
    work(&mut t, 200);
    assert_eq!(t.show("K2"), "\"closed\"");
    // An answer that is none, and Stop.
    let (p, _) = begin(&mut t);
    send(&mut t, 963, json!({"ask": "answer", "pause": p, "value": {"t": "number", "v": 1}}));
    assert_eq!(reply(&work(&mut t, 200), 963)["say"], "refused");
    send(&mut t, 964, json!({"ask": "stop"}));
    work(&mut t, 200);
    as_new(&mut t);
}
#[test]
fn dialogs_inside_dialogs_and_ones_that_fail() {
    let mut t = shop(&("dialog inner\nfield a \"A\"\non change of a\nset k5 to 1 + \"x\"\nend\nend\ndialog looks\nfield a \"A\"\ntext bad()\nend\nto bad()\nset k6 to 1\ngive \"no\"\nend\ndialog outer\nfield a \"A\"\non change of a\ntry\nopen inner with a: dialog.a into x\notherwise\nset dialog.a to \"failed\"\nend\nend\nend\n".to_string()
        + &click("open looks\nopen outer into y\nset k1 to y.a\ntell \"end\"")));
    let press = json!({"do": "press", "button": 0, "values": {}});
    send(&mut t, 900, json!({"ask": "run", "script": "x1", "handler": "click of Go"}));
    let (p, w) = wants(&mut t);
    assert_eq!((shown(&w).as_str(), w["buttons"].clone()), ("a,", json!(["OK", "Cancel"])), "a text can't change a cell");
    let (p, w) = act(&mut t, &p, press.clone());
    let outer = w["id"].clone();
    let (p, w) = act(&mut t, &p, json!({"do": "change", "field": "a", "values": {"a": "one"}}));
    assert_ne!(w["id"], outer);
    assert_eq!(w["parts"][0]["value"]["v"], "one");
    let (p, w) = act(&mut t, &p, json!({"do": "change", "field": "a", "values": {"a": "two"}}));
    assert_eq!((&w["id"], &w["fresh"], &w["parts"][0]["value"]["v"]), (&outer, &json!(true), &json!("failed")), "{w}");
    let (_, w) = act(&mut t, &p, press);
    assert_eq!(w["text"], "end");
    assert!(t.show("K6").is_empty() || t.show("K6") == "blank", "{}", t.show("K6"));
    send(&mut t, 970, json!({"ask": "stop"}));
    work(&mut t, 200);
    as_new(&mut t);
}
#[test]
fn a_dialog_without_handlers() {
    let mut t = shop(&("dialog f\nfield name \"Who?\" needed\nfield q \"How many?\" as number start 1\nfield w \"When?\" as date\ntext \"Cost: \" & 2 * dialog.q\nend\n".to_string() + &click("open f into a")));
    send(&mut t, 900, json!({"ask": "run", "script": "x1", "handler": "click of Go"}));
    let (p, _) = wants(&mut t);
    let (p, w) = act(&mut t, &p, json!({"do": "type", "field": "q", "values": {"name": "A", "q": "", "w": ""}}));
    assert_eq!(shown(&w), "name,q,w,Cost: 0");
    let (_, w) = act(&mut t, &p, json!({"do": "type", "field": "q", "values": {"name": "A", "q": "12", "w": ""}}));
    assert_eq!(shown(&w), "name,q,w,Cost: 24");
    send(&mut t, 970, json!({"ask": "stop"}));
    work(&mut t, 200);
    as_new(&mut t);
}
