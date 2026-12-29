//! src/pattern against the regex crate, which C1 names for the syntax of patterns.
use gridlet_core::pattern::{unicode, Pattern};
use regex::Regex;
use regex_syntax::hir::{Class, HirKind};

/// What the crate says `\p{…}` holds.
fn theirs(name: &str) -> Option<unicode::Set> {
    match regex_syntax::parse(&format!(r"[\p{{{name}}}]")).ok()?.kind() {
        // A class of one character is held as text.
        HirKind::Literal(l) => { let c = std::str::from_utf8(&l.0).ok()?.chars().next()? as u32; Some(vec![c, c + 1]) }
        HirKind::Class(Class::Unicode(c)) => Some(unicode::of(c.ranges().iter().map(|r| (r.start().into(), r.end().into())).collect())),
        HirKind::Class(Class::Bytes(c)) => Some(unicode::of(c.ranges().iter().map(|r| (r.start().into(), r.end().into())).collect())),
        _ => None,
    }
}
/// No character is half of a pair, so it doesn't matter who holds those.
fn whole(s: unicode::Set) -> unicode::Set { unicode::both(&s, &[0xD800, 0xE000], |a, b| a && !b) }
fn ours(name: &str) -> Option<unicode::Set> {
    let split = name.split_once(['=', ':']);
    match split { Some((n, v)) => unicode::property(Some(n), v), None => unicode::property(None, name) }
}

struct Dice(u64);
impl Dice {
    fn roll(&mut self, n: usize) -> usize { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; (self.0 % n as u64) as usize }
    fn of<T: Copy>(&mut self, list: &[T]) -> T { list[self.roll(list.len())] }
}
fn same(pattern: &str, texts: &[&str]) {
    match (Regex::new(pattern), Pattern::new(pattern)) {
        (Ok(a), Some(b)) => for t in texts { assert_eq!(a.is_match(t), b.is_match(t), "{pattern:?} on {t:?}") },
        (a, b) => assert_eq!(a.is_ok(), b.is_some(), "whether {pattern:?} is valid: {a:?}"),
    }
}

#[test]
fn every_property() {
    let data = include_bytes!("../src/pattern/unicode.bin");
    let names = String::from_utf8_lossy(data);
    let lines: Vec<Vec<Vec<&str>>> = names[names.find("ahex").unwrap()..].lines().map(|l| l.split('|').map(|w| w.split(' ').collect()).collect()).collect();
    let mut words: Vec<String> = ["", "is", "isc", "c", "Is_Greek", "is greek", "GREEK", "lower_case-LETTER", "L&", "nope", "sc=", "=x", "gc=nope", "nope=lu", "age", "block", "blk=basiclatin", "lb", "gc", "sc", "cf", "lc", "scx", "wb", "sc:Latin", "any", "gc=any", "sc=any", "é", "lué"].map(String::from).into();
    for (i, line) in lines.iter().enumerate() {
        for v in line.iter().flatten().filter(|v| !v.is_empty()) {
            words.push(v.to_string());
            for own in &line[0] { if i > 0 && !own.is_empty() { words.push(format!("{own}={v}")) } }
        }
    }
    assert!(words.len() > 1500, "{}", words.len());
    for w in &words { assert_eq!(ours(w).map(whole), theirs(w).map(whole), "{w}") }
}

#[test]
fn capitals() {
    for c in (0..0x11_0000).filter_map(char::from_u32) {
        let one = [u32::from(c), u32::from(c) + 1].to_vec();
        let mut theirs = regex_syntax::hir::ClassUnicode::new([regex_syntax::hir::ClassUnicodeRange::new(c, c)]);
        // Going through all the pairs for each character would take minutes.
        if c.to_lowercase().eq([c]) && c.to_uppercase().eq([c]) && u32::from(c) % 101 != 0 { continue }
        theirs.case_fold_simple();
        assert_eq!(unicode::folded(&one), unicode::of(theirs.ranges().iter().map(|r| (r.start().into(), r.end().into())).collect()), "{c:?}");
    }
}

const TEXTS: [&str; 40] = ["", "a", "A", "b", "ab", "aab", "abab", "ba", "é", "É", "ß", "ſ", "k", "K", "σ", "ς", "Σ", "1", "٣", "12", "a1", "a b", " ", "\n", "a\n", "\na", "\r\n", "a\r\nb", "a\nb", "\u{a0}", "漢字", "नि", "-", "]", "^", "#", "a#b", "_", "x-1", "😀"];

#[test]
fn by_hand() {
    let good = [
        "", "a|b", "|", "a||b", "(a)(b)", "()", "(|a)+", "(a*)*b", "(?:a|b)*?ab", "a{2}", "a{0}", "a{0,}", "a{1,2}b", "a{ 1 , 2 }", "(?x)a { 1 , 2 }", "(?:){9999999}", "(^)*a", "[a-c]+", "[^a]", "[]a]", "[^]a]", "[-a]", "[--a]", "[a-]", "[a&&b]",
        "[a-z&&[^b]]+", "[a-z--b]", "[a-z~~b-d]", "[a-z&&]", "[&&a]", "[&]", "[a&b]", "[~-]", "[[:alpha:]]", "[[:^alpha:]]", "[[:nope:]]", "[:alpha:]", "[[:alpha:]-z]", r"[\]]", r"[\w-]", r"[a\-z]", r"\d", r"\D", r"\s\S", r"\w+", r"\W", r"\pL", r"\PL", r"\p{Greek}", r"\P{Greek}",
        r"\p{sc=Greek}", r"\p{sc!=Greek}", r"\P{sc!=Greek}", r"\p{Lu}", r"(?i)\p{Lu}", r"(?i)\P{Lu}", r"(?i)k", "(?i)ß", "(?i)[k]", "(?i)[^k]", "(?i:s)s", "(?i)σ", "a(?i)b|A", "(?i)a(?-i)b", "(?i-s:a.b)", "(?s).", ".", "(?R).", "(?m)^a$", "(?mR)^a$", "(?mR)^$", "^$", "$^", r"\Aa\z",
        r"\ba\b", r"\Ba", r"\b{start}a", r"\b{end}", r"\b{start-half}a", r"\ba\b{end-half}", r"\<a\>", r"\b{2}", r"(?-u)\w", r"(?-u)\b", r"(?-u)\B", "(?-u)é", r"(?-u)\x{E9}", "(?i-u)k", "(?i-u)[k]", "(?-u)[a-z&&[b]]", r"\x41", r"\x{ 4 1 }", r"\x{000000000041}", r"\u0041", r"\U00000041", r"\u{1F600}",
        r"\%\-\#\&\~\ \/", r"\a\f\t\n\r\v", "(?x) a b # note", "(?x)a#b\nb", "(?x)[a # b\n]", "(?x)[a - b]", "(?x)[a - ]", "(?x)[a - #\n]", "(?x)[a-#x\nb]", r"(?x)\x 4 1", "(?x)( ?:a)", "(?x) (?P<n>a)", "(?P<n>a)(?<m>b)", "(?<_a.b[1]>a)", "(?U)a+?", "a??", "a+?", "漢+", "(?i)", "(?i:)", "(?i)|a",
        "(((((a)))))", "((?i))*a", "a**", "a+*", "x{2}{3}", r"\p{L}{2}", r"(?:\w\w)*", "{", "a{", "a{}", "a{,2}", "a{2", "a{2,1}", "a{1,", "*", "+a", "a|*", "(", ")", "a)", "(a", "(?", "(?)", "(?:", "(?i", "(?-)", "(?-:a)", "(?i-)", "(?ii)", "(?i-i)", "(?--i)", "(?q)", "(?i)*", "(?=a)", "(?!a)", "(?<=a)", "(?<!a)",
        "(?<>a)", "(?<1>a)", "(?<a", "(?<a>a)(?<a>b)", "(?<a b>a)", "[", "[]", "[^]", "[a", "[b-a]", r"[\d-a]", r"[a-\d]", r"[\b]", "[a--", "[[a]", r"\", r"\1", r"\8", r"\e", r"\é", r"\x4", r"\x{}", r"\x{D800}", r"\x{110000}", r"\xZZ", r"\p", r"\p{", r"\p{}", r"\p{nope}", r"\p\", r"\b{", r"\b{x", r"\b{nope}", r"\b{start",
        r"(?-u)\W", r"(?-u)\xE9", "(?-u).", "(?-u)[^a]", "(?-u)[é]", r"(?-u)\pL", "(?-u)[[:^alpha:]]", r"(?-u)[\S&&a]", r"\Z", "a{4294967296}", "a{99999999}", r"(\w{500}){500}", "a)|(b", "(?x)a # b",
    ];
    for p in good { same(p, &TEXTS); same(&format!("^(?:{p})$"), &TEXTS) }
    // Without optimization so many levels take more room than a test has by itself.
    let deep = || for n in [60, 124, 125, 126, 248, 249, 250, 251, 300] {
        same(&format!("{}a{}", "(".repeat(n), ")".repeat(n)), &["a", "b"]);
        same(&format!("{}ab{}", "(".repeat(n), ")".repeat(n)), &["ab", "b"]);
        same(&format!("{}a{}", "(a|".repeat(n), ")".repeat(n)), &["a", "b"]);
        same(&format!("{}a{}", "[".repeat(n), "]".repeat(n)), &["a", "b"]);
        same(&format!("{}a{}", "[b".repeat(n), "]".repeat(n)), &["a", "c"]);
        same(&format!("[a{}]", "&&a".repeat(n)), &["a", "b"]);
        same(&format!("a{}", "*".repeat(n)), &["a", "b"]);
    };
    std::thread::Builder::new().stack_size(1 << 24).spawn(deep).unwrap().join().unwrap();
}

#[test]
fn at_random() {
    let parts = [
        "a", "b", "A", "k", "é", "ß", "1", " ", "\n", "-", "_", "]", "^", "$", ".", "|", "|", "(", "(", ")", ")", ")", "(?:", "(?i)", "(?i:", "(?x)", "(?x:", "(?s)", "(?m)", "(?mR)", "(?-u)", "(?-u:", "(?-x)", "(?<n>", "*", "+", "?", "??", "{2}", "{1,}", "{0,2}", "{", "}", ",", "[", "[", "[^", "]", "]", "[a-c]", "[^a]", "&&", "--", "~~", "[:alpha:]", "[[:^digit:]a]", "&",
        r"\d", r"\w", r"\s", r"\W", r"\S", r"\D", r"\pL", r"\P{Greek}", r"\p{Lu}", r"\b", r"\B", r"\b{start}", r"\<", r"\>", r"\A", r"\z", r"\n", r"\x41", r"\x{e9}", r"\xE9", r"\.", r"\-", r"\]", "#", ":", "=", "!", "<", "漢", "#b\n",
    ];
    let letters = ["a", "b", "A", "K", "k", "\u{212a}", "é", "É", "ß", "1", "٣", " ", "\n", "\r", "-", "_", "漢", "Σ", "#"];
    let mut valid = 0;
    let rounds = std::env::var("GRIDLET_ROUNDS").ok().and_then(|n| n.parse().ok()).unwrap_or(30_000);
    // Another number of rounds is another set of patterns.
    let mut d = Dice(0x9E37_79B9_7F4A_7C15 ^ rounds as u64);
    for _ in 0..rounds {
        let mut p: String = (0..d.roll(9) + 1).map(|_| d.of(&parts)).collect();
        // Many would only lack the end of something.
        if d.roll(2) == 0 { let n = p.matches('(').count().saturating_sub(p.matches(')').count()); p += &")".repeat(n) }
        let texts: Vec<String> = (0..12).map(|_| (0..d.roll(6)).map(|_| d.of(&letters)).collect()).collect();
        let texts: Vec<&str> = texts.iter().map(String::as_str).collect();
        if Pattern::new(&p).is_some() { valid += 1 }
        same(&p, &texts);
        same(&format!("^(?:{p})$"), &texts);
    }
    assert!(valid > rounds / 5, "{valid} of {rounds} were valid");
}

/// Makes src/pattern/unicode.bin. The names aren't in the crate's API, so: REGEX_SYNTAX=…/regex-syntax-0.8.12 cargo test
/// --test pattern write_tables -- --ignored
#[test]
#[ignore = "only for a new version of Unicode"]
fn write_tables() {
    let read = |f: &str| std::fs::read_to_string(format!("{}/src/unicode_tables/{f}.rs", std::env::var("REGEX_SYNTAX").unwrap())).unwrap();
    // Pairs of names, the second the one in full, under the property they belong to.
    let quoted = |s: &str| -> Vec<String> { s.split('"').skip(1).step_by(2).map(String::from).collect() };
    let names = quoted(read("property_names").split_once("PROPERTY_NAMES").unwrap().1);
    let values = read("property_values").split_whitespace().collect::<String>();
    let of_property = |p: &str| -> Vec<(String, String)> {
        let body = values.split_once(&format!("(\"{p}\",&[")).unwrap_or_else(|| panic!("{p}")).1;
        let q = quoted(body.split(']').next().unwrap());
        q.chunks(2).map(|c| (c[0].clone(), c[1].clone())).collect()
    };
    // Each value once, with all its names.
    let grouped = |pairs: &[(String, String)]| { let mut out: Vec<(String, Vec<String>)> = vec![]; for (n, full) in pairs { match out.iter_mut().find(|g| g.0 == *full) { Some(g) => g.1.push(n.clone()), None => out.push((full.clone(), vec![n.clone()])) } } out };
    let names: Vec<(String, String)> = names.chunks(2).map(|c| (c[0].clone(), c[1].clone())).collect();

    let mut data = vec![];
    let put = |data: &mut Vec<u8>, mut n: u32| { while n > 127 { data.push(n as u8 | 128); n >>= 7 } data.push(n as u8) };
    let categories = grouped(&of_property("General_Category"));
    let single: Vec<&str> = ["Lu", "Ll", "Lt", "Lm", "Lo", "Mn", "Mc", "Me", "Nd", "Nl", "No", "Pc", "Pd", "Ps", "Pe", "Pi", "Pf", "Po", "Sm", "Sc", "Sk", "So", "Zs", "Zl", "Zp", "Cc", "Cf", "Co"].to_vec();
    let sets: Vec<unicode::Set> = single.iter().map(|s| theirs(&format!("gc={s}")).unwrap()).collect();
    let mut runs: Vec<(u32, u32)> = vec![];
    // What is in none is number 28: characters that aren't there yet.
    for c in 0..0x11_0000 { let k = sets.iter().position(|s| unicode::has(s, c)).unwrap_or(28) as u32; match runs.last_mut() { Some(r) if r.0 == k => r.1 += 1, _ => runs.push((k, 1)) } }
    put(&mut data, runs.len() as u32);
    data.extend(runs.iter().map(|r| r.0 as u8));
    for r in &runs { put(&mut data, r.1) }

    let mut lines = vec![];
    let mut all: Vec<unicode::Set> = vec![];
    let flags: Vec<_> = grouped(&names).into_iter().filter(|(full, _)| theirs(full).is_some() && !["Any", "Script", "General_Category"].contains(&full.as_str())).filter(|(_, own)| own.iter().any(|n| theirs(n).is_some())).collect();
    let mut line = String::new();
    for (full, own) in &flags { all.push(theirs(full).unwrap()); line += &format!("|{}", own.iter().filter(|n| theirs(n) == theirs(full)).cloned().collect::<Vec<_>>().join(" ")) }
    lines.push(line);
    for p in ["General_Category", "Script", "Script_Extensions", "Age", "Grapheme_Cluster_Break", "Sentence_Break", "Word_Break"] {
        let own: Vec<String> = names.iter().filter(|n| n.1 == p).map(|n| n.0.clone()).collect();
        let mut line = own.join(" ");
        let mut list = if p == "General_Category" { categories.clone() } else { grouped(&of_property(if p == "Script_Extensions" { "Script" } else { p })) };
        if p == "General_Category" { for n in ["any", "assigned", "ascii"] { list.retain(|l| !l.1.iter().any(|x| x == n)); list.push((n.into(), vec![n.into()])) } }
        for (full, own) in list {
            let Some(s) = theirs(&format!("{}={full}", names.iter().find(|n| n.1 == p).unwrap().0)) else { eprintln!("nothing for {p}={full}"); continue };
            all.push(s);
            line += &format!("|{}", own.join(" "));
        }
        lines.push(line);
    }
    let categories_of = |mask: u32| { let mut at = 0; let mut pairs = vec![]; for (k, n) in &runs { if mask >> k & 1 != 0 { pairs.push((at, at + n - 1)) } at += n } unicode::of(pairs) };
    let size = |s: &unicode::Set| s.len();
    put(&mut data, all.len() as u32);
    for i in 0..all.len() {
        let s = whole(all[i].clone());
        // The categories of which most is in the set, or all of an earlier set if that is closer.
        let mut mask = 0;
        let (mut at, mut counts) = (0, [(0u32, 0u32); 29]);
        for (k, n) in &runs {
            // Counted by stretches rather than characters, as those are what costs.
            let inside = (at..at + n).step_by((*n as usize / 64).max(1)).filter(|&c| unicode::has(&s, c)).count() as f64 / (at..at + n).step_by((*n as usize / 64).max(1)).count() as f64;
            if inside > 0.5 { counts[*k as usize].0 += 1 } else { counts[*k as usize].1 += 1 }
            at += n;
        }
        for (k, c) in counts.iter().enumerate() { if c.0 > c.1 { mask |= 1 << k } }
        let xor = |b: &unicode::Set| unicode::both(&s, b, |a, b| a != b);
        let mut best = (0, mask, xor(&categories_of(mask)));
        for k in 0..29 { let m = best.1 ^ (1 << k); let x = xor(&categories_of(m)); if size(&x) < size(&best.2) { best = (0, m, x) } }
        for (j, earlier) in all[..i].iter().enumerate() { let x = xor(&whole(earlier.clone())); if size(&x) < size(&best.2) { best = (j as u32 + 1, 0, x) } }
        let mut own = vec![];
        put(&mut own, best.0);
        if best.0 == 0 { put(&mut own, best.1) }
        let mut last = 0;
        for x in &best.2 { put(&mut own, x - last); last = *x }
        put(&mut data, own.len() as u32);
        data.extend(own);
    }

    // Characters by the smallest of their forms, in stretches where the distance stays the same.
    let mut forms: Vec<(u32, i64)> = vec![];
    for c in (0..0x11_0000).filter_map(char::from_u32) {
        let mut s = regex_syntax::hir::ClassUnicode::new([regex_syntax::hir::ClassUnicodeRange::new(c, c)]);
        s.case_fold_simple();
        let first = u32::from(s.ranges()[0].start());
        if first != u32::from(c) { forms.push((c.into(), i64::from(first) - i64::from(u32::from(c)))) }
    }
    let mut stretches: Vec<(u32, u32, u32, i64)> = vec![];
    for (c, far) in forms {
        match stretches.last_mut() {
            Some((from, n, step, f)) if *f == far && (*n == 1 && c - *from <= 2 || *n > 1 && c == *from + *n * *step) => { if *n == 1 { *step = c - *from } *n += 1 }
            _ => stretches.push((c, 1, 1, far)),
        }
    }
    put(&mut data, stretches.len() as u32);
    let mut last = 0;
    for (from, n, step, far) in stretches { for x in [from - last, n, step, far.unsigned_abs() as u32 * 2 + u32::from(far < 0)] { put(&mut data, x) } last = from }
    data.extend(lines.join("\n").bytes());
    std::fs::write("src/pattern/unicode.bin", data).unwrap();
}
