//! A small seeded random source (xoshiro256++ seeded by splitmix64). Same seed, same numbers, on every machine.
pub struct Rng([u64; 4]);

fn mix(x: &mut u64) -> u64 {
    *x = x.wrapping_add(0x9E3779B97F4A7C15);
    let mut z = *x;
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58476D1CE4E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D049BB133111EB);
    z ^ (z >> 31)
}

impl Rng {
    /// A stream of its own for every (seed, a, b, c), so work can go to any thread without changing the answer.
    pub fn new(seed: u64, a: u64, b: u64, c: u64) -> Self {
        let mut x = seed;
        for v in [a, b, c] {
            x = mix(&mut x) ^ v.wrapping_mul(0xD1342543DE82EF95);
        }
        Rng([mix(&mut x), mix(&mut x), mix(&mut x), mix(&mut x)])
    }
    #[inline]
    pub fn u64(&mut self) -> u64 {
        let s = &mut self.0;
        let r = s[0].wrapping_add(s[3]).rotate_left(23).wrapping_add(s[0]);
        let t = s[1] << 17;
        s[2] ^= s[0];
        s[3] ^= s[1];
        s[1] ^= s[2];
        s[0] ^= s[3];
        s[2] ^= t;
        s[3] = s[3].rotate_left(45);
        r
    }
    /// 0 <= x < 1
    #[inline]
    pub fn f(&mut self) -> f64 {
        (self.u64() >> 11) as f64 / (1u64 << 53) as f64
    }
    /// 0 <= x < n
    #[inline]
    pub fn below(&mut self, n: usize) -> usize {
        ((self.u64() >> 32) * n as u64 >> 32) as usize
    }
    #[inline]
    pub fn range(&mut self, a: f64, b: f64) -> f64 {
        a + (b - a) * self.f()
    }
    pub fn shuffle<T>(&mut self, v: &mut [T]) {
        for k in (1..v.len()).rev() {
            v.swap(k, self.below(k + 1));
        }
    }
}
