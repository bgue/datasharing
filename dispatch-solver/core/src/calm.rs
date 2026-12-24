//! Waiting is no goal of the kit, so to the search two orders with the same goals are equal, however long somebody stands
//! before an appointment. This is the tie-break: the same jobs for the same people, in an order that waits less and is no
//! worse in any goal the problem names.
use crate::problem::*;
use crate::score::*;

/// Minutes between arriving and starting, over all people.
pub fn waiting(i: &Instance, sc: &mut Scorer, routes: &[Vec<u32>]) -> f64 {
    sc.settle_waits(i, |s| &routes[s][..]);
    let mut sum = 0.0;
    for (s, r) in routes.iter().enumerate() {
        walk(i, s, r, sc.ready(), |x| sum += x.start - x.arrive);
    }
    sum
}

fn waits(i: &Instance, s: usize, r: &[u32], ready: &[f64]) -> f64 {
    let mut sum = 0.0;
    walk(i, s, r, ready, |x| sum += x.start - x.arrive);
    sum
}

/// Turns pieces of a route round and moves pieces along it, as long as that takes waiting away.
pub fn wait_less(i: &Instance, routes: &mut [Vec<u32>]) {
    let mut sc = Scorer::default();
    let named = i.goals.named();
    let (goals, _) = sc.score_plan(i, routes);
    let after = i.after.iter().any(|a| !a.is_empty());
    let mut now = waiting(i, &mut sc, routes);
    let mut tries = 200_000; // about a tenth of a second; far more than a normal plan needs
    'again: while now > 1e-6 {
        for s in 0..routes.len() {
            let old = routes[s].clone();
            let n = old.len();
            let here = waits(i, s, &old, sc.ready());
            if n < 2 || (here <= 1e-6 && !after) {
                continue;
            }
            let mut new = old.clone();
            for a in 0..n {
                for b in a + 1..=n {
                    // `to` = where the piece a..b goes; a itself: it stays and is turned round
                    for to in 0..=n - (b - a) {
                        for turn in [false, true] {
                            if (to == a && !turn) || (turn && b - a == 1) || (to != a && b - a > 3) {
                                continue;
                            }
                            tries -= 1;
                            if tries == 0 {
                                return;
                            }
                            new.clear();
                            new.extend_from_slice(&old[..a]);
                            new.extend_from_slice(&old[b..]);
                            new.splice(to..to, old[a..b].iter().copied());
                            if turn {
                                new[to..to + b - a].reverse();
                            }
                            // without jobs that wait for other people one route decides, which is quick to see
                            if !after && waits(i, s, &new, &[]) >= here - 1e-6 {
                                continue;
                            }
                            routes[s].clone_from(&new);
                            let (g, broken) = sc.score_plan(i, routes);
                            if broken.iter().all(|&x| x == 0.0) && (0..8).all(|c| !named[c] || g[c] <= goals[c] + 1e-9) {
                                let then = waiting(i, &mut sc, routes);
                                if then < now - 1e-6 {
                                    now = then;
                                    continue 'again;
                                }
                            }
                            routes[s].clone_from(&old);
                            sc.settle_waits(i, |q| &routes[q][..]);
                        }
                    }
                }
            }
        }
        return;
    }
}
