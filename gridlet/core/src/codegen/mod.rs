//! Packet D. Contract: C2 section 6 and C3 sections 5 and 6.
use crate::ir::Steps;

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

pub fn shape(_steps: &Steps) -> Shape { todo!("packet D") }
/// One module exporting k0, k1, … in this order.
pub fn compile(_shapes: &[&Steps]) -> Vec<u8> { todo!("packet D") }
