//! Cuts a formula into tokens. Never fails: what can't be read becomes a `Bad` token, so that the parser can report
//! whichever error is furthest left.
use super::{names, Why};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum T {
    Number(f64), Text, Quoted, Bracket, Word, Dollar, Gone,
    Plus, Minus, Star, Slash, Caret, Amp, Equals, Differs, Less, More, AtMost, AtLeast, Percent,
    Open, Close, Comma, Dot, Bang, Colon,
    Bad(Why), End,
}

#[derive(Clone, Copy, Debug)]
pub struct Tok {
    pub t: T,
    /// Offsets in UTF-16 units, and in bytes.
    pub at: u32, pub end: u32, pub from: usize, pub to: usize,
    /// Whether space comes before it.
    pub space: bool,
}

const DOUBLE: [char; 2] = ['\u{201c}', '\u{201d}'];
const SINGLE: [char; 2] = ['\u{2018}', '\u{2019}'];

/// Length in bytes of the quoted run at the start of `s`, and what it says. A quote is written twice to mean itself.
pub fn quoted(s: &str) -> Option<(usize, String)> {
    let mut chars = s.char_indices().peekable();
    let (_, open) = chars.next()?;
    let (straight, curly) = if open == '"' || DOUBLE.contains(&open) { ('"', DOUBLE) } else { ('\'', SINGLE) };
    // Straight quotes close only straight ones, and curly only curly, so the other kind is an ordinary letter inside.
    let closes = |c: char| if open == straight { c == straight } else { curly.contains(&c) };
    let mut value = String::new();
    while let Some((i, c)) = chars.next() {
        if !closes(c) { value.push(c); }
        else if chars.peek().is_some_and(|&(_, d)| closes(d)) { chars.next(); value.push(straight); }
        else { return Some((i + c.len_utf8(), value)); }
    }
    None
}

fn run(s: &str, f: impl Fn(char) -> bool) -> usize { s.find(|c| !f(c)).unwrap_or(s.len()) }
fn digits(s: &str) -> usize { run(s, |c| c.is_ascii_digit()) }
fn ends_word(s: &str) -> bool { !s.starts_with(|c| names::word_char(c) || c == '$') }

/// `$A`, `$A1`, `$A$1` or `$1`.
fn dollar_length(s: &str) -> Option<usize> {
    let rest = s.strip_prefix('$')?;
    let letters = run(rest, |c| c.is_ascii_alphabetic());
    let mut n = 1 + letters;
    if letters == 0 {
        let d = digits(rest);
        if d == 0 { return None; }
        n += d;
    } else {
        if letters > 3 { return None; }
        let tail = &s[n..];
        let skip = usize::from(tail.starts_with('$'));
        let d = digits(&tail[skip..]);
        if d > 0 { n += skip + d; }
    }
    ends_word(&s[n..]).then_some(n)
}

fn number(s: &str, after_colon: bool) -> (usize, T) {
    let mut n = digits(s);
    if s[n..].starts_with('.') {
        let after = &s[n + 1..];
        // In `1:3.x` the dot belongs to what follows the rows, not to the 3.
        let exponent = after.strip_prefix(['e', 'E']).is_some_and(|x| x.starts_with(|c: char| c == '+' || c == '-' || c.is_ascii_digit()));
        if !(after_colon && !exponent && after.starts_with(|c| c == '[' || names::word_start(c))) { n += 1 + digits(after); }
    }
    if s[n..].starts_with(['e', 'E']) {
        let sign = usize::from(s[n + 1..].starts_with(['+', '-']));
        let d = digits(&s[n + 1 + sign..]);
        if d > 0 { n += 1 + sign + d; }
    }
    let value = crate::num::parse(&s.as_bytes()[..n]).unwrap_or(f64::INFINITY);
    (n, if value.is_finite() { T::Number(value) } else { T::Bad(Why::TooBig) })
}

fn next(s: &str, prev: Option<&Tok>, space: bool) -> (usize, T) {
    let c = s.chars().next().unwrap_or(' ');
    let two = |t: T| (2, t);
    let one = |t: T| (1, t);
    let adjacent = |f: fn(T) -> bool| prev.is_some_and(|p| !space && f(p.t));
    match c {
        '"' | '\'' | '\u{201c}' | '\u{201d}' | '\u{2018}' | '\u{2019}' => match quoted(s) {
            Some((n, _)) => (n, if c == '"' || DOUBLE.contains(&c) { T::Text } else { T::Quoted }),
            None => (s.len(), T::Bad(Why::Character)),
        },
        '[' => match s.find(']') { Some(i) => (i + 1, T::Bracket), None => (s.len(), T::Bad(Why::Character)) },
        '#' if s.get(..5).is_some_and(|h| h.eq_ignore_ascii_case("#REF!")) => (5, T::Gone),
        '0'..='9' => number(s, adjacent(|t| t == T::Colon)),
        // After a name a dot is always a dot.
        '.' if s[1..].starts_with(|d: char| d.is_ascii_digit()) && !adjacent(|t| matches!(t, T::Word | T::Bracket | T::Dollar)) => number(s, false),
        '$' => match dollar_length(s) { Some(n) => (n, T::Dollar), None => one(T::Bad(Why::Character)) },
        _ if names::word_start(c) => {
            let n = run(s, names::word_char);
            // A$1
            if n <= 3 && s[..n].bytes().all(|b| b.is_ascii_alphabetic()) && s[n..].starts_with('$') {
                let d = digits(&s[n + 1..]);
                if d > 0 && ends_word(&s[n + 1 + d..]) { return (n + 1 + d, T::Dollar); }
            }
            (n, T::Word)
        }
        '<' if s.starts_with("<>") => two(T::Differs),
        '<' if s.starts_with("<=") => two(T::AtMost),
        '>' if s.starts_with(">=") => two(T::AtLeast),
        '<' => one(T::Less),
        '>' => one(T::More),
        '+' => one(T::Plus),
        '-' => one(T::Minus),
        '*' => one(T::Star),
        '/' => one(T::Slash),
        '^' => one(T::Caret),
        '&' => one(T::Amp),
        '=' => one(T::Equals),
        '%' => one(T::Percent),
        '(' => one(T::Open),
        ')' => one(T::Close),
        ',' => one(T::Comma),
        '.' => one(T::Dot),
        '!' => one(T::Bang),
        ':' => one(T::Colon),
        _ => (c.len_utf8(), T::Bad(Why::Character)),
    }
}

fn units(s: &str) -> u32 { s.chars().map(|c| c.len_utf16() as u32).sum() }

/// The list always ends with `End`.
pub fn lex(text: &str) -> Vec<Tok> {
    let mut out: Vec<Tok> = Vec::with_capacity(text.len() / 2 + 2);
    let (mut from, mut at, mut space) = (0, 0, false);
    while let Some(c) = text[from..].chars().next() {
        if c.is_whitespace() {
            from += c.len_utf8(); at += c.len_utf16() as u32; space = true;
            continue;
        }
        let (n, t) = next(&text[from..], out.last(), space);
        let end = at + units(&text[from..from + n]);
        out.push(Tok { t, at, end, from, to: from + n, space });
        from += n; at = end; space = false;
    }
    out.push(Tok { t: T::End, at, end: at, from, to: from, space });
    out
}
