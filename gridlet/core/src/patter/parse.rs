//! Recursive descent. Recursion is bounded by the 64 levels of C2 section 2; chains of operators are loops.
use super::lex::{lex, quoted, Tok, T};
use super::{names, BinOp, Input, Kind, Node, ParseError, Role, Tree, Why, N};

const MAX_UNITS: usize = 8192;
const MAX_DEPTH: u32 = 64;

/// A parsed operand, with its place in the text including any brackets around it.
#[derive(Clone, Copy)]
struct Part { n: N, at: u32, end: u32 }

type Res = Result<Part, ParseError>;

// How tightly operators bind, loosest first.
const OR: u8 = 1;
const AND: u8 = 2;
const NOT: u8 = 3;
const COMPARE: u8 = 4;

struct Parser<'a> {
    text: &'a str,
    toks: Vec<Tok>,
    p: usize,
    depth: u32,
    nodes: Vec<Node>,
    /// For each `(`: whether a comma stands directly inside it.
    comma: Vec<bool>,
}

pub fn parse(text: &str) -> Result<(Tree, Vec<Tok>), ParseError> {
    if text.len() > MAX_UNITS {
        let units = text.encode_utf16().count();
        if units > MAX_UNITS { return Err(ParseError { at: 0, end: u32::try_from(units).unwrap_or(u32::MAX), why: Why::TooLong }); }
    }
    let toks = lex(text);
    let mut comma = vec![false; toks.len()];
    let mut open = Vec::new();
    for (i, t) in toks.iter().enumerate() {
        match t.t {
            T::Open => open.push(i),
            T::Close => { open.pop(); }
            T::Comma => if let Some(&o) = open.last() { comma[o] = true; },
            _ => {}
        }
    }
    let mut p = Parser { text, toks, p: 0, depth: 0, nodes: Vec::new(), comma };
    p.expr()?;
    if p.peek().t != T::End { return Err(p.fail()); }
    Ok((Tree { nodes: p.nodes }, p.toks))
}

impl<'a> Parser<'a> {
    fn ahead(&self, n: usize) -> Tok { self.toks[(self.p + n).min(self.toks.len() - 1)] }
    fn peek(&self) -> Tok { self.ahead(0) }
    fn next(&mut self) -> Tok { let t = self.peek(); self.p = (self.p + 1).min(self.toks.len() - 1); t }
    fn slice(&self, t: Tok) -> &'a str { &self.text[t.from..t.to] }
    fn word(&self, n: usize, w: &str) -> bool { let t = self.ahead(n); t.t == T::Word && self.slice(t).eq_ignore_ascii_case(w) }
    /// A colon or other mark with no space before it.
    fn tight(&self, n: usize, t: T) -> bool { let k = self.ahead(n); k.t == t && !k.space }

    fn error(t: Tok) -> ParseError {
        let why = match t.t { T::Bad(why) => why, T::End => Why::Ended, _ => Why::Unexpected };
        ParseError { at: t.at, end: t.end, why }
    }
    fn fail(&self) -> ParseError { Self::error(self.peek()) }
    fn expect(&mut self, t: T) -> Result<Tok, ParseError> { if self.peek().t == t { Ok(self.next()) } else { Err(self.fail()) } }
    fn down(&mut self, t: Tok) -> Result<(), ParseError> {
        self.depth += 1;
        if self.depth > MAX_DEPTH { return Err(ParseError { at: t.at, end: t.end, why: Why::TooDeep }); }
        Ok(())
    }
    fn node(&mut self, kind: Kind, at: u32, end: u32) -> Part {
        self.nodes.push(Node { kind, at, end });
        Part { n: (self.nodes.len() - 1) as N, at, end }
    }
    fn leaf(&mut self, kind: Kind) -> Part { let t = self.next(); self.node(kind, t.at, t.end) }
    fn binary_node(&mut self, op: BinOp, a: Part, b: Part) -> Part { self.node(Kind::Bin(op, a.n, b.n), a.at, b.end) }

    fn expr(&mut self) -> Res {
        let mut a = self.choice()?;
        while self.word(0, "otherwise") {
            self.next();
            let b = self.choice()?;
            a = self.node(Kind::Otherwise(a.n, b.n), a.at, b.end);
        }
        Ok(a)
    }

    /// Whether the `if` here is the Excel function, not `if … then`.
    fn if_function(&self) -> bool { self.ahead(1).t == T::Open && self.comma[self.p + 1] }

    fn choice(&mut self) -> Res {
        if !(self.word(0, "if") && self.ahead(1).t != T::Bang && !self.tight(1, T::Colon) && !self.if_function()) {
            return self.binary(OR);
        }
        let start = self.next();
        self.down(start)?;
        let test = self.expr()?;
        if !self.word(0, "then") { return Err(self.fail()); }
        self.next();
        let yes = self.expr()?;
        if !self.word(0, "else") { return Err(self.fail()); }
        self.next();
        let no = self.choice()?;
        self.depth -= 1;
        Ok(self.node(Kind::If(test.n, yes.n, no.n), start.at, no.end))
    }

    fn operator(&self) -> Option<(BinOp, u8)> {
        Some(match self.peek().t {
            T::Equals => (BinOp::Same, COMPARE),
            T::Differs => (BinOp::Differs, COMPARE),
            T::Less => (BinOp::Less, COMPARE),
            T::More => (BinOp::More, COMPARE),
            T::AtMost => (BinOp::AtMost, COMPARE),
            T::AtLeast => (BinOp::AtLeast, COMPARE),
            T::Amp => (BinOp::Join, 5),
            T::Plus => (BinOp::Add, 6),
            T::Minus => (BinOp::Sub, 6),
            T::Star => (BinOp::Mul, 7),
            T::Slash => (BinOp::Div, 7),
            T::Caret => (BinOp::Pow, 8),
            T::Word if self.word(0, "or") => (BinOp::Or, OR),
            T::Word if self.word(0, "and") => (BinOp::And, AND),
            T::Word if self.word(0, "is") => (BinOp::Same, COMPARE),
            T::Word if self.word(0, "contains") => (BinOp::Contains, COMPARE),
            _ => return None,
        })
    }

    fn binary(&mut self, min: u8) -> Res {
        // `ceiling` is the tightest operator that may still follow what has been read.
        let mut ceiling = u8::MAX;
        let mut a = if min <= NOT && self.word(0, "not") && !matches!(self.ahead(1).t, T::Open | T::Bang) && !self.tight(1, T::Colon) {
            let t = self.next();
            let x = self.binary(COMPARE)?;
            ceiling = AND;
            self.node(Kind::Not(x.n), t.at, x.end)
        } else {
            self.unary()?
        };
        while let Some((mut op, level)) = self.operator() {
            if level < min || level > ceiling { break; }
            let is = self.word(0, "is");
            self.next();
            if is && self.word(0, "not") { self.next(); op = BinOp::Differs; }
            let b = self.binary(level + 1)?;
            a = self.binary_node(op, a, b);
            // Comparisons don't chain.
            ceiling = if level == COMPARE { level - 1 } else { level };
        }
        Ok(a)
    }

    fn unary(&mut self) -> Res {
        let first = self.p;
        let outside = self.depth;
        while matches!(self.peek().t, T::Plus | T::Minus) {
            let t = self.next();
            if self.p > first + 1 { self.down(t)?; }
        }
        let signs = first..self.p;
        let mut a = self.primary()?;
        let mut percents = 0;
        while self.peek().t == T::Percent {
            let t = self.next();
            percents += 1;
            if percents > 1 { self.down(t)?; }
            a = self.node(Kind::Percent(a.n), a.at, t.end);
        }
        self.depth = outside;
        for i in signs.rev() {
            let t = self.toks[i];
            if t.t == T::Minus { a = self.node(Kind::Neg(a.n), t.at, a.end); } else { a.at = t.at; }
        }
        Ok(a)
    }

    /// A cell, range, columns or rows. None if there isn't one here.
    fn area(&mut self) -> Result<Option<Part>, ParseError> {
        let first = self.peek();
        let second = self.ahead(2);
        let joined = self.tight(1, T::Colon) && !second.space;
        let end_text = |p: &Self, t: Tok| if matches!(t.t, T::Word | T::Dollar) { p.slice(t) } else { "" };
        let row_text = |p: &Self, t: Tok| match t.t {
            T::Number(_) | T::Dollar => p.slice(t),
            _ => "",
        };
        if let Some(a) = names::cell_of(end_text(self, first)) {
            if joined {
                if let Some(b) = names::cell_of(end_text(self, second)) {
                    self.p += 3;
                    return Ok(Some(self.node(Kind::Range(a, b), first.at, second.end)));
                }
            }
            self.next();
            self.half_range()?;
            return Ok(Some(self.node(Kind::Cell(a), first.at, first.end)));
        }
        if joined {
            let kind = match (names::col_of(end_text(self, first)), names::col_of(end_text(self, second))) {
                (Some(a), Some(b)) => Some(Kind::Cols(a, b)),
                _ => match (names::row_of(row_text(self, first)), names::row_of(row_text(self, second))) {
                    (Some(a), Some(b)) => Some(Kind::Rows(a, b)),
                    _ => None,
                },
            };
            if let Some(kind) = kind {
                self.p += 3;
                return Ok(Some(self.node(kind, first.at, second.end)));
            }
        }
        Ok(None)
    }

    /// Called after something that could start a range. A colon here can't be completed: with no space before it, what
    /// follows is at fault; otherwise the colon itself is, which the caller reports.
    fn half_range(&mut self) -> Result<(), ParseError> {
        if !self.tight(0, T::Colon) { return Ok(()); }
        self.next();
        Err(self.fail())
    }

    fn dots(&mut self, mut a: Part) -> Res {
        while self.tight(0, T::Dot) {
            self.next();
            let t = self.peek();
            if t.space || !matches!(t.t, T::Word | T::Bracket) { return Err(self.fail()); }
            let name = self.name_of(t).to_string();
            self.next();
            a = self.node(Kind::Dot(a.n, name), a.at, t.end);
        }
        Ok(a)
    }

    fn name_of(&self, t: Tok) -> &'a str {
        let s = self.slice(t);
        if t.t == T::Bracket { &s[1..s.len() - 1] } else { s }
    }
    fn can_name(&self, t: Tok) -> bool {
        t.t == T::Bracket || t.t == T::Word && !names::reserved(self.slice(t)) && names::cell_of(self.slice(t)).is_none()
    }

    fn primary(&mut self) -> Res {
        let t = self.peek();
        match t.t {
            T::Number(v) => {
                if let Some(a) = self.area()? { return self.dots(a); }
                let row = names::row_of(self.slice(t)).is_some();
                let a = self.leaf(Kind::Number(v));
                if row { self.half_range()?; }
                Ok(a)
            }
            T::Text => {
                let value = quoted(self.slice(t)).map(|q| q.1).unwrap_or_default();
                Ok(self.leaf(Kind::Text(value)))
            }
            T::Gone => Ok(self.leaf(Kind::Gone)),
            T::Open => {
                self.next();
                self.down(t)?;
                let a = self.expr()?;
                let close = self.expect(T::Close)?;
                self.depth -= 1;
                Ok(Part { n: a.n, at: t.at, end: close.end })
            }
            T::Quoted => {
                let sheet = quoted(self.slice(t)).map(|q| q.1).unwrap_or_default();
                self.next();
                if !self.tight(0, T::Bang) { return Err(self.fail()); }
                self.next();
                self.sheeted(sheet, t)
            }
            T::Dollar => match self.area()? { Some(a) => self.dots(a), None => Err(self.fail()) },
            T::Word | T::Bracket => self.named(t),
            _ => Err(self.fail()),
        }
    }

    fn named(&mut self, t: Tok) -> Res {
        let word = if t.t == T::Word { self.slice(t) } else { "" };
        let is = |w: &str| word.eq_ignore_ascii_case(w);
        if self.ahead(1).t == T::Open
            && (!names::reserved(word) || ["and", "or", "not", "true", "false"].iter().any(|w| is(w)) || is("if") && self.if_function())
        {
            return self.call();
        }
        // Sheet names are freer than other names: anything before `!` is one.
        if self.tight(1, T::Bang) {
            self.p += 2;
            return self.sheeted(self.name_of(t).to_string(), t);
        }
        if t.t == T::Word {
            if let Some(a) = self.area()? { return self.dots(a); }
            if is("yes") || is("true") { return Ok(self.leaf(Kind::YesNo(true))); }
            if is("no") || is("false") { return Ok(self.leaf(Kind::YesNo(false))); }
            if is("blank") { return Ok(self.leaf(Kind::Blank)); }
            if names::reserved(word) { return Err(self.fail()); }
        }
        let name = self.name_of(t).to_string();
        self.next();
        if self.tight(0, T::Dot) && !self.ahead(1).space {
            let dot = self.p;
            self.p += 1;
            if let Some(a) = self.area()? {
                let on = self.node(Kind::On(name, a.n), t.at, a.end);
                return self.dots(on);
            }
            self.p = dot;
        }
        if names::col_of(word).is_some() { self.half_range()?; }
        let a = self.node(Kind::Name(name), t.at, t.end);
        self.dots(a)
    }

    /// What follows `Sheet!`.
    fn sheeted(&mut self, sheet: String, start: Tok) -> Res {
        let t = self.peek();
        if t.space { return Err(self.fail()); }
        if let Some(a) = self.area()? {
            let on = self.node(Kind::On(sheet, a.n), start.at, a.end);
            return self.dots(on);
        }
        if !self.can_name(t) { return Err(self.fail()); }
        let name = self.name_of(t).to_string();
        self.next();
        let base = self.node(Kind::Name(sheet), start.at, start.end);
        let a = self.node(Kind::Dot(base.n, name), start.at, t.end);
        self.dots(a)
    }

    fn call(&mut self) -> Res {
        let t = self.next();
        let name = self.name_of(t).to_lowercase();
        let open = self.next();
        self.down(open)?;
        let mut inputs = Vec::new();
        if self.peek().t != T::Close {
            loop {
                inputs.push(self.input()?);
                if self.peek().t != T::Comma { break; }
                self.next();
            }
        }
        let close = self.expect(T::Close)?;
        self.depth -= 1;
        Ok(self.node(Kind::Call(name, inputs), t.at, close.end))
    }

    /// Whether what follows `where`, `in` or `give` shows that it was a name after all.
    fn used_as_name(&self) -> bool {
        match self.ahead(1).t {
            T::Plus | T::Minus | T::Star | T::Slash | T::Caret | T::Amp | T::Percent | T::Equals | T::Differs | T::Less | T::More
            | T::AtMost | T::AtLeast | T::Comma | T::Close | T::Dot | T::Bang | T::Colon | T::End => true,
            T::Word => ["contains", "is", "and", "or", "otherwise"].iter().any(|w| self.word(1, w)),
            _ => false,
        }
    }

    fn input(&mut self) -> Result<Input, ParseError> {
        let t = self.peek();
        if matches!(t.t, T::Comma | T::Close) { return Ok(Input { role: Role::Plain, value: None }); }
        let mut role = Role::Plain;
        let special = if self.word(0, "where") { Some(Role::Where) } else if self.word(0, "in") { Some(Role::In) }
            else if self.word(0, "give") { Some(Role::Give) } else { None };
        if let Some(r) = special.filter(|_| !self.used_as_name()) {
            self.next();
            role = r;
        } else if self.can_name(t) && self.ahead(1).t == T::Colon && self.ahead(2).space {
            role = Role::Named(self.name_of(t).to_string());
            self.p += 2;
        }
        let value = Some(self.expr()?.n);
        Ok(Input { role, value })
    }
}
