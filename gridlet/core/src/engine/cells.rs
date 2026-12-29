//! The calculated cells of each sheet, by position, and which of them hold content of their own.
use crate::book::{Live, SheetInfo};
use crate::store::tag::{LOOSE, TEXT};
use crate::store::{Column, Place, Store};

/// A list whose places are looked up all the time. A slice does that by itself, where `Vec` calls a function.
pub struct Fast<T>(Vec<T>);
impl<T> Default for Fast<T> { fn default() -> Self { Fast(vec![]) } }
impl<T> std::ops::Deref for Fast<T> { type Target = [T]; #[inline(always)] fn deref(&self) -> &[T] { self.0.as_slice() } }
impl<T> std::ops::DerefMut for Fast<T> { #[inline(always)] fn deref_mut(&mut self) -> &mut [T] { self.0.as_mut_slice() } }
impl<T> Fast<T> {
    #[inline(always)]
    pub fn push(&mut self, v: T) { put(&mut self.0, v) }
    pub fn clear(&mut self) { self.0.clear() }
}
/// Adds to a list, where `push` calls a function every time.
#[inline(always)]
pub fn put<T>(list: &mut Vec<T>, v: T) {
    let n = list.len();
    if n == list.capacity() { list.reserve(1) }
    // There is room for one more, from the line above.
    unsafe { list.as_mut_ptr().add(n).write(v); list.set_len(n + 1) }
}
pub use crate::maps::HashMap as Map;

/// One bit for each row, as far down as needed.
#[derive(Default, Clone)]
pub struct Bits(Vec<u64>);
impl Bits {
    pub fn get(&self, i: u32) -> bool { self.0.get(i as usize / 64).is_some_and(|w| w >> (i % 64) & 1 != 0) }
    pub fn set(&mut self, i: u32, on: bool) {
        let w = i as usize / 64;
        if w >= self.0.len() { if !on { return } self.0.resize(w + 1, 0) }
        if on { self.0[w] |= 1 << (i % 64) } else { self.0[w] &= !(1 << (i % 64)) }
    }
    /// The next row from `i` on whose bit is `on`, or `end`.
    pub fn next(&self, i: u32, end: u32, on: bool) -> u32 {
        let (mut w, mut from) = (i as usize / 64, i % 64);
        while (w as u32) * 64 < end {
            let Some(&word) = self.0.get(w) else { return if on { end } else { end.min(i.max(w as u32 * 64)) } };
            let word = (if on { word } else { !word }) >> from << from;
            if word != 0 { return end.min(w as u32 * 64 + word.trailing_zeros()) }
            w += 1;
            from = 0;
        }
        end
    }
    /// Stretches of rows from `lo` up to `end` whose bit is `on`.
    pub fn runs(&self, lo: u32, end: u32, on: bool, mut f: impl FnMut(u32, u32)) {
        let mut a = self.next(lo, end, on);
        while a < end { let b = self.next(a, end, !on); f(a, b); a = self.next(b, end, on); }
    }
    /// The row after the last one set.
    pub fn end(&self) -> u32 { self.0.iter().rposition(|&w| w != 0).map_or(0, |w| w as u32 * 64 + 64 - self.0[w].leading_zeros()) }
    pub fn any(&self) -> bool { self.0.iter().any(|&w| w != 0) }
    fn reorder(&mut self, n: u32, from: &dyn Fn(u32) -> Option<u32>) {
        if !self.any() { return }
        let mut new = Bits::default();
        for i in 0..n { if from(i).is_some_and(|r| self.get(r)) { new.set(i, true) } }
        *self = new;
    }
}

pub struct Col {
    pub cells: Column,
    /// Cells with content of their own, stored blanks included. Rules leave these alone.
    pub filled: Bits,
    pub formula: Bits,
    /// May hold values that no content gave: from a rule, or a list that spilled.
    pub derived: bool,
}
pub struct Sheet {
    pub id: String,
    pub info: SheetInfo,
    /// By position.
    pub cols: Vec<Option<Col>>,
    /// Every value and every bit is above this row.
    pub used: u32,
    /// Positions of hidden rows, in order.
    pub hidden: Vec<u32>,
}
impl Sheet {
    pub fn new(live: &Live, id: &str) -> Option<Sheet> {
        let mut s = Sheet { id: id.to_string(), info: live.sheet_info(id)?, cols: vec![], used: 0, hidden: vec![] };
        s.hide(live);
        Some(s)
    }
    /// Reads the sheet's description again.
    pub fn refresh(&mut self, live: &Live) {
        if let Some(info) = live.sheet_info(&self.id) { self.info = info }
        self.hide(live);
    }
    /// Only what changes with a cell's content.
    pub fn refresh_data(&mut self, live: &Live) { if let Some(data) = live.data(&self.id) { self.info.data = data } }
    fn hide(&mut self, live: &Live) {
        self.hidden = self.info.hidden.iter().flat_map(|r| r.from..r.from + r.count).filter_map(|id| live.row_at(&self.id, id)).collect();
        crate::sort::numbers(&mut self.hidden);
    }
    pub fn col(&self, c: u32) -> Option<&Col> { self.cols.get(c as usize)?.as_ref() }
    pub fn col_mut(&mut self, store: &mut Store, c: u32) -> &mut Col {
        let c = c as usize;
        if c >= self.cols.len() { self.cols.resize_with(c + 1, || None) }
        self.cols[c].get_or_insert_with(|| Col { cells: store.column(), filled: Bits::default(), formula: Bits::default(), derived: false })
    }
    /// Data rows, as first and the one after the last.
    pub fn data(&self) -> (u32, u32) { let (first, n) = self.info.data; (first, first + n) }
    pub fn ruled(&self, c: u32) -> bool { self.info.columns.binary_search_by_key(&c, |x| x.0).is_ok_and(|i| self.info.columns[i].1.rule.is_some()) }
    /// Whether a rule fills this cell.
    pub fn by_rule(&self, r: u32, c: u32) -> bool {
        let (a, b) = self.data();
        r >= a && r < b && self.ruled(c) && !self.col(c).is_some_and(|x| x.filled.get(r))
    }

    /// The position of a row counted without the hidden ones. May be past the end of the sheet.
    pub fn shown(&self, i: u32) -> u32 {
        let (mut lo, mut hi) = (0, self.hidden.len());
        while lo < hi { let m = (lo + hi) / 2; if self.hidden[m] - m as u32 <= i { lo = m + 1 } else { hi = m } }
        i.saturating_add(lo as u32)
    }
    pub fn is_hidden(&self, r: u32) -> bool { !self.hidden.is_empty() && self.hidden.binary_search(&r).is_ok() }

    /// Row and column ids by position, to be compared after they have moved.
    pub fn ids(&self, live: &Live) -> (Vec<u32>, Vec<u32>) {
        ((0..self.used).filter_map(|r| live.row_id(&self.id, r)).collect(), (0..self.cols.len() as u32).filter_map(|c| live.col_id(&self.id, c)).collect())
    }
    /// Puts cells where their rows and columns are now.
    pub fn follow(&mut self, live: &Live, store: &mut Store, (rows, cols): (Vec<u32>, Vec<u32>)) {
        let mut old: Vec<Option<Col>> = std::mem::take(&mut self.cols);
        for (id, col) in cols.iter().zip(old.iter_mut()) {
            let Some(col) = col.take() else { continue };
            match live.col_at(&self.id, *id) {
                Some(c) => { let c = c as usize; if c >= self.cols.len() { self.cols.resize_with(c + 1, || None) } self.cols[c] = Some(col); }
                None => store.drop_column(col.cells),
            }
        }
        let now: Vec<Option<u32>> = rows.iter().map(|&id| live.row_at(&self.id, id)).collect();
        if now.iter().enumerate().all(|(i, &p)| p == Some(i as u32)) { return }
        self.used = now.iter().flatten().max().map_or(0, |m| m + 1);
        let mut from = vec![u32::MAX; self.used as usize];
        for (i, p) in now.iter().enumerate() { if let Some(p) = p { from[*p as usize] = i as u32 } }
        let n = self.used.max(rows.len() as u32);
        let from = |i: u32| from.get(i as usize).copied().filter(|&r| r != u32::MAX);
        for col in self.cols.iter_mut().flatten() {
            store.reorder(col.cells, 0, n, &mut |i| from(i));
            col.filled.reorder(self.used, &from);
            col.formula.reorder(self.used, &from);
        }
    }
    pub fn drop(self, store: &mut Store) { for c in self.cols.into_iter().flatten() { store.drop_column(c.cells) } }
}

// Bytes of the memory shared with compiled code. `Store` keeps its own reading and writing to itself.

#[cfg(target_arch = "wasm32")]
fn ptr(_: &Store, at: u32) -> *mut u8 { at as *mut u8 }
#[cfg(not(target_arch = "wasm32"))]
fn ptr(store: &Store, at: u32) -> *mut u8 { let (base, size) = store.whole(); assert!((at as usize) < size); base.wrapping_add(at as usize) }

/// A tag and its payload.
pub type Raw = (u8, u64);
#[inline(always)]
pub fn raw(store: &Store, at: Place) -> Raw {
    // SAFETY: `Place`s only come from the store, which keeps their chunk or slot in memory.
    unsafe { (ptr(store, at.tags).read(), (ptr(store, at.pays) as *const u64).read_unaligned()) }
}
pub fn set_raw(store: &Store, at: Place, v: Raw) {
    // SAFETY: as in `raw`. The caller has made the chunk its own with `Store::output`.
    unsafe { (ptr(store, at.pays) as *mut u64).write_unaligned(v.1); ptr(store, at.tags).write(v.0) }
}
/// Copies `n` tags and payloads, which must lie in one chunk.
pub fn copy(store: &Store, at: Place, n: u32, tags: &mut Vec<u8>, pays: &mut Vec<u64>) {
    let n = n as usize;
    tags.clear();
    pays.clear();
    tags.reserve(n);
    pays.reserve(n);
    // SAFETY: as in `raw`; there is room for `n` of each, and payloads are aligned to 8 in a chunk.
    unsafe {
        std::ptr::copy_nonoverlapping(ptr(store, at.tags), tags.as_mut_ptr(), n);
        std::ptr::copy_nonoverlapping(ptr(store, at.pays), pays.as_mut_ptr() as *mut u8, 8 * n);
        tags.set_len(n);
        pays.set_len(n);
    }
}
/// The tags of `n` rows in one chunk. Good until the store changes.
pub fn tags(store: &Store, at: Place, n: u32) -> &[u8] {
    // SAFETY: as in `raw`.
    unsafe { std::slice::from_raw_parts(ptr(store, at.tags), n as usize) }
}
/// The first of the cells from `at` on, starting at number `i`, that isn't bit for bit what it was.
#[inline(always)]
pub fn differs(store: &Store, at: Place, tags: &[u8], pays: &[u64], mut i: usize) -> Option<usize> {
    while i < tags.len() {
        if raw(store, Place { tags: at.tags + i as u32, pays: at.pays + 8 * i as u32 }) != (tags[i], pays[i]) { return Some(i) }
        i += 1;
    }
    None
}
/// Whether two texts, problems or numbers are the same value. Loose text may be the same at another address.
#[inline(always)]
pub fn same(store: &Store, a: Raw, b: Raw) -> bool { a == b || matches!(a.0, LOOSE | TEXT) && same_text(store, a, b) }
fn same_text(store: &Store, a: Raw, b: Raw) -> bool {
    let text = |v: Raw| -> Option<&[u8]> {
        match v.0 {
            // SAFETY: loose text stays until `Store::tidy`, which no comparison spans.
            LOOSE => { let n = (v.1 >> 32) as usize; Some(if n == 0 { &[] } else { unsafe { std::slice::from_raw_parts(ptr(store, v.1 as u32), n) } }) }
            TEXT => Some(store.string(v.1 as u32).as_bytes()),
            _ => None,
        }
    };
    matches!((text(a), text(b)), (Some(x), Some(y)) if x == y)
}

/// A number for each cell, 0 for none, in blocks of 64 rows.
#[derive(Default)]
pub struct Grid { blocks: Map<u64, Box<[u32; 64]>> }
impl Grid {
    fn key(s: u16, c: u32, r: u32) -> u64 { (s as u64) << 48 | (c as u64) << 24 | (r >> 6) as u64 }
    pub fn get(&self, s: u16, r: u32, c: u32) -> u32 { self.blocks.get(&Self::key(s, c, r)).map_or(0, |b| b[r as usize % 64]) }
    pub fn slot(&mut self, s: u16, r: u32, c: u32) -> &mut u32 { &mut self.blocks.at(Self::key(s, c, r), || Box::new([0; 64]))[r as usize % 64] }
    /// Those that aren't 0, from row `lo` to `hi`, both included.
    pub fn each(&self, s: u16, c: u32, lo: u32, hi: u32, mut f: impl FnMut(u32, u32)) {
        if self.blocks.is_empty() { return }
        if lo == hi { let v = self.get(s, lo, c); if v != 0 { f(lo, v) } return }
        let mut block = |first: u32, b: &[u32; 64]| {
            let (mut r, end) = (lo.max(first), hi.min(first + 63));
            while r <= end { let v = b[r as usize % 64]; if v != 0 { f(r, v) } r += 1 }
        };
        if ((hi >> 6) - (lo >> 6)) as usize > self.blocks.len() {
            let mut keys: Vec<u64> = self.blocks.keys().copied().filter(|k| k >> 24 == Self::key(s, c, 0) >> 24 && (*k as u32 & 0xFF_FFFF) >= lo >> 6 && (*k as u32 & 0xFF_FFFF) <= hi >> 6).collect();
            crate::sort::by_number(&mut keys, |&k| k);
            for k in keys { block((k as u32 & 0xFF_FFFF) << 6, &self.blocks[&k]) }
        } else {
            for k in lo >> 6..=hi >> 6 { if let Some(b) = self.blocks.get(&Self::key(s, c, k << 6)) { block(k << 6, b) } }
        }
    }
}
