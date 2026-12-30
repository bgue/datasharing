//! From text to statements. Line by line, as a statement never goes on over a line break. Expressions are packet A's:
//! its parser reads as far as it can, and the word it stops at must be one the statement expects there. So words such
//! as `from` and `to` can still be used as names.
use super::{words, Mistake};
use crate::patter::lex::{lex, quoted, Tok, T};
use crate::patter::{self, names, Tree, Why};

#[derive(Clone, Debug)]
pub struct Expr { pub tree: Tree, pub line: u32, /** Where it starts on its line, in UTF-16 units. */ pub at: u32 }
pub type Block = Vec<Stmt>;
#[derive(Clone, Debug)]
pub struct Stmt { pub line: u32, pub what: What }
#[derive(Clone, Debug)]
pub enum What {
    Set(Expr, Expr),
    If(Vec<(Expr, Block)>, Block),
    Times(Expr, Block), While(Expr, Block), Each(String, Expr, Block),
    Leave, Stop, Give(Expr), Do(Expr),
    Try(Block, Block),
    Tell { text: Expr, quietly: bool },
    Ask { text: Expr, kind: Option<Kind>, several: bool, from: Option<Expr>, start: Option<Expr>, into: Expr },
    Wait(Expr),
    /// Of the change that started the script. Ends it.
    Undo,
    Add(Expr, Expr), Remove(Expr, Expr),
    Insert { sheet: String, at: u32, end: u32, with: Vec<(String, Expr)> },
    Delete(Expr), Sort { sheet: String, by: String, at: u32, end: u32, down: bool },
    Go(Expr), Progress(Expr, Expr),
    /// Rows, and the service they go to; without one they are only checked.
    Submit(Expr, Option<String>), Mark(Expr, Expr),
    Open { name: String, at: u32, end: u32, with: Vec<(String, Expr)>, into: Option<Expr> },
    Call { to: Result<String, Expr>, using: Option<String>, with: Vec<(String, Expr)>, within: Option<Expr>, into: Option<Expr> },
}
/// What kind of answer a question wants.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind { Text, LongText, Number, Date, YesNo }
/// When a handler runs. Places are as typed, a button's name without its brackets.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Event { Click(String), Change(String), Select(String), Check(String), Reply(String), Open, Online, Offline }
impl Event {
    pub fn same(&self, other: &Event) -> bool { format!("{self:?}").to_lowercase() == format!("{other:?}").to_lowercase() }
}
#[derive(Clone, Debug)]
pub struct Handler { pub line: u32, pub event: Event, pub body: Block }
#[derive(Clone, Debug)]
pub struct Function { pub line: u32, pub name: String, /** In small letters, with what to use if left out. */ pub inputs: Vec<(String, Option<Expr>)>, pub body: Block }
/// One line of a dialog, shown or not.
#[derive(Clone, Debug)]
pub struct Part { pub line: u32, pub what: Shows, pub when: Option<Expr> }
#[derive(Clone, Debug)]
pub enum Shows {
    Text(Expr),
    Field { name: String, label: Expr, kind: Kind, several: bool, needed: bool, from: Option<Expr>, start: Option<Expr> },
}
#[derive(Clone, Debug)]
pub struct Dialog {
    pub line: u32, pub name: String, pub title: Option<Expr>, pub parts: Vec<Part>, pub buttons: Vec<String>,
    pub check: Block, /** By the name of the field. */ pub changes: Vec<(String, Block)>,
}
impl Dialog {
    pub fn fields(&self) -> impl Iterator<Item = &str> { self.parts.iter().filter_map(|p| if let Shows::Field { name, .. } = &p.what { Some(name.as_str()) } else { None }) }
}
#[derive(Clone, Debug, Default)]
pub struct Script {
    pub functions: Vec<Function>, pub dialogs: Vec<Dialog>, pub handlers: Vec<Handler>,
    /// Some variable may hold a record; some row may be deleted. Scripts without them stay as quick as they were.
    pub records: bool, pub deletes: bool,
}

/// Blocks inside each other. Later passes walk them with recursion.
const DEEP: u32 = 64;
/// After this many mistakes more of them help nobody.
const ENOUGH: usize = 100;

pub fn read(text: &str) -> (Script, Vec<Mistake>) {
    let lines: Vec<Line> = text.split('\n').enumerate().map(|(i, l)| Line { n: i as u32 + 1, text: uncommented(l) }).filter(|l| !l.text.trim().is_empty()).collect();
    let mut r = Reader { lines: &lines, p: 0, depth: 0, mistakes: vec![] };
    let mut script = Script::default();
    for l in &lines {
        let l = Cursor::new(*l);
        script.records |= l.is("call") || l.is("dialog") || l.toks.windows(2).any(|t| l.slice(t[0]).eq_ignore_ascii_case("on") && l.slice(t[1]).eq_ignore_ascii_case("reply")) || l.toks.windows(2).any(|t| t[1].t == T::Open && l.slice(t[0]).eq_ignore_ascii_case("record"));
        script.deletes |= l.is("delete");
    }
    while let Some(mut l) = r.next() {
        if r.mistakes.len() > ENOUGH { break }
        match l.word().to_lowercase().as_str() {
            "on" => {
                l.p += 1;
                let event = r.note(event(&mut l));
                let body = r.block_to_end(l.n, "on");
                if let Some(event) = event { script.handlers.push(Handler { line: l.n, event, body }) }
            }
            "to" => {
                l.p += 1;
                let head = r.note(header(&mut l));
                let body = r.block_to_end(l.n, "to");
                if let Some((name, inputs)) = head { script.functions.push(Function { line: l.n, name, inputs, body }) }
            }
            "dialog" => if let Some(d) = r.dialog(&mut l) { script.dialogs.push(d) },
            _ => r.mistakes.push(l.wrong(words::OUTSIDE.into())),
        }
    }
    (script, r.mistakes)
}

/// The line without its comment.
fn uncommented(line: &str) -> &str {
    let mut i = 0;
    while let Some(c) = line[i..].chars().next() {
        let rest = &line[i..];
        i += match c {
            '"' | '\'' | '\u{201c}' | '\u{201d}' | '\u{2018}' | '\u{2019}' => match quoted(rest) { Some((n, _)) => n, None => return line },
            '[' => match rest.find(']') { Some(n) => n + 1, None => return line },
            '#' if rest.get(..5).is_some_and(|h| h.eq_ignore_ascii_case("#REF!")) => 5,
            '#' => return &line[..i],
            c => c.len_utf8(),
        };
    }
    line
}

#[derive(Clone, Copy)]
struct Line<'a> { n: u32, text: &'a str }
/// A line being read.
struct Cursor<'a> { n: u32, text: &'a str, toks: Vec<Tok>, p: usize }
type Res<T> = Result<T, Mistake>;

impl<'a> Cursor<'a> {
    fn new(l: Line<'a>) -> Self { Cursor { n: l.n, text: l.text, toks: lex(l.text), p: 0 } }
    fn peek(&self) -> Tok { self.toks[self.p.min(self.toks.len() - 1)] }
    fn slice(&self, t: Tok) -> &'a str { &self.text[t.from..t.to] }
    /// The word here, or nothing.
    fn word(&self) -> &'a str { let t = self.peek(); if t.t == T::Word { self.slice(t) } else { "" } }
    fn is(&self, w: &str) -> bool { self.word().eq_ignore_ascii_case(w) }
    fn take(&mut self, w: &str) -> bool { let yes = self.is(w); self.p += yes as usize; yes }
    fn take_mark(&mut self, t: T) -> bool { let yes = self.peek().t == t; self.p += yes as usize; yes }
    fn ended(&self) -> bool { self.peek().t == T::End }
    fn wrong(&self, sentence: String) -> Mistake { let t = self.peek(); Mistake { line: self.n, at: t.at, end: t.end, sentence } }
    fn need(&mut self, w: &str, sentence: &str) -> Res<()> { if self.take(w) { Ok(()) } else { Err(self.wrong(sentence.into())) } }
    /// As `done`, after a name that begins at `from` and may have been written without its brackets.
    fn named(&self, from: Tok) -> Res<()> {
        let t = self.peek();
        if t.t != T::Word || !matches!(from.t, T::Word) { return self.done() }
        let end = self.toks[self.p..].iter().take_while(|t| t.t == T::Word).last().map_or(t.to, |t| t.to);
        Err(Mistake { line: self.n, at: from.at, end: t.end, sentence: words::brackets(&self.text[from.from..end]) })
    }
    fn done(&self) -> Res<()> { if self.ended() { Ok(()) } else { Err(self.wrong(words::extra(self.slice(self.peek())))) } }

    /// As much of the line as makes an expression.
    fn expr(&mut self) -> Res<Expr> {
        let start = self.peek();
        let text = &self.text[start.from..];
        let made = |tree| Expr { tree, line: self.n, at: start.at };
        let e = match patter::parse(text) { Ok(tree) => { let x = made(tree); self.p = self.toks.len() - 1; return Ok(x) } Err(e) => e };
        // Where the parser stopped, if what comes before is whole.
        let stop = self.toks.iter().position(|t| t.at == start.at + e.at).filter(|&i| i > self.p && e.why == Why::Unexpected);
        if let Some(i) = stop {
            if let Ok(tree) = patter::parse(&self.text[start.from..self.toks[i].from]) { let x = made(tree); self.p = i; return Ok(x) }
        }
        let near = self.toks.iter().find(|t| t.at == start.at + e.at).map_or("", |&t| self.slice(t));
        Err(Mistake { line: self.n, at: start.at + e.at, end: start.at + e.end, sentence: words::parse(&e, near) })
    }
    /// The name of something outside the script, as it is written, and where it stands.
    fn label(&mut self, sentence: &str) -> Res<(String, u32, u32)> {
        let t = self.peek();
        let s = self.slice(t);
        let name = match t.t { T::Bracket => &s[1..s.len() - 1], T::Word => s, _ => return Err(self.wrong(sentence.into())) };
        self.p += 1;
        Ok((name.to_string(), t.at, t.end))
    }
    /// A name of its own, in small letters.
    fn name(&mut self) -> Res<String> {
        let t = self.peek();
        let s = self.slice(t);
        let name = match t.t {
            T::Bracket => &s[1..s.len() - 1],
            T::Word if !names::reserved(s) && names::cell_of(s).is_none() => s,
            _ => return Err(self.wrong(words::A_NAME.into())),
        };
        self.p += 1;
        Ok(name.to_lowercase())
    }
}

fn event(l: &mut Cursor) -> Res<Event> {
    let place = |l: &mut Cursor, w: &str| {
        l.p += 1;
        l.need(w, words::EVENT)?;
        let from = l.peek();
        l.expr()?;
        l.named(from)?;
        let text = l.text[from.from..l.peek().from].trim();
        Ok(if from.t == T::Bracket && from.to - from.from == text.len() { text[1..text.len() - 1].to_string() } else { text.to_string() })
    };
    let event = match l.word().to_lowercase().as_str() {
        "click" => Event::Click(place(l, "of")?),
        "change" => Event::Change(place(l, "of")?),
        "select" => Event::Select(place(l, "of")?),
        "check" => Event::Check(place(l, "of")?),
        "reply" => Event::Reply(place(l, "from")?),
        "open" => { l.p += 1; Event::Open }
        "online" => { l.p += 1; Event::Online }
        "offline" => { l.p += 1; Event::Offline }
        _ => return Err(l.wrong(words::EVENT.into())),
    };
    l.done()?;
    Ok(event)
}

type Header = (String, Vec<(String, Option<Expr>)>);
fn header(l: &mut Cursor) -> Res<Header> {
    let t = l.peek();
    // Before a bracket even a word that looks like a cell is a function.
    let name = if t.t == T::Word && !names::reserved(l.slice(t)) { l.p += 1; l.slice(t).to_lowercase() } else { l.name()? };
    let mut inputs: Vec<(String, Option<Expr>)> = vec![];
    if !l.take_mark(T::Open) { return Err(l.wrong(words::HEADER.into())) }
    if !l.take_mark(T::Close) {
        loop {
            let input = l.name()?;
            if inputs.iter().any(|(i, _)| *i == input) { l.p -= 1; return Err(l.wrong(words::same_name(&input))) }
            let other = if l.take_mark(T::Colon) { Some(l.expr()?) } else { None };
            inputs.push((input, other));
            if l.take_mark(T::Close) { break }
            if !l.take_mark(T::Comma) { return Err(l.wrong(words::HEADER.into())) }
        }
    }
    l.done()?;
    Ok((name, inputs))
}

struct Reader<'a> { lines: &'a [Line<'a>], p: usize, depth: u32, mistakes: Vec<Mistake> }
impl<'a> Reader<'a> {
    fn next(&mut self) -> Option<Cursor<'a>> { let l = self.lines.get(self.p)?; self.p += 1; Some(Cursor::new(*l)) }
    fn note<X>(&mut self, r: Res<X>) -> Option<X> { r.map_err(|m| self.mistakes.push(m)).ok() }

    /// Statements up to a line that can't be one here, which is left for the caller.
    fn block(&mut self) -> Block {
        let mut out = vec![];
        while let Some(&line) = self.lines.get(self.p) {
            let mut l = Cursor::new(line);
            let word = l.word().to_lowercase();
            if matches!(word.as_str(), "end" | "else" | "otherwise" | "on" | "to" | "dialog") || self.mistakes.len() > ENOUGH { break }
            self.p += 1;
            if matches!(out.last(), Some(Stmt { what: What::Undo, .. })) { self.mistakes.push(Cursor::new(line).wrong(words::AFTER_UNDO.into())) }
            if let Some(what) = self.statement(&word, &mut l) { out.push(Stmt { line: l.n, what }) }
        }
        out
    }
    /// Reads on past the `end` that belongs to `word` on line `opened`.
    fn close(&mut self, opened: u32, word: &str) {
        while let Some(&line) = self.lines.get(self.p) {
            let mut l = Cursor::new(line);
            let found = l.word().to_lowercase();
            match found.as_str() {
                "end" => { self.p += 1; l.p += 1; if !l.ended() { self.mistakes.push(l.wrong(words::alone("end"))) } return }
                "else" | "otherwise" => { self.p += 1; self.mistakes.push(l.wrong(words::stray(&found))); self.block(); }
                _ => break,
            }
            if self.mistakes.len() > ENOUGH { return }
        }
        self.mistakes.push(Mistake { line: opened, at: 0, end: 0, sentence: words::no_end(word) });
    }
    fn block_to_end(&mut self, opened: u32, word: &str) -> Block { let b = self.block(); self.close(opened, word); b }
    fn dialog(&mut self, l: &mut Cursor<'a>) -> Option<Dialog> {
        let line = l.n;
        l.p += 1;
        let from = l.peek();
        let name = l.label(words::DIALOG_NAME).and_then(|n| { l.named(from)?; Ok(n.0) });
        let name = self.note(name);
        let mut d = Dialog { line, name: name.clone().unwrap_or_default(), title: None, parts: vec![], buttons: vec![], check: vec![], changes: vec![] };
        let (mut checks, before) = (false, self.mistakes.len());
        while let Some(mut l) = self.next() {
            if self.mistakes.len() > ENOUGH { return None }
            match l.word().to_lowercase().as_str() {
                "end" => {
                    l.p += 1;
                    if !l.ended() { self.mistakes.push(l.wrong(words::alone("end"))) }
                    if let Some((x, _)) = d.changes.iter().find(|(x, _)| !d.fields().any(|f| f.to_lowercase() == *x)) { let sentence = words::no_field(x); self.mistakes.push(Mistake { line, at: 0, end: 0, sentence }) }
                    if d.parts.is_empty() && self.mistakes.len() == before { self.mistakes.push(Mistake { line, at: 0, end: 0, sentence: words::NO_FIELDS.into() }) }
                    return name.map(|_| d);
                }
                "on" => {
                    l.p += 1;
                    let which = (|| {
                        if l.take("check") { l.done()?; return Ok(None) }
                        l.need("change", words::DIALOG_ON)?;
                        l.need("of", words::DIALOG_ON)?;
                        let field = l.label(words::DIALOG_ON)?.0.to_lowercase();
                        l.done()?;
                        Ok(Some(field))
                    })();
                    let twice = match &which { Ok(None) => checks, Ok(Some(f)) => d.changes.iter().any(|c| c.0 == *f), Err(_) => false };
                    if twice { self.mistakes.push(Mistake { line: l.n, at: 0, end: 0, sentence: words::TWICE.into() }) }
                    let which = self.note(which);
                    let body = self.block_to_end(l.n, "on");
                    match which { Some(None) => { checks = true; d.check = body } Some(Some(f)) => d.changes.push((f, body)), None => {} }
                }
                _ => { let r = part(&mut l, &mut d).and_then(|_| l.done()); self.note(r); }
            }
        }
        self.mistakes.push(Mistake { line, at: 0, end: 0, sentence: words::no_end("dialog") });
        None
    }
    /// The next line's first word, if it is `w`: then the line, after that word.
    fn next_is(&mut self, w: &str) -> Option<Cursor<'a>> {
        let mut l = Cursor::new(*self.lines.get(self.p)?);
        if !l.take(w) { return None }
        self.p += 1;
        Some(l)
    }

    fn statement(&mut self, word: &str, l: &mut Cursor<'a>) -> Option<What> {
        if !matches!(word, "if" | "repeat" | "try") {
            let r = simple(word, l).and_then(|w| { l.done()?; Ok(w) });
            return self.note(r);
        }
        l.p += 1;
        self.depth += 1;
        if self.depth > DEEP {
            // Everything after this would be read wrongly, so this is the last mistake.
            self.mistakes.push(l.wrong(words::MANY_DEEP.into()));
            self.p = self.lines.len();
            self.depth -= 1;
            return None;
        }
        let what = match word { "if" => self.choose(l), "repeat" => self.repeat(l), _ => self.attempt(l) };
        self.depth -= 1;
        what
    }
    fn choose(&mut self, l: &mut Cursor<'a>) -> Option<What> {
        fn test(l: &mut Cursor) -> Res<Expr> {
            let x = l.expr()?;
            l.need("then", words::THEN)?;
            if l.ended() { Ok(x) } else { Err(l.wrong(words::AFTER_THEN.into())) }
        }
        let (mut whole, mut parts, mut other) = (true, vec![], vec![]);
        let mut add = |r: &mut Self, l: &mut Cursor<'a>| {
            let x = test(l);
            let x = r.note(x);
            let b = r.block();
            match x { Some(x) => parts.push((x, b)), None => whole = false }
        };
        add(self, l);
        while let Some(mut e) = self.next_is("else") {
            if e.take("if") { add(self, &mut e); continue }
            if !e.ended() { self.mistakes.push(e.wrong(words::alone("else"))) }
            other = self.block();
            break;
        }
        self.close(l.n, "if");
        whole.then_some(What::If(parts, other))
    }
    fn repeat(&mut self, l: &mut Cursor<'a>) -> Option<What> {
        enum Head { Each(String, Expr), While(Expr), Times(Expr) }
        fn head(l: &mut Cursor) -> Res<Head> {
            // `for`, `while` and `times` may be names, as in `repeat times times`.
            let next = |l: &Cursor, w: &str| { let t = l.toks[(l.p + 1).min(l.toks.len() - 1)]; t.t == T::Word && l.slice(t).eq_ignore_ascii_case(w) };
            if l.is("for") && next(l, "each") {
                l.p += 2;
                let name = l.name()?;
                l.need("in", words::IN)?;
                return Ok(Head::Each(name, l.expr()?));
            }
            if l.is("while") && !next(l, "times") { l.p += 1; return Ok(Head::While(l.expr()?)) }
            if l.ended() { return Err(l.wrong(words::TIMES.into())) }
            let n = l.expr()?;
            l.need("times", words::TIMES)?;
            Ok(Head::Times(n))
        }
        let h = head(l).and_then(|h| { l.done()?; Ok(h) });
        let h = self.note(h);
        let body = self.block_to_end(l.n, "repeat");
        Some(match h? { Head::Each(x, y) => What::Each(x, y, body), Head::While(x) => What::While(x, body), Head::Times(n) => What::Times(n, body) })
    }
    fn attempt(&mut self, l: &mut Cursor<'a>) -> Option<What> {
        if !l.ended() { self.mistakes.push(l.wrong(words::alone("try"))) }
        let body = self.block();
        let Some(o) = self.next_is("otherwise") else {
            if self.lines.get(self.p).is_some_and(|&x| Cursor::new(x).is("end")) { self.mistakes.push(Mistake { line: l.n, at: 0, end: 0, sentence: words::NO_OTHERWISE.into() }) }
            self.close(l.n, "try");
            return None;
        };
        if !o.ended() { self.mistakes.push(o.wrong(words::alone("otherwise"))) }
        Some(What::Try(body, self.block_to_end(l.n, "try")))
    }
}

/// A statement that fits on its line.
fn simple(word: &str, l: &mut Cursor) -> Res<What> {
    let first = l.peek();
    l.p += 1;
    Ok(match word {
        "set" => {
            let place = l.expr()?;
            l.need("to", words::SET_TO)?;
            What::Set(place, l.expr()?)
        }
        "stop" => if l.take("repeating") { What::Leave } else { What::Stop },
        "give" => What::Give(l.expr()?),
        "tell" => { let text = l.expr()?; What::Tell { text, quietly: l.take("quietly") } }
        "wait" => {
            let n = l.expr()?;
            if !l.take("seconds") { l.need("second", words::SECONDS)?; }
            What::Wait(n)
        }
        "ask" => ask(l)?,
        "do" => {
            if l.peek().t == T::Text { return Err(l.wrong(words::later("do \"…\""))) }
            let call = l.expr()?;
            if !matches!(call.tree.nodes.last().map(|n| &n.kind), Some(patter::Kind::Call(..))) { return Err(Mistake { line: l.n, at: call.at, end: l.peek().at, sentence: words::DO_WHAT.into() }) }
            What::Do(call)
        }
        "add" => { let x = l.expr()?; l.need("to", words::ADD_TO)?; What::Add(x, l.expr()?) }
        "remove" => { let x = l.expr()?; l.need("from", words::REMOVE_FROM)?; What::Remove(x, l.expr()?) }
        "insert" => {
            l.need("row", words::INSERT_ROW)?;
            l.need("in", words::INSERT_ROW)?;
            let (sheet, at, end) = l.label(words::INSERT_ROW)?;
            l.need("with", words::INSERT_ROW)?;
            What::Insert { sheet, at, end, with: fields(l)? }
        }
        "delete" => What::Delete(l.expr()?),
        "sort" => {
            let (sheet, at, _) = l.label(words::SORT_BY)?;
            l.need("by", words::SORT_BY)?;
            let (mut by, _, end) = l.label(words::SORT_BY)?;
            // `Orders.total` says the same as `total`.
            if l.take_mark(T::Dot) { if by.to_lowercase() != sheet.to_lowercase() { return Err(l.wrong(words::SORT_BY.into())) } by = l.label(words::SORT_BY)?.0 }
            What::Sort { sheet, by, at, end, down: l.take("down") }
        }
        "go" => { l.need("to", words::GO_WHERE)?; What::Go(l.expr()?) }
        "progress" => { let x = l.expr()?; l.need("of", words::PROGRESS_OF)?; What::Progress(x, l.expr()?) }
        "call" => call(l)?,
        "undo" => What::Undo,
        "submit" => { let x = l.expr()?; l.need("to", words::SUBMIT_TO)?; What::Submit(x, Some(service(l)?)) }
        "check" => What::Submit(l.expr()?, None),
        "mark" => { let x = l.expr()?; l.need("with", words::MARK_WITH)?; What::Mark(x, l.expr()?) }
        "open" => {
            let (name, at, end) = l.label(words::OPEN_WHAT)?;
            let with = if l.take("with") { fields(l)? } else { vec![] };
            What::Open { name, at, end, with, into: if l.take("into") { Some(l.expr()?) } else { None } }
        }
        _ => {
            let equals = l.peek().t == T::Equals && first.t == T::Word;
            l.p -= 1;
            let s = l.slice(first);
            return Err(l.wrong(if equals { words::use_set(s) } else { words::unknown_word(&s.chars().take(40).collect::<String>()) }));
        }
    })
}
/// `item: "Tea", quantity: 2`
fn fields(l: &mut Cursor) -> Res<Vec<(String, Expr)>> {
    let mut out: Vec<(String, Expr)> = vec![];
    loop {
        let (name, ..) = l.label(words::WITH)?;
        if out.iter().any(|(n, _)| n.to_lowercase() == name.to_lowercase()) { l.p -= 1; return Err(l.wrong(words::same_name(&name))) }
        if !l.take_mark(T::Colon) { return Err(l.wrong(words::WITH.into())) }
        out.push((name, l.expr()?));
        if !l.take_mark(T::Comma) { return Ok(out) }
    }
}
/// `orders.new`
fn service(l: &mut Cursor) -> Res<String> {
    let mut name = l.label(words::CALL_WHAT)?.0;
    while l.take_mark(T::Dot) { name = format!("{name}.{}", l.label(words::CALL_WHAT)?.0) }
    Ok(name)
}
fn call(l: &mut Cursor) -> Res<What> {
    let to = if l.peek().t == T::Text { Err(l.expr()?) } else { Ok(service(l)?) };
    let (mut using, mut with, mut within, mut into) = (None, None, None, None);
    loop {
        let twice = l.wrong(words::TWICE.into());
        if l.take("using") {
            let t = l.peek();
            let way = quoted(l.slice(t)).map(|(_, s)| s.to_uppercase()).filter(|s| t.t == T::Text && matches!(s.as_str(), "GET" | "POST" | "PUT" | "PATCH" | "DELETE"));
            let Some(way) = way else { return Err(l.wrong(words::USING.into())) };
            l.p += 1;
            if using.replace(way).is_some() { return Err(twice) }
        } else if l.take("with") { if with.replace(fields(l)?).is_some() { return Err(twice) } }
        else if l.take("within") {
            if within.replace(l.expr()?).is_some() { return Err(twice) }
            if !l.take("seconds") { l.need("second", words::WITHIN)?; }
        } else if l.take("into") { if into.replace(l.expr()?).is_some() { return Err(twice) } }
        else { break }
    }
    Ok(What::Call { to, using, with: with.unwrap_or_default(), within, into })
}
/// `title …`, `text …`, `field …` or `buttons …`
fn part(l: &mut Cursor, d: &mut Dialog) -> Res<()> {
    let twice = l.wrong(words::TWICE.into());
    if l.take("title") { return if d.title.replace(l.expr()?).is_some() { Err(twice) } else { Ok(()) } }
    if l.take("text") {
        let what = Shows::Text(l.expr()?);
        let when = if l.take("when") { Some(l.expr()?) } else { None };
        d.parts.push(Part { line: l.n, what, when });
        return Ok(());
    }
    if l.take("buttons") {
        if !d.buttons.is_empty() { return Err(twice) }
        loop {
            let t = l.peek();
            let Some((_, s)) = quoted(l.slice(t)).filter(|_| t.t == T::Text) else { return Err(l.wrong(words::BUTTONS.into())) };
            if s.trim().is_empty() || d.buttons.iter().any(|b| b.to_lowercase() == s.to_lowercase()) { return Err(l.wrong(words::BUTTONS.into())) }
            d.buttons.push(s);
            l.p += 1;
            if !l.take_mark(T::Comma) { return Ok(()) }
        }
    }
    l.need("field", words::DIALOG_LINE)?;
    let again = l.peek();
    let name = l.label(words::A_NAME)?.0;
    if name.eq_ignore_ascii_case("button") { return Err(Mistake { line: l.n, at: again.at, end: again.end, sentence: words::BUTTON_FIELD.into() }) }
    if d.fields().any(|f| f.to_lowercase() == name.to_lowercase()) { return Err(Mistake { line: l.n, at: again.at, end: again.end, sentence: words::same_name(&name) }) }
    let label = l.expr()?;
    let (mut kind, mut several, mut needed, mut from, mut start, mut when) = (None, false, false, None, None, None);
    loop {
        let twice = l.wrong(words::TWICE.into());
        if l.take("as") {
            if l.take("several") { if several { return Err(twice) } several = true; continue }
            if kind.replace(kind_of(l)?).is_some() { return Err(twice) }
        } else if l.take("needed") { if needed { return Err(twice) } needed = true }
        else if l.take("from") { if from.replace(l.expr()?).is_some() { return Err(twice) } }
        else if l.take("start") { if start.replace(l.expr()?).is_some() { return Err(twice) } }
        else if l.take("when") { if when.replace(l.expr()?).is_some() { return Err(twice) } }
        else { break }
    }
    if several && from.is_none() { return Err(l.wrong(words::SEVERAL.into())) }
    d.parts.push(Part { line: l.n, what: Shows::Field { name, label, kind: kind.unwrap_or(Kind::Text), several, needed, from, start }, when });
    Ok(())
}
fn kind_of(l: &mut Cursor) -> Res<Kind> {
    Ok(if l.take("text") { Kind::Text } else if l.take("number") { Kind::Number } else if l.take("date") { Kind::Date }
        else if l.take("long") { l.need("text", words::KIND)?; Kind::LongText } else if l.take("yes") { l.need("no", words::KIND)?; Kind::YesNo }
        else { return Err(l.wrong(words::KIND.into())) })
}
fn ask(l: &mut Cursor) -> Res<What> {
    let text = l.expr()?;
    let (mut kind, mut several, mut from, mut start) = (None, false, None, None);
    loop {
        let twice = l.wrong(words::TWICE.into());
        if l.take("as") {
            if l.take("several") { if several { return Err(twice) } several = true; continue }
            if kind.is_some() { return Err(twice) }
            kind = Some(kind_of(l)?);
        } else if l.take("from") { if from.replace(l.expr()?).is_some() { return Err(twice) } }
        else if l.take("start") { if start.replace(l.expr()?).is_some() { return Err(twice) } }
        else { break }
    }
    if several && from.is_none() { return Err(l.wrong(words::SEVERAL.into())) }
    l.need("into", words::INTO)?;
    Ok(What::Ask { text, kind, several, from, start, into: l.expr()? })
}
