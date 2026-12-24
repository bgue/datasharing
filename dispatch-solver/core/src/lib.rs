pub mod calm;
pub mod problem;
pub mod config;
pub mod front;
pub mod grid;
pub mod lns;
pub mod nsga;
pub mod rng;
pub mod score;
pub mod search;
pub mod split;
pub mod state;

/// The C interface for Python (`fast_evaluator.py`), so check.py can compare this scorer with the reference.
pub mod ffi {
    use crate::{problem, score};
    use std::ffi::{c_char, CStr};

    /// # Safety
    /// `json` is a NUL-terminated string. Null comes back when it is no problem file.
    #[no_mangle]
    pub unsafe extern "C" fn dispatch_new(json: *const c_char) -> *mut problem::Instance {
        let text = CStr::from_ptr(json).to_bytes();
        match serde_json::from_slice(text).map_err(|e| e.to_string()).and_then(|v| problem::compile(&v)) {
            Ok((i, _)) => Box::into_raw(Box::new(i)),
            Err(_) => std::ptr::null_mut(),
        }
    }

    /// # Safety
    /// The arrays have the sizes of `PlanBatch` and `Scores` in interfaces.py.
    #[no_mangle]
    pub unsafe extern "C" fn dispatch_score(i: *const problem::Instance, plans: usize, order: *const i32, ptr: *const i32, goals: *mut f64, broken: *mut f64, threads: usize) {
        let i = &*i;
        score::score_batch(
            i,
            std::slice::from_raw_parts(order, plans * i.nj),
            std::slice::from_raw_parts(ptr, plans * (i.ns + 1)),
            std::slice::from_raw_parts_mut(goals, plans * 8),
            std::slice::from_raw_parts_mut(broken, plans * 11),
            threads,
        );
    }

    /// # Safety
    /// `i` comes from `dispatch_new` and is not used again.
    #[no_mangle]
    pub unsafe extern "C" fn dispatch_free(i: *mut problem::Instance) {
        if !i.is_null() {
            drop(Box::from_raw(i));
        }
    }
}
