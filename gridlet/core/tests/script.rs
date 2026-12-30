//! Packet S: scripts, compiled and run in a WebAssembly runner on a small stand-in for packet E.
use gridlet_core::codegen::{HELPERS, ONLY};
use gridlet_core::ir::How;
use gridlet_core::script::{self, At, Book, Event, Item, Kind, Mistake, Note, Old, Program, Run, Want, HELP, HELPS};
use gridlet_core::store::{Column, Reader, Store};
use gridlet_core::values::{self, Now, Out, Trouble, V};
use std::collections::{BTreeMap, HashMap};
use std::fmt::Write;
use std::rc::Rc;
use std::time::Instant;
use wasmi::{Caller, Engine, Extern, Func, Global, Linker, Memory, MemoryType, Module, Mutability, Nullable, Ref, RefType, Table, TableType, Val};

// The stand-in for packet E: two sheets with columns A to E, headings in row 1

const COLS: u32 = 5;
struct Sheet { name: &'static str, names: [&'static str; COLS as usize], cells: Vec<Column>, end: u32 }
struct Pretend {
    store: *mut Store, sheets: Vec<Sheet>, blank: Column,
    /// The only formula: twice another cell.
    twice: HashMap<At, At>,
    olds: Vec<(Out, Option<At>)>, forgotten: usize, sorts: Vec<Vec<At>>, befores: Vec<Vec<(At, Out, Option<At>)>>,
}
const LAST: u32 = 5000;

impl Pretend {
    fn new() -> Pretend {
        let store = Box::into_raw(Box::new(Store::new()));
        // SAFETY: made just now, and freed with the book. One thread uses it, one step at a time.
        let st = unsafe { &mut *store };
        let sheets = [("Orders", ["item", "price", "quantity", "paid", "total"], 6), ("Stall", ["item", "cost", "unit price", "note", "x"], 4)];
        let sheets = sheets.map(|(name, names, end)| Sheet { name, names, cells: (0..COLS).map(|_| st.column()).collect(), end }).into();
        Pretend { store, sheets, blank: st.column(), twice: HashMap::new(), olds: vec![], forgotten: 0, sorts: vec![], befores: vec![] }
    }
    fn st(&self) -> &'static mut Store { unsafe { &mut *self.store } }
    fn set(&mut self, name: &str, v: Out) { let at = cell(name); self.st().set(self.sheets[at.sheet as usize].cells[at.col as usize], at.row, &v) }
    fn get(&self, name: &str) -> Out { self.now(cell(name)) }
    fn raw(&self, at: At) -> Out { match self.sheets[at.sheet as usize].cells.get(at.col as usize) { Some(&c) => self.st().get(c, at.row), None => Out::Blank } }
    fn now(&self, at: At) -> Out {
        let Some(&of) = self.twice.get(&at) else { return self.raw(at) };
        match values::number(view(&self.raw(of))) { Out::Number(n) => Out::Number(n * 2.0), v => v }
    }
    fn all(&self) -> BTreeMap<At, (Out, Option<At>)> {
        let mut m = BTreeMap::new();
        for sheet in 0..2 { for col in 0..COLS { for row in 0..60 {
            let at = At { sheet, row, col };
            // A formula's value in the store is only as new as the last time a group was read.
            let of = self.twice.get(&at).copied();
            let v = (if of.is_some() { Out::Blank } else { self.raw(at) }, of);
            if v != (Out::Blank, None) { m.insert(at, v); }
        } } }
        m
    }
}
impl Drop for Pretend {
    // SAFETY: from `Box::into_raw` in `new`. A bench drops its runner, which borrows this memory, first.
    fn drop(&mut self) { drop(unsafe { Box::from_raw(self.store) }) }
}
impl Book for Pretend {
    fn store(&mut self) -> &mut Store { self.st() }
    fn home(&self) -> u16 { 0 }
    fn user(&self) -> &str { "Ann" }
    fn sheet(&self, name: &str) -> Option<u16> { self.sheets.iter().position(|s| s.name.eq_ignore_ascii_case(name)).map(|i| i as u16) }
    fn column(&self, sheet: u16, name: &str) -> Option<u32> { self.sheets[sheet as usize].names.iter().position(|n| n.eq_ignore_ascii_case(name)).map(|i| i as u32) }
    fn data(&self, sheet: u16) -> (u32, u32) { let s = &self.sheets[sheet as usize]; (1, (s.end..60).rev().find(|&row| (0..COLS).any(|col| self.raw(At { sheet, row, col }) != Out::Blank)).map_or(s.end, |r| r + 1)) }
    fn read(&mut self, at: At) -> Out { self.now(at) }
    fn columns(&mut self, sheet: u16, first: u32, count: u32, _: (u32, u32)) -> Vec<Column> {
        for &at in self.twice.keys() { self.st().set_answer(self.sheets[at.sheet as usize].cells[at.col as usize], at.row, &self.now(at)) }
        (first..first + count).map(|c| self.sheets[sheet as usize].cells.get(c as usize).copied().unwrap_or(self.blank)).collect()
    }
    fn write(&mut self, at: At, v: &Out) -> Result<Old, String> {
        if at.row >= LAST || at.col >= COLS { return Err("That reaches outside the sheet.".into()) }
        self.olds.push((self.raw(at), self.twice.remove(&at)));
        self.st().set(self.sheets[at.sheet as usize].cells[at.col as usize], at.row, v);
        Ok(Old { kind: 7, payload: self.olds.len() as u64 - 1 })
    }
    fn put_back(&mut self, at: At, old: Old) {
        assert_eq!((old.kind, old.payload as usize + 1), (7, self.olds.len()), "undone in reverse");
        let (v, twice) = self.olds.pop().unwrap();
        self.st().set(self.sheets[at.sheet as usize].cells[at.col as usize], at.row, &v);
        if let Some(of) = twice { self.twice.insert(at, of); }
    }
    fn width(&self, _: u16) -> u32 { COLS }
    fn sort(&mut self, changed: Vec<At>, gone: &[(u16, u32)], sheet: u16, col: u32, down: bool) -> usize {
        let (first, end) = self.data(sheet);
        let line = |r: u32| (0..COLS).map(|col| self.now(At { sheet, row: r, col })).collect::<Vec<_>>();
        let was = (first..end).flat_map(|row| (0..COLS).map(move |col| At { sheet, row, col })).map(|at| (at, self.raw(at), self.twice.get(&at).copied())).collect();
        let mut rows: Vec<_> = (first..end).filter(|r| !gone.contains(&(sheet, *r))).map(line).collect();
        rows.sort_by(|a, b| values::sort_order(view(&a[col as usize]), view(&b[col as usize]), down, "en-US"));
        rows.resize((end - first) as usize, vec![Out::Blank; COLS as usize]);
        for (r, row) in rows.iter().enumerate() { for (c, v) in row.iter().enumerate() {
            let at = At { sheet, row: first + r as u32, col: c as u32 };
            self.twice.remove(&at);
            self.st().set(self.sheets[sheet as usize].cells[c], at.row, v);
        } }
        self.sorts.push(changed);
        self.befores.push(was);
        rows.len()
    }
    fn unsort(&mut self) {
        self.sorts.pop();
        for (at, v, twice) in self.befores.pop().unwrap() {
            self.st().set(self.sheets[at.sheet as usize].cells[at.col as usize], at.row, &v);
            if let Some(of) = twice { self.twice.insert(at, of); }
        }
    }
    fn forget(&mut self, _: At, _: Old) { self.forgotten += 1; if self.forgotten == self.olds.len() { self.forgotten = 0; self.olds.clear() } }
}
/// `b2`, or `Stall!b2`.
fn cell(name: &str) -> At {
    let (sheet, name) = match name.split_once('!') { Some((_, n)) => (1, n), None => (0, name) };
    At { sheet, col: name.to_ascii_lowercase().as_bytes()[0] as u32 - 97, row: name[1..].parse::<u32>().unwrap() - 1 }
}
fn view(v: &Out) -> V<'_> {
    match v { Out::Blank => V::Blank, Out::Number(n) => V::Number(*n), Out::YesNo(b) => V::YesNo(*b), Out::Date(d) => V::Date(*d), Out::Text(s) => V::Text(s), Out::Problem(t) => V::Problem(t), _ => V::Waiting }
}
fn n(v: f64) -> Out { Out::Number(v) }
fn t(s: &str) -> Out { Out::Text(s.into()) }

// Running compiled scripts on the store's own memory

struct Bench { ctx: wasmi::Store<*mut Store>, linker: Linker<*mut Store>, fuel: Global, book: Pretend, slice: i32 }
const HOWS: [How; 7] = [How::Same, How::Differs, How::Less, How::More, How::AtMost, How::AtLeast, How::Contains];

fn library(caller: Caller<*mut Store>, place: u32, args: u32, count: u32, answer: u32) {
    // SAFETY: as in `Pretend::new`.
    let store = unsafe { &mut **caller.data() };
    let mut random = || 0.5;
    let mut now = Now { now: 46188.5, region: "en-US", random: &mut random };
    let result = {
        let r = Reader::new(store);
        let slots: Vec<Option<V>> = (0..count & (ONLY - 1)).map(|i| r.slot(args + 16 * i)).collect();
        let a = |i: usize| slots[i].unwrap_or(V::Blank);
        match place.checked_sub(HELPERS) {
            None => values::call(place as u16, &slots, None, &mut now),
            Some(0) => values::number(a(0)),
            Some(1) => values::yes_no(a(0)),
            Some(2) => values::text(a(0), "en-US"),
            Some(3) => values::date(a(0)),
            Some(4) => values::join(a(0), a(1), "en-US"),
            Some(5) => { let V::Number(how) = a(2) else { panic!() }; values::compare(HOWS[how as usize], a(0), a(1), "en-US") }
            _ => values::call(values::find("POWER").unwrap(), &slots, None, &mut now),
        }
    };
    store.answer(answer, &result);
}

/// What happened outside, a line for each.
type Seen = Vec<String>;
impl Bench {
    fn new() -> Bench {
        let mut book = Pretend::new();
        for (r, (item, price, quantity)) in [("Tea", 2.5, 4.0), ("Milk", 1.0, 12.0), ("Bread", 3.0, 1.0), ("Jam", 4.5, 0.0), ("Salt", 0.5, 20.0)].into_iter().enumerate() {
            let r = r + 2;
            book.set(&format!("a{r}"), t(item));
            book.set(&format!("b{r}"), n(price));
            book.set(&format!("c{r}"), n(quantity));
            book.set(&format!("d{r}"), Out::YesNo(r % 2 == 0));
            if r < 5 { book.set(&format!("Stall!a{r}"), t(["Small", "Large", "Huge"][r - 2])); book.set(&format!("Stall!b{r}"), n(r as f64)) }
        }
        book.twice.insert(cell("e2"), cell("b2"));
        let st = book.st();
        // The runner clears what it is lent, so what is there already is put back.
        let (base, size) = (st.whole().0, 40 << 20);
        let begun = unsafe { std::slice::from_raw_parts(base, 1 << 20) }.to_vec();
        let engine = Engine::default();
        let mut ctx = wasmi::Store::new(&engine, book.store);
        let memory = Memory::new_static(&mut ctx, MemoryType::new((size >> 16) as u32, None), unsafe { std::slice::from_raw_parts_mut(base, size) }).unwrap();
        unsafe { base.copy_from_nonoverlapping(begun.as_ptr(), begun.len()) };
        let table = Table::new(&mut ctx, TableType::new(RefType::Func, HELP + HELPS, None), Ref::Func(Nullable::Null)).unwrap();
        for place in (0..values::functions().len() as u32).chain(HELPERS..HELPERS + 7).chain(HELP..HELP + HELPS) {
            let f = Func::wrap(&mut ctx, move |c: Caller<*mut Store>, args: i32, count: i32, answer: i32| {
                if place >= HELP { script::help(place, args as u32, count as u32, answer as u32) } else { library(c, place, args as u32, count as u32, answer as u32) }
            });
            table.set(&mut ctx, place as u64, Ref::Func(Nullable::Val(f))).unwrap();
        }
        let fuel = Global::new(&mut ctx, Val::I32(0), Mutability::Var);
        let mut linker = Linker::new(&engine);
        for (name, e) in [("memory", Extern::Memory(memory)), ("lib", Extern::Table(table)), ("fuel", Extern::Global(fuel))] { linker.define("g", name, e).unwrap(); }
        Bench { ctx, linker, fuel, book, slice: script::FUEL }
    }
    fn load(&mut self, text: &str) -> Loaded {
        let program = script::compile(text, &self.book).unwrap_or_else(|m| panic!("{m:#?}\n{text}"));
        wasmparser::validate(&program.bytes).unwrap_or_else(|e| panic!("{e}\n{text}"));
        let module = Module::new(self.linker.engine(), &program.bytes).unwrap();
        let i = self.linker.instantiate_and_start(&mut self.ctx, &module).unwrap();
        let k = (0..program.functions).map(|f| i.get_typed_func(&self.ctx, &format!("k{f}")).unwrap()).collect();
        Loaded { program: Rc::new(program), k }
    }
    fn go(&mut self, l: &Loaded, run: &mut Run) -> Want {
        let Bench { ctx, fuel, book, slice, .. } = self;
        run.go(book, &mut |k, frame, base| {
            fuel.set(&mut *ctx, Val::I32(*slice)).unwrap();
            l.k[k as usize].call(&mut *ctx, (frame as i32, base as i32)).unwrap()
        })
    }
    /// Runs the first handler to its end, answering questions in turn. `stop`: presses Stop after so many turns.
    fn drive(&mut self, l: &Loaded, row: Option<u32>, mut answers: impl FnMut() -> Out, stop: Option<usize>) -> (Seen, Want) {
        let mut run = Run::start(l.program.clone(), 0, row.map(|r| (0, r)), &mut self.book);
        let mut seen = vec![];
        for turn in 0.. {
            let w = if stop == Some(turn) { run.stop(&mut self.book) } else { self.go(l, &mut run) };
            for s in run.notes() { seen.push(match s { Note::Say(s) => format!("note {s}"), Note::Mark { text, .. } => format!("mark {text}"), Note::Go(a) => format!("go {} {} {:?} {}", a.sheet, a.col, a.rows, a.cols), Note::Progress { at, of } => format!("progress {at} of {of}"), Note::Shut => "shut".into() }) }
            match w {
                Want::More => {}
                Want::Tell { text } => seen.push(format!("tell {text}")),
                Want::Wait { seconds } => seen.push(format!("wait {seconds}")),
                Want::Call(c) => { seen.push(format!("call {:?} {:?} {:?} {:?}", c.to, c.using, c.with, c.within)); let Out::Text(json) = answers() else { panic!() }; let Some(Item::Record(r)) = script::parsed(&json) else { panic!("{json}") }; run.reply(&mut self.book, (*r).clone()) }
                Want::Ask(q) => {
                    let start = q.start.map_or(String::new(), |s| format!(" start {s:?}"));
                    let choices = q.choices.map_or(String::new(), |c| format!(" from {}", c.iter().map(|c| values::display(view(c), None, "en-US")).collect::<Vec<_>>().join("/")));
                    seen.push(format!("ask {} {:?}{choices}{}{start}", q.text, q.kind, if q.several { " several" } else { "" }));
                    while let Err(s) = run.answer(&mut self.book, &answers()) { seen.push(format!("no: {s}")) }
                }
                end => { assert_eq!(self.go(l, &mut run), end, "the end stays the end"); assert!(run.slots(self.book.st()).is_empty()); return (seen, end) }
            }
            // Nothing may depend on where text lies.
            if turn % 3 == 0 { let slots = run.slots(self.book.st()); self.book.st().tidy(&slots) }
        }
        unreachable!()
    }
    fn answering(&mut self, text: &str, answers: &[Out]) -> (Seen, Want) {
        let l = self.load(text);
        let mut a = answers.iter().cloned();
        self.drive(&l, None, || a.next().expect("no more answers"), None)
    }
    /// Lines of one handler. Gives what was told, and expects it to end well.
    fn says(&mut self, body: &str) -> Vec<String> {
        let (seen, end) = self.answering(&format!("on open\n{body}\nend"), &[]);
        assert!(matches!(end, Want::Kept { .. }), "{end:?}\n{body}");
        seen.into_iter().map(|s| s.strip_prefix("tell ").map_or(s.clone(), str::to_string)).collect()
    }
    /// Expects it to fail, with every cell as it was.
    fn fails(&mut self, text: &str) -> (u32, String) {
        let before = self.book.all();
        let (_, end) = self.answering(text, &[]);
        assert_eq!(self.book.all(), before);
        assert!(self.book.olds.is_empty());
        match end { Want::Failed { line, sentence, .. } => (line, sentence), w => panic!("{w:?}\n{text}") }
    }
}
struct Loaded { program: Rc<Program>, k: Vec<wasmi::TypedFunc<(i32, i32), i32>> }
fn mistakes(text: &str) -> Vec<Mistake> { script::compile(text, &Pretend::new()).err().unwrap_or_default() }
/// The one mistake in the lines of a handler, with its line in it.
fn mistake(body: &str) -> (u32, String) {
    let m = mistakes(&format!("on open\n{body}\nend"));
    assert_eq!(m.len(), 1, "{m:#?}\n{body}");
    (m[0].line - 1, m[0].sentence.clone())
}

#[test]
fn values_and_cells() {
    let mut b = Bench::new();
    assert_eq!(b.says("set x to 2\nset X to x * 3 + 1\ntell x"), ["7"]);
    assert_eq!(b.says("tell \"a\" & blank & 1.5 & yes"), ["a1.5TRUE"]);
    // A formula follows a change at once.
    assert_eq!(b.says("tell e2\nset b2 to 10\ntell e2\nset Stall.b2 to e2 + 1\nset c2 to blank\ntell isblank(c2)"), ["5", "20", "TRUE"]);
    assert_eq!((b.book.get("Stall!b2"), b.book.get("c2")), (n(21.0), Out::Blank));
    assert_eq!(b.says("set e2 to \"text\"\ntell e2 & upper(a3)"), ["textMILK"]);
    assert!(b.book.twice.is_empty());
    assert_eq!(b.says("tell sum(b2:b4)\ntell sum(Orders.price)\ntell count(a:c)\ntell item(Stall.item, 2)\ntell seek(\"Jam\", in Orders.item, give Orders.price)"), ["14", "19", "9", "Large", "4.5"]);
    assert_eq!(b.says("set l to list(3, \"x\", 5)\nset k to l\ntell sum(k) & join(l, \"-\") & item(k, 2)\nset l to b2:b3\nset b2 to 0\ntell sum(l)"), ["83-x-5x", "11"]);
    // Text outlives the cell it came from.
    assert_eq!(b.says("set x to a2\nset a2 to \"other\"\nwait 1 second\nwait 2 seconds\ntell x"), ["wait 1", "wait 2", "Tea"]);
}
#[test]
fn choosing() {
    let mut b = Bench::new();
    let s = "set x to 5\nif x > 9 then\ntell \"a\"\nelse if x > 4 then\ntell \"b\"\nelse if x > 1 then\ntell \"c\"\nelse\ntell \"d\"\nend\n";
    assert_eq!(b.says(s), ["b"]);
    assert_eq!(b.says(&s.replace("to 5", "to 10")), ["a"]);
    assert_eq!(b.says(&s.replace("to 5", "to 2")), ["c"]);
    assert_eq!(b.says(&s.replace("to 5", "to 0")), ["d"]);
    assert_eq!(b.says("if no then\nend\nif yes then # words\ntell if 1 > 2 then 3 else 4\nend"), ["4"]);
    assert_eq!(b.says("tell ifs(no, 1, 2 > 1, 2) & switch(3, 1, \"a\", 3, \"b\", \"c\") & choose(2.9, 5, 6) & iferror(1/0, 7) & (1/0 otherwise 8) & if(yes, , 1)"), ["2b6780"]);
}
#[test]
fn repeating() {
    let mut b = Bench::new();
    assert_eq!(b.says("set n to 0\nrepeat 3.7 times\nset n to n + 1\nend\nrepeat -1 times\nset n to 100\nend\ntell n"), ["3"]);
    assert_eq!(b.says("set n to 1\nrepeat while n < 100\nset n to n * 2\nif n = 32 then\nstop repeating\nend\nend\ntell n"), ["32"]);
    assert_eq!(b.says("repeat for each row in Orders\nif row.quantity > 10 then\nset row.[total] to row.price * row.quantity\ntell row.item\nend\nend"), ["Milk", "Salt"]);
    assert_eq!((b.book.get("e3"), b.book.get("e6")), (n(12.0), n(10.0)));
    // Fixed at the start.
    assert_eq!(b.says("set s to \"\"\nrepeat for each x in b2:c3\nset c3 to 99\nset s to s & x & \",\"\nend\ntell s"), ["2.5,4,1,12,"]);
    assert_eq!(b.says("set s to 0\nrepeat for each x in Stall.cost\nset s to s + x\nend\nrepeat for each x in list(10, 20)\nset s to s + x\nend\nrepeat for each x in 100\nset s to s + x\nend\nrepeat for each x in blank\nset s to 0\nend\ntell s"), ["139"]);
    assert_eq!(b.says("repeat 2 times\nrepeat for each times in list(1, 2, 3)\nif times is 2 then\nstop repeating\nend\ntell times quietly\nend\ntell \"out\"\nend"), ["note 1", "out", "note 1", "out"]);
}
#[test]
fn functions() {
    let mut b = Bench::new();
    // From LANGUAGE section 4.
    let text = "to discount(price, quantity, rate: 0.1)\n  if quantity > 10 then\n    give price * (1 - rate)\n  end\n  give price\nend\n";
    let run = |b: &mut Bench, body: &str| { let (s, w) = b.answering(&format!("{text}{body}"), &[]); assert!(matches!(w, Want::Kept { .. }), "{w:?}"); s.join(",") };
    assert_eq!(run(&mut b, "on open\nset total to discount(20, 12, rate: 0.2)\ntell total\ntell discount(20, 12)\ntell discount(20, 10)\ntell discount(20, 12, )\ntell discount(quantity: 11, price: 1)\nend"), "tell 16,tell 18,tell 20,tell 20,tell 0.9");
    let more = "to tidy(r)\nset r.note to upper(r.item)\nend\nto fact(n)\ngive if n < 2 then 1 else n * fact(n - 1)\nend\nto even(n)\ngive n = 0 or odd(n - 1)\nend\nto odd(n)\ngive n > 0 and even(n - 1)\nend\nto shout(x)\ntell x & \"!\"\nend\n";
    assert_eq!(run(&mut b, &format!("{more}on open\ndo shout(\"hi\")\ntell fact(5) & even(7) & odd(7) & isblank(shout(1))\nrepeat for each row in Stall\ndo tidy(row)\nend\nend")), "tell hi!,tell 1!,tell 120FALSETRUETRUE");
    assert_eq!(b.book.get("Stall!d3"), t("LARGE"));
    // A function sees only its own names, and starts afresh each time.
    assert_eq!(run(&mut b, "to f()\nif isblank(x) then\nset x to 1\nend\nset x to x + 1\ngive x\nend\non open\nset x to 50\ntell f() + f() + x\nend"), "tell 54");
    // Later inputs may use earlier ones.
    assert_eq!(run(&mut b, "to g(a, b: a * 2)\ngive a + b\nend\non open\ntell g(1) & g(1, 1)\nend"), "tell 32");
    // The handler's own row.
    let l = b.load("on click of [Mark]\nset row.paid to \"done\"\nend");
    assert_eq!(l.program.handlers, [(Event::Click("Mark".into()), 1)]);
    assert!(matches!(b.drive(&l, Some(3), || Out::Blank, None).1, Want::Kept { changed, .. } if changed == [cell("d4")]));
    assert_eq!(b.fails("on click of x\nset b2 to 1\nset row.paid to 1\nend"), (3, "There's no row here. Select one first, or use repeat for each row in ….".into()));
    assert!(b.fails("to f(x)\ngive f(x + 1)\nend\non open\nset b3 to 1\ntell f(1)\nend").1.starts_with("Functions are calling each other"));
    assert_eq!(run(&mut b, "to down(x)\nif x = 0 then\ngive \"end\"\nend\ngive down(x - 1)\nend\non open\ntell down(148)\nend"), "tell end");
}
#[test]
fn asking() {
    let mut b = Bench::new();
    // From LANGUAGE section 4.
    let (seen, _) = b.answering("on open\ntell \"Done\"\ntell \"Saved\" quietly\nask \"How many?\" as number start 1 into n\nask \"Which size?\" from list(\"Small\", \"Large\") into size\nask \"Which ones?\" from Stall.item as several into picks\ntell n & size & join(picks, \"+\")\nend",
        &[t("many"), t("12"), t("Medium"), t("large"), Out::List { rows: 2, cols: 1, items: vec![t("Huge"), t("small")] }]);
    assert_eq!(seen, ["tell Done", "note Saved", "ask How many? Number start Number(1.0)", "no: Can't use \"many\" as a number.", "ask Which size? Text from Small/Large", "no: That isn't one of the choices.",
        "ask Which ones? Text from Small/Large/Huge several", "tell 12LargeHuge+Small"]);
    let (seen, end) = b.answering("on open\nask \"a\" as yes no into b3\nask \"b\" as date into Orders.c3\nask \"c\" as long text into from\nask from into into\nrepeat for each x in into\ntell \"never\"\nend\nend", &[t("yes"), t("2026-12-29"), t("into"), Out::Blank]);
    assert_eq!(seen, ["ask a YesNo", "ask b Date", "ask c LongText", "ask into Text"]);
    assert_eq!((b.book.get("b3"), b.book.get("c3")), (Out::YesNo(true), Out::Date(46385.0)));
    assert!(matches!(end, Want::Kept { changed, .. } if changed == [cell("b3"), cell("c3")]));
    let l = b.load("on open\nask \"x\" into b2\nend");
    let mut run = Run::start(l.program.clone(), 0, None, &mut b.book);
    let asked = b.go(&l, &mut run);
    assert!(matches!(&asked, Want::Ask(q) if q.kind == Kind::Text));
    assert_eq!(b.go(&l, &mut run), asked, "a question stays until it is answered");
    assert_eq!(run.stop(&mut b.book), Want::Stopped);
}
#[test]
fn trying() {
    let mut b = Bench::new();
    assert_eq!(b.says("set x to 1\ntry\nset b2 to 5\nset x to 2\nset b2 to 1 / 0\notherwise\ntell problem.message & x & b2\nend"), ["Can't divide by zero.22.5"]);
    let nested = "to f(n)\nset c2 to n\nask \"go on?\" as yes no into ok\nif not ok then\ngive lots + 1\nend\nset lots to \"lots\"\ngive lots + 1\nend\non open\nset c3 to 1\ntry\nset c4 to 2\nrepeat 2 times\ntry\nset c5 to 3\nset c6 to f(8)\notherwise\ntell problem.message & c2 & c5\nset c5 to c5 + 1\nend\nend\ntell c5\nset c4 to b2 + a2\notherwise\ntell problem.message & c4 & c5\nend\nend";
    let (seen, end) = b.answering(nested, &[Out::YesNo(true), Out::YesNo(false)]);
    assert_eq!(seen, ["ask go on? YesNo", "tell Can't use \"lots\" as a number.40", "ask go on? YesNo", "tell 3", "tell Can't use \"Tea\" as a number.10"]);
    assert!(matches!(end, Want::Kept { changed, .. } if changed == [cell("c3")]));
    // A failing function is caught by `otherwise`, with what it changed.
    assert_eq!(b.says("set b5 to 0\ntell (1 / b5) otherwise \"none\"\ntell isproblem(b2 / b5)"), ["none", "TRUE"]);
    let (seen, _) = b.answering("to f(x)\nset b6 to x\ngive 1 / 0\nend\non open\ntell (f(77) otherwise \"none\") & b6 & isproblem(f(78)) & b6\nend", &[]);
    assert_eq!(seen, ["tell none0.5TRUE0.5"]);
    // In a loop that stays a loop, and out of one.
    assert_eq!(b.says("set k to 0\nrepeat for each x in list(1, 0, 2)\ntry\nset b2 to 100 + x\nset k to k + 1 / x\notherwise\nset k to k + 10\nend\nend\ntell k & \" \" & b2"), ["11.5 102"]);
    assert_eq!(b.says("try\nrepeat 3 times\nset b2 to 7\nset b2 to 1 / 0\nend\notherwise\ntell b2\nend\nrepeat 5 times\ntry\nset b2 to 8\nstop repeating\notherwise\nend\nend\ntell b2"), ["102", "8"]);
}
#[test]
fn stopping() {
    let mut b = Bench::new();
    let (seen, end) = b.answering("to f()\nset b2 to 1\nstop\nend\non open\nrepeat 3 times\ntry\ndo f()\notherwise\nend\nend\ntell \"never\"\nend", &[]);
    assert!(seen.is_empty() && matches!(end, Want::Kept { changed, .. } if changed == [cell("b2")]));
    let before = b.book.all();
    b.slice = 500;
    for body in ["repeat while yes\nset b2 to b2 + 1\nset e2 to \"x\"\nend", "repeat while yes\nend", "repeat while yes\ndo g()\nend", "set s to \"abc\"\nrepeat while yes\nset s to s & s & \"d\" otherwise \"abc\"\nset l to list(s, s)\nset c3 to sum(b2:b5)\nend"] {
        let l = b.load(&format!("to g()\nset b3 to b3 + 1\nend\non open\n{body}\nend"));
        for turns in [1, 2, 7] { assert_eq!(b.drive(&l, None, || Out::Blank, Some(turns)), (vec![], Want::Stopped)); assert_eq!(b.book.all(), before); }
    }
    assert_eq!(b.fails("on open\nset e2 to 1\nset b2 to \"a\"\nset b2 to a2 * 1\nend"), (4, "Can't use \"Tea\" as a number.".into()));
    assert_eq!(b.fails("on open\nset a2 to 1\n\nset a6000 to 1\nend"), (4, "That reaches outside the sheet.".into()));
    assert_eq!(b.fails("to f()\nset a2 to blank\ntell \"x\" + 1\nend\non open\nset b2 to 1\nif f() > 0 then\nend\nend"), (3, "Can't use \"x\" as a number.".into()));
}
#[test]
fn lists_and_records() {
    let mut b = Bench::new();
    // From LANGUAGE section 4.
    assert_eq!(b.says("set names to list(\"Ana\", \"Ben\")\nadd \"Cy\" to names\nremove \"ana\" from names\nset first to item(names, 1)\nset person to record(name: \"Ana\", age: 9)\nset person.age to person.age + 1\ntell first & join(names, \"+\") & person.name & PERSON.AGE"), ["BenBen+CyAna10"]);
    // Copies don't change together, and other places can be added to as well.
    assert_eq!(b.says("set a to list(1)\nset b to a\nadd 2 to b\nadd b to a\ntell join(a, \",\") & \" \" & join(b, \",\")\nadd 1 to b2\nadd 0.5 to b2\ntell b2\nset n to blank\nadd 3 to n\ntell n"), ["1,1,2 1,2", "4", "3"]);
    assert_eq!(b.says("set p to record(x: 1, in: record(y: list(1, 2), z: \"deep\"))\nset q to p\nset q.in.z to \"new\"\nset q.more to yes\nadd 5 to q.in.y\ntell p.in.z & q.in.z & q.more & sum(q.in.y) & sum(p.in.y)"), ["deepnewTRUE83"]);
    assert_eq!(b.says("set l to list(record(n: 1), record(n: 2))\nadd record(n: 3) to l\nset t to 0\nrepeat for each x in l\nadd x.n to t\nend\nset last to item(l, 3)\nremove record(n: 2) from l\ntell t & last.n & howmany(l)"), ["632"]);
    assert_eq!(b.says("set p to record(a: 1)\ntell (p.b otherwise \"none\") & (p.a.b otherwise \"no\")\nrepeat for each row in Orders\nif row.item is \"Milk\" then\nset p.a to row.price\nadd 1 to row.price\nend\nend\ntell p.a & b3"), ["noneno", "12"]);
    let functions = "to older(p, by: 1)\nset p.age to p.age + by\ngive p\nend\n";
    let (seen, _) = b.answering(&format!("{functions}on open\nset ana to record(age: 9)\nset later to older(ana, by: 2)\nset later to older(later)\ntell ana.age & later.age\nend"), &[]);
    assert_eq!(seen, ["tell 912"]);
    for (body, line, part) in [("set p to record(a: 1)\ntell p", 3, "whole record"), ("set p to record(a: 1)\ntell p.b", 3, "b"), ("set x to 1\nset p to record()\nset x.b to 2", 4, "Make it a record"), ("set x to 5\nremove 1 from x", 3, "isn't a list"),
        ("set p to record(a: 1)\nset b2 to p", 3, "group"), ("set l to list(1)\nset p to record()\ntell sum(item(l, 1)) \nset x to item(l, 2)", 5, "no item 2")] {
        let (l, s) = b.fails(&format!("on open\n{body}\nend"));
        assert!(l == line && s.contains(part), "{body}: {l} {s}");
    }
    // Variables keep what they had, records too.
    assert_eq!(b.says("set p to record(a: 1)\ntry\nset p.a to 2\nset p to p.nothing\notherwise\ntell p.a\nend"), ["2"]);
    // Many of them, over several slices, with the old ones cleared away.
    b.slice = 300;
    assert_eq!(b.says("set l to list()\nset p to record(n: 0, all: list())\nrepeat 2000 times\nset p.n to p.n + 1\nif p.n < 50 then\nadd p to l\nadd \"t\" & p.n to p.all\nend\nend\nset x to item(l, 40)\ntell p.n & x.n & item(x.all, 39) & howmany(l)"), ["200040t3949"]);
}
#[test]
fn rows_come_and_go() {
    let mut b = Bench::new();
    assert_eq!(b.says("insert row in Orders with item: \"Rice\", price: b2 * 2, total: 7\ntell a7 & b7 & e7 & isblank(c7)\ntell sum(Orders.price)"), ["Rice57TRUE", "16.5"]);
    // The rows of a repeat are fixed at its start, but for those that go.
    let l = b.load("on open\nset n to 0\nrepeat for each row in Orders\nif row.price < 2 then\ndelete row\nend\nend\nrepeat for each row in Orders\nadd 1 to n\nend\ninsert row in Orders with item: \"New\"\ntell n & \" \" & sum(Orders.price)\nend");
    let (seen, end) = b.drive(&l, None, || Out::Blank, None);
    assert_eq!(seen, ["tell 4 15"]);
    let Want::Kept { changed, gone } = end else { panic!("{end:?}") };
    assert_eq!((gone, changed), (vec![(0, 2), (0, 5)], vec![cell("a8")]));
    let mut b = Bench::new();
    let before = b.book.all();
    assert_eq!(b.says("try\nrepeat for each row in Orders\ndelete row\nend\nset x to 1 / 0\notherwise\nset k to 0\nrepeat for each row in Orders\nadd 1 to k\nend\ntell k\nend"), ["5"]);
    assert_eq!(b.book.all(), before);
    let (_, s) = b.fails("on open\nrepeat for each row in Orders\ndelete row\nset row.price to 1\nend\nend");
    assert!(s.contains("has been deleted"), "{s}");
}
#[test]
fn sorting_in_a_script() {
    let mut b = Bench::new();
    let l = b.load("on open\nset b2 to 9\nset a9 to blank\nrepeat for each row in Orders\nif row.item is \"Milk\" then\ndelete row\nend\nend\nsort Orders by price down\ntell a2 & a3 & a4 & a5 & isblank(a6)\nset a2 to \"Best\"\nend");
    let (seen, end) = b.drive(&l, None, || Out::Blank, None);
    assert_eq!(seen, ["tell TeaJamBreadSaltTRUE"]);
    assert!(matches!(end, Want::Kept { changed, gone } if changed == [cell("a2")] && gone.is_empty()));
    assert_eq!(b.book.sorts, [vec![cell("b2"), cell("a9")]]);
    let mut b = Bench::new();
    let before = b.book.all();
    assert_eq!(b.says("try\nrepeat for each row in Orders\nif row.price = 1 then\ndelete row\nend\nend\nsort Orders by Orders.item\nset a2 to \"x\"\nset x to 1 / 0\notherwise\ntell a2 & a3\nend"), ["TeaMilk"]);
    assert_eq!(b.book.all(), before);
    assert!(b.book.sorts.is_empty());
}
#[test]
fn notes_and_calls() {
    let mut b = Bench::new();
    assert_eq!(b.says("go to b3\ngo to Stall\ngo to Orders.price\ngo to a2:b4\nrepeat for each row in Orders\nif row.item is \"Jam\" then\ngo to row\ngo to row.quantity\nend\nend\nprogress 1 of 10\nprogress 2 of 10"),
        ["go 0 1 Some((2, 1)) 1", "go 1 0 Some((0, 1)) 1", "go 0 1 None 1", "go 0 0 Some((1, 3)) 2", "go 0 0 Some((4, 1)) 1", "go 0 2 Some((4, 1)) 1", "progress 2 of 10"]);
    let text = "on open\ncall stock.price with item: a2, [unit price]: 2, dueDate: blank into answer\nif answer.ok then\nset b2 to answer.data.price\nrepeat for each x in answer.data.items\nadd x.n to c2\nend\ntell item(answer.data.tags, 2)\nend\ncall \"https://x.example/\" & a3 using \"get\" within 5 seconds into b\ntell b.ok & b.message & (b.data.x otherwise \"none\")\ncall go\nend";
    let replies = [t(r#"{"ok":true,"status":200,"message":"","data":{"price":2.25,"items":[{"n":1},{"n":2}],"tags":["a","\u00e9"]}}"#), t(r#"{"ok":false,"status":0,"message":"You're offline","data":null}"#), t("{}")];
    let (seen, end) = b.answering(text, &replies);
    assert_eq!(seen, [r#"call Ok("stock.price") None [("item", One(Text("Tea"))), ("unit price", One(Number(2.0))), ("dueDate", One(Blank))] None"#, "tell é", r#"call Err("https://x.example/Milk") Some("GET") [] Some(5.0)"#, "tell FALSEYou're offlinenone", r#"call Ok("go") None [] None"#]);
    assert!(matches!(end, Want::Kept { .. }));
    assert_eq!((b.book.get("b2"), b.book.get("c2")), (n(2.25), n(7.0)));
}
#[test]
fn lists_have_a_limit() {
    let mut b = Bench::new();
    let (line, sentence) = b.fails("on open\nset b2 to 1\nset l to a1:z100000\nset b2 to 2\nend");
    assert!(line == 3 && sentence == "This list is too long.", "{line} {sentence}");
    assert_eq!(b.says("try\nset l to a1:z100000\nset b2 to 9\notherwise\ntell \"caught \" & b2\nend\ntell (b2 + \"x\") otherwise \"own\""), ["caught 2.5", "own"]);
    // What a problem says is its own, not left over from the one before.
    let (_, sentence) = b.fails("on open\ntry\nset l to a1:z100000\notherwise\nend\ntell a2 * 1\nend");
    assert_eq!(sentence, "Can't use \"Tea\" as a number.");
}
#[test]
fn who_is_there() {
    let mut b = Bench::new();
    assert_eq!(b.says("set who to user()\ntell who & \"!\"\nif user() is \"Ann\" then\ntell user()\nend"), ["Ann!", "Ann"]);
    for (text, part) in [("on open\ntell user(1)\nend", "user"), ("to user()\ngive 1\nend\non open\nend", "user")] { assert!(script::compile(text, &b.book).is_err_and(|m| m[0].sentence.contains(part)), "{text}") }
}
#[test]
fn mistakes_of_people_and_agents_who_guess_at_dialogs_and_names() {
    let d = |check: &str| format!("dialog [D]\nfield price \"P\" as number\non check\n{check}\nend\nend\non open\nopen [D] into a\nend");
    for (source, line, part) in [
        ("dialog New item\nfield a \"A\"\nend".to_string(), 1, "in brackets: [New item]."), ("on click of Get the prices # now\nend".into(), 1, "in brackets: [Get the prices]."), ("on change of Unit price\nend".into(), 1, "[Unit price]"),
        ("on click of Go = 3 4\nend".into(), 1, "I don't understand \"4\""),
        (d("if price > 1 then\nend"), 4, "Write dialog.price."), (d("if row.price > 1 then\nend"), 4, "Write dialog.price."), (d("mark price with \"x\""), 4, "Write dialog.price."), (d("mark row.price with \"x\""), 4, "Write dialog.price."), (d("mark 5 with \"x\""), 4, "a field of it such as dialog.quantity"),
        ("on change of a1\nif a1 < 0 then\nundo\ntell 1\nend\nend".into(), 4, "Put it before undo"),
        (d("if cost > 1 then\nend"), 4, "Nothing here is called \"cost\""),
    ] {
        let m = script::compile(&source, &Bench::new().book).err().unwrap_or_default();
        assert!(m.iter().any(|m| m.line == line && m.sentence.contains(part)), "{source}: {m:?}");
    }
}
#[test]
fn mistakes_have_a_line_and_a_sentence() {
    for (body, line, part) in [
        ("tell \"a\nset x to 1", 1, "no closing quote"), ("set x to 1 +", 1, "stops too soon"), ("set x 5", 1, "set b2 to 5"), ("x = 5", 1, "write: set x to"), ("shout", 1, "don't know the word \"shout\""),
        ("if 1 > 2\nend", 1, "Put then"), ("if yes then tell 1\nend", 1, "new line after then"), ("tell price", 1, "Nothing here is called \"price\""), ("\nset b2:b3 to 1", 2, "whole group"),
        ("set Orders.price to 1", 1, "whole column"), ("tell Orders.nothing", 1, "no column called \"nothing\""), ("tell Nowhere.price", 1, "called \"Nowhere\""), ("tell b2:b3", 1, "sum( )"),
        ("give 1", 1, "only works in a function"), ("stop repeating", 1, "no repeat"), ("tell problem.message", 1, "after otherwise"), ("add 1 to x", 1, "called \"x\""), ("set b2.colour to \"red\"", 1, "colours"),
        ("tell nosuch(1)", 1, "no function called \"nosuch\""), ("repeat for each row in Orders\ntell row\nend", 2, "whole row"), ("repeat for each row in Orders\nset row to 1\nend", 2, "can't be set"), ("else", 1, "nothing open"),
        ("try\nset x to 1\nend", 1, "otherwise"), ("ask \"a\" as colour into x", 1, "kinds are"), ("ask \"a\"", 1, "where the answer goes"), ("open x", 1, "no dialog called x"), ("open", 1, "which dialog"), ("submit row", 1, "service"), ("submit 5 to orders", 1, "needs rows"), ("mark row.price \"x\"", 1, "what is wrong"), ("add 1", 1, "add 1 to total"), ("remove 1 to x", 1, "from names"), ("insert row in Orders", 1, "with item"), ("insert row in Nowhere with a: 1", 1, "Nowhere"), ("insert row in Orders with nothing: 1", 1, "no column"), ("delete Orders.price", 1, "delete a row"), ("delete Orders", 1, "delete a row"), ("sort Orders", 1, "by total"), ("sort Orders by nothing", 1, "no column"), ("go b2", 1, "where to go"), ("progress 3", 1, "3 of 10"), ("call into x", 1, "\"x\""), ("call a.b using \"SEND\"", 1, "After using"), ("call a.b with 5", 1, "After with"), ("set x to 1\nset x.y to 2", 2, "no parts"), ("set x to record(1)", 1, "each part a name"), ("tell record(a: 1)", 1, "whole record"), ("do \"Sort\"", 1, "later"), ("tell 1 2", 1, "\"2\""),
        ("set x to sum(Orders.price, where Orders.paid is no)", 1, "later version"), ("wait 3", 1, "wait 2 seconds"), ("set 5 to 6", 1, "can't be changed"), ("set x to #REF!", 1, "deleted"),
    ] {
        let (l, s) = mistake(body);
        assert!(l == line && s.contains(part), "{body}\nline {l}: {s}");
    }
    let all = mistakes("on open\ntell a\ntell b\nend\nto sum(x)\nend\nto f(x)\nend\nto f(y)\nend\non change of Orders.quantity\ntell f()\ntell f(1, 2)\ntell f(z: 1)\nend");
    assert_eq!(all.iter().map(|m| m.line).collect::<Vec<_>>(), [2, 3, 5, 9, 12, 13, 14], "{all:#?}");
    for (text, line, part) in [("on open\nrepeat 2 times\ntell 1\nend", 1, "This on has no end"), ("set x to 1", 1, "on … end"), ("on tuesday\nend", 1, "Say when"), ("to f\nend", 1, "to discount"), ("dialog [x]\non check\nend\nend\non open\nend", 1, "empty"), ("dialog\ntext 1\nend", 1, "a name"), ("dialog x\ntext 1", 1, "This dialog has no end"),
        ("dialog x\nset a to 1\ntext 1\nend", 2, "starts with title"), ("dialog x\nfield a \"A\"\nfield A \"B\"\nend", 3, "two called"), ("dialog x\nfield button \"A\"\nend", 2, "was pressed"),
        ("dialog x\nfield a \"A\"\non change of b\nend\nend", 1, "no field called b"), ("dialog x\nfield a \"A\"\non open\nend\nend", 3, "on check"), ("dialog x\nfield a \"A\" as several\nend", 2, "from"),
        ("dialog x\nfield a \"A\"\nbuttons OK\nend", 3, "in quotes"), ("dialog x\nfield a \"A\"\ntext dialog.b\nend", 3, "no field called b"), ("dialog x\nfield a \"A\"\nend\non open\nopen y\nend", 5, "no dialog called y"),
        ("dialog x\nfield a \"A\"\nend\non open\nopen x with b: 1\nend", 5, "no field called b"), ("on open\ntell dialog.a\nend", 2, "inside a dialog")] {
        let m = mistakes(text);
        assert!(m.len() == 1 && m[0].line == line && m[0].sentence.contains(part), "{text}\n{m:#?}");
    }
    let m = &mistakes("on open\n  tell \"é\" & price\nend")[0];
    assert_eq!((m.at, m.end), (13, 18));
}

// Random programs against a direct evaluator, which knows nothing of pauses, frames or logs

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; self.0.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 16 }
    fn below(&mut self, n: usize) -> usize { (self.next() % n as u64) as usize }
    fn one_in(&mut self, n: usize) -> bool { self.below(n) == 0 }
}
#[derive(Clone, Debug)]
enum E { K(Out), V(usize), Cell(At), Field(usize, u32), Message, Bin(&'static str, Box<E>, Box<E>), Not(Box<E>), If(Box<E>, Box<E>, Box<E>), Else(Box<E>, Box<E>), Call(usize, Vec<E>) }
enum Over { Times(usize), While(usize, usize), List(Vec<E>), Range(At, At), Rows }
enum To { V(usize), Cell(At), Field(usize, u32) }
enum S { Set(To, E), Ask(To), Tell(E), Note(E), Wait, If(E, Vec<L>, Vec<L>), Repeat(usize, Over, Vec<L>), Leave, Stop, Give(E), Do(usize, Vec<E>), Try(Vec<L>, Vec<L>) }
struct L(u32, S);
struct F { names: Vec<String>, body: Vec<L> }

/// Writes a program and its text together.
struct Writer<'r> { r: &'r mut Rng, text: String, line: u32, names: Vec<String>, rows: Vec<usize>, /** Loop variables that hold values. */ plain: Vec<usize>, function: bool, message: bool, loops: u32, calls: u32 }
impl Writer<'_> {
    fn put(&mut self, s: &str) -> u32 { self.text.push_str(s); self.text.push('\n'); self.line += 1; self.line }
    fn at(&mut self) -> At { At { sheet: self.r.one_in(4) as u16, row: 1 + self.r.below(5) as u32, col: self.r.below(5) as u32 } }
    fn show_at(at: At) -> String { format!("{}{}{}", if at.sheet == 1 { "Stall." } else { "" }, (b'a' + at.col as u8) as char, at.row + 1) }
    fn e(&mut self, deep: u32) -> E {
        let two = |s: &mut Self| (Box::new(s.e(deep + 1)), Box::new(s.e(deep + 1)));
        match if deep > 2 { self.r.below(8) } else { self.r.below(20) } {
            0 | 1 => E::K(n(self.r.below(6) as f64)),
            2 => E::K([t("x"), t("3"), Out::YesNo(true), Out::Blank, t("no"), n(0.1)][self.r.below(6)].clone()),
            3 | 4 => E::V(self.r.below(5)),
            5 => if self.rows.is_empty() { E::V(if self.plain.is_empty() { 1 } else { self.plain[self.r.below(self.plain.len())] }) } else { E::Field(self.rows[self.r.below(self.rows.len())], self.r.below(5) as u32) },
            6 => if self.message { E::Message } else { E::V(0) },
            7 | 8 => E::Cell(self.at()),
            9..=12 => { let op = ["+", "-", "*", "/", "&", "+"][self.r.below(6)]; let (a, b) = two(self); E::Bin(op, a, b) }
            13 | 14 => { let op = ["=", "<", ">=", "<>"][self.r.below(4)]; let (a, b) = two(self); E::Bin(op, a, b) }
            15 => { let op = if self.r.one_in(2) { "and" } else { "or" }; let (a, b) = two(self); E::Bin(op, a, b) }
            16 => E::Not(Box::new(self.e(deep + 1))),
            17 => { let (a, b) = two(self); E::If(Box::new(self.e(deep + 1)), a, b) }
            18 => { let (a, b) = two(self); E::Else(a, b) }
            _ => self.call().map_or(E::V(1), |(f, a)| E::Call(f, a)),
        }
    }
    /// The first input counts down, so that calls end. Only used where it is known to be above 0.
    fn call(&mut self) -> Option<(usize, Vec<E>)> {
        if self.calls == 0 || self.function { return None }
        self.calls -= 1;
        Some((self.r.below(2), vec![E::K(n(self.r.below(3) as f64)), self.e(2)]))
    }
    fn show(&self, e: &E) -> String {
        let s = |e: &E| self.show(e);
        match e {
            E::K(Out::Number(v)) => format!("{v}"), E::K(Out::Text(v)) => format!("\"{v}\""), E::K(Out::YesNo(b)) => if *b { "yes" } else { "no" }.into(), E::K(_) => "blank".into(),
            E::V(v) => self.names[*v].clone(), E::Cell(at) => Self::show_at(*at),
            E::Field(v, c) => format!("{}.[{}]", self.names[*v], ["item", "price", "quantity", "paid", "total"][*c as usize]),
            E::Message => "problem.message".into(), E::Bin(op, a, b) => format!("({} {op} {})", s(a), s(b)), E::Not(a) => format!("(not ({} = yes))", s(a)),
            E::If(a, b, c) => format!("(if {} then {} else {})", s(a), s(b), s(c)), E::Else(a, b) => format!("({} otherwise {})", s(a), s(b)),
            E::Call(f, a) => format!("f{f}({})", a.iter().map(s).collect::<Vec<_>>().join(", ")),
        }
    }
    fn to(&mut self) -> (To, String) {
        match self.r.below(5) {
            0 | 1 => { let v = 1 + self.r.below(4); (To::V(v), self.names[v].clone()) }
            2 if !self.rows.is_empty() => { let (v, c) = (self.rows[self.r.below(self.rows.len())], self.r.below(5) as u32); (To::Field(v, c), self.show(&E::Field(v, c))) }
            _ => { let at = self.at(); (To::Cell(at), Self::show_at(at)) }
        }
    }
    fn list(&mut self, deep: u32) -> Vec<L> { (0..1 + self.r.below(if deep == 0 { 7 } else { 3 })).map(|_| self.stmt(deep)).collect() }
    fn stmt(&mut self, deep: u32) -> L {
        let with = |s: &mut Self, w: &str, e: E| { let x = format!("{w} {}", s.show(&e)); (s.put(&x), e) };
        loop {
            return match self.r.below(24) {
                0..=8 => { let (to, s) = self.to(); let e = self.e(0); let x = format!("set {s} to {}", self.show(&e)); L(self.put(&x), S::Set(to, e)) }
                9 => { let (to, s) = self.to(); L(self.put(&format!("ask \"?\" into {s}")), S::Ask(to)) }
                10 => { let e = self.e(1); let (l, e) = with(self, "tell", e); L(l, S::Tell(e)) }
                11 => { let e = self.e(1); let x = format!("tell {} quietly", self.show(&e)); L(self.put(&x), S::Note(e)) }
                12 => L(self.put("wait 1 second"), S::Wait),
                13 | 14 if deep < 4 => {
                    let e = self.e(1);
                    let x = format!("if {} then", self.show(&e));
                    let l = self.put(&x);
                    let a = self.list(deep + 1);
                    let b = if self.r.one_in(2) { self.put("else"); self.list(deep + 1) } else { vec![] };
                    self.put("end");
                    L(l, S::If(e, a, b))
                }
                15..=17 if deep < 3 => {
                    let v = self.names.len();
                    self.names.push(format!("v_{v}"));
                    let count = self.r.below(4);
                    let name = self.names[v].clone();
                    let rows = self.rows.len();
                    let (over, head) = match self.r.below(5) {
                        0 => (Over::Times(count), format!("{count}")),
                        1 => { self.put(&format!("set {name} to 0")); (Over::While(v, count), format!("while {name} < {count}")) }
                        2 => { let l: Vec<E> = (0..count).map(|_| self.e(3)).collect(); let x = l.iter().map(|e| self.show(e)).collect::<Vec<_>>().join(", "); (Over::List(l), format!("for each {name} in list({x})")) }
                        3 => { let (a, b) = (self.at(), self.at()); let b = At { sheet: a.sheet, ..b }; let s = |c: At| Self::show_at(At { sheet: 0, ..c }); let x = format!("{}{}:{}", if a.sheet == 1 { "Stall!" } else { "" }, s(a), s(b)); (Over::Range(a, b), format!("for each {name} in {x}")) }
                        _ => { self.rows.push(v); (Over::Rows, format!("for each {name} in Orders")) }
                    };
                    if matches!(over, Over::While(..) | Over::List(_) | Over::Range(..)) { self.plain.push(v) }
                    let l = self.put(&if let Over::Times(_) = over { format!("repeat {head} times") } else { format!("repeat {head}") });
                    if let Over::While(..) = over { self.put(&format!("set {name} to {name} + 1")); }
                    self.loops += 1;
                    let b = self.list(deep + 1);
                    self.loops -= 1;
                    self.rows.truncate(rows);
                    self.put("end");
                    L(l, S::Repeat(v, over, b))
                }
                18 | 19 if deep < 4 => {
                    let l = self.put("try");
                    let a = self.list(deep + 1);
                    self.put("otherwise");
                    let outer = std::mem::replace(&mut self.message, true);
                    let b = self.list(deep + 1);
                    self.message = outer;
                    self.put("end");
                    L(l, S::Try(a, b))
                }
                20 if self.loops > 0 && self.r.one_in(2) => L(self.put("stop repeating"), S::Leave),
                21 if self.r.one_in(8) => L(self.put("stop"), S::Stop),
                22 if self.function => { let e = self.e(1); let (l, e) = with(self, "give", e); L(l, S::Give(e)) }
                23 => { let Some((f, a)) = self.call() else { continue }; let (l, e) = with(self, "do", E::Call(f, a)); let E::Call(f, a) = e else { unreachable!() }; L(l, S::Do(f, a)) }
                _ => continue,
            };
        }
    }
    fn func(&mut self, head: &str, function: bool) -> F {
        self.names = ["d", "x", "a", "b", "c"].map(String::from).to_vec();
        self.plain.clear();
        (self.function, self.calls) = (function, 3);
        self.put(head);
        let mut body = vec![];
        if function {
            // Calls itself and the other, a level further down.
            let l = self.put("if d > 0 then");
            let i = self.put("set a to f0(d - 1, x) otherwise f1(d - 1, 2)");
            let call = |f, e| E::Call(f, vec![E::Bin("-", Box::new(E::V(0)), Box::new(E::K(n(1.0)))), e]);
            self.put("end");
            body.push(L(l, S::If(E::Bin(">", Box::new(E::V(0)), Box::new(E::K(n(0.0)))), vec![L(i, S::Set(To::V(2), E::Else(Box::new(call(0, E::V(1))), Box::new(call(1, E::K(n(2.0)))))))], vec![])));
        } else { for v in 0..2 { let x = format!("set {} to 1", self.names[v]); body.push(L(self.put(&x), S::Set(To::V(v), E::K(n(1.0))))) } }
        for v in 2..5 { let x = format!("set {} to {v}", self.names[v]); if function { let y = format!("set {} to {}", self.names[v], self.names[v]); body.push(L(self.put(&y), S::Set(To::V(v), E::V(v)))) } else { body.push(L(self.put(&x), S::Set(To::V(v), E::K(n(v as f64))))) } }
        body.extend(self.list(0));
        self.put("end");
        F { names: self.names.clone(), body }
    }
}
type Cells = BTreeMap<At, (Out, Option<At>)>;
enum Exit { Leave, Give(Out), Stop, Fail(u32, String), TooLong }
struct Direct<'p> { funcs: &'p [F], cells: Cells, seen: Seen, asked: usize, work: usize, line: u32 }
type Go<T> = Result<T, Exit>;
fn trouble(v: &Out) -> Option<String> { match v { Out::Problem(t) => Some(values::sentence(t)), _ => None } }
fn calls(e: &E) -> bool { match e { E::Call(..) => true, E::Bin(_, a, b) | E::Else(a, b) => calls(a) || calls(b), E::Not(a) => calls(a), E::If(a, b, c) => calls(a) || calls(b) || calls(c), _ => false } }
fn asked(i: usize) -> Out { [t("x"), t("2"), Out::Blank, t("yes"), t("0"), t("17")][i % 6].clone() }
struct Frame { vars: Vec<Out>, message: String }

impl Direct<'_> {
    fn get(&self, at: At) -> Out {
        match self.cells.get(&at) { None => Out::Blank, Some((_, Some(of))) => match values::number(view(&self.cells.get(of).map_or(Out::Blank, |c| c.0.clone()))) { Out::Number(n) => Out::Number(n * 2.0), v => v }, Some((v, _)) => v.clone() }
    }
    fn put(&mut self, at: At, v: Out) { if v == Out::Blank { self.cells.remove(&at); } else { self.cells.insert(at, (v, None)); } }
    fn sound(&self, v: Out) -> Go<Out> { match trouble(&v) { Some(s) => Err(Exit::Fail(self.line, s)), None => Ok(v) } }
    fn whole(&mut self, e: &E, f: &Frame) -> Go<Out> { let v = self.e(e, f)?; self.sound(v) }
    fn call(&mut self, func: usize, args: &[E], f: &Frame) -> Go<Out> {
        let args = args.iter().map(|a| self.whole(a, f)).collect::<Go<Vec<_>>>()?;
        let line = self.line;
        let p = &self.funcs[func];
        let mut vars = vec![Out::Blank; p.names.len()];
        vars[..args.len()].clone_from_slice(&args);
        let r = self.block(&p.body, &mut Frame { vars, message: String::new() });
        self.line = line;
        match r { Ok(()) => Ok(Out::Blank), Err(Exit::Give(v)) => Ok(v), Err(x) => Err(x) }
    }
    fn caught<T>(&mut self, r: Go<T>, before: Cells) -> Go<Result<T, String>> { match r { Err(Exit::Fail(_, s)) => { self.cells = before; Ok(Err(s)) } Err(x) => Err(x), Ok(v) => Ok(Ok(v)) } }
    fn e(&mut self, e: &E, f: &Frame) -> Go<Out> {
        self.work += 1;
        Ok(match e {
            E::K(v) => v.clone(), E::V(v) => f.vars[*v].clone(), E::Cell(at) => self.get(*at), E::Message => t(&f.message),
            E::Field(v, col) => { let Out::Number(row) = f.vars[*v] else { panic!() }; self.get(At { sheet: 0, row: row as u32, col: *col }) }
            E::Not(a) => { let v = self.e(a, f)?; match values::compare(How::Same, view(&v), V::YesNo(true), "en-US") { Out::YesNo(b) => Out::YesNo(!b), v => v } }
            E::Bin(op @ ("and" | "or"), a, b) => {
                let v = values::yes_no(view(&self.e(a, f)?));
                let v = if calls(b) { self.sound(v)? } else { v };
                match v { Out::YesNo(x) if x == (*op == "and") => { let v = values::yes_no(view(&self.e(b, f)?)); if calls(b) { self.sound(v)? } else { v } } v => v }
            }
            E::If(a, b, c) => {
                let v = values::yes_no(view(&self.e(a, f)?));
                let call = calls(b) || calls(c);
                let v = if call { self.sound(v)? } else { v };
                let Out::YesNo(yes) = v else { return Ok(v) };
                let v = self.e(if yes { b } else { c }, f)?;
                if call { self.sound(v)? } else { v }
            }
            E::Else(a, b) => {
                if !calls(a) && !calls(b) { let v = self.e(a, f)?; return if trouble(&v).is_some() { self.e(b, f) } else { Ok(v) } }
                let before = self.cells.clone();
                let r = self.whole(a, f);
                match self.caught(r, before)? { Ok(v) => v, Err(_) => self.whole(b, f)? }
            }
            E::Bin(op, a, b) => {
                let (a, b) = (self.e(a, f)?, self.e(b, f)?);
                let how = match *op { "=" => How::Same, "<>" => How::Differs, "<" => How::Less, ">" => How::More, ">=" => How::AtLeast, _ => How::Contains };
                if how != How::Contains { return Ok(values::compare(how, view(&a), view(&b), "en-US")) }
                if *op == "&" { return Ok(values::join(view(&a), view(&b), "en-US")) }
                let bad = |code| Out::Problem(Trouble { code, parts: vec![], from: None });
                use gridlet_core::c1::ProblemCode::{Div0, Number};
                match (values::number(view(&a)), values::number(view(&b))) {
                    (Out::Number(_), Out::Number(0.0)) if *op == "/" => bad(Div0),
                    (Out::Number(x), Out::Number(y)) => { let v = match *op { "+" => x + y, "-" => x - y, "*" => x * y, _ => x / y }; if v.is_finite() { Out::Number(v + 0.0) } else { bad(Number) } }
                    (Out::Number(_), v) | (v, _) => v,
                }
            }
            E::Call(func, args) => self.call(*func, args, f)?,
        })
    }
    fn block(&mut self, b: &[L], f: &mut Frame) -> Go<()> { for s in b { self.stmt(s, f)? } Ok(()) }
    fn assign(&mut self, to: &To, v: Out, f: &mut Frame) {
        match to { To::V(i) => f.vars[*i] = v, To::Cell(at) => self.put(*at, v), To::Field(i, col) => { let Out::Number(row) = f.vars[*i] else { panic!() }; self.put(At { sheet: 0, row: row as u32, col: *col }, v) } }
    }
    fn say(&mut self, what: &str, e: &E, f: &Frame) -> Go<()> {
        let v = values::text(view(&self.e(e, f)?), "en-US"); let Out::Text(s) = self.sound(v)? else { panic!() }; self.seen.push(format!("{what} {s}"));
        // Only the last hundred notices are kept for someone to look at.
        if self.seen.iter().rev().take_while(|s| s.starts_with("note")).count() > 100 { Err(Exit::TooLong) } else { Ok(()) }
    }
    fn stmt(&mut self, L(line, s): &L, f: &mut Frame) -> Go<()> {
        self.line = *line;
        self.work += 1;
        if self.work > 30_000 { return Err(Exit::TooLong) }
        match s {
            S::Set(to, e) => { let v = self.whole(e, f)?; self.assign(to, v, f) }
            S::Ask(to) => { self.seen.push("ask ? Text".into()); self.asked += 1; let v = asked(self.asked - 1); self.assign(to, v, f) }
            S::Tell(e) => self.say("tell", e, f)?,
            S::Note(e) => self.say("note", e, f)?,
            S::Wait => self.seen.push("wait 1".into()),
            S::If(e, a, b) => { let v = values::yes_no(view(&self.e(e, f)?)); let Out::YesNo(yes) = self.sound(v)? else { panic!() }; self.block(if yes { a } else { b }, f)? }
            S::Leave => return Err(Exit::Leave),
            S::Stop => return Err(Exit::Stop),
            S::Give(e) => { let v = self.whole(e, f)?; return Err(Exit::Give(v)) }
            S::Do(func, args) => { self.call(*func, args, f)?; }
            S::Try(a, b) => {
                let before = self.cells.clone();
                let r = self.block(a, f);
                if let Err(s) = self.caught(r, before)? { let outer = std::mem::replace(&mut f.message, s); let r = self.block(b, f); f.message = outer; r? }
            }
            S::Repeat(v, over, b) => {
                let items: Vec<Option<Out>> = match over {
                    Over::Times(n) => vec![None; *n],
                    Over::While(_, n) => (0..*n).map(|i| Some(Out::Number(i as f64 + 1.0))).collect(),
                    Over::List(l) => l.iter().map(|e| self.whole(e, f).map(Some)).collect::<Go<_>>()?,
                    Over::Range(a, b) => (a.row.min(b.row)..=a.row.max(b.row)).flat_map(|row| (a.col.min(b.col)..=a.col.max(b.col)).map(move |col| At { row, col, sheet: a.sheet })).map(|at| Some(self.get(at))).collect(),
                    Over::Rows => (1..6).map(|r| Some(Out::Number(r as f64))).collect(),
                };
                if let Over::While(v, _) = over { f.vars[*v] = Out::Number(0.0) }
                for i in items {
                    self.work += 1;
                    if let Some(i) = i { f.vars[*v] = i }
                    match self.block(b, f) { Err(Exit::Leave) => break, r => r? }
                }
            }
        }
        Ok(())
    }
}

fn random_programs(seed: u64, count: usize) -> (usize, usize) {
    let mut r = Rng(seed);
    let (mut done, mut stops, mut failed, mut pauses) = (0, 0, 0, 0);
    let mut b = Bench::new();
    b.book.twice.insert(cell("e3"), cell("e4"));
    b.book.set("Stall!d4", Out::Problem(Trouble { code: gridlet_core::c1::ProblemCode::None, parts: vec!["it".into()], from: None }));
    let start = b.book.all();
    while done < count {
        let mut w = Writer { r: &mut r, text: String::new(), line: 0, names: vec![], rows: vec![], plain: vec![], function: false, message: false, loops: 0, calls: 0 };
        let mut funcs = vec![w.func("to f0(d, x)", true), w.func("to f1(d, x)", true)];
        funcs.push(w.func("on open", false));
        let text = w.text;
        let mut d = Direct { funcs: &funcs, cells: start.clone(), seen: vec![], asked: 0, work: 0, line: 0 };
        let end = d.block(&funcs[2].body, &mut Frame { vars: vec![Out::Blank; funcs[2].names.len()], message: String::new() });
        if let Err(Exit::TooLong) = end { continue }
        let l = b.load(&text);
        let mut turns = 0;
        for slice in [script::FUEL, 1 + r.below(6) as i32] {
            b.slice = slice;
            let mut i = 0;
            let (seen, got) = b.drive(&l, None, || { i += 1; asked(i - 1) }, None);
            assert_eq!(seen, d.seen, "seed {seed}\n{text}");
            match (&end, &got) {
                (Err(Exit::Fail(line, s)), Want::Failed { line: l, sentence, .. }) => { assert_eq!((line, s), (l, sentence), "seed {seed}\n{text}"); assert_eq!(b.book.all(), start, "seed {seed}\n{text}"); failed += 1; }
                (Ok(()) | Err(Exit::Stop), Want::Kept { .. }) => assert_eq!(b.book.all(), d.cells, "seed {seed}\n{text}"),
                (_, got) => panic!("{got:?} seed {seed}\n{text}"),
            }
            turns = seen.len();
            reset(&mut b.book, &start);
        }
        pauses += turns;
        // Stop at some pause.
        let stop = r.below(turns + 1);
        let mut i = 0;
        if let (_, Want::Stopped) = b.drive(&l, None, || { i += 1; asked(i - 1) }, Some(stop)) { stops += 1; assert_eq!(b.book.all(), start, "stop at {stop}, seed {seed}\n{text}"); assert!(b.book.olds.is_empty()) }
        reset(&mut b.book, &start);
        done += 1;
    }
    println!("seed {seed}: {done} programs, {pauses} pauses, {} failed, {stops} stopped", failed / 2);
    (failed, stops)
}
fn reset(book: &mut Pretend, start: &Cells) {
    book.olds.clear();
    book.twice.clear();
    for s in 0..2 { for c in 0..COLS { let col = book.sheets[s].cells[c as usize]; book.st().clear(col, 0, 60) } }
    for (at, (v, twice)) in start { book.st().set(book.sheets[at.sheet as usize].cells[at.col as usize], at.row, v); if let Some(of) = twice { book.twice.insert(*at, *of); } }
}
#[test]
fn random_programs_one() { let (failed, stops) = random_programs(20261229, 400); assert!(failed > 40 && stops > 100) }
#[test]
fn random_programs_two() { random_programs(77, 400); }
#[test]
fn random_programs_three() { random_programs(std::env::var("SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(31337), 400); }

#[test]
fn random_text_never_crashes() {
    let mut r = Rng(4242);
    let book = Pretend::new();
    let words = ["on", "open", "to", "f", "(", ")", "end", "end", "end", "\n", "\n", "\n", "\n", "\n", "set", "x", "to", "5", "if", "then", "else", "repeat", "times", "while", "for", "each", "in", "row", "Orders", ".", ".price", "try", "otherwise", "\"a\"", "\"", "ask", "into", "as", "number",
        "from", "list(", ",", "tell", "quietly", "wait", "seconds", "give", "stop", "repeating", "do", "f(", "x)", "b2", ":", "b2:c3", "+", "is", "not", "and", "#", "#REF!", "[", "]", "'", "é", "😀", "“", "%", "sum(", "problem.message", "on click of [a]", "\r", "dialog", "$", "99e999", "!", "\u{2028}", "add"];
    let (mut fine, mut wrong) = (0, 0);
    for i in 0..30_000 {
        let mut s = String::from(if i % 3 == 0 { "" } else { "to f(x)\nend\non open\n" });
        for _ in 0..r.below(30) { let w = words[r.below(words.len())]; write!(s, "{w}{}", if r.one_in(6) { "" } else { " " }).unwrap() }
        if i % 2 == 0 { s += "\nend" }
        match script::compile(&s, &book) {
            Ok(p) => { fine += 1; if let Err(e) = wasmparser::validate(&p.bytes) { panic!("{e}\n{s}") } }
            Err(m) => { wrong += 1; assert!(!m.is_empty() && m.iter().all(|m| m.line > 0 && !m.sentence.is_empty()), "{m:?}\n{s}") }
        }
    }
    println!("{fine} compiled, {wrong} had mistakes");
    assert!(fine > 500);
    for s in ["if yes then\n".repeat(5000), "repeat 2 times\n".repeat(60) + "tell 1\n" + &"end\n".repeat(60), "tell ".to_string() + &"(".repeat(9000), "tell 1".to_string() + &" + 1".repeat(1900), "set x to 1\n".repeat(30_000),
        "tell 1".to_string() + &" otherwise 1".repeat(600), "else\n".repeat(5000), "try\notherwise\n".repeat(70)] {
        if let Ok(p) = script::compile(&format!("on open\n{s}\nend"), &book) { wasmparser::validate(&p.bytes).unwrap(); }
    }
}

#[test]
fn speed_in_the_test_runner() {
    let mut b = Bench::new();
    let start = Instant::now();
    assert_eq!(b.says("set n to 0\nrepeat 200000 times\nset n to n + 1\nend\ntell n"), ["200000"]);
    println!("200,000 loop turns in {:?} in wasmi, unoptimised", start.elapsed());
}
