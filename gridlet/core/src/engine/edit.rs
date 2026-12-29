//! Carrying changes of the book over to values, formulas and who depends on whom.
use super::bind::{bind, Block, SheetNames, Spot, World, COLS, ROWS};
use super::cells::{self, Sheet};
use super::graph::Graph;
use super::{calc, Engine, Machine};
use crate::book::{Live, Touched};
use crate::c1::*;
use crate::codegen::Use;
use crate::ir::Steps;
use crate::store::tag;
use crate::values::Out;

/// Forms and dependencies left behind by formulas that were replaced are cleared away after about this many.
const LEFT: usize = 200_000;

/// The value of content that isn't a formula.
pub(super) fn plain(c: &Content) -> Option<Out> {
    Some(match c {
        Content::Blank {} => Out::Blank,
        Content::Number { v } => Out::Number(*v),
        Content::Text { v } => Out::Text(v.clone()),
        Content::Bool { v } => Out::YesNo(*v),
        Content::Date { v } => Out::Date(*v),
        Content::Formula { .. } => return None,
    })
}
/// The cells of a range that is known to be on its sheet.
pub(super) fn block_of(sheet: u16, r: &Range) -> Block {
    Block { sheet, row: r.row, col: r.col, rows: r.rows.unwrap_or(ROWS), cols: r.cols.unwrap_or(COLS) }
}

/// Row and column ids of the sheets where some will move, from before they do.
pub(super) type Before = Vec<(Id, (Vec<u32>, Vec<u32>))>;

impl<M: Machine> Engine<M> {
    /// Takes a book in place of the one that was open.
    pub(super) fn open(&mut self, live: Live) {
        self.interrupt();
        self.dirty.clear();
        self.seeds.clear();
        self.job.again.clear();
        self.spills.clear();
        self.graph = Graph::new();
        self.forms.clear(&mut self.env.store);
        for s in std::mem::take(&mut self.sheets) { s.drop(&mut self.env.store) }
        for (id, _) in live.sheets() { if let Some(s) = self.read_sheet(&live, &id) { self.sheets.push(s) } }
        self.live = Some(live);
        self.changes = calc::Changes { off: true, ..Default::default() };
        self.rebuild();
        self.start();
    }
    fn read_sheet(&mut self, live: &Live, id: &str) -> Option<Sheet> {
        let mut sheet = Sheet::new(live, id)?;
        let store = &mut self.env.store;
        live.each_content(id, &mut |row, col, content| {
            let x = sheet.col_mut(store, col);
            x.filled.set(row, true);
            match plain(content) { Some(v) => store.set(x.cells, row, &v), None => x.formula.set(row, true) }
            sheet.used = sheet.used.max(row + 1);
        });
        Some(sheet)
    }

    /// Which row and column ids to remember before these sheets change.
    pub(super) fn before(&self, moving: &[Id]) -> Before {
        let Some(live) = &self.live else { return vec![] };
        self.sheets.iter().filter(|s| moving.contains(&s.id)).map(|s| (s.id.clone(), s.ids(live))).collect()
    }
    /// The book has changed: `touched` says where, and `before` holds the ids of sheets whose rows or columns moved.
    pub(super) fn carry(&mut self, touched: &Touched, before: Before) {
        let Some(live) = self.live.take() else { return };
        if touched.meaning { self.fold_lists() }
        for (id, ids) in before { if let Some(s) = self.sheets.iter_mut().find(|s| s.id == id) { s.follow(&live, &mut self.env.store, ids) } }
        if touched.meaning { self.arrange(&live) } else { for s in &mut self.sheets { if touched.looks { s.refresh(&live) } else { s.refresh_data(&live) } } }

        let mut last: Option<u16> = None;
        for (id, row, col) in &touched.cells {
            if last.is_none_or(|s| self.sheets[s as usize].id != *id) { last = self.sheet_at(id) }
            let (Some(s), Some(row), Some(col)) = (last, live.row_at(id, *row), live.col_at(id, *col)) else { continue };
            self.fill(s, row, col, live.content(id, row, col), touched.meaning);
        }
        self.live = Some(live);
        if touched.meaning || self.graph.left > LEFT || self.forms.count() > LEFT { return self.rebuild() }
        if !self.spills.is_empty() {
            // Content may stand where a list was, or have left room for one.
            let many = touched.cells.len() > 64;
            let all: Vec<u32> = self.spills.keys().copied().collect();
            for p in all {
                let hit = many || self.spilled(p).is_some_and(|b| self.seeds.iter().any(|&(s, c, lo, hi)| s == b.sheet && c >= b.col && c < b.col + b.cols && lo < b.row + b.rows && hi >= b.row));
                if hit { self.soil(p, 0, 0) }
            }
        }
        for s in 0..self.sheets.len() as u16 { self.resize(s) }
    }
    /// One cell's content, or none, in place of what it held.
    pub(super) fn fill(&mut self, s: u16, row: u32, col: u32, content: Option<&Content>, meaning: bool) {
        if !meaning { self.break_loop((s, row, col)) }
        let old = self.graph.cells.get(s, row, col);
        if old != 0 && !meaning { self.fold(old); self.graph.remove_cell(s, row, col); }
        let sheet = &mut self.sheets[s as usize];
        let x = sheet.col_mut(&mut self.env.store, col);
        let (cells, formula) = (x.cells, matches!(content, Some(Content::Formula { .. })));
        x.filled.set(row, content.is_some());
        x.formula.set(row, formula);
        if content.is_some() { sheet.used = sheet.used.max(row + 1) }
        let before = cells::raw(&self.env.store, self.env.store.input(cells, row));
        match content {
            Some(Content::Formula { src }) => {
                // The old value stays until the new one is known.
                if before.0 == tag::TEXT { let v = self.env.store.get(cells, row); self.env.store.set_answer(cells, row, &v) }
                if !meaning { let text = src.text.clone(); let p = self.add_formula(s, row, col, &text); self.soil(p, 0, 0) }
                self.seeds.push((s, col, row, row));
                return;
            }
            Some(c) => { self.note(s, row, col, before); self.env.store.set(cells, row, &plain(c).unwrap_or(Out::Blank)) }
            None => {
                let ruled = self.sheets[s as usize].by_rule(row, col);
                if ruled { if !meaning { if let Some(p) = self.graph.rule(s, col) { self.soil(p, row, row) } } } else { self.note(s, row, col, before); self.env.store.clear(cells, row, 1) }
            }
        }
        self.seeds.push((s, col, row, row));
    }
    /// The data rows of a sheet may have become more or fewer.
    pub(super) fn resize(&mut self, s: u16) {
        let (new, old) = (self.sheets[s as usize].data(), self.graph.data[s as usize]);
        if new == old { return }
        self.break_loops();
        let ruled: Vec<u32> = self.sheets[s as usize].info.columns.iter().filter(|c| c.1.rule.is_some()).map(|c| c.0).collect();
        self.graph.data[s as usize] = new;
        if !ruled.is_empty() { self.sheets[s as usize].used = self.sheets[s as usize].used.max(new.1) }
        for c in ruled {
            for r in new.1.max(old.0)..old.1 { self.wipe(s, r, c) }
            if let Some(p) = self.graph.rule(s, c) {
                // Rows that came and went before their turn.
                if new.1 < old.1 { self.graph.rule_of(p).dirty.clip(new.0, new.1) }
                if old.1 < new.1 { self.soil(p, old.1.max(new.0), new.1 - 1) }
            }
        }
        for p in self.graph.sized(s) { self.soil(p, 0, 0) }
        let here: Vec<u32> = self.spills.keys().copied().filter(|&p| self.graph.points[p as usize].sheet == s).collect();
        for p in here { self.soil(p, 0, 0) }
    }

    /// Takes back every list that spilled, before cells or formulas get new places.
    fn fold_lists(&mut self) {
        let all: Vec<u32> = self.spills.keys().copied().collect();
        for p in all { self.fold(p) }
    }
    /// The sheets in the book's order, new ones read and gone ones dropped.
    fn arrange(&mut self, live: &Live) {
        let mut old: Vec<Option<Sheet>> = std::mem::take(&mut self.sheets).into_iter().map(Some).collect();
        for (id, _) in live.sheets() {
            let known = old.iter_mut().find(|s| s.as_ref().is_some_and(|s| s.id == id)).and_then(Option::take);
            let sheet = match known { Some(mut s) => { s.refresh(live); Some(s) } None => self.read_sheet(live, &id) };
            self.sheets.extend(sheet);
        }
        for s in old.into_iter().flatten() { s.drop(&mut self.env.store) }
    }

    fn world(live: &Live, sheets: &[Sheet]) -> World {
        let mut w = World::default();
        for s in sheets {
            let columns = s.info.columns.iter().filter_map(|(_, c)| Some((c.name.as_ref()?.to_lowercase(), c.id))).collect();
            w.sheets.push(SheetNames { name: s.info.name.to_lowercase(), columns });
        }
        for n in live.names() {
            if let Some(s) = sheets.iter().position(|s| s.id == n.at.sheet) { w.ranges.insert(n.name.to_lowercase(), block_of(s as u16, &n.at)); }
        }
        w
    }
    /// Reads every formula again and works everything out.
    pub(super) fn rebuild(&mut self) {
        let Some(live) = self.live.take() else { return };
        self.fold_lists();
        self.seeds.clear();
        self.dirty.clear();
        self.job.again.clear();
        self.loops = Default::default();
        self.graph = Graph::new();
        self.forms.clear(&mut self.env.store);
        self.world = Self::world(&live, &self.sheets);
        self.graph.data = self.sheets.iter().map(Sheet::data).collect();
        for s in 0..self.sheets.len() as u16 {
            let (first, end) = self.sheets[s as usize].data();
            let rules: Vec<(u32, String)> = self.sheets[s as usize].info.columns.iter().filter_map(|(c, x)| Some((*c, x.rule.as_ref()?.text.clone()))).collect();
            self.clean(s);
            for (col, text) in rules {
                let sheet = &mut self.sheets[s as usize];
                sheet.col_mut(&mut self.env.store, col).derived = true;
                sheet.used = sheet.used.max(end);
                let form = self.form_with(&text, Spot { sheet: s, row: first, col, total: false });
                let f = self.forms.get(form).clone();
                let p = self.graph.add_rule(s, col, form, &f.refs, f.volatile);
                self.soil_all(p);
            }
            let id = self.sheets[s as usize].id.clone();
            for col in 0..self.sheets[s as usize].cols.len() as u32 {
                let Some(bits) = self.sheets[s as usize].col(col).filter(|x| x.formula.any()).map(|x| x.formula.clone()) else { continue };
                bits.runs(0, ROWS, true, |a, b| for row in a..b {
                    let Some(Content::Formula { src }) = live.content(&id, row, col) else { continue };
                    let p = self.add_formula(s, row, col, &src.text);
                    self.soil(p, 0, 0);
                });
            }
        }
        self.live = Some(live);
    }
    /// Makes cells blank that nothing fills any more.
    fn clean(&mut self, s: u16) {
        let sheet = &self.sheets[s as usize];
        let ((first, end), used) = (sheet.data(), sheet.used);
        let mut found: Vec<(u32, u32)> = vec![];
        for (c, x) in sheet.cols.iter().enumerate() {
            let Some(x) = x.as_ref().filter(|x| x.derived) else { continue };
            let ruled = sheet.ruled(c as u32);
            x.filled.runs(0, used, false, |a, b| for r in a..b {
                if !(ruled && r >= first && r < end) && self.env.store.tag(x.cells, r) != tag::BLANK { found.push((r, c as u32)) }
            });
        }
        for (r, c) in found { self.wipe(s, r, c) }
    }
    fn add_formula(&mut self, s: u16, row: u32, col: u32, text: &str) -> u32 {
        let form = self.form_with(text, Spot { sheet: s, row, col, total: false });
        let f = self.forms.get(form).clone();
        self.graph.add_cell(s, row, col, form, &f.refs, f.volatile)
    }
    /// The form of a formula at a place.
    pub(super) fn form_with(&mut self, text: &str, spot: Spot) -> u32 {
        let steps = bind(text, &self.world, spot);
        self.form(&steps, spot.sheet)
    }
    fn form(&mut self, steps: &Steps, sheet: u16) -> u32 {
        let sheets = &self.sheets;
        // Only columns with a name can be meant by one.
        let col = |s: u16, id: u32| sheets[s as usize].info.columns.iter().find(|c| c.1.id == id).map_or(0, |c| c.0);
        self.forms.add(&mut self.env.store, steps, Use::Cell, sheet, &col)
    }
    /// Formulas that read the time or random numbers change with every transaction.
    pub(super) fn soil_volatile(&mut self) {
        let mut links = std::mem::take(&mut self.graph.volatile);
        links.retain(|&l| self.graph.live(l).is_some());
        for &l in &links { if let Some(p) = self.graph.live(l) { self.soil_all(p) } }
        self.graph.volatile = links;
    }
}
