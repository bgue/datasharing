//! The order of a sheet's rows or columns: ids as runs, top to bottom, with both directions fast.
use crate::c1::Run;
use std::cell::OnceCell;

/// Above this many runs (after a sort) a flat table is quicker to build and to read than a sorted list of runs.
const DENSE_ABOVE: usize = 4096;

pub(super) struct Order {
    runs: Vec<Run>,
    starts: Vec<u32>,
    // Built on first use, so that several changes in a row pay for it once.
    by_id: OnceCell<ById>,
}
enum ById { Runs(Vec<(u32, u32)>), Dense(Vec<u32>) }

/// Adds a run to a list, joining it to the last one if together they are one run.
pub(super) fn push_run(out: &mut Vec<Run>, from: u32, count: u32) {
    if count == 0 { return; }
    if let Some(last) = out.last_mut() {
        if u64::from(last.from) + u64::from(last.count) == u64::from(from) { last.count += count; return; }
    }
    out.push(Run { from, count });
}
/// Runs for ids that are already sorted and without repeats.
pub(super) fn runs_of(sorted: impl IntoIterator<Item = u32>) -> Vec<Run> {
    let mut out = Vec::new();
    for id in sorted { push_run(&mut out, id, 1); }
    out
}
pub(super) fn ids(runs: &[Run]) -> impl Iterator<Item = u32> + '_ { runs.iter().flat_map(|r| r.from..r.from + r.count) }
pub(super) fn length(runs: &[Run]) -> u64 { runs.iter().map(|r| u64::from(r.count)).sum() }

impl Order {
    pub fn new(runs: Vec<Run>) -> Order {
        let mut joined = Vec::with_capacity(runs.len());
        for r in runs { push_run(&mut joined, r.from, r.count); }
        let mut at = 0;
        let starts = joined.iter().map(|r| { let s = at; at += r.count; s }).collect();
        Order { runs: joined, starts, by_id: OnceCell::new() }
    }
    pub fn runs(&self) -> &[Run] { &self.runs }
    fn run_at(&self, pos: u32) -> usize { self.starts.partition_point(|&s| s <= pos) - 1 }
    /// `pos` must be on the sheet.
    pub fn id_at(&self, pos: u32) -> u32 {
        let i = self.run_at(pos);
        self.runs[i].from + (pos - self.starts[i])
    }
    pub fn pos_of(&self, id: u32) -> Option<u32> {
        match self.by_id.get_or_init(|| self.index()) {
            ById::Dense(table) => table.get(id as usize).copied().filter(|&p| p != u32::MAX),
            ById::Runs(list) => {
                let i = list.partition_point(|&(from, _)| from <= id).checked_sub(1)?;
                let run = &self.runs[list[i].1 as usize];
                (id - run.from < run.count).then(|| self.starts[list[i].1 as usize] + (id - run.from))
            }
        }
    }
    fn index(&self) -> ById {
        if self.runs.len() > DENSE_ABOVE {
            let top = self.runs.iter().map(|r| r.from + r.count).max().unwrap_or(0);
            let mut table = vec![u32::MAX; top as usize];
            for (r, &start) in self.runs.iter().zip(&self.starts) {
                for i in 0..r.count { table[(r.from + i) as usize] = start + i; }
            }
            ById::Dense(table)
        } else {
            let mut list: Vec<(u32, u32)> = self.runs.iter().enumerate().map(|(i, r)| (r.from, i as u32)).collect();
            crate::sort::by_number(&mut list, |r| r.0.into());
            ById::Runs(list)
        }
    }
    /// The ids at `count` positions from `at`, as runs.
    pub fn slice(&self, at: u32, count: u32) -> Vec<Run> {
        let mut out = Vec::new();
        if count == 0 { return out; }
        let end = at + count;
        let mut i = self.run_at(at);
        while i < self.runs.len() && self.starts[i] < end {
            let (start, run) = (self.starts[i], &self.runs[i]);
            let a = at.max(start);
            let b = end.min(start + run.count);
            push_run(&mut out, run.from + (a - start), b - a);
            i += 1;
        }
        out
    }
    /// Takes `remove` positions out at `at`, puts `insert` there, and returns what was taken out.
    pub fn splice(&mut self, at: u32, remove: u32, insert: &[Run]) -> Vec<Run> {
        let total: u32 = self.runs.iter().map(|r| r.count).sum();
        let taken = self.slice(at, remove);
        let mut runs = self.slice(0, at);
        for r in insert { push_run(&mut runs, r.from, r.count); }
        for r in self.slice(at + remove, total - at - remove) { push_run(&mut runs, r.from, r.count); }
        *self = Order::new(runs);
        taken
    }
}
