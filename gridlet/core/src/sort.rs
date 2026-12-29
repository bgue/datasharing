//! Sorting. The standard sort is made anew for each type it meets, 4 KB at a time. This one only moves numbers, once by
//! number and once by whatever is asked, and what they stand for follows.
use std::cmp::Ordering;

/// By a number for each. Those with the same number stay in order.
pub fn by_number<T>(list: &mut [T], key: impl Fn(&T) -> u64) {
    let mut keys = Vec::with_capacity(list.len());
    let (mut last, mut good) = (0, true);
    for (i, v) in list.iter().enumerate() { let k = key(v); good &= k >= last; last = k; keys.push((k, i as u32)) }
    // Most lists are in order already.
    if good { return }
    merge(&mut keys, &mut |a, b| b.0 < a.0);
    arrange(list, |i| keys[i].1);
}
pub fn numbers(list: &mut [u32]) { by_number(list, |&n| n.into()) }
/// The places of `n` things in order. Those that are equal stay as they were.
pub fn places(n: usize, cmp: &mut dyn FnMut(usize, usize) -> Ordering) -> Vec<u32> {
    let mut order: Vec<u32> = (0..n as u32).collect();
    merge(&mut order, &mut |&a, &b| cmp(b as usize, a as usize) == Ordering::Less);
    order
}
/// `after` says whether the first of two has to come after the second.
fn merge<T: Copy>(list: &mut Vec<T>, after: &mut impl FnMut(&T, &T) -> bool) {
    const SHORT: usize = 8;
    let n = list.len();
    for start in (0..n).step_by(SHORT) {
        for i in start + 1..n.min(start + SHORT) {
            let (v, mut k) = (list[i], i);
            while k > start && after(&list[k - 1], &v) { list[k] = list[k - 1]; k -= 1 }
            list[k] = v;
        }
    }
    let (mut size, mut out) = (SHORT, Vec::with_capacity(n));
    while size < n {
        let from = &list[..];
        let mut a = 0;
        while a < n {
            let (mid, end) = (n.min(a + size), n.min(a + 2 * size));
            let (mut i, mut k) = (a, mid);
            // Two that are in order already are only copied.
            if mid == end || !after(&from[mid - 1], &from[mid]) { i = end; out.extend_from_slice(&from[a..end]) }
            while i < mid && k < end { if after(&from[i], &from[k]) { out.push(from[k]); k += 1 } else { out.push(from[i]); i += 1 } }
            if i < mid { out.extend_from_slice(&from[i..mid]) } else if i == mid { out.extend_from_slice(&from[k..end]) }
            a = end;
        }
        std::mem::swap(list, &mut out);
        out.clear();
        size *= 2;
    }
}
pub fn by<T>(list: &mut [T], cmp: impl Fn(&T, &T) -> Ordering) {
    let order = places(list.len(), &mut |a, b| cmp(&list[a], &list[b]));
    arrange(list, |i| order[i]);
}
/// As names are listed: capitals only count between names that are otherwise the same.
pub fn by_name<T>(list: &mut [T], name: impl Fn(&T) -> &str) {
    let small: Vec<String> = list.iter().map(|v| name(v).to_lowercase()).collect();
    let order = places(list.len(), &mut |a, b| small[a].cmp(&small[b]).then_with(|| name(&list[a]).cmp(name(&list[b]))));
    arrange(list, |i| order[i]);
}
/// Puts at each place what was at `from` of it.
fn arrange<T>(list: &mut [T], from: impl Fn(usize) -> u32) {
    let mut done = vec![false; list.len()];
    for first in 0..list.len() {
        // Around the circle that this place is in.
        let mut i = first;
        while !std::mem::replace(&mut done[i], true) {
            let k = from(i) as usize;
            if !done[k] { list.swap(i, k) }
            i = k;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn as_the_standard_sort() {
        let mut seed = 7u64;
        for n in (0..60).chain([1000, 5000]) {
            for most in [2, 10, 1 << 40] {
                let list: Vec<(u64, usize)> = (0..n).map(|i| { seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407); ((seed >> 20) % most, i) }).collect();
                let (mut a, mut b, mut c) = (list.clone(), list.clone(), list);
                a.sort_by_key(|x| x.0);
                by_number(&mut b, |x| x.0);
                by(&mut c, |x, y| x.0.cmp(&y.0));
                assert_eq!((&a, &a), (&b, &c));
            }
        }
    }
}
