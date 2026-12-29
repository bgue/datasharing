//! Packet C: conversions, comparing, formats, problems, every C4 example, and random calls.
use gridlet_core::c1::ProblemCode;
use gridlet_core::ir::How;
use gridlet_core::values::*;
use serde_json::Value as Json;
use std::cmp::Ordering;
use std::time::Instant;

const TODAY: f64 = 46385.0; // 2026-12-29

fn code(name: &str) -> ProblemCode { serde_json::from_value(Json::String(name.into())).unwrap() }
fn trouble(name: &str, parts: &[&str]) -> Trouble { Trouble { code: code(name), parts: parts.iter().map(|s| s.to_string()).collect(), from: None } }
fn problem(name: &str, parts: &[&str]) -> Out { Out::Problem(trouble(name, parts)) }
fn is_code(o: &Out, name: &str) -> bool { matches!(o, Out::Problem(t) if t.code == code(name)) }
fn n(x: f64) -> Out { Out::Number(x) }
fn t(s: &str) -> Out { Out::Text(s.into()) }
fn b(x: bool) -> Out { Out::YesNo(x) }

fn view(o: &Out) -> V<'_> {
    match o {
        Out::Blank => V::Blank,
        Out::Number(x) => V::Number(*x),
        Out::Date(x) => V::Date(*x),
        Out::YesNo(x) => V::YesNo(*x),
        Out::Text(s) => V::Text(s),
        Out::Problem(p) => V::Problem(p),
        Out::Waiting => V::Waiting,
        Out::List { .. } => panic!("a list has no single view"),
    }
}

#[derive(Clone, Debug)]
struct Grid { rows: u32, cols: u32, items: Vec<Out>, cells: bool }
impl Grid {
    fn column(items: Vec<Out>) -> Grid { Grid { rows: items.len() as u32, cols: 1, items, cells: true } }
}
impl Cells for Grid {
    fn size(&self) -> (u32, u32) { (self.rows, self.cols) }
    fn get(&self, row: u32, col: u32) -> V<'_> { view(&self.items[(row * self.cols + col) as usize]) }
    fn from_cells(&self) -> bool { self.cells }
}

enum Arg { One(Out), Many(Grid), Empty }
impl Arg {
    fn v(&self) -> Option<V<'_>> { match self { Arg::One(o) => Some(view(o)), Arg::Many(g) => Some(V::List(g)), Arg::Empty => None } }
}

fn call_in(name: &str, args: &[Arg], only: Option<&Grid>, region: &str) -> Out {
    let args: Vec<Option<V>> = args.iter().map(Arg::v).collect();
    let mut random = || 0.25;
    let mut now = Now { now: TODAY + 0.5, region, random: &mut random };
    call(find(name).unwrap_or_else(|| panic!("no function {name}")), &args, only.map(|g| g as &dyn Cells), &mut now)
}
fn run(name: &str, args: &[Arg]) -> Out { call_in(name, args, None, "en-US") }
fn one(o: Out) -> Arg { Arg::One(o) }
fn many(items: Vec<Out>) -> Arg { Arg::Many(Grid::column(items)) }

// ---- a tiny reader of the simple calls in C4's examples ----

struct Sheet { names: Vec<String>, rows: Vec<Vec<Out>> }

fn sheet(c4: &Json) -> Sheet {
    let s = &c4["exampleSheet"];
    let names = s["columns"].as_object().unwrap().values().map(|v| v.as_str().unwrap().to_string()).collect();
    let typed = |v: &Json| {
        let s = v.as_str().unwrap();
        if s.is_empty() { return Out::Blank; }
        if let Ok(x) = s.parse::<f64>() { return n(x); }
        match date(V::Text(s)) { d @ Out::Date(_) => d, _ => t(s) }
    };
    let rows = s["rows"].as_array().unwrap().iter().map(|r| r.as_array().unwrap().iter().map(typed).collect()).collect();
    Sheet { names, rows }
}

#[derive(Debug)]
enum Expr { Value(Out), Cell(usize, usize), Area(usize, usize, usize, usize), Column(usize), Call(String, Vec<Expr>), Where(Box<Expr>), Op(&'static str, Box<Expr>, Box<Expr>), Empty }

struct Reader<'a> { s: &'a str, sheet: &'a Sheet }
impl<'a> Reader<'a> {
    fn space(&mut self) { self.s = self.s.trim_start(); }
    fn eat(&mut self, p: &str) -> bool { self.space(); match self.s.strip_prefix(p) { Some(r) => { self.s = r; true } None => false } }
    fn word(&mut self) -> &'a str {
        self.space();
        let end = self.s.find(|c: char| !c.is_ascii_alphanumeric()).unwrap_or(self.s.len());
        let (w, r) = self.s.split_at(end);
        self.s = r;
        w
    }
    fn expr(&mut self) -> Expr {
        let left = self.primary();
        for op in [">", "/", "is "] {
            if self.eat(op) { return Expr::Op(op, Box::new(left), Box::new(self.primary())); }
        }
        left
    }
    fn primary(&mut self) -> Expr {
        self.space();
        if self.s.starts_with([',', ')']) { return Expr::Empty; }
        if self.eat("\"") {
            let end = self.s.find('"').unwrap();
            let v = t(&self.s[..end]);
            self.s = &self.s[end + 1..];
            return Expr::Value(v);
        }
        if self.s.starts_with(|c: char| c.is_ascii_digit() || c == '-') {
            let end = self.s[1..].find(|c: char| !c.is_ascii_digit() && c != '.').map_or(self.s.len(), |i| i + 1);
            let x = self.s[..end].parse().unwrap();
            self.s = &self.s[end..];
            return Expr::Value(n(x));
        }
        let w = self.word();
        if w == "where" { return Expr::Where(Box::new(self.expr())); }
        if w == "in" || w == "give" { return self.expr(); }
        if self.eat("(") {
            let mut args = Vec::new();
            if !self.eat(")") {
                loop {
                    args.push(self.expr());
                    if self.eat(")") { break; }
                    assert!(self.eat(","), "expected a comma before {}", self.s);
                }
            }
            return Expr::Call(w.to_string(), args);
        }
        match w.to_ascii_lowercase().as_str() {
            "yes" | "true" => return Expr::Value(b(true)),
            "no" | "false" => return Expr::Value(b(false)),
            _ => {}
        }
        if let Some(c) = self.sheet.names.iter().position(|name| name == w) { return Expr::Column(c); }
        let cell = |w: &str| (w[1..].parse::<usize>().unwrap() - 1, (w.as_bytes()[0] - b'A') as usize);
        let (r, c) = cell(w);
        if self.eat(":") {
            let (r2, c2) = cell(self.word());
            return Expr::Area(r, c, r2, c2);
        }
        Expr::Cell(r, c)
    }
}

fn area(s: &Sheet, r0: usize, c0: usize, r1: usize, c1: usize) -> Grid {
    let items = (r0..=r1).flat_map(|r| (c0..=c1).map(move |c| s.rows.get(r).and_then(|x| x.get(c)).cloned().unwrap_or(Out::Blank))).collect();
    Grid { rows: (r1 - r0 + 1) as u32, cols: (c1 - c0 + 1) as u32, items, cells: true }
}

/// What the compiled code would do: lazy functions become branches, everything else goes to `call`.
fn eval(e: &Expr, s: &Sheet, row: Option<usize>) -> Out {
    match e {
        Expr::Value(v) => v.clone(),
        Expr::Empty => Out::Blank,
        Expr::Cell(r, c) => s.rows[*r][*c].clone(),
        Expr::Column(c) => s.rows[row.expect("a column by row")][*c].clone(),
        Expr::Op(op, x, y) => {
            let (x, y) = (eval(x, s, row), eval(y, s, row));
            match *op {
                "/" => match (number(view(&x)), number(view(&y))) {
                    (Out::Number(_), Out::Number(0.0)) => problem("div0", &[]),
                    (Out::Number(a), Out::Number(c)) => n(a / c),
                    (a, _) => a,
                },
                ">" => compare(How::More, view(&x), view(&y), "en-US"),
                _ => compare(How::Same, view(&x), view(&y), "en-US"),
            }
        }
        Expr::Call(name, args) => call_example(name, args, s),
        Expr::Area(..) | Expr::Where(_) => problem("group", &[]),
    }
}

fn call_example(name: &str, args: &[Expr], s: &Sheet) -> Out {
    let value = |i: usize| eval(&args[i], s, None);
    let branch = |i: usize| match value(i) { Out::Blank => n(0.0), v => v };
    let upper = name.to_ascii_uppercase();
    match upper.as_str() {
        "IF" => return match yes_no(view(&value(0))) { Out::YesNo(true) => branch(1), Out::YesNo(false) if args.len() > 2 => branch(2), other => other },
        "IFS" => {
            for i in (0..args.len()).step_by(2) {
                if yes_no(view(&value(i))) == b(true) { return branch(i + 1); }
            }
            return problem("none", &[""]);
        }
        "SWITCH" => {
            let v = value(0);
            let mut i = 1;
            while i + 1 < args.len() {
                if compare(How::Same, view(&v), view(&value(i)), "en-US") == b(true) { return branch(i + 1); }
                i += 2;
            }
            return if i < args.len() { branch(i) } else { problem("none", &[""]) };
        }
        "CHOOSE" => {
            let Out::Number(k) = number(view(&value(0))) else { return value(0) };
            return if k >= 1.0 && (k as usize) < args.len() { branch(k as usize) } else { problem("input", &["CHOOSE"]) };
        }
        "IFERROR" => return match value(0) { Out::Problem(_) => branch(1), v => v },
        "IFNA" => return match value(0) { v if is_code(&v, "none") => branch(1), v => v },
        _ => {}
    }
    let takes = functions()[find(name).unwrap() as usize].takes;
    let head = takes.iter().take_while(|t| !t.repeats).count();
    let group = takes.len() - takes.iter().filter(|t| !t.repeats).count();
    let mut only = None;
    let mut passed = Vec::new();
    for a in args {
        if let Expr::Where(test) = a {
            only = Some(Grid::column((0..s.rows.len()).map(|r| eval(test, s, Some(r))).collect()));
            continue;
        }
        let i = passed.len();
        let kind = if i >= head && group > 0 { takes[head + (i - head) % group.max(1)].kind } else { takes.get(i).map_or(Kind::Any, |t| t.kind) };
        let listy = matches!(kind, Kind::List | Kind::Table);
        passed.push(match a {
            Expr::Area(r0, c0, r1, c1) => Arg::Many(area(s, *r0, *c0, *r1, *c1)),
            Expr::Column(c) => Arg::Many(area(s, 0, *c, s.rows.len() - 1, *c)),
            Expr::Cell(r, c) if listy => Arg::Many(area(s, *r, *c, *r, *c)),
            Expr::Empty => Arg::Empty,
            other => Arg::One(eval(other, s, None)),
        });
    }
    call_in(name, &passed, only.as_ref(), "en-US")
}

fn c4() -> Json { serde_json::from_str(include_str!("../../contracts/c4-functions.json")).unwrap() }

fn close(a: f64, b: f64) -> bool { a == b || (a - b).abs() <= a.abs().max(b.abs()) * 1e-14 }

#[test]
fn every_c4_example() {
    let c4 = c4();
    let sheet = sheet(&c4);
    let (mut count, mut wrong) = (0, Vec::new());
    for f in c4["functions"].as_array().unwrap() {
        for ex in f["examples"].as_array().unwrap() {
            let formula = ex[0].as_str().unwrap();
            let mut reader = Reader { s: formula, sheet: &sheet };
            let tree = reader.expr();
            assert!(reader.s.trim().is_empty(), "{formula}: left over {}", reader.s);
            let got = eval(&tree, &sheet, None);
            let want = &ex[1];
            let ok = match want {
                Json::Number(x) => matches!(got, Out::Number(y) if close(x.as_f64().unwrap(), y)),
                Json::String(x) => got == t(x),
                Json::Object(o) if o.contains_key("bool") => got == b(o["bool"].as_bool().unwrap()),
                Json::Object(o) if o.contains_key("problem") => is_code(&got, o["problem"].as_str().unwrap()),
                Json::Object(o) if o.contains_key("date") => got == date(V::Text(o["date"].as_str().unwrap())),
                _ => panic!("unknown answer {want}"),
            };
            count += 1;
            if !ok { wrong.push(format!("{formula}: want {want}, got {got:?}")); }
        }
    }
    println!("{count} examples");
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[test]
fn functions_match_c4() {
    let c4 = c4();
    let list = c4["functions"].as_array().unwrap();
    assert_eq!(functions().len(), list.len());
    let kind = |s: &str| match s {
        "number" => Kind::Number, "text" => Kind::Text, "yesno" => Kind::YesNo, "date" => Kind::Date, "any" => Kind::Any,
        "list" => Kind::List, "table" => Kind::Table, "criterion" => Kind::Criterion, "lazy" => Kind::Lazy,
        _ => panic!("kind {s}"),
    };
    for (i, (f, want)) in functions().iter().zip(list).enumerate() {
        assert_eq!(f.name, want["name"].as_str().unwrap());
        assert_eq!(f.gives, kind(want["gives"].as_str().unwrap()), "{}", f.name);
        assert_eq!(f.can_where, want["where"].as_bool().unwrap_or(false), "{}", f.name);
        let mut takes = Vec::new();
        let mut group = false;
        for part in want["takes"].as_str().unwrap().split(';').map(str::trim).filter(|p| !p.is_empty()) {
            let opens = part.starts_with('(');
            let closes = part.ends_with(")...");
            group |= opens;
            let part = part.trim_start_matches('(').trim_end_matches(")...");
            let (name, rest) = part.split_once(':').unwrap();
            let (k, default) = match rest.split_once('=') { Some((k, _)) => (k, true), None => (rest, false) };
            takes.push((name.trim_end_matches("...").to_string(), kind(k.trim()), default, group || name.ends_with("...")));
            if closes { group = false; }
        }
        let have: Vec<_> = f.takes.iter().map(|t| (t.name.to_string(), t.kind, t.optional, t.repeats)).collect();
        assert_eq!(have, takes, "{}", f.name);
        assert_eq!(find(&f.name.to_lowercase()), Some(i as u16));
    }
    for (other, name) in c4["alsoCalled"].as_object().unwrap() {
        assert_eq!(find(&other.to_uppercase()), find(name.as_str().unwrap()), "{other}");
        assert!(find(other).is_some());
    }
    assert_eq!(find("nosuch"), None);
}

#[test]
fn conversions() {
    assert_eq!(number(V::Blank), n(0.0));
    assert_eq!(number(V::YesNo(true)), n(1.0));
    assert_eq!(number(V::Date(5.0)), n(5.0));
    for (text, want) in [("12", 12.0), (" -1.5 ", -1.5), ("1,234.5", 1234.5), ("50%", 0.5), ("$5", 5.0), ("-5 €", -5.0), ("-$ 2", -2.0),
        (".5", 0.5), ("5.", 5.0), ("1e3", 1000.0), ("007", 7.0), ("2026-12-28", 46384.0), ("12:30", 0.5 + 30.0 / 1440.0), ("2026-12-28 12:00", 46384.5)] {
        assert_eq!(number(V::Text(text)), n(want), "{text}");
    }
    for text in ["", "a", "1,23", "(5)", "1234567890123456", "inf", "nan", "$5%", "$5$", "--1", "1e999", ".", "1,2345", "12/28/2026", "2026-02-30", "25:00", "yes"] {
        assert_eq!(number(V::Text(text)), problem("not_number", &[text]), "{text}");
    }
    assert!(is_code(&number(V::Number(f64::NAN)), "number"));
    assert!(matches!(number(V::Number(-0.0)), Out::Number(x) if x.to_bits() == 0));

    assert_eq!(yes_no(V::Blank), b(false));
    assert_eq!(yes_no(V::Number(2.0)), b(true));
    assert_eq!(yes_no(V::Date(0.0)), b(true));
    assert_eq!(yes_no(V::Text("No")), b(false));
    assert_eq!(yes_no(V::Text("TRUE")), b(true));
    assert_eq!(yes_no(V::Text("maybe")), problem("not_yes_no", &["maybe"]));

    for (x, want) in [(0.1 + 0.2, "0.3"), (1.0 / 3.0, "0.333333333333333"), (1e21, "1E+21"), (1e20, "100000000000000000000"),
        (-1.5e-10, "-1.5E-10"), (1e-9, "0.000000001"), (-0.0, "0"), (100.0, "100")] {
        assert_eq!(text(V::Number(x), "de-DE"), t(want));
    }
    assert_eq!(text(V::Blank, "en-US"), t(""));
    assert_eq!(text(V::YesNo(false), "en-US"), t("FALSE"));
    for (region, want) in [("en-US", "3/4/2026"), ("en-GB", "4/3/2026"), ("en-CA", "2026-03-04"), ("ja-JP", "2026/03/04"),
        ("de-DE", "4.3.2026"), ("nl-NL", "4-3-2026"), ("sv-SE", "2026-03-04"), ("pl-PL", "4.3.2026")] {
        assert_eq!(text(V::Date(46085.0), region), t(want), "{region}");
    }
    assert!(is_code(&text(V::Date(1e300), "en-US"), "number"));

    assert_eq!(date(V::Blank), Out::Date(0.0));
    assert_eq!(date(V::Number(5.0)), Out::Date(5.0));
    assert_eq!(date(V::Text("1900-01-01")), Out::Date(2.0));
    assert_eq!(date(V::Text("x")), problem("not_date", &["x"]));
    assert_eq!(date(V::YesNo(true)), problem("not_date", &["TRUE"]));

    let p = trouble("gone", &[]);
    for f in [number as fn(V) -> Out, yes_no, date] {
        assert_eq!(f(V::Problem(&p)), Out::Problem(p.clone()));
        assert_eq!(f(V::Waiting), Out::Waiting);
        assert!(is_code(&f(V::List(&Grid::column(vec![]))), "group"));
    }
    assert_eq!(join(V::Text("Due "), V::Date(46384.0), "en-US"), t("Due 12/28/2026"));
    assert_eq!(join(V::Waiting, V::Problem(&p), "en-US"), Out::Problem(p.clone()));
    let long = "a".repeat(20_000);
    assert!(is_code(&join(V::Text(&long), V::Text(&long), "en-US"), "input"));
}

#[test]
fn comparisons() {
    let c = |how, x: V, y: V| compare(how, x, y, "en-US");
    let yes = |how, x: V, y: V| assert_eq!(c(how, x, y), b(true), "{how:?}");
    let no = |how, x: V, y: V| assert_eq!(c(how, x, y), b(false), "{how:?}");
    use How::*;
    use V::{Blank, Date, Number as N, Text as T, YesNo as Y};
    yes(Same, N(0.1 + 0.2), N(0.3));
    no(Same, N(1.0), N(1.00000000000001));
    yes(Same, N(1.0), N(1.0000000000000001));
    yes(Same, T("Tea"), T("TEA"));
    yes(Same, T("ÉCOLE"), T("école"));
    yes(Same, T("ΟΔΟΣ"), T("οδος"));
    yes(Less, T("a"), T("B"));
    yes(Less, N(5.0), T("a"));
    yes(Less, T("a"), Y(true));
    yes(Same, T("no"), Y(false));
    yes(Differs, T("5"), N(5.0));
    yes(Same, Blank, N(0.0));
    yes(Same, Blank, T(""));
    yes(Same, Blank, Y(false));
    yes(Same, Blank, Blank);
    yes(Same, Date(2.0), N(2.0));
    yes(AtLeast, N(2.0), N(2.0));
    yes(AtMost, N(1.0), N(2.0));
    no(More, N(1.0), N(2.0));
    yes(Contains, T("Cupcake"), T("CAKE"));
    yes(Contains, N(1234.0), N(23.0));
    let list = Grid::column(vec![t("a"), n(2.0)]);
    yes(Contains, V::List(&list), T("A"));
    no(Contains, V::List(&list), T("z"));
    assert!(is_code(&c(Same, V::List(&list), N(1.0)), "group"));
    let (p, q) = (trouble("div0", &[]), trouble("gone", &[]));
    assert_eq!(c(Same, V::Problem(&p), V::Problem(&q)), Out::Problem(p.clone()));
    assert_eq!(c(Same, V::Waiting, V::Problem(&q)), Out::Problem(q.clone()));
    assert_eq!(c(Same, V::Waiting, N(1.0)), Out::Waiting);
    assert_eq!(fold("ĂÆẞİıſK"), "ăæßİısk");
}

#[test]
fn text_order_by_region() {
    let sorted = |region: &str, words: &[&str]| {
        for pair in words.windows(2) {
            assert_eq!(sort_order(V::Text(pair[0]), V::Text(pair[1]), false, region), Ordering::Less, "{region}: {pair:?}");
        }
    };
    sorted("en-US", &["_a", "1", "a", "B", "c"]);
    sorted("en-US", &["cote", "coté", "cotf"]);
    sorted("de-DE", &["Apfel", "Äpfel", "Apfelmus", "Strase", "Straße", "Strasz"]);
    sorted("sv-SE", &["a", "y", "z", "å", "ä", "ö"]);
    sorted("en-US", &["a", "å", "b", "o", "ö", "z"]);
    sorted("es-ES", &["nz", "ña", "o"]);
    sorted("pl-PL", &["la", "lz", "ła", "m", "z", "ź", "ż"]);
    sorted("ja-JP", &["あ", "イ", "う", "日"]);
}

#[test]
fn sorting_any_mix() {
    let p = trouble("div0", &[]);
    let values = [V::Blank, V::Number(2.0), V::Date(1.0), V::Number(f64::NAN), V::Text("b"), V::Text("A"), V::Text("no"), V::YesNo(false), V::Problem(&p), V::Waiting];
    for down in [false, true] {
        for &x in &values {
            for &y in &values {
                let xy = sort_order(x, y, down, "en-US");
                assert_eq!(xy, sort_order(y, x, down, "en-US").reverse());
                for &z in &values {
                    if xy.is_le() && sort_order(y, z, down, "en-US").is_le() { assert!(sort_order(x, z, down, "en-US").is_le()); }
                }
            }
        }
        // Blanks last and problems before them, both ways.
        assert_eq!(sort_order(V::Problem(&p), V::Blank, down, "en-US"), Ordering::Less);
        assert_eq!(sort_order(V::YesNo(true), V::Problem(&p), down, "en-US"), Ordering::Less);
        assert_eq!(sort_order(V::Number(1.0), V::Text("a"), down, "en-US"), if down { Ordering::Greater } else { Ordering::Less });
    }
}

#[test]
fn formats() {
    let show = |v: V, f: &str| display(v, Some(f), "en-US");
    for (x, f, want) in [
        (0.256, "0.0%", "25.6%"), (1234.5, "#,##0.00", "1,234.50"), (-1234.5, "$#,##0.00", "-$1,234.50"), (5.0, "#,##0.00 €", "5.00 €"),
        (0.5, "0%", "50%"), (1.005, "0.00", "1.01"), (2.5, "0", "3"), (0.0, "#", ""), (0.5, "#.##", ".5"), (5.0, "#.##", "5."),
        (1.5, ".00", "1.50"), (7.0, "000", "007"), (1234567.0, "#,##0,", "1,235"), (1234567.0, "0.0,,", "1.2"), (1234567.0, "#,##0,.0", "1,234.6"),
        (5551234.0, "000-0000", "555-1234"), (-5.0, "0;(0)", "(5)"), (0.0, "0;-0;\"none\"", "none"), (-0.001, "0.00", "0.00"),
        (3.0, "0 \"kg\"", "3 kg"), (3.0, "\\x0", "x3"), (-2.0, "0;0", "2"), (12.0, "@", "12"),
    ] {
        assert_eq!(show(V::Number(x), f), want, "{x} {f}");
    }
    let day = V::Date(46053.0 + 0.5 + 5.0 / 1440.0 + 7.0 / 86400.0); // 2026-01-31 12:05:07
    for (f, want) in [
        ("yyyy-mm-dd", "2026-01-31"), ("yy m d", "26 1 31"), ("mmm mmmm", "Jan January"), ("ddd dddd", "Sat Saturday"),
        ("hh:mm:ss", "12:05:07"), ("h:mm AM/PM", "12:05 PM"), ("mm:ss", "05:07"), ("d/m/yyyy", "31/1/2026"),
    ] {
        assert_eq!(show(day, f), want, "{f}");
    }
    assert_eq!(display(V::Number(1234.5), Some("#,##0.00"), "de-DE"), "1.234,50");
    assert_eq!(display(V::Number(1234.5), Some("#,##0.00"), "fr-FR"), "1\u{a0}234,50");
    assert_eq!(display(V::Date(46053.0), Some("d mmmm yyyy"), "pl-PL"), "31 stycznia 2026");
    assert_eq!(display(V::Date(46053.0), Some("dddd d/m"), "de-DE"), "Samstag 31.1");
    assert_eq!(show(V::Text("tea"), "\"(\"@\")\""), "(tea)");
    assert_eq!(show(V::Text("tea"), "0.00"), "tea");
    // A text cell stays as it is; TEXT reads it as a number.
    assert_eq!(show(V::Text("3"), "0.00"), "3");
    assert_eq!(run("TEXT", &[one(t("3")), one(t("0.00"))]), t("3.00"));

    assert_eq!(display(V::Number(1.5), None, "de-DE"), "1,5");
    assert_eq!(display(V::Date(46384.25), None, "en-US"), "12/28/2026 6:00");
    assert_eq!(display(V::YesNo(true), None, "en-US"), "TRUE");
    assert_eq!(display(V::Blank, Some("0"), "en-US"), "");
    assert_eq!(display(V::Problem(&trouble("div0", &[])), None, "en-US"), "Can't divide by zero.");
    assert_eq!(display(V::Number(2.0), Some("qq"), "en-US"), "2");
    for bad in ["q", "0 kg", "yyy", "s", "0;0;0;0", "\"open", "0\\", "0 yyyy", "0/0", "@0"] {
        assert!(is_code(&run("TEXT", &[one(n(1.0)), one(t(bad))]), "input"), "{bad}");
    }
}

#[test]
fn problems_and_sentences() {
    for (code, parts, want) in [
        ("div0", &[][..], "Can't divide by zero."), ("not_number", &["lots"][..], "Can't use \"lots\" as a number."),
        ("not_yes_no", &["maybe"][..], "\"maybe\" isn't yes or no."), ("name", &["nosuch"][..], "I don't know the name \"nosuch\"."),
        ("function", &["nosuch"][..], "There's no function called \"nosuch\"."), ("loop", &["F1"][..], "This goes round in a circle: F1."),
        ("parse", &["+"][..], "I can't read this formula. Look near \"+\"."), ("input", &["SUM"][..], "SUM can't work with what it was given."),
    ] {
        assert_eq!(sentence(&trouble(code, parts)), want);
    }
    let long = "x".repeat(100);
    assert!(matches!(number(V::Text(&long)), Out::Problem(p) if p.parts[0].len() == 40));

    let (p, q) = (trouble("div0", &[]), trouble("gone", &[]));
    let from = Trouble { from: Some((1, 2, 3)), ..p.clone() };
    // The leftmost problem first, then waiting; where it started is kept.
    assert_eq!(run("SUM", &[one(Out::Waiting), many(vec![n(1.0), Out::Problem(from.clone())]), one(Out::Problem(q.clone()))]), Out::Problem(from.clone()));
    assert_eq!(run("LEFT", &[one(Out::Waiting), one(Out::Problem(q.clone()))]), Out::Problem(q.clone()));
    assert_eq!(run("SUM", &[one(t("x")), many(vec![Out::Waiting])]), Out::Waiting);
    assert_eq!(run("SUM", &[one(t("x")), many(vec![Out::Problem(q.clone())])]), Out::Problem(q.clone()));
    assert_eq!(run("SUM", &[one(t("x"))]), problem("not_number", &["x"]));
    assert_eq!(run("JOIN", &[many(vec![t("a"), Out::Problem(p.clone())])]), Out::Problem(p.clone()));
    let mixed = vec![n(1.0), Out::Problem(p.clone()), Out::Blank, t("")];
    assert_eq!(run("COUNT", &[many(mixed.clone())]), n(1.0));
    assert_eq!(run("COUNTA", &[many(mixed.clone())]), n(3.0));
    assert_eq!(run("COUNTBLANK", &[many(mixed.clone())]), n(2.0));
    assert_eq!(run("COUNTIF", &[many(mixed.clone()), one(n(1.0))]), n(1.0));
    assert_eq!(run("ISERROR", &[one(Out::Problem(p.clone()))]), b(true));
    assert_eq!(run("ISBLANK", &[one(Out::Problem(p.clone()))]), b(false));
    assert_eq!(run("ISERROR", &[one(Out::Waiting)]), Out::Waiting);
    // Wrong number of inputs, `where` where it can't be, and lazy functions.
    let only = Grid::column(vec![b(true)]);
    assert_eq!(run("LEN", &[]), problem("input", &["LEN"]));
    assert_eq!(run("SUMIFS", &[one(n(1.0)), one(n(1.0))]), problem("input", &["SUMIFS"]));
    assert_eq!(call_in("LEN", &[one(t("a"))], Some(&only), "en-US"), problem("input", &["LEN"]));
    assert_eq!(run("IF", &[one(b(true)), one(n(1.0))]), problem("input", &["IF"]));
}

#[test]
fn more_of_the_functions() {
    let col = |v: &[f64]| many(v.iter().map(|&x| n(x)).collect());
    let texts = |v: &[&str]| many(v.iter().map(|&x| t(x)).collect());
    // Empty inputs are blank, even where there is a default.
    assert_eq!(run("ROUND", &[one(n(2.6)), Arg::Empty]), n(3.0));
    assert_eq!(run("LEFT", &[one(t("abc")), Arg::Empty]), t(""));
    assert_eq!(run("SUM", &[one(n(1.0)), Arg::Empty, one(n(2.0))]), n(3.0));
    assert_eq!(run("COUNT", &[one(n(1.0)), Arg::Empty, one(t("x"))]), n(2.0));
    assert!(matches!(run("MAX", &[many(vec![Out::Date(1.0), Out::Date(9.0)])]), Out::Date(x) if x == 9.0));
    assert_eq!(run("SUM", &[col(&[1e308, 1e308])]), problem("number", &[]));
    assert_eq!(run("ROUND", &[one(n(1.7976931348623157e308)), one(n(-308.0))]), problem("number", &[]));
    assert_eq!(run("ROUNDUP", &[one(n(0.001))]), n(1.0));
    assert_eq!(run("MOD", &[one(n(7.0)), one(n(-3.0))]), n(-2.0));
    // Pieces of text cut side by side make the whole, even through a pair of UTF-16 units.
    assert_eq!(run("LEFT", &[one(t("😀a")), one(n(1.0))]), t("😀"));
    assert_eq!(run("MID", &[one(t("😀a")), one(n(2.0)), one(n(9.0))]), t("a"));
    assert_eq!(run("LEN", &[one(t("😀a"))]), n(3.0));
    assert_eq!(run("FIND", &[one(t("a")), one(t("😀a"))]), n(3.0));
    assert_eq!(run("SEARCH", &[one(t("A*C")), one(t("xxabbbc")), one(n(2.0))]), n(3.0));
    assert_eq!(run("SEARCH", &[one(t("~?")), one(t("ab?"))]), n(3.0));
    assert!(is_code(&run("SEARCH", &[one(t("a*b")), one(t("ba"))]), "input"));
    for (pattern, want) in [("a*", 3.0), ("?b", 1.0), ("a~*", 1.0), ("*", 3.0), ("<>a*", 2.0), ("=", 1.0), ("<>", 4.0), (">ab", 1.0), ("", 1.0)] {
        let cells = many(vec![t("ab"), t("a*"), t("Axx"), Out::Blank, n(5.0)]);
        assert_eq!(run("COUNTIF", &[cells, one(t(pattern))]), n(want), "{pattern}");
    }
    assert_eq!(run("COUNTIF", &[many(vec![n(5.0), t("5"), t("5.0"), b(true), t("TRUE")]), one(t("=5"))]), n(3.0));
    assert_eq!(run("COUNTIF", &[many(vec![b(true), t("TRUE")]), one(t("true"))]), n(1.0));
    // Items in the shape of where.
    assert_eq!(run("SUMIF", &[col(&[1.0, 2.0]), one(t(">0")), col(&[10.0, 20.0, 40.0])]), n(30.0));
    assert_eq!(run("VLOOKUP", &[one(n(5.0)), Arg::Many(Grid { rows: 3, cols: 2, items: vec![n(1.0), t("a"), n(4.0), t("b"), n(6.0), t("c")], cells: true }), one(n(2.0))]), t("b"));
    assert_eq!(run("MATCH", &[one(n(5.0)), col(&[9.0, 6.0, 4.0]), one(n(-1.0))]), n(2.0));
    assert_eq!(run("XLOOKUP", &[one(t("a*")), texts(&["abc", "a*"]), col(&[1.0, 2.0])]), n(2.0));
    assert_eq!(run("XLOOKUP", &[one(t("z")), texts(&["a"]), col(&[1.0])]), problem("none", &["z"]));
    assert_eq!(run("UNIQUE", &[many(vec![t("a"), Out::Blank, t("A"), n(1.0), Out::Date(1.0), b(true)])]),
        Out::List { rows: 3, cols: 1, items: vec![t("a"), n(1.0), b(true)] });
    assert_eq!(run("SORTED", &[many(vec![t("b"), Out::Blank, n(2.0), t("a")]), one(b(true))]),
        Out::List { rows: 3, cols: 1, items: vec![t("b"), t("a"), n(2.0)] });
    assert_eq!(run("SPLIT", &[one(t("a,b,")), one(t(","))]), Out::List { rows: 3, cols: 1, items: vec![t("a"), t("b"), t("")] });
    assert_eq!(run("AND", &[one(Out::Blank), one(b(true))]), b(true));
    assert!(is_code(&run("OR", &[one(Out::Blank)]), "input"));
    assert_eq!(run("SUBSTITUTE", &[one(t("aaa")), one(t("a")), one(t("b")), one(n(9.0))]), t("aaa"));
    assert_eq!(run("TODAY", &[]), Out::Date(TODAY));
    assert_eq!(run("NOW", &[]), Out::Date(TODAY + 0.5));
    assert_eq!(run("RANDOM", &[one(n(0.0)), one(n(8.0))]), n(2.0));
    assert_eq!(run("RANDBETWEEN", &[one(n(1.0)), one(n(4.0))]), n(2.0));
    // `where` beside lists.
    let only = Grid::column(vec![b(true), t("no"), t("yes")]);
    assert_eq!(call_in("SUM", &[col(&[1.0, 2.0, 4.0])], Some(&only), "en-US"), n(5.0));
    assert_eq!(call_in("COUNT", &[col(&[1.0, 2.0, 4.0])], Some(&only), "en-US"), n(2.0));
    assert!(is_code(&call_in("SUM", &[col(&[1.0, 2.0])], Some(&only), "en-US"), "input"));
    let odd = Grid::column(vec![t("maybe")]);
    assert_eq!(call_in("SUM", &[col(&[1.0])], Some(&odd), "en-US"), problem("not_yes_no", &["maybe"]));
}

/// A column of numbers, as a store would give it.
struct Numbers(Vec<f64>);
impl Cells for Numbers {
    fn size(&self) -> (u32, u32) { (self.0.len() as u32, 1) }
    fn get(&self, row: u32, _: u32) -> V<'_> { V::Number(self.0[row as usize]) }
    fn each(&self, f: &mut dyn FnMut(V<'_>)) { for &x in &self.0 { f(V::Number(x)) } }
}

#[test]
fn a_million_numbers() {
    let cells = Numbers((0..1_000_000).map(|i| i as f64).collect());
    let mut random = || 0.0;
    let mut now = Now { now: TODAY, region: "en-US", random: &mut random };
    for name in ["SUM", "AVERAGE", "MAX", "COUNT", "MEDIAN", "STDEV", "SUMIF", "MATCH"] {
        let test = Out::Text(">500000".into());
        let needle = V::Number(999_999.0);
        let args = match name {
            "SUMIF" => vec![Some(V::List(&cells)), Some(view(&test))],
            "MATCH" => vec![Some(needle), Some(V::List(&cells)), Some(V::Number(0.0))],
            _ => vec![Some(V::List(&cells))],
        };
        let start = Instant::now();
        let got = call(find(name).unwrap(), &args, None, &mut now);
        let took = start.elapsed();
        println!("{name} of 1,000,000: {took:?}");
        assert!(matches!(got, Out::Number(_)), "{name}: {got:?}");
        // Loose, as tests are built without optimising; `--release` shows the real speed.
        assert!(took.as_secs_f64() < 3.0, "{name} took {took:?}");
        if name == "SUM" { assert_eq!(got, n(499_999_500_000.0)); }
    }
}

// ---- random calls ----

struct Dice(u64);
impl Dice {
    fn next(&mut self) -> u64 { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; self.0 }
    fn up_to(&mut self, n: u64) -> u64 { self.next() % n }
    fn pick<T: Copy>(&mut self, from: &[T]) -> T { from[self.up_to(from.len() as u64) as usize] }
}

const NUMBERS: [f64; 26] = [0.0, -0.0, 1.0, -1.0, 2.0, 3.5, 100.0, -100.0, 255.0, 1900.0, 2026.0, 46384.25, 2_958_465.999_999_9, 2_958_466.0,
    -693_593.0, -693_594.0, 1e15, -1e15, 1e19, 1e300, f64::MAX, f64::MIN, f64::MIN_POSITIVE, f64::NAN, f64::INFINITY, f64::NEG_INFINITY];
const PIECES: [&str; 46] = ["", "a", "A", "b", " ", "*", "?", "~", "<", ">", "=", "0", "1", "9", ".", ",", "%", "$", "€", "-", "+", "(", ")", ";", ":",
    "/", "\"", "\\", "@", "#", "y", "m", "d", "h", "s", "am/pm", "yes", "TRUE", "e", "2026-01-31", "12:30", "ß", "İ", "😀", "\u{301}", "ñ"];

fn words(d: &mut Dice) -> String {
    match d.up_to(40) {
        0 => d.pick(&PIECES).repeat(40_000),
        1 => "a*".repeat(100) + "b",
        2 => "0".repeat(250),
        _ => (0..d.up_to(7)).map(|_| d.pick(&PIECES)).collect(),
    }
}

fn scalar(d: &mut Dice) -> Out {
    match d.up_to(10) {
        0 => Out::Blank,
        1 => b(d.up_to(2) == 0),
        2 => Out::Date(d.pick(&NUMBERS)),
        3 | 4 => Out::Text(words(d)),
        5 => if d.up_to(3) == 0 { Out::Waiting } else { problem("none", &["x"]) },
        6 => n(d.up_to(20) as f64 - 5.0),
        _ => n(d.pick(&NUMBERS)),
    }
}

fn grid(d: &mut Dice, shape: (u32, u32)) -> Grid {
    let (rows, cols) = if d.up_to(4) == 0 { (d.up_to(4) as u32, d.up_to(4) as u32) } else { shape };
    let items = (0..rows * cols).map(|_| { let v = scalar(d); if matches!(v, Out::Problem(_) | Out::Waiting) && d.up_to(4) != 0 { n(1.0) } else { v } }).collect();
    Grid { rows, cols, items, cells: d.up_to(5) != 0 }
}

#[test]
fn random_calls_never_crash() {
    let start = Instant::now();
    let mut d = Dice(0x1234_5678_9abc_def1);
    let regions = ["en-US", "de-DE", "fr-FR", "sv-SE", "ja-JP", "pl-PL", "es-ES", "nowhere"];
    let (mut calls, mut slowest) = (0u64, (0.0, ""));
    for round in 0..1500 {
        if start.elapsed().as_secs() >= 10 { break; }
        for (id, f) in functions().iter().enumerate() {
            let fewest = f.takes.iter().filter(|t| !t.optional).count() as u64;
            let count = if d.up_to(8) == 0 { d.up_to(9) } else { fewest + d.up_to(3) };
            let shape = (d.up_to(5) as u32, 1 + d.up_to(3) as u32);
            let args: Vec<Arg> = (0..count as usize).map(|i| {
                let listy = f.takes.get(i).or(f.takes.last()).is_some_and(|t| matches!(t.kind, Kind::List | Kind::Table));
                if d.up_to(20) == 0 { Arg::Empty } else if d.up_to(10) < if listy { 8 } else { 1 } { Arg::Many(grid(&mut d, shape)) } else { Arg::One(scalar(&mut d)) }
            }).collect();
            let only = (d.up_to(if f.can_where { 3 } else { 40 }) == 0).then(|| grid(&mut d, (shape.0, 1)));
            let region = d.pick(&regions);
            let views: Vec<Option<V>> = args.iter().map(Arg::v).collect();
            let mut bits = d.next();
            let mut random = || { bits = bits.rotate_left(7) ^ 0x9e37; match bits % 5 { 0 => f64::NAN, 1 => 1.0, 2 => -3.0, _ => (bits >> 11) as f64 / (1u64 << 53) as f64 } };
            let mut now = Now { now: if round % 7 == 0 { d.pick(&NUMBERS) } else { TODAY }, region, random: &mut random };
            let began = Instant::now();
            let got = call(id as u16, &views, only.as_ref().map(|g| g as &dyn Cells), &mut now);
            let took = began.elapsed().as_secs_f64();
            if took > slowest.0 { slowest = (took, f.name); }
            calls += 1;
            check(&got, f.name);
            if !matches!(got, Out::List { .. }) {
                display(view(&got), Some(&words(&mut d)), region);
                display(view(&got), None, region);
                if let Out::Problem(p) = &got { sentence(p); }
            }
        }
        // The other public functions, with the same odd values.
        for _ in 0..50 {
            let (x, y, region) = (scalar(&mut d), scalar(&mut d), d.pick(&regions));
            let (x, y) = (view(&x), view(&y));
            let how = d.pick(&[How::Same, How::Differs, How::Less, How::More, How::AtMost, How::AtLeast, How::Contains]);
            for got in [number(x), yes_no(x), text(x, region), date(x), join(x, y, region), compare(how, x, y, region)] { check(&got, "conversion"); }
            sort_order(x, y, d.up_to(2) == 0, region);
            display(x, Some(&words(&mut d)), region);
            fold(&words(&mut d));
            find(&words(&mut d));
        }
    }
    let mut random = || 0.5;
    let mut now = Now { now: TODAY, region: "en-US", random: &mut random };
    assert!(is_code(&call(u16::MAX, &[], None, &mut now), "function"));
    println!("{calls} random calls in {:?}; slowest {:.3}s ({})", start.elapsed(), slowest.0, slowest.1);
    assert!(slowest.0 < 2.0, "{} took {}s", slowest.1, slowest.0);
}

/// No answer holds a number that isn't finite, a minus zero, or a text too long for a cell.
fn check(o: &Out, name: &str) {
    match o {
        Out::Number(x) | Out::Date(x) => assert!(x.is_finite() && x.to_bits() != (-0.0f64).to_bits(), "{name} gave {x}"),
        Out::Text(s) => if name != "UNIQUE" && name != "SORTED" { assert!(s.encode_utf16().count() <= 1_000_000, "{name}: {}", s.len()) },
        Out::List { rows, cols, items } => { assert_eq!(*rows as usize * *cols as usize, items.len(), "{name}"); items.iter().for_each(|i| check(i, name)); }
        _ => {}
    }
}
