//! Gridlet's core. Each folder belongs to one work packet; see ../../BUILD.md.
#[allow(non_snake_case, dead_code)]
pub mod c1; // generated from contracts/c1-types.json
pub mod ir; // the compiler's steps, contracts/c2-formulas.md section 6

pub mod patter; // packet A: reading formulas and typed text, rewriting references
pub mod book; // packet B: the book, operations, undo, journal
pub mod values; // packet C: how values combine, functions
pub mod store; // packet D: memory layout
pub mod codegen; // packet D: steps to WebAssembly
pub mod engine; // packet E: names, dependencies, recalculation, requests
pub mod script; // packet S: scripts that can pause, fail and be undone
