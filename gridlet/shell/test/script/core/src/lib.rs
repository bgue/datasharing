//! Scripts in real WebAssembly without packet E: the real store, compiler and runner, and a book of one plain sheet.
use gridlet_core::codegen::HELPERS;
use gridlet_core::ir::How;
use gridlet_core::script::{self, At, Book, Old, Run, Want, FUEL, HELP, HELPS};
use gridlet_core::store::{Column, Reader, Store};
use gridlet_core::values::{self, Now, Out, V};
use std::cell::Cell;
use std::rc::Rc;

#[link(wasm_import_module = "host")]
extern "C" {
    /// As in shell/src/bridge/wasm-core.ts.
    fn compile(at: *const u8, len: usize, count: u32) -> i32;
    #[link_name = "library"]
    fn put_library(place: u32, index: u32);
    fn set_fuel(n: i32);
    /// 0: told, 1: failed, 2: finished, with how many cells changed; 3: a mistake; 4: stopped.
    fn said(what: u32, n: u32, at: *const u8, len: usize);
}

struct Plain { store: Store, columns: Vec<Column>, olds: Vec<Out> }
impl Book for Plain {
    fn store(&mut self) -> &mut Store { &mut self.store }
    fn home(&self) -> u16 { 0 }
    fn width(&self, _: u16) -> u32 { 0 }
    fn sort(&mut self, _: Vec<At>, _: &[(u16, u32)], _: u16, _: u32, _: bool) -> usize { 0 }
    fn unsort(&mut self) {}
    fn sheet(&self, name: &str) -> Option<u16> { name.eq_ignore_ascii_case("Sheet").then_some(0) }
    fn column(&self, _: u16, name: &str) -> Option<u32> { ["one", "two", "three"].iter().position(|n| n.eq_ignore_ascii_case(name)).map(|i| i as u32) }
    fn data(&self, _: u16) -> (u32, u32) { (1, 100_001) }
    fn read(&mut self, at: At) -> Out { self.store.get(self.columns[at.col as usize], at.row) }
    fn columns(&mut self, _: u16, first: u32, count: u32, _: (u32, u32)) -> Vec<Column> { self.columns[first as usize..(first + count) as usize].to_vec() }
    fn write(&mut self, at: At, v: &Out) -> Result<Old, String> {
        let col = self.columns[at.col as usize];
        // Numbers fit in the log. Packet E can do the same for table text.
        let old = match self.store.get(col, at.row) {
            Out::Blank => Old { kind: 0, payload: 0 },
            Out::Number(n) => Old { kind: 1, payload: n.to_bits() },
            v => { self.olds.push(v); Old { kind: 2, payload: 0 } }
        };
        self.store.set(col, at.row, v);
        Ok(old)
    }
    fn put_back(&mut self, at: At, old: Old) {
        let v = match old.kind { 0 => Out::Blank, 1 => Out::Number(f64::from_bits(old.payload)), _ => self.olds.pop().unwrap_or(Out::Blank) };
        self.store.set(self.columns[at.col as usize], at.row, &v);
    }
    fn forget(&mut self, _: At, _: Old) {}
}

thread_local!(static BOOK: Cell<*mut Plain> = const { Cell::new(std::ptr::null_mut()) });
fn book() -> &'static mut Plain {
    // SAFETY: made once and never freed; one thread, and compiled code holds no Rust reference.
    unsafe {
        if BOOK.get().is_null() {
            let mut store = Store::new();
            let columns = (0..3).map(|_| store.column()).collect();
            BOOK.set(Box::into_raw(Box::new(Plain { store, columns, olds: vec![] })));
        }
        &mut *BOOK.get()
    }
}

extern "C" fn at<const N: u32>(args: u32, count: u32, out: u32) {
    if N >= HELP { return script::help(N, args, count, out) }
    let store = &mut book().store;
    let mut random = || 0.5;
    let mut now = Now { now: 46188.5, region: "en-US", random: &mut random };
    let answer = {
        let r = Reader::new(store);
        let v = |i: u32| r.slot(args + 16 * i).unwrap_or(V::Blank);
        const HOWS: [How; 7] = [How::Same, How::Differs, How::Less, How::More, How::AtMost, How::AtLeast, How::Contains];
        match N.checked_sub(HELPERS) {
            None => { let slots: Vec<Option<V>> = (0..count).map(|i| r.slot(args + 16 * i)).collect(); values::call(N as u16, &slots, None, &mut now) }
            Some(0) => values::number(v(0)),
            Some(1) => values::yes_no(v(0)),
            Some(2) => values::text(v(0), "en-US"),
            Some(3) => values::date(v(0)),
            Some(4) => values::join(v(0), v(1), "en-US"),
            Some(5) => values::compare(match v(2) { V::Number(n) => HOWS[n as usize], _ => How::Same }, v(0), v(1), "en-US"),
            _ => Out::Blank,
        }
    };
    store.answer(out, &answer);
}
type Entry = extern "C" fn(u32, u32, u32);
macro_rules! places { ($($n:expr),*) => { [$(($n, at::<{ $n }> as Entry)),*] } }
/// SUM is function 0. No others are needed here.
static ENTRIES: [(u32, Entry); 43] = places!(0, HELPERS, HELPERS + 1, HELPERS + 2, HELPERS + 3, HELPERS + 4, HELPERS + 5, HELPERS + 6,
    HELP, HELP + 1, HELP + 2, HELP + 3, HELP + 4, HELP + 5, HELP + 6, HELP + 7, HELP + 8, HELP + 9, HELP + 10, HELP + 11, HELP + 12, HELP + 13,
    HELP + 14, HELP + 15, HELP + 16, HELP + 17, HELP + 18, HELP + 19, HELP + 20, HELP + 21, HELP + 22, HELP + 23, HELP + 24, HELP + 25, HELP + 26, HELP + 27, HELP + 28, HELP + 29, HELP + 30, HELP + 31, HELP + 32, HELP + 33, HELP + 34);

#[no_mangle]
pub extern "C" fn bench_start() {
    assert_eq!(HELPS, 35);
    for (place, f) in ENTRIES { unsafe { put_library(place, f as usize as u32) } }
}
#[no_mangle]
pub extern "C" fn bench_alloc(len: usize) -> *mut u8 { Box::into_raw(vec![0u8; len].into_boxed_slice()) as *mut u8 }
/// Runs the script's first handler to its end, or for `slices` slices and then presses Stop. Gives how many slices it took.
/// # Safety
/// `text` and `len` are from `bench_alloc`, and not used again.
#[no_mangle]
pub unsafe extern "C" fn bench_run(text: *mut u8, len: usize, slices: u32) -> u32 {
    let text = String::from_utf8(Box::from_raw(std::ptr::slice_from_raw_parts_mut(text, len)).into_vec()).unwrap_or_default();
    let tell = |what: u32, n: usize, s: &str| said(what, n as u32, s.as_ptr(), s.len());
    let b = book();
    let program = match script::compile(&text, b) { Ok(p) => Rc::new(p), Err(m) => { tell(3, m[0].line as usize, &m[0].sentence); return 0 } };
    let first = compile(program.bytes.as_ptr(), program.bytes.len(), program.functions);
    let mut run = Run::start(program, 0, None, b);
    for n in 1.. {
        let want = if n > slices { run.stop(b) } else {
            run.go(b, &mut |k, frame, base| {
                set_fuel(FUEL);
                // SAFETY: a function pointer is a place in the table, where the page put a function of this type.
                let f: extern "C" fn(u32, u32) -> i32 = std::mem::transmute(first as usize + k as usize);
                f(frame, base)
            })
        };
        match want {
            Want::Tell { text } => tell(0, 0, &text),
            Want::Failed { line, sentence, .. } => { tell(1, line as usize, &sentence); return n }
            Want::Kept { changed, .. } => { tell(2, changed.len(), ""); return n }
            Want::Stopped => { tell(4, 0, ""); return n }
            _ => {}
        }
    }
    0
}
