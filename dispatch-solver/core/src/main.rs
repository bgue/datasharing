//! <solver> problem.json solution.json [--seconds N] [--seed N] [--workers N] [--start solution.json] [--grid 1]
//! --grid 1: one area of the site for each person, then a plan inside each; for teams of up to 5
//! For tests and tuning: [--generations N] [--set name=value,...] [--config file.json] [--stats file.json]
use dispatch_core::calm::wait_less;
use dispatch_core::config::Config;
use dispatch_core::front::{pick, recommended};
use dispatch_core::grid::grid;
use dispatch_core::problem::*;
use dispatch_core::score::{walk, Scorer, Stop};
use dispatch_core::search::{solve, Limits, Outcome};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

static ENDED: AtomicBool = AtomicBool::new(false);
extern "C" fn on_signal(_: libc::c_int) {
    ENDED.store(true, Ordering::Relaxed);
}

fn main() {
    let started = Instant::now();
    for s in [libc::SIGTERM, libc::SIGINT] {
        // SAFETY: the handler only sets a flag
        unsafe { libc::signal(s, on_signal as *const () as libc::sighandler_t) };
    }
    if let Err(e) = run(started) {
        eprintln!("{e}");
        std::process::exit(2);
    }
}

fn read(path: &str) -> Result<Value, String> {
    let t = std::fs::read(path).map_err(|e| format!("{path}: {e}"))?;
    serde_json::from_slice(&t).map_err(|e| format!("{path}: {e}"))
}

/// Nobody ever reads half a file.
fn write(path: &str, v: &Value) -> Result<(), String> {
    let part = format!("{path}.{}.part", std::process::id());
    std::fs::write(&part, v.to_string() + "\n").and_then(|_| std::fs::rename(&part, path)).map_err(|e| {
        let _ = std::fs::remove_file(&part);
        format!("{path}: {e}")
    })
}

fn utc_now() -> String {
    let t = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs()) as i64;
    let (z, s) = (t / 86400 + 719468, t % 86400);
    let era = z / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + (m <= 2) as i64;
    format!("{y:04}-{m:02}-{:02}T{:02}:{:02}:{:02}Z", doy - (153 * mp + 2) / 5 + 1, s / 3600, s % 3600 / 60, s % 60)
}

fn run(started: Instant) -> Result<(), String> {
    let (mut files, mut cfg) = (vec![], Config::default());
    let (mut seconds, mut seed, mut workers, mut generations, mut start, mut stats) = (None, None, None, None, None, None);
    let mut args = std::env::args().skip(1);
    let mut gridded = false;
    while let Some(a) = args.next() {
        if !a.starts_with("--") {
            files.push(a);
            continue;
        }
        let v = args.next().ok_or_else(|| format!("{a} needs a value"))?;
        let n = || v.parse::<f64>().map_err(|_| format!("{a} needs a number"));
        match &a[..] {
            "--seconds" => seconds = Some(n()?),
            "--seed" => seed = Some(n()? as i64 as u64),
            "--workers" => workers = Some(n()?.max(1.0) as usize),
            "--generations" => generations = Some(n()? as u64),
            "--start" => start = Some(v),
            "--grid" => gridded = n()? != 0.0,
            "--stats" => stats = Some(v),
            "--config" => cfg.read(&read(&v)?)?,
            "--set" => {
                for kv in v.split(',') {
                    let (k, x) = kv.split_once('=').ok_or("--set wants name=value")?;
                    cfg.set(k, x.parse().map_err(|_| format!("{k} needs a number"))?)?;
                }
            }
            _ => return Err(format!("unknown option {a}")),
        }
    }
    let [problem, solution] = &files[..] else { return Err("usage: dispatch-solver problem.json solution.json [--seconds N] [--seed N] [--workers N] [--start solution.json] [--grid 1]".into()) };
    let mut p = read(problem)?;
    let own: Vec<usize> = p["jobs"].as_array().map_or(vec![], |a| (0..a.len()).filter(|&j| !a[j]["fixed_slot"].is_null()).collect());
    let areas = if gridded { grid(&mut p) } else { vec![] };
    let mut info = json!({"name": "dispatch-solver", "version": env!("CARGO_PKG_VERSION")});
    let (i, f) = match compile(&p) {
        Ok(x) => x,
        Err(e) => {
            // the solution must name its problem; without an id there is nothing to answer
            let id = p.get("id").and_then(|x| x.as_str()).ok_or_else(|| format!("{problem}: {e}"))?;
            return write(solution, &json!({"format": "xray-dispatch-solution/1", "problem_id": id, "outcome": "failed", "message": e, "made": utc_now(), "solver": info}));
        }
    };
    let seed = seed.unwrap_or(f.seed);
    let mut start = start.map_or(Ok(vec![]), |s| start_plans(&read(&s)?, &f))?;
    let mut lim = Limits {
        started,
        // a little is kept back for the last comparison and for writing
        seconds: { let s: f64 = seconds.unwrap_or(f.seconds); (s - 0.05 - i.nj as f64 * 1e-4).max(s * 0.5) },
        generations,
        workers: workers.unwrap_or_else(|| std::thread::available_parallelism().map_or(1, |n| n.get())),
        ended: &|| ENDED.load(Ordering::Relaxed),
    };
    let named = i.goals.named();
    let (whole, mut i) = (lim.seconds, i);
    if !areas.is_empty() {
        // first everybody in their own area; then what did not fit there may go to anybody
        lim.seconds = whole * 0.4;
        let out = solve(&i, &cfg, seed, &lim, &start, &mut |_, _, _, _, _| ());
        let mut left = out.undone.clone();
        if let Some(best) = out.front.first() {
            left = (0..i.nj as u32).filter(|j| !best.1.iter().any(|r| r.contains(j))).collect();
            start.extend(out.front.iter().map(|x| x.1.clone()));
        }
        for j in left {
            if !own.contains(&(j as usize)) {
                p["jobs"][j as usize]["fixed_slot"] = Value::Null;
            }
        }
        i = compile(&p)?.0;
        lim.seconds = whole;
    }
    let mut told = 0.0;
    let out = solve(&i, &cfg, seed, &lim, &start, &mut |t, gen, steps, front, low| {
        if t - told >= 1.0 {
            told = t;
            let best: Map<String, Value> = (0..8).filter(|&c| named[c] && low[c].is_finite()).map(|c| (GOALS[c].to_string(), r3(low[c]))).collect();
            eprintln!("{}", json!({"seconds": (t * 100.0).round() / 100.0, "generation": gen, "evaluations": steps, "front": front, "best": best}));
        }
    });
    info["seed"] = json!(seed as i64);
    info["seconds"] = json!((started.elapsed().as_secs_f64() * 100.0).round() / 100.0);
    let doc = solution_of(&i, &f, &out, info)?;
    write(solution, &doc)?;
    if let Some(s) = stats {
        let front: Vec<&Goals> = out.front.iter().map(|x| &x.0).collect();
        write(&s, &json!({"areas": areas, "front": front, "moments": out.moments, "generations": out.generations, "steps": out.steps, "parts": out.parts, "seconds": started.elapsed().as_secs_f64(), "config": cfg.list().into_iter().map(|(k, v)| (k.to_string(), json!(v))).collect::<Map<_, _>>()}))?;
    }
    Ok(())
}

fn start_plans(v: &Value, f: &File) -> Result<Vec<Vec<Vec<u32>>>, String> {
    let job: HashMap<&str, u32> = f.job_ids.iter().enumerate().map(|(k, s)| (&s[..], k as u32)).collect();
    let slot: HashMap<&str, usize> = f.slot_ids.iter().enumerate().map(|(k, s)| (&s[..], k)).collect();
    let rows = |v: &Value, k: &str| v.get(k).and_then(|x| x.as_array()).cloned().unwrap_or_default();
    let mut plans = vec![];
    for p in rows(v, "plans") {
        let mut r = vec![vec![]; f.slot_ids.len()];
        for q in rows(&p, "routes") {
            // jobs and slots that are gone since then are passed over
            if let Some(&s) = q["slot"].as_str().and_then(|s| slot.get(s)) {
                r[s] = rows(&q, "stops").iter().filter_map(|x| job.get(x["job"].as_str()?).copied()).collect();
            }
        }
        plans.push(r);
    }
    Ok(plans)
}

fn r3(v: f64) -> Value {
    json!((v * 1000.0).round() / 1000.0)
}

fn label(c: usize) -> &'static str {
    ["Most work done", "Least late", "Shortest day", "Least walking", "Most even", "Fewest zone changes", "Fewest people", "Urgent work first"][c]
}

fn reason(i: &Instance, routes: &[Vec<u32>], done: &[bool], j: usize) -> &'static str {
    let may: Vec<usize> = (0..i.ns).filter(|&s| i.fit(s, j)).collect();
    if may.is_empty() {
        "no_slot"
    } else if i.after[j].iter().any(|&a| !done[a as usize]) {
        "after"
    } else if may.iter().all(|&s| routes[s].len() >= i.max_jobs[s]) {
        "max_jobs"
    } else if i.earliest[j] > -NEVER || i.latest[j] < NEVER {
        "window"
    } else {
        "no_time"
    }
}

fn solution_of(i: &Instance, f: &File, out: &Outcome, info: Value) -> Result<Value, String> {
    let head = |outcome: &str| json!({"format": "xray-dispatch-solution/1", "problem_id": f.id, "outcome": outcome, "made": utc_now(), "solver": info});
    if out.front.is_empty() {
        let mut d = head("infeasible");
        let names: Vec<&str> = out.undone.iter().take(20).map(|&j| &f.job_ids[j as usize][..]).collect();
        d["message"] = json!(format!("No plan was found that does every job that has to be done. In the way: {}{}", names.join(", "), if out.undone.len() > 20 { " and more" } else { "" }));
        return Ok(d);
    }
    let named = i.goals.named();
    let goals = |g: &Goals| (0..8).filter(|&c| named[c]).map(|c| json!({"goal": GOALS[c], "value": r3(g[c])})).collect::<Vec<_>>();
    let rows: Vec<Goals> = out.front.iter().map(|x| x.0).collect();
    let free = &i.goals.free;
    let chosen = pick(&rows, free, i.goals.max_plans);
    let best = if free.is_empty() { 0 } else { recommended(&rows, &chosen, free) };
    let mut sc = Scorer::default();
    let mut plans = vec![];
    let mut doc = head("solved");
    for (n, &r) in chosen.iter().enumerate() {
        let routes = &out.front[r].1;
        // the exact scorer has the last word: the search shares no code with it
        let (g, broken) = sc.score_plan(i, routes);
        if broken.iter().any(|b| *b > 0.0) || (0..8).any(|c| (g[c] - rows[r][c]).abs() > 1e-6 * g[c].abs().max(1.0)) {
            return Err(format!("internal error: the search and the scorer disagree: {:?} {g:?} {broken:?}", rows[r]));
        }
        // a tie-break, not a goal: the same plan with less standing around before appointments
        let mut calm = routes.clone();
        wait_less(i, &mut calm);
        let (routes, g) = (&calm, sc.score_plan(i, &calm).0);
        sc.settle_waits(i, |s| &routes[s][..]);
        let mut done = vec![false; i.nj];
        let mut rs = vec![];
        for (s, q) in routes.iter().enumerate().filter(|x| !x.1.is_empty()) {
            let mut stops = vec![];
            let (end, _) = walk(i, s, q, sc.ready(), |x: Stop| {
                done[x.job as usize] = true;
                stops.push(json!({"job": f.job_ids[x.job as usize], "arrive": r3(x.arrive), "start": r3(x.start), "finish": r3(x.finish)}));
            });
            rs.push(json!({"slot": f.slot_ids[s], "stops": stops, "finish": r3(end)}));
        }
        let left: Vec<Value> = (0..i.nj).filter(|&j| !done[j]).map(|j| json!({"job": f.job_ids[j], "reason": reason(i, routes, &done, j)})).collect();
        let mut p = json!({"id": format!("plan-{}", n + 1), "goals": goals(&g), "routes": rs, "unassigned": left});
        if !free.is_empty() {
            let tops: Vec<&str> = free.iter().filter(|&&c| chosen.len() > 1 && chosen.iter().all(|&q| rows[q][c] >= rows[r][c] - 1e-9)).map(|&c| label(c)).collect();
            p["label"] = json!(match (tops.is_empty(), r == best) {
                (true, true) => "Best balance".to_string(),
                (true, false) => "In between".to_string(),
                (false, true) => format!("{} (recommended)", tops.join(", ")),
                (false, false) => tops.join(", "),
            });
        }
        if r == best {
            doc["recommended"] = p["id"].clone();
        }
        plans.push(p);
    }
    doc["plans"] = json!(plans);
    let every = out.frames.len().div_ceil(200).max(1);
    let shots: Vec<Value> = out
        .frames
        .iter()
        .step_by(every)
        .map(|x| {
            let r: Vec<Value> = x.routes.iter().enumerate().filter(|q| !q.1.is_empty()).map(|(s, q)| json!({"slot": f.slot_ids[s], "jobs": q.iter().map(|&j| &f.job_ids[j as usize]).collect::<Vec<_>>()})).collect();
            json!({"seconds": r3(x.seconds), "goals": goals(&x.goals), "routes": r})
        })
        .collect();
    if !shots.is_empty() {
        doc["search"] = json!(shots);
    }
    Ok(doc)
}
