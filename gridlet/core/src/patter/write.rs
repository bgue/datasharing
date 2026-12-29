//! The written form of a tree, C2 section 2.
use super::{names, BinOp, Cell, Kind, Line, Role, Tree};

enum Item<'a> { Node(u32), Text(&'a str), Quoted(&'a str) }

/// As JavaScript prints a number.
fn number(v: f64) -> String {
    if v == 0.0 { return "0".into(); }
    let e = format!("{:e}", v.abs());
    let (mantissa, exponent) = e.split_once('e').unwrap_or((&e, "0"));
    let digits: String = mantissa.chars().filter(|&c| c != '.').collect();
    let k = digits.len() as i32;
    let n = exponent.parse::<i32>().unwrap_or(0) + 1;
    let zeros = |n: i32| "0".repeat(n.max(0) as usize);
    let body = if k <= n && n <= 21 {
        format!("{digits}{}", zeros(n - k))
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &digits[..n as usize], &digits[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{digits}", zeros(-n))
    } else {
        let point = if k > 1 { "." } else { "" };
        format!("{}{point}{}e{:+}", &digits[..1], &digits[1..], n - 1)
    };
    if v < 0.0 { format!("-{body}") } else { body }
}

fn json(s: &str) -> String { serde_json::to_string(s).unwrap_or_default() }
fn mark(fixed: bool) -> &'static str { if fixed { "$" } else { "" } }
fn cell(c: Cell) -> String { format!("{}{}{}{}", mark(c.fixed_col), names::column_letters(c.col), mark(c.fixed_row), u64::from(c.row) + 1) }
fn column(l: Line) -> String { format!("{}{}", mark(l.fixed), names::column_letters(l.at)) }
fn row(l: Line) -> String { format!("{}{}", mark(l.fixed), u64::from(l.at) + 1) }

fn symbol(op: BinOp) -> &'static str {
    match op {
        BinOp::Or => "or", BinOp::And => "and", BinOp::Same => "=", BinOp::Differs => "<>", BinOp::Less => "<", BinOp::More => ">",
        BinOp::AtMost => "<=", BinOp::AtLeast => ">=", BinOp::Contains => "contains", BinOp::Join => "&", BinOp::Add => "+",
        BinOp::Sub => "-", BinOp::Mul => "*", BinOp::Div => "/", BinOp::Pow => "^",
    }
}

pub fn written(tree: &Tree) -> String {
    let mut out = String::new();
    // A chain of operators makes a tree thousands of levels tall, so no recursion. Items are stacked last first.
    let mut stack: Vec<Item> = Vec::new();
    if !tree.nodes.is_empty() { stack.push(Item::Node(tree.nodes.len() as u32 - 1)); }
    while let Some(item) = stack.pop() {
        let n = match item {
            Item::Text(s) => { out.push_str(s); continue; }
            Item::Quoted(s) => { out.push_str(&json(s)); continue; }
            Item::Node(n) => &tree.nodes[n as usize],
        };
        let mut wrap = |head: &str, kids: &[u32]| {
            out.push('(');
            out.push_str(head);
            stack.push(Item::Text(")"));
            for &k in kids.iter().rev() { stack.push(Item::Node(k)); stack.push(Item::Text(" ")); }
        };
        match &n.kind {
            Kind::Number(v) => out.push_str(&number(*v)),
            Kind::Text(s) => out.push_str(&json(s)),
            Kind::YesNo(b) => out.push_str(if *b { "yes" } else { "no" }),
            Kind::Blank => out.push_str("blank"),
            Kind::Gone => out.push_str("gone"),
            Kind::Cell(c) => out.push_str(&cell(*c)),
            Kind::Range(a, b) => out.push_str(&format!("(range {} {})", cell(*a), cell(*b))),
            Kind::Cols(a, b) => out.push_str(&format!("(cols {} {})", column(*a), column(*b))),
            Kind::Rows(a, b) => out.push_str(&format!("(rows {} {})", row(*a), row(*b))),
            Kind::Name(s) => out.push_str(&format!("(name {})", json(s))),
            Kind::On(sheet, x) => wrap(&format!("on {}", json(sheet)), &[*x]),
            Kind::Dot(x, name) => {
                out.push_str("(dot ");
                stack.extend([Item::Text(")"), Item::Quoted(name), Item::Text(" "), Item::Node(*x)]);
            }
            Kind::Call(name, inputs) => {
                out.push_str("(call ");
                out.push_str(&json(name));
                stack.push(Item::Text(")"));
                for input in inputs.iter().rev() {
                    let Some(v) = input.value else { stack.push(Item::Text(" (none)")); continue; };
                    if input.role != Role::Plain { stack.push(Item::Text(")")); }
                    stack.push(Item::Node(v));
                    match &input.role {
                        Role::Plain => {}
                        Role::Where => stack.push(Item::Text("(where ")),
                        Role::In => stack.push(Item::Text("(in ")),
                        Role::Give => stack.push(Item::Text("(give ")),
                        Role::Named(name) => stack.extend([Item::Text(" "), Item::Quoted(name), Item::Text("(arg ")]),
                    }
                    stack.push(Item::Text(" "));
                }
            }
            Kind::Neg(a) => wrap("neg", &[*a]),
            Kind::Percent(a) => wrap("%", &[*a]),
            Kind::Not(a) => wrap("not", &[*a]),
            Kind::Bin(op, a, b) => wrap(symbol(*op), &[*a, *b]),
            Kind::If(a, b, c) => wrap("if", &[*a, *b, *c]),
            Kind::Otherwise(a, b) => wrap("otherwise", &[*a, *b]),
        }
    }
    out
}
