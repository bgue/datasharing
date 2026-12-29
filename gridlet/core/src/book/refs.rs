//! The one way from the book to packet A's reading of formulas. Tests can put a simple stand-in in its place while
//! packet A is being built.
use crate::patter::{self, Change, Place};
use std::cell::Cell;

#[derive(Clone, Copy)]
pub struct StandIn {
    pub rewrite: fn(&str, &Place, &Change) -> Option<String>,
    pub good_name: fn(&str) -> bool,
}
thread_local!(static STAND_IN: Cell<Option<StandIn>> = const { Cell::new(None) });

/// For tests only. Holds for the calling thread.
pub fn use_stand_in(stand_in: Option<StandIn>) { STAND_IN.with(|s| s.set(stand_in)); }

pub(super) fn rewrite(text: &str, place: &Place, change: &Change) -> Option<String> {
    match STAND_IN.with(Cell::get) { Some(s) => (s.rewrite)(text, place, change), None => patter::rewrite(text, place, change) }
}
pub(super) fn good_name(name: &str) -> bool {
    match STAND_IN.with(Cell::get) { Some(s) => (s.good_name)(name), None => patter::good_name(name) }
}
