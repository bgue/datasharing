//! What typed text means, C2 section 1, and formulas in the local form.
use super::lex::{lex, T};
use super::{words, Typed};
use crate::c1;

#[derive(Clone, Copy, PartialEq)]
enum Order { Mdy, Dmy, Ymd }

#[derive(Clone, Copy)]
struct Region { decimal: char, group: char, order: Order, language: &'static str }

/// C1 section 11. An unknown region reads as `en-US`.
fn region(code: &str) -> Region {
    let r = |decimal, group, order, language| Region { decimal, group, order, language };
    match code {
        "en-GB" | "en-AU" => r('.', ',', Order::Dmy, "en"),
        "en-CA" => r('.', ',', Order::Ymd, "en"),
        "ja-JP" => r('.', ',', Order::Ymd, "ja"),
        "de-DE" => r(',', '.', Order::Dmy, "de"),
        "es-ES" => r(',', '.', Order::Dmy, "es"),
        "it-IT" => r(',', '.', Order::Dmy, "it"),
        "pt-BR" => r(',', '.', Order::Dmy, "pt"),
        "nl-NL" => r(',', '.', Order::Dmy, "nl"),
        "fr-FR" => r(',', ' ', Order::Dmy, "fr"),
        "pl-PL" => r(',', ' ', Order::Dmy, "pl"),
        "sv-SE" => r(',', ' ', Order::Ymd, "sv"),
        _ => r('.', ',', Order::Mdy, "en"),
    }
}

/// `;` to `,` and decimal commas to dots, leaving quotes and brackets alone.
fn neutral(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut until: Option<fn(char) -> bool> = None;
    // Whether the characters just before are a whole number on its own, not the end of `B1`, `$2` or `1,5`.
    let mut number = false;
    let mut before = ' ';
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        let mut new = c;
        if let Some(closes) = until {
            if closes(c) { until = None; }
        } else {
            match c {
                '"' => until = Some(|c| c == '"'),
                '\'' => until = Some(|c| c == '\''),
                '\u{201c}' | '\u{201d}' => until = Some(|c| matches!(c, '\u{201c}' | '\u{201d}')),
                '\u{2018}' | '\u{2019}' => until = Some(|c| matches!(c, '\u{2018}' | '\u{2019}')),
                '[' => until = Some(|c| c == ']'),
                ';' => new = ',',
                ',' if number && chars.peek().is_some_and(char::is_ascii_digit) => new = '.',
                _ => {}
            }
        }
        out.push(new);
        number = until.is_none() && c.is_ascii_digit()
            && (number || !(before.is_alphanumeric() || matches!(before, '_' | '$' | '.') || (before == ',' && out[..out.len() - 1].ends_with('.'))));
        before = c;
    }
    out
}

pub fn show_formula(text: &str, code: &str) -> String {
    if region(code).decimal != ',' { return text.to_string(); }
    let mut out = String::with_capacity(text.len());
    let mut done = 0;
    for t in lex(text) {
        let piece = &text[t.from..t.to];
        let new = match t.t {
            T::Comma => ";".to_string(),
            // Only a dot between digits comes back as a dot when typed, so only that one changes.
            T::Number(_) | T::Bad(_) if piece.starts_with(|c: char| c.is_ascii_digit()) => match piece.split_once('.') {
                Some((a, b)) if b.starts_with(|c: char| c.is_ascii_digit()) => format!("{a},{b}"),
                _ => continue,
            },
            _ => continue,
        };
        out.push_str(&text[done..t.from]);
        out.push_str(&new);
        done = t.to;
    }
    out.push_str(&text[done..]);
    out
}

fn digits(s: &str) -> usize { s.find(|c: char| !c.is_ascii_digit()).unwrap_or(s.len()) }

/// Rounds to 15 significant digits, then moves the decimal point by `shift`, without a division that would add error.
fn keep15(v: f64, shift: i32) -> Option<f64> {
    let e = format!("{v:.14e}");
    let (mantissa, exponent) = e.split_once('e')?;
    let v: f64 = format!("{mantissa}e{}", exponent.parse::<i32>().ok()? + shift).parse().ok()?;
    v.is_finite().then_some(if v == 0.0 { 0.0 } else { v })
}

/// An unsigned number with the region's marks, using the whole of `s`.
fn digits_with_marks(s: &str, r: Region) -> Option<f64> {
    let is_group = |c: char| if r.group == ' ' { c.is_whitespace() } else { c == r.group };
    let lead = digits(s);
    let mut plain = s[..lead].to_string();
    let mut rest = &s[lead..];
    while (1..=3).contains(&lead) {
        let Some(c) = rest.chars().next().filter(|&c| is_group(c)) else { break };
        let after = &rest[c.len_utf8()..];
        if digits(after) != 3 { break; }
        plain.push_str(&after[..3]);
        rest = &after[3..];
    }
    let whole_digits = plain.len();
    let mut whole = true;
    if let Some(after) = rest.strip_prefix(r.decimal) {
        let n = digits(after);
        if whole_digits == 0 && n == 0 { return None; }
        plain.push('.');
        plain.push_str(&after[..n]);
        rest = &after[n..];
        whole = false;
    } else if whole_digits == 0 {
        return None;
    }
    if let Some(after) = rest.strip_prefix(['e', 'E']) {
        let sign = usize::from(after.starts_with(['+', '-']));
        let n = digits(&after[sign..]);
        if n == 0 { return None; }
        plain.push('e');
        plain.push_str(&after[..sign + n]);
        rest = &after[sign + n..];
        whole = false;
    }
    // Card and account numbers must survive, so long whole numbers stay text.
    if !rest.is_empty() || whole && whole_digits >= 16 { return None; }
    plain.parse::<f64>().ok().filter(|v| v.is_finite())
}

fn number(s: &str, r: Region) -> Option<(f64, Option<String>)> {
    let (minus, mut body) = match s.strip_prefix('-') { Some(b) => (true, b), None => (false, s.strip_prefix('+').unwrap_or(s)) };
    let money = |c: char| matches!(c, '$' | '€' | '£' | '¥');
    let (mut format, mut shift) = (None, 0);
    if let Some(c) = body.chars().next().filter(|&c| money(c)) {
        body = body[c.len_utf8()..].trim_start();
        format = Some(format!("{c}#,##0.00"));
    } else if let Some(c) = body.chars().next_back().filter(|&c| money(c)) {
        body = body[..body.len() - c.len_utf8()].trim_end();
        format = Some(format!("#,##0.00 {c}"));
    } else if let Some(b) = body.strip_suffix('%') {
        body = b.trim_end();
        format = Some("0%".to_string());
        shift = -2;
    }
    let v = keep15(digits_with_marks(body, r)?, shift)?;
    Some((if minus && v != 0.0 { -v } else { v }, format))
}

/// Days from 1970-01-01, and back. From Howard Hinnant's calendar algorithms.
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = y - i64::from(m <= 2);
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * ((m + 9) % 12) + 2) / 5 + d - 1;
    era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
}
fn year_of(days: i64) -> i64 {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let mp = (5 * (doe - (365 * yoe + yoe / 4 - yoe / 100)) + 2) / 153;
    yoe + era * 400 + i64::from(mp >= 10)
}
/// 1899-12-30 counted from 1970-01-01.
const EPOCH: i64 = -25_569;

fn serial(y: i64, m: i64, d: i64) -> Option<f64> {
    let leap = y % 4 == 0 && (y % 100 != 0 || y % 400 == 0);
    let length = match m { 2 => 28 + i64::from(leap), 4 | 6 | 9 | 11 => 30, _ => 31 };
    (y >= 1 && (1..=12).contains(&m) && d >= 1 && d <= length).then(|| (days_from_civil(y, m, d) - EPOCH) as f64)
}

/// A number of `min` to `max` digits and nothing else.
fn figure(s: &str, min: usize, max: usize) -> Option<i64> {
    ((min..=max).contains(&s.len()) && digits(s) == s.len()).then(|| s.parse().ok()).flatten()
}
fn year(s: Option<&str>, now: i64) -> Option<i64> {
    match s {
        None => Some(now),
        Some(s) if s.len() == 4 => figure(s, 4, 4),
        Some(s) => figure(s, 2, 2).map(|y| y + if y < 30 { 2000 } else { 1900 }),
    }
}

fn numeric_day(s: &str, r: Region, now: i64) -> Option<f64> {
    let separator = s.chars().find(|c| matches!(c, '/' | '.' | '-'))?;
    let parts: Vec<&str> = s.split(separator).collect();
    let small = |s: &str| figure(s, 1, 2);
    let (y, m, d) = match *parts.as_slice() {
        // The international form, in any region.
        [y, m, d] if separator == '-' && y.len() == 4 => (Some(y), m, d),
        [a, b] if !(separator == '.' && r.decimal == '.') => match r.order { Order::Dmy => (None, b, a), _ => (None, a, b) },
        [a, b, c] => match r.order {
            Order::Mdy => (Some(c), a, b),
            Order::Dmy => (Some(c), b, a),
            Order::Ymd => (Some(a), b, c),
        },
        _ => return None,
    };
    serial(year(y, now)?, small(m)?, small(d)?)
}

fn month(word: &str, r: Region) -> Option<i64> {
    let word = word.to_lowercase();
    let lists = || words::months(r.language).iter().copied().chain([words::ENGLISH]);
    let find = |matches: &dyn Fn(&str) -> bool| {
        let mut found = lists().flat_map(|l| l.split(' ').enumerate()).filter(|(_, name)| matches(name)).map(|(i, _)| i as i64 + 1);
        let first = found.next()?;
        // Three letters that fit two months, such as French "jui", name neither.
        found.all(|m| m == first).then_some(first)
    };
    find(&|name| name == word).or_else(|| (word.chars().count() == 3).then(|| find(&|name| name.starts_with(&word))).flatten())
}

fn named_day(s: &str, r: Region, now: i64) -> Option<f64> {
    // A comma may stand before the year, and only there.
    let (head, after_comma) = match s.split_once(',') { Some((a, b)) => (a, Some(b.trim())), None => (s, None) };
    let mut parts = head.split_whitespace();
    let (a, b) = (parts.next()?, parts.next()?);
    let y = match (parts.next(), after_comma) {
        (y, None) => y,
        (None, Some(y)) if !y.is_empty() => Some(y),
        _ => return None,
    };
    if parts.next().is_some() { return None; }
    let dotless = |s: &'_ str| s.strip_suffix('.').map_or(s.to_string(), str::to_string);
    let (d, m) = if a.starts_with(|c: char| c.is_ascii_digit()) { (dotless(a), dotless(b)) } else { (b.to_string(), dotless(a)) };
    serial(year(y, now)?, month(&m, r)?, figure(&d, 1, 2)?)
}

/// `12月28日`, with `2026年` before it if wanted.
fn japanese_day(s: &str, now: i64) -> Option<f64> {
    let (y, rest) = match s.split_once('年') { Some((y, rest)) => (Some(y), rest), None => (None, s) };
    let (m, rest) = rest.split_once('月')?;
    serial(year(y, now)?, figure(m, 1, 2)?, figure(rest.strip_suffix('日')?, 1, 2)?)
}

fn day(s: &str, r: Region, now: i64) -> Option<f64> {
    numeric_day(s, r, now)
        .or_else(|| named_day(s, r, now))
        .or_else(|| if r.language == "ja" { japanese_day(s, now) } else { None })
}

fn time(s: &str) -> Option<f64> {
    let mut parts = s.split(':');
    let h = figure(parts.next()?, 1, 2)?;
    let m = figure(parts.next()?, 2, 2)?;
    let sec = match parts.next() { Some(p) => figure(p, 2, 2)?, None => 0 };
    (parts.next().is_none() && h < 24 && m < 60 && sec < 60).then(|| (h * 3600 + m * 60 + sec) as f64 / 86400.0)
}

fn date(s: &str, r: Region, now: i64) -> Option<f64> {
    if let Some(v) = time(s).or_else(|| day(s, r, now)) { return Some(v); }
    let (head, tail) = s.rsplit_once(char::is_whitespace)?;
    Some(day(head.trim_end(), r, now)? + time(tail)?)
}

pub fn read_typed(text: &str, code: &str, now: f64) -> Typed {
    let plain = |content| Typed { content, format: None };
    let s = text.trim();
    if s.is_empty() { return plain(c1::Content::Blank {}); }
    if s.starts_with('\'') { return plain(c1::Content::Text { v: text.replacen('\'', "", 1) }); }
    let r = region(code);
    if s.len() > 1 && s.starts_with('=') {
        let body = &text.trim_start()[1..];
        let body = if r.decimal == ',' { neutral(body) } else { body.to_string() };
        return plain(c1::Content::Formula { src: c1::Source { text: body, dialect: c1::SourceDialect::Patter } });
    }
    for v in [true, false] {
        if s.eq_ignore_ascii_case(if v { "true" } else { "false" }) { return plain(c1::Content::Bool { v }); }
    }
    if let Some((v, format)) = number(s, r) { return Typed { content: c1::Content::Number { v }, format }; }
    // Clamped so that a nonsense clock can't overflow.
    let now_year = year_of(now.floor().clamp(-1e9, 1e9) as i64 + EPOCH);
    if let Some(v) = date(s, r, now_year) { return plain(c1::Content::Date { v }); }
    plain(c1::Content::Text { v: text.to_string() })
}
