//! An engine whose compiled code runs in wasmi, on the store's own memory. Nothing else works formulas out.
use gridlet_core::c1::*;
use gridlet_core::codegen::HELPERS;
use gridlet_core::engine::{library, Machine};
use serde_json::{json, Value as Json};
use gridlet_core::script::{help, HELP, HELPS};
use std::cell::Cell;
use wasmi::*;

pub struct Wasmi { ctx: Store<()>, linker: Linker<()>, fuel: Global, kernels: Vec<Option<TypedFunc<(i32, i32), i32>>>, pub now: f64, /** The clock runs from here, if it runs. */ pub since: Option<std::time::Instant>, pub calls: u64 }
const SIZE: usize = 64 << 20;

thread_local!(static CALLER: Cell<*mut Caller<'static, ()>> = const { Cell::new(std::ptr::null_mut()) });
/// The runner's store, or while a script's code waits for its helper, what stands for it.
macro_rules! ctx { ($s:ident, $c:ident => $e:expr) => { match unsafe { CALLER.get().as_mut() } { Some($c) => $e, None => { let $c = &mut $s.ctx; $e } } } }

impl Wasmi {
    fn new() -> Wasmi {
        let engine = Engine::default();
        let mut ctx = Store::new(&engine, ());
        let fuel = Global::new(&mut ctx, Val::I32(0), Mutability::Var);
        Wasmi { linker: Linker::new(&engine), ctx, fuel, kernels: vec![], now: 46_384.5, since: None, calls: 0 }
    }
    fn lend(&mut self, base: *mut u8) {
        // The runner clears what it is lent, so what is there already is put back.
        // SAFETY: the store keeps this memory in place for as long as the engine lives, and the runner goes with it.
        let begun = unsafe { std::slice::from_raw_parts(base, 1 << 20) }.to_vec();
        let memory = Memory::new_static(&mut self.ctx, MemoryType::new((SIZE >> 16) as u32, None), unsafe { std::slice::from_raw_parts_mut(base, SIZE) }).unwrap();
        unsafe { base.copy_from_nonoverlapping(begun.as_ptr(), begun.len()) };
        let table = Table::new(&mut self.ctx, TableType::new(RefType::Func, HELP + HELPS, None), Ref::Func(Nullable::Null)).unwrap();
        for place in 0..HELPERS + 7 {
            let f = Func::wrap(&mut self.ctx, move |args: i32, count: i32, answer: i32| library(place, args as u32, count as u32, answer as u32));
            table.set(&mut self.ctx, place as u64, Ref::Func(Nullable::Val(f))).unwrap();
        }
        for place in HELP..HELP + HELPS {
            let f = Func::wrap(&mut self.ctx, move |mut caller: Caller<()>, args: i32, count: i32, out: i32| {
                // SAFETY: only used until `help` returns.
                let before = CALLER.replace((&mut caller as *mut Caller<()>).cast());
                help(place, args as u32, count as u32, out as u32);
                CALLER.set(before);
            });
            table.set(&mut self.ctx, place as u64, Ref::Func(Nullable::Val(f))).unwrap();
        }
        for (name, e) in [("memory", Extern::Memory(memory)), ("lib", Extern::Table(table)), ("fuel", Extern::Global(self.fuel))] { self.linker.define("g", name, e).unwrap(); }
    }
}
impl Machine for Wasmi {
    fn compile(&mut self, bytes: &[u8], count: u32) -> Option<u32> {
        wasmparser::validate(bytes).expect("a valid module");
        let module = Module::new(self.linker.engine(), bytes).ok()?;
        let i = ctx!(self, c => self.linker.instantiate_and_start(c, &module)).ok()?;
        let first = self.kernels.len() as u32;
        for k in 0..count { self.kernels.push(Some(ctx!(self, c => i.get_typed_func(c, &format!("k{k}"))).ok()?)) }
        Some(first)
    }
    fn release(&mut self, first: u32, count: u32) { for k in first..first + count { self.kernels[k as usize] = None } }
    fn call(&mut self, kernel: u32, frame: u32, rows: u32) -> bool {
        self.calls += 1;
        let k = self.kernels[kernel as usize].expect("a kernel that is still there");
        ctx!(self, c => k.call(c, (frame as i32, rows as i32))).expect("no trap") == 0
    }
    fn refuel(&mut self) { self.set_fuel(i32::MAX) }
    fn script(&mut self, function: u32, frame: u32, base: u32, fuel: i32) -> i32 {
        self.set_fuel(fuel);
        let k = self.kernels[function as usize].expect("a script that is still there");
        k.call(&mut self.ctx, (frame as i32, base as i32)).expect("no trap")
    }
    fn fuel(&mut self) -> i32 { let g = self.fuel; match ctx!(self, c => g.get(c)) { Val::I32(n) => n, _ => 0 } }
    fn set_fuel(&mut self, n: i32) { let g = self.fuel; ctx!(self, c => g.set(c, Val::I32(n))).unwrap() }
    fn now(&self) -> f64 { self.now + self.since.map_or(0.0, |s| s.elapsed().as_secs_f64() / 86_400.0) }
    fn seed(&self) -> u32 { 7 }
}

pub struct T { pub e: Box<gridlet_core::engine::Engine<Wasmi>>, n: u32, pub news: Vec<Reply> }
impl T {
    pub fn new() -> T { T::with(json!({})) }
    /// A book with one sheet, `s1`, called Shop, holding `more`.
    pub fn with(more: Json) -> T { T::open(book(more)) }
    pub fn open(book: Json) -> T {
        let mut e = Box::new(gridlet_core::engine::Engine::new(Wasmi::new()));
        let base = e.store().whole().0;
        e.machine.lend(base);
        let mut t = T { e, n: 0, news: vec![] };
        t.ask(json!({"ask": "load", "book": book, "journal": [], "trusted": true}));
        t
    }
    /// Asks, works until there is nothing left to do, and gives the answer to this request.
    pub fn say(&mut self, request: Json) -> Reply {
        self.n += 1;
        let n = self.n;
        self.e.ask(json!({"n": n, "request": request}).to_string().as_bytes());
        while self.e.more() {}
        let mut mine = None;
        for (a, _) in self.e.answers() {
            if a.n == Some(n) { assert!(mine.is_none(), "one answer each"); mine = Some(a.reply) } else { assert_eq!(a.n, None); self.news.push(a.reply) }
        }
        mine.unwrap_or_else(|| panic!("no answer to {request}"))
    }
    /// The same, for a request that must succeed.
    pub fn ask(&mut self, request: Json) -> Json {
        let r = serde_json::to_value(self.say(request.clone())).unwrap();
        assert_eq!(r["say"], "done", "{request} gave {r}");
        r
    }
    pub fn typed(&mut self, at: &str, text: &str) -> Json { let (row, col) = at_of(at); self.ask(json!({"ask": "type", "at": {"sheet": "s1", "row": row, "col": col}, "text": text})) }
    pub fn apply(&mut self, ops: Json) -> Json {
        let id = format!("t{}", self.n);
        self.ask(json!({"ask": "apply", "tx": {"id": id, "by": "user", "label": "x", "ops": ops, "now": 46384.5, "seed": 1}}))
    }
    pub fn rule(&mut self, col: &str, text: &str) { let c = at_of(&format!("{col}1")).1; self.apply(json!([{"op": "rule", "sheet": "s1", "column": c, "src": {"text": text, "dialect": "patter"}}])); }
    pub fn value(&mut self, at: &str) -> Json { let (row, col) = at_of(at); self.read(json!({"sheet": "s1", "row": row, "col": col, "rows": 1, "cols": 1}))[0][0].clone() }
    pub fn read(&mut self, at: Json) -> Json { self.ask(json!({"ask": "read", "at": at}))["values"].clone() }
    /// What a cell holds, in short: `3`, `"x"`, `true`, `!loop A1, B1`.
    pub fn show(&mut self, at: &str) -> String { let v = self.value(at); short(&v) }
}
pub fn short(v: &Json) -> String {
    match v["t"].as_str().unwrap() {
        "blank" => "".into(),
        "problem" => format!("!{} {}", v["code"].as_str().unwrap(), v["parts"][0].as_str().unwrap_or("")).trim_end().into(),
        "date" => format!("d{}", v["v"]),
        "list" => format!("[{}]", v["v"].as_array().unwrap().iter().map(short).collect::<Vec<_>>().join(" ")),
        _ => v["v"].to_string().trim_end_matches(".0").into(),
    }
}
/// `B3` to row 2, column 1.
pub fn at_of(at: &str) -> (u32, u32) {
    let split = at.find(|c: char| c.is_ascii_digit()).unwrap();
    (at[split..].parse::<u32>().unwrap() - 1, at[..split].bytes().fold(0, |n, b| n * 26 + (b - b'A') as u32 + 1) - 1)
}
pub fn book(more: Json) -> Json {
    let mut s = json!({"id": "s1", "name": "Shop", "rowOrder": [{"from": 0, "count": 1048576}], "colOrder": [{"from": 0, "count": 16384}], "nextRow": 1048576, "nextCol": 16384,
        "headings": 0, "frozenRows": 0, "frozenCols": 0, "columns": [], "rows": [], "hidden": [], "cells": [], "whens": [], "buttons": []});
    for (k, v) in more.as_object().unwrap() { s[k] = v.clone() }
    json!({"gridlet": "0.1", "name": "Test", "region": "en-US", "sheets": [s], "names": [], "looks": [], "scripts": []})
}
