//! Checks that depend on other cells: when a cell is asked for, needed or may be changed, and choices from another sheet.
//! Nobody comes here unless questions are on, so it is in the file that only some sheets fetch (shell/split-core.mjs).
use super::ask::R;
use crate::book::Refused;
use super::bind::{bind, Spot};
use super::view::{borrow, Asks, Checked};
use super::{words, Engine, Machine};
use crate::c1::*;
use crate::ir::Step;
use crate::maps::HashSet;
use crate::store::Reader;
use crate::values::{self, Out};

/// More rows than this aren't a list to choose from.
const CHOICES: u32 = 10_000;

impl<M: Machine> Engine<M> {
    #[inline(never)]
    pub(super) fn asks_when(&mut self, s: u16, col: u32, checks: &[Check]) -> Asks {
        let spot = Spot { sheet: s, row: self.sheets[s as usize].data().0, col, total: false };
        let mut out = Asks { show: None, change: None, list: vec![] };
        for c in checks {
            let when = match c { Check::Needed { when: Some(w) } | Check::Show { when: w } | Check::Change { when: w } => Some(self.form_with(&w.text, spot)), _ => None };
            match c { Check::Show { .. } => out.show = when, Check::Change { .. } => out.change = when, _ => {} }
            out.list.push(match c {
                Check::Needed { .. } if when.is_some() => (Checked::Needed, when),
                Check::From { sheet, column } => (self.choices(sheet, *column).map_or(Checked::Script, |l| Checked::List(l, false)), None),
                c => (Checked::new(c), None),
            });
        }
        self.forms.compile(&mut self.machine);
        out
    }
    fn choices(&self, sheet: &str, column: ColId) -> Option<HashSet<String>> {
        let (s, col) = (self.sheet_at(sheet)?, self.live.as_ref()?.col_at(sheet, column)?);
        let ((first, end), cells, reader) = (self.sheets[s as usize].data(), self.column(s, col), Reader::new(&self.env.store));
        if end - first > CHOICES { return None }
        Some((first..end).filter_map(|r| match values::text(reader.cell(self.env.store.input(cells, r)), &self.env.region) { Out::Text(t) => Some(values::fold(&t)), _ => None }).collect())
    }
    /// What a formula says of a row. None if it has a problem, or isn't ready.
    fn says(&mut self, form: Option<u32>, home: (u16, u32, u32)) -> Option<bool> {
        match values::yes_no(borrow(&self.ask_form(form?, home))) { Out::YesNo(b) => Some(b), _ => None }
    }
    /// The first check that fails, by its place in the list.
    #[inline(never)]
    pub(super) fn fails_when(&mut self, a: &Asks, home: (u16, u32, u32)) -> Option<usize> {
        if self.says(a.show, home) == Some(false) { return None }
        a.list.iter().position(|(k, when)| {
            self.misses(k, home) && (when.is_none() || self.says(*when, home) == Some(true))
        })
    }
    pub(super) fn fixed(&mut self, a: &Asks, home: (u16, u32, u32)) -> bool { self.says(a.change, home) == Some(false) }
    #[inline(never)]
    pub(super) fn asked(&mut self, a: &Asks, home: (u16, u32, u32)) -> Option<AskedIs> {
        if self.says(a.show, home) == Some(false) { return Some(AskedIs::Hidden) }
        if self.fixed(a, home) { return Some(AskedIs::Fixed) }
        a.list.iter().any(|x| self.says(x.1, home) == Some(true)).then_some(AskedIs::Needed)
    }
    /// Refuses what a person may not change at the moment, and checks that nobody can read.
    #[inline(never)]
    pub(super) fn may(&mut self, tx: &Transaction) -> R<()> {
        for (i, op) in tx.ops.iter().enumerate() {
            let refuse = |why, message| Err(Refused { why, op: i as u32, message });
            let size = |sheet: &str, row, col, rows, cols| Range { sheet: sheet.into(), row, col, rows, cols };
            let places = match op {
                Op::Set { at, .. } => vec![at.clone()],
                Op::Clear { at, what } if *what != OpClearWhat::Style => vec![at.clone()],
                Op::Move { from, to } => vec![from.clone(), size(&to.sheet, to.row, to.col, from.rows, from.cols)],
                Op::Delete { sheet, axis: OpDeleteAxis::Row, at, count, .. } => vec![size(sheet, *at, 0, Some(*count), None)],
                Op::Check { sheet, column, checks } => {
                    let (Some(s), Some(col)) = (self.sheet_at(sheet), self.live()?.col_at(sheet, *column)) else { continue };
                    let spot = Spot { sheet: s, row: self.sheets[s as usize].data().0, col, total: false };
                    for c in checks {
                        let (Check::Needed { when: Some(w) } | Check::Show { when: w } | Check::Change { when: w }) = c else { continue };
                        let bad = bind(&w.text, &self.world, spot).into_iter().find_map(|s| if let Step::Const(Value::Problem { parts, .. }) = s { Some(parts) } else { None });
                        if let Some(parts) = bad { return refuse(Refusal::BadValue, words::unread(&parts.map_or(w.text.clone(), |p| p.concat()))) }
                    }
                    continue
                }
                _ => continue,
            };
            for at in places {
                // What is wrong with the place itself is told by whoever carries it out.
                let Ok(b) = self.area(&at) else { continue };
                // Below the data only what is typed counts: anything else there is blank already.
                let end = b.row + b.rows;
                let end = if let Op::Set { .. } = op { end } else { end.min(self.sheets[b.sheet as usize].data().1) };
                for (col, list) in self.checks(&b) {
                    let ready = self.asks(b.sheet, col, &list);
                    if ready.change.is_none() { continue }
                    if (b.row..end).any(|row| self.fixed(&ready, (b.sheet, row, col))) {
                        let name = self.sheets[b.sheet as usize].info.columns.iter().find(|c| c.0 == col).and_then(|c| c.1.name.clone());
                        return refuse(Refusal::Locked, words::fixed(name.as_deref()))
                    }
                }
            }
        }
        Ok(())
    }
}
