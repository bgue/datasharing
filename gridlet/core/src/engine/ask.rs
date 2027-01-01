//! Requests and answers: C1 sections 9 and 10.
//!
//! A request that changes the book is journalled at once and answered when every value is ready. If another change comes
//! first, the work starts again with both, and the last answer lists what changed for all of them. Requests that need
//! values wait in a queue, and so does whatever comes after them.
use super::bind::{Block, COLS, ROWS};
use super::cells;
use super::edit::block_of;
use super::view::borrow;
use super::{calc, words, Engine, Machine};
use crate::book::{self, Live, Refused, Touched};
use crate::c1::*;
use crate::patter;
use crate::store::{tag, CHUNK_ROWS};
use crate::values::{self, Out, V};
use std::cmp::Ordering;

/// The most failed checks told at once.
const FAILED: usize = 1000;
/// The most cells one request reads or writes.
const MANY: u64 = 1_000_000;
/// The steps the book keeps for undo.
pub(super) const HISTORY: usize = 200;

pub(super) type R<T> = Result<T, Refused>;
fn no<T>(why: Refusal, message: &str) -> R<T> { Err(Refused { why, op: 0, message: message.into() }) }
pub(super) fn done() -> Reply { Reply::Done { tx: None, changes: None, book: None, outline: None, values: None, text: None, summary: None, cell: None, failed: None, asked: None, rows: None, places: None, marks: None } }
fn one(at: &CellRef) -> Range { Range { sheet: at.sheet.clone(), row: at.row, col: at.col, rows: Some(1), cols: Some(1) } }
/// Sorted ids as runs, joined where they can be.
pub(super) fn runs(ids: impl Iterator<Item = u32>) -> Vec<Run> {
    let mut out: Vec<Run> = vec![];
    for id in ids { match out.last_mut() { Some(r) if r.from + r.count == id => r.count += 1, _ => out.push(Run { from: id, count: 1 }) } }
    out
}

impl<M: Machine> Engine<M> {
    pub fn take(&mut self, m: Message) {
        // Stop is for now, whatever else is waiting.
        if let Request::Stop {} = m.request {
            self.stop_script();
            self.said.push((Answer { n: Some(m.n), reply: done() }, None));
        } else { self.queue.push_back(m) }
        self.serve();
        self.go_on();
    }
    /// One slice of work. True if there is more.
    pub fn more(&mut self) -> bool {
        if self.reading.is_some() { self.read_on() }
        else if self.opening.is_some() { self.go_on() }
        else if self.play.is_some() { if self.job.active || self.playing() { self.play_on() } }
        else if self.job.active { self.work() }
        self.reading.is_some() || self.opening.is_some() || self.job.active || self.playing()
    }
    pub(super) fn work(&mut self) {
        if self.slice() { return }
        self.report();
        self.serve();
    }
    /// Every value is ready: whoever waited for that gets an answer.
    pub(super) fn report(&mut self) {
        let changes = self.changed();
        let last = self.owed.len();
        for (i, (n, tx, refused)) in std::mem::take(&mut self.owed).into_iter().enumerate() {
            let mut reply = refused.map_or_else(done, |r| Reply::Refused { why: r.why, op: None, message: r.message });
            if let Reply::Done { tx: t, changes: c, .. } = &mut reply { if i + 1 == last && tx.is_some() { *c = changes.clone() } *t = tx; }
            self.said.push((Answer { n: Some(n), reply }, None));
        }
        if let Some(tx) = self.typed.take() { self.find_due(tx, changes.as_deref()) }
        self.show();
    }
    pub(super) fn serve(&mut self) {
        while let (Some(m), None) = (self.queue.front(), &self.opening) {
            use Request as Q;
            let waits = matches!(m.request, Q::SortBy { .. } | Q::FilterBy { .. } | Q::FindBy { .. } | Q::Read { .. } | Q::Summary { .. } | Q::Edge { .. } | Q::TextOf { .. } | Q::Check { .. });
            if waits && (self.job.active || self.behind()) { return }
            // The book itself is ready even while a script is busy with the cells.
            if self.job.active && (matches!(m.request, Q::Run { .. }) || matches!(m.request, Q::Save {}) && self.play.is_none()) { return }
            // One that nobody asked for shouldn't get in the way of typing, if it is quick.
            if self.keeps_waiting() && !matches!(m.request, Q::Window { .. } | Q::Answer { .. } | Q::Source { .. }) { return }
            let window = matches!(m.request, Q::Window { .. });
            let Some(Message { n, request }) = self.queue.pop_front() else { return };
            match self.answer(n, request) {
                Ok(Some(reply)) => self.said.push((Answer { n: Some(n), reply }, None)),
                Ok(None) => if self.opening.is_none() && !self.job.active && self.play.is_none() { self.report() },
                Err(r) => self.said.push((Answer { n: Some(n), reply: Reply::Refused { why: r.why, op: Some(r.op), message: r.message } }, None)),
            }
            if window { self.show() }
        }
    }
    pub(super) fn live(&self) -> R<&Live> { self.live.as_ref().map_or_else(|| no(Refusal::Unknown, words::NOTHING_OPEN), Ok) }

    /// None if the answer comes when the values are ready.
    fn answer(&mut self, n: u32, request: Request) -> R<Option<Reply>> {
        if !matches!(request, Request::Load { .. }) { self.live()?; }
        use Request as Q;
        if self.play.is_some() {
            if matches!(request, Q::Load { .. }) { self.stop_script() }
            if matches!(request, Q::Apply { .. } | Q::Type { .. } | Q::TypeAll { .. } | Q::Fill { .. } | Q::Copy { .. } | Q::Paste { .. } | Q::SortBy { .. } | Q::FilterBy { .. } | Q::FindBy { .. } | Q::Undo {} | Q::Redo {} | Q::Run { .. }) && !self.may_check(&request) { return no(Refusal::Locked, words::IN_USE) }
        }
        match request {
            Request::Load { book, journal, trusted, user, questions } => { self.questions = questions == Some(true); self.user = user.unwrap_or_default(); self.load(n, book, journal, trusted); Ok(None) }
            Request::Apply { tx } => self.apply(n, tx),
            Request::Type { at, text } => {
                self.place(&at)?;
                let (now, region) = (self.machine.now(), self.env.region.clone());
                let typed = patter::read_typed(&text, &region, now);
                let mut ops = vec![Op::Set { at: one(&at), cells: vec![vec![typed.content]] }];
                if let Some(f) = typed.format { self.formats(&at.sheet, &[at.row], at.col, &f, &mut ops) }
                self.make(n, words::TYPE, ops)
            }
            Request::TypeAll { at, from, text } => {
                self.place(&from)?;
                let (now, region) = (self.machine.now(), self.env.region.clone());
                let typed = patter::read_typed(&text, &region, now);
                let mut ops = book::ops_for_type_all(self.live()?, &at, &from, &typed.content)?;
                if let Some(f) = typed.format {
                    let set: Vec<Range> = ops.iter().filter_map(|o| if let Op::Set { at, .. } = o { Some(at.clone()) } else { None }).collect();
                    for r in set { let rows: Vec<u32> = (r.row..r.row + r.rows.unwrap_or(0)).collect(); for c in r.col..r.col + r.cols.unwrap_or(0) { self.formats(&r.sheet, &rows, c, &f, &mut ops) } }
                }
                self.make(n, words::TYPE, ops)
            }
            Request::Fill { from, to } => { let ops = book::ops_for_fill(self.live()?, &from, &to)?; self.make(n, words::FILL, ops) }
            Request::Copy { from, to, what } => {
                let what = match what { RequestCopyWhat::Content => "content", RequestCopyWhat::Style => "style", RequestCopyWhat::All => "all" };
                let ops = book::ops_for_copy(self.live()?, &from, &to, what)?;
                self.make(n, words::COPY, ops)
            }
            Request::Paste { at, cells } => { let ops = self.paste(&at, &cells)?; self.make(n, words::PASTE, ops) }
            Request::SortBy { sheet, by } => match self.sorted(&sheet, &by)? { Some(order) => self.make(n, words::SORT, vec![Op::Sort { sheet, by, order }]), None => Ok(Some(done())) },
            Request::FilterBy { sheet, column, keep } => { let hidden = self.hiding(&sheet, Some((column, keep.as_ref())), None)?; self.make(n, words::FILTER, vec![Op::Filter { sheet, column, keep, hidden }]) }
            Request::FindBy { sheet, src } => { let hidden = self.hiding(&sheet, None, Some(src.as_ref()))?; self.make(n, words::FIND, vec![Op::Find { sheet, src, hidden }]) }
            Request::Undo {} if self.live()?.stays() => no(Refusal::Locked, words::STAYS),
            Request::Undo {} => Ok(self.back(n, true)),
            Request::Redo {} => Ok(self.back(n, false)),
            Request::Window { sheet, row, col, rows, cols, above, before } => {
                if let Err(why) = self.look(super::view::Window { sheet, row, col, rows, cols, above: above.unwrap_or(0), before: before.unwrap_or(0), sent: None }) { return no(why, match why { Refusal::Unknown => words::UNKNOWN, Refusal::Limit => words::TOO_MUCH, _ => words::OFF_SHEET }) }
                Ok(Some(done()))
            }
            Request::Read { at } => { let values = self.values(&at)?; Ok(Some(with(|r| if let Reply::Done { values: v, .. } = r { *v = Some(values) }))) }
            Request::Save {} => { let book = self.save()?; Ok(Some(with(|r| if let Reply::Done { book: b, .. } = r { *b = Some(book) }))) }
            Request::Outline {} => { let o = self.outline()?; Ok(Some(with(|r| if let Reply::Done { outline, .. } = r { *outline = Some(o) }))) }
            Request::Source { at } => { let t = self.source(&at)?; Ok(Some(with(|r| if let Reply::Done { text, .. } = r { *text = Some(t) }))) }
            Request::Summary { at } => { let s = self.summary(&at)?; Ok(Some(with(|r| if let Reply::Done { summary, .. } = r { *summary = Some(s) }))) }
            Request::Edge { from, down, right } => { let c = self.edge(&from, down, right)?; Ok(Some(with(|r| if let Reply::Done { cell, .. } = r { *cell = Some(c) }))) }
            Request::TextOf { at } => { let t = self.text_of(&at)?; Ok(Some(with(|r| if let Reply::Done { text, .. } = r { *text = Some(t) }))) }
            Request::Run { script, handler, at, with, source } => self.begin_script(n, &script, &handler, at, with, source),
            Request::Answer { pause, value } => self.answer_script(&pause, value),
            Request::Stop {} => Ok(Some(done())),
            Request::Check { at } => { let (l, ids, a) = self.failing(&at)?; Ok(Some(with(|r| if let Reply::Done { failed, rows, asked, .. } = r { (*failed, *rows, *asked) = (Some(l), Some(ids), (!a.is_empty()).then_some(a)) }))) }
            Request::FindRows { sheet, ids } => {
                if self.sheet_at(&sheet).is_none() { return no(Refusal::Unknown, words::UNKNOWN) }
                let live = self.live()?;
                let at = ids.iter().map(|&id| live.row_at(&sheet, id).map_or(-1, |r| r as i32)).collect();
                Ok(Some(with(|r| if let Reply::Done { places, .. } = r { *places = Some(at) })))
            }
        }
    }

    // Changing the book

    pub(super) fn recall(&mut self, region: String, now: f64, seed: u32) { (self.env.region, self.env.now, self.env.random, self.seed) = (region, now, seed as u64, seed) }
    /// A transaction for a request.
    fn make(&mut self, n: u32, label: &str, ops: Vec<Op>) -> R<Option<Reply>> {
        if ops.is_empty() { return Ok(Some(done())) }
        self.made += 1;
        let seed = self.machine.seed();
        self.apply(n, Transaction { id: format!("{seed:08x}-{}", self.made), by: By::User, label: label.into(), ops, now: self.machine.now(), seed })
    }
    pub(super) fn apply(&mut self, n: u32, tx: Transaction) -> R<Option<Reply>> {
        if self.questions && tx.by == By::User { self.may(&tx)? }
        let moves = moving(&tx);
        let before = self.before(&moves);
        let Some(live) = &mut self.live else { return no(Refusal::Unknown, words::NOTHING_OPEN) };
        let touched = live.apply(&tx)?;
        self.redos.clear();
        if self.undos.len() == HISTORY { self.undos.pop_front(); }
        self.undos.push_back(moves);
        let (id, now, seed) = (tx.id.clone(), tx.now, tx.seed);
        // Rows and columns that come, go or move aren't changes of what is in them.
        self.typed = (tx.by == By::User && !tx.ops.iter().any(|o| matches!(o, Op::Insert { .. } | Op::Delete { .. } | Op::Sort { .. } | Op::Script { .. }))).then(|| id.clone());
        self.said.push((Answer { n: None, reply: Reply::Journal { entry: JournalEntry::Do { tx } } }, None));
        self.changed_by(n, id, &touched, before, now, seed);
        Ok(None)
    }
    pub(super) fn back(&mut self, n: u32, undo: bool) -> Option<Reply> {
        let Some(moves) = (if undo { self.undos.pop_back() } else { self.redos.pop() }) else { return Some(done()) };
        let before = self.before(&moves);
        if undo { self.redos.push(moves) } else { self.undos.push_back(moves) }
        let made = self.live.as_mut().and_then(|l| if undo { l.undo() } else { l.redo() });
        let Some((tx, touched)) = made else { return Some(done()) };
        let entry = if undo { JournalEntry::Undo { tx: tx.clone() } } else { JournalEntry::Redo { tx: tx.clone() } };
        self.said.push((Answer { n: None, reply: Reply::Journal { entry } }, None));
        self.changed_by(n, tx, &touched, before, self.machine.now(), self.machine.seed());
        None
    }
    fn changed_by(&mut self, n: u32, tx: String, touched: &Touched, before: super::edit::Before, now: f64, seed: u32) {
        // Changes still being worked out for an earlier request are told with this one's, but not those of an opened book.
        let more = (self.job.active || self.changes.kept) && !self.changes.off;
        self.interrupt();
        if !more { self.changes = calc::Changes::default() }
        let region = self.live.as_ref().map_or_else(String::new, |l| l.region().to_string());
        self.recall(region, now, seed);
        self.carry(touched, before);
        self.soil_volatile();
        self.latest = tx.clone();
        self.owed.push((n, Some(tx), None));
        self.start();
    }
    /// What changed since the last answer. None if it is too much to list.
    fn changed(&mut self) -> Option<Vec<Change>> {
        let c = std::mem::take(&mut self.changes);
        if c.over || c.off { return None }
        let mut seen = crate::maps::HashSet::default();
        let mut out = vec![];
        let live = self.live.as_ref()?;
        let mut first: Vec<_> = c.list.into_iter().filter(|(s, r, c, _)| seen.insert((*s, *r, *c))).collect();
        crate::sort::by_number(&mut first, |x| u64::from(x.0) << 48 | u64::from(x.1) << 24 | u64::from(x.2));
        for (s, r, c, before) in first {
            let after = self.cell_value(s, r, c);
            if before == after { continue }
            let id = &self.sheets.get(s as usize)?.id;
            out.push(Change { sheet: id.clone(), row: live.row_id(id, r)?, col: live.col_id(id, c)?, before, after });
        }
        (out.len() <= calc::CHANGES).then_some(out)
    }

    /// Styles giving a number format to those cells of a column that have none.
    fn formats(&self, sheet: &str, rows: &[u32], col: u32, format: &str, ops: &mut Vec<Op>) {
        let Some(live) = &self.live else { return };
        let bare: Vec<u32> = rows.iter().copied().filter(|&r| super::view::format(&live.style(sheet, r, col)).is_none()).collect();
        for r in runs(bare.into_iter()) {
            let style = Style { format: Some(Some(format.into())), ..super::view::nothing() };
            ops.push(Op::Style { at: Range { sheet: sheet.into(), row: r.from, col, rows: Some(r.count), cols: Some(1) }, style });
        }
    }
    fn paste(&self, at: &CellRef, texts: &[Vec<String>]) -> R<Vec<Op>> {
        let s = self.place(at)?;
        let (now, sheet) = (self.machine.now(), &self.sheets[s as usize]);
        if texts.iter().map(|l| l.len() as u64).sum::<u64>() > MANY { return no(Refusal::Limit, words::TOO_MUCH) }
        let (mut ops, mut formats): (Vec<Op>, Vec<Op>) = (vec![], vec![]);
        let mut row = at.row;
        for line in texts {
            while sheet.is_hidden(row) { row += 1 }
            if row >= ROWS || at.col as u64 + line.len() as u64 > COLS as u64 { return no(Refusal::BadRange, words::OFF_SHEET) }
            let mut cells = Vec::with_capacity(line.len());
            for (i, text) in line.iter().enumerate() {
                let typed = patter::read_typed(text, &self.env.region, now);
                if let Some(f) = typed.format { self.formats(&at.sheet, &[row], at.col + i as u32, &f, &mut formats) }
                cells.push(typed.content);
            }
            let wide = cells.len() as u32;
            match ops.last_mut() {
                Some(Op::Set { at: a, cells: before }) if a.cols == Some(wide) && a.row + a.rows.unwrap_or(0) == row => { before.push(cells); a.rows = a.rows.map(|n| n + 1) }
                _ if wide > 0 => ops.push(Op::Set { at: Range { sheet: at.sheet.clone(), row, col: at.col, rows: Some(1), cols: Some(wide) }, cells: vec![cells] }),
                _ => {}
            }
            row += 1;
        }
        ops.extend(formats);
        Ok(ops)
    }
    /// Row ids in their new order. None if there is nothing to sort.
    fn sorted(&self, sheet: &str, by: &[SortKey]) -> R<Option<Vec<Run>>> {
        let (live, Some(s)) = (self.live()?, self.sheet_at(sheet)) else { return no(Refusal::Unknown, words::UNKNOWN) };
        let (first, end) = self.sheets[s as usize].data();
        let mut keys: Vec<(Vec<Out>, bool)> = vec![];
        for k in by {
            let Some(col) = live.col_at(sheet, k.column) else { return no(Refusal::Unknown, words::UNKNOWN) };
            let cells = self.column(s, col);
            let list: Vec<Out> = (first..end).map(|r| self.env.store.get(cells, r)).collect();
            if list.contains(&Out::Waiting) { return no(Refusal::Waiting, words::WAITING) }
            keys.push((list, k.down.unwrap_or(false)));
        }
        if first >= end || by.is_empty() { return Ok(None) }
        Ok(Some(runs(self.in_order(&keys, (end - first) as usize).into_iter().filter_map(|i| live.row_id(sheet, first + i)))))
    }
    /// The places of rows in their new order, by lists of values, the first of which counts most.
    pub(super) fn in_order(&self, keys: &[(Vec<Out>, bool)], count: usize) -> Vec<u32> {
        crate::sort::places(count, &mut |a, b| {
            for (list, down) in keys {
                let o = values::sort_order(borrow(&list[a]), borrow(&list[b]), *down, &self.env.region);
                if o != Ordering::Equal { return o }
            }
            Ordering::Equal
        })
    }
    /// The rows to hide, with one column's condition or the search as it will be.
    fn hiding(&mut self, sheet: &str, column: Option<(ColId, Option<&Condition>)>, find: Option<Option<&Source>>) -> R<Vec<Run>> {
        let Some(s) = self.sheet_at(sheet) else { return no(Refusal::Unknown, words::UNKNOWN) };
        let col = match column { Some((id, _)) => Some(self.live()?.col_at(sheet, id).ok_or(Refused { why: Refusal::Unknown, op: 0, message: words::UNKNOWN.into() })?), None => None };
        let mut keeps: Vec<(u32, Condition)> = self.sheets[s as usize].info.columns.iter().filter(|c| Some(c.0) != col).filter_map(|c| Some((c.0, c.1.keep.clone()?))).collect();
        if let (Some(col), Some((_, Some(keep)))) = (col, column) { keeps.push((col, keep.clone())) }
        let src = match find { Some(src) => src.cloned(), None => self.sheets[s as usize].info.find.clone() };
        if let (Some(_), Some(src)) = (find, &src) { if let Some(problem) = self.never(s, src) { return no(Refusal::BadValue, &problem) } }
        keeps.extend(src.map(|src| (0, Condition::Formula { src })));
        let hidden = self.filtered(s, &keeps);
        let live = self.live()?;
        let mut ids: Vec<u32> = hidden.into_iter().filter_map(|r| live.row_id(sheet, r)).collect();
        crate::sort::numbers(&mut ids);
        Ok(runs(ids.into_iter()))
    }

    // Reading

    fn outline(&self) -> R<Outline> {
        let cols = |id: &str| self.sheets.iter().find(|s| s.id == id).and_then(|s| s.cols.iter().rposition(|c| c.as_ref().is_some_and(|c| c.filled.any()))).map_or(0, |c| c as u32 + 1);
        let live = self.live()?;
        let mut o = live.outline(&cols);
        if self.trusted {
            let all: Vec<Listen> = live.scripts().iter().flat_map(|s| crate::script::listens(&s.source).into_iter().map(|handler| Listen { script: s.id.clone(), handler })).collect();
            if !all.is_empty() { o.listens = Some(all) }
        }
        Ok(o)
    }

    /// The sheet of a cell that is there.
    fn place(&self, at: &CellRef) -> R<u16> {
        let Some(s) = self.sheet_at(&at.sheet) else { return no(Refusal::Unknown, words::UNKNOWN) };
        if at.row < ROWS && at.col < COLS { Ok(s) } else { no(Refusal::BadRange, words::OFF_SHEET) }
    }
    /// The cells of a range, whole rows and columns included.
    pub(super) fn area(&self, r: &Range) -> R<Block> {
        let Some(s) = self.sheet_at(&r.sheet) else { return no(Refusal::Unknown, words::UNKNOWN) };
        let side = |at: u32, n: Option<u32>, max: u32| match n { None => at == 0, Some(n) => n > 0 && at as u64 + n as u64 <= max as u64 };
        if side(r.row, r.rows, ROWS) && side(r.col, r.cols, COLS) { Ok(block_of(s, r)) } else { no(Refusal::BadRange, words::OFF_SHEET) }
    }
    /// The same, with whole rows and columns only as far as there is content.
    fn filled_area(&self, r: &Range) -> R<Block> {
        let mut b = self.area(r)?;
        let cols = &self.sheets[b.sheet as usize].cols;
        if r.rows.is_none() { b.rows = cols.iter().flatten().map(|c| c.filled.end()).max().unwrap_or(0) }
        if r.cols.is_none() { b.cols = cols.len() as u32 }
        if b.rows as u64 * b.cols as u64 > MANY { return no(Refusal::Limit, words::TOO_MUCH) }
        Ok(b)
    }
    /// The first check that each cell fails, and the ids of the rows.
    fn failing(&mut self, at: &Range) -> R<(Vec<Failed>, Vec<Run>, Vec<Asked>)> {
        let mut b = self.area(at)?;
        if at.rows.is_none() { let (first, end) = self.sheets[b.sheet as usize].data(); (b.row, b.rows) = (first, end - first) }
        let checks = self.checks(&b);
        if b.rows as u64 * checks.len() as u64 > MANY { return no(Refusal::Limit, words::TOO_MUCH) }
        let live = self.live()?;
        let ids = runs((b.row..b.row + b.rows).filter_map(|r| live.row_id(&at.sheet, r)));
        let ready: Vec<_> = checks.iter().map(|(c, l)| self.asks(b.sheet, *c, l)).collect();
        let (mut out, mut asked) = (vec![], vec![]);
        for row in b.row..b.row + b.rows {
            for ((col, list), ready) in checks.iter().zip(&ready) {
                let home = (b.sheet, row, *col);
                if let Some(is) = if self.questions { self.asked(ready, home) } else { None } { asked.push(Asked { row, col: *col, is }) }
                let Some(i) = self.fails(ready, home) else { continue };
                out.push(Failed { row, col: *col, check: list[i].clone() });
                if out.len() == FAILED { return Ok((out, ids, asked)) }
            }
        }
        Ok((out, ids, asked))
    }
    /// The columns of an area that have checks.
    pub(super) fn checks(&self, b: &Block) -> Vec<(u32, Vec<Check>)> {
        self.sheets[b.sheet as usize].info.columns.iter().filter(|c| c.0 >= b.col && c.0 - b.col < b.cols).filter_map(|c| Some((c.0, c.1.checks.clone()?))).collect()
    }
    pub(super) fn cell_value(&self, s: u16, row: u32, col: u32) -> Value { self.value_of(cells::raw(&self.env.store, self.env.store.input(self.column(s, col), row))) }
    fn values(&self, at: &Range) -> R<Vec<Vec<Value>>> {
        let b = self.filled_area(at)?;
        // A formula whose answer is a list gives all of it in its own cell.
        let lists: crate::maps::HashMap<(u32, u32), Block> = self.spills.iter().filter(|s| s.1.held).filter_map(|(&p, _)| self.spilled(p)).filter(|x| x.sheet == b.sheet).map(|x| ((x.row, x.col), x)).collect();
        Ok((b.row..b.row + b.rows).map(|r| (b.col..b.col + b.cols).map(|c| match lists.get(&(r, c)) {
            Some(l) => Value::List { rows: l.rows, cols: l.cols, v: (l.row..l.row + l.rows).flat_map(|r| (l.col..l.col + l.cols).map(move |c| (r, c))).map(|(r, c)| self.cell_value(b.sheet, r, c)).collect() },
            None => self.cell_value(b.sheet, r, c),
        }).collect()).collect())
    }
    fn save(&self) -> R<Book> {
        let live = self.live()?;
        let mut book = live.save();
        // The values are a script's by now, but the book is as it was before.
        if self.play.is_some() { return Ok(book) }
        for (s, sheet) in book.sheets.iter_mut().enumerate() {
            for c in sheet.cells.iter_mut().filter(|c| matches!(c.content, Some(Content::Formula { .. }))) {
                if let (Some(row), Some(col)) = (live.row_at(&sheet.id, c.row), live.col_at(&sheet.id, c.col)) { c.last = Some(self.cell_value(s as u16, row, col)) }
            }
        }
        Ok(book)
    }
    /// What the cell editor starts with.
    fn source(&self, at: &CellRef) -> R<String> {
        let s = self.place(at)?;
        let (live, region) = (self.live()?, &self.env.region);
        let formula = |text: &str| format!("={}", patter::show_formula(text, region));
        let own = self.scripted(s, at.row, at.col);
        let Some(content) = own.as_ref().or(live.content(&at.sheet, at.row, at.col)) else {
            // A cell that a rule fills starts with the rule, as it reads on this row.
            let sheet = &self.sheets[s as usize];
            if !sheet.by_rule(at.row, at.col) { return Ok(String::new()) }
            let rule = sheet.info.columns.iter().find(|c| c.0 == at.col).and_then(|c| c.1.rule.as_ref());
            let Some(rule) = rule else { return Ok(String::new()) };
            let place = patter::Place { sheet: &sheet.info.name, row: sheet.data().0, col: at.col, in_rule: false, columns: &|_| None };
            let moved = patter::rewrite(&rule.text, &place, &patter::Change::Copy { down: (at.row - sheet.data().0) as i64, right: 0 });
            return Ok(formula(moved.as_deref().unwrap_or(&rule.text)));
        };
        let now = self.machine.now();
        let same = |t: &String| patter::read_typed(t, region, now).content == *content;
        let show = |v: V, f: Option<&str>| values::display(v, f, region);
        let tries: Vec<String> = match content {
            Content::Blank {} => vec![String::new()],
            Content::Formula { src } => vec![formula(&src.text)],
            Content::Number { v } => vec![show(V::Number(*v), None), local(&crate::num::plain(*v), region)],
            Content::Bool { v } => vec![show(V::YesNo(*v), None)],
            Content::Text { v } => vec![v.clone(), format!("'{v}")],
            Content::Date { v } => ["", "h:mm", "h:mm:ss", "yyyy-mm-dd h:mm", "yyyy-mm-dd hh:mm:ss", "yyyy-mm-dd"].iter().map(|f| show(V::Date(*v), (!f.is_empty()).then_some(f))).collect(),
        };
        Ok(tries.iter().find(|t| same(t)).or(tries.first()).cloned().unwrap_or_default())
    }
    fn summary(&self, areas: &[Range]) -> R<Summary> {
        let blocks = areas.iter().map(|r| self.area(r)).collect::<R<Vec<Block>>>()?;
        let mut all = Sums::default();
        let (mut tags, mut pays) = (vec![], vec![]);
        for (s, sheet) in self.sheets.iter().enumerate() {
            let here: Vec<&Block> = blocks.iter().filter(|b| b.sheet as usize == s).collect();
            if here.is_empty() { continue }
            for (c, col) in sheet.cols.iter().enumerate() {
                let Some(col) = col else { continue };
                let mut parts: Vec<(u32, u32)> = here.iter().filter(|b| b.col as usize <= c && c < (b.col + b.cols) as usize).map(|b| (b.row, sheet.used.min(b.row + b.rows))).collect();
                crate::sort::by_number(&mut parts, |p| p.0.into());
                let mut from = 0;
                for (a, b) in parts {
                    let mut r = a.max(from);
                    from = from.max(b);
                    let mut h = sheet.hidden.partition_point(|&x| x < r);
                    while r < b {
                        let gone = sheet.hidden.get(h).copied().unwrap_or(b);
                        if gone == r { h += 1; r += 1; continue }
                        let stop = b.min((r | (CHUNK_ROWS - 1)) + 1).min(gone);
                        cells::copy(&self.env.store, self.env.store.input(col.cells, r), stop - r, &mut tags, &mut pays);
                        all.add(&tags, &pays);
                        r = stop;
                    }
                }
            }
        }
        let Sums { count, numbers, sum, lost } = all;
        let total = if (sum + lost).is_finite() { sum + lost } else { sum };
        let show = |v: f64| (numbers > 0 && v.is_finite()).then(|| values::display(V::Number(v), None, &self.env.region));
        Ok(Summary { count, numbers, sum: show(total), average: show(total / numbers as f64) })
    }
    /// Where Ctrl and an arrow go.
    fn edge(&self, from: &CellRef, down: i32, right: i32) -> R<CellRef> {
        let s = self.place(from)?;
        if !matches!((down, right), (-1 | 1, 0) | (0, -1 | 1)) { return no(Refusal::BadValue, words::UNREADABLE) }
        let sheet = &self.sheets[s as usize];
        if down != 0 {
            let edge = || if down > 0 { (0..ROWS).rev().find(|&r| !sheet.is_hidden(r)).unwrap_or(from.row) } else { sheet.shown(0) };
            let row = jump(from.row, self.has(s, from.row, from.col), edge, |r, back, want| self.next_row(s, from.col, r, (down > 0) != back, want));
            return Ok(CellRef { row, ..from.clone() });
        }
        let next = |c: u32, back: bool, want: Option<bool>| {
            let ok = |&c: &u32| want.is_none_or(|w| self.has(s, from.row, c) == w);
            // Nothing is filled past the last column in use.
            let end = if want == Some(true) { sheet.cols.len() as u32 } else { COLS };
            if (right > 0) != back { (c + 1..end).find(ok) } else { (0..c).rev().find(ok) }
        };
        let col = jump(from.col, self.has(s, from.row, from.col), || if right > 0 { COLS - 1 } else { 0 }, next);
        Ok(CellRef { col, ..from.clone() })
    }
    fn has(&self, s: u16, row: u32, col: u32) -> bool { self.env.store.tag(self.column(s, col), row) != tag::BLANK }
    /// The nearest row down, or up, that isn't hidden, and that is filled or blank if `want` says so.
    fn next_row(&self, s: u16, col: u32, from: u32, down: bool, want: Option<bool>) -> Option<u32> {
        let (cells, sheet) = (self.column(s, col), &self.sheets[s as usize]);
        let mut from = if down { from + 1 } else { from.checked_sub(1)? };
        while from < ROWS {
            let first = from & !(CHUNK_ROWS - 1);
            let tags = cells::tags(&self.env.store, self.env.store.input(cells, first), CHUNK_ROWS);
            let (any, full) = (want.is_none(), want == Some(true));
            let mut i = (from - first) as usize;
            loop {
                if (any || (tags[i] != tag::BLANK) == full) && !sheet.is_hidden(first + i as u32) { return Some(first + i as u32) }
                if down { i += 1; if i == tags.len() { break } } else if i == 0 { break } else { i -= 1 }
            }
            from = if down { first + CHUNK_ROWS } else { first.checked_sub(1)? };
        }
        None
    }

    fn text_of(&mut self, at: &Range) -> R<String> {
        let b = self.filled_area(at)?;
        let sheet = &self.sheets[b.sheet as usize];
        let rows: Vec<u32> = (b.row..b.row + b.rows).filter(|&r| !sheet.is_hidden(r)).collect();
        let (mut out, mut begun) = (String::new(), false);
        self.texts(b.sheet, &rows, b.col..b.col + b.cols, &mut |c, t| {
            if c > b.col { out.push('\t') } else if std::mem::replace(&mut begun, true) { out.push('\n') }
            if t.contains(['\t', '\n', '\r', '"']) { out.push('"'); out.push_str(&t.replace('"', "\"\"")); out.push('"') } else { out.push_str(&t) }
        });
        Ok(out)
    }
}
/// What `summary` has found so far.
#[derive(Default)]
struct Sums { count: u32, numbers: u32, sum: f64, /** What adding up has rounded away. */ lost: f64 }
impl Sums {
    fn add(&mut self, tags: &[u8], pays: &[u64]) {
        let (mut count, mut numbers, mut sum, mut lost) = (0, 0, self.sum, self.lost);
        for (&t, &p) in tags.iter().zip(pays) {
            if t == tag::BLANK { continue }
            count += 1;
            if t != tag::NUMBER { continue }
            numbers += 1;
            let x = f64::from_bits(p);
            let next = sum + x;
            lost += if sum.abs() >= x.abs() { sum - next + x } else { x - next + sum };
            sum = next;
        }
        *self = Sums { count: self.count + count, numbers: self.numbers + numbers, sum, lost };
    }
}
fn with(f: impl FnOnce(&mut Reply)) -> Reply { let mut r = done(); f(&mut r); r }
/// C1 section 9, `edge`. `next(from, back, want)` is the nearest place the way of the arrow, or back.
fn jump(from: u32, filled: bool, edge: impl Fn() -> u32, next: impl Fn(u32, bool, Option<bool>) -> Option<u32>) -> u32 {
    let Some(beside) = next(from, false, None) else { return from };
    let gap = next(from, false, Some(false));
    if !filled || gap == Some(beside) { return next(from, false, Some(true)).unwrap_or_else(edge) }
    match gap { Some(gap) => next(gap, true, None).unwrap_or(from), None => edge() }
}
/// The sheets whose rows or columns a transaction moves.
pub(super) fn moving(tx: &Transaction) -> Vec<Id> {
    tx.ops.iter().filter_map(|o| match o { Op::Insert { sheet, .. } | Op::Delete { sheet, .. } | Op::Sort { sheet, .. } => Some(sheet.clone()), _ => None }).collect()
}
/// A number with the region's decimal mark.
fn local(n: &str, region: &str) -> String { if values::display(V::Number(0.5), None, region).contains(',') { n.replace('.', ",") } else { n.into() } }
