//! JSON in and out, for the C1 types. c1.rs says what each type looks like; how it is read and written is all here, once,
//! so that a type costs a few calls and no code of its own.
//!
//! Text is gone through once and checked, which gives a list of where every value begins and ends (`Tape`). Types are then
//! read from that, their fields in any order. The cells of a big book are most of its text, so they are read at once and
//! kept beside the rest.
use crate::book::Filled;
use crate::c1::*;
use std::cell::Cell;

/// How deep brackets may go.
const DEEP: usize = 128;
/// Cells of a big book are kept in pieces of this many, so that no list of them has to be moved as it grows.
const PIECE: usize = 4096;

/// Any JSON, as its text.
#[derive(Clone, Debug, PartialEq)]
pub struct Any(pub String);

pub trait Json: Sized {
    /// Reads node `at`, which is 0 for a field that isn't there. If it is something else, the tape is told so and any value
    /// will do: with one way out at the end, no type needs code to let go of what it had read so far.
    fn read(t: &Tape, at: u32) -> Self;
    fn write(&self, w: &mut Writer);
}

/// Where a value or a key begins, and the number of the value after it.
#[derive(Clone, Copy)]
struct Node { at: u32, next: u32 }
pub struct Tape {
    bytes: Box<[u8]>,
    /// The first stands for nothing at all.
    nodes: Vec<Node>,
    /// How far it has been read, and the brackets still open there.
    i: usize,
    open: Vec<u32>,
    /// What comes next is a value, rather than what follows one.
    due: bool,
    /// Take the cells of each sheet apart, and whether it is in the middle of that.
    big: bool,
    inside: bool,
    pub cells: Vec<Vec<Vec<Filled>>>,
    /// Something wasn't what its type says.
    bad: Cell<bool>,
}

impl Tape {
    pub fn new(bytes: Box<[u8]>, big: bool) -> Tape { Tape { bytes, nodes: vec![Node { at: 0, next: 1 }], i: 0, open: vec![], due: true, big, inside: false, cells: vec![], bad: Cell::new(false) } }
    /// Nothing at all.
    pub fn empty() -> Tape { Tape::new(Box::new([]), false) }
    pub fn into_bytes(self) -> Box<[u8]> { self.bytes }
    /// One number of the whole, if that is an object that has it.
    pub fn number_of(&self, name: &str) -> Option<u32> { if self.nodes.len() == 1 { return None } self.good(|| self.get(self.fields(1, [name])[0])) }
    /// The whole text as one value.
    pub fn read<T: Json>(text: &[u8]) -> Option<T> {
        let mut t = Tape::new(text.into(), false);
        t.go(&mut || false)?;
        t.whole()
    }
    pub fn whole<T: Json>(&self) -> Option<T> { self.good(|| T::read(self, 1)) }
    fn good<T>(&self, f: impl FnOnce() -> T) -> Option<T> { self.bad.set(false); let v = f(); (!self.bad.get()).then_some(v) }
    fn or_bad<T: Default>(&self, v: Option<T>) -> T { v.unwrap_or_else(|| { self.bad.set(true); T::default() }) }

    /// Goes on until the end (true) or until it is `late`. None if this isn't JSON.
    pub fn go(&mut self, late: &mut dyn FnMut() -> bool) -> Option<bool> {
        if !self.scan(0, late)? { return Some(false) }
        // Nothing may follow.
        self.skip().is_none().then_some(true)
    }

    /// The next byte that isn't space.
    fn skip(&mut self) -> Option<u8> {
        loop {
            match *self.bytes.get(self.i)? { b' ' | b'\n' | b'\r' | b'\t' => self.i += 1, b => return Some(b) }
        }
    }
    fn eat(&mut self, b: u8) -> Option<()> { (self.skip()? == b).then(|| self.i += 1) }
    /// From a quote to after the one that ends it.
    fn string(&mut self) -> Option<()> {
        loop {
            self.i += 1;
            match *self.bytes.get(self.i)? {
                b'"' => { self.i += 1; return Some(()) }
                b'\\' => {
                    self.i += 1;
                    match *self.bytes.get(self.i)? {
                        b'"' | b'\\' | b'/' | b'b' | b'f' | b'n' | b'r' | b't' => {}
                        b'u' => { if !self.bytes.get(self.i + 1..self.i + 5)?.iter().all(u8::is_ascii_hexdigit) { return None } self.i += 4 }
                        _ => return None,
                    }
                }
                0..=0x1F => return None,
                _ => {}
            }
        }
    }
    fn digits(&mut self) -> Option<()> {
        let from = self.i;
        while self.bytes.get(self.i).is_some_and(u8::is_ascii_digit) { self.i += 1 }
        (self.i > from).then_some(())
    }
    fn number(&mut self) -> Option<()> {
        if self.bytes[self.i] == b'-' { self.i += 1 }
        // A zero in front stands alone.
        if self.bytes.get(self.i) == Some(&b'0') { self.i += 1 } else { self.digits()? }
        if self.bytes.get(self.i) == Some(&b'.') { self.i += 1; self.digits()? }
        if let Some(b'e' | b'E') = self.bytes.get(self.i) {
            self.i += 1;
            if let Some(b'+' | b'-') = self.bytes.get(self.i) { self.i += 1 }
            self.digits()?;
        }
        Some(())
    }
    fn word(&mut self, w: &[u8]) -> Option<()> { self.bytes[self.i..].starts_with(w).then(|| self.i += w.len()) }
    fn node(&mut self) -> usize { self.nodes.push(Node { at: self.i as u32, next: self.nodes.len() as u32 + 1 }); self.nodes.len() - 1 }
    fn key(&mut self) -> Option<()> {
        if self.skip()? != b'"' { return None }
        self.node();
        self.string()?;
        self.eat(b':')
    }
    /// Reads until only `base` brackets are open and no value is due. False if it stopped before, for being late.
    fn scan(&mut self, base: usize, late: &mut dyn FnMut() -> bool) -> Option<bool> {
        loop {
            if self.inside { if !self.some_cells(late)? { return Some(false) } }
            else if self.due {
                let b = self.skip()?;
                let n = self.node();
                match b {
                    b'{' | b'[' => {
                        if self.open.len() == DEEP { return None }
                        self.i += 1;
                        if self.skip()? == b + 2 { self.i += 1 }
                        else if self.big && b == b'[' && self.are_cells(n) { self.inside = true; self.cells.push(vec![]); continue }
                        else { self.open.push(n as u32); if b == b'{' { self.key()? } continue }
                    }
                    b'"' => self.string()?,
                    b't' => self.word(b"true")?,
                    b'f' => self.word(b"false")?,
                    b'n' => self.word(b"null")?,
                    _ => self.number()?,
                }
            }
            self.due = false;
            if self.open.len() == base { return Some(true) }
            let n = *self.open.last()? as usize;
            let bracket = self.bytes[self.nodes[n].at as usize];
            let b = self.skip()?;
            self.i += 1;
            if b == b',' { self.due = true; if bracket == b'{' { self.key()? } }
            else if b == bracket + 2 { self.open.pop(); self.nodes[n].next = self.nodes.len() as u32 }
            else { return None }
        }
    }

    // Cells of a big book

    /// Whether node `n` is `request.book.sheets[…].cells`. The key of a value is the node before it.
    fn are_cells(&self, n: usize) -> bool {
        self.open.len() == 5 && self.raw(n - 1) == b"\"cells\""
            && [(1, &b"\"request\""[..]), (2, b"\"book\""), (3, b"\"sheets\"")].iter().all(|&(k, name)| self.raw(self.open[k] as usize - 1) == name)
    }
    /// Cells up to the end of the list (true), or until it is late.
    fn some_cells(&mut self, late: &mut dyn FnMut() -> bool) -> Option<bool> {
        loop {
            let mut piece = Vec::with_capacity(PIECE);
            let mut more = true;
            while more && piece.len() < PIECE {
                let from = self.i;
                let c = match self.cell() { Some(c) => c, None => { self.i = from; self.odd_cell()? } };
                piece.push(c);
                more = self.skip()? == b',';
                if !more && self.bytes[self.i] != b']' { return None }
                self.i += 1;
            }
            if !more { piece.shrink_to_fit() }
            self.cells.last_mut()?.push(piece);
            if !more { self.inside = false; return Some(true) }
            if late() { return Some(false) }
        }
    }
    /// One value by itself: `f` reads it from the nodes, which are then forgotten.
    fn apart<T>(&mut self, f: impl FnOnce(&Tape, u32) -> T) -> Option<T> {
        let (n, base) = (self.nodes.len(), self.open.len());
        (self.inside, self.due) = (false, true);
        let v = self.scan(base, &mut || false).and_then(|_| self.good(|| f(self, n as u32)));
        self.inside = true;
        self.open.truncate(base);
        self.nodes.truncate(n);
        v
    }
    fn odd_cell(&mut self) -> Option<Filled> {
        self.apart(|t, n| {
            let f = t.fields(n, ["row", "col", "content", "style"]);
            Filled { row: t.get(f[0]), col: t.get(f[1]), content: t.get(f[2]), style: t.get::<Option<Style>>(f[3]).map(Box::new) }
        })
    }
    /// A cell as it is nearly always written. None for anything else, which may still be good.
    fn cell(&mut self) -> Option<Filled> {
        self.eat(b'{')?;
        self.word(b"\"row\":")?;
        let row = self.whole_number()?;
        self.word(b",\"col\":")?;
        let col = self.whole_number()?;
        let (mut content, mut style) = (None, None);
        if self.word(b",\"content\":").is_some() {
            content = Some(if self.word(b"{\"t\":\"number\",\"v\":").is_some() { let v = self.plain_number()?; self.word(b"}")?; Content::Number { v } }
                else if self.word(b"{\"t\":\"text\",\"v\":").is_some() { let v = self.plain_text()?; self.word(b"}")?; Content::Text { v } }
                else { self.apart(|t, n| t.get(n))? });
        }
        if self.word(b",\"style\":").is_some() { style = Some(Box::new(self.apart(|t, n| t.get(n))?)) }
        self.word(b"}")?;
        Some(Filled { row, col, content, style })
    }
    fn whole_number(&mut self) -> Option<u32> { let from = self.i; self.digits()?; whole(&self.bytes[from..self.i]) }
    fn plain_number(&mut self) -> Option<f64> { let from = self.i; self.number()?; float(&self.bytes[from..self.i]) }
    fn plain_text(&mut self) -> Option<String> { let from = self.i; self.word(b"\"")?; self.i = from; self.string()?; text(&self.bytes[from..self.i]) }

    // Reading types

    /// The text of a value that isn't a list or an object, or of a key.
    fn raw(&self, n: usize) -> &[u8] {
        if n == 0 { return b"" }
        let from = self.nodes[n].at as usize;
        let rest = &self.bytes[from..];
        let mut end = 1;
        if rest[0] == b'"' { while rest[end] != b'"' { end += if rest[end] == b'\\' { 2 } else { 1 } } end += 1 }
        else { while rest.get(end).is_some_and(|b| b.is_ascii_alphanumeric() || b"+-.".contains(b)) { end += 1 } }
        &rest[..end]
    }
    /// The first byte tells what kind of value it is.
    pub fn kind(&self, n: u32) -> u8 { if n == 0 { 0 } else { self.bytes[self.nodes[n as usize].at as usize] } }
    fn text(&self, n: u32) -> Option<String> { text(self.raw(n as usize)) }
    /// Which of these words a text is.
    pub fn choice(&self, n: u32, words: &[&str]) -> usize { self.or_bad(self.one_of(n, words)) }
    fn one_of(&self, n: u32, words: &[&str]) -> Option<usize> {
        let raw = self.raw(n as usize);
        let inner = raw.strip_prefix(b"\"")?.strip_suffix(b"\"")?;
        if inner.contains(&b'\\') { let t = text(raw)?; return words.iter().position(|w| *w == t) }
        words.iter().position(|w| w.as_bytes() == inner)
    }
    fn find(&self, n: u32, names: &[&str], out: &mut [u32]) -> Option<()> {
        if self.kind(n) != b'{' { return None }
        let (mut k, end) = (n + 1, self.nodes[n as usize].next);
        while k < end {
            // Names that nobody knows are passed over, but none may come twice.
            if let Some(i) = self.one_of(k, names) { if out[i] != 0 { return None } out[i] = k + 1 }
            k = self.nodes[k as usize + 1].next;
        }
        Some(())
    }
    /// Where these fields of an object are: 0 for those that aren't there.
    pub fn fields<const N: usize>(&self, n: u32, names: [&str; N]) -> [u32; N] {
        let mut out = [0; N];
        self.or_bad(self.find(n, &names, &mut out));
        out
    }
    /// The kind of an object, by the field that tells.
    pub fn tag(&self, n: u32, name: &str, words: &[&str]) -> usize { self.choice(self.fields(n, [name])[0], words) }
    pub fn get<T: Json>(&self, n: u32) -> T { T::read(self, n) }
    /// A field that may be left out, null, or set.
    pub fn twice<T: Json>(&self, n: u32) -> Option<Option<T>> { if n == 0 { None } else { Some(self.get(n)) } }
    /// The values in a list, or the keys of an object.
    pub fn each(&self, n: u32, bracket: u8, f: &mut dyn FnMut(u32)) {
        if self.kind(n) != bracket { return self.bad.set(true) }
        let (mut k, end) = (n + 1, self.nodes[n as usize].next);
        while k < end {
            f(k);
            k = self.nodes[if bracket == b'{' { k + 1 } else { k } as usize].next;
        }
    }
}

fn whole(raw: &[u8]) -> Option<u32> {
    if raw.is_empty() || raw.len() > 10 { return None }
    let mut n = 0u64;
    for b in raw { if !b.is_ascii_digit() { return None } n = n * 10 + u64::from(b - b'0') }
    u32::try_from(n).ok()
}
fn float(raw: &[u8]) -> Option<f64> {
    // Up to 15 digits, a whole number is exact at once.
    if (1..=15).contains(&raw.len()) && raw.iter().all(u8::is_ascii_digit) { return Some(raw.iter().fold(0u64, |n, b| n * 10 + u64::from(b - b'0')) as f64) }
    crate::num::parse(raw).filter(|v| v.is_finite())
}
/// A text without its quotes. None if it isn't Unicode, as with half of a pair.
fn text(raw: &[u8]) -> Option<String> {
    let raw = raw.strip_prefix(b"\"")?.strip_suffix(b"\"")?;
    if !raw.contains(&b'\\') { return std::str::from_utf8(raw).ok().map(str::to_string) }
    let mut out = Vec::with_capacity(raw.len());
    let mut i = 0;
    let hex = |i: usize| raw.get(i..i + 4)?.iter().try_fold(0, |n, &b| Some(n << 4 | (b as char).to_digit(16)?));
    while i < raw.len() {
        let mut b = raw[i];
        i += 1;
        if b == b'\\' {
            b = *raw.get(i)?;
            i += 1;
            b = match b {
                b'b' => 8, b'f' => 12, b'n' => b'\n', b'r' => b'\r', b't' => b'\t',
                b'u' => {
                    let mut c = hex(i)?;
                    i += 4;
                    if c & 0xFC00 == 0xD800 {
                        let low = raw[i..].starts_with(b"\\u").then(|| hex(i + 2))?? ^ 0xDC00;
                        if low >= 0x400 { return None }
                        c = 0x10000 + ((c & 0x3FF) << 10) + low;
                        i += 6;
                    }
                    out.extend_from_slice(char::from_u32(c)?.encode_utf8(&mut [0; 4]).as_bytes());
                    continue;
                }
                b => b,
            };
        }
        out.push(b);
    }
    String::from_utf8(out).ok()
}

#[derive(Default)]
pub struct Writer(pub Vec<u8>);
/// A value as JSON text.
pub fn written<T: Json>(v: &T) -> Vec<u8> { let mut w = Writer::default(); v.write(&mut w); w.0 }
impl Writer {
    pub fn raw(&mut self, s: &str) { self.0.extend_from_slice(s.as_bytes()) }
    pub fn text(&mut self, s: &str) {
        self.raw("\"");
        let mut from = 0;
        for (i, &b) in s.as_bytes().iter().enumerate() {
            let short = match b { b'"' | b'\\' => b, b'\n' => b'n', b'\r' => b'r', b'\t' => b't', 8 => b'b', 12 => b'f', 0..=0x1F => b'u', _ => continue };
            self.raw(&s[from..i]);
            self.0.extend_from_slice(&[b'\\', short]);
            if short == b'u' { let hex = |n: u8| b"0123456789abcdef"[n as usize]; self.0.extend_from_slice(&[b'0', b'0', hex(b >> 4), hex(b & 15)]) }
            from = i + 1;
        }
        self.raw(&s[from..]);
        self.raw("\"");
    }
    pub fn whole(&mut self, mut n: u64) {
        let mut digits = [0; 20];
        let mut i = 20;
        loop { i -= 1; digits[i] = b'0' + (n % 10) as u8; n /= 10; if n == 0 { break } }
        self.0.extend_from_slice(&digits[i..]);
    }
    pub fn number(&mut self, v: f64) {
        if !v.is_finite() { return self.raw("null") }
        // As short as can be, and with an exponent where that is much shorter.
        if v.abs() < 1e15 && v.trunc() == v && (v != 0.0 || v.is_sign_positive()) {
            if v < 0.0 { self.raw("-") }
            self.whole(v.abs() as u64);
            return self.raw(".0");
        }
        if !(1e-5..1e16).contains(&v.abs()) && v != 0.0 { return self.raw(&crate::num::with_exponent(v)) }
        self.raw(&crate::num::plain(v));
        if v.trunc() == v { self.raw(".0") }
    }
    /// The name of a field, with the comma or bracket in front.
    pub fn name(&mut self, name: &str) {
        if self.0.last() != Some(&b'{') { self.raw(",") }
        self.raw("\"");
        self.raw(name);
        self.raw("\":");
    }
    pub fn put<T: Json>(&mut self, name: &str, v: &T) { self.name(name); v.write(self) }
    /// A field that is left out when there is nothing to say.
    pub fn maybe<T: Json>(&mut self, name: &str, v: &Option<T>) { if let Some(v) = v { self.put(name, v) } }
    pub fn open(&mut self, tag: &str, word: &str) { self.raw("{"); if !tag.is_empty() { self.name(tag); self.text(word) } }
    pub fn close(&mut self) { self.raw("}") }
}

impl Json for u32 {
    fn read(t: &Tape, n: u32) -> u32 { t.or_bad(whole(t.raw(n as usize))) }
    fn write(&self, w: &mut Writer) { w.whole(u64::from(*self)) }
}
impl Json for i32 {
    fn read(t: &Tape, n: u32) -> i32 {
        let raw = t.raw(n as usize);
        let v = match raw.strip_prefix(b"-") { Some(raw) => whole(raw).map(|v| -i64::from(v)), None => whole(raw).map(i64::from) };
        t.or_bad(v.and_then(|v| i32::try_from(v).ok()))
    }
    fn write(&self, w: &mut Writer) { if *self < 0 { w.raw("-") } w.whole(u64::from(self.unsigned_abs())) }
}
impl Json for f64 {
    fn read(t: &Tape, n: u32) -> f64 { t.or_bad(float(t.raw(n as usize))) }
    fn write(&self, w: &mut Writer) { w.number(*self) }
}
impl Json for bool {
    fn read(t: &Tape, n: u32) -> bool { t.or_bad(match t.kind(n) { b't' => Some(true), b'f' => Some(false), _ => None }) }
    fn write(&self, w: &mut Writer) { w.raw(if *self { "true" } else { "false" }) }
}
impl Json for String {
    fn read(t: &Tape, n: u32) -> String { t.or_bad(t.text(n)) }
    fn write(&self, w: &mut Writer) { w.text(self) }
}
impl Json for Any {
    fn read(t: &Tape, n: u32) -> Any {
        if n == 0 { return Any(t.or_bad(None)) }
        // What no type could read isn't kept either.
        for k in n..t.nodes[n as usize].next {
            match t.kind(k) { b'"' => { t.get::<String>(k); } b'-' | b'0'..=b'9' => { t.get::<f64>(k); } _ => {} }
        }
        // Up to the last thing in it, and the brackets that close after that.
        let from = t.nodes[n as usize].at as usize;
        let mut end = from + 1;
        if let b'{' | b'[' = t.kind(n) {
            let mut deep = 1;
            while deep > 0 {
                match t.bytes[end] {
                    b'{' | b'[' => deep += 1,
                    b'}' | b']' => deep -= 1,
                    b'"' => { end += 1; while t.bytes[end] != b'"' { end += if t.bytes[end] == b'\\' { 2 } else { 1 } } }
                    _ => {}
                }
                end += 1;
            }
        } else { end = from + t.raw(n as usize).len() }
        Any(t.or_bad(std::str::from_utf8(&t.bytes[from..end]).ok().map(str::to_string)))
    }
    fn write(&self, w: &mut Writer) { w.raw(&self.0) }
}
impl<T: Json> Json for Option<T> {
    fn read(t: &Tape, n: u32) -> Option<T> { if matches!(t.kind(n), 0 | b'n') { None } else { Some(t.get(n)) } }
    fn write(&self, w: &mut Writer) { match self { Some(v) => v.write(w), None => w.raw("null") } }
}
impl<T: Json> Json for Vec<T> {
    fn read(t: &Tape, n: u32) -> Vec<T> {
        let mut out = vec![];
        t.each(n, b'[', &mut |k| out.push(t.get(k)));
        out
    }
    fn write(&self, w: &mut Writer) {
        w.raw("[");
        for (i, v) in self.iter().enumerate() { if i > 0 { w.raw(",") } v.write(w) }
        w.raw("]");
    }
}
/// Things by name, in the order of the names.
#[derive(Clone, Debug, PartialEq)]
pub struct Named<T>(Vec<(String, T)>);
impl<T: Json> Json for Named<T> {
    fn read(t: &Tape, n: u32) -> Self {
        let mut out: Vec<(String, T)> = vec![];
        t.each(n, b'{', &mut |k| out.push((t.get(k), t.get(k + 1))));
        // Of two with one name the last counts, so that one has to come first here.
        out.reverse();
        crate::sort::by(&mut out, |a, b| a.0.cmp(&b.0));
        out.dedup_by(|a, b| a.0 == b.0);
        Named(out)
    }
    fn write(&self, w: &mut Writer) {
        w.raw("{");
        for (i, (k, v)) in self.0.iter().enumerate() { if i > 0 { w.raw(",") } w.text(k); w.raw(":"); v.write(w) }
        w.raw("}");
    }
}

/// Tests take values apart, and put them together, with serde_json. It isn't in what ships.
#[cfg(not(target_arch = "wasm32"))]
macro_rules! for_tests { ($($t:ty)*) => { $(
    impl serde::Serialize for $t {
        fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
            serde_json::from_slice::<serde_json::Value>(&$crate::json::written(self)).map_err(serde::ser::Error::custom)?.serialize(s)
        }
    }
    impl<'de> serde::Deserialize<'de> for $t {
        fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<$t, D::Error> {
            let v = serde_json::Value::deserialize(d)?;
            $crate::json::Tape::read(v.to_string().as_bytes()).ok_or_else(|| serde::de::Error::custom(concat!("not a ", stringify!($t))))
        }
    }
)* } }
#[cfg(not(target_arch = "wasm32"))]
pub(crate) use for_tests;
