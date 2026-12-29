//! The way in and out of the page: see the top of shell/src/bridge/wasm-core.ts and of store/mod.rs.
#![cfg(target_arch = "wasm32")]
use super::{library, Engine, Machine};
use crate::c1::{Answer, Reply};
use crate::codegen::HELPERS;
use crate::json::written;
use crate::script::{help, HELP, HELPS};
use std::cell::UnsafeCell;

#[link(wasm_import_module = "host")]
extern "C" {
    fn answer(at: *const u8, len: usize, view: *const u8, view_len: usize);
    fn compile(at: *const u8, len: usize, count: u32) -> i32;
    fn release(first: u32, count: u32);
    #[link_name = "library"]
    fn put_library(place: u32, index: u32);
    fn set_fuel(n: i32);
    fn fuel() -> i32;
    fn now() -> f64;
    fn seed() -> i32;
}

struct Browser;
impl Machine for Browser {
    // SAFETY, for all of these: the page only reads what it is given, before it returns.
    fn compile(&mut self, bytes: &[u8], count: u32) -> Option<u32> { u32::try_from(unsafe { compile(bytes.as_ptr(), bytes.len(), count) }).ok() }
    fn release(&mut self, first: u32, count: u32) { unsafe { release(first, count) } }
    fn call(&mut self, kernel: u32, frame: u32, rows: u32) -> bool {
        // SAFETY: a function pointer is a place in the table, where the page put a kernel of this type.
        let k: extern "C" fn(u32, u32) -> i32 = unsafe { std::mem::transmute(kernel as usize) };
        k(frame, rows) == 0
    }
    fn refuel(&mut self) { unsafe { set_fuel(i32::MAX) } }
    fn script(&mut self, function: u32, frame: u32, base: u32, n: i32) -> i32 {
        // SAFETY: as in `call`.
        let f: extern "C" fn(u32, u32) -> i32 = unsafe { std::mem::transmute(function as usize) };
        unsafe { set_fuel(n) }
        f(frame, base)
    }
    fn fuel(&mut self) -> i32 { unsafe { fuel() } }
    fn set_fuel(&mut self, n: i32) { unsafe { set_fuel(n) } }
    fn now(&self) -> f64 { unsafe { now() } }
    fn seed(&self) -> u32 { unsafe { seed() as u32 } }
}

struct Only(UnsafeCell<Option<Engine<Browser>>>);
// SAFETY: a worker has one thread.
unsafe impl Sync for Only {}
static ENGINE: Only = Only(UnsafeCell::new(None));

/// SAFETY: no two of the functions below are ever at work at once. Compiled code calls back only `library` and `help`,
/// which get at the engine through pointers that it gave out for that: see `Engine::go`.
fn engine() -> &'static mut Engine<Browser> { unsafe { &mut *ENGINE.0.get() }.get_or_insert_with(|| Engine::new(Browser)) }
fn say(bytes: &[u8], view: Option<&[u8]>) {
    // An empty view still has an address that isn't 0.
    unsafe { answer(bytes.as_ptr(), bytes.len(), view.map_or(std::ptr::null(), <[u8]>::as_ptr), view.map_or(0, <[u8]>::len)) }
}
fn send() {
    for (a, view) in engine().answers() { say(&written(&a), view.as_deref()) }
}

/// Compiled code calls each function by its place, so each needs an entry of its own that knows its number.
extern "C" fn at<const N: u32>(args: u32, count: u32, out: u32) { if N < HELP { library(N, args, count, out) } else { help(N, args, count, out) } }
type Entry = extern "C" fn(u32, u32, u32);
macro_rules! places { ($first:expr; $($tens:literal)*) => { [$(places!(ten $first + 10 * $tens)),*] }; (ten $n:expr) => { [
    at::<{ $n }>, at::<{ $n + 1 }>, at::<{ $n + 2 }>, at::<{ $n + 3 }>, at::<{ $n + 4 }>,
    at::<{ $n + 5 }>, at::<{ $n + 6 }>, at::<{ $n + 7 }>, at::<{ $n + 8 }>, at::<{ $n + 9 }>,
] }; }
static FUNCTIONS: [[Entry; 10]; 10] = places!(0; 0 1 2 3 4 5 6 7 8 9);
static HELPING: [[Entry; 10]; 1] = places!(HELPERS; 0);
static SCRIPTING: [[Entry; 10]; 4] = places!(HELP; 0 1 2 3);
// One without an entry would end the core at its first call.
const _: () = assert!(HELPS <= 40);

#[no_mangle]
pub extern "C" fn gridlet_start() {
    std::panic::set_hook(Box::new(|info| {
        // The page must hear of it, as everything after this moment is lost.
        let reply = Reply::Crashed { message: info.to_string() };
        say(&written(&Answer { n: None, reply }), None)
    }));
    let count = crate::values::functions().len();
    assert!(count <= FUNCTIONS.as_flattened().len(), "a function has no entry");
    for (i, f) in FUNCTIONS.as_flattened().iter().take(count).enumerate() { unsafe { put_library(i as u32, *f as usize as u32) } }
    for (i, f) in HELPING.as_flattened().iter().take(7).enumerate() { unsafe { put_library(HELPERS + i as u32, *f as usize as u32) } }
    for (i, f) in SCRIPTING.as_flattened().iter().take(HELPS as usize).enumerate() { unsafe { put_library(HELP + i as u32, *f as usize as u32) } }
}
/// Room for a message.
#[no_mangle]
pub extern "C" fn gridlet_alloc(len: usize) -> *mut u8 {
    // A big message is a book, and its cells need many times its size. Growing the memory for it 64 KB at a time takes
    // browsers longer than all the rest, so it is grown once. Memory given back stays, and unused pages cost nothing.
    if len > 1 << 20 { let _ = Vec::<u8>::new().try_reserve_exact((8 * len).min(1 << 30)); }
    Box::into_raw(vec![0u8; len].into_boxed_slice()) as *mut u8
}
/// SAFETY: `at` and `len` are from `gridlet_alloc`, and not used again.
#[no_mangle]
pub unsafe extern "C" fn gridlet_ask(at: *mut u8, len: usize) {
    engine().ask(Box::from_raw(std::ptr::slice_from_raw_parts_mut(at, len)));
    send();
}
#[no_mangle]
pub extern "C" fn gridlet_more() -> i32 { let more = engine().more(); send(); more as i32 }
