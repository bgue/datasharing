//! `call`: what every function does, after what they share.
use super::compare::{kind_order, number_order, same_text, Pattern};
use super::convert::{finite, named, own, problem, r15, read, to_date, to_number, to_text, to_yes_no, TEXT_MAX};
use super::format::{self, round_at, Toward};
use super::{dates, find, Cells, Function, Kind, Now, Out, Trouble, V};
use crate::c1::ProblemCode;
use std::borrow::Cow;
use crate::maps::HashSet;

/// A list input: cells, or one value written directly.
#[derive(Clone, Copy)]
struct L<'a>(V<'a>);

impl<'a> L<'a> {
    fn size(self) -> (u32, u32) { match self.0 { V::List(c) => c.size(), _ => (1, 1) } }
    fn len(self) -> u64 { let (r, c) = self.size(); r as u64 * c as u64 }
    fn in_cells(self) -> bool { match self.0 { V::List(c) => c.from_cells(), _ => false } }
    fn get(self, row: u32, col: u32) -> V<'a> { match self.0 { V::List(c) => c.get(row, col), v => v } }
    /// Counting along the rows. `i` must be below `len`.
    fn at(self, i: u64) -> V<'a> { let w = self.size().1 as u64; self.get((i / w) as u32, (i % w) as u32) }
    fn all(self) -> impl Iterator<Item = V<'a>> { (0..self.len()).map(move |i| self.at(i)) }
    fn each(self, f: &mut dyn FnMut(V<'_>)) { match self.0 { V::List(c) => c.each(f), v => f(v) } }
}

struct Args<'a, 'n> { id: &'static Function, args: &'n [Option<V<'a>>], region: &'n str }

impl<'a> Args<'a, '_> {
    fn len(&self) -> usize { self.args.len() }
    /// An input left empty is blank.
    fn v(&self, i: usize) -> V<'a> { self.args.get(i).copied().flatten().unwrap_or(V::Blank) }
    fn given(&self, i: usize) -> bool { i < self.len() }
    fn list(&self, i: usize) -> L<'a> { L(self.v(i)) }
    fn number(&self, i: usize) -> Result<f64, Out> { to_number(self.v(i)) }
    /// A count or a place: decimals dropped. Huge ones stop at the ends of i64.
    fn whole(&self, i: usize, default: i64) -> Result<i64, Out> { if self.given(i) { Ok(self.number(i)? as i64) } else { Ok(default) } }
    fn text(&self, i: usize) -> Result<Cow<'a, str>, Out> { to_text(self.v(i), self.region) }
    fn yes_no(&self, i: usize, default: bool) -> Result<bool, Out> { if self.given(i) { to_yes_no(self.v(i)) } else { Ok(default) } }
    fn date(&self, i: usize) -> Result<dates::Parts, Out> { dates::parts(to_date(self.v(i))?).ok_or_else(|| problem(ProblemCode::Number)) }
    /// A single value of any kind.
    fn any(&self, i: usize) -> Result<V<'a>, Out> { match self.v(i) { V::List(_) => Err(problem(ProblemCode::Group)), v => Ok(v) } }
    fn bad(&self) -> Out { named(ProblemCode::Input, self.id.name) }
    fn missing(&self, value: V) -> Out { named(ProblemCode::None, &to_text(value, self.region).unwrap_or_default()) }
    fn result(&self, s: String) -> Result<Out, Out> {
        if s.len() > TEXT_MAX && s.encode_utf16().count() > TEXT_MAX { return Err(self.bad()); }
        Ok(Out::Text(s))
    }
    /// What this input is for.
    fn kind(&self, i: usize) -> Kind {
        let takes = self.id.takes;
        let head = takes.iter().take_while(|t| !t.repeats).count();
        let group = takes.iter().filter(|t| t.repeats).count();
        match takes.get(i) {
            Some(t) if i < head => t.kind,
            _ if group > 0 => takes[head + (i - head) % group].kind,
            _ => Kind::Any,
        }
    }
}

fn fits(f: &Function, n: usize) -> bool {
    let head = f.takes.iter().take_while(|t| !t.repeats).count();
    let group = f.takes.iter().filter(|t| t.repeats).count();
    let needed = f.takes.iter().filter(|t| !t.optional).count();
    if group == 0 { n >= needed && n <= f.takes.len() } else { n >= head + group && (n - head).is_multiple_of(group) }
}

fn lazy(f: &Function) -> bool { matches!(f.name, "IF" | "IFS" | "SWITCH" | "CHOOSE" | "IFERROR" | "IFNA") }

/// Problems first, the leftmost, then waiting. Aggregates do this for themselves, to read their cells once.
fn check(a: &Args) -> Result<(), Out> {
    let looks = a.id.name.starts_with("IS");
    let forgiving = a.id.name.starts_with("COUNT");
    let mut waiting = false;
    for i in 0..a.len() {
        let kind = a.kind(i);
        if kind == Kind::Lazy { continue; }
        let mut first: Option<Trouble> = None;
        let mut note = |v: V| match v {
            V::Problem(t) if first.is_none() => first = Some(t.clone()),
            V::Waiting => waiting = true,
            _ => {}
        };
        match a.v(i) {
            V::List(c) if kind == Kind::List => c.each(&mut note),
            v => note(v),
        }
        // Counting functions pass over problems in their lists; other functions look at theirs.
        if let Some(t) = first {
            if !(looks || forgiving && kind == Kind::List) { return Err(Out::Problem(t)); }
        }
    }
    if waiting { Err(Out::Waiting) } else { Ok(()) }
}

/// Visits every item of every input, keeping the rows `only` says yes to.
fn walk(a: &Args, only: Option<&dyn Cells>, forgiving: bool, mut f: impl FnMut(V<'_>, bool)) -> Result<(), Out> {
    for i in 0..a.len() {
        let list = a.list(i);
        let cells = list.in_cells();
        match only {
            Some(only) if cells => {
                let ((rows, cols), (r, c)) = (list.size(), only.size());
                if rows != r || (c != 1 && c != cols) { return Err(a.bad()); }
                let mut n = 0u64;
                list.each(&mut |v| {
                    let (row, col) = ((n / cols as u64) as u32, (n % cols as u64) as u32);
                    n += 1;
                    if row >= r { return; }
                    match to_yes_no(only.get(row, if c == 1 { 0 } else { col })) {
                        Ok(true) => f(v, true),
                        Ok(false) => {}
                        Err(Out::Problem(t)) => if !forgiving { f(V::Problem(&t), true) },
                        Err(_) => f(V::Waiting, true),
                    }
                });
            }
            _ => match list.0 { V::List(c) => c.each(&mut |v| f(v, cells)), v => f(v, cells) },
        }
    }
    Ok(())
}

/// What numbers() meets besides plain numbers.
#[derive(Default)]
struct Held { first: Option<Out>, later: Option<Out>, waiting: bool }

impl Held {
    /// Kept out of the loop over a million numbers.
    #[inline(never)]
    fn other(&mut self, v: V, cells: bool) -> Option<(f64, bool)> {
        if self.first.is_some() { return None; }
        match v {
            V::Date(x) if x.is_finite() => return Some((x, true)),
            V::Problem(t) => self.first = Some(Out::Problem(t.clone())),
            V::Waiting => self.waiting = true,
            V::Number(_) | V::Date(_) => self.first = Some(problem(ProblemCode::Number)),
            _ if cells => {}
            v => match to_number(v) {
                Ok(x) => return Some((x, false)),
                Err(e) => self.later = self.later.take().or(Some(e)),
            },
        }
        None
    }
}

/// The numbers among the inputs, each with whether it is a date: cells give only numbers and dates, what is written
/// directly is converted.
fn numbers(a: &Args, only: Option<&dyn Cells>, mut f: impl FnMut(f64, bool)) -> Result<(), Out> {
    let mut held = Held::default();
    let mut one = |v: V, cells: bool| match v {
        V::Number(x) if x.is_finite() && held.first.is_none() => f(x, false),
        v => if let Some((x, date)) = held.other(v, cells) { f(x, date) },
    };
    if only.is_some() { walk(a, only, false, one)? } else {
        // As `walk` does it, with one call less for each number.
        for i in 0..a.len() { let list = a.list(i); let cells = list.in_cells(); match list.0 { V::List(c) => c.each(&mut |v| one(v, cells)), v => one(v, cells) } }
    }
    match held.first {
        Some(e) => Err(e),
        None if held.waiting => Err(Out::Waiting),
        None => held.later.map_or(Ok(()), Err),
    }
}

/// COUNT and COUNTA.
fn count(a: &Args, only: Option<&dyn Cells>, filled: bool) -> Result<Out, Out> {
    let (mut n, mut waiting) = (0u64, false);
    walk(a, only, true, |v, cells| {
        waiting |= matches!(v, V::Waiting);
        let counts = match v {
            V::Number(_) | V::Date(_) => true,
            V::Blank => !cells,
            v => filled || (!cells && to_number(v).is_ok()),
        };
        n += counts as u64;
    })?;
    if waiting { Err(Out::Waiting) } else { Ok(Out::Number(n as f64)) }
}

fn aggregate(a: &Args, only: Option<&dyn Cells>) -> Result<Out, Out> {
    let name = a.id.name;
    let (mut n, mut all_dates) = (0u64, true);
    let value = match name {
        "SUM" => {
            let mut sum = 0.0;
            numbers(a, only, |x, _| sum += x)?;
            sum
        }
        "AVERAGE" => {
            let mut sum = 0.0;
            numbers(a, only, |x, d| { sum += x; n += 1; all_dates &= d; })?;
            if n == 0 { return Err(problem(ProblemCode::Div0)); }
            sum / n as f64
        }
        "MIN" | "MAX" => {
            let (mut low, mut high) = (f64::INFINITY, f64::NEG_INFINITY);
            numbers(a, only, |x, d| { low = low.min(x); high = high.max(x); n += 1; all_dates &= d; })?;
            if n == 0 { 0.0 } else if name == "MIN" { low } else { high }
        }
        "PRODUCT" => {
            let mut product = 1.0;
            numbers(a, only, |x, _| { product *= x; n += 1; })?;
            if n == 0 { 0.0 } else { product }
        }
        "MEDIAN" => {
            let mut all = Vec::new();
            numbers(a, only, |x, d| { all.push(x); all_dates &= d; })?;
            n = all.len() as u64;
            if all.is_empty() { return Err(problem(ProblemCode::Number)); }
            let half = all.len() / 2;
            let high = find::nth(&mut all, half);
            match all[..half].iter().copied().max_by(f64::total_cmp) {
                Some(low) if (n % 2) == 0 => { let m = (low + high) / 2.0; if m.is_finite() { m } else { low / 2.0 + high / 2.0 } }
                _ => high,
            }
        }
        _ => {
            // STDEV, by Welford's method.
            let (mut mean, mut squares) = (0.0, 0.0);
            numbers(a, only, |x, _| {
                n += 1;
                let d = x - mean;
                mean += d / n as f64;
                squares += d * (x - mean);
            })?;
            if n < 2 { return Err(problem(ProblemCode::Div0)); }
            (squares / (n - 1) as f64).sqrt()
        }
    };
    let value = finite(value)?;
    let date = n > 0 && all_dates && matches!(name, "MIN" | "MAX" | "MEDIAN" | "AVERAGE");
    Ok(if date { Out::Date(value) } else { Out::Number(value) })
}

/// A test as SUMIF and COUNTIF read it.
struct Criterion { how: crate::ir::How, target: Target }
enum Target { Blank, Number(f64), YesNo(bool), Text(String, Pattern) }

impl Criterion {
    fn new(a: &Args, v: V) -> Result<Criterion, Out> {
        use crate::ir::How::*;
        let plain = |target| Ok(Criterion { how: Same, target });
        let s = match v {
            V::Number(x) | V::Date(x) => return plain(Target::Number(finite(x)?)),
            V::YesNo(b) => return plain(Target::YesNo(b)),
            // As in Excel, an empty cell given as the test means 0.
            V::Blank => return plain(Target::Number(0.0)),
            V::Text(s) => s,
            v => return Err(own(v)),
        };
        let signs = [("<>", Differs), ("<=", AtMost), (">=", AtLeast), ("=", Same), ("<", Less), (">", More)];
        let (sign, rest) = signs.iter().find_map(|&(p, how)| s.strip_prefix(p).map(|r| (Some(how), r))).unwrap_or((None, s));
        let how = sign.unwrap_or(Same);
        let target = if rest.is_empty() && sign.is_some() {
            Target::Blank
        } else if let Some(x) = read(rest) {
            Target::Number(x)
        } else if rest.eq_ignore_ascii_case("true") || rest.eq_ignore_ascii_case("false") {
            Target::YesNo(rest.eq_ignore_ascii_case("true"))
        } else {
            Target::Text(rest.to_string(), Pattern::new(rest).ok_or_else(|| a.bad())?)
        };
        Ok(Criterion { how, target })
    }

    fn passes(&self, v: V, region: &str) -> bool {
        use crate::ir::How::*;
        if matches!(self.how, Same | Differs) {
            let is = match (&self.target, v) {
                (Target::Blank, v) => matches!(v, V::Blank),
                (Target::Number(n), V::Number(x) | V::Date(x)) => number_order(x, *n).is_eq(),
                (Target::Number(n), V::Text(s)) => read(s).is_some_and(|x| number_order(x, *n).is_eq()),
                (Target::YesNo(b), V::YesNo(x)) => *b == x,
                (Target::Text(_, p), V::Text(s)) => p.whole(s),
                (Target::Text(_, p), V::Blank) => p.is_empty(),
                _ => false,
            };
            return is == (self.how == Same);
        }
        let other = match &self.target { Target::Blank => return false, Target::Number(n) => V::Number(*n), Target::YesNo(b) => V::YesNo(*b), Target::Text(s, _) => V::Text(s) };
        kind_order(v, other, region).is_some_and(|o| match self.how { Less => o.is_lt(), More => o.is_gt(), AtMost => o.is_le(), _ => o.is_ge() })
    }
}

/// SUMIF, SUMIFS, AVERAGEIF, COUNTIF, COUNTIFS.
fn conditional(a: &Args) -> Result<Out, Out> {
    let name = a.id.name;
    let (items, first) = match name {
        "SUMIFS" => (Some(a.list(0)), 1),
        "SUMIF" | "AVERAGEIF" => (Some(a.list(if a.given(2) { 2 } else { 0 })), 0),
        _ => (None, 0),
    };
    let end = if matches!(name, "SUMIF" | "AVERAGEIF") { 2 } else { a.len() };
    let mut tests = Vec::new();
    for i in (first..end).step_by(2) {
        tests.push((a.list(i), Criterion::new(a, a.v(i + 1))?));
    }
    let shape = tests[0].0.size();
    // SUMIF and AVERAGEIF take items in the shape of where, from its top left corner.
    let strict = name == "SUMIFS";
    if tests.iter().any(|t| t.0.size() != shape) || (strict && items.is_some_and(|l| l.size() != shape)) { return Err(a.bad()); }
    let (mut n, mut sum, mut dates, mut used) = (0u64, 0.0, true, 0u64);
    for row in 0..shape.0 {
        for col in 0..shape.1 {
            if !tests.iter().all(|(l, t)| { let v = l.get(row, col); !matches!(v, V::Problem(_)) && t.passes(v, a.region) }) { continue; }
            n += 1;
            let Some(items) = items else { continue };
            let size = items.size();
            if row >= size.0 || col >= size.1 { continue; }
            let v = items.get(row, col);
            let x = match v {
                V::Number(x) => { dates = false; finite(x)? }
                V::Date(x) => finite(x)?,
                _ if items.in_cells() => continue,
                v => { dates = false; to_number(v)? }
            };
            sum += x;
            used += 1;
        }
    }
    Ok(match name {
        "COUNTIF" | "COUNTIFS" => Out::Number(n as f64),
        "AVERAGEIF" if used == 0 => problem(ProblemCode::Div0),
        "AVERAGEIF" => { let m = finite(sum / used as f64)?; if dates { Out::Date(m) } else { Out::Number(m) } }
        _ => Out::Number(finite(sum)?),
    })
}

/// Exact lookups: capitals ignored, blanks never, and only the same kind.
struct Wanted<'a> { value: V<'a>, pattern: Option<Pattern> }

impl<'a> Wanted<'a> {
    fn new(a: &Args, value: V<'a>, wildcards: bool) -> Result<Self, Out> {
        let pattern = match value { V::Text(s) if wildcards => Some(Pattern::new(s).ok_or_else(|| a.bad())?), _ => None };
        Ok(Wanted { value, pattern })
    }
    fn is(&self, v: V) -> bool {
        match (self.value, v) {
            (V::Number(x) | V::Date(x), V::Number(y) | V::Date(y)) => number_order(x, y).is_eq(),
            (V::Text(x), V::Text(y)) => match &self.pattern { Some(p) => p.whole(y), None => same_text(x, y) },
            (V::YesNo(x), V::YesNo(y)) => x == y,
            _ => false,
        }
    }
}

/// The last item at or below `value` (`way` 1), or at or above it (-1), looking through all.
fn nearest<'a>(len: u64, item: impl Fn(u64) -> V<'a>, value: V, way: i8, region: &str) -> Option<u64> {
    (0..len).rev().find(|&i| kind_order(item(i), value, region).is_some_and(|o| if way > 0 { o.is_le() } else { o.is_ge() }))
}

fn lookup(a: &Args) -> Result<Out, Out> {
    let name = a.id.name;
    if name == "INDEX" {
        let table = a.list(0);
        let (h, w) = table.size();
        let (mut row, mut col) = (a.whole(1, 1)?, a.whole(2, 1)?);
        if !a.given(2) && h == 1 { (row, col) = (1, row); }
        // 0 stands for the only one there is.
        if row == 0 && h == 1 { row = 1; }
        if col == 0 && w == 1 { col = 1; }
        if row < 1 || col < 1 || row > h as i64 || col > w as i64 { return Err(problem(ProblemCode::Gone)); }
        return Ok(own(table.get(row as u32 - 1, col as u32 - 1)));
    }
    let value = a.any(0)?;
    Ok(match name {
        "VLOOKUP" | "HLOOKUP" => {
            let table = a.list(1);
            let k = a.whole(2, 1)?;
            let near = a.yes_no(3, true)?;
            let down = name == "VLOOKUP";
            let (h, w) = table.size();
            let (long, wide) = if down { (h, w) } else { (w, h) };
            if k < 1 { return Err(a.bad()); }
            if k > wide as i64 { return Err(problem(ProblemCode::Gone)); }
            let at = |i: u32, j: u32| if down { table.get(i, j) } else { table.get(j, i) };
            let found = if near {
                nearest(long as u64, |i| at(i as u32, 0), value, 1, a.region).map(|i| i as u32)
            } else {
                let wanted = Wanted::new(a, value, true)?;
                (0..long).find(|&i| wanted.is(at(i, 0)))
            };
            own(at(found.ok_or_else(|| a.missing(value))?, k as u32 - 1))
        }
        "XLOOKUP" | "SEEK" => {
            let (place, give) = (a.list(1), a.list(2));
            if place.size() != give.size() { return Err(a.bad()); }
            let wanted = Wanted::new(a, value, false)?;
            match place.all().position(|v| wanted.is(v)) {
                Some(i) => own(give.at(i as u64)),
                None if a.given(3) => own(a.v(3)),
                None => a.missing(value),
            }
        }
        _ => {
            // MATCH and POSITION.
            let place = a.list(1);
            let how = if name == "MATCH" && a.given(2) { a.number(2)? } else if name == "MATCH" { 1.0 } else { 0.0 };
            let found = if how == 0.0 {
                let wanted = Wanted::new(a, value, name == "MATCH")?;
                place.all().position(|v| wanted.is(v)).map(|i| i as u64)
            } else {
                nearest(place.len(), |i| place.at(i), value, if how > 0.0 { 1 } else { -1 }, a.region)
            };
            found.map_or_else(|| a.missing(value), |i| Out::Number((i + 1) as f64))
        }
    })
}

/// Joins the items from input `from` on.
fn joined(a: &Args, from: usize, between: &str, skip: bool) -> Result<Out, Out> {
    let mut out = String::new();
    let (mut any, mut failed) = (false, None);
    for i in from..a.len() {
        a.list(i).each(&mut |v| {
            if failed.is_some() { return; }
            match to_text(v, a.region) {
                Ok(s) if skip && s.is_empty() => {}
                Ok(s) => {
                    if any { out.push_str(between); }
                    out.push_str(&s);
                    any = true;
                    // No need to go on once it can't fit.
                    if out.len() > TEXT_MAX * 3 { failed = Some(a.bad()); }
                }
                Err(e) => failed = Some(e),
            }
        });
    }
    match failed { Some(e) => Err(e), None => a.result(out) }
}

/// The characters that start in `from..to`, counted in UTF-16 units, so that pieces cut side by side make the whole.
fn units(s: &str, from: i64, to: i64) -> String {
    let mut at = 0;
    s.chars().filter(|c| { let start = at; at += c.len_utf16() as i64; start >= from && start < to }).collect()
}

fn len16(s: &str) -> i64 { s.encode_utf16().count() as i64 }

fn texts(a: &Args) -> Result<Out, Out> {
    let name = a.id.name;
    let simple = |s: &str, up: bool| -> String {
        s.chars().map(|c| {
            let other = if up { super::compare::single(c.to_uppercase()) } else { super::compare::single(c.to_lowercase()) };
            other.unwrap_or(c)
        }).collect()
    };
    match name {
        "TEXTJOIN" => {
            let between = a.text(0)?;
            let skip = a.yes_no(1, false)?;
            return joined(a, 2, &between, skip);
        }
        "CONCAT" => return joined(a, 0, "", false),
        "JOIN" => {
            let between = if a.given(1) { a.text(1)? } else { ", ".into() };
            let list = a.list(0);
            let one = [Some(list.0)];
            return joined(&Args { id: a.id, args: &one, region: a.region }, 0, &between, true);
        }
        "TEXT" => {
            let value = a.any(0)?;
            let form = a.text(1)?;
            return match format::apply(value, &form, a.region, true) {
                Ok(s) => a.result(s),
                Err(ProblemCode::Input) => Err(a.bad()),
                Err(code) => Err(problem(code)),
            };
        }
        "VALUE" => {
            return Ok(Out::Number(match a.any(0)? {
                v @ (V::Number(_) | V::Date(_) | V::Blank) => to_number(v)?,
                v => { let s = to_text(v, a.region)?; to_number(V::Text(&s))? }
            }));
        }
        "FIND" | "SEARCH" => {
            let (look, text) = (a.text(0)?, a.text(1)?);
            let start = a.whole(2, 1)?;
            if start < 1 || start - 1 > len16(&text) { return Err(a.bad()); }
            let mut at = 0;
            let from = text.char_indices().find(|(_, c)| { let s = at; at += c.len_utf16() as i64; s >= start - 1 }).map_or(text.len(), |(i, _)| i);
            let rest = &text[from..];
            let found = if name == "FIND" {
                find::first(rest, &look)
            } else {
                let chars: Vec<char> = rest.chars().collect();
                let pattern = Pattern::new(&look).ok_or_else(|| a.bad())?;
                pattern.search(&chars).map(|n| chars[..n].iter().map(|c| c.len_utf8()).sum())
            };
            let i = found.ok_or_else(|| a.bad())?;
            return Ok(Out::Number((len16(&text[..from + i]) + 1) as f64));
        }
        _ => {}
    }
    let text = a.text(0)?;
    match name {
        "LEN" => Ok(Out::Number(len16(&text) as f64)),
        "LEFT" | "RIGHT" => {
            let k = a.whole(1, 1)?;
            if k < 0 { return Err(a.bad()); }
            let all = len16(&text);
            a.result(if name == "LEFT" { units(&text, 0, k) } else { units(&text, all - k.min(all), all) })
        }
        "MID" => {
            let (start, k) = (a.whole(1, 1)?, a.whole(2, 0)?);
            if start < 1 || k < 0 { return Err(a.bad()); }
            a.result(units(&text, start - 1, (start - 1).saturating_add(k)))
        }
        "TRIM" => a.result(text.split(' ').filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ")),
        "UPPER" => a.result(simple(&text, true)),
        "LOWER" => a.result(simple(&text, false)),
        "PROPER" => {
            let mut inside = false;
            let out = text.chars().map(|c| {
                let other = if inside { super::compare::single(c.to_lowercase()) } else { super::compare::single(c.to_uppercase()) };
                inside = c.is_alphabetic();
                other.unwrap_or(c)
            }).collect();
            a.result(out)
        }
        _ => {
            // SUBSTITUTE.
            let (old, new) = (a.text(1)?, a.text(2)?);
            let which = if a.given(3) { Some(a.whole(3, 1)?) } else { None };
            if which.is_some_and(|k| k < 1) { return Err(a.bad()); }
            if old.is_empty() { return a.result(text.into_owned()); }
            match which {
                Some(k) => match find::Places::new(&text, &old).nth(k as usize - 1) {
                    Some(i) => a.result([&text[..i], &*new, &text[i + old.len()..]].concat()),
                    None => a.result(text.into_owned()),
                },
                None => {
                    let parts = find::split(&text, &old);
                    let n = parts.len() - 1;
                    if (text.len() - n * old.len()).saturating_add(n.saturating_mul(new.len())) > TEXT_MAX * 3 { return Err(a.bad()); }
                    a.result(parts.join(&*new))
                }
            }
        }
    }
}

/// The most items a list answer can have: a column's worth.
const ROWS: u64 = 1_048_576;

fn column(a: &Args, items: Vec<Out>) -> Result<Out, Out> {
    if items.len() as u64 > ROWS { return Err(a.bad()); }
    Ok(Out::List { rows: items.len() as u32, cols: 1, items })
}

#[derive(PartialEq, Eq, Hash)]
enum Key { Number(u64), YesNo(bool), Text(String) }

fn view(o: &Out) -> V<'_> {
    match o {
        Out::Number(x) => V::Number(*x),
        Out::Date(x) => V::Date(*x),
        Out::YesNo(b) => V::YesNo(*b),
        Out::Text(s) => V::Text(s),
        _ => V::Blank,
    }
}

fn lists(a: &Args) -> Result<Out, Out> {
    match a.id.name {
        "ITEM" => {
            let (list, k) = (a.list(0), a.whole(1, 1)?);
            if k < 1 || k as u64 > list.len() { return Err(a.bad()); }
            Ok(own(list.at(k as u64 - 1)))
        }
        "SPLIT" => {
            let (text, at) = (a.text(0)?, a.text(1)?);
            if at.is_empty() { return Err(a.bad()); }
            column(a, find::split(&text, &at).into_iter().map(|s| Out::Text(s.to_string())).collect())
        }
        name => {
            let down = name == "SORTED" && a.yes_no(1, false)?;
            let mut items = Vec::new();
            let mut seen = HashSet::default();
            let mut failed = None;
            a.list(0).each(&mut |v| {
                if matches!(v, V::Blank) || failed.is_some() { return; }
                if name == "UNIQUE" {
                    let key = match v {
                        V::Number(x) | V::Date(x) => Key::Number((r15(x) + 0.0).to_bits()),
                        V::YesNo(b) => Key::YesNo(b),
                        V::Text(s) => Key::Text(super::fold(s)),
                        _ => return,
                    };
                    if !seen.insert(key) { return; }
                }
                match own(v) {
                    e @ Out::Problem(_) => failed = Some(e),
                    o => items.push(o),
                }
            });
            if let Some(e) = failed { return Err(e); }
            if name == "SORTED" { crate::sort::by(&mut items, |x, y| super::sort_order(view(x), view(y), down, a.region)); }
            column(a, items)
        }
    }
}

fn math(a: &Args, now: &mut Now) -> Result<Out, Out> {
    let name = a.id.name;
    let mut random = || { let r = (now.random)(); if (0.0..1.0).contains(&r) { r } else { 0.0 } };
    let value = match name {
        "ROUND" | "ROUNDUP" | "ROUNDDOWN" => {
            let x = a.number(0)?;
            let toward = match name { "ROUND" => Toward::Nearest, "ROUNDUP" => Toward::Away, _ => Toward::Zero };
            round_at(x, a.whole(1, 0)?, toward)
        }
        "INT" => a.number(0)?.floor(),
        "ABS" => a.number(0)?.abs(),
        "SQRT" => a.number(0)?.sqrt(),
        "MOD" => {
            let (x, by) = (a.number(0)?, a.number(1)?);
            if by == 0.0 { return Err(problem(ProblemCode::Div0)); }
            let r = x % by;
            if r != 0.0 && (r < 0.0) != (by < 0.0) { r + by } else { r }
        }
        "POWER" => {
            let (x, to) = (a.number(0)?, a.number(1)?);
            if x == 0.0 && to == 0.0 { return Err(problem(ProblemCode::Number)); }
            if x == 0.0 && to < 0.0 { return Err(problem(ProblemCode::Div0)); }
            x.powf(to)
        }
        "RAND" => random(),
        "RANDOM" => {
            let low = if a.given(0) { a.number(0)? } else { 0.0 };
            let high = if a.given(1) { a.number(1)? } else { 1.0 };
            low + random() * (high - low)
        }
        _ => {
            // RANDBETWEEN.
            let (low, high) = (a.number(0)?.ceil(), a.number(1)?.floor());
            if low > high { return Err(problem(ProblemCode::Number)); }
            (low + (random() * (high - low + 1.0)).floor()).min(high)
        }
    };
    Ok(Out::Number(finite(value)?))
}

fn calendar(a: &Args, now: f64) -> Result<Out, Out> {
    let out_of_range = || problem(ProblemCode::Number);
    Ok(match a.id.name {
        "TODAY" => Out::Date(finite(now.floor())?),
        "NOW" => Out::Date(finite(now)?),
        "DATE" => {
            let (mut y, m, d) = (a.whole(0, 0)?, a.whole(1, 0)?, a.whole(2, 0)?);
            if (0..1900).contains(&y) { y += 1900; }
            if !(0..=9999).contains(&y) || m.unsigned_abs() > 1_000_000 || d.unsigned_abs() > 10_000_000 { return Err(out_of_range()); }
            let months = y * 12 + m - 1;
            let n = (dates::serial(months.div_euclid(12), months.rem_euclid(12) + 1, 1) + d - 1) as f64;
            if !(dates::FIRST..=dates::LAST).contains(&n) { return Err(out_of_range()); }
            Out::Date(n)
        }
        "YEAR" => Out::Number(a.date(0)?.year as f64),
        "MONTH" => Out::Number(a.date(0)?.month as f64),
        "DAY" => Out::Number(a.date(0)?.day as f64),
        "WEEKDAY" => {
            let day = a.date(0)?.weekday;
            Out::Number(match a.whole(1, 1)? { 1 => day + 1, 2 => (day + 6) % 7 + 1, 3 => (day + 6) % 7, _ => return Err(a.bad()) } as f64)
        }
        _ => {
            let (end, start) = (to_date(a.v(0))?, to_date(a.v(1))?);
            Out::Number(finite(end.floor() - start.floor())?)
        }
    })
}

/// AND and OR: every input is worked out, and blanks are passed over.
fn logic(a: &Args) -> Result<Out, Out> {
    let and = a.id.name == "AND";
    let (mut n, mut yes, mut failed) = (0u64, 0u64, None);
    for i in 0..a.len() {
        a.list(i).each(&mut |v| {
            if matches!(v, V::Blank) || failed.is_some() { return; }
            match to_yes_no(v) { Ok(b) => { n += 1; yes += b as u64 } Err(e) => failed = Some(e) }
        });
    }
    if let Some(e) = failed { return Err(e); }
    if n == 0 { return Err(a.bad()); }
    Ok(Out::YesNo(if and { yes == n } else { yes > 0 }))
}

fn run(a: &Args, only: Option<&dyn Cells>, now: &mut Now) -> Result<Out, Out> {
    let name = a.id.name;
    match name {
        "SUM" | "AVERAGE" | "MIN" | "MAX" | "MEDIAN" | "PRODUCT" | "STDEV" => return aggregate(a, only),
        "COUNT" | "COUNTA" => return count(a, only, name == "COUNTA"),
        _ => {}
    }
    check(a)?;
    Ok(match name {
        "COUNTBLANK" => {
            let mut n = 0u64;
            a.list(0).each(&mut |v| n += matches!(v, V::Blank | V::Text("")) as u64);
            Out::Number(n as f64)
        }
        "SUMIF" | "SUMIFS" | "AVERAGEIF" | "COUNTIF" | "COUNTIFS" => return conditional(a),
        // A list is looked at item by item by AND and OR, as their blank cells are.
        "AND" | "OR" => return logic(a),
        "NOT" => Out::YesNo(!to_yes_no(a.v(0))?),
        "TRUE" => Out::YesNo(true),
        "FALSE" => Out::YesNo(false),
        "ROUND" | "ROUNDUP" | "ROUNDDOWN" | "INT" | "MOD" | "ABS" | "SQRT" | "POWER" | "RAND" | "RANDBETWEEN" | "RANDOM" => return math(a, now),
        "VLOOKUP" | "HLOOKUP" | "XLOOKUP" | "INDEX" | "MATCH" | "SEEK" | "POSITION" => return lookup(a),
        "TODAY" | "NOW" | "DATE" | "YEAR" | "MONTH" | "DAY" | "WEEKDAY" | "DAYS" => return calendar(a, now.now),
        "ISBLANK" => Out::YesNo(matches!(a.v(0), V::Blank)),
        "ISNUMBER" => Out::YesNo(matches!(a.v(0), V::Number(_) | V::Date(_))),
        "ISTEXT" => Out::YesNo(matches!(a.v(0), V::Text(_))),
        // A range where one value is needed is itself a problem.
        "ISERROR" => Out::YesNo(matches!(a.v(0), V::Problem(_) | V::List(_))),
        "ISDATE" => Out::YesNo(matches!(a.v(0), V::Date(_))),
        "ITEM" | "UNIQUE" | "SORTED" | "SPLIT" => return lists(a),
        _ => return texts(a),
    })
}

pub fn call(func: u16, args: &[Option<V>], only: Option<&dyn Cells>, now: &mut Now) -> Out {
    let Some(id) = super::functions().get(func as usize) else { return named(ProblemCode::Function, &func.to_string()) };
    let a = Args { id, args, region: now.region };
    if lazy(id) || !fits(id, args.len()) || (only.is_some() && !id.can_where) { return a.bad(); }
    run(&a, only, now).unwrap_or_else(|e| e)
}
