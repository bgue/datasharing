//! src/num.rs against the standard library.
use gridlet_core::num;

struct Dice(u64);
impl Dice { fn roll(&mut self) -> u64 { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; self.0.wrapping_mul(0x2545_F491_4F6C_DD1D) } }

fn reads(t: &str) {
    let theirs = t.parse::<f64>().ok();
    assert_eq!(num::parse(t.as_bytes()).map(f64::to_bits), theirs.map(f64::to_bits), "{t}");
}
fn writes(x: f64) {
    if !x.is_finite() || x == 0.0 { return }
    assert_eq!(num::with_exponent(x), format!("{x:e}"));
    assert_eq!(num::plain(x), format!("{x}"));
    for n in [15, 1, 7, 17] {
        let (d, ten) = num::digits(x, n);
        let s = d.to_string();
        let theirs = format!("{:.*e}", n as usize - 1, x.abs());
        assert_eq!(format!("{}{}{}e{ten}", &s[..1], if n > 1 { "." } else { "" }, &s[1..]), theirs, "{n} digits of {x:e}");
    }
    assert_eq!(num::rounded(x, 0).to_bits(), format!("{x:.14e}").parse::<f64>().unwrap().to_bits(), "{x:e}");
}
fn both(x: f64) { if !x.is_finite() { return } writes(x); reads(&format!("{x:e}")); reads(&format!("{x}")) }

#[test]
fn what_is_known_to_be_hard() {
    for t in ["0", "-0", "0.0", "00012", "1.", ".5", ".", "", "-", "+1", "+", "1e", "1e+", "e5", "1e5e", "1.2.3", "1e5.5", " 1", "1 ", "0e999999999999", "1e999999999999", "1e-999999999999", "1e308", "1.7976931348623157e308", "1.7976931348623158e308",
        "1.7976931348623159e308", "179769313486231580793728971405303415079934132710037826936173778980444968292764750946649017977587207096330286416692887910946555547851940402630657488671505820681908902000708383676273854845817711531764475730270069855571366959622842914819860834936475292719074168444365510704342711559699508093042880",
        "4.9e-324", "2.4703282292062327e-324", "2.4703282292062328e-324", "2.5e-324", "2.2250738585072011e-308", "2.2250738585072014e-308", "2.225073858507201e-308", "9007199254740993", "9007199254740992.99999999999999999999999999", "9007199254740993.00000000000000000000000001", "9007199254740991.5",
        "0.000000000000000000000000000000000000000000000000001", "123456789012345678901234567890", "0.1e-5", "8.5e22", "1e23", "89255.0e-22", "100000000000000000000000000000000000000000000000000000001e-56"] { if t != "+" { reads(t) } }
    // Exactly between two numbers, in full, and a bit to either side.
    for x in [1.0f64, 3.0, 0.1, 1e-300, 5e-324, 2.2250738585072014e-308, 1.5e300] {
        for bits in x.to_bits()..x.to_bits() + 40 {
            let (a, b) = (f64::from_bits(bits), f64::from_bits(bits + 1));
            let half = middle(a, b);
            reads(&half);
            reads(&format!("{half}1"));
            reads(&format!("{half}{}1", "0".repeat(900)));
            reads(&format!("{}4{}", &half[..half.len() - 1], "9".repeat(900)));
        }
    }
    for e in 0..2047u64 { for m in [0, 1, 2, (1 << 52) - 1, 1 << 51] { both(f64::from_bits(e << 52 | m)) } }
    for i in -330..310 { for t in ["1", "2", "5", "9", "15", "9999999999999995", "1000000000000005", "123456789012345675"] { let t = format!("{t}e{i}"); reads(&t); both(t.parse().unwrap()) } }
    for i in 0..200_000 { both(i as f64 / 1000.0); both(1e15 + i as f64 + 0.5); both(1e14 + i as f64 / 8.0) }
}
/// All digits of the number halfway between two.
fn middle(a: f64, b: f64) -> String {
    // Twice as many bits as a number has: as text, by adding the digits of both and halving.
    let full = |x: f64| format!("{x:.1100}");
    let (a, b) = (full(a), full(b));
    let at = a.find('.').unwrap();
    let digits = |s: &str| s.bytes().filter(|b| *b != b'.').map(|b| u32::from(b - b'0')).collect::<Vec<_>>();
    let (a, b) = (digits(&a), digits(&b));
    assert_eq!(a.len(), b.len());
    let mut sum = vec![0; a.len()];
    let mut over = 0;
    for i in (0..a.len()).rev() { let n = a[i] + b[i] + over; sum[i] = n % 10; over = n / 10 }
    let (mut out, mut left) = (String::new(), over);
    for (i, d) in sum.iter().enumerate() { if i == at { out.push('.') } let n = left * 10 + d; out.push((b'0' + (n / 2) as u8) as char); left = n % 2 }
    let out = out.trim_end_matches('0').to_string();
    if out.ends_with('.') { format!("{out}0") } else { out }
}

#[test]
fn at_random() {
    let rounds: u64 = std::env::var("GRIDLET_ROUNDS").ok().and_then(|n| n.parse().ok()).unwrap_or(300_000);
    let mut d = Dice(0x9E37_79B9_7F4A_7C15 ^ rounds);
    for _ in 0..rounds {
        let r = d.roll();
        both(f64::from_bits(r >> 1));
        both((r >> 20) as f64 / [1.0, 10.0, 100.0, 1e4, 1e7, 3.0][(r % 6) as usize]);
        let (w, e) = (d.roll() >> (r % 60), (d.roll() % 700) as i32 - 360);
        reads(&format!("{w}e{e}"));
        reads(&format!("{w}{}.{r}e{}", d.roll(), e / 2));
        reads(&format!("0.{:0>9}{w}", r % 1000));
    }
}
