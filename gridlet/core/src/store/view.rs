//! Memory seen as `values::V` and `values::Cells`.
use super::{problem, tag, Place, Store, CHUNK_ROWS};
use crate::values::{Cells, Trouble, V};
use std::cell::RefCell;

static RECORD: Trouble = Trouble { code: crate::c1::ProblemCode::Group, parts: vec![], from: None };

/// Keeps things at a fixed address until it goes itself, so that a view can lend them out.
struct Shelf<T>(RefCell<Vec<*mut T>>);
impl<T> Shelf<T> {
    fn new() -> Self { Shelf(RefCell::new(vec![])) }
    fn put(&self, v: T) -> &T {
        let p = Box::into_raw(Box::new(v));
        self.0.borrow_mut().push(p);
        // SAFETY: freed only in `drop`, and the answer can't outlive `self`.
        unsafe { &*p }
    }
}
impl<T> Drop for Shelf<T> {
    // SAFETY: each came from `Box::into_raw` once.
    fn drop(&mut self) { for p in self.0.get_mut().drain(..) { drop(unsafe { Box::from_raw(p) }) } }
}

/// Lends out values. Problems and lists need a place to live while someone looks at them, and this is it:
/// make one for each library call and drop it afterwards.
pub struct Reader<'s> { store: &'s Store, troubles: Shelf<Trouble>, lists: Shelf<List<'s>> }
impl<'s> Reader<'s> {
    pub fn new(store: &'s Store) -> Self { Reader { store, troubles: Shelf::new(), lists: Shelf::new() } }
    pub fn view(&self, t: u8, payload: u64) -> V<'_> {
        match t {
            tag::PROBLEM => V::Problem(self.troubles.put(self.store.trouble(payload))),
            // Functions can't work with a whole record.
            tag::RECORD => V::Problem(&RECORD),
            tag::LIST => V::List(self.lists.put(List::new(self.store, payload as u32))),
            _ => self.store.plain(t, payload),
        }
    }
    pub fn cell(&self, at: Place) -> V<'_> { self.view(self.store.mem.read(at.tags), self.store.mem.read(at.pays)) }
    /// None if the slot stands for an input left empty.
    pub fn slot(&self, at: u32) -> Option<V<'_>> {
        let t = self.store.mem.read::<u32>(at) as u8;
        (t != tag::EMPTY).then(|| self.view(t, self.store.mem.read(at + 8)))
    }
}

/// A list header, C3 section 6.
pub struct List<'s> { reader: Box<Reader<'s>>, kind: u32, rows: u32, cols: u32, at: u32, first: u32 }
impl<'s> List<'s> {
    pub fn new(store: &'s Store, header: u32) -> Self {
        let [kind, rows, cols, at] = store.mem.read::<[u32; 4]>(header);
        let first = if kind == 1 { store.mem.read(at + 4 * cols) } else { 0 };
        List { reader: Box::new(Reader::new(store)), kind, rows, cols, at, first }
    }
    fn chunk(&self, row: u32, col: u32) -> u32 {
        let mem = &self.reader.store.mem;
        mem.read(mem.read::<u32>(self.at + 4 * col) + 4 * (row / CHUNK_ROWS))
    }
    /// The same as `Reader::view`, but nothing stays behind.
    #[inline(always)]
    fn show(&self, t: u8, payload: u64, f: &mut dyn FnMut(V<'_>)) {
        match t {
            tag::NUMBER => f(V::Number(f64::from_bits(payload))),
            tag::PROBLEM => f(V::Problem(&self.reader.store.trouble(payload))),
            tag::RECORD => f(V::Problem(&RECORD)),
            tag::LIST => f(V::List(&List::new(self.reader.store, payload as u32))),
            _ => f(self.reader.store.plain(t, payload)),
        }
    }
}
impl Cells for List<'_> {
    fn size(&self) -> (u32, u32) { (self.rows, self.cols) }
    fn get(&self, row: u32, col: u32) -> V<'_> {
        if row >= self.rows || col >= self.cols { return V::Blank }
        if self.kind == 0 { return self.reader.slot(self.at + 16 * (row * self.cols + col)).unwrap_or(V::Blank) }
        let r = self.first + row;
        self.reader.cell(Place::new(self.chunk(r, col), r % CHUNK_ROWS))
    }
    fn each(&self, f: &mut dyn FnMut(V<'_>)) {
        let store = self.reader.store;
        if self.kind == 0 {
            for i in 0..self.rows * self.cols { let at = self.at + 16 * i; self.show(store.mem.read::<u32>(at) as u8, store.mem.read(at + 8), f) }
            return;
        }
        let (mut row, end) = (self.first, self.first + self.rows);
        let mut chunks = vec![0; self.cols as usize];
        while row < end {
            let stop = end.min((row / CHUNK_ROWS + 1) * CHUNK_ROWS);
            for (c, chunk) in chunks.iter_mut().enumerate() { *chunk = self.chunk(row, c as u32) }
            if chunks.iter().all(|&c| c == store.blank_chunk) {
                for _ in 0..(stop - row) * self.cols { f(V::Blank) }
            } else {
                for r in row..stop { for &c in &chunks { let p = Place::new(c, r % CHUNK_ROWS); self.show(store.mem.read(p.tags), store.mem.read(p.pays), f) } }
            }
            row = stop;
        }
    }
}

impl Store {
    /// Everything but problems and lists, which need somewhere to live.
    fn plain(&self, t: u8, payload: u64) -> V<'_> {
        let n = f64::from_bits(payload);
        match t {
            tag::NUMBER => V::Number(n),
            tag::YES_NO => V::YesNo(n != 0.0),
            tag::DATE => V::Date(n),
            tag::TEXT => V::Text(self.strings.get(&self.mem, payload as u32)),
            tag::LOOSE => V::Text(self.mem.text(payload as u32, (payload >> 32) as u32)),
            tag::WAITING => V::Waiting,
            _ => V::Blank,
        }
    }
    pub(super) fn trouble(&self, payload: u64) -> Trouble { problem::unpack(payload, &self.parts) }
}
