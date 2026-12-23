//! The problem file as arrays (`Instance` of interfaces.py). Indexes everywhere; ids only to write the answer.
use serde_json::Value;
use std::collections::HashMap;

pub const GOALS: [&str; 8] =
    ["unserved_value", "late_minutes", "longest_minutes", "walk_minutes", "imbalance_minutes", "zone_changes", "slots_used", "value_delay"];
pub const UNSERVED: usize = 0;
pub const LATE: usize = 1;
pub const LONGEST: usize = 2;
pub const WALK: usize = 3;
pub const IMBALANCE: usize = 4;
pub const ZONES: usize = 5;
pub const USED: usize = 6;
pub const DELAY: usize = 7;
pub const NEVER: f64 = 1e18;
pub const NONE: u32 = u32::MAX;

pub type Goals = [f64; 8];

/// Goals that take the largest value over the slots; the others add up.
pub fn is_max(goal: usize) -> bool {
    goal == LONGEST || goal == IMBALANCE
}

#[derive(Clone, Debug, Default)]
pub struct GoalSpec {
    pub settled: Vec<Vec<(usize, f64)>>,
    pub slack: [f64; 8],
    pub free: Vec<usize>,
    pub max_plans: usize,
    pub pareto: bool,
}

impl GoalSpec {
    pub fn named(&self) -> [bool; 8] {
        let mut n = [false; 8];
        self.settled.iter().flatten().for_each(|t| n[t.0] = true);
        self.free.iter().for_each(|&c| n[c] = true);
        n
    }
}

#[derive(Clone, Default)]
pub struct Instance {
    pub nj: usize,
    pub ns: usize,
    pub nl: usize,
    // jobs
    pub loc: Vec<u32>,
    pub work: Vec<f64>,
    pub value: Vec<f64>,
    pub key: Vec<i32>,
    pub zone: Vec<i32>,
    pub earliest: Vec<f64>,
    pub latest: Vec<f64>,
    pub due: Vec<f64>,
    pub mandatory: Vec<bool>,
    pub after: Vec<Vec<u32>>,
    // slots
    pub start: Vec<u32>,
    pub end: Vec<u32>,
    pub from: Vec<f64>,
    pub to: Vec<f64>,
    pub max_jobs: Vec<usize>,
    pub balance: Vec<i32>,
    /// minutes for one metre
    pub pace: Vec<f64>,
    // both
    pub fits: Vec<bool>,
    pub metres: Vec<f64>,
    pub one_zone: bool,
    /// value of jobs taken out before the search because nobody can do them; slack is a share of the total with these
    pub lost: f64,
    pub goals: GoalSpec,
}

impl Instance {
    #[inline]
    pub fn fit(&self, s: usize, j: usize) -> bool {
        self.fits[s * self.nj + j]
    }
}

/// What only the program around the search needs.
pub struct File {
    pub id: String,
    pub job_ids: Vec<String>,
    pub slot_ids: Vec<String>,
    pub seed: u64,
    pub seconds: f64,
}

type Res<T> = Result<T, String>;

/// A field that is null is the same as an absent one.
fn get<'a>(v: &'a Value, k: &str) -> Option<&'a Value> {
    v.get(k).filter(|x| !x.is_null())
}
fn need<'a>(v: &'a Value, k: &str) -> Res<&'a Value> {
    get(v, k).ok_or_else(|| format!("the field {k} is missing"))
}
fn num(v: &Value, k: &str, absent: f64) -> Res<f64> {
    get(v, k).map_or(Ok(absent), |x| x.as_f64().ok_or_else(|| format!("{k} is not a number")))
}
fn text<'a>(v: &'a Value, k: &str) -> Res<&'a str> {
    need(v, k)?.as_str().ok_or_else(|| format!("{k} is not text"))
}
fn list<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    get(v, k).and_then(|x| x.as_array()).map_or(&[], |a| a)
}
fn flag(v: &Value, k: &str) -> bool {
    get(v, k).and_then(|x| x.as_bool()).unwrap_or(false)
}
fn ids<'a>(rows: &'a [Value]) -> Res<HashMap<&'a str, usize>> {
    rows.iter().enumerate().map(|(i, r)| Ok((text(r, "id")?, i))).collect()
}
fn at(m: &HashMap<&str, usize>, id: &str) -> Res<usize> {
    m.get(id).copied().ok_or_else(|| format!("{id} is not in the problem"))
}

fn goal_spec(g: &Value) -> Res<GoalSpec> {
    let pareto = text(g, "approach")? == "pareto";
    let mut spec = GoalSpec { pareto, max_plans: if pareto { num(g, "max_plans", 5.0)? as usize } else { 1 }, ..Default::default() };
    let mut tiers: Vec<(i64, usize, f64)> = vec![];
    for t in list(g, "terms") {
        let name = text(t, "goal")?;
        let c = GOALS.iter().position(|x| *x == name).ok_or_else(|| format!("unknown goal {name}"))?;
        spec.slack[c] = num(t, "slack", 0.0)?;
        match get(t, "tier").and_then(|x| x.as_i64()).or(if pareto { None } else { Some(1) }) {
            Some(n) => tiers.push((n, c, num(t, "weight", 1.0)?)),
            None => spec.free.push(c),
        }
    }
    let mut levels: Vec<i64> = tiers.iter().map(|t| t.0).collect();
    levels.sort();
    levels.dedup();
    spec.settled = levels.iter().map(|n| tiers.iter().filter(|t| t.0 == *n).map(|t| (t.1, t.2)).collect()).collect();
    Ok(spec)
}

fn metres_table(p: &Value, locs: &[Value], at_loc: &HashMap<&str, usize>) -> Res<Vec<f64>> {
    let t = need(p, "travel")?;
    let n = locs.len();
    let mut m = vec![0.0; n * n];
    if text(t, "method")? == "matrix" {
        let mut seen = vec![false; n];
        for r in list(t, "matrix") {
            let a = at(at_loc, text(r, "from_location")?)?;
            let row = list(r, "metres");
            if row.len() != n {
                return Err("a matrix row has the wrong length".into());
            }
            seen[a] = true;
            for (b, x) in row.iter().enumerate() {
                let x = x.as_f64().ok_or("a matrix value is not a number")?;
                m[a * n + b] = if x < 0.0 { f64::INFINITY } else { x };
            }
        }
        return if seen.iter().all(|x| *x) { Ok(m) } else { Err("the matrix misses a location".into()) };
    }
    let mut level = HashMap::new();
    for l in list(p, "levels") {
        level.insert(text(l, "id")?, num(l, "index", 0.0)?);
    }
    let (sin, cos) = num(t, "grid_angle", 0.0)?.to_radians().sin_cos();
    let (access, up) = (num(t, "access_factor", 1.0)?, num(t, "level_change_metres", 0.0)?);
    let mut q = vec![];
    for l in locs {
        let lv = *level.get(text(l, "level")?).ok_or("a location is on an unknown level")?;
        q.push((num(l, "x", 0.0)?, num(l, "y", 0.0)?, num(l, "access_factor", 1.0)?, lv));
    }
    for (i, a) in q.iter().enumerate() {
        for (k, b) in q.iter().enumerate() {
            let (dx, dy) = (b.0 - a.0, b.1 - a.1);
            let manhattan = (dx * cos + dy * sin).abs() + (-dx * sin + dy * cos).abs();
            m[i * n + k] = manhattan * (access * a.2.max(b.2)) + up * (a.3 - b.3).abs();
        }
    }
    Ok(m)
}

pub fn compile(p: &Value) -> Res<(Instance, File)> {
    let (jobs, slots, locs) = (list(p, "jobs"), list(p, "slots"), list(p, "locations"));
    let (at_loc, at_job, at_slot) = (ids(locs)?, ids(jobs)?, ids(slots)?);
    let at_zone = ids(list(p, "zones"))?;
    let (goals, travel, rules) = (need(p, "goals")?, need(p, "travel")?, need(p, "rules")?);
    let pace = num(travel, "walk_speed", 1.0)?;
    let order = text(rules, "priority_order")?;
    let mut i = Instance {
        nj: jobs.len(),
        ns: slots.len(),
        nl: locs.len(),
        metres: metres_table(p, locs, &at_loc)?,
        one_zone: flag(rules, "one_zone_per_slot"),
        goals: goal_spec(goals)?,
        ..Default::default()
    };
    for j in jobs {
        i.loc.push(at(&at_loc, text(j, "location")?)? as u32);
        i.work.push(num(j, "work_minutes", 0.0)?);
        i.value.push(num(j, "value", 0.0)?);
        let pr = num(j, "priority", 1.0)? as i32;
        i.key.push(match order {
            "bands" => pr,
            "first" => (pr > 1) as i32,
            "free" => 0,
            x => return Err(format!("unknown priority_order {x}")),
        });
        i.zone.push(get(j, "zone").and_then(|z| z.as_str()).and_then(|z| at_zone.get(z)).map_or(-1, |z| *z as i32));
        i.earliest.push(num(j, "earliest", -NEVER)?);
        i.latest.push(num(j, "latest", NEVER)?);
        i.due.push(num(j, "due", NEVER)?);
        i.mandatory.push(flag(j, "mandatory"));
        let mut a = vec![];
        for x in list(j, "after") {
            a.push(at(&at_job, x.as_str().ok_or("after is not text")?)? as u32);
        }
        i.after.push(a);
    }
    let mut groups: HashMap<&str, i32> = HashMap::new();
    for s in slots {
        i.start.push(at(&at_loc, text(s, "start")?)? as u32);
        i.end.push(match get(s, "end") {
            Some(e) => at(&at_loc, e.as_str().ok_or("end is not text")?)? as u32,
            None => NONE,
        });
        i.from.push(num(s, "from_minute", 0.0)?);
        i.to.push(num(s, "to_minute", 0.0)?);
        i.max_jobs.push(num(s, "max_jobs", 1e9)? as usize);
        i.pace.push(1.0 / (num(s, "walk_speed", pace)? * 60.0));
        i.balance.push(match get(s, "balance_group").and_then(|g| g.as_str()).filter(|g| !g.is_empty()) {
            Some(g) => {
                let n = groups.len() as i32;
                *groups.entry(g).or_insert(n)
            }
            None => -1,
        });
        let has = |k: &str, v: &str| list(s, k).iter().any(|x| x.as_str() == Some(v));
        for j in jobs {
            let zones_ok = list(s, "zones").is_empty() || get(j, "zone").and_then(|z| z.as_str()).map_or(false, |z| has("zones", z));
            i.fits.push(
                has("teams", text(j, "team")?)
                    && list(j, "skills").iter().all(|k| has("skills", k.as_str().unwrap_or("")))
                    && zones_ok
                    && get(j, "fixed_slot").and_then(|f| f.as_str()).map_or(true, |f| Some(f) == s["id"].as_str()),
            );
        }
        let _ = &at_slot;
    }
    let names = |r: &[Value]| r.iter().map(|x| x["id"].as_str().unwrap().to_string()).collect();
    Ok((
        i,
        File {
            id: text(p, "id")?.to_string(),
            job_ids: names(jobs),
            slot_ids: names(slots),
            seed: num(goals, "seed", 1.0)? as i64 as u64,
            seconds: num(goals, "max_seconds", 60.0)?,
        },
    ))
}
