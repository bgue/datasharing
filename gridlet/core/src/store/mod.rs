//! Packet D. Contract: C3 sections 1 to 4: tags, chunks, problems, string table, slots, lists.
//! The design is packet D's; packets C and E use it through `values::Cells` and the functions listed in BUILD.md.
//!
//! **Addresses.** Everything here is found by a `u32` address, as in C3. In WebAssembly that is the real address in the
//! one memory, and pieces come from Rust's own allocator. Elsewhere real addresses have 64 bits, so each `Store` owns
//! one large block (`mem::Mem`, 256 MB reserved, used only as touched), and an address is the distance from its start.
//! The bytes are the same either way. Tests give that block to a WebAssembly runner as its memory (`Store::whole`),
//! and compiled code then works on the very same cells.
//!
//! **Text.** Typed text is in the string table and counted. Calculated text is loose: it lies in scratch memory, or
//! points at a table string's bytes where a formula only passes text on. So neither may be freed while a cell might
//! point at it. `tidy`, between two recalculations, copies the loose text still in use and then frees the rest.
//!
//! **What packet E's glue needs from here**, in the order it is used:
//!
//! 1. `codegen::shape`, then `codegen::compile` for new shapes (`compile_for` with `Use::List` for the steps inside `Each`,
//!    whose blanks and "here" must stay). Shapes of the two uses need separate caches.
//! 2. `codegen::frame(steps)` tells a frame's size; `Store::alloc` makes it and `Frame::fill` writes it.
//! 3. For each input: `Store::input` for a cell; `Store::constant` in a slot of `Store::alloc(16)` for a constant, whose
//!    place is `Place::slot`; `Store::cells` or `Store::items` in a slot, with `Store::write_list`, for a list.
//! 4. `Store::output` for the place to write to, for at most what is left of the chunk. Then call `k`.
//! 5. A library function or helper `(args, count, out)`: make a `Reader`, take `Reader::slot(args + 16 * i)` for `i` below
//!    `count & 0xFFFF`, and one more, the test by row, if `count` has 65,536. Call packet C, drop the reader, then
//!    `Store::answer(out, &answer)`. `codegen::HELPERS` is where the helpers start.
//! 6. `Store::end` when a recalculation ends: lists go. Then `Store::tidy` if `Store::untidy`.
mod mem;
pub mod problem;
mod strings;
mod view;
pub use view::{List, Reader};

use crate::c1::ProblemCode;
use crate::values::{Cells, Out, Trouble};
use mem::Mem;
use std::collections::BTreeSet;

pub mod tag {
    pub const BLANK: u8 = 0;
    pub const NUMBER: u8 = 1;
    pub const YES_NO: u8 = 2;
    pub const DATE: u8 = 3;
    pub const TEXT: u8 = 4;
    pub const LOOSE: u8 = 5;
    pub const PROBLEM: u8 = 6;
    pub const WAITING: u8 = 7;
    pub const LIST: u8 = 8;
    /// A script's record, in a variable or a list of a script. Its payload means something to the script alone.
    pub const RECORD: u8 = 10;
    /// An input left empty, in a slot.
    pub const EMPTY: u8 = 255;
}
pub const CHUNK_ROWS: u32 = 1024;
const CHUNK: u32 = 9216;
/// Addresses in a column's chunk list.
const CHUNKS: u32 = 1024;
const SCRATCH: u32 = 65_536;

/// Where a tag and its payload are.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Place { pub tags: u32, pub pays: u32 }
impl Place {
    fn new(chunk: u32, i: u32) -> Place { Place { tags: chunk + i, pays: chunk + CHUNK_ROWS + 8 * i } }
    /// The first byte of a slot's tag is a tag like any other.
    pub fn slot(at: u32) -> Place { Place { tags: at, pays: at + 8 } }
}
/// A column of cells: the address of its chunk list.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Column(pub u32);

pub struct Store {
    mem: Mem,
    strings: strings::Strings,
    parts: problem::Parts,
    blank_chunk: u32,
    /// Their addresses, as numbers of the one size the core has ordered sets of.
    columns: BTreeSet<u64>,
    scratch: Vec<(u32, u32)>,
    top: u32,
    end: u32,
    /// Bytes of scratch in use after the last `tidy`, and now.
    kept: usize,
    used: usize,
    /// List headers and what belongs to them, until `end`.
    lists: Vec<(u32, u32)>,
}

impl Default for Store { fn default() -> Self { Self::new() } }

impl Store {
    pub fn new() -> Store { Self::with_fold(crate::values::fold) }
    /// `fold` is only asked about text that isn't plain ASCII.
    pub fn with_fold(fold: fn(&str) -> String) -> Store {
        let mut mem = Mem::new();
        let strings = strings::Strings::new(&mut mem, fold);
        let blank_chunk = mem.alloc(CHUNK);
        Store { mem, strings, parts: problem::Parts::new(), blank_chunk, columns: BTreeSet::new(), scratch: vec![], top: 0, end: 0, kept: 0, used: 0, lists: vec![] }
    }

    // Memory

    /// Zeroed and aligned to 16. For frames and slots.
    pub fn alloc(&mut self, size: u32) -> u32 { self.mem.alloc(size) }
    pub fn free(&mut self, at: u32, size: u32) { self.mem.free(at, size) }
    pub fn read_u32(&self, at: u32) -> u32 { self.mem.read(at) }
    pub fn write_u32(&self, at: u32, v: u32) { self.mem.write(at, v) }
    /// All of the memory outside WebAssembly, to lend to a WebAssembly runner in tests.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn whole(&self) -> (*mut u8, usize) { self.mem.whole() }

    // Columns

    pub fn column(&mut self) -> Column {
        let list = self.mem.alloc(4 * CHUNKS);
        for i in 0..CHUNKS { self.mem.write(list + 4 * i, self.blank_chunk) }
        self.columns.insert(list.into());
        Column(list)
    }
    pub fn drop_column(&mut self, col: Column) {
        self.clear(col, 0, CHUNKS * CHUNK_ROWS);
        self.columns.remove(&col.0.into());
        self.mem.free(col.0, 4 * CHUNKS);
    }
    fn chunk(&self, col: Column, row: u32) -> u32 { debug_assert!(row < CHUNKS * CHUNK_ROWS); self.mem.read(col.0 + 4 * (row / CHUNK_ROWS)) }
    fn own_chunk(&mut self, col: Column, row: u32) -> u32 {
        let chunk = self.chunk(col, row);
        if chunk != self.blank_chunk { return chunk }
        let chunk = self.mem.alloc(CHUNK);
        self.mem.write(col.0 + 4 * (row / CHUNK_ROWS), chunk);
        chunk
    }
    /// For reading only: it may be in the shared blank chunk. Good for the rest of this chunk.
    pub fn input(&self, col: Column, row: u32) -> Place { Place::new(self.chunk(col, row), row % CHUNK_ROWS) }
    /// For compiled code to write `n` rows, which must be in one chunk. Lets go of what was there.
    pub fn output(&mut self, col: Column, row: u32, n: u32) -> Place {
        debug_assert!(n > 0 && row % CHUNK_ROWS + n <= CHUNK_ROWS);
        let p = Place::new(self.own_chunk(col, row), row % CHUNK_ROWS);
        self.let_go(p, n);
        p
    }
    /// Takes away uses of table text in these cells.
    fn let_go(&mut self, p: Place, n: u32) {
        if !self.mem.bytes(p.tags, n).contains(&tag::TEXT) { return }
        for i in 0..n {
            if self.mem.read::<u8>(p.tags + i) == tag::TEXT {
                self.strings.release(&self.mem, self.mem.read(p.pays + 8 * i));
                self.mem.write(p.tags + i, tag::BLANK);
                self.mem.write(p.pays + 8 * i, 0u64);
            }
        }
    }
    /// Makes cells blank, and gives back chunks that are blank all over.
    pub fn clear(&mut self, col: Column, row: u32, n: u32) {
        let (mut r, end) = (row, row + n);
        while r < end {
            let stop = end.min((r / CHUNK_ROWS + 1) * CHUNK_ROWS);
            let chunk = self.chunk(col, r);
            if chunk != self.blank_chunk {
                let p = Place::new(chunk, r % CHUNK_ROWS);
                self.let_go(p, stop - r);
                for i in 0..stop - r { self.mem.write(p.tags + i, tag::BLANK); self.mem.write(p.pays + 8 * i, 0u64) }
                if self.mem.bytes(chunk, CHUNK_ROWS).iter().all(|&t| t == tag::BLANK) {
                    self.mem.write(col.0 + 4 * (r / CHUNK_ROWS), self.blank_chunk);
                    self.mem.free(chunk, CHUNK);
                }
            }
            r = stop;
        }
    }
    /// Puts the cells of `n` rows in a new order, for sorting, inserting and deleting: row `first + i` gets what was in
    /// row `from(i)`, or nothing.
    pub fn reorder(&mut self, col: Column, first: u32, n: u32, from: &mut dyn FnMut(u32) -> Option<u32>) {
        let new: Vec<(u8, u64)> = (0..n).map(|i| from(i).map_or((0, 0), |r| { let p = self.input(col, r); (self.mem.read(p.tags), self.mem.read(p.pays)) })).collect();
        for &(t, p) in &new { if t == tag::TEXT { self.strings.keep(&self.mem, p as u32) } }
        self.clear(col, first, n);
        for (i, &(t, p)) in new.iter().enumerate() {
            if t == tag::BLANK { continue }
            let row = first + i as u32;
            let at = Place::new(self.own_chunk(col, row), row % CHUNK_ROWS);
            self.write(at, t, p);
        }
    }
    /// Text goes into the string table. A list can't be in a cell, and becomes a `group` problem.
    pub fn set(&mut self, col: Column, row: u32, v: &Out) { self.store(col, row, v, true) }
    /// As `set`, for a calculated answer: text stays loose.
    pub fn set_answer(&mut self, col: Column, row: u32, v: &Out) { self.store(col, row, v, false) }
    fn store(&mut self, col: Column, row: u32, v: &Out, table: bool) {
        if *v == Out::Blank { return self.clear(col, row, 1) }
        let group = Out::Problem(Trouble { code: ProblemCode::Group, parts: vec![], from: None });
        let (t, p) = self.pack(if matches!(v, Out::List { .. }) { &group } else { v }, table);
        let at = self.output(col, row, 1);
        self.write(at, t, p);
    }
    pub fn get(&self, col: Column, row: u32) -> Out { self.value(self.input(col, row)) }
    pub fn tag(&self, col: Column, row: u32) -> u8 { self.mem.read(self.input(col, row).tags) }

    // Values

    fn write(&self, at: Place, t: u8, payload: u64) { self.mem.write(at.pays, payload); self.mem.write(at.tags, t) }
    /// Table text is kept once more; loose text and lists stay in this memory until `tidy` and `end`.
    fn pack(&mut self, v: &Out, table: bool) -> (u8, u64) {
        let number = |t, n: f64| if n.is_finite() { (t, (n + 0.0).to_bits()) } else { (tag::PROBLEM, problem::here(ProblemCode::Number)) };
        match v {
            Out::Blank => (tag::BLANK, 0),
            Out::Number(n) => number(tag::NUMBER, *n),
            Out::Date(n) => number(tag::DATE, *n),
            Out::YesNo(b) => (tag::YES_NO, (*b as u8 as f64).to_bits()),
            Out::Text(s) if table => { let id = self.strings.intern(&mut self.mem, s); self.strings.keep(&self.mem, id); (tag::TEXT, id as u64) }
            Out::Text(s) => { let (at, len) = self.loose(s); (tag::LOOSE, at as u64 | (len as u64) << 32) }
            Out::Problem(t) => (tag::PROBLEM, problem::pack(t, &mut self.parts)),
            Out::Waiting => (tag::WAITING, 0),
            Out::List { rows, cols, items } => (tag::LIST, self.items(*rows, *cols, items) as u64),
        }
    }
    /// What is in a cell or slot.
    pub fn value(&self, at: Place) -> Out { out(Reader::new(self).cell(at)) }
    /// Writes a slot for a library function's answer. Text is loose.
    pub fn answer(&mut self, slot: u32, v: &Out) { let (t, p) = self.pack(v, false); self.write_slot(slot, t, p) }
    /// Writes a slot for a constant, whose text goes into the string table. `forget` it before reusing the slot.
    pub fn constant(&mut self, slot: u32, v: &Out) { let (t, p) = self.pack(v, true); self.write_slot(slot, t, p) }
    pub fn forget(&mut self, slot: u32) { self.let_go(Place::slot(slot), 1) }
    pub fn write_list(&self, slot: u32, header: u32) { self.write_slot(slot, tag::LIST, header as u64) }
    pub fn write_empty(&self, slot: u32) { self.write_slot(slot, tag::EMPTY, 0) }
    fn write_slot(&self, slot: u32, t: u8, payload: u64) { self.mem.write(slot, t as u64); self.mem.write(slot + 8, payload) }

    // Text

    /// The id of this text in the table. Without `keep` it lasts until the next `tidy`.
    pub fn intern(&mut self, text: &str) -> u32 { self.strings.intern(&mut self.mem, text) }
    pub fn keep(&mut self, id: u32) { self.strings.keep(&self.mem, id) }
    pub fn release(&mut self, id: u32) { self.strings.release(&self.mem, id) }
    pub fn string(&self, id: u32) -> &str { self.strings.get(&self.mem, id) }
    /// The id of the text with capitals ignored.
    pub fn folded(&self, id: u32) -> u32 { self.strings.entry(&self.mem, id).folded }
    pub fn uses(&self, id: u32) -> u32 { self.strings.entry(&self.mem, id).uses }
    pub fn strings(&self) -> usize { self.strings.count() }
    /// Holds the address of the string table, which moves as it grows. For `codegen::Frame`.
    pub fn strings_home(&self) -> u32 { self.strings.home }
    /// Address and length of a copy in scratch memory.
    pub fn loose(&mut self, text: &str) -> (u32, u32) {
        let len = text.len() as u32;
        if self.end - self.top < len || self.top == 0 {
            let size = len.max(SCRATCH);
            self.top = self.mem.alloc(size);
            self.end = self.top + size;
            self.scratch.push((self.top, size));
        }
        let at = self.top;
        self.mem.save(at, text.as_bytes());
        self.top += len;
        self.used += len as usize;
        (at, len)
    }

    // Lists

    fn list(&mut self, header: [u32; 4]) -> u32 { let at = self.temp(16); self.mem.write(at, header); at }
    fn temp(&mut self, size: u32) -> u32 { let at = self.mem.alloc(size); self.lists.push((at, size)); at }
    /// Columns side by side, `rows` rows from `first`. Gives the header's address, good until `end`.
    pub fn cells(&mut self, cols: &[Column], first: u32, rows: u32) -> u32 {
        let n = cols.len() as u32;
        let at = self.temp(4 * n + 4);
        for (i, c) in cols.iter().enumerate() { self.mem.write(at + 4 * i as u32, c.0) }
        self.mem.write(at + 4 * n, first);
        self.list([1, rows, n, at])
    }
    /// Values given one by one, row by row. Good until `end`.
    pub fn items(&mut self, rows: u32, cols: u32, items: &[Out]) -> u32 {
        debug_assert_eq!(items.len(), rows as usize * cols as usize);
        let at = self.temp(16 * items.len() as u32);
        for (i, v) in items.iter().enumerate() { self.answer(at + 16 * i as u32, v) }
        self.list([0, rows, cols, at])
    }
    /// A recalculation has ended: every list goes.
    pub fn end(&mut self) { for (at, size) in std::mem::take(&mut self.lists) { self.mem.free(at, size) } }

    // Tidying

    /// Whether `tidy` is worth its walk over every chunk.
    pub fn untidy(&self) -> bool { self.used > 2 * self.kept + (4 << 20) || self.strings.idle() > 100_000 }
    /// Between recalculations only. Loose text moves and unused strings go, so nothing may hold on to an address, except
    /// `slots`: single slots kept from one recalculation to the next, such as constants.
    pub fn tidy(&mut self, slots: &[u32]) {
        self.end();
        let old = std::mem::take(&mut self.scratch);
        (self.top, self.end, self.used) = (0, 0, 0);
        let mut parts = vec![false; self.parts.size()];
        for col in self.columns.clone().into_iter().map(|c| Column(c as u32)) {
            for i in 0..CHUNKS {
                let chunk = self.chunk(col, i * CHUNK_ROWS);
                if chunk == self.blank_chunk { continue }
                for r in 0..CHUNK_ROWS { self.tidy_one(Place::new(chunk, r), &mut parts) }
            }
        }
        for &s in slots { self.tidy_one(Place::slot(s), &mut parts) }
        for (at, size) in old { self.mem.free(at, size) }
        self.strings.sweep(&mut self.mem);
        self.parts.sweep(&parts);
        self.kept = self.used;
    }
    fn tidy_one(&mut self, at: Place, parts: &mut [bool]) {
        let t = self.mem.read::<u8>(at.tags);
        if t != tag::LOOSE && t != tag::PROBLEM { return }
        let payload = self.mem.read::<u64>(at.pays);
        if t == tag::PROBLEM { parts[problem::index(payload)] = true; return }
        let text = self.mem.text(payload as u32, (payload >> 32) as u32).to_string();
        let (a, len) = self.loose(&text);
        self.mem.write(at.pays, a as u64 | (len as u64) << 32);
    }
}

/// A copy that stands on its own.
pub fn out(v: crate::values::V) -> Out {
    use crate::values::V;
    match v {
        V::Blank => Out::Blank,
        V::Number(n) => Out::Number(n),
        V::YesNo(b) => Out::YesNo(b),
        V::Date(n) => Out::Date(n),
        V::Text(s) => Out::Text(s.to_string()),
        V::Problem(t) => Out::Problem(t.clone()),
        V::Waiting => Out::Waiting,
        V::List(l) => out_list(l),
    }
}
fn out_list(l: &dyn Cells) -> Out {
    let (rows, cols) = l.size();
    let mut items = Vec::with_capacity(rows as usize * cols as usize);
    l.each(&mut |v| items.push(out(v)));
    Out::List { rows, cols, items }
}
