//! What the screen shows: C1 section 10. Also conditions, which styles, filters and checks have in common.
use super::bind::{Spot, COLS, ROWS};
use super::cells;
use super::edit::{block_of, plain};
use super::{Engine, Machine};
use crate::c1::*;
use crate::ir::How;
use crate::store::{tag, Column, Reader};
use crate::values::{self, Out, V};
use crate::json;
use crate::pattern::Pattern;
use crate::maps::HashSet;

/// More cells than any screen shows.
const MOST: u64 = 200_000;

pub struct Window { pub sheet: Id, pub row: u32, pub col: u32, pub rows: u32, pub cols: u32, /** How many of the first rows and columns come in front of them. */ pub above: u32, pub before: u32, /** What was sent last: how many rows and columns, and the cells. */ pub(super) sent: Option<(u32, u32, Vec<u8>)> }

/// Something a cell is compared with.
enum With { Value(Out), Form(u32) }
enum Test { Any(Vec<(How, With)>), All(Vec<(How, With)>), Contains(String), Blank(bool), Problem, Form(u32) }
/// A condition ready to be tried on cells. `home` is the cell its formulas stand in; for others they shift.
pub(super) struct Tested { test: Test }

impl<M: Machine> Engine<M> {
    /// For cells of one sheet, with formulas as they read at `row` and `col`.
    pub(super) fn condition(&mut self, c: &Condition, sheet: u16, row: u32, col: u32) -> Tested {
        let spot = Spot { sheet, row, col, total: false };
        let mut with = |c: &Content| match c { Content::Formula { src } => With::Form(self.form_with(&src.text, spot)), c => With::Value(plain(c).unwrap_or(Out::Blank)) };
        let test = match c {
            Condition::OneOf { values } => Test::Any(values.iter().map(|v| (How::Same, with(v))).collect()),
            Condition::Equal { to } => Test::All(vec![(How::Same, with(to))]),
            Condition::NotEqual { to } => Test::All(vec![(How::Differs, with(to))]),
            Condition::More { than } => Test::All(vec![(How::More, with(than))]),
            Condition::Less { than } => Test::All(vec![(How::Less, with(than))]),
            Condition::AtLeast { than } => Test::All(vec![(How::AtLeast, with(than))]),
            Condition::AtMost { than } => Test::All(vec![(How::AtMost, with(than))]),
            Condition::Between { low, high } => Test::All(vec![(How::AtLeast, with(low)), (How::AtMost, with(high))]),
            Condition::Contains { text } => Test::Contains(text.clone()),
            Condition::Blank {} => Test::Blank(true),
            Condition::NotBlank {} => Test::Blank(false),
            Condition::Problem {} => Test::Problem,
            Condition::Formula { src } => Test::Form(self.form_with(&src.text, spot)),
        };
        // Outside a recalculation nothing else compiles these.
        self.forms.compile(&mut self.machine);
        Tested { test }
    }
    /// What a form gives at a cell, without touching the cell.
    pub(super) fn ask_form(&mut self, form: u32, home: (u16, u32, u32)) -> Out {
        let busy = std::mem::replace(&mut self.job.active, false);
        self.run(form, home, None, self.scratch, 0, 1);
        self.job.active = busy;
        let v = self.env.store.get(self.scratch, 0);
        self.env.store.end();
        v
    }
    pub(super) fn holds(&mut self, t: &Tested, home: (u16, u32, u32)) -> bool {
        let at = self.env.store.input(self.column(home.0, home.2), home.1);
        let (any, list) = match &t.test {
            Test::Form(f) => return matches!(values::yes_no(borrow(&self.ask_form(*f, home))), Out::YesNo(true)),
            Test::Blank(want) => return matches!(self.env.store.value(at), Out::Blank) == *want,
            Test::Problem => return cells::raw(&self.env.store, at).0 == tag::PROBLEM,
            Test::Contains(text) => return values::compare(How::Contains, Reader::new(&self.env.store).cell(at), V::Text(text), &self.env.region) == Out::YesNo(true),
            Test::Any(l) => (true, l),
            Test::All(l) => (false, l),
        };
        for (how, with) in list {
            let formed;
            let other = match with { With::Value(v) => v, With::Form(f) => { formed = self.ask_form(*f, home); &formed } };
            if let Out::Problem(_) = other { if any { continue } return false }
            let yes = values::compare(*how, Reader::new(&self.env.store).cell(at), borrow(other), &self.env.region) == Out::YesNo(true);
            if yes == any { return any }
        }
        !any
    }

    pub(super) fn look(&mut self, mut w: Window) -> Result<(), Refusal> {
        (w.row, w.col) = (w.row.max(w.above), w.col.max(w.before));
        if self.sheet_at(&w.sheet).is_none() { return Err(Refusal::Unknown) }
        if w.rows == 0 || w.cols == 0 || w.row >= ROWS || w.col >= COLS { return Err(Refusal::BadRange) }
        if (w.rows as u64 + w.above as u64) * (w.cols as u64 + w.before as u64) > MOST { return Err(Refusal::Limit) }
        self.window = Some(w);
        Ok(())
    }
    /// Sends the window if it looks different from the last time.
    pub(super) fn show(&mut self) {
        let Some(mut w) = self.window.take() else { return };
        let Some(s) = self.sheet_at(&w.sheet) else { return };
        let now = self.draw(&w, s);
        // Not by comparing replies: that would bring in how to compare every type there is.
        if w.sent.as_ref() != Some(&now) {
            self.said.push((Answer { n: None, reply: Reply::View { sheet: w.sheet.clone(), row: w.row, col: w.col, rows: now.0, cols: now.1, above: (w.above > 0).then_some(w.above), before: (w.before > 0).then_some(w.before) } }, Some(now.2.clone())));
            w.sent = Some(now);
        }
        self.window = Some(w);
    }
    fn draw(&mut self, w: &Window, s: u16) -> (u32, u32, Vec<u8>) {
        let sheet = &self.sheets[s as usize];
        let rows: Vec<u32> = (0..w.above).chain(w.row..w.row.saturating_add(w.rows)).map(|i| sheet.shown(i)).take_while(|&r| r < ROWS).collect();
        let cols: Vec<u32> = (0..w.before).chain(w.col..COLS.min(w.col.saturating_add(w.cols))).collect();
        let (n, data) = (rows.len() * cols.len(), sheet.data());
        let whens: Vec<When> = sheet.info.whens.iter().filter(|x| {
            let b = block_of(s, &x.at);
            rows.iter().any(|r| *r >= b.row && r - b.row < b.rows) && cols.iter().any(|c| *c >= b.col && c - b.col < b.cols)
        }).cloned().collect();
        let checks: Vec<Option<Vec<Check>>> = cols.iter().map(|c| {
            let i = sheet.info.columns.binary_search_by_key(c, |x| x.0).ok()?;
            sheet.info.columns[i].1.checks.clone()
        }).collect();
        let whens: Vec<(super::bind::Block, Tested, Style)> = whens.into_iter().map(|x| (block_of(s, &x.at), self.condition(&x.test, s, x.at.row, x.at.col), x.style)).collect();

        let checks: Vec<Option<Asks>> = cols.iter().zip(checks).map(|(&c, l)| Some(self.asks(s, c, &l?))).collect();
        let (mut ends, mut index, mut kinds, mut flags) = (Vec::with_capacity(4 * n), Vec::with_capacity(2 * n), Vec::with_capacity(n), Vec::with_capacity(n));
        let (mut text, mut styles): (String, Vec<Style>) = (String::new(), vec![]);
        let mut ids = Vec::with_capacity(rows.len());
        for &r in &rows {
            ids.push(self.live.as_ref().and_then(|l| l.row_id(&w.sheet, r)).unwrap_or(0));
            let mut before = 0;
            for (&c, checks) in cols.iter().zip(&checks) {
                let at = self.env.store.input(self.column(s, c), r);
                let style = self.style_at(&w.sheet, &whens, (s, r, c));
                // Neighbours mostly look alike.
                let i = if styles.get(before) == Some(&style) { before } else { styles.iter().position(|x| *x == style).unwrap_or_else(|| { if styles.len() < 0xFFFF { styles.push(style.clone()) } styles.len() - 1 }) };
                before = i;
                index.extend_from_slice(&(i as u16).to_le_bytes());
                let failed = r >= data.0 && r < data.1 && checks.as_ref().is_some_and(|l| self.fails(l, (s, r, c)).is_some());
                let reader = Reader::new(&self.env.store);
                let v = reader.cell(at);
                let kind = cells::raw(&self.env.store, at).0;
                text.push_str(&values::display(v, format(&style), &self.env.region));
                ends.extend_from_slice(&(text.len() as u32).to_le_bytes());
                kinds.push(if kind == tag::LOOSE { tag::TEXT } else { kind });
                let x = self.sheets[s as usize].col(c);
                let filled = x.is_some_and(|x| x.filled.get(r));
                let (in_data, ruled) = (r >= data.0 && r < data.1, self.sheets[s as usize].ruled(c));
                let mut f = 0;
                if filled && ruled && in_data { f |= 1 }
                if self.stale(s, r, c) { f |= 2 }
                if x.is_some_and(|x| x.formula.get(r)) || !filled && ruled && in_data { f |= 4 }
                if !filled && !(ruled && in_data) && kind != tag::BLANK { f |= 8 }
                if failed { f |= 16 }
                flags.push(f);
            }
        }
        let mut out = Vec::with_capacity(8 * rows.len() + 8 * n + text.len() + 256);
        for v in rows.iter().chain(&ids) { out.extend_from_slice(&v.to_le_bytes()) }
        for part in [&ends, &index, &kinds, &flags] { out.extend_from_slice(part) }
        out.resize(out.len().next_multiple_of(4), 0);
        let styles = json::written(&styles);
        out.extend_from_slice(&(styles.len() as u32).to_le_bytes());
        out.extend_from_slice(&styles);
        out.extend_from_slice(text.as_bytes());
        (rows.len() as u32, cols.len() as u32, out)
    }
    /// The checks of a column, ready to be tried.
    pub(super) fn asks(&mut self, s: u16, col: u32, checks: &[Check]) -> Asks {
        if self.questions { return self.asks_when(s, col, checks) }
        Asks { show: None, change: None, list: checks.iter().map(|c| (Checked::new(c), None)).collect() }
    }
    /// The first check that fails, by its place in the list.
    pub(super) fn fails(&mut self, a: &Asks, home: (u16, u32, u32)) -> Option<usize> {
        if self.questions { return self.fails_when(a, home) }
        a.list.iter().position(|(k, _)| self.misses(k, home))
    }
    pub(super) fn misses(&self, k: &Checked, home: (u16, u32, u32)) -> bool {
        !k.passes(Reader::new(&self.env.store).cell(self.env.store.input(self.column(home.0, home.2), home.1)), &self.env.region)
    }
    fn style_at(&mut self, id: &str, whens: &[(super::bind::Block, Tested, Style)], home: (u16, u32, u32)) -> Style {
        let mut style = self.live.as_ref().map(|l| l.style(id, home.1, home.2)).unwrap_or_else(nothing);
        for (b, test, with) in whens {
            if home.1 < b.row || home.1 - b.row >= b.rows || home.2 < b.col || home.2 - b.col >= b.cols || !self.holds(test, home) { continue }
            if let Some(l) = &self.live { l.add_style(&mut style, with) }
        }
        style
    }
    /// What cells display, for `text_of`: `f` gets each in turn, row by row.
    pub(super) fn texts(&mut self, s: u16, rows: &[u32], cols: std::ops::Range<u32>, f: &mut dyn FnMut(u32, String)) {
        let id = self.sheets[s as usize].id.clone();
        let whens: Vec<When> = self.sheets[s as usize].info.whens.iter().filter(|w| format(&w.style).is_some() || w.style.look.is_some()).cloned().collect();
        let whens: Vec<_> = whens.into_iter().map(|x| (block_of(s, &x.at), self.condition(&x.test, s, x.at.row, x.at.col), x.style)).collect();
        for &r in rows {
            for c in cols.clone() {
                let at = self.env.store.input(self.column(s, c), r);
                if cells::raw(&self.env.store, at).0 == tag::BLANK { f(c, String::new()); continue }
                let style = self.style_at(&id, &whens, (s, r, c));
                f(c, values::display(Reader::new(&self.env.store).cell(at), format(&style), &self.env.region));
            }
        }
    }
    /// What is wrong with a search, if it has a problem in every row.
    pub(super) fn never(&mut self, s: u16, src: &Source) -> Option<String> {
        let (first, end) = self.sheets[s as usize].data();
        let form = self.form_with(&src.text, Spot { sheet: s, row: first, col: 0, total: false });
        self.forms.compile(&mut self.machine);
        let mut said = None;
        for row in first..end.max(first + 1) {
            let Out::Problem(t) = values::yes_no(borrow(&self.ask_form(form, (s, row, 0)))) else { return None };
            if said.is_none() { said = Some(values::display(V::Problem(&t), None, &self.env.region)) }
        }
        said
    }
    /// The rows a filter leaves out, for the conditions of these columns.
    pub(super) fn filtered(&mut self, s: u16, keeps: &[(u32, Condition)]) -> Vec<u32> {
        let (first, end) = self.sheets[s as usize].data();
        let mut out = vec![false; (end - first) as usize];
        for (col, keep) in keeps {
            let t = self.condition(keep, s, first, *col);
            if let (Test::Form(f), true) = (&t.test, end > first) {
                // All rows at once, as a rule is.
                let answers: Column = self.env.store.column();
                self.run(*f, (s, first, *col), None, answers, 0, end - first);
                for (i, out) in out.iter_mut().enumerate() { *out |= values::yes_no(borrow(&self.env.store.get(answers, i as u32))) != Out::YesNo(true) }
                self.env.store.drop_column(answers);
                self.env.store.end();
            } else {
                for (i, out) in out.iter_mut().enumerate() { if !*out { *out = !self.holds(&t, (s, first + i as u32, *col)) } }
            }
        }
        out.iter().enumerate().filter(|(_, hide)| **hide).map(|(i, _)| first + i as u32).collect()
    }
}
pub(super) fn format(s: &Style) -> Option<&str> { s.format.as_ref()?.as_deref() }
pub(super) fn nothing() -> Style {
    Style { look: None, font: None, size: None, bold: None, italic: None, underline: None, strike: None, ink: None, fill: None, align: None, valign: None, wrap: None, format: None, locked: None, top: None, right: None, bottom: None, left: None }
}
/// A value to look at. Lists don't come here.
pub(super) fn borrow(v: &Out) -> V<'_> {
    match v {
        Out::Number(n) => V::Number(*n), Out::YesNo(b) => V::YesNo(*b), Out::Date(n) => V::Date(*n), Out::Text(s) => V::Text(s),
        Out::Problem(t) => V::Problem(t), Out::Waiting => V::Waiting, Out::Blank | Out::List { .. } => V::Blank,
    }
}

/// The checks of a column, and the formulas that say when they count.
pub(super) struct Asks { pub(super) show: Option<u32>, pub(super) change: Option<u32>, pub(super) list: Vec<(Checked, Option<u32>)> }
/// A check ready to be tried.
/// Whether a text such as `tea, milk` is made of things in the list. They may have commas in them, so the longest that fits comes first.
fn all_of(l: &HashSet<String>, mut t: &str) -> bool {
    let most = l.iter().map(|v| v.len()).max().unwrap_or(0);
    loop {
        t = t.trim_start();
        let ends = t.match_indices(',').map(|(i, _)| i).take_while(|&i| i <= most).chain((t.len() <= most).then_some(t.len()));
        let Some(end) = ends.filter(|&i| l.contains(&t[..i])).last() else { return false };
        if end == t.len() { return true }
        t = &t[end + 1..];
    }
}
pub(super) enum Checked { Needed, Number(Option<f64>, Option<f64>, bool), Date(Option<f64>, Option<f64>), List(HashSet<String>, /** Several may be chosen. */ bool), Pattern(Option<Pattern>), Photo, Script }
impl Checked {
    pub(super) fn new(c: &Check) -> Checked {
        match c {
            Check::Needed { when: None } => Checked::Needed,
            Check::Number { min, max, whole } => Checked::Number(*min, *max, whole.unwrap_or(false)),
            Check::Date { min, max } => Checked::Date(*min, *max),
            Check::List { values, many, .. } => Checked::List(values.iter().map(|v| values::fold(v)).collect(), many.unwrap_or(false)),
            Check::Pattern { regex } => Checked::Pattern(Pattern::new(&format!("^(?:{regex})$"))),
            Check::Photo { .. } => Checked::Photo,
            _ => Checked::Script,
        }
    }
    /// A blank cell only fails `needed`, and nothing fails while it is still being worked out.
    pub(super) fn passes(&self, v: V, region: &str) -> bool {
        let blank = matches!(v, V::Blank | V::Text(""));
        if let (V::Waiting, _) | (_, Checked::Script) = (v, self) { return true }
        if blank { return !matches!(self, Checked::Needed) }
        let within = |x: f64, min: &Option<f64>, max: &Option<f64>| min.is_none_or(|m| x >= m) && max.is_none_or(|m| x <= m);
        match self {
            Checked::Number(min, max, whole) => matches!(v, V::Number(x) if within(x, min, max) && (!whole || x.fract() == 0.0)),
            Checked::Date(min, max) => matches!(v, V::Date(x) if within(x, min, max)),
            // A list writes 1.5 with a point, whatever the region.
            Checked::List(l, many) => [region, "en-US"].iter().any(|r| matches!(values::text(v, r), Out::Text(t) if { let t = values::fold(&t); l.contains(&t) || *many && all_of(l, &t) })),
            Checked::Pattern(p) => match values::text(v, region) { Out::Text(t) => p.as_ref().is_none_or(|p| p.is_match(&t)), _ => false },
            Checked::Photo => matches!(v, V::Text(t) if t.strip_prefix("photo-").and_then(|t| t.strip_suffix(".jpg")).is_some_and(|t| t.len() == 32 && t.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')))),
            Checked::Needed | Checked::Script => true,
        }
    }
}
