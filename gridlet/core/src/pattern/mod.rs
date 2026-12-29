//! Text patterns, for checks on columns. C1 section 5 promises the syntax of Rust's `regex` crate, all of it, and
//! tests/pattern.rs holds this against that crate. The crate itself is made for speed on long texts, and is several times
//! the size of the rest of what reads a sheet. A cell is short, so here a pattern is only a list of steps, and all places
//! in it that a text can have reached are followed at once: slow patterns don't exist.
//!
//! Only whether a text matches is ever asked, not where. So groups needn't be remembered, and `??` is the same as `?`.
pub mod unicode;

use std::rc::Rc;
use unicode::{both, folded, has, not, of, property, Set};

/// How deep a pattern may be nested, as in the crate.
const DEEP: u32 = 250;
/// The crate turns down patterns that take more than 10 MB. This is about what it would count for the same pattern.
const ROOM: u64 = 10 << 20;

#[derive(Clone)]
enum Step {
    Char(u32), Any(Rc<Set>), Look(Look),
    /// On with the next step, and also so many steps from here.
    Fork(i32),
    Jump(i32),
}
#[derive(Clone, Copy, PartialEq)]
enum Look { Start, End, StartLine, EndLine, StartCrlf, EndCrlf, Word(Edge, bool) }
#[derive(Clone, Copy, PartialEq)]
enum Edge { Either, Neither, Start, End, StartHalf, EndHalf }

/// A piece of a pattern: its steps, how deep it is nested, and the bytes the crate would need for it.
#[derive(Default)]
struct Piece { steps: Vec<Step>, deep: u32, room: u64, kind: Kind }
#[derive(Default, PartialEq)]
enum Kind { #[default] Thing, /** `(?i)` and such, which can't be repeated. */ Flags }

#[derive(Clone, Copy)]
struct Flags { fold: bool, lines: bool, dot_all: bool, unicode: bool, crlf: bool, spaced: bool }
struct Reader<'a> { text: &'a str, at: usize, flags: Flags, names: Vec<&'a str> }
/// What an escape can stand for.
enum Escape { Char { c: u32, /** Written as `\xFF`. */ byte: bool }, Set(Set), Look(Look) }

pub struct Pattern { steps: Vec<Step>, word: Set }
impl Pattern {
    /// None if it isn't valid.
    pub fn new(text: &str) -> Option<Pattern> {
        let flags = Flags { fold: false, lines: false, dot_all: false, unicode: true, crlf: false, spaced: false };
        let mut r = Reader { text, at: 0, flags, names: vec![] };
        let p = r.either(0)?;
        if r.at < text.len() || p.deep > DEEP || p.room > ROOM { return None }
        let word = if p.steps.iter().any(|s| matches!(s, Step::Look(Look::Word(_, true)))) { word_set() } else { vec![] };
        Some(Pattern { steps: p.steps, word })
    }
    /// Whether it matches anywhere in the text.
    pub fn is_match(&self, text: &str) -> bool {
        let text: Vec<u32> = text.chars().map(u32::from).collect();
        // Steps to go on from at this place, and the last place where each was looked at.
        let (mut due, mut seen) = (vec![], vec![usize::MAX; self.steps.len()]);
        for p in 0..=text.len() {
            let (before, here) = (p.checked_sub(1).map(|i| text[i]), text.get(p).copied());
            let mut after = vec![];
            due.push(0);
            while let Some(i) = due.pop() {
                let Some(step) = self.steps.get(i) else { return true };
                if std::mem::replace(&mut seen[i], p) == p { continue }
                match step {
                    Step::Char(c) => if here == Some(*c) { after.push(i + 1) },
                    Step::Any(s) => if here.is_some_and(|c| has(s, c)) { after.push(i + 1) },
                    Step::Look(l) => if self.holds(*l, before, here) { due.push(i + 1) },
                    Step::Fork(n) => due.extend([i + 1, i.wrapping_add_signed(*n as isize)]),
                    Step::Jump(n) => due.push(i.wrapping_add_signed(*n as isize)),
                }
            }
            due = after;
        }
        false
    }
    fn holds(&self, l: Look, before: Option<u32>, after: Option<u32>) -> bool {
        const LF: Option<u32> = Some(10);
        const CR: Option<u32> = Some(13);
        match l {
            Look::Start => before.is_none(),
            Look::End => after.is_none(),
            Look::StartLine => before.is_none() || before == LF,
            Look::EndLine => after.is_none() || after == LF,
            Look::StartCrlf => before.is_none() || before == LF || before == CR && after != LF,
            Look::EndCrlf => after.is_none() || after == CR || after == LF && before != CR,
            Look::Word(edge, unicode) => {
                let word = |c: Option<u32>| c.is_some_and(|c| if unicode { has(&self.word, c) } else { c < 128 && (c as u8 == b'_' || (c as u8).is_ascii_alphanumeric()) });
                let (a, b) = (word(before), word(after));
                match edge { Edge::Either => a != b, Edge::Neither => a == b, Edge::Start => !a && b, Edge::End => a && !b, Edge::StartHalf => !a, Edge::EndHalf => !b }
            }
        }
    }
}

/// `\w`, which Unicode puts together from others.
fn word_set() -> Set {
    ["alphabetic", "joincontrol", "nd", "m", "pc"].iter().filter_map(|n| property(None, n)).fold(vec![], |a, b| both(&a, &b, |a, b| a || b))
}
/// Those of these characters that are ASCII.
fn ascii(s: &Set) -> Set { both(s, &[0, 128], |a, b| a && b) }

impl Piece {
    fn new(step: Step, room: u64) -> Piece { Piece { steps: vec![step], room, ..Piece::default() } }
    fn set(s: Set, deep: u32) -> Piece { let room = room(&s); Piece { deep, ..Piece::new(Step::Any(Rc::new(s)), room) } }
    fn in_a_row(mut list: Vec<Piece>) -> Piece {
        if list.len() == 1 { return list.pop().unwrap_or_default() }
        let mut out = Piece::default();
        for p in list { out.deep = out.deep.max(p.deep + 1); out.room += p.room; out.steps.extend(p.steps) }
        out
    }
    fn one_of(list: Vec<Piece>) -> Piece {
        let mut out = Piece { room: 32 + 35 * list.len() as u64, ..Piece::default() };
        // Steps after the one at hand. The last has nothing around it.
        let mut left = list.iter().map(|p| p.steps.len() + 2).sum::<usize>() - 2;
        for p in list {
            // Past this one to the next, and from its end past all.
            out.deep = out.deep.max(p.deep + 1);
            out.room += p.room;
            let n = p.steps.len();
            if left == n { out.steps.extend(p.steps); break }
            left -= n + 2;
            out.steps.push(Step::Fork(n as i32 + 2));
            out.steps.extend(p.steps);
            out.steps.push(Step::Jump(left as i32 + 1));
        }
        out
    }
    fn repeated(self, mut min: u32, mut max: Option<u32>) -> Option<Piece> {
        // What takes up no text is the same however often.
        if !self.steps.iter().any(|s| matches!(s, Step::Char(_) | Step::Any(_))) { (min, max) = (min.min(1), Some(max.map_or(1, |n| n.min(1)))) }
        let times = max.unwrap_or(min).max(min).max(1);
        let mut out = Piece { deep: self.deep + 1, room: (self.room + if max == Some(min) { 0 } else { 40 }).saturating_mul(u64::from(times)), ..Piece::default() };
        if max == Some(0) { return Some(Piece { deep: out.deep, ..Piece::default() }) }
        if out.room > ROOM { return None }
        let n = self.steps.len();
        for _ in 0..min { out.steps.extend_from_slice(&self.steps) }
        match max {
            // Once more, as often as wanted: back from the end of the last.
            None if min > 0 => out.steps.push(Step::Fork(-(n as i32))),
            None => { out.steps.push(Step::Fork(n as i32 + 2)); out.steps.extend(self.steps); out.steps.push(Step::Jump(-(n as i32) - 1)) }
            Some(max) => for left in (1..=max - min).rev() {
                out.steps.push(Step::Fork(left as i32 * (n as i32 + 1)));
                out.steps.extend_from_slice(&self.steps);
            }
        }
        Some(out)
    }
}
/// About what the crate needs for a set, as it works on bytes.
fn room(s: &Set) -> u64 { 48 + s.chunks(2).map(|r| if r[1] - r[0] > 0x1_0000 { 340 } else if r[1] <= 128 { 16 } else { 27 }).sum::<u64>() }

impl<'a> Reader<'a> {
    fn peek(&self) -> Option<char> { self.text[self.at..].chars().next() }
    fn bump(&mut self) { self.at += self.peek().map_or(0, char::len_utf8) }
    fn eat(&mut self, s: &str) -> bool { let yes = self.text[self.at..].starts_with(s); if yes { self.at += s.len() } yes }
    fn second(&self) -> Option<char> { self.text[self.at..].chars().nth(1) }
    /// Over what `(?x)` ignores.
    fn space(&mut self) {
        while let (true, Some(c)) = (self.flags.spaced, self.peek()) {
            if c.is_whitespace() { self.bump() }
            else if c == '#' { while let Some(c) = self.peek() { self.bump(); if c == '\n' { break } } }
            else { break }
        }
    }
    fn step(&mut self) { self.bump(); self.space() }
    /// What comes after this one and space. As the crate has it: a comment there ends at its first word.
    fn second_after_space(&self) -> Option<char> {
        if !self.flags.spaced { return self.second() }
        let mut comment = false;
        self.text[self.at..].chars().skip(1).find(|&c| {
            if c.is_whitespace() { return false }
            if !comment && c == '#' { comment = true; return false }
            true
        })
    }

    /// Up to the end or a `)` that isn't its own.
    fn either(&mut self, nest: u32) -> Option<Piece> {
        if nest > DEEP { return None }
        let (mut list, mut row): (Vec<Piece>, Vec<Piece>) = (vec![], vec![]);
        loop {
            self.space();
            let piece = match self.peek() {
                None | Some(')') => break,
                Some('|') => { self.bump(); list.push(Piece::in_a_row(std::mem::take(&mut row))); continue }
                Some('(') => self.group(nest)?,
                Some('[') => { let (s, deep) = self.class(0)?; Piece::set(s, deep) }
                Some(c @ ('?' | '*' | '+')) => {
                    self.bump();
                    self.eat("?");
                    self.repeat(&mut row, u32::from(c == '+'), (c == '?').then_some(1))?
                }
                Some('{') => { let (min, max) = self.count()?; self.repeat(&mut row, min, max)? }
                Some('.') => { self.bump(); self.dot()? }
                Some('^') => { self.bump(); self.look(if !self.flags.lines { Look::Start } else if self.flags.crlf { Look::StartCrlf } else { Look::StartLine }) }
                Some('$') => { self.bump(); self.look(if !self.flags.lines { Look::End } else if self.flags.crlf { Look::EndCrlf } else { Look::EndLine }) }
                Some('\\') => match self.escape()? { Escape::Char { c, byte } => self.char(c, byte)?, Escape::Set(s) => Piece::set(s, 0), Escape::Look(l) => self.look(l) },
                Some(c) => { self.bump(); self.char(c.into(), false)? }
            };
            row.push(piece);
        }
        let last = Piece::in_a_row(row);
        if list.is_empty() { return Some(last) }
        list.push(last);
        Some(Piece::one_of(list))
    }
    fn repeat(&self, row: &mut Vec<Piece>, min: u32, max: Option<u32>) -> Option<Piece> { row.pop().filter(|p| p.kind == Kind::Thing)?.repeated(min, max) }
    fn look(&self, l: Look) -> Piece { Piece::new(Step::Look(l), 32) }
    fn dot(&self) -> Option<Piece> {
        if !self.flags.unicode { return None }
        let but = if self.flags.dot_all { vec![] } else if self.flags.crlf { vec![10, 11, 13, 14] } else { vec![10, 11] };
        Some(Piece::set(not(&but), 0))
    }
    fn char(&self, c: u32, byte: bool) -> Option<Piece> {
        // Half of a character can't be in any text.
        if byte && c > 127 && !self.flags.unicode { return None }
        if self.flags.fold && (self.flags.unicode || c < 128) {
            let s = self.fold(vec![c, c + 1]);
            if s != [c, c + 1] { return Some(Piece::set(s, 0)) }
        }
        Some(Piece::new(Step::Char(c), 32 * char::from_u32(c)?.len_utf8() as u64))
    }
    fn fold(&self, s: Set) -> Set { if !self.flags.fold { s } else if self.flags.unicode { folded(&s) } else { ascii(&folded(&s)) } }
    /// Without `unicode`, a set may hold nothing but ASCII, so none can be turned around.
    fn turned(&self, s: Set, no: bool) -> Option<Set> { if !no { Some(s) } else if self.flags.unicode { Some(not(&s)) } else { None } }

    fn group(&mut self, nest: u32) -> Option<Piece> {
        let before = self.flags;
        self.step();
        if ["?=", "?!", "?<=", "?<!"].iter().any(|s| self.eat(s)) { return None }
        let mut room = 64;
        if self.eat("?P<") || self.eat("?<") {
            let from = self.at;
            while let Some(c) = self.peek().filter(|&c| c != '>') {
                if !(c == '_' || c.is_alphabetic() || self.at > from && (matches!(c, '.' | '[' | ']') || c.is_alphanumeric())) { return None }
                self.bump();
            }
            let name = &self.text[from..self.at];
            if !self.eat(">") || name.is_empty() || self.names.contains(&name) { return None }
            self.names.push(name);
        } else if self.eat("?") {
            if self.set_flags()? { return Some(Piece { kind: Kind::Flags, ..Piece::default() }) }
            room = 0;
        }
        let mut p = self.either(nest + 1)?;
        if !self.eat(")") { return None }
        self.flags = before;
        (p.deep, p.room, p.kind) = (p.deep + 1, p.room + room, Kind::Thing);
        Some(p)
    }
    /// After `(?`. True if that is all there is in these brackets.
    fn set_flags(&mut self) -> Option<bool> {
        let (mut seen, mut on, mut last) = (String::new(), true, ' ');
        loop {
            let c = self.peek()?;
            self.bump();
            match c {
                ':' | ')' => { if last == '-' || c == ')' && seen.is_empty() { return None } return Some(c == ')') }
                _ if seen.contains(c) => return None,
                '-' => on = false,
                'i' => self.flags.fold = on,
                'm' => self.flags.lines = on,
                's' => self.flags.dot_all = on,
                'u' => self.flags.unicode = on,
                'R' => self.flags.crlf = on,
                'x' => self.flags.spaced = on,
                'U' => {}
                _ => return None,
            }
            seen.push(c);
            last = c;
        }
    }
    /// `{2}`, `{2,}` or `{2,5}`.
    fn count(&mut self) -> Option<(u32, Option<u32>)> {
        self.step();
        let min = self.decimal()?;
        let mut max = Some(min);
        if self.peek() == Some(',') { self.step(); max = if self.peek() == Some('}') { None } else { Some(self.decimal()?) } }
        if self.peek() != Some('}') { return None }
        self.step();
        self.eat("?");
        max.is_none_or(|m| min <= m).then_some((min, max))
    }
    fn decimal(&mut self) -> Option<u32> {
        while self.peek().is_some_and(char::is_whitespace) { self.bump() }
        let mut n = None;
        while let Some(d) = self.peek().and_then(|c| c.to_digit(10)) { n = Some(n.unwrap_or(0u32).checked_mul(10)?.checked_add(d)?); self.step() }
        while self.peek().is_some_and(char::is_whitespace) { self.step() }
        n
    }
    fn escape(&mut self) -> Option<Escape> {
        self.bump();
        let c = self.peek()?;
        let char = |c: u8| Some(Escape::Char { c: c.into(), byte: false });
        match c {
            'x' | 'u' | 'U' => return self.hex(c),
            'p' | 'P' => return self.property(c == 'P').map(Escape::Set),
            'd' | 's' | 'w' | 'D' | 'S' | 'W' => {
                self.bump();
                let s = match (c.to_ascii_lowercase(), self.flags.unicode) {
                    ('d', true) => property(None, "nd")?, ('s', true) => property(None, "whitespace")?, (_, true) => word_set(),
                    ('d', _) => named("digit")?, ('s', _) => named("space")?, _ => named("word")?,
                };
                return self.turned(s, c.is_ascii_uppercase()).map(Escape::Set);
            }
            _ => self.bump(),
        }
        let edge = |e| Some(Escape::Look(Look::Word(e, self.flags.unicode)));
        match c {
            '<' => edge(Edge::Start),
            '>' => edge(Edge::End),
            'A' => Some(Escape::Look(Look::Start)),
            'z' => Some(Escape::Look(Look::End)),
            'B' => edge(Edge::Neither),
            'b' => { let e = self.edge()?; Some(Escape::Look(Look::Word(e, self.flags.unicode))) }
            'a' => char(7), 'f' => char(12), 't' => char(9), 'n' => char(10), 'r' => char(13), 'v' => char(11),
            _ => if c.is_ascii() && !c.is_ascii_alphanumeric() { char(c as u8) } else { None },
        }
    }
    /// After `\b`: perhaps `{start}` and the like.
    fn edge(&mut self) -> Option<Edge> {
        let from = self.at;
        if self.peek() != Some('{') { return Some(Edge::Either) }
        self.step();
        let good = |c: &char| c.is_ascii_alphabetic() || *c == '-';
        // Otherwise it says how often.
        if !good(&self.peek()?) { self.at = from; return Some(Edge::Either) }
        let mut word = String::new();
        while let Some(c) = self.peek().filter(good) { word.push(c); self.step() }
        if !self.eat("}") { return None }
        Some(match word.as_str() { "start" => Edge::Start, "end" => Edge::End, "start-half" => Edge::StartHalf, "end-half" => Edge::EndHalf, _ => return None })
    }
    fn hex(&mut self, kind: char) -> Option<Escape> {
        self.step();
        let mut n = 0u32;
        let brace = self.peek()? == '{';
        if brace {
            let mut some = false;
            loop {
                self.step();
                let c = self.peek()?;
                if c == '}' { break }
                // A number may begin with any number of zeros.
                n = n.checked_mul(16)?.checked_add(c.to_digit(16)?)?;
                some = true;
            }
            self.step();
            if !some { return None }
        } else {
            for _ in 0..match kind { 'x' => 2, 'u' => 4, _ => 8 } { n = n << 4 | self.peek()?.to_digit(16)?; self.step() }
        }
        char::from_u32(n).map(|c| Escape::Char { c: c.into(), byte: kind == 'x' && !brace })
    }
    /// `\pL`, `\p{Greek}`, `\p{sc=Greek}`.
    fn property(&mut self, mut no: bool) -> Option<Set> {
        self.step();
        let mut name = String::new();
        if self.peek()? == '{' {
            loop { self.step(); let c = self.peek()?; if c == '}' { break } name.push(c) }
            self.bump();
        } else {
            name.push(self.peek().filter(|&c| c != '\\')?);
            self.step();
        }
        if !self.flags.unicode { return None }
        let parts = match name.split_once("!=") { Some(p) => { no = !no; Some(p) } None => name.split_once(':').or_else(|| name.split_once('=')) };
        let s = match parts { Some((name, value)) => property(Some(name), value)?, None => property(None, &name)? };
        self.turned(self.fold(s), no)
    }

    /// A set in brackets, and how deep it is nested.
    fn class(&mut self, nest: u32) -> Option<(Set, u32)> {
        if nest > DEEP { return None }
        self.step();
        let no = self.peek()? == '^';
        if no { self.step() }
        // The part since the last `&&` and such: characters, how many things there are, and how deep the deepest.
        let (mut pairs, mut count, mut deep) = (vec![], 0, 0);
        while self.peek()? == '-' { pairs.push((45, 45)); count += 1; self.step() }
        if count == 0 && self.peek()? == ']' { pairs.push((93, 93)); count = 1; self.step() }
        // What is before that, and what to do with both.
        let mut left: Option<(char, Set, u32)> = None;
        loop {
            self.space();
            let c = self.peek()?;
            if c == '[' {
                let (s, d) = match self.named_class() { Some(s) => (s?, 0), None => self.class(nest + 1)? };
                pairs.extend(s.chunks(2).map(|r| (r[0], r[1] - 1)));
                (count, deep) = (count + 1, deep.max(d));
                continue;
            }
            let op = matches!(c, '&' | '-' | '~') && self.second() == Some(c);
            if c == ']' || op {
                let (mut s, mut d) = (of(std::mem::take(&mut pairs)), if count > 1 { deep + 1 } else { deep });
                if let Some((op, l, was)) = left {
                    let (l, r) = (self.fold(l), self.fold(s));
                    s = both(&l, &r, |a, b| match op { '&' => a && b, '-' => a && !b, _ => a != b });
                    d = d.max(was) + 1;
                }
                self.bump();
                if op { self.bump(); (count, deep) = (0, 0); left = Some((c, s, d)); continue }
                let s = self.fold(s);
                return Some((self.turned(s, no)?, d + 1));
            }
            count += 1;
            let first = match self.class_item()? { Ok(c) => c, Err(s) => { pairs.extend(s.chunks(2).map(|r| (r[0], r[1] - 1))); self.space(); if self.peek()? == '-' && !matches!(self.second_after_space(), Some(']' | '-')) { return None } continue } };
            self.space();
            let mut last = first;
            if self.peek()? == '-' && !matches!(self.second_after_space(), Some(']' | '-')) { self.step(); self.peek()?; last = self.class_item()?.ok()? }
            if first > last { return None }
            pairs.push((first, last));
        }
    }
    /// One character of a set, or a set of its own.
    fn class_item(&mut self) -> Option<Result<u32, Set>> {
        let c = match self.peek()? {
            '\\' => match self.escape()? { Escape::Char { c, .. } => c, Escape::Set(s) => return Some(Err(s)), Escape::Look(_) => return None },
            c => { self.bump(); c.into() }
        };
        (self.flags.unicode || c < 128).then_some(Ok(c))
    }
    /// `[:alpha:]`. None if it isn't one, and then it is a set like any other.
    fn named_class(&mut self) -> Option<Option<Set>> {
        let rest = self.text[self.at..].strip_prefix("[:")?;
        let (name, no) = match rest.strip_prefix('^') { Some(r) => (r, true), None => (rest, false) };
        let name = &name[..name.find(':')?];
        let end = self.at + 2 + usize::from(no) + name.len();
        if !self.text[end..].starts_with(":]") { return None }
        let s = named(name)?;
        self.at = end + 2;
        Some(self.turned(self.fold(s), no))
    }
}
fn named(name: &str) -> Option<Set> {
    let pairs: &[u8] = match name {
        "alnum" => b"09AZaz", "alpha" => b"AZaz", "ascii" => b"\x00\x7F", "blank" => b"\t\t  ", "cntrl" => b"\x00\x1F\x7F\x7F", "digit" => b"09", "graph" => b"!~",
        "lower" => b"az", "print" => b" ~", "punct" => b"!/:@[`{~", "space" => b"\t\r  ", "upper" => b"AZ", "word" => b"09AZ__az", "xdigit" => b"09AFaf", _ => return None,
    };
    Some(of(pairs.chunks(2).map(|p| (p[0].into(), p[1].into())).collect()))
}
