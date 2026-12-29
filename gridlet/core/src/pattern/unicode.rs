//! Sets of characters, and what Unicode says about them: the tables behind `\p{…}`, `\w`, `\d`, `\s` and `(?i)`.
//!
//! unicode.bin holds the same data as version 16 of Unicode in the regex-syntax crate, from which `write_tables` in
//! tests/pattern.rs makes it. Nearly every set is close to some general categories or to another set, so only the places
//! where they differ are kept, as distances. In order:
//!
//! - general categories: how many stretches; then the category of each, one byte, and then the length of each,
//!   as the two pack better apart
//! - sets: how many; then for each the bytes it takes, what it starts from (0 and a mask of categories, or 1 + a set),
//!   and the places where it differs from that
//! - capitals: how many stretches; then for each the distance from the last, how many characters, the step between them,
//!   and how far their common form is: twice that, one more if it is below
//! - names, as text: a line for each property, its values apart by `|`, other names for the same thing by a space. The
//!   first is the property's own. The values are the sets in order.
use std::sync::OnceLock;

/// The places where a set begins and ends, in turn. Every set of characters is one list, so all that is done with them
/// is walking along two at once.
pub type Set = Vec<u32>;
const END: u32 = 0x11_0000;

pub fn has(set: &Set, c: u32) -> bool { set.partition_point(|&x| x <= c) % 2 == 1 }
/// Characters for which `keep` likes whether they are in `a` and in `b`.
pub fn both(a: &[u32], b: &[u32], keep: impl Fn(bool, bool) -> bool) -> Set {
    let (mut i, mut j, mut out) = (0, 0, vec![]);
    let mut on = false;
    if keep(false, false) { out.push(0); on = true }
    loop {
        let at = a.get(i).copied().unwrap_or(END).min(b.get(j).copied().unwrap_or(END));
        if at == END { break }
        while a.get(i) == Some(&at) { i += 1 }
        while b.get(j) == Some(&at) { j += 1 }
        if keep(i % 2 == 1, j % 2 == 1) != on {
            // What begins at 0 may end there.
            if out.last() == Some(&at) { out.pop(); } else { out.push(at) }
            on = !on;
        }
    }
    if on { out.push(END) }
    out
}
pub fn not(a: &Set) -> Set { both(a, &[], |a, _| !a) }
/// From first and last characters, in any order.
pub fn of(mut pairs: Vec<(u32, u32)>) -> Set {
    crate::sort::by_number(&mut pairs, |r| u64::from(r.0) << 32 | u64::from(r.1));
    let mut out: Set = vec![];
    for (a, b) in pairs { match out.last_mut() { Some(end) if a <= *end => *end = (*end).max(b + 1), _ => out.extend([a, b + 1]) } }
    out
}

static DATA: &[u8] = include_bytes!("unicode.bin");
fn next(at: &mut usize) -> u32 {
    let mut n = 0;
    for shift in (0..).step_by(7) { let b = DATA[*at]; *at += 1; n |= u32::from(b & 127) << shift; if b < 128 { break } }
    n
}
/// Where each part begins: every set's, then the one about capitals, then the names.
fn index() -> &'static (Vec<usize>, usize, usize) {
    static INDEX: OnceLock<(Vec<usize>, usize, usize)> = OnceLock::new();
    INDEX.get_or_init(|| {
        let mut at = 0;
        let n = next(&mut at);
        at += n as usize;
        for _ in 0..n { next(&mut at); }
        let sets = (0..next(&mut at)).map(|_| { let n = next(&mut at) as usize; at += n; at - n }).collect();
        let fold = at;
        for _ in 0..4 * next(&mut at) { next(&mut at); }
        (sets, fold, at)
    })
}
fn categories(mask: u32) -> Set {
    let (mut at, mut from, mut out) = (0, 0, vec![]);
    let n = next(&mut at) as usize;
    let kinds = &DATA[at..at + n];
    at += n;
    for kind in kinds {
        let end = from + next(&mut at);
        if mask >> kind & 1 != 0 { if out.last() == Some(&from) { out.pop(); } else { out.push(from) } out.push(end) }
        from = end;
    }
    out
}
fn set(n: usize) -> Set {
    let sets = &index().0;
    let mut at = sets[n];
    // The length of the set stands before it.
    let end = { let mut k = at - 1; while k > 0 && DATA[k - 1] >= 128 { k -= 1 } at + next(&mut k) as usize };
    let base = match next(&mut at) { 0 => categories(next(&mut at)), n => set(n as usize - 1) };
    let (mut differs, mut last) = (vec![], 0);
    while at < end { last += next(&mut at); differs.push(last) }
    both(&base, &differs, |a, b| a != b)
}

/// Names count without capitals, spaces, `-`, `_` and an `is` in front.
fn plain(name: &str) -> String {
    let b = name.as_bytes();
    let is = b.len() >= 2 && b[..2].eq_ignore_ascii_case(b"is");
    let out: String = b[if is { 2 } else { 0 }..].iter().filter(|b| b.is_ascii() && !b" _-".contains(b)).map(|b| b.to_ascii_lowercase() as char).collect();
    // Another name of `other`, not `is` and `c`.
    if is && out == "c" { "isc".into() } else { out }
}
/// The set for `\p{value}`, or for `\p{name=value}`. None if there is no such thing.
pub fn property(name: Option<&str>, value: &str) -> Option<Set> {
    let names = std::str::from_utf8(&DATA[index().2..]).ok()?;
    let (name, value) = (name.map(plain), plain(value));
    let is = |list: &str, word: &str| !word.is_empty() && list.split(' ').any(|w| w == word);
    let mut n = 0;
    for (i, line) in names.lines().enumerate() {
        let mut parts = line.split('|');
        let own = parts.next().unwrap_or("");
        // First come properties that are there or not, then categories and scripts, and these may go without their name.
        let here = match &name { Some(name) => i > 0 && is(own, name), None => i < 3 };
        for p in parts { if here && is(p, &value) { return Some(set(n)) } n += 1 }
    }
    None
}

/// Every character whose capitals or small letters matter, and the one that stands for all its forms.
fn forms(f: &mut dyn FnMut(u32, u32)) {
    let mut at = index().1;
    let mut c = 0;
    for _ in 0..next(&mut at) {
        c += next(&mut at);
        let (n, step, far) = (next(&mut at), next(&mut at), next(&mut at));
        for i in 0..n { let x = c + i * step; f(x, if far & 1 != 0 { x - far / 2 } else { x + far / 2 }) }
    }
}
/// With all other forms of each character, as capitals don't count.
pub fn folded(set: &Set) -> Set {
    let mut common = vec![];
    forms(&mut |c, to| if has(set, c) || has(set, to) { common.push((to, to)) });
    if common.is_empty() { return set.clone() }
    let common = of(common);
    let mut more = common.chunks(2).map(|r| (r[0], r[1] - 1)).collect::<Vec<_>>();
    forms(&mut |c, to| if has(&common, to) { more.push((c, c)) });
    both(set, &of(more), |a, b| a || b)
}
