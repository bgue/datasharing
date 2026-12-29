//! What compiled code calls: C3 section 6. Packet C does the work.
use crate::c1::ProblemCode;
use crate::codegen::{HELPERS, ONLY};
use crate::ir::How;
use crate::store::{Reader, Store};
use crate::values::{self, Cells, Now, Out, Trouble, V};
use std::cell::Cell;

/// What library functions need to know besides their inputs.
pub struct Env { pub store: Store, pub now: f64, pub region: String, pub random: u64, power: u16 }
impl Env {
    pub fn new(store: Store) -> Env { Env { store, now: 0.0, region: "en-US".into(), random: 0, power: values::find("POWER").unwrap_or(0) } }
}

thread_local!(static CURRENT: Cell<*mut Env> = const { Cell::new(std::ptr::null_mut()) });
/// Must be set before each call of compiled code.
pub(super) fn enter(env: *mut Env) { CURRENT.with(|c| c.set(env)) }

const HOWS: [How; 7] = [How::Same, How::Differs, How::Less, How::More, How::AtMost, How::AtLeast, How::Contains];

/// `splitmix64`: every seed gives a good row of numbers, neighbouring ones included.
pub(super) fn random(state: &mut u64) -> f64 {
    *state = state.wrapping_add(0x9E37_79B9_7F4A_7C15);
    let mut z = *state;
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    ((z ^ (z >> 31)) >> 11) as f64 / (1u64 << 53) as f64
}

/// The function or helper at `place`. Only compiled code calls this, while an `Engine` is running it.
pub fn library(place: u32, args: u32, count: u32, answer: u32) {
    // SAFETY: `enter` was given the engine's own box just before the call, and the engine touches it only afterwards.
    let Some(env) = (unsafe { CURRENT.with(Cell::get).as_mut() }) else { return };
    let Env { store, now, region, random: state, power } = env;
    let mut next = || random(state);
    let mut now = Now { now: *now, region, random: &mut next };
    let result = {
        let reader = Reader::new(store);
        let slot = |i: u32| reader.slot(args + 16 * i);
        let value = |i: u32| slot(i).unwrap_or(V::Blank);
        match place.checked_sub(HELPERS) {
            None => {
                let n = count & 0xFFFF;
                let only = if count & ONLY != 0 { slot(n) } else { None };
                let only: Option<&dyn Cells> = match only { Some(V::List(l)) => Some(l), _ => None };
                // Most functions take few inputs, and are called for every row.
                if n <= 4 {
                    let few = [0, 1, 2, 3].map(|i| if i < n { slot(i) } else { None });
                    values::call(place as u16, &few[..n as usize], only, &mut now)
                } else {
                    let all: Vec<Option<V>> = (0..n).map(slot).collect();
                    values::call(place as u16, &all, only, &mut now)
                }
            }
            Some(0) => values::number(value(0)),
            Some(1) => values::yes_no(value(0)),
            Some(2) => values::text(value(0), now.region),
            Some(3) => values::date(value(0)),
            Some(4) => values::join(value(0), value(1), now.region),
            Some(5) => {
                let how = match value(2) { V::Number(n) => HOWS.get(n as usize).copied(), _ => None };
                values::compare(how.unwrap_or(How::Same), value(0), value(1), now.region)
            }
            Some(6) => values::call(*power, &[slot(0), slot(1)], None, &mut now),
            Some(_) => Out::Problem(Trouble { code: ProblemCode::Function, parts: vec![], from: None }),
        }
    };
    store.answer(answer, &result);
}
