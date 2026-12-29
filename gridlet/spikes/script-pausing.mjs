// Spike 3: how should a compiled script pause (ask, call, wait, out of fuel) and resume? SPEC Q5.
// Rivals: (1) state machine with locals saved in linear memory, hand-written as a compiler would emit it, in two styles:
// "naive" (every local lives in memory, br_table-style dispatch) and "tuned" (Wasm locals, saved only when pausing);
// (2) JS Promise Integration (JSPI); (3) a small register bytecode interpreter in JavaScript, as a yardstick.
// The script:   to line(i): v = price*qty*rate; if i == at: ask (pause 2, nested); if v > 100: v = v*0.9; out = v; give v
//               main: ask rate (pause 1); for every row add line(i) to total
// Run: ASC=/path/to/node_modules/assemblyscript/dist/asc.js node spikes/script-pausing.mjs   (needs Playwright + Chromium)
// JSPI status elsewhere: https://api.webstatus.dev/v1/features/wasm-jspi (Chrome/Edge 137, Firefox 153, Safari 27)
//   https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/153  https://webkit.org/blog/18325/webkit-features-for-safari-27-0/
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
const asc = (await import(process.env.ASC ? pathToFileURL(process.env.ASC) : 'assemblyscript/asc')).default;
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require(execSync('npm root -g').toString().trim() + '/playwright'); }

const COMMON = `@inline const PRICE: usize = 65536; @inline const QTY: usize = 1048576; @inline const OUT: usize = 2097152; @inline const STACK: usize = 3145728;
let fuel: i32 = 0x7fffffff; let slice: i32 = 0x7fffffff; export function setSlice(n: i32): void { slice = n; fuel = n }
@inline function cell(base: usize, i: i32): usize { return base + (<usize>i << 3) }\n`;

// Direct code: what the compiler would emit if nothing had to be saved. JSPI and fuel traps run this unchanged.
function direct(fuel, extras) {
  const F = fuel ? 'if (--fuel < 0) { outOfFuel(); fuel = slice }' : '';
  return `@external("e","ask") declare function ask(q: i32): f64;
@external("e","out_of_fuel") declare function outOfFuel(): void;
` + COMMON + `
function line(i: i32, rate: f64, at: i32): f64 {
  let v = load<f64>(cell(PRICE, i)) * load<f64>(cell(QTY, i)) * rate;
  if (i == at) v += ask(2);
  if (v > 100.0) v *= 0.9;
  store<f64>(cell(OUT, i), v); return v }
export function main(ask0: i32, at: i32, n: i32): f64 {
  const rate = ask0 ? ask(1) : 1.25; let total = 0.0;
  for (let i = 0; i < n; i++) { total += line(i, rate, at); ${F} }
  return total }
` + (!extras ? '' : `
function down(d: i32, k: i32): f64 {
  if (d == 0) { let x = 0.0; for (let j = 0; j < k; j++) { x += ask(3); ${F} } return x }
  ${F}
  return down(d - 1, k) + 1.0 }
export function pauser(depth: i32, k: i32): f64 { return down(depth, k) }
export function spin(): f64 { let x = 0.0; while (true) { x += 1.0; ${F} } return x }`);
}

// State machines. Status: 0 done, 1 ask, 2 out of fuel. A frame starts with its resume state.
const SMHEAD = COMMON + `let ret: f64 = 0; let answer: f64 = 0; let q: i32 = 0; let root: i32 = 0;
export function getRet(): f64 { return ret } export function getQ(): i32 { return q } export function setAnswer(a: f64): void { answer = a }\n`;
function naive(fuel, extras) {
  const F = fuel ? 'if (--fuel < 0) { fuel = slice; return 2 }' : '';
  return SMHEAD + `
// line frame: 0 state, 8 i, 16 rate, 24 at, 32 v
function line(f: usize): i32 { while (true) { switch (load<i32>(f)) {
  case 0: { const i = load<i32>(f, 8); store<f64>(f, load<f64>(cell(PRICE, i)) * load<f64>(cell(QTY, i)) * load<f64>(f, 16), 32);
    if (i == load<i32>(f, 24)) { store<i32>(f, 1); q = 2; return 1 } store<i32>(f, 2); break }
  case 1: { store<f64>(f, load<f64>(f, 32) + answer, 32); store<i32>(f, 2); break }
  case 2: { let v = load<f64>(f, 32); if (v > 100.0) { v *= 0.9; store<f64>(f, v, 32) }
    store<f64>(cell(OUT, load<i32>(f, 8)), v); ret = v; return 0 }
  default: unreachable(); } } return 0 }
// main frame: 0 state, 8 ask0, 12 at, 16 n, 24 rate, 32 total, 40 i; callee frame at +48
function main(f: usize): i32 { while (true) { switch (load<i32>(f)) {
  case 0: { if (load<i32>(f, 8)) { store<i32>(f, 1); q = 1; return 1 } store<f64>(f, 1.25, 24); store<i32>(f, 2); break }
  case 1: { store<f64>(f, answer, 24); store<i32>(f, 2); break }
  case 2: { store<f64>(f, 0.0, 32); store<i32>(f, 0, 40); store<i32>(f, 3); break }
  case 3: { if (load<i32>(f, 40) >= load<i32>(f, 16)) { ret = load<f64>(f, 32); return 0 }
    const c = f + 48; store<i32>(c, 0); store<i32>(c, load<i32>(f, 40), 8); store<f64>(c, load<f64>(f, 24), 16); store<i32>(c, load<i32>(f, 12), 24);
    store<i32>(f, 4); break }
  case 4: { const s = line(f + 48); if (s) return s;
    store<f64>(f, load<f64>(f, 32) + ret, 32); store<i32>(f, load<i32>(f, 40) + 1, 40); store<i32>(f, 3); ${F} break }
  default: unreachable(); } } return 0 }
export function init(ask0: i32, at: i32, n: i32): void { root = 0; store<i32>(STACK, 0); store<i32>(STACK, ask0, 8); store<i32>(STACK, at, 12); store<i32>(STACK, n, 16) }
` + (!extras ? 'export function step(): i32 { return main(STACK) }' : `
// down frame: 0 state, 8 d, 16 k, 24 j, 32 x; callee frame at +40
function down(f: usize): i32 { while (true) { switch (load<i32>(f)) {
  case 0: { if (load<i32>(f, 8) == 0) { store<f64>(f, 0.0, 32); store<i32>(f, 0, 24); store<i32>(f, 1); break }
    const c = f + 40; store<i32>(c, 0); store<i32>(c, load<i32>(f, 8) - 1, 8); store<i32>(c, load<i32>(f, 16), 16); store<i32>(f, 3); ${F} break }
  case 1: { if (load<i32>(f, 24) >= load<i32>(f, 16)) { ret = load<f64>(f, 32); return 0 } store<i32>(f, 2); q = 3; return 1 }
  case 2: { store<f64>(f, load<f64>(f, 32) + answer, 32); store<i32>(f, load<i32>(f, 24) + 1, 24); store<i32>(f, 1); ${F} break }
  case 3: { const s = down(f + 40); if (s) return s; ret += 1.0; return 0 }
  default: unreachable(); } } return 0 }
function spin(f: usize): i32 { while (true) { store<f64>(f, load<f64>(f, 8) + 1.0, 8); ${F} } return 0 }
export function initPauser(d: i32, k: i32): void { root = 1; store<i32>(STACK, 0); store<i32>(STACK, d, 8); store<i32>(STACK, k, 16) }
export function initSpin(): void { root = 2; store<f64>(STACK, 0.0, 8) }
export function step(): i32 { return root == 0 ? main(STACK) : root == 1 ? down(STACK) : spin(STACK) }`);
}
function tuned(fuel) {
  return SMHEAD + `
// Only pausing paths touch memory. A callee's state is 0 unless it paused; its parameters are passed again on resume.
function line(f: usize, i: i32, rate: f64, at: i32): i32 {
  let v: f64;
  if (load<i32>(f) == 0) { v = load<f64>(cell(PRICE, i)) * load<f64>(cell(QTY, i)) * rate;
    if (i == at) { store<f64>(f, v, 8); store<i32>(f, 1); q = 2; return 1 } }
  else { v = load<f64>(f, 8) + answer; store<i32>(f, 0) }
  if (v > 100.0) v *= 0.9;
  store<f64>(cell(OUT, i), v); ret = v; return 0 }
let ask0: i32 = 0; let at: i32 = 0; let n: i32 = 0;
export function init(a: i32, b: i32, c: i32): void { ask0 = a; at = b; n = c; store<i32>(STACK, 0) }
export function step(): i32 {
  const f = STACK, c = STACK + 48, state = load<i32>(f);
  let rate = 0.0, total = 0.0, i = 0;
  if (state == 0) { store<i32>(c, 0); if (ask0) { store<i32>(f, 1); q = 1; return 1 } rate = 1.25 }
  else if (state == 1) rate = answer;
  else { rate = load<f64>(f, 24); total = load<f64>(f, 32); i = load<i32>(f, 40) }
  while (i < n) {
    const s = line(c, i, rate, at);
    if (s) { store<i32>(f, 2); store<f64>(f, rate, 24); store<f64>(f, total, 32); store<i32>(f, i, 40); return s }
    total += ret; i++;
    ${fuel ? 'if (--fuel < 0) { fuel = slice; store<i32>(f, 2); store<f64>(f, rate, 24); store<f64>(f, total, 32); store<i32>(f, i, 40); return 2 }' : ''}
  }
  ret = total; return 0 }`;
}
async function compile(src) {
  let bin; const { error, stderr } = await asc.main(['m.ts', '-o', 'm.wasm', '-O3', '--runtime', 'stub', '--importMemory', '--initialMemory', '64', '--noAssert', '--enable', 'mutable-globals'],
    { readFile: n => (n === 'm.ts' ? src : null), writeFile: (n, d) => { if (n === 'm.wasm') bin = d; }, listFiles: () => [] });
  if (error) throw new Error(stderr.toString()); return [...bin];
}
const mods = {};
for (const [name, gen] of [['direct', direct], ['naive', naive], ['tuned', tuned]]) for (const fuel of [false, true]) {
  mods[name + (fuel ? '+fuel' : '')] = await compile(gen(fuel, false)); // script only: used for timing and size
  if (name !== 'tuned') mods[name + (fuel ? '+fuel' : '') + '/x'] = await compile(gen(fuel, true)); // plus pause and runaway tests
}

async function bench(mods) {
  const N = 100000, mem = new WebAssembly.Memory({ initial: 64 }), PRICE = 65536, QTY = 1048576, OUT = 2097152, STACK = 3145728;
  const price = new Float64Array(mem.buffer, PRICE, N), qty = new Float64Array(mem.buffer, QTY, N), out = new Float64Array(mem.buffer, OUT, N);
  { let s = 1; const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647; for (let i = 0; i < N; i++) { price[i] = rnd() * 40; qty[i] = Math.floor(rnd() * 10); } }
  const answers = q => (q === 1 ? 1.5 : q === 2 ? 1000 : 1);
  const AT = 50000, PLAIN = { ask0: 0, at: -1 }, PAUSING = { ask0: 1, at: AT }, BIG = 0x7fffffff, SLICE = 10000;
  const reference = ({ ask0, at }) => { const rate = ask0 ? answers(1) : 1.25, col = new Float64Array(N); let total = 0;
    for (let i = 0; i < N; i++) { let v = price[i] * qty[i] * rate; if (i === at) v += answers(2); if (v > 100) v *= 0.9; col[i] = v; total += v; } return { total, col }; };
  const refs = new Map([[PLAIN, reference(PLAIN)], [PAUSING, reference(PAUSING)]]);
  const check = (what, p, total) => { const r = refs.get(p); if (total !== r.total) throw new Error(`${what}: total ${total} != ${r.total}`); for (let i = 0; i < N; i++) if (out[i] !== r.col[i]) throw new Error(`${what}: row ${i} differs`); };
  const assert = (c, m) => { if (!c) throw new Error(m); };

  // A macrotask yield: a Stop click (or a worker message) can get in. A resolved promise would not let it.
  const ch = new MessageChannel(), waiting = []; ch.port1.onmessage = () => waiting.shift()();
  const macro = () => new Promise(r => { waiting.push(r); ch.port2.postMessage(0); });

  const inst = (name, imports) => new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(mods[name])), { env: { memory: mem, abort() {} }, e: imports }).exports;

  // ---- interpreter ----
  const [CONST, MOV, LOADP, LOADQ, STOREO, ADD, SUB, MUL, JMP, JZ, JNE, JLE, JGE, ASK, CALL, RET, FUEL] = Array.from({ length: 17 }, (_, i) => i);
  function assemble(fuel) {
    const code = [], consts = [], labels = {}, fix = [];
    const e = (op, a = 0, b = 0, c = 0) => { if (op === FUEL && !fuel) return; if (op === CONST) { consts.push(b); b = consts.length - 1; } for (const [k, v] of [[1, a], [2, b], [3, c]]) if (typeof v === 'string') fix.push([code.length + k, v]); code.push(op, a, b, c); };
    const L = n => (labels[n] = code.length);
    L('main'); e(JZ, 0, 'm1'); e(ASK, 3, 1); e(JMP, 'm2'); L('m1'); e(CONST, 3, 1.25); L('m2'); e(CONST, 4, 0); e(CONST, 5, 0);
    L('mloop'); e(JGE, 5, 2, 'mend'); e(MOV, 8, 5); e(MOV, 9, 3); e(MOV, 10, 1); e(CALL, 'line', 6, 8); e(ADD, 4, 4, 6); e(CONST, 7, 1); e(ADD, 5, 5, 7); e(FUEL); e(JMP, 'mloop'); L('mend'); e(RET, 4);
    L('line'); e(LOADP, 3, 0); e(LOADQ, 4, 0); e(MUL, 3, 3, 4); e(MUL, 3, 3, 1); e(JNE, 0, 2, 'l1'); e(ASK, 4, 2); e(ADD, 3, 3, 4);
    L('l1'); e(CONST, 5, 100); e(JLE, 3, 5, 'l2'); e(CONST, 6, 0.9); e(MUL, 3, 3, 6); L('l2'); e(STOREO, 0, 3); e(RET, 3);
    L('down'); e(CONST, 6, 0); e(CONST, 5, 1); e(JNE, 0, 6, 'rec'); e(CONST, 2, 0); e(CONST, 3, 0);
    L('dloop'); e(JGE, 3, 1, 'dend'); e(ASK, 4, 3); e(ADD, 2, 2, 4); e(ADD, 3, 3, 5); e(FUEL); e(JMP, 'dloop'); L('dend'); e(RET, 2);
    L('rec'); e(SUB, 7, 0, 5); e(MOV, 8, 1); e(FUEL); e(CALL, 'down', 4, 7); e(ADD, 4, 4, 5); e(RET, 4);
    L('spin'); e(CONST, 1, 1); L('sloop'); e(ADD, 0, 0, 1); e(FUEL); e(JMP, 'sloop');
    for (const [p, n] of fix) code[p] = labels[n];
    return { code: Int32Array.from(code), consts: Float64Array.from(consts), labels };
  }
  class VM {
    constructor(prog, entry, args, slice = BIG) { this.p = prog; this.r = new Float64Array(4096); this.r.set(args); this.pc = prog.labels[entry]; this.base = 0; this.calls = []; this.slice = this.fuel = slice; this.q = 0; this.dst = 0; this.result = 0; }
    resume(a) { this.r[this.dst] = a; }
    step() {
      const { code, consts } = this.p, r = this.r, calls = this.calls; let pc = this.pc, b = this.base, fuel = this.fuel;
      for (;;) {
        const op = code[pc], x = code[pc + 1], y = code[pc + 2], z = code[pc + 3]; pc += 4;
        switch (op) {
          case CONST: r[b + x] = consts[y]; break;
          case MOV: r[b + x] = r[b + y]; break;
          case LOADP: r[b + x] = price[r[b + y]]; break;
          case LOADQ: r[b + x] = qty[r[b + y]]; break;
          case STOREO: out[r[b + x]] = r[b + y]; break;
          case ADD: r[b + x] = r[b + y] + r[b + z]; break;
          case SUB: r[b + x] = r[b + y] - r[b + z]; break;
          case MUL: r[b + x] = r[b + y] * r[b + z]; break;
          case JMP: pc = x; break;
          case JZ: if (r[b + x] === 0) pc = y; break;
          case JNE: if (r[b + x] !== r[b + y]) pc = z; break;
          case JLE: if (r[b + x] <= r[b + y]) pc = z; break;
          case JGE: if (r[b + x] >= r[b + y]) pc = z; break;
          case ASK: this.dst = b + x; this.q = y; this.pc = pc; this.base = b; this.fuel = fuel; return 1;
          case CALL: calls.push(pc, b, b + y); pc = x; b += z; break;
          case RET: { const v = r[b + x]; if (!calls.length) { this.result = v; return 0; } const d = calls.pop(); b = calls.pop(); pc = calls.pop(); r[d] = v; break; }
          case FUEL: if (--fuel < 0) { this.fuel = this.slice; this.pc = pc; this.base = b; return 2; } break;
        }
      }
    }
  }

  // ---- drivers ----  Each variant: run(p) for unpaused timing, paused(p) for a run that pauses.
  const V = {};
  const trap = () => { throw new Error('out of fuel'); };
  for (const fuel of [false, true]) {
    const s = fuel ? '+fuel' : '';
    // direct code, ask answered synchronously (only possible in a test): the baseline; with fuel it can only trap, not pause
    const d = inst('direct' + s, { ask: answers, out_of_fuel: trap });
    V['direct' + s] = { run: p => d.main(p.ask0, p.at, N), wasm: mods['direct' + s].length };
    let slice = BIG; const counts = { pauses: 0, yields: 0 };
    const j = inst('direct' + s, { ask: new WebAssembly.Suspending(q => { counts.pauses++; return Promise.resolve(answers(q)); }), out_of_fuel: new WebAssembly.Suspending(() => { counts.yields++; return macro(); }) });
    const jm = WebAssembly.promising(j.main);
    V['jspi' + s] = { counts, run: p => jm(p.ask0, p.at, N), paused: p => jm(p.ask0, p.at, N), slice: n => j.setSlice(n), wasm: mods['direct' + s].length };
    for (const kind of ['naive', 'tuned']) {
      const w = inst(kind + s, {}), c = { pauses: 0, yields: 0 };
      V[`sm ${kind}${s}`] = { counts: c, w, wasm: mods[kind + s].length, slice: n => w.setSlice(n),
        run: p => { w.init(p.ask0, p.at, N); while (w.step()) w.setAnswer(answers(w.getQ())); return w.getRet(); },
        paused: async p => { w.init(p.ask0, p.at, N); let st; while ((st = w.step())) { if (st === 1) { c.pauses++; w.setAnswer(await Promise.resolve(answers(w.getQ()))); } else { c.yields++; await macro(); } } return w.getRet(); } };
    }
    const prog = assemble(fuel), c = { pauses: 0, yields: 0 }; let sl = BIG;
    V['interp' + s] = { counts: c, slice: n => (sl = n), bytecode: prog.code.byteLength + prog.consts.byteLength,
      run: p => { const m = new VM(prog, 'main', [p.ask0, p.at, N], BIG); let st; while ((st = m.step())) m.resume(answers(m.q)); return m.result; },
      paused: async p => { const m = new VM(prog, 'main', [p.ask0, p.at, N], sl); let st; while ((st = m.step())) { if (st === 1) { c.pauses++; m.resume(await Promise.resolve(answers(m.q))); } else { c.yields++; await macro(); } } return m.result; } };
  }

  const med = x => +x.sort((a, b) => a - b)[x.length >> 1].toFixed(3);
  // each sample is `inner` runs, because the page's clock only ticks every 0.1 ms
  const time = async (f, reps = 25, skip = 6, inner = 1) => { const ts = []; for (let i = 0; i < reps; i++) { const t = performance.now(); for (let k = 0; k < inner; k++) { const r = f(); if (r instanceof Promise) await r; } ts.push((performance.now() - t) / inner); } return med(ts.slice(skip)); };
  const result = { identical: {}, runMsNoPauses: {}, withTwoPausesMs: {}, sliced: {}, pauseUs: {}, runaway: {}, cancel: {}, size: {} };

  // ---- identical results, with and without pauses, sliced and not ----
  for (const [name, v] of Object.entries(V)) {
    for (const p of [PLAIN, PAUSING]) { out.fill(0); check(name, p, await v.run(p)); }
    if (!v.paused) continue;
    const slices = name.endsWith('+fuel') ? [BIG, SLICE, 7] : [BIG];
    for (const n of slices) { if (v.slice) v.slice(n); v.counts.pauses = v.counts.yields = 0; out.fill(0); check(`${name} paused slice ${n}`, PAUSING, await v.paused(PAUSING)); assert(v.counts.pauses === 2, `${name}: ${v.counts.pauses} pauses`); }
    result.identical[name] = `ok (2 pauses; ${v.counts.yields} fuel yields at smallest slice)`; if (v.slice) v.slice(BIG);
  }

  // ---- run time ----  two passes, so that no variant gains from its place in the order
  for (let pass = 0; pass < 2; pass++) for (const [name, v] of Object.entries(V)) {
    const inner = name.startsWith('interp') ? 1 : 10, t = f => time(f, 25, 6, inner);
    (result.runMsNoPauses[name] ??= []).push(await t(() => v.run(PLAIN)));
    if (v.paused) (result.withTwoPausesMs[name] ??= []).push(await t(() => v.paused(PAUSING)));
    if (v.paused && name.endsWith('+fuel')) { v.slice(SLICE); (result.sliced[`${name}, yield every ${SLICE} rows`] ??= []).push(await t(() => v.paused(PLAIN))); v.slice(BIG); }
  }

  // ---- cost of one pause and resume, at call depth 1 and 150 ----
  {
    const prog = assemble(false);
    const sm = inst('naive/x', {});
    let answer = () => 1;
    const jp = WebAssembly.promising(inst('direct/x', { ask: new WebAssembly.Suspending(q => answer()), out_of_fuel: trap }).pauser);
    const plain = inst('direct/x', { ask: () => 1, out_of_fuel: trap });
    const drivers = {
      'sm naive': async (d, k, wait) => { sm.initPauser(d, k); while (sm.step()) sm.setAnswer(wait ? await wait(1) : 1); return sm.getRet(); },
      interp: async (d, k, wait) => { const m = new VM(prog, 'down', [d, k]); while (m.step()) m.resume(wait ? await wait(1) : 1); return m.result; },
      jspi: async (d, k, wait) => { answer = wait ? () => wait(1) : () => 1; return jp(d, k); },
    };
    const waits = { 'resumed at once': null, 'after a resolved promise': x => Promise.resolve(x), 'after a macrotask (like a worker message)': x => macro().then(() => x) };
    for (const [wn, wait] of Object.entries(waits)) for (const depth of [1, 150]) {
      const k = wn.startsWith('after a macro') ? 2000 : 20000, row = (result.pauseUs[`${wn}, depth ${depth}`] = {});
      for (const [name, drive] of Object.entries(drivers)) {
        if (name === 'jspi' && !wait) continue; // JSPI does not suspend unless it is given a promise
        assert((await drive(depth, k, wait)) === k + depth, name + ' pauser');
        row[name] = +((await time(() => drive(depth, k, wait), 13, 4)) * 1000 / k).toFixed(3);
      }
    }
    result.pauseUs['(control) direct Wasm, blocking call, no pause'] = +((await time(() => plain.pauser(1, 20000))) * 1000 / 20000).toFixed(4);
  }

  // ---- runaway loops ----
  {
    const run = async (slices) => { let stop = false, n = 0; const t = performance.now(); setTimeout(() => (stop = true), 100); await slices(() => stop, () => n++); assert(stop, 'not stopped'); return `stopped after ${Math.round(performance.now() - t)} ms (Stop pressed at 100), ${n} slices`; };
    const sm = inst('naive+fuel/x', {}), prog = assemble(true);
    result.runaway['sm naive'] = await run(async (stopped, count) => { sm.setSlice(SLICE); sm.initSpin(); while (sm.step() === 2 && !stopped()) { count(); await macro(); } });
    result.runaway.interp = await run(async (stopped, count) => { const m = new VM(prog, 'spin', [0], SLICE); while (m.step() === 2 && !stopped()) { count(); await macro(); } });
    result.runaway.jspi = await run(async (stopped, count) => { const w = inst('direct+fuel/x', { ask: answers, out_of_fuel: new WebAssembly.Suspending(async () => { count(); await macro(); if (stopped()) throw new Error('stop'); }) }); w.setSlice(SLICE);
      try { await WebAssembly.promising(w.spin)(); } catch (e) { assert(e.message === 'stop', e); } });
    { const w = inst('direct+fuel/x', { ask: answers, out_of_fuel: trap }); w.setSlice(1e8); const t = performance.now(); let m; try { w.spin(); } catch (e) { m = e.message; } assert(m === 'out of fuel', m); result.runaway['direct, fuel trap'] = `trapped after 1e8 turns, ${Math.round(performance.now() - t)} ms; cannot continue`; }
    // Pitfall: yielding with an already-resolved promise starves timers and messages, so Stop never arrives.
    { let fired = false, n = 0; const w = inst('direct+fuel/x', { ask: answers, out_of_fuel: new WebAssembly.Suspending(async () => { if (++n === 50000 || fired) throw new Error('end'); }) }); w.setSlice(100); setTimeout(() => (fired = true), 0);
      try { await WebAssembly.promising(w.spin)(); } catch {} result.runaway['pitfall: JSPI yield on a resolved promise'] = `${n} yields, timer ${fired ? 'fired' : 'never fired'}`; }
  }

  // ---- cancel while paused (at the nested pause), then run again ----
  {
    const again = async (name, v) => { out.fill(0); check(name + ' after cancel', PAUSING, await v.paused(PAUSING)); };
    for (const name of ['sm naive', 'sm tuned']) { const w = V[name].w; w.init(1, AT, N); assert(w.step() === 1 && w.getQ() === 1, 'pause 1'); w.setAnswer(1.5); assert(w.step() === 1 && w.getQ() === 2, 'pause 2');
      if (name === 'sm naive') { const i32 = new Int32Array(mem.buffer, STACK), f64 = new Float64Array(mem.buffer, STACK);
        result.cancel['locals read from memory while paused'] = `main: i=${i32[10]} total=${f64[4].toFixed(2)} rate=${f64[3]}; line: i=${i32[14]} v=${f64[10].toFixed(2)}`; }
      await again(name, V[name]); result.cancel[name] = 'host drops it; next run ok'; }
    { const prog = assemble(false), m = new VM(prog, 'main', [1, AT, N]); m.step(); m.resume(1.5); assert(m.step() === 1 && m.q === 2, 'pause 2'); await again('interp', V.interp); result.cancel.interp = 'host drops it; next run ok'; }
    for (const how of ['reject', 'abandon']) {
      let mode = how, rejectIt, reached; const at2 = new Promise(r => (reached = r));
      const w = inst('direct', { out_of_fuel: trap, ask: new WebAssembly.Suspending(q => { if (q === 1 || mode === 'go') return Promise.resolve(answers(q)); return new Promise((_, rej) => { rejectIt = rej; reached(); }); }) });
      const main = WebAssembly.promising(w.main), first = main(1, AT, N); let outcome = 'still pending'; first.then(() => (outcome = 'finished'), e => (outcome = 'rejected: ' + e.message));
      await at2; if (how === 'reject') { rejectIt(new Error('cancelled')); await first.catch(() => {}); }
      mode = 'go'; out.fill(0); check('jspi after ' + how, PAUSING, await main(1, AT, N));
      result.cancel['jspi, ' + how] = `old run ${outcome}; next run on the same instance ok`;
    }
    { const w = inst('direct', { out_of_fuel: trap, ask: new WebAssembly.Suspending(async q => answers(q)) }); let m = 'allowed'; try { w.main(1, AT, N); } catch (e) { m = `${e.constructor.name}: ${e.message}`; } result.cancel['jspi: pausing export called without promising()'] = m; }
  }

  // ---- code size ----
  for (const [name, v] of Object.entries(V)) if (v.wasm && !name.startsWith('jspi')) result.size[name] = v.wasm + ' B of Wasm';
  result.size.jspi = 'same binary as direct';
  result.size['interp bytecode (all four functions)'] = `${V.interp.bytecode} B without fuel, ${V['interp+fuel'].bytecode} B with; plus ${VM.toString().length} B of interpreter source`;
  return result;
}

const b = await pw.chromium.launch(), p = await b.newPage();
p.on('console', m => console.log('page:', m.text()));
console.log('chromium', b.version());
const has = await p.evaluate(() => ({ Suspending: typeof WebAssembly.Suspending, promising: typeof WebAssembly.promising }));
console.log('JSPI without flags:', JSON.stringify(has));
console.log(JSON.stringify(await p.evaluate(bench, mods), null, 1));
await b.close();
