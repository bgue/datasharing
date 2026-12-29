//! Number formats, C2 section 5.2. In dates, `:` `/` `,` `.` are also allowed: without them no time can be written.
use super::convert::{read, show_number, TEXT_MAX};
use super::{dates, region::region, words, V};
use crate::c1::ProblemCode;

#[derive(Clone, PartialEq)]
enum Tok {
    Lit(char), Zero, Hash, Comma, Dot, Percent, At, Colon, Slash, AmPm,
    Year(usize), Month(usize), Minute(usize), Day(usize), Hour(usize), Second,
}
use Tok::*;

struct Section { toks: Vec<Tok>, date: bool }

fn sections(format: &str) -> Option<Vec<Section>> {
    let chars: Vec<char> = format.chars().take(256).collect();
    if chars.len() > 255 { return None; }
    let mut out = vec![Vec::new()];
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        let run = chars[i..].iter().take_while(|d| d.eq_ignore_ascii_case(&c)).count();
        let toks = out.last_mut()?;
        let mut step = 1;
        match c.to_ascii_lowercase() {
            ';' => out.push(Vec::new()),
            '"' => {
                let end = i + 1 + chars[i + 1..].iter().position(|&d| d == '"')?;
                toks.extend(chars[i + 1..end].iter().map(|&d| Lit(d)));
                step = end + 1 - i;
            }
            '\\' => { toks.push(Lit(*chars.get(i + 1)?)); step = 2; }
            '0' => toks.push(Zero),
            '#' => toks.push(Hash),
            ',' => toks.push(Comma),
            '.' => toks.push(Dot),
            '%' => toks.push(Percent),
            '@' => toks.push(At),
            ':' => toks.push(Colon),
            '/' => toks.push(Slash),
            '$' | '€' | '£' | '¥' | '-' | '+' | '(' | ')' | ' ' | '\u{a0}' => toks.push(Lit(c)),
            'a' if chars.len() >= i + 5 && chars[i..i + 5].iter().collect::<String>().eq_ignore_ascii_case("am/pm") => { toks.push(AmPm); step = 5; }
            l @ ('y' | 'm' | 'd' | 'h' | 's') => {
                toks.push(match (l, run) {
                    ('y', 2 | 4) => Year(run),
                    ('m', 1..=4) => Month(run),
                    ('d', 1..=4) => Day(run),
                    ('h', 1 | 2) => Hour(run),
                    ('s', 2) => Second,
                    _ => return None,
                });
                step = run;
            }
            _ => return None,
        }
        i += step;
    }
    if out.len() > 3 { return None; }
    out.into_iter().map(section).collect()
}

fn section(mut toks: Vec<Tok>) -> Option<Section> {
    let date = toks.iter().any(|t| matches!(t, AmPm | Year(_) | Month(_) | Day(_) | Hour(_) | Second));
    if date {
        // `m` beside `h` or `s` is minutes.
        let codes: Vec<usize> = (0..toks.len()).filter(|&i| matches!(toks[i], Year(_) | Month(_) | Day(_) | Hour(_) | Second)).collect();
        for (n, &i) in codes.iter().enumerate() {
            if let Month(len @ (1 | 2)) = toks[i] {
                let after_hour = n > 0 && matches!(toks[codes[n - 1]], Hour(_));
                let before_second = codes.get(n + 1).is_some_and(|&j| toks[j] == Second);
                if after_hour || before_second { toks[i] = Minute(len); }
            }
        }
        if toks.iter().any(|t| matches!(t, Zero | Hash | Percent | At)) { return None; }
    } else {
        if toks.iter().any(|t| matches!(t, Colon | Slash)) { return None; }
        if toks.contains(&At) && toks.iter().any(|t| matches!(t, Zero | Hash)) { return None; }
    }
    Some(Section { toks, date })
}

fn literals(s: &Section, text: &str) -> Result<String, ProblemCode> {
    let mut out = String::new();
    for t in &s.toks {
        match t {
            At => out += text,
            Lit(c) => out.push(*c),
            Comma => out.push(','), Dot => out.push('.'), Percent => out.push('%'),
            _ => {}
        }
        if out.len() > TEXT_MAX * 3 { return Err(ProblemCode::Input); }
    }
    Ok(out)
}

/// What a value looks like in a format. With `read_text`, as for TEXT, text that reads as a number is formatted as one.
/// The error is `input` for an unknown code and `number` for a date out of range.
pub(super) fn apply(v: V, format: &str, region_name: &str, read_text: bool) -> Result<String, ProblemCode> {
    let sections = sections(format).ok_or(ProblemCode::Input)?;
    let text_section = sections.iter().find(|s| !s.date && s.toks.contains(&At));
    let text = |t: &str| text_section.map_or_else(|| Ok(t.to_string()), |s| literals(s, t));
    let x = match v {
        V::Number(x) | V::Date(x) => x,
        V::Blank => 0.0,
        V::YesNo(b) => return text(if b { words::TRUE } else { words::FALSE }),
        V::Text(s) => match read(s) { Some(x) if read_text && text_section.is_none() => x, _ => return text(s) },
        _ => return Err(ProblemCode::Input),
    };
    if !x.is_finite() { return Err(ProblemCode::Number); }
    let first = &sections[0];
    if first.date { return date(first, x, region_name); }
    let (s, sign) = match sections.len() {
        3 if x == 0.0 => (&sections[2], false),
        2 | 3 if x < 0.0 => (&sections[1], false),
        _ => (first, x < 0.0),
    };
    if s.date { return date(s, x.abs(), region_name); }
    if s.toks.contains(&At) { return literals(s, &show_number(if sign { x } else { x.abs() }, region_name)); }
    Ok(number(s, x.abs(), sign, region_name))
}

fn date(s: &Section, x: f64, region_name: &str) -> Result<String, ProblemCode> {
    let p = dates::parts(x).ok_or(ProblemCode::Number)?;
    let r = region(region_name);
    let names = words::names(r.language);
    let twelve = s.toks.contains(&AmPm);
    let has_day = s.toks.iter().any(|t| matches!(t, Day(1 | 2)));
    let pad = |n: u32, len: usize| if len >= 2 { format!("{n:02}") } else { n.to_string() };
    let mut out = String::new();
    for t in &s.toks {
        let m = p.month as usize - 1;
        match *t {
            Lit(c) => out.push(c),
            Comma => out.push(','), Dot => out.push('.'), Colon => out.push(':'), Slash => out.push(r.between),
            AmPm => out += if p.seconds < 43_200 { words::AM } else { words::PM },
            Year(2) => out += &format!("{:02}", p.year % 100),
            Year(_) => out += &format!("{:04}", p.year),
            Month(3) => out += names.short_months[m],
            Month(4) => out += match names.of_months { Some(of) if has_day => of[m], _ => names.months[m] },
            Month(n) => out += &pad(p.month, n),
            Day(3) => out += names.short_days[p.weekday as usize],
            Day(4) => out += names.days[p.weekday as usize],
            Day(n) => out += &pad(p.day, n),
            Hour(n) => {
                let h = p.seconds / 3600;
                out += &pad(if twelve { (h + 11) % 12 + 1 } else { h }, n);
            }
            Minute(n) => out += &pad(p.seconds / 60 % 60, n),
            Second => out += &pad(p.seconds % 60, 2),
            Zero | Hash | Percent | At => {}
        }
    }
    Ok(out)
}

/// The 15 significant digits of a positive number, and the power of ten of the first.
fn digits(x: f64) -> (Vec<u8>, i64) {
    let s = format!("{:.14e}", x.abs());
    let (m, e) = s.split_once('e').unwrap_or((&s, "0"));
    (m.bytes().filter(u8::is_ascii_digit).map(|b| b - b'0').collect(), e.parse().unwrap_or(0))
}

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Toward { Nearest, Away, Zero }

/// Rounds on decimal digits: `|x|` times ten to `shift`, to `places` places, as the digits of a whole number of
/// ten to the minus `places`.
fn round_digits(x: f64, shift: i64, places: i64, toward: Toward) -> Vec<u8> {
    if x == 0.0 { return Vec::new(); }
    let (mut d, e) = digits(x);
    // How many of the digits stay.
    let keep = e + shift + places + 1;
    if keep >= d.len() as i64 { d.resize(keep as usize, 0); return d; }
    let dropped = &d[keep.max(0) as usize..];
    let up = match toward {
        Toward::Nearest => keep >= 0 && dropped.first().is_some_and(|&n| n >= 5),
        Toward::Away => dropped.iter().any(|&n| n > 0),
        Toward::Zero => false,
    };
    d.truncate(keep.max(0) as usize);
    if up {
        let mut i = d.len();
        loop {
            if i == 0 { d.insert(0, 1); break; }
            i -= 1;
            if d[i] == 9 { d[i] = 0 } else { d[i] += 1; break; }
        }
    }
    d
}

pub(super) fn round_at(x: f64, places: i64, toward: Toward) -> f64 {
    let places = places.clamp(-400, 400);
    let d = round_digits(x, 0, places, toward);
    if d.iter().all(|&n| n == 0) { return 0.0; }
    let text: String = d.iter().map(|&n| (b'0' + n) as char).collect();
    format!("{text}e{}", -places).parse::<f64>().map_or(f64::INFINITY, |r| r.copysign(x))
}

fn number(s: &Section, x: f64, mut sign: bool, region_name: &str) -> String {
    let r = region(region_name);
    let toks = &s.toks;
    let holds = |t: &Tok| matches!(t, Zero | Hash);
    let dot = toks.iter().position(|t| *t == Dot);
    let first = toks.iter().position(holds);
    let last = toks.iter().rposition(holds);
    // Commas right after the last digit divide by a thousand each; commas among the digits group them.
    let int_end = dot.unwrap_or_else(|| last.map_or(0, |l| l + 1));
    let int_last = toks[..int_end].iter().rposition(holds);
    let commas = |from: Option<usize>| from.map_or(0, |l| toks[l + 1..].iter().take_while(|t| **t == Comma).count());
    let scaling = commas(int_last) + if last == int_last { 0 } else { commas(last) };
    let grouped = first.is_some_and(|f| (f..int_end).any(|i| toks[i] == Comma && toks[i + 1..int_end].iter().any(holds)));
    let percents = toks.iter().filter(|t| **t == Percent).count();
    let places = dot.map_or(0, |d| toks[d..].iter().filter(|t| holds(t)).count());

    let mut d = round_digits(x, 2 * percents as i64 - 3 * scaling as i64, places as i64, Toward::Nearest);
    if first.is_some() && d.iter().all(|&n| n == 0) { sign = false; }
    while d.len() < places { d.insert(0, 0); }
    let fraction = d.split_off(d.len() - places);
    let lead = d.iter().take_while(|&&n| n == 0).count();
    d.drain(..lead);

    // The whole part, built backwards: digits go into the placeholders from the right.
    let mut back: Vec<char> = Vec::new();
    let mut count = 0;
    let push = |back: &mut Vec<char>, count: &mut usize, n: u8| {
        if grouped && *count > 0 && count.is_multiple_of(3) { back.push(r.group); }
        back.push((b'0' + n) as char);
        *count += 1;
    };
    // Without a placeholder before the dot, the whole part still shows, just before it.
    if first.is_some() && int_last.is_none() { while let Some(n) = d.pop() { push(&mut back, &mut count, n); } }
    for i in (0..int_end).rev() {
        match toks[i] {
            Zero | Hash => {
                match d.pop() {
                    Some(n) => push(&mut back, &mut count, n),
                    None if toks[i] == Zero => push(&mut back, &mut count, 0),
                    None => {}
                }
                if Some(i) == first { while let Some(n) = d.pop() { push(&mut back, &mut count, n); } }
            }
            Comma if first.is_some_and(|f| i > f) => {}
            Comma => back.push(','),
            Percent => back.push('%'),
            Lit(c) => back.push(c),
            _ => {}
        }
    }
    let mut out = String::new();
    if sign { out.push('-'); }
    out.extend(back.iter().rev());

    // Placeholders after the dot: `#` shows no trailing zeros.
    let needed = dot.map_or(0, |p| toks[p..].iter().filter(|t| holds(t)).enumerate().filter(|(_, t)| **t == Zero).last().map_or(0, |(i, _)| i + 1));
    let shown = fraction.iter().rposition(|&n| n != 0).map_or(0, |i| i + 1).max(needed);
    let mut next = 0;
    for (i, t) in toks.iter().enumerate().skip(int_end) {
        match t {
            Dot if Some(i) == dot => out.push(r.decimal),
            Dot => out.push('.'),
            Zero | Hash => {
                if next < shown { out.push((b'0' + fraction[next]) as char); }
                next += 1;
            }
            Comma if last.is_some_and(|l| i < l || toks[l + 1..=i].iter().all(|t| *t == Comma)) => {}
            Comma => out.push(','),
            Percent => out.push('%'),
            Lit(c) => out.push(*c),
            _ => {}
        }
    }
    out
}
