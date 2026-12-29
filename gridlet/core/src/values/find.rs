//! Finding text in text. Never slower than the two are long, whatever they hold, as the standard library's search is; that
//! one is made for long texts, and larger.

/// Where `look`, which isn't empty, is found: from left to right and never overlapping.
pub(super) struct Places<'a> { text: &'a [u8], look: &'a [u8], /** How much of the start is still right after a match of so much fails. */ back: Vec<u32>, at: usize }
impl<'a> Places<'a> {
    pub fn new(text: &'a str, look: &'a str) -> Self {
        let (look, mut back, mut n) = (look.as_bytes(), vec![0; look.len()], 0);
        for i in 1..look.len() {
            while n > 0 && look[i] != look[n] { n = back[n - 1] as usize }
            if look[i] == look[n] { n += 1 }
            back[i] = n as u32;
        }
        Places { text: text.as_bytes(), look, back, at: 0 }
    }
}
impl Iterator for Places<'_> {
    type Item = usize;
    fn next(&mut self) -> Option<usize> {
        let mut n = 0;
        while self.at < self.text.len() {
            let b = self.text[self.at];
            while n > 0 && b != self.look[n] { n = self.back[n - 1] as usize }
            if b == self.look[n] { n += 1 }
            self.at += 1;
            if n == self.look.len() { return Some(self.at - n) }
        }
        None
    }
}
pub(super) fn first(text: &str, look: &str) -> Option<usize> { if look.is_empty() { Some(0) } else { Places::new(text, look).next() } }
/// What is between the places.
pub(super) fn split<'a>(text: &'a str, look: &str) -> Vec<&'a str> {
    let (mut out, mut from) = (vec![], 0);
    for i in Places::new(text, look) { out.push(&text[from..i]); from = i + look.len() }
    out.push(&text[from..]);
    out
}

/// The number that would be at place `k` if these were in order. Those before that place are then no larger.
pub(super) fn nth(list: &mut [f64], k: usize) -> f64 {
    let (mut lo, mut hi, mut seed) = (0, list.len(), list.len() as u64);
    while hi - lo > 1 {
        // One at random, so that no order is a slow one.
        seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        let pivot = list[lo + ((seed >> 33) as usize) % (hi - lo)];
        // Smaller ones to the front, larger ones to the end.
        let (mut below, mut i, mut above) = (lo, lo, hi);
        while i < above {
            match list[i].total_cmp(&pivot) {
                std::cmp::Ordering::Less => { list.swap(below, i); below += 1; i += 1 }
                std::cmp::Ordering::Greater => { above -= 1; list.swap(i, above) }
                std::cmp::Ordering::Equal => i += 1,
            }
        }
        if k < below { hi = below } else if k >= above { lo = above } else { break }
    }
    list[k]
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn as_the_standard_library() {
        let mut seed = 5u64;
        let mut roll = |n: u64| { seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407); (seed >> 33) % n };
        for _ in 0..60_000 {
            let mut word = |most| (0..roll(most)).map(|_| ["a", "b", "é", "漢"][roll(4).min(roll(4)) as usize]).collect::<String>();
            let (text, look) = (word(24), word(5));
            assert_eq!(first(&text, &look), text.find(&look), "{look} in {text}");
            if look.is_empty() { continue }
            assert_eq!(Places::new(&text, &look).collect::<Vec<_>>(), text.match_indices(&look).map(|m| m.0).collect::<Vec<_>>(), "{look} in {text}");
            assert_eq!(split(&text, &look), text.split(&look).collect::<Vec<_>>());
            assert_eq!(split(&text, &look).join("x"), text.replace(&look, "x"));
        }
        for n in 1..400 {
            let list: Vec<f64> = (0..n).map(|_| [0.0, -0.0, 1.5, roll(50) as f64, -(roll(9) as f64)][roll(5) as usize]).collect();
            let mut sorted = list.clone();
            sorted.sort_by(f64::total_cmp);
            for k in [0, n / 2, n - 1] {
                let mut mine = list.clone();
                assert_eq!(nth(&mut mine, k).to_bits(), sorted[k].to_bits());
                assert!(mine[..k].iter().all(|x| x.total_cmp(&sorted[k]).is_le()));
            }
        }
    }
}
