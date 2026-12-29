//! Comparing and ordering: C2 section 4.
//!
//! Text is ordered by a small stand-in for the Unicode collation algorithm: first marks and spaces, then digits, then
//! letters; Latin letters ignore accents until all else is equal, except the letters a region counts as its own
//! (å ä ö in sv-SE, ñ in es-ES, ą ć ę ł ń ó ś ź ż in pl-PL); ties go by folded UTF-16 units.
//! What this gets wrong: ja-JP kanji go by code point, not by reading; katakana and hiragana are merged but small kana,
//! voiced marks and half-width forms are not; marks are not ignored ("co-op" is far from "coop"); Greek and Cyrillic
//! go by code point, which misplaces letters outside the basic alphabet; numbers inside text go digit by digit; accents
//! are compared left to right, as fr-CA does not.
use super::convert::{finite, r15, to_text, yes_word};
use super::{Out, V};
use crate::ir::How;
use std::cmp::Ordering;

/// Unicode simple case folding, built from the standard library's case mappings.
pub(super) fn fold_char(c: char) -> char {
    if c.is_ascii() { return c.to_ascii_lowercase(); }
    // Dotless i folds to itself, though its capital is I.
    if c == 'ı' { return c; }
    let upper = single(c.to_uppercase()).unwrap_or(c);
    single(upper.to_lowercase()).unwrap_or(upper)
}

pub(super) fn single(mut it: impl Iterator<Item = char>) -> Option<char> {
    let c = it.next()?;
    it.next().is_none().then_some(c)
}

pub(super) fn folded(s: &str) -> impl Iterator<Item = char> + Clone + '_ { s.chars().map(fold_char) }
pub(super) fn same_text(a: &str, b: &str) -> bool { folded(a).eq(folded(b)) }

/// Latin letters with accents (folded), and the letter each is filed under.
const ACCENTED: [(&str, char); 24] = [
    ("àáâãäåāăą", 'a'), ("çćĉċč", 'c'), ("ďđð", 'd'), ("èéêëēĕėęě", 'e'), ("ĝğġģ", 'g'), ("ĥħ", 'h'), ("ìíîïĩīĭįıİ", 'i'), ("ĵ", 'j'),
    ("ķ", 'k'), ("ĺļľŀł", 'l'), ("ñńņňŉ", 'n'), ("òóôõöøōŏő", 'o'), ("ŕŗř", 'r'), ("śŝşšș", 's'), ("ţťŧț", 't'), ("ùúûüũūŭůűų", 'u'),
    ("ŵ", 'w'), ("ýÿŷ", 'y'), ("źżž", 'z'),
    // Greek and Cyrillic accented letters.
    ("ά", 'α'), ("έ", 'ε'), ("ήίόύώ", ' '), ("ё", 'е'), ("ϊϋ", ' '),
];

const LETTER: u32 = 2 << 24;
fn latin(c: char, after: u32) -> u32 { LETTER + 0x1000 + (c as u32 - 'a' as u32) * 4 + after }

fn base(c: char) -> Option<char> {
    let found = ACCENTED.iter().find(|(set, _)| set.contains(c))?.1;
    if found != ' ' { return Some(found); }
    Some(match c { 'ή' => 'η', 'ί' | 'ϊ' => 'ι', 'ό' => 'ο', 'ύ' | 'ϋ' => 'υ', _ => 'ω' })
}

/// The first-level weight of a folded letter, and whether an accent was set aside.
fn weight(c: char, language: &str) -> (u32, bool) {
    if c.is_ascii_lowercase() { return (latin(c, 0), false); }
    let own = match (language, c) {
        ("sv", 'å') => Some(latin('z', 1)), ("sv", 'ä' | 'æ') => Some(latin('z', 2)), ("sv", 'ö' | 'ø') => Some(latin('z', 3)),
        ("es", 'ñ') => Some(latin('n', 1)),
        ("pl", 'ą') => Some(latin('a', 1)), ("pl", 'ć') => Some(latin('c', 1)), ("pl", 'ę') => Some(latin('e', 1)),
        ("pl", 'ł') => Some(latin('l', 1)), ("pl", 'ń') => Some(latin('n', 1)), ("pl", 'ó') => Some(latin('o', 1)),
        ("pl", 'ś') => Some(latin('s', 1)), ("pl", 'ź') => Some(latin('z', 1)), ("pl", 'ż') => Some(latin('z', 2)),
        _ => None,
    };
    if let Some(w) = own { return (w, false); }
    if c == 'þ' { return (latin('z', 3), false); }
    if c.is_ascii_digit() { return ((1 << 24) + c as u32, false); }
    if !c.is_alphabetic() { return (if c.is_numeric() { (1 << 24) + c as u32 } else { c as u32 }, false); }
    if let Some(b) = base(c) {
        return (if b.is_ascii_lowercase() { latin(b, 0) } else { LETTER + 0x10_0000 + b as u32 }, true);
    }
    // Katakana beside hiragana.
    let c = match c { '\u{30a1}'..='\u{30f6}' => c as u32 - 0x60, _ => c as u32 };
    (LETTER + 0x10_0000 + c, false)
}

fn is_mark(c: char) -> bool { ('\u{300}'..='\u{36f}').contains(&c) }

fn primary<'a>(s: &'a str, language: &'a str) -> impl Iterator<Item = u32> + 'a {
    folded(s).filter(|&c| !is_mark(c)).flat_map(move |c| {
        let two = |a, b| [Some(latin(a, 0)), Some(latin(b, 0))];
        match c {
            'ß' => two('s', 's'),
            'æ' if language != "sv" => two('a', 'e'),
            'œ' => two('o', 'e'),
            _ => [Some(weight(c, language).0), None],
        }
    }).flatten()
}

fn secondary<'a>(s: &'a str, language: &'a str) -> impl Iterator<Item = u32> + 'a {
    folded(s).map(move |c| if is_mark(c) || matches!(c, 'ß' | 'æ' | 'œ') || weight(c, language).1 { c as u32 } else { 0 })
}

pub(super) fn text_order(a: &str, b: &str, region_name: &str) -> Ordering {
    let language = super::region::region(region_name).language;
    primary(a, language).cmp(primary(b, language))
        .then_with(|| secondary(a, language).cmp(secondary(b, language)))
        .then_with(|| folded(a).flat_map(units).cmp(folded(b).flat_map(units)))
}

fn units(c: char) -> impl Iterator<Item = u16> {
    let mut buf = [0; 2];
    let n = c.encode_utf16(&mut buf).len();
    buf.into_iter().take(n)
}

pub(super) fn number_order(a: f64, b: f64) -> Ordering {
    if a == b { return Ordering::Equal; }
    // Rounding can only matter when the two are very close.
    if (a - b).abs() > a.abs().max(b.abs()) * 1e-13 { return a.total_cmp(&b); }
    (r15(a) + 0.0).total_cmp(&(r15(b) + 0.0))
}

/// Number or date, then text, then yes-or-no.
fn rank(v: V) -> u8 {
    match v { V::Number(_) | V::Date(_) => 0, V::Text(_) => 1, V::YesNo(_) => 2, V::Problem(_) | V::List(_) => 3, V::Waiting => 4, V::Blank => 5 }
}

/// Both of one kind, as the lookups need: None if the kinds differ or either is blank.
pub(super) fn kind_order(a: V, b: V, region_name: &str) -> Option<Ordering> {
    match (a, b) {
        (V::Number(x) | V::Date(x), V::Number(y) | V::Date(y)) => Some(number_order(x, y)),
        (V::Text(x), V::Text(y)) => Some(text_order(x, y, region_name)),
        (V::YesNo(x), V::YesNo(y)) => Some(x.cmp(&y)),
        _ => None,
    }
}

/// Order of two values that are neither problems, waiting nor lists.
fn mixed(a: V, b: V, how: How, region_name: &str) -> Ordering {
    let blank_as = |other: V| match other { V::Text(_) => V::Text(""), V::YesNo(_) => V::YesNo(false), _ => V::Number(0.0) };
    let (mut a, mut b) = match (a, b) {
        (V::Blank, V::Blank) => return Ordering::Equal,
        (V::Blank, _) => (blank_as(b), b),
        (_, V::Blank) => (a, blank_as(a)),
        _ => (a, b),
    };
    match (a, b) {
        (V::YesNo(_), V::Text(s)) => if let Some(x) = yes_word(s) { b = V::YesNo(x) },
        (V::Text(s), V::YesNo(_)) => if let Some(x) = yes_word(s) { a = V::YesNo(x) },
        _ => {}
    }
    match (a, b) {
        // Equality needs no alphabet.
        (V::Text(x), V::Text(y)) if matches!(how, How::Same | How::Differs) => {
            if same_text(x, y) { Ordering::Equal } else { Ordering::Less }
        }
        _ => kind_order(a, b, region_name).unwrap_or_else(|| rank(a).cmp(&rank(b))),
    }
}

/// Whether two values are equal, as `=` has it.
fn equal(a: V, b: V, region_name: &str) -> bool { mixed(a, b, How::Same, region_name) == Ordering::Equal }

pub fn compare(how: How, a: V, b: V, region_name: &str) -> Out {
    // A list on the left of `contains` is looked through.
    let items = match (how, a) { (How::Contains, V::List(c)) => Some(c), _ => None };
    let (mut trouble, mut waiting) = (None, false);
    let mut note = |v: V| match v {
        V::Problem(t) if trouble.is_none() => trouble = Some(t.clone()),
        V::Waiting => waiting = true,
        V::Number(x) | V::Date(x) if !x.is_finite() && trouble.is_none() => {
            if let Err(Out::Problem(t)) = finite(x) { trouble = Some(t) }
        }
        _ => {}
    };
    match items { Some(c) => c.each(&mut note), None => note(a) }
    note(b);
    if let Some(t) = trouble { return Out::Problem(t); }
    if waiting { return Out::Waiting; }
    let group = || super::convert::problem(crate::c1::ProblemCode::Group);
    if matches!(b, V::List(_)) { return group(); }
    if let Some(c) = items {
        let mut found = false;
        c.each(&mut |v| found = found || (!matches!(v, V::List(_)) && equal(v, b, region_name)));
        return Out::YesNo(found);
    }
    if matches!(a, V::List(_)) { return group(); }
    if how == How::Contains {
        let fold = |v| to_text(v, region_name).map(|s| super::fold(&s));
        return match (fold(a), fold(b)) {
            (Ok(x), Ok(y)) => Out::YesNo(super::find::first(&x, &y).is_some()),
            (Err(e), _) | (_, Err(e)) => e,
        };
    }
    let o = mixed(a, b, how, region_name);
    Out::YesNo(match how {
        How::Same => o.is_eq(),
        How::Differs => o.is_ne(),
        How::Less => o.is_lt(),
        How::More => o.is_gt(),
        How::AtMost => o.is_le(),
        How::AtLeast | How::Contains => o.is_ge(),
    })
}

pub fn sort_order(a: V, b: V, down: bool, region_name: &str) -> Ordering {
    let (x, y) = (rank(a), rank(b));
    // Problems, waiting and blanks stay at the end whichever way it goes.
    if x >= 3 || y >= 3 { return x.cmp(&y); }
    let o = x.cmp(&y).then_with(|| kind_order(a, b, region_name).unwrap_or(Ordering::Equal));
    if down { o.reverse() } else { o }
}

/// `*` any letters, `?` one letter, `~` before either or itself means itself. Letters are folded.
pub(super) struct Pattern(Vec<Piece>);
#[derive(Clone, Copy, PartialEq)]
enum Piece { Is(char), One, Any }

impl Pattern {
    /// None if it is too long to match quickly (Excel stops at 255 too).
    pub fn new(s: &str) -> Option<Pattern> {
        let wild = s.contains(['*', '?']);
        let mut out = Vec::new();
        let mut it = s.chars().peekable();
        while let Some(c) = it.next() {
            out.push(match c {
                '~' => Piece::Is(fold_char(it.next_if(|c| matches!(c, '*' | '?' | '~')).unwrap_or('~'))),
                '*' => Piece::Any,
                '?' => Piece::One,
                c => Piece::Is(fold_char(c)),
            });
            if wild && out.len() > 255 { return None; }
        }
        Some(Pattern(out))
    }

    pub fn is_empty(&self) -> bool { self.0.is_empty() }

    /// Whether the whole text matches.
    pub fn whole(&self, text: &str) -> bool {
        let (p, mut i, mut at) = (&self.0, 0, text.chars());
        let mut back = None;
        loop {
            if i < p.len() && p[i] == Piece::Any { i += 1; back = Some((i, at.clone())); continue; }
            match at.next() {
                None => return i == p.len(),
                Some(c) if i < p.len() && (p[i] == Piece::One || p[i] == Piece::Is(fold_char(c))) => i += 1,
                Some(_) => match back.as_mut() {
                    Some((from, rest)) => { rest.next(); i = *from; at = rest.clone(); }
                    None => return false,
                },
            }
        }
    }

    /// The first place, counted in characters, where a match starts.
    pub fn search(&self, text: &[char]) -> Option<usize> {
        if self.0.len() > 255 { // no wildcards, so a plain search
            let needle: String = self.0.iter().filter_map(|p| match p { Piece::Is(c) => Some(*c), _ => None }).collect();
            let hay: String = text.iter().map(|&c| fold_char(c)).collect();
            return super::find::first(&hay, &needle).map(|i| hay[..i].chars().count());
        }
        let text: Vec<char> = text.iter().map(|&c| fold_char(c)).collect();
        let fits = |seg: &[Piece], at: usize| seg.len() <= text.len().saturating_sub(at)
            && seg.iter().zip(&text[at..]).all(|(p, c)| *p == Piece::One || *p == Piece::Is(*c));
        let find = |seg: &[Piece], from: usize| (from..=text.len()).find(|&i| fits(seg, i));
        let mut parts = self.0.split(|p| *p == Piece::Any);
        let first = parts.next().unwrap_or(&[]);
        let start = find(first, 0)?;
        // Taking each later part as early as possible from the earliest start is enough.
        let mut at = start + first.len();
        for seg in parts { at = find(seg, at)? + seg.len(); }
        Some(start)
    }
}
