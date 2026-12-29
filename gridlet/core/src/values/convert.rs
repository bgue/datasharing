//! C2 section 4: turning one kind of value into another.
use super::{dates, region::region, words, Out, Trouble, V};
use crate::c1::ProblemCode;
use crate::num;

/// The most a text can hold, in UTF-16 units: C1 section 5's limit for a cell.
pub(super) const TEXT_MAX: usize = 32_767;

pub(super) fn cut(s: &str) -> String { s.chars().take(40).collect() }
pub(super) fn problem(code: ProblemCode) -> Out { Out::Problem(Trouble { code, parts: Vec::new(), from: None }) }
pub(super) fn named(code: ProblemCode, part: &str) -> Out { Out::Problem(Trouble { code, parts: vec![cut(part)], from: None }) }
/// A worked-out number: never infinite, not-a-number or minus zero.
pub(super) fn finite(x: f64) -> Result<f64, Out> { if x.is_finite() { Ok(x + 0.0) } else { Err(problem(ProblemCode::Number)) } }

/// What isn't a value to convert: problems and waiting pass on, a list is a `group`.
fn other(v: V) -> Out {
    match v {
        V::Problem(t) => Out::Problem(t.clone()),
        V::Waiting => Out::Waiting,
        _ => problem(ProblemCode::Group),
    }
}

/// The value as it is, as an answer.
pub(super) fn own(v: V) -> Out {
    match v {
        V::Blank => Out::Blank,
        V::Number(x) => finite(x).map_or_else(|e| e, Out::Number),
        V::Date(x) => finite(x).map_or_else(|e| e, Out::Date),
        V::YesNo(b) => Out::YesNo(b),
        V::Text(s) => Out::Text(s.to_string()),
        _ => other(v),
    }
}

pub(super) fn to_number(v: V) -> Result<f64, Out> {
    match v {
        V::Number(x) | V::Date(x) => finite(x),
        V::Blank => Ok(0.0),
        V::YesNo(b) => Ok(b as u8 as f64),
        V::Text(s) => read(s).ok_or_else(|| named(ProblemCode::NotNumber, s)),
        _ => Err(other(v)),
    }
}

pub(super) fn to_yes_no(v: V) -> Result<bool, Out> {
    match v {
        V::Blank => Ok(false),
        V::Number(x) => Ok(finite(x)? != 0.0),
        V::YesNo(b) => Ok(b),
        V::Date(x) => finite(x).map(|_| true),
        V::Text(s) => yes_word(s).ok_or_else(|| named(ProblemCode::NotYesNo, s)),
        _ => Err(other(v)),
    }
}

pub(super) fn yes_word(s: &str) -> Option<bool> {
    let is = |w: &str| s.eq_ignore_ascii_case(w);
    if is("yes") || is("true") { Some(true) } else if is("no") || is("false") { Some(false) } else { None }
}

pub(super) fn to_date(v: V) -> Result<f64, Out> {
    match v {
        V::Number(x) | V::Date(x) => finite(x),
        V::Blank => Ok(0.0),
        V::YesNo(b) => Err(named(ProblemCode::NotDate, if b { words::TRUE } else { words::FALSE })),
        V::Text(s) => read(s).ok_or_else(|| named(ProblemCode::NotDate, s)),
        _ => Err(other(v)),
    }
}

pub(super) fn to_text<'a>(v: V<'a>, region_name: &str) -> Result<std::borrow::Cow<'a, str>, Out> {
    Ok(match v {
        V::Text(s) => s.into(),
        V::Blank => "".into(),
        V::Number(x) => num_text(finite(x)?).into(),
        V::YesNo(b) => (if b { words::TRUE } else { words::FALSE }).into(),
        V::Date(x) => dates::short(x, region_name).ok_or_else(|| problem(ProblemCode::Number))?.into(),
        _ => return Err(other(v)),
    })
}

/// Rounded to 15 significant digits.
pub(super) fn r15(x: f64) -> f64 {
    if x == 0.0 || !x.is_finite() { return x; }
    // Rounding the very largest numbers up would give infinity.
    let y = num::rounded(x, 0);
    if y.is_finite() { y } else { x }
}

/// With `.` in every region, so that the text reads back as the same number.
pub(super) fn num_text(x: f64) -> String {
    let x = r15(x);
    if x == 0.0 { return "0".into(); }
    if x.abs() >= 1e21 || x.abs() < 1e-9 {
        let s = num::with_exponent(x);
        let (m, e) = s.split_once('e').unwrap_or((&s, "0"));
        return format!("{m}E{}{e}", if e.starts_with('-') { "" } else { "+" });
    }
    num::plain(x)
}

pub(super) fn show_number(x: f64, region_name: &str) -> String {
    let s = num_text(x);
    match region(region_name).decimal { '.' => s, d => s.replace('.', &d.to_string()) }
}

/// Text as a number: C2 section 1 rule 5 with en-US marks, or an ISO date or time.
pub(super) fn read(s: &str) -> Option<f64> {
    let s = s.trim();
    dates::read(s).or_else(|| read_number(s))
}

fn read_number(s: &str) -> Option<f64> {
    const MONEY: [char; 4] = ['$', '€', '£', '¥'];
    let (negative, mut s) = match s.strip_prefix('-') { Some(r) => (true, r), None => (false, s.strip_prefix('+').unwrap_or(s)) };
    s = s.trim_start();
    let mut percent = false;
    if let Some(r) = s.strip_prefix(MONEY) { s = r.trim_start(); }
    else if let Some(r) = s.strip_suffix(MONEY) { s = r.trim_end(); }
    else if let Some(r) = s.strip_suffix('%') { s = r; percent = true; }
    let (mantissa, exponent) = match s.find(['e', 'E']) { Some(i) => (&s[..i], Some(&s[i + 1..])), None => (s, None) };
    let (whole, fraction) = match mantissa.split_once('.') { Some((a, b)) => (a, Some(b)), None => (mantissa, None) };
    let all = |t: &str| t.bytes().all(|b| b.is_ascii_digit());
    let mut clean = String::with_capacity(s.len() + 1);
    if negative { clean.push('-'); }
    for (i, group) in whole.split(',').enumerate() {
        let grouped = whole.contains(',');
        if !all(group) || (grouped && ((i == 0 && !(1..=3).contains(&group.len())) || (i > 0 && group.len() != 3))) { return None; }
        clean.push_str(group);
    }
    let count = clean.len() - negative as usize;
    if count == 0 && fraction.is_none_or(str::is_empty) { return None; }
    // Card and account numbers stay text.
    if fraction.is_none() && exponent.is_none() && count >= 16 { return None; }
    if let Some(f) = fraction {
        if !all(f) { return None; }
        clean.push('.');
        clean.push_str(f);
    }
    if let Some(e) = exponent {
        let d = e.strip_prefix(['+', '-']).unwrap_or(e);
        if d.is_empty() || !all(d) { return None; }
        clean.push('e');
        clean.push_str(e);
    }
    let mut x = num::parse(clean.as_bytes())?;
    if percent { x /= 100.0; }
    x.is_finite().then(|| r15(x) + 0.0)
}
