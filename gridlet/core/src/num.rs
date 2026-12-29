//! Numbers from decimal digits and back, exactly as Rust's standard library does it, bit for bit; the test below and
//! tests/num.rs hold them against each other. The library's own takes 25 KB to download, most of it for tables. Here one
//! table does for both ways, and it is worked out the first time it is needed.
//!
//! Both ways are a multiplication by a power of ten of which 128 bits are known. That nearly always settles the rounding.
//! Where it doesn't, as at an exact half, whole numbers of any length do.
use std::cmp::Ordering;
use std::sync::OnceLock;

/// The most the exponent of ten can be, either way.
const MOST: i32 = 345;
/// Powers of ten that are exact.
const EXACT: [f64; 23] = { let mut t = [1.0; 23]; let mut i = 1; while i < 23 { t[i] = t[i - 1] * 10.0; i += 1 } t };

/// A whole number of any length, smallest part first.
struct Big(Vec<u32>);
impl Big {
    fn new(n: u64) -> Big { let mut b = Big(vec![n as u32, (n >> 32) as u32]); b.trim(); b }
    fn trim(&mut self) { while self.0.last() == Some(&0) { self.0.pop(); } }
    /// Times `by`, plus `more`.
    fn times(&mut self, by: u32, more: u32) {
        let mut over = u64::from(more);
        for d in &mut self.0 { over += u64::from(*d) * u64::from(by); *d = over as u32; over >>= 32 }
        if over > 0 { self.0.push(over as u32) }
    }
    fn times_five(&mut self, mut power: u32) { while power > 0 { let n = power.min(13); self.times(5u32.pow(n), 0); power -= n } }
    fn fifth(&mut self) {
        let mut left = 0;
        for d in self.0.iter_mut().rev() { left = left << 32 | u64::from(*d); *d = (left / 5) as u32; left %= 5 }
        self.trim();
    }
    fn shift(&mut self, bits: u32) {
        self.times(1 << (bits % 32), 0);
        self.0.splice(0..0, std::iter::repeat_n(0, bits as usize / 32));
    }
    fn cmp(&self, other: &Big) -> Ordering { self.0.len().cmp(&other.0.len()).then_with(|| self.0.iter().rev().cmp(other.0.iter().rev())) }
    /// The first 128 bits, from the first that is 1.
    fn top(&self) -> u128 {
        let part = |i: usize| self.0.len().checked_sub(i).map_or(0, |i| u128::from(self.0[i]));
        let (whole, next) = (part(1) << 96 | part(2) << 64 | part(3) << 32 | part(4), part(5) as u32);
        let gap = whole.leading_zeros();
        whole << gap | u128::from(u64::from(next) << gap >> 32)
    }
}
/// `a` times ten to `ten`, against `b` times two to `two`.
fn against(mut a: Big, ten: i32, b: u64, two: i32) -> Ordering {
    let mut b = Big::new(b);
    if ten > 0 { a.times_five(ten as u32) } else { b.times_five(-ten as u32) }
    if ten > two { a.shift((ten - two) as u32) } else { b.shift((two - ten) as u32) }
    a.cmp(&b)
}

/// The first 128 bits of ten to `q`, the rest cut off, and the power of two that goes with them.
fn power(q: i32) -> (u128, i32) {
    static TABLE: OnceLock<Vec<u128>> = OnceLock::new();
    let table = TABLE.get_or_init(|| {
        let mut all = vec![0; 2 * MOST as usize + 1];
        let mut up = Big::new(1);
        // Long enough that a fifth of a fifth, and so on, still has all the bits wanted.
        let mut down = Big::new(1);
        down.shift(1120);
        for i in 0..=MOST as usize {
            all[MOST as usize - i] = down.top();
            all[MOST as usize + i] = up.top();
            up.times(5, 0);
            down.fifth();
        }
        all
    });
    (table[(q + MOST) as usize], ((217_706 * q) >> 16) - 127)
}
/// `w` times ten to `q` is at least the first of these times two to the second, and less than 2 more than the first.
fn product(w: u64, q: i32) -> (u128, i32) {
    let gap = w.leading_zeros();
    let (w, (g, two)) = (u128::from(w << gap), power(q));
    (w * (g >> 64) + ((w * (g & u128::from(u64::MAX))) >> 64), two + 64 - gap as i32)
}
/// Whether to round up, if `rest` of `whole` is left over, and perhaps less than `unsure` more. None: too close to a half.
fn rounds_up(rest: u128, half: u128, unsure: u128) -> Option<bool> { if rest > half { Some(true) } else if rest + unsure <= half { Some(false) } else { None } }

/// The number nearest to `w` times ten to `q`. With `all`, `w` is only how those digits begin.
fn nearest(w: u64, q: i32, all: Option<&[u8]>) -> f64 {
    if w == 0 || q < -MOST { return 0.0 }
    if q > 308 { return f64::INFINITY }
    if all.is_none() && w <= 1 << 53 && q.abs() <= 22 { return if q < 0 { w as f64 / EXACT[-q as usize] } else { w as f64 * EXACT[q as usize] } }
    let (p, two) = product(w, q);
    let long = 128 - p.leading_zeros() as i32;
    // The power of two of its first bit. Below the smallest, fewer bits are left.
    let first = two + long - 1;
    let bits = 53 - (-1022 - first).max(0);
    if bits < 0 { return 0.0 }
    let cut = (long - bits) as u32;
    let (whole, rest) = if cut < 128 { (p >> cut, p & ((1 << cut) - 1)) } else { (0, p) };
    let up = rounds_up(rest, 1 << (cut - 1), if all.is_some() { 2 + (1 << (64 + w.leading_zeros())) } else { 2 }).unwrap_or_else(|| {
        let (digits, q) = match all { None => (Big::new(w), q), Some(text) => { let mut b = Big::new(0); let n = read_all(text, &mut b); (b, n) } };
        match against(digits, q, 2 * whole as u64 + 1, two + cut as i32 - 1) { Ordering::Less => false, Ordering::Equal => whole & 1 == 1, Ordering::Greater => true }
    });
    let whole = whole as u64 + u64::from(up);
    let made = if bits < 53 { whole } else { (((first + 1022) as u64) << 52) + whole };
    if made >= f64::INFINITY.to_bits() { f64::INFINITY } else { f64::from_bits(made) }
}
/// All digits of a checked number, and the power of ten that goes with them. No half has more than 800.
fn read_all(text: &[u8], out: &mut Big) -> i32 {
    let (mut n, mut q, mut dot, mut more) = (0, 0i32, false, false);
    for (i, &b) in text.iter().enumerate() {
        match b {
            b'.' => dot = true,
            b'0'..=b'9' => {
                if n < 800 { out.times(10, u32::from(b - b'0')); n += i32::from(n > 0 || b != b'0'); q -= i32::from(dot) } else { more |= b != b'0'; q += i32::from(!dot) }
            }
            _ => { q = q.saturating_add(exponent(&text[i + 1..]).unwrap_or(0)); break }
        }
    }
    if more { out.times(10, 1); q -= 1 }
    q
}
fn exponent(text: &[u8]) -> Option<i32> {
    let digits = match text { [b'+' | b'-', rest @ ..] => rest, _ => text };
    if digits.is_empty() { return None }
    let mut n = 0i32;
    for b in digits { if !b.is_ascii_digit() { return None } n = (n * 10 + i32::from(b - b'0')).min(1 << 24) }
    Some(if text[0] == b'-' { -n } else { n })
}
/// Reads digits, with a point and an exponent or without. Too large gives infinity. None if it is anything else.
pub fn parse(text: &[u8]) -> Option<f64> {
    let (minus, text) = match text { [b'-', rest @ ..] => (true, rest), [b'+', rest @ ..] => (false, rest), _ => (false, text) };
    let (mut w, mut n, mut q, mut dot, mut some, mut more) = (0u64, 0, 0i32, false, false, false);
    for (i, &b) in text.iter().enumerate() {
        match b {
            b'0'..=b'9' => {
                some = true;
                if n < 19 { w = w * 10 + u64::from(b - b'0'); n += i32::from(w > 0); q -= i32::from(dot) } else { more |= b != b'0'; q += i32::from(!dot) }
            }
            b'.' if !dot => dot = true,
            b'e' | b'E' if some => { q = q.saturating_add(exponent(&text[i + 1..])?); break }
            _ => return None,
        }
    }
    if !some { return None }
    let v = nearest(w, q, more.then_some(text));
    Some(if minus { -v } else { v })
}

/// `n` digits of a number above 0, rounded, as a whole number; and the power of ten of the first of them.
/// An exact half goes to the even digit.
pub fn digits(x: f64, n: u32) -> (u64, i32) { split(x, n, false) }
fn split(x: f64, n: u32, half_up: bool) -> (u64, i32) {
    let bits = x.abs().to_bits();
    let (m, two) = if bits >> 52 == 0 { (bits, -1074) } else { (bits & ((1 << 52) - 1) | 1 << 52, (bits >> 52) as i32 - 1075) };
    // The power of ten just below, or one less.
    let mut ten = ((two + 63 - m.leading_zeros() as i32) * 78_913) >> 18;
    loop {
        let q = n as i32 - 1 - ten;
        let (p, e) = product(m, q);
        let cut = -(e + two) as u32;
        let (mut whole, rest) = ((p >> cut) as u64, p & ((1 << cut) - 1));
        if whole >= 10u64.pow(n) { ten += 1; continue }
        let up = rounds_up(rest, 1 << (cut - 1), 2).unwrap_or_else(|| {
            // m times 2^two against (whole + 1/2) times 10^-q.
            match against(Big::new(2 * whole + 1), -q, m, two + 1).reverse() { Ordering::Less => false, Ordering::Equal => half_up || whole & 1 == 1, Ordering::Greater => true }
        });
        whole += u64::from(up);
        return if whole == 10u64.pow(n) { (whole / 10, ten + 1) } else { (whole, ten) };
    }
}
/// The fewest digits that are read back as this number, which is above 0, and the power of ten of the first of them.
pub fn shortest(x: f64) -> (String, i32) {
    let x = x.abs();
    // Up to 15 digits always survive, except where numbers have fewer bits.
    for n in if x < f64::MIN_POSITIVE { 1 } else { 15 }..=17 {
        let (d, ten) = split(x, n, true);
        // Below a power of two numbers lie closer together, so the digits next to the nearest may do where those don't.
        for d in [d, d + 1, d - 1] {
            if n < 17 && nearest(d, ten + 1 - n as i32, None) != x { continue }
            let text = d.to_string();
            return (text.trim_end_matches('0').to_string(), ten + (text.len() as i32 - n as i32));
        }
    }
    (String::new(), 0)
}
/// Written out in full, however long.
pub fn plain(x: f64) -> String {
    if x == 0.0 { return if x.is_sign_negative() { "-0" } else { "0" }.into() }
    let (d, ten) = shortest(x);
    let mut out = String::from(if x < 0.0 { "-" } else { "" });
    if ten < 0 { out += "0."; for _ in 1..-ten { out.push('0') } out += &d; return out }
    let whole = ten as usize + 1;
    if whole >= d.len() { out += &d; for _ in d.len()..whole { out.push('0') } } else { out += &d[..whole]; out.push('.'); out += &d[whole..] }
    out
}
/// As `1.5e-7`.
pub fn with_exponent(x: f64) -> String {
    let (d, ten) = shortest(x);
    format!("{}{}{}{}e{ten}", if x < 0.0 { "-" } else { "" }, &d[..1], if d.len() > 1 { "." } else { "" }, &d[1..])
}
/// Rounded to 15 digits, then with the point moved by `shift`.
pub fn rounded(x: f64, shift: i32) -> f64 {
    if x == 0.0 { return x }
    let (d, ten) = digits(x, 15);
    nearest(d, ten - 14 + shift, None).copysign(x)
}
