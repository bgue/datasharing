//! "Grid it out": cut the site into one rectangle for each person of a team, all levels included, and tie every job to the person
//! whose rectangle it is in. The search then plans the way inside each. For teams of 2 to 5 people.
//! It only sets `fixed_slot`, so a plan made this way is also a plan for the problem without the grid.
use serde_json::{json, Value};
use std::collections::HashMap;

pub const MOST: usize = 5;
type Rect = [f64; 4]; // x0, y0, x1, y1

struct Spot {
    row: usize,
    at: [f64; 3],
    work: f64,
    skills: Vec<String>,
}

fn words(v: &Value) -> Vec<String> {
    v.as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
}

/// Every way to cut the jobs into `k` rectangles with straight lines, each cut where the work is nearest to the right share.
fn cuts(spots: &[Spot], jobs: &[usize], k: usize, rect: Rect) -> Vec<Vec<(Rect, Vec<usize>)>> {
    if k == 1 {
        return vec![vec![(rect, jobs.to_vec())]];
    }
    let total: f64 = jobs.iter().map(|&j| spots[j].work).sum();
    let mut all = vec![];
    for axis in 0..2 {
        let mut row = jobs.to_vec();
        row.sort_by(|&a, &b| spots[a].at[axis].total_cmp(&spots[b].at[axis]).then(a.cmp(&b)));
        for left in if k % 2 == 0 { vec![k / 2] } else { vec![k / 2, k - k / 2] } {
            let (mut sum, mut best) = (0.0, None::<(f64, usize)>);
            for c in 1..row.len() {
                sum += spots[row[c - 1]].work;
                let off = (sum - total * left as f64 / k as f64).abs();
                // two jobs at the same place are never cut apart
                if spots[row[c]].at[axis] - spots[row[c - 1]].at[axis] > 1e-6 && best.is_none_or(|b| off < b.0) {
                    best = Some((off, c));
                }
            }
            let Some((_, c)) = best else { continue };
            let line = (spots[row[c]].at[axis] + spots[row[c - 1]].at[axis]) / 2.0;
            let (mut one, mut two) = (rect, rect);
            one[axis + 2] = line;
            two[axis] = line;
            let right = cuts(spots, &row[c..], k - left, two);
            for a in cuts(spots, &row[..c], left, one) {
                all.extend(right.iter().map(|b| a.iter().chain(b).cloned().collect()));
            }
        }
    }
    all
}

fn orders(n: usize) -> Vec<Vec<usize>> {
    if n == 0 {
        return vec![vec![]];
    }
    orders(n - 1).into_iter().flat_map(|p| (0..n).map(move |k| { let mut q = p.clone(); q.insert(k, n - 1); q })).collect()
}

fn metres(a: &[f64; 3], b: &[f64; 3]) -> f64 {
    (a[0] - b[0]).abs() + (a[1] - b[1]).abs() + 30.0 * (a[2] - b[2]).abs()
}

/// Always to the nearest next: a rough guess of the walk, good enough to compare grids.
fn tour(spots: &[Spot], jobs: &[usize], start: &[f64; 3]) -> f64 {
    let (mut left, mut here, mut sum) = (jobs.to_vec(), *start, 0.0);
    while !left.is_empty() {
        let k = (0..left.len()).min_by(|&a, &b| metres(&here, &spots[left[a]].at).total_cmp(&metres(&here, &spots[left[b]].at))).unwrap();
        let j = left.swap_remove(k);
        sum += metres(&here, &spots[j].at);
        here = spots[j].at;
    }
    sum + metres(&here, start)
}

/// Ties the jobs to people. Returns the rectangles, for drawing.
pub fn grid(p: &mut Value) -> Vec<Value> {
    let none = vec![];
    let level: HashMap<&str, f64> = p["levels"].as_array().unwrap_or(&none).iter().filter_map(|l| Some((l["id"].as_str()?, l["index"].as_f64()?))).collect();
    let place: HashMap<&str, [f64; 3]> = p["locations"].as_array().unwrap_or(&none).iter().filter_map(|l| Some((l["id"].as_str()?, [l["x"].as_f64()?, l["y"].as_f64()?, l["level"].as_str().and_then(|x| level.get(x)).copied().unwrap_or(0.0)]))).collect();
    let speed = p["travel"]["walk_speed"].as_f64().filter(|x| *x > 0.0).unwrap_or(1.0) * 60.0;
    let slots = p["slots"].as_array().unwrap_or(&none);
    let mut teams: Vec<(Vec<String>, Vec<usize>)> = vec![];
    for (s, z) in slots.iter().enumerate() {
        let t = words(&z["teams"]);
        match teams.iter_mut().find(|x| x.0 == t) {
            Some(x) => x.1.push(s),
            None => teams.push((t, vec![s])),
        }
    }
    let (mut tie, mut areas) = (vec![], vec![]);
    for (team, people) in teams.iter().filter(|x| (2..=MOST).contains(&x.1.len())) {
        let spots: Vec<Spot> = p["jobs"].as_array().unwrap_or(&none).iter().enumerate()
            .filter(|(_, j)| j["fixed_slot"].is_null() && j["team"].as_str().is_some_and(|t| team.iter().any(|x| x == t)))
            .filter_map(|(row, j)| Some(Spot { row, at: *place.get(j["location"].as_str()?)?, work: j["work_minutes"].as_f64()?, skills: words(&j["skills"]) })).collect();
        let edge = |k: usize, big: bool| spots.iter().map(|s| s.at[k]).fold(if big { f64::MIN } else { f64::MAX }, |a, b| if big { a.max(b) } else { a.min(b) });
        let all: Vec<usize> = (0..spots.len()).collect();
        let skills: Vec<Vec<String>> = people.iter().map(|&s| words(&slots[s]["skills"])).collect();
        let start: Vec<[f64; 3]> = people.iter().map(|&s| slots[s]["start"].as_str().and_then(|x| place.get(x)).copied().unwrap_or_default()).collect();
        let shift: Vec<f64> = people.iter().map(|&s| slots[s]["to_minute"].as_f64().unwrap_or(1e9) - slots[s]["from_minute"].as_f64().unwrap_or(0.0)).collect();
        let able = |w: usize, j: usize| spots[j].skills.iter().all(|x| skills[w].contains(x));
        let mut best: Option<(f64, Vec<Rect>, Vec<Vec<usize>>)> = None;
        for cut in cuts(&spots, &all, people.len(), [edge(0, false), edge(1, false), edge(0, true), edge(1, true)]) {
            for order in orders(people.len()) {
                // person w has rectangle order[w]; what they may not do goes to the nearest rectangle of somebody who may
                let rect: Vec<Rect> = order.iter().map(|&a| cut[a].0).collect();
                let mut mine: Vec<Vec<usize>> = vec![vec![]; people.len()];
                for (w, &a) in order.iter().enumerate() {
                    for &j in &cut[a].1 {
                        let far = |v: usize| (0..2).map(|k| (rect[v][k] - spots[j].at[k]).max(spots[j].at[k] - rect[v][k + 2]).max(0.0)).sum::<f64>();
                        let to = if able(w, j) { Some(w) } else { (0..people.len()).filter(|&v| able(v, j)).min_by(|&a, &b| far(a).total_cmp(&far(b))) };
                        if let Some(v) = to {
                            mine[v].push(j);
                        }
                    }
                }
                let walk: Vec<f64> = (0..people.len()).map(|w| tour(&spots, &mine[w], &start[w]) / speed).collect();
                let busy: Vec<f64> = (0..people.len()).map(|w| walk[w] + mine[w].iter().map(|&j| spots[j].work).sum::<f64>()).collect();
                let uneven = busy.iter().copied().fold(f64::MIN, f64::max) - busy.iter().copied().fold(f64::MAX, f64::min);
                let over: f64 = busy.iter().zip(&shift).map(|(b, s)| (b - s).max(0.0)).sum();
                let cost = walk.iter().sum::<f64>() + 0.25 * uneven + 10.0 * over;
                if best.as_ref().is_none_or(|b| cost < b.0 - 1e-9) {
                    best = Some((cost, rect, mine));
                }
            }
        }
        if let Some((_, rect, mine)) = best {
            for (w, &s) in people.iter().enumerate() {
                areas.push(json!({"slot": slots[s]["id"], "rect": rect[w]}));
                tie.extend(mine[w].iter().map(|&j| (spots[j].row, slots[s]["id"].clone())));
            }
        }
    }
    for (row, slot) in tie {
        p["jobs"][row]["fixed_slot"] = slot;
    }
    areas
}
