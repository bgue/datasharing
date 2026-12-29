//! Packet D. Contract: C2 section 6 and C3 sections 5 and 6.
//!
//! A shape becomes one function that loops over rows. `lower` turns steps into nodes whose inputs are numbered; `emit`
//! writes the loop's body, keeping track of the types each value can have. The body is written twice where that pays:
//! once for rows whose numeric inputs are all numbers or blank, without checks, and once for everything else.
//!
//! **After the inputs, a frame also holds** (C3 leaves this open): the address of `Store::strings_home`, u32, then u32 0,
//! then slots for calling library functions, the answer first. `frame` gives the size and `Frame::fill` writes it.
pub(crate) mod emit;
pub(crate) mod lower;

use crate::ir::Steps;
use crate::store::{Place, Store};

#[derive(Clone, Debug, PartialEq)]
pub enum Source {
    Cell(crate::ir::CellAt), Row { col: u32 }, Const(crate::c1::Value),
    /// A list input (Area, Column or Each): one fixed slot with tag 8, prepared by the caller.
    List(crate::ir::Step),
}
/// Input `j` of the frame. `fixed`: the same for every row.
#[derive(Clone, Debug, PartialEq)]
pub struct Input { pub source: Source, pub fixed: bool }
#[derive(Clone, Debug)]
pub struct Shape { /** Equal keys share a kernel. */ pub key: String, pub inputs: Vec<Input> }

/// In `Step::Lib`'s `args`: an input left empty. It reaches the function as a slot with tag 255.
pub const EMPTY: usize = usize::MAX;
/// Where the helpers of C3 section 6 start in `g.lib`: number, yes or no, text, date, join, compare, power.
pub const HELPERS: u32 = 512;
/// Added to `count` when a library function is given a test by row, as one slot after the `count & 0xFFFF` others.
pub const ONLY: u32 = 65_536;

/// What the answers are for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Use {
    /// Cells: a blank answer becomes 0, and problems marked "here" get the cell's place.
    Cell,
    /// The steps inside `Each`: blanks stay blank, and "here" stays, for the formula around it to fill in.
    List,
}

/// The same cell used twice is one input. Every constant is its own input, so the key needs only its type.
/// Constants inside `Each` stay in the key, because the list is one input as a whole.
pub fn shape(steps: &Steps) -> Shape {
    let key = serde_json::to_string(&lower::without_constants(steps)).expect("steps are plain data");
    Shape { key, inputs: lower::lower(steps).inputs }
}
/// One module exporting k0, k1, … in this order.
pub fn compile(shapes: &[&Steps]) -> Vec<u8> { emit::module(shapes.iter().map(|s| (*s, Use::Cell))) }
/// As `compile`, saying for each what its answers are for.
pub fn compile_for(shapes: &[(&Steps, Use)]) -> Vec<u8> { emit::module(shapes.iter().copied()) }

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Frame { pub bytes: u32, strings: u32 }
pub fn frame(steps: &Steps) -> Frame { lower::lower(steps).frame() }
impl Frame {
    /// Writes a frame at `at`. `inputs` in the shape's order, each with its `fixed`.
    pub fn fill(&self, store: &Store, at: u32, (sheet, row, col): (u16, u32, u32), output: Place, inputs: impl IntoIterator<Item = (Place, bool)>) {
        store.write_u32(at, row);
        store.write_u32(at + 4, col | (sheet as u32 & 0xFF) << 24);
        store.write_u32(at + 8, output.tags);
        store.write_u32(at + 12, output.pays);
        let mut p = at + 16;
        for (i, fixed) in inputs { store.write_u32(p, i.tags); store.write_u32(p + 4, i.pays | fixed as u32); p += 8 }
        debug_assert_eq!(p, at + self.strings, "one place for each input");
        store.write_u32(at + self.strings, store.strings_home());
    }
}
