//! The string table, C3 section 4.
use super::mem::Mem;

const ENTRY: u32 = 16;
const GONE: u32 = u32::MAX;
#[derive(Clone, Copy)]
#[repr(C)]
pub struct Entry { pub at: u32, pub len: u32, pub folded: u32, pub uses: u32 }

pub struct Strings {
    /// A fixed place that holds the table's address, so that compiled code finds it after it has grown.
    pub home: u32,
    len: u32,
    room: u32,
    /// Ids by hash, open addressing. 0 is unused, since the empty string is never looked up here.
    index: Vec<u32>,
    filled: usize,
    vacant: Vec<u32>,
    /// Had no uses at some point; looked at again in `sweep`.
    idle: Vec<u32>,
    fold: fn(&str) -> String,
}

fn hash(text: &str) -> usize {
    let mut h = text.len() as u64;
    for c in text.as_bytes().chunks(8) {
        let mut word = [0; 8];
        word[..c.len()].copy_from_slice(c);
        h = (h.rotate_left(5) ^ u64::from_le_bytes(word)).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
    (h ^ (h >> 32)) as usize
}

impl Strings {
    pub fn new(mem: &mut Mem, fold: fn(&str) -> String) -> Strings {
        let (home, room) = (mem.alloc(8), 64);
        let table = mem.alloc(room * ENTRY);
        mem.write(home, table);
        mem.write(table, Entry { at: home, len: 0, folded: 0, uses: 1 });
        Strings { home, len: 1, room, index: vec![0; 128], filled: 0, vacant: vec![], idle: vec![], fold }
    }
    fn place(&self, mem: &Mem, id: u32) -> u32 { mem.read::<u32>(self.home) + id * ENTRY }
    pub fn entry(&self, mem: &Mem, id: u32) -> Entry { mem.read(self.place(mem, id)) }
    pub fn get<'a>(&self, mem: &'a Mem, id: u32) -> &'a str { let e = self.entry(mem, id); mem.text(e.at, e.len) }
    fn find(&self, mem: &Mem, text: &str) -> Option<u32> {
        let mask = self.index.len() - 1;
        let mut i = hash(text) & mask;
        loop {
            match self.index[i] { 0 => return None, GONE => {} id => if self.get(mem, id) == text { return Some(id) } }
            i = (i + 1) & mask;
        }
    }
    fn note(&mut self, h: usize, id: u32) {
        let mask = self.index.len() - 1;
        let mut i = h & mask;
        while self.index[i] != 0 { i = (i + 1) & mask }
        self.index[i] = id;
        self.filled += 1;
    }
    fn add(&mut self, mem: &mut Mem, text: &str, folded: Option<u32>) -> u32 {
        let id = self.vacant.pop().unwrap_or_else(|| {
            if self.len == self.room {
                let (old, new) = (mem.read::<u32>(self.home), mem.alloc(self.room * 2 * ENTRY));
                mem.copy(old, new, self.room * ENTRY);
                mem.write(self.home, new);
                mem.free(old, self.room * ENTRY);
                self.room *= 2;
            }
            self.len += 1;
            self.len - 1
        });
        let at = mem.alloc(text.len() as u32);
        mem.save(at, text.as_bytes());
        mem.write(self.place(mem, id), Entry { at, len: text.len() as u32, folded: folded.unwrap_or(id), uses: 0 });
        if (self.filled + 1) * 4 > self.index.len() * 3 {
            let ids: Vec<u32> = self.index.iter().copied().filter(|&i| i != 0 && i != GONE).collect();
            self.index = vec![0; (ids.len() * 4).next_power_of_two().max(128)];
            self.filled = 0;
            for i in ids { let h = hash(self.get(mem, i)); self.note(h, i) }
        }
        self.note(hash(text), id);
        self.idle.push(id);
        id
    }
    /// The id of this text. It has no use yet: `keep` it, or it goes at the next `sweep`.
    pub fn intern(&mut self, mem: &mut Mem, text: &str) -> u32 {
        if text.is_empty() { return 0 }
        if let Some(id) = self.find(mem, text) { return id }
        let folded = if text.is_ascii() { text.to_ascii_lowercase() } else { (self.fold)(text) };
        if folded == text { return self.add(mem, text, None) }
        let f = if folded.is_empty() { 0 } else { match self.find(mem, &folded) { Some(f) => f, None => self.add(mem, &folded, None) } };
        self.keep(mem, f);
        self.add(mem, text, Some(f))
    }
    pub fn keep(&mut self, mem: &Mem, id: u32) { let mut e = self.entry(mem, id); e.uses += 1; mem.write(self.place(mem, id), e) }
    pub fn release(&mut self, mem: &Mem, id: u32) {
        if id == 0 { return }
        let mut e = self.entry(mem, id);
        debug_assert!(e.uses > 0, "a string was released more often than kept");
        e.uses = e.uses.saturating_sub(1);
        mem.write(self.place(mem, id), e);
        if e.uses == 0 { self.idle.push(id) }
    }
    /// Frees strings without uses. Nothing may still point at their bytes.
    pub fn sweep(&mut self, mem: &mut Mem) {
        while let Some(id) = self.idle.pop() {
            let e = self.entry(mem, id);
            if e.at == 0 || e.uses > 0 { continue }
            let (mask, h) = (self.index.len() - 1, hash(mem.text(e.at, e.len)));
            let mut i = h & mask;
            while self.index[i] != id { i = (i + 1) & mask }
            self.index[i] = GONE;
            mem.free(e.at, e.len);
            mem.write(self.place(mem, id), Entry { at: 0, len: 0, folded: 0, uses: 0 });
            self.vacant.push(id);
            if e.folded != id { self.release(mem, e.folded) }
        }
    }
    pub fn idle(&self) -> usize { self.idle.len() }
    pub fn count(&self) -> usize { self.len as usize - self.vacant.len() }
}
