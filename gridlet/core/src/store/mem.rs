//! The one memory. See the top of store/mod.rs for how this works in and out of WebAssembly.

pub struct Mem {
    #[cfg(not(target_arch = "wasm32"))]
    arena: Arena,
}

/// Everything asked for is rounded up to this, and aligned to it.
const GRAIN: u32 = 16;

#[cfg(target_arch = "wasm32")]
impl Mem {
    pub fn new() -> Mem { Mem {} }
    fn layout(size: u32) -> std::alloc::Layout {
        match std::alloc::Layout::from_size_align(size.max(1) as usize, GRAIN as usize) { Ok(l) => l, Err(_) => panic!("too much memory asked for") }
    }
    /// Zeroed.
    pub fn alloc(&mut self, size: u32) -> u32 {
        let layout = Self::layout(size);
        // SAFETY: the size is at least 1.
        let at = unsafe { std::alloc::alloc_zeroed(layout) };
        if at.is_null() { std::alloc::handle_alloc_error(layout) }
        at as u32
    }
    pub fn free(&mut self, at: u32, size: u32) {
        // SAFETY: only called with what `alloc` gave, for the same size.
        unsafe { std::alloc::dealloc(at as *mut u8, Self::layout(size)) }
    }
    pub fn ptr(&self, at: u32) -> *mut u8 { at as *mut u8 }
}

#[cfg(not(target_arch = "wasm32"))]
struct Arena { /** What the system gave. */ whole: *mut u8, base: *mut u8, top: u32, spare: std::collections::HashMap<u32, Vec<u32>> }

#[cfg(not(target_arch = "wasm32"))]
impl Mem {
    /// Reserved, not used: the system hands out pages as they are touched.
    pub const ROOM: usize = 256 << 20;
    /// What a WebAssembly runner wants its memory aligned to.
    const PAGE: usize = 65_536;
    /// Only a small alignment gets zeroed pages from the system. For a larger one Rust writes the zeros itself, and then
    /// all 256 MB are in use from the start. So the start of a page is looked for inside a slightly larger block.
    fn layout() -> std::alloc::Layout { std::alloc::Layout::from_size_align(Self::ROOM + Self::PAGE, 16).unwrap() }
    pub fn new() -> Mem {
        // SAFETY: the size isn't 0.
        let whole = unsafe { std::alloc::alloc_zeroed(Self::layout()) };
        assert!(!whole.is_null(), "no room for the test memory");
        let base = whole.wrapping_add(whole.align_offset(Self::PAGE));
        Mem { arena: Arena { whole, base, top: 1024, spare: Default::default() } }
    }
    /// Zeroed.
    pub fn alloc(&mut self, size: u32) -> u32 {
        let size = size.max(1).next_multiple_of(GRAIN);
        if let Some(at) = self.arena.spare.get_mut(&size).and_then(Vec::pop) {
            // SAFETY: a piece of this size, given back earlier.
            unsafe { self.ptr(at).write_bytes(0, size as usize) };
            return at;
        }
        let at = self.arena.top;
        assert!(at as usize + size as usize <= Self::ROOM, "the test memory is full");
        self.arena.top += size;
        at
    }
    pub fn free(&mut self, at: u32, size: u32) { self.arena.spare.entry(size.max(1).next_multiple_of(GRAIN)).or_default().push(at) }
    pub fn ptr(&self, at: u32) -> *mut u8 {
        debug_assert!(at != 0 && (at as usize) < Self::ROOM);
        // SAFETY: inside the arena.
        unsafe { self.arena.base.add(at as usize) }
    }
    pub fn whole(&self) -> (*mut u8, usize) { (self.arena.base, Self::ROOM) }
}
#[cfg(not(target_arch = "wasm32"))]
impl Drop for Mem {
    // SAFETY: allocated in `new` with the same layout.
    fn drop(&mut self) { unsafe { std::alloc::dealloc(self.arena.whole, Self::layout()) } }
}

// Compiled code writes this memory too, so it is only touched through raw pointers and never borrowed for long.
impl Mem {
    #[inline(always)]
    pub fn read<T: Copy>(&self, at: u32) -> T {
        // SAFETY: addresses come from `alloc`, and T is a plain number.
        unsafe { (self.ptr(at) as *const T).read_unaligned() }
    }
    #[inline(always)]
    pub fn write<T: Copy>(&self, at: u32, v: T) {
        // SAFETY: as in `read`.
        unsafe { (self.ptr(at) as *mut T).write_unaligned(v) }
    }
    pub fn copy(&self, from: u32, to: u32, size: u32) {
        // SAFETY: as in `read`.
        unsafe { std::ptr::copy(self.ptr(from), self.ptr(to), size as usize) }
    }
    pub fn save(&self, at: u32, bytes: &[u8]) {
        // SAFETY: as in `read`; `bytes` can't be inside a piece just made for it.
        unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(), self.ptr(at), bytes.len()) }
    }
    pub fn bytes(&self, at: u32, len: u32) -> &[u8] {
        if len == 0 { return &[] }
        // SAFETY: as in `read`. Text is never changed in place; it is only freed with `&mut Store`.
        unsafe { std::slice::from_raw_parts(self.ptr(at), len as usize) }
    }
    pub fn text(&self, at: u32, len: u32) -> &str {
        // SAFETY: only whole strings are ever saved, and compiled code only copies addresses.
        unsafe { std::str::from_utf8_unchecked(self.bytes(at, len)) }
    }
}
