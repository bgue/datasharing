use gridlet_core::c1;
use gridlet_core::patter::*;
use serde_json::Value as Json;
use std::time::Instant;

fn fixture(name: &str) -> Vec<Json> {
    let path = format!("{}/../contracts/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    let json: Json = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    json["cases"].as_array().unwrap().clone()
}
fn text_of(v: &Json) -> &str { v.as_str().unwrap() }

fn why(w: Why) -> &'static str {
    match w {
        Why::Ended => "ended", Why::Unexpected => "unexpected", Why::Character => "character",
        Why::TooLong => "too_long", Why::TooDeep => "too_deep", Why::TooBig => "too_big",
    }
}
fn result(text: &str) -> String {
    match parse(text) {
        Ok(tree) => tree.written(),
        Err(e) => format!("{} {}..{}", why(e.why), e.at, e.end),
    }
}

#[test]
fn parse_fixtures() {
    let mut wrong = Vec::new();
    let cases = fixture("parse");
    for c in &cases {
        let text = match c["text"].as_str() {
            Some(s) => s.to_string(),
            None => text_of(&c["text"]["repeat"]).repeat(c["text"]["times"].as_u64().unwrap() as usize),
        };
        let want = match c.get("tree") {
            Some(t) => text_of(t).to_string(),
            None => format!("{} {}..{}", text_of(&c["error"]["why"]), c["error"]["at"], c["error"]["end"]),
        };
        let got = result(&text);
        if got != want { wrong.push(format!("{:?}: {got}, not {want}", &text[..text.len().min(60)])); }
    }
    println!("parse.json: {} cases", cases.len());
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// Days since 1899-12-30: 2026-06-15.
const NOW: f64 = 46188.0;

#[test]
fn typed_fixtures() {
    let mut wrong = Vec::new();
    let cases = fixture("typed");
    for c in &cases {
        let got = read_typed(text_of(&c["text"]), text_of(&c["region"]), NOW);
        let want: c1::Content = serde_json::from_value(c["gives"].clone()).unwrap();
        if got.content != want || got.format.as_deref() != c["format"].as_str() {
            wrong.push(format!("{}: {:?} {:?}", c, got.content, got.format));
        }
    }
    println!("typed.json: {} cases", cases.len());
    assert!(wrong.is_empty(), "{wrong:#?}");
}

fn columns(sheet: &str) -> Option<Vec<(u32, String)>> {
    match sheet.to_lowercase().as_str() {
        "shop" => Some(vec![(1, "price".into())]),
        "other" => Some(vec![]),
        _ => None,
    }
}
fn place(row: u32, col: u32, in_rule: bool) -> Place<'static> {
    Place { sheet: "Shop", row, col, in_rule, columns: &columns }
}
/// "B2" as (row, column).
fn address(s: &str) -> (u32, u32) {
    match parse(s).unwrap().nodes[0].kind { Kind::Cell(c) => (c.row, c.col), _ => panic!("not a cell: {s}") }
}

#[test]
fn reference_fixtures() {
    let mut wrong = Vec::new();
    let cases = fixture("references");
    for c in &cases {
        let (row, col) = address(text_of(&c["at"]));
        let formula = text_of(&c["formula"]);
        let d = &c["do"];
        let shop = || "Shop".to_string();
        let n = |v: &Json| v.as_u64().unwrap() as u32;
        let change = if let Some(axis) = d["insert"].as_str() {
            Change::Insert { sheet: shop(), rows: axis == "row", at: n(&d["at"]) - 1, count: n(&d["count"]) }
        } else if let Some(axis) = d["delete"].as_str() {
            let (at, count) = match d["named"].as_str() {
                Some(name) => (columns("shop").unwrap().iter().find(|c| c.1 == name).unwrap().0, 1),
                None => (n(&d["at"]) - 1, n(&d["count"])),
            };
            Change::Delete { sheet: shop(), rows: axis == "row", at, count }
        } else if let Some(source) = d["move"].as_str() {
            let (a, b) = source.split_once(':').unwrap_or((source, source));
            let ((r1, c1), (r2, c2)) = (address(a), address(b));
            let (to_row, to_col) = address(text_of(&d["to"]));
            Change::Move {
                from_sheet: shop(), row: r1, col: c1, rows: r2 - r1 + 1, cols: c2 - c1 + 1, to_sheet: shop(), to_row, to_col,
                moved: (r1..=r2).contains(&row) && (c1..=c2).contains(&col),
            }
        } else if let Some(to) = d["copyTo"].as_str() {
            let (r, k) = address(to);
            Change::Copy { down: i64::from(r) - i64::from(row), right: i64::from(k) - i64::from(col) }
        } else if let Some(from) = d["sort"].as_str() {
            let number = |s: &str| s.strip_prefix("row ").unwrap().parse::<u32>().unwrap() - 1;
            Change::SortRow { from: number(from), to: number(text_of(&d["to"])) }
        } else {
            Change::RenameColumn { sheet: shop(), from: text_of(&d["rename"]).into(), to: text_of(&d["to"]).into() }
        };
        let got = rewrite(formula, &place(row, col, false), &change).unwrap_or_else(|| formula.to_string());
        if got != text_of(&c["becomes"]) { wrong.push(format!("{c}: {got}")); }
    }
    println!("references.json: {} cases", cases.len());
    assert!(wrong.is_empty(), "{wrong:#?}");
}

fn after(formula: &str, in_rule: bool, change: Change) -> String {
    rewrite(formula, &place(4, 2, in_rule), &change).unwrap_or_else(|| formula.to_string())
}

#[test]
fn rewriting_beyond_the_fixtures() {
    let s = |x: &str| x.to_string();
    let insert_rows = || Change::Insert { sheet: s("shop"), rows: true, at: 0, count: 1 };
    assert_eq!(after("A1 + A$1 + sum(A$2:A2)", true, insert_rows()), "A1 + A$2 + sum(A$3:A2)");
    assert_eq!(after("A2 + A$2", true, Change::Headings { by: 1 }), "A3 + A$2");
    assert_eq!(after("A1", true, Change::Headings { by: -1 }), "#REF!");
    assert_eq!(after("b2.colour + 1", false, Change::Delete { sheet: s("Shop"), rows: true, at: 1, count: 1 }), "#REF! + 1");
    assert_eq!(after("aa1 + Ab2", false, Change::Copy { down: 1, right: 0 }), "aa2 + Ab3");
    let rename = |to: &str| Change::RenameSheet { from: s("Other"), to: s(to) };
    assert_eq!(after("Other!A1 + other.b2 + Other.x", false, rename("My sheet")), "'My sheet'!A1 + [My sheet].b2 + [My sheet].x");
    assert_eq!(after("'Other'!A1", false, rename("2026")), "'2026'!A1");
    assert_eq!(after("1 + Other!A1:B2 + Other.q", false, Change::RemoveSheet { name: s("other") }), "1 + #REF! + #REF!");
    assert_eq!(after("if[price]then 1 else 2", false, Change::RenameColumn { sheet: s("Shop"), from: s("price"), to: s("cost") }), "if cost then 1 else 2");
    assert_eq!(after("tax + price", false, Change::RenameRange { from: s("TAX"), to: s("vat rate") }), "[vat rate] + price");
    let across = |moved| Change::Move { from_sheet: s("Shop"), row: 0, col: 0, rows: 5, cols: 5, to_sheet: s("Other"), to_row: 0, to_col: 0, moved };
    assert_eq!(after("A1 + H9 + price + Shop!B2 + tax", false, across(true)), "A1 + Shop!H9 + Shop.price + Other!B2 + tax");
    assert_eq!(after("A1 + H9 + Shop!B2", false, across(false)), "Other!A1 + H9 + Other!B2");
    assert_eq!(after("sum(1:3.x)", false, Change::Insert { sheet: s("Shop"), rows: true, at: 0, count: 1 }), "sum(2:4.x)");
    assert_eq!(after("1 +", false, insert_rows()), "1 +");
}

#[test]
fn odd_letters_are_read() {
    // Numerals that count as letters once made a token of no length.
    assert_eq!(result("Ⅻ + 〇a"), "(+ (name \"Ⅻ\") (name \"〇a\"))");
}

#[test]
fn names() {
    for good in ["price", "unit price", "budget2026", "A01", "XFE1", "Café", "_x", "a.b", "where", "हिन्दी"] { assert!(good_name(good), "{good}"); }
    for bad in ["", " a", "a ", "a1", "tax2026", "a:b", "1:2", "2x", "yes", "Contains", "a[b", "a'b", "a!b", "a\nb", "$a$1"] {
        assert!(!good_name(bad), "{bad}");
    }
    assert!(!good_name(&"x".repeat(101)));
    assert_eq!(write_name("price"), "price");
    assert_eq!(write_name("unit price"), "[unit price]");
    assert_eq!(write_name("हिन्दी"), "हिन्दी");
    for name in ["price", "unit price", "_x", "a.b", "where", "in", "#1"] {
        assert_eq!(result(&format!("sum({})", write_name(name))), format!("(call \"sum\" (name \"{name}\"))"));
    }
}

#[test]
fn typed_beyond_the_fixtures() {
    let number = |s: &str, region: &str| match read_typed(s, region, NOW).content {
        c1::Content::Number { v } | c1::Content::Date { v } => Some(v),
        _ => None,
    };
    assert_eq!(number("12.3%", "en-US"), Some(0.123));
    assert_eq!(number("1\u{a0}234,5", "fr-FR"), Some(1234.5));
    assert_eq!(number("28. Dezember 2026", "de-DE"), Some(46384.0));
    assert_eq!(number("Dec 28, 2026", "en-US"), Some(46384.0));
    assert_eq!(number("28 grudnia", "pl-PL"), Some(46384.0));
    assert_eq!(number("2026年12月28日", "ja-JP"), Some(46384.0));
    assert_eq!(number("26-12-28", "sv-SE"), Some(46384.0));
    assert_eq!(number("12.28", "en-US"), Some(12.28));
    assert_eq!(number("1 juin", "fr-FR"), Some(46174.0));
    assert_eq!(number("1 jui", "fr-FR"), None);
    for text in ["1,234,567,890,123,456", "$-5", "- 5", "5$%", "24:00", "e5", ".", "1e999", "0000-01-01"] { assert_eq!(number(text, "en-US"), None, "{text}"); }
    assert_eq!(show_formula("ROUND(B2,1.5)&\"1.5,\"&[a.1,2]", "de-DE"), "ROUND(B2;1,5)&\"1.5,\"&[a.1,2]");
    assert_eq!(show_formula("SUM(1,.5,5.)", "en-US"), "SUM(1,.5,5.)");
    for neutral in ["SUM(1,2)", "SUM(1.5,.5,5.,1.5e3)", "Sheet1.1:3+a1.colour", "\"a;b\"&'x,1'!A1"] {
        let c1::Content::Formula { src } = read_typed(&format!("={}", show_formula(neutral, "de-DE")), "de-DE", NOW).content else { panic!() };
        assert_eq!(src.text, neutral);
    }
}

/// The deepest formulas allowed, on a stack no bigger than a WebAssembly module's. Debug frames are the large ones; release needs far less.
#[test]
fn depth_and_long_chains() {
    std::thread::Builder::new().stack_size(1024 * 1024).spawn(|| {
        for (open, close) in [("(", ")"), ("f(", ")"), ("if a then ", " else 2"), ("if 1 then 2 else ", ""), ("1=1&1+1*1^-(", ")"), ("f(where not 1=", ")")] {
            let nested = |n: usize| format!("{}1{}", open.repeat(n), close.repeat(n));
            let mut n = 1;
            while n < 70 && parse(&nested(n)).is_ok() { n += 1; }
            assert!((60..=65).contains(&n), "{open}: {n}: {}", result(&nested(n)));
            assert_eq!(parse(&nested(n)).unwrap_err().why, Why::TooDeep, "{open}");
            parse(&nested(n - 1)).unwrap().written();
        }
        assert!(parse(&format!("{}1", "-".repeat(65))).is_ok());
        assert_eq!(result(&format!("{}1", "-".repeat(66))), "too_deep 65..66");
        assert!(parse(&format!("1{}", "%".repeat(65))).is_ok());
        assert_eq!(result(&format!("1{}", "%".repeat(66))), "too_deep 66..67");
        let chain = format!("1{}", "+1".repeat(4000));
        assert!(parse(&chain).unwrap().written().starts_with("(+ (+ "));
        let long = format!("A1{}", "+A1".repeat(2000));
        assert!(rewrite(&long, &place(0, 0, false), &Change::Copy { down: 1, right: 0 }).unwrap().starts_with("A2+A2"));
    }).unwrap().join().unwrap();
}

struct Random(u64);
impl Random {
    fn below(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % n
    }
    fn of<'a>(&mut self, list: &[&'a str]) -> &'a str { list[self.below(list.len() as u64) as usize] }
}

const TOKENS: &[&str] = &[
    "1", "0", "12.5", ".5", "5.", "1e9", "1e999", "a1", "B2", "$c$3", "A$4", "$d5", "XFD1048576", "a", "b", "$a", "$1", "price",
    "tax", "Shop", "Other", "row", "[unit price]", "[Shop]", "'Other'", "‘x’", "\"t\"", "“u”", "#REF!", "+", "-", "*", "/", "^", "&",
    "=", "<>", "<", ">", "<=", ">=", "%", "(", "(", ")", ")", ",", ",", ";", ".", ".", "!", "!", ":", ":", " ", " ", " ", "if",
    "then", "else", "otherwise", "and", "or", "not", "is", "contains", "yes", "no", "blank", "where", "in", "give", "sum", "#",
    "\"", "'", "[", "]", "$", "é", "😀", "\n", "\u{301}", "年", "Ⅻ", "²", "〇",
];

fn changes(r: &mut Random) -> Change {
    let s = |r: &mut Random| r.of(&["Shop", "Other", "My sheet", "2026"]).to_string();
    let rows = r.below(2) == 0;
    let max = if rows { 1_048_576 } else { 16_384 };
    let at = if r.below(4) == 0 { max - 1 - r.below(3) as u32 } else { r.below(6) as u32 };
    let count = 1 + r.below(4) as u32;
    let name = |r: &mut Random| r.of(&["price", "tax", "cost", "unit price", "where", "a b"]).to_string();
    match r.below(11) {
        0 => Change::Insert { sheet: s(r), rows, at, count },
        1 => Change::Delete { sheet: s(r), rows, at, count },
        2 => {
            let all = r.below(3) == 0;
            Change::Move {
                from_sheet: s(r), row: if all { 0 } else { r.below(3) as u32 }, col: r.below(3) as u32,
                rows: if all { 1_048_576 } else { 1 + r.below(8) as u32 }, cols: 1 + r.below(8) as u32, to_sheet: s(r),
                to_row: if all { 0 } else { r.below(9) as u32 }, to_col: r.below(9) as u32, moved: r.below(2) == 0,
            }
        }
        3 => Change::Copy { down: r.below(9) as i64 - 4, right: if r.below(20) == 0 { i64::MAX } else { r.below(9) as i64 - 4 } },
        4 => Change::SortRow { from: r.below(5) as u32, to: r.below(5) as u32 },
        5 => Change::Headings { by: r.below(5) as i64 - 2 },
        6 => Change::RenameColumn { sheet: s(r), from: name(r), to: name(r) },
        7 => Change::RenameSheet { from: s(r), to: s(r) },
        8 => Change::RenameRange { from: name(r), to: name(r) },
        _ => Change::RemoveSheet { name: s(r) },
    }
}

/// Nothing may panic, and a rewritten formula must still be readable.
fn try_everything(r: &mut Random, text: &str) -> bool {
    let parsed = parse(text);
    for region in ["en-US", "de-DE", "fr-FR", "ja-JP"] {
        read_typed(text, region, NOW);
        read_typed(&format!("={text}"), region, NOW);
        show_formula(text, region);
    }
    good_name(text);
    let Ok(tree) = parsed else { return false };
    tree.written();
    for _ in 0..4 {
        let change = changes(r);
        let in_rule = r.below(2) == 0;
        if let Some(new) = rewrite(text, &place(r.below(5) as u32, 2, in_rule), &change) {
            // A longer name can take a formula over the limit; that is for the book to refuse.
            if new.len() < 8192 { assert!(parse(&new).is_ok(), "{text:?} + {change:?} = {new:?}: {}", result(&new)); }
        }
    }
    true
}

#[test]
fn random_bytes_and_tokens() {
    let mut r = Random(0x9e37_79b9_7f4a_7c15);
    let start = Instant::now();
    let mut valid = 0;
    let mut i = 0u32;
    while i < 200_000 && start.elapsed().as_secs() < 8 {
        i += 1;
        let text = if i.is_multiple_of(5) {
            let bytes: Vec<u8> = (0..r.below(60)).map(|_| r.below(256) as u8).collect();
            String::from_utf8_lossy(&bytes).into_owned()
        } else {
            let n = 1 + r.below(if i % 100 == 1 { 3000 } else { 14 });
            (0..n).map(|_| r.of(TOKENS)).collect()
        };
        valid += u32::from(try_everything(&mut r, &text));
    }
    println!("{i} random texts, {valid} of them formulas");
}

/// A random formula and the written form it must give. Every compound operand is bracketed, so that how it binds is known.
fn formula(r: &mut Random, depth: u32) -> (String, String) {
    let leaf = depth == 0 || r.below(3) == 0;
    if leaf {
        let pairs = [
            ("12.5", "12.5"), ("1e21", "1e+21"), ("0.0000001", "1e-7"), ("\"a\"\"b\"", "\"a\\\"b\""), ("true", "yes"), ("no", "no"),
            ("blank", "blank"), ("b2", "B2"), ("$A$1:c3", "(range $A$1 C3)"), ("a:$d", "(cols A $D)"), ("$1:3", "(rows $1 3)"),
            ("Orders!b2", "(on \"Orders\" B2)"), ("'My sheet'!a:a", "(on \"My sheet\" (cols A A))"), ("price", "(name \"price\")"),
            ("[unit price]", "(name \"unit price\")"), ("Shop.price", "(dot (name \"Shop\") \"price\")"), ("b2.colour", "(dot B2 \"colour\")"),
            ("#REF!", "gone"),
        ];
        let (a, b) = pairs[r.below(pairs.len() as u64) as usize];
        return (a.into(), b.into());
    }
    let (a, wa) = formula(r, depth - 1);
    let (b, wb) = formula(r, depth - 1);
    let (c, wc) = formula(r, depth - 1);
    match r.below(10) {
        0 => (format!("-({a})"), format!("(neg {wa})")),
        1 => (format!("({a})%"), format!("(% {wa})")),
        2 => (format!("not (({a}) = ({b}))"), format!("(call \"not\" (= {wa} {wb}))")),
        3 => (format!("if ({a}) then {b} else ({c})"), format!("(if {wa} {wb} {wc})")),
        4 => (format!("({a}) otherwise ({b})"), format!("(otherwise {wa} {wb})")),
        5 => (format!("F({a},,where ({b}), key: {c})"), format!("(call \"f\" {wa} (none) (where {wb}) (arg \"key\" {wc}))")),
        6 => (format!("sum(in ({a}), give ({b}))"), format!("(call \"sum\" (in {wa}) (give {wb}))")),
        _ => {
            let (op, written) = [
                ("or", "or"), ("and", "and"), ("is", "="), ("is not", "<>"), ("=", "="), ("<>", "<>"), ("<", "<"), (">", ">"), ("<=", "<="),
                (">=", ">="), ("contains", "contains"), ("&", "&"), ("+", "+"), ("-", "-"), ("*", "*"), ("/", "/"), ("^", "^"),
            ][r.below(17) as usize];
            (format!("({a}) {op} ({b})"), format!("({written} {wa} {wb})"))
        }
    }
}

#[test]
fn written_trees_survive_a_round_trip() {
    let mut r = Random(42);
    for _ in 0..3000 {
        let (text, written) = formula(&mut r, 4);
        assert_eq!(result(&text), written, "{text}");
    }
}

#[test]
fn delete_undoes_insert() {
    let mut r = Random(7);
    let start = Instant::now();
    let mut changed = 0;
    for _ in 0..20_000 {
        if start.elapsed().as_secs() >= 3 { break; }
        let (text, _) = formula(&mut r, 3);
        let rows = r.below(2) == 0;
        // Away from the far edge, where an insert does destroy things.
        // Columns are only added after `price`, which `columns` puts at B throughout.
        let (at, count) = (if rows { 0 } else { 2 } + r.below(6) as u32, 1 + r.below(4) as u32);
        let sheet = r.of(&["Shop", "Orders", "My sheet"]).to_string();
        let in_rule = r.below(2) == 0;
        let p = place(9, 9, in_rule);
        let Some(inserted) = rewrite(&text, &p, &Change::Insert { sheet: sheet.clone(), rows, at, count }) else { continue };
        assert!(!inserted.contains("#REF!") || text.contains("#REF!"));
        let back = rewrite(&inserted, &p, &Change::Delete { sheet, rows, at, count });
        assert_eq!(back.as_deref(), Some(text.as_str()), "{inserted}");
        changed += 1;
    }
    assert!(changed > 500);
}

#[test]
fn speed() {
    let text = "if price * quantity > 100 then sum(B2:B9, where paid is \"no\") * 0.9 else Orders.price otherwise 0";
    parse(text).unwrap();
    let start = Instant::now();
    for _ in 0..20_000 { std::hint::black_box(parse(std::hint::black_box(text)).unwrap()); }
    println!("parse of {} characters: {:?} each", text.len(), start.elapsed() / 20_000);
}
