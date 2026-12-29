//! Problems in 8 bytes, C3 section 3.
use crate::c1::ProblemCode;
use crate::values::Trouble;
use std::collections::HashMap;

/// Bits 8 to 49: the problem starts in the cell being worked out, whose place isn't known yet.
pub const HERE: u64 = ((1 << 42) - 1) << 8;
use ProblemCode::*;
pub const CODES: [ProblemCode; 16] = [Div0, NotNumber, NotYesNo, NotDate, Group, Name, Gone, ProblemCode::None, Number, Loop, Spill, Input, Parse, Function, Limit, Stale];

pub fn here(code: ProblemCode) -> u64 { code as u64 | HERE }
/// Bits 8 to 49 for a cell. Sheets past 255 can't be told apart from earlier ones.
pub fn place(sheet: u16, row: u32, col: u32) -> u64 { ((sheet as u64 & 0xFF) << 8) | ((col as u64 & 0x3FFF) << 16) | ((row as u64 & 0xF_FFFF) << 30) }
/// Fills in the cell, if the problem started "here".
pub fn stamp(payload: u64, sheet: u16, row: u32, col: u32) -> u64 { if payload & HERE == HERE { payload & !HERE | place(sheet, row, col) } else { payload } }

/// The table of `parts`. Index 0 is "none".
pub(super) struct Parts { list: Vec<Vec<String>>, find: HashMap<Vec<String>, u32>, vacant: Vec<u32> }
impl Parts {
    pub fn new() -> Self { Parts { list: vec![vec![]], find: HashMap::new(), vacant: vec![] } }
    fn add(&mut self, parts: &[String]) -> u32 {
        if parts.is_empty() { return 0 }
        if let Some(&i) = self.find.get(parts) { return i }
        let i = match self.vacant.pop() {
            Some(i) => { self.list[i as usize] = parts.to_vec(); i }
            // 14 bits. After that the sentence loses its detail, which beats losing the problem.
            Option::None if self.list.len() >= 1 << 14 => return 0,
            Option::None => { self.list.push(parts.to_vec()); self.list.len() as u32 - 1 }
        };
        self.find.insert(parts.to_vec(), i);
        i
    }
    /// Frees every index that isn't marked.
    pub fn sweep(&mut self, used: &[bool]) {
        for (i, parts) in self.list.iter_mut().enumerate().skip(1) {
            if !used[i] && !parts.is_empty() { self.find.remove(parts); parts.clear(); self.vacant.push(i as u32) }
        }
    }
    pub fn size(&self) -> usize { self.list.len() }
}
pub(super) fn index(payload: u64) -> usize { (payload >> 50) as usize }
pub(super) fn pack(t: &Trouble, parts: &mut Parts) -> u64 {
    t.code as u64 | t.from.map_or(HERE, |(s, r, c)| place(s, r, c)) | (parts.add(&t.parts) as u64) << 50
}
pub(super) fn unpack(p: u64, parts: &Parts) -> Trouble {
    let from = (p & HERE != HERE).then_some(((p >> 8) as u16 & 0xFF, (p >> 30) as u32 & 0xF_FFFF, (p >> 16) as u32 & 0x3FFF));
    Trouble { code: CODES[(p & 0xF) as usize], parts: parts.list.get(index(p)).cloned().unwrap_or_default(), from }
}
