//! Who stays in the population: broken rules first, then the settled tiers, then dominance over the free goals.
//! NSGA-II spreads by crowding distance, NSGA-III by reference points.
use crate::front::{beats, Plan, Settle};
use crate::problem::Goals;
use crate::rng::Rng;
use std::collections::HashSet;

/// Row numbers of the `n` plans that stay, best first. Copies go first.
pub fn survivors(pool: &[Plan], n: usize, settle: &Settle, free: &[usize], relax: f64, third: bool, rng: &mut Rng) -> Vec<usize> {
    let mut seen = HashSet::new();
    let q = |g: &Goals| g.map(|x| (x * 1e6).round() as i64);
    let mut rows: Vec<(Vec<i64>, usize)> = (0..pool.len()).filter(|&r| seen.insert((pool[r].undone, q(&pool[r].goals)))).map(|r| (settle.rank(&pool[r], relax), r)).collect();
    rows.sort();
    let mut stay: Vec<usize> = vec![];
    let mut k = 0;
    while k < rows.len() && stay.len() < n {
        let mut e = k;
        while e < rows.len() && rows[e].0 == rows[k].0 {
            e += 1;
        }
        let class: Vec<usize> = rows[k..e].iter().map(|x| x.1).collect();
        if free.is_empty() || class.len() == 1 {
            stay.extend(class.iter().take(n - stay.len()));
        } else {
            select(pool, class, n, free, third, rng, &mut stay);
        }
        k = e;
    }
    stay
}

fn select(pool: &[Plan], mut left: Vec<usize>, n: usize, free: &[usize], third: bool, rng: &mut Rng, stay: &mut Vec<usize>) {
    let mut chosen: Vec<usize> = vec![];
    let room = n - stay.len();
    while !left.is_empty() && chosen.len() < room {
        let front: Vec<usize> = left.iter().copied().filter(|&a| !left.iter().any(|&b| a != b && beats(&pool[b].goals, &pool[a].goals, free, 1e-9) && !beats(&pool[a].goals, &pool[b].goals, free, 1e-9))).collect();
        left.retain(|a| !front.contains(a));
        if chosen.len() + front.len() <= room {
            chosen.extend(front);
        } else if third {
            niches(pool, &front, room, free, rng, &mut chosen);
        } else {
            let far = crowding(pool, &front, free);
            let mut o: Vec<usize> = (0..front.len()).collect();
            o.sort_by(|&a, &b| far[b].partial_cmp(&far[a]).unwrap());
            chosen.extend(o.into_iter().take(room - chosen.len()).map(|k| front[k]));
        }
    }
    stay.extend(chosen);
}

fn crowding(pool: &[Plan], front: &[usize], free: &[usize]) -> Vec<f64> {
    let mut far = vec![0.0; front.len()];
    for &c in free {
        let v = |k: usize| pool[front[k]].goals[c];
        let mut o: Vec<usize> = (0..front.len()).collect();
        o.sort_by(|&a, &b| v(a).partial_cmp(&v(b)).unwrap());
        let span = (v(o[o.len() - 1]) - v(o[0])).max(1e-9);
        far[o[0]] = f64::INFINITY;
        far[o[o.len() - 1]] = f64::INFINITY;
        for w in o.windows(3) {
            far[w[1]] += (v(w[2]) - v(w[0])) / span;
        }
    }
    far
}

/// Das and Dennis: all ways to share `parts` equal pieces over `m` goals.
fn reference_points(m: usize, about: usize) -> Vec<Vec<f64>> {
    fn fill(m: usize, left: usize, parts: usize, at: &mut Vec<f64>, out: &mut Vec<Vec<f64>>) {
        if m == 1 {
            at.push(left as f64 / parts as f64);
            out.push(at.clone());
            at.pop();
            return;
        }
        for k in 0..=left {
            at.push(k as f64 / parts as f64);
            fill(m - 1, left - k, parts, at, out);
            at.pop();
        }
    }
    let mut best = vec![];
    for parts in 1.. {
        let mut out = vec![];
        fill(m, parts, parts, &mut vec![], &mut out);
        if !best.is_empty() && out.len() > about {
            break;
        }
        best = out;
    }
    best
}

/// NSGA-III: every plan belongs to the nearest line through a reference point; lines with few plans are served first.
fn niches(pool: &[Plan], front: &[usize], room: usize, free: &[usize], rng: &mut Rng, chosen: &mut Vec<usize>) {
    let m = free.len();
    let all = || chosen.iter().chain(front.iter());
    let lo: Vec<f64> = free.iter().map(|&c| all().map(|&r| pool[r].goals[c]).fold(f64::INFINITY, f64::min)).collect();
    // scaled by the range of the last front taken in, which is short of the full method of intercepts but never degenerate
    let hi: Vec<f64> = free.iter().map(|&c| front.iter().map(|&r| pool[r].goals[c]).fold(f64::NEG_INFINITY, f64::max)).collect();
    let points = reference_points(m, room.max(m));
    let home = |r: usize| {
        let x: Vec<f64> = (0..m).map(|k| (pool[r].goals[free[k]] - lo[k]) / (hi[k] - lo[k]).max(1e-9)).collect();
        let mut best = (f64::INFINITY, 0);
        for (p, z) in points.iter().enumerate() {
            let zz: f64 = z.iter().map(|a| a * a).sum();
            let t: f64 = x.iter().zip(z).map(|(a, b)| a * b).sum::<f64>() / zz;
            let d: f64 = x.iter().zip(z).map(|(a, b)| (a - t * b).powi(2)).sum();
            if d < best.0 {
                best = (d, p);
            }
        }
        best
    };
    let mut count = vec![0usize; points.len()];
    chosen.iter().for_each(|&r| count[home(r).1] += 1);
    let mut open: Vec<(usize, f64, usize)> = front.iter().map(|&r| (r, home(r).0, home(r).1)).collect();
    while chosen.len() < room && !open.is_empty() {
        let least = open.iter().map(|o| count[o.2]).min().unwrap();
        let mut lines: Vec<usize> = open.iter().filter(|o| count[o.2] == least).map(|o| o.2).collect();
        lines.sort();
        lines.dedup();
        let line = lines[rng.below(lines.len())];
        let mine: Vec<usize> = (0..open.len()).filter(|&k| open[k].2 == line).collect();
        let k = if least == 0 { *mine.iter().min_by(|&&a, &&b| open[a].1.partial_cmp(&open[b].1).unwrap()).unwrap() } else { mine[rng.below(mine.len())] };
        chosen.push(open.swap_remove(k).0);
        count[line] += 1;
    }
}
