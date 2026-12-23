//! Everything that can be tuned, with the values found by tune/. `--set name=value,...` or `--config file.json` change them.
use serde_json::Value;

macro_rules! config {
    ($($(#[doc = $doc:literal])* $name:ident = $default:expr;)*) => {
        #[derive(Clone, Debug)]
        pub struct Config { $($(#[doc = $doc])* pub $name: f64,)* }
        impl Default for Config { fn default() -> Self { Config { $($name: $default,)* } } }
        impl Config {
            pub fn set(&mut self, name: &str, value: f64) -> Result<(), String> {
                match name { $(stringify!($name) => self.$name = value,)* _ => return Err(format!("no setting is called {name}")) }
                Ok(())
            }
            pub fn list(&self) -> Vec<(&'static str, f64)> { vec![$((stringify!($name), self.$name),)*] }
        }
    };
}

config! {
    /// plans in the population of each part
    pop = 29.0;
    /// children made per part and generation
    kids = 12.0;
    /// ruin-and-recreate steps each child gets; 1 switches local search off
    ls_iters = 2875.0;
    /// jobs taken out in one step, on average
    ruin = 5.9;
    /// longest piece taken from one route
    piece = 4.0;
    /// share of steps that take out random jobs instead of neighbours
    p_random = 0.071;
    /// share of steps that empty a whole route
    p_route = 0.029;
    /// chance to skip a position when putting a job back
    blink = 0.0076;
    /// chance to leave a job out for now although it fits
    skip = 0.005;
    /// temperature at the start and the end, as a share of the average cost of a job
    t0 = 3.7;
    t1 = 0.0017;
    /// what one unit of a settled goal is worth in units of the next, at the start and at the end
    lam0 = 2.2;
    lam1 = 300.0;
    /// share of children with two parents; 0 switches crossover off everywhere
    crossover = 0.068;
    /// how much of the second parent goes over, at most
    cross_share = 0.56;
    /// parents compared in a tournament
    tournament = 7.0;
    /// share of children that start from the archive instead of the population
    p_archive = 0.8;
    /// share of children that explore: weak selection, from the population, half of them with two parents
    explore = 0.4;
    /// share of children judged by the worst goal (Chebyshev) instead of the weighted sum: reaches hollows in the front
    chebyshev = 0.14;
    /// how much worse the settled goals may be and still count as equal in selection, at the start (share); falls to 0
    relax = 0.28;
    /// weights of the orders in which jobs are put back
    by_random = 3.4;
    by_value = 4.7;
    by_ratio = 1.5;
    by_work = 3.4;
    by_far = 3.7;
    by_near = 0.58;
    /// a job looks only at slots with one of this many neighbours (when it has more than 24 slots)
    neighbours = 25.0;
    /// 1: split the problem into independent parts
    split = 1.0;
    /// 2: NSGA-II, 3: NSGA-III, 0: II up to 3 free goals, else III
    nsga = 0.0;
    /// most plans kept in the archive of a part
    archive = 150.0;
}

impl Config {
    pub fn read(&mut self, v: &Value) -> Result<(), String> {
        for (k, x) in v.as_object().ok_or("the settings are not a JSON object")? {
            self.set(k, x.as_f64().ok_or_else(|| format!("{k} is not a number"))?)?;
        }
        Ok(())
    }
}
