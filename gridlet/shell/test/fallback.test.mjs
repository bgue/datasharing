// Gridlet without WebAssembly: the same answers as with it. Run: node --test test/fallback.test.mjs
// Needs the built core: core/target/…/release/gridlet_core.wasm, or GRIDLET_CORE=path. The first run after a new core also
// translates it, which takes about a minute. SEED=n makes other random modules.
import assert from 'node:assert/strict';
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { after, before, mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { scripts } from '../build.mjs';
import { translate, translated } from '../build-core-js.mjs';
import { area, asJs, asWasm, at, book, Driver, formula, parts, sheet } from './fallback/drive.mjs';
import { bits, D, get, I, int, L, leb, long, module, set, shell, tee, three } from './fallback/wasm.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require(execSync('npm root -g').toString().trim() + '/playwright'); }

const here = f => fileURLToPath(new URL(f, import.meta.url));
const CORE = process.env.GRIDLET_CORE ?? here('../../core/target/wasm32-unknown-unknown/release/gridlet_core.wasm');
let wasm, js;
// One hook, since the runner doesn't wait for one before it begins the next.
before(async () => {
  if (!existsSync(CORE)) execFileSync('cargo', ['build', '-j2', '--release', '--quiet', '--target', 'wasm32-unknown-unknown'], { cwd: here('../../core'), stdio: 'inherit' });
  wasm = readFileSync(CORE); js = await translated(wasm);
  await open();
});

let state = (+(process.env.SEED ?? 1) * 2654435761) >>> 0 || 1;
const roll = n => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state % n; };
const of = list => list[roll(list.length)];
const some32 = () => BigInt(roll(4294967296)), some64 = () => some32() << 32n | some32();
const f64 = x => { const v = new DataView(new ArrayBuffer(8)); v.setFloat64(0, x); return v.getBigUint64(0); };
const f32 = x => { const v = new DataView(new ArrayBuffer(4)); v.setFloat32(0, x); return BigInt(v.getUint32(0)); };
const EDGES = {
  i: [0n, 1n, 2n, 7n, 31n, 32n, 33n, 127n, 128n, 255n, 32767n, 32768n, 65535n, 0x7fffffffn, 0x80000000n, 0x80000001n, 0xfffffffen, 0xffffffffn],
  l: [0n, 1n, 2n, 40n, 63n, 64n, 65n, 0x7fffffffn, 0x80000000n, 0xffffffffn, 0x100000000n, 0x1fffffffffffffn, 0x20000000000001n, 0x1000001000000001n, 0x7fffffffffffffffn, 0x8000000000000000n, 0x8000000000000001n, 0xffffffff00000000n, 0xffffffffffffffffn],
  // Then: a signalling and a quiet not-a-number with payloads, one with its sign set, and a problem's with parts 8188.
  d: [...[0, -0, 1, -1, 0.5, -0.5, 1.5, 2.5, -2.5, 0.1, 1e-14, 5e-324, 2.2250738585072014e-308, 1.7976931348623157e308, Infinity, -Infinity, 127.5, 2147483647, 2147483647.5, 2147483648, -2147483648, -2147483648.5, -2147483649, 4294967295.5, 4294967296, 3e9, 9007199254740993, 2 ** 63, -(2 ** 63), 2 ** 63 - 1024, 2 ** 64, 2 ** 64 - 2048, 1e300, -1e300].map(f64),
    0x7ff0000000000001n, 0x7ff8000000000123n, 0xfff8000000000000n, 0xfffc0003ffffff06n, 0x7ff00000ffffff05n],
  s: [...[0, -0, 1, -1.5, 0.1, 2.5, 16777217, 2147483648, 4294967296, 1.8446744073709552e19, 3.4e38, 1e-45, Infinity, -Infinity].map(f32), 0x7fc00000n, 0xffc00000n],
};
const RANDOM = { i: some32, l: some64, d: () => roll(3) ? f64((roll(2) ? 1 : -1) * roll(4294967296) / 2 ** roll(40) * 2 ** roll(40)) : some64(), s: () => f32((roll(2) ? 1 : -1) * roll(4294967296) / 2 ** roll(60)) };
const inputs = (kind, more) => [...EDGES[kind], ...Array.from({ length: more }, RANDOM[kind])];
const pairs = ([a, b]) => { const x = inputs(a, 6); return b ? x.flatMap(p => inputs(b, 6).map(q => [p, q])).concat(x.map(p => [p, p])) : inputs(a, 300).map(p => [p]); };
const WIDTH = { i: 4, l: 8, d: 8, s: 4 }, TYPE = { i: I, l: L, d: D, s: 0x7d };
const LOAD = { i: [0x28, 2], l: [0x29, 3], d: [0x2b, 3], s: [0x2a, 2] }, STORE = { i: [0x36, 2], l: [0x37, 3], d: [0x39, 3], s: [0x38, 2] };
const isNaN64 = n => (n & 0x7fffffffffffffffn) > 0x7ff0000000000000n, isNaN32 = n => (n & 0x7fffffffn) > 0x7f800000n;

// ---- modules made while running

/** Every instruction that takes values and gives one, by its code: what it takes, and what it gives. */
const SMALL = {
  0x45: 'i:i', 0x46: 'ii:i', 0x47: 'ii:i', 0x49: 'ii:i', 0x4b: 'ii:i', 0x4c: 'ii:i', 0x4e: 'ii:i', 0x4f: 'ii:i', 0x51: 'll:i', 0x61: 'dd:i', 0x62: 'dd:i', 0x63: 'dd:i', 0x64: 'dd:i', 0x65: 'dd:i',
  0x6a: 'ii:i', 0x6b: 'ii:i', 0x71: 'ii:i', 0x72: 'ii:i', 0x73: 'ii:i', 0x74: 'ii:i', 0x7c: 'll:l', 0x83: 'll:l', 0x84: 'll:l', 0x86: 'll:l', 0x88: 'll:l',
  0x99: 'd:d', 0xa0: 'dd:d', 0xa1: 'dd:d', 0xa2: 'dd:d', 0xa3: 'dd:d', 0xa7: 'l:i', 0xad: 'i:l', 0xb8: 'i:d', 0xbd: 'd:l', 0xbf: 'l:d', 0xfc03: 'd:i', 0xfc07: 'd:l',
};
const codeOf = op => op > 0xff ? [0xfc, op & 0xff] : [op];
/** Sums may give any not-a-number; the rest must keep every bit. */
const loose = op => op >= 0xa0 && op <= 0xa3;
/** Each operand alone and through locals, so that every way of writing it is used. */
const forms = (op, takes, gives) => {
  const load = (k, j) => [...get(0), LOAD[k][0], 3 & LOAD[k][1], ...leb(16 + 8 * j)], ks = [...takes];
  const store = [STORE[gives][0], STORE[gives][1], 8];
  return [
    { code: [...get(0), ...ks.flatMap(load), ...codeOf(op), ...store, ...int(0)] },
    { locals: ks.map(k => TYPE[k]), code: [...ks.flatMap((k, j) => [...load(k, j), ...set(2 + j)]), ...get(0), ...ks.flatMap((_, j) => get(2 + j)), ...codeOf(op), ...store, ...int(0)] },
  ];
};
const memory = (...words) => { const v = new DataView(new ArrayBuffer(16 + 8 * words.length)); words.forEach((w, j) => v.setBigUint64(16 + 8 * j, w, true)); return new Uint8Array(v.buffer); };
const same = (got, what, ease) => { const [a, ...rest] = got.map(g => g.trap ? 'trap' : { ...g, memory: ease ? ease(g.memory) : g.memory }); for (const [i, b] of rest.entries()) if (JSON.stringify(a) !== JSON.stringify(b)) assert.deepEqual(b, a, `${what()}, ${['closures', 'source'][i]}`); };

test('each instruction of the generated modules, against WebAssembly', () => {
  let count = 0;
  for (const [op, sort] of Object.entries(SMALL)) {
    const [takes, gives] = sort.split(':');
    const cases = pairs(takes);
    const fixed = [int, long, bits][['i', 'l', 'd'].indexOf(takes[1])];
    const all = forms(+op, takes, gives);
    // Against a constant too, which closures treat apart.
    if (fixed) for (const n of [EDGES[takes[1]][2], EDGES[takes[1]].at(-1)]) all.push({ k: n, code: [...get(0), ...get(0), LOAD[takes[0]][0], 2, 16, ...fixed(Number.isInteger(n) || takes[1] !== 'i' ? n : Number(n)), ...codeOf(+op), STORE[gives][0], 2, 8, ...int(0)] });
    for (const f of all) {
      const m = three(module([f]), undefined, run => run(memory(1n, 1n), 0, 0), 32);
      for (const c of cases) {
        same(m.run(memory(...c), 0, 0), () => `${(+op).toString(16)} of ${c.map(x => x.toString(16))}${f.k === undefined ? '' : ` and ${f.k.toString(16)}`}`,
          loose(+op) ? s => { const b = Buffer.from(s, 'latin1'), n = b.readBigUInt64LE(8); return isNaN64(n) ? 'NaN' : s; } : null);
        count++;
      }
      assert.ok(m.source());
    }
  }
  assert.ok(count > 50_000, String(count));
});

test('loads, stores and filling, aligned or not, and outside the memory', () => {
  const loads = [[0x28, 'i'], [0x2d, 'i'], [0x29, 'l'], [0x31, 'l'], [0x35, 'l'], [0x2b, 'd']], stores = [[0x36, 'i'], [0x3a, 'i'], [0x37, 'l'], [0x39, 'd']];
  // An address is unsigned, and what is added to it doesn't wrap.
  const places = [0, 1, 4, 5, 8, 12, 100, 65520, 65524, 65528, 65532, 65535, 65536, -1, -4, -8, -100];
  const before = new Uint8Array(65536).map((_, i) => i * 7 + (i >> 8)); new DataView(before.buffer).setBigUint64(104, 0xfff4000000000001n, true);
  for (const plus of [0, 4, 65536]) {
    for (const [op, k] of loads) {
      const m = three(module([{ code: [...int(200), ...get(1), op, 0, ...leb(plus), STORE[k][0], 0, 0, ...int(0)] }]), undefined, run => run(before, 0, 0));
      for (const p of places) same(m.run(before, 0, p), () => `load ${op.toString(16)} at ${p} + ${plus}`);
    }
    for (const [op, k] of stores) for (const from of [104, 304]) {
      const m = three(module([{ code: [...get(1), ...int(from), LOAD[k][0], 0, 0, op, 0, ...leb(plus), ...int(0)] }]), undefined, run => run(before, 0, 0));
      for (const p of places) same(m.run(before, 0, p), () => `store ${op.toString(16)} at ${p} + ${plus}`);
    }
  }
  const m = three(module([{ code: [...get(0), ...int(0x1ab), ...get(1), 0xfc, 11, 0, ...int(0)] }]), undefined, run => run(before, 0, 0));
  for (const [p, n] of [[8, 3], [0, 65536], [65536, 0], [65536, 1], [65535, 1], [9, -1], [-1, 1]]) same(m.run(before, p, n), () => `fill ${n} at ${p}`);
  // A constant and an f64 local keep every bit of a not-a-number.
  for (const n of EDGES.d) {
    const m = three(module([{ locals: [D], code: [...bits(n), ...set(2), ...get(0), ...get(2), 0x39, 3, 8, ...int(0)] }]), undefined, run => run([], 0, 0));
    same(m.run([], 0, 0), () => `constant ${n.toString(16)}`);
  }
});

const EMPTY = 0x40, block = [0x02, EMPTY], loop = [0x03, EMPTY], when = [0x04, EMPTY], other = [0x05], end = [0x0b], back = [0x0f], fuel = [0x23, 0], refuel = [0x24, 0], drop = [0x1a], pick = [0x1b], trap = [0];
const br = n => [0x0c, n], brIf = n => [0x0d, n], table = (to, last) => [0x0e, ...leb(to.length), ...to, last], call = n => [0x10, ...leb(n)], library = i => [...int(i), 0x11, 0, 0], add = [0x6a], save = at => [0x36, 2, ...leb(at)];
/** Notes its number, and changes what it was given. 1 makes the memory grow. */
const helper = (i, view, a, n, out, grow) => { if (i === 3) { grow(); return; } view.setInt32(200 + 4 * i, view.getInt32(200 + 4 * i, true) + a * 3 + n, true); view.setInt32(out & 0xfff, a ^ n, true); };

test('jumps, calls and the order of what happens', () => {
  const cases = {
    'a loop that takes fuel and sums': { locals: [I, I], code: [...loop, ...fuel, ...int(0), 0x4c, ...when, ...int(1), ...back, ...end, ...fuel, ...int(1), 0x6b, ...refuel, ...get(2), ...get(3), ...add, ...set(3), ...get(2), ...int(1), ...add, ...tee(2), ...get(1), 0x49, ...brIf(0), ...end, ...get(3)] },
    'a jump table, also back to a loop': { locals: [I, I], code: [...loop, ...block, ...block, ...block, ...block, ...get(1), ...int(1), 0x6b, ...tee(1), ...table([1, 0, 2, 4], 3), ...end, ...get(2), ...int(10), ...add, ...set(2), ...end, ...get(2), ...int(100), ...add, ...set(2), ...br(1), ...end, ...int(7), ...back, ...end, ...get(3), ...int(1), ...add, ...tee(3), ...int(3), 0x49, ...when, ...int(0), ...set(1), ...br(1), ...end, ...end, ...get(2), ...get(3), ...add] },
    'values that wait on the stack': { locals: [I, I], code: [...get(1), ...get(1), ...int(5), ...add, ...tee(1), ...get(1), ...int(1), ...set(1), ...get(1), ...add, ...add, 0x6b, ...get(0), ...get(1), ...save(8), ...get(1), ...add] },
    'an if with a value under another': { locals: [], code: [...int(1), ...get(1), ...get(1), 0x04, I, ...get(1), ...int(2), 0x74, ...tee(1), ...other, ...int(9), ...tee(1), ...end, ...get(1), ...add, ...add, 0x74, ...get(1), ...add] },
    'select works out both': { locals: [I, I], code: [...int(1), ...tee(2), ...get(2), ...int(1), ...add, ...tee(2), ...get(1), ...pick, ...get(2), ...int(4), 0x74, ...add, ...int(3), ...tee(3), ...int(4), ...get(1), 0x45, ...pick, ...get(3), ...add, ...add] },
    'after a jump nothing counts': { locals: [], code: [...block, ...get(1), ...brIf(0), ...int(5), ...back, ...drop, ...when, ...loop, ...int(1), ...br(0), ...end, ...other, ...trap, ...end, ...end, ...int(3), ...back, ...int(4)] },
    'a trap': { locals: [], code: [...get(1), ...when, ...trap, ...end, ...int(2)] },
    'a library function that is not there': { locals: [], code: [...int(1), ...int(2), ...int(64), ...get(1), 0x11, 0, 0, ...int(2)] },
    'library functions, one of which makes the memory grow': { locals: [I], code: [...get(1), ...int(2), ...int(64), ...library(1), ...get(0), ...get(1), ...int(300), ...library(2), ...int(1), ...int(2), ...int(3), ...library(3), ...get(0), ...int(77), ...save(8), ...get(0), 0x28, 2, 8, ...int(400), ...int(1), ...save(0), ...get(1), ...add] },
  };
  for (const [name, f] of Object.entries(cases)) {
    const m = three(module([f]), helper, run => run([], 0, 0), 4096);
    for (const n of [0, 1, 2, 3, 4, 5, 1000, -1]) for (const left of [1000, 0, 3]) same(m.run([], 0, n, left), () => `${name}, with ${n}`);
  }
  // Two answers from a call, given on or used; and a function that calls itself.
  const two = { type: 2, locals: [], code: [...get(0), ...int(1), ...add, ...get(1), 0xb8, ...bits(f64(0.5)), 0xa0] }, on = { type: 2, locals: [], code: [...get(1), ...get(0), ...call(0), ...back] };
  const deep = { code: [...get(1), 0x45, ...when, ...get(0), ...back, ...end, ...get(0), ...get(1), ...add, ...get(1), ...int(1), 0x6b, ...call(2)] };
  const user = { locals: [I, D], code: [...get(0), ...get(1), ...call(1), ...set(3), ...set(2), ...get(0), ...get(3), 0x39, 3, 8, ...get(0), ...get(1), ...call(0), ...bits(f64(2.5)), 0x62, ...set(2), ...get(2), 0x74, ...int(100), ...get(1), ...int(150), 0x71, ...call(2), ...add] };
  const m = three(module([two, on, deep, user], [[[I, I], [I, D]]]), helper, run => run([], 0, 3));
  for (const n of [0, 1, 2, 150, 1000]) same(m.run([], 0, n), () => `two answers, with ${n}`);
});

/** Valid code from dice: values of a type, and steps with jumps. Locals 0 and 1 are the parameters, then 3 of each type, counts that end loops, and one for sums. */
function dice() {
  const LOCALS = [I, I, I, L, L, L, D, D, D, ...Array(8).fill(I), D], which = t => t === I ? roll(5) : t === L ? 5 + roll(3) : 8 + roll(3);
  let counters = 0;
  const near = () => [...int(16 + 8 * roll(20)), ...(roll(2) ? [] : [...value(I, 9), ...int(56), 0x71, ...add])];
  function value(t, deep) {
    if (deep > 4 || !roll(4)) return roll(2) ? get(which(t)) : t === I ? int(Number(roll(2) ? of(EDGES.i) : roll(8))) : t === L ? long(of(EDGES.l)) : bits(of(EDGES.d));
    const v = k => value(TYPE[k], deep + 1), fits = Object.entries(SMALL).filter(([op, s]) => TYPE[s.at(-1)] === t && !loose(+op));
    return of([
      () => { const [op, s] = of(fits); return [...[...s.split(':')[0]].flatMap(v), ...codeOf(+op)]; }, () => { const [op, s] = of(fits); return [...[...s.split(':')[0]].flatMap(v), ...codeOf(+op)]; },
      () => [...value(t, deep + 1), ...tee(which(t))], () => [...value(t, deep + 1), ...value(t, deep + 1), ...v('i'), ...pick],
      () => [...near(), t === I ? 0x28 : t === L ? 0x29 : 0x2b, 2, 0],
      () => t === L ? get(which(t)) : [...v('i'), 0x04, t, ...steps(deep + 1, 0), ...value(t, deep + 1), ...other, ...steps(deep + 1, 0), ...value(t, deep + 1), ...end],
      // A sum, whose not-a-number may be any, so it is made a plain one.
      () => t === D ? [...v('d'), ...v('d'), of([0xa0, 0xa1, 0xa2, 0xa3]), ...set(19), ...get(19), ...bits(0n), ...get(19), ...get(19), 0x61, ...pick] : get(which(t)),
    ])();
  }
  /** `open`: how many blocks a jump may leave. */
  function steps(deep, open) {
    const list = Array.from({ length: 1 + roll(3) }, () => of([
      () => { const t = of([I, L, D]); return [...value(t, deep), ...set(which(t))]; }, () => { const t = of([I, L, D]); return [...near(), ...value(t, deep), t === I ? 0x36 : t === L ? 0x37 : 0x39, 2, 0]; },
      () => deep > 3 ? [] : [...block, ...steps(deep + 1, open + 1), ...end],
      () => deep > 3 ? [] : [...value(I, deep), ...when, ...steps(deep + 1, open + 1), ...(roll(2) ? [...other, ...steps(deep + 1, open + 1)] : []), ...end],
      () => { if (deep > 2 || counters === 8) return []; const c = 11 + counters++; return [...int(0), ...set(c), ...loop, ...steps(deep + 1, 0), ...get(c), ...int(1), ...add, ...tee(c), ...int(3), 0x49, ...brIf(0), ...end]; },
      () => open ? [...value(I, deep), ...brIf(roll(open))] : [], () => open ? [...value(I, deep), ...int(3), 0x71, ...table([roll(open), roll(open)], roll(open))] : [],
      () => [...value(I, deep), ...value(I, deep), ...int(roll(64) * 4), ...library(roll(3))], () => [...value(I, deep), ...value(I, deep), ...call(0), ...drop, ...set(which(I))],
    ])());
    // What follows a jump table can't be reached, and must still fit.
    return list.flat();
  }
  return { locals: LOCALS, code: [...steps(0, 0), ...steps(0, 0), ...value(I, 0)] };
}
test('random modules', () => {
  const two = { type: 2, code: [...get(1), ...get(0), 0xb8] };
  let ran = 0;
  for (let i = 0; i < 400; i++) {
    const f = dice(), bytes = module([two, f], [[[I, I], [I, D]]]);
    assert.ok(WebAssembly.validate(bytes), `module ${i} is well made`);
    const m = three(bytes, helper, run => run([], 1, 2), 4096);
    for (let k = 0; k < 6; k++) { const words = Array.from({ length: 24 }, () => of([some64, () => of(EDGES.d), () => of(EDGES.l)])()); same(m.run(memory(...words), roll(9), Number(of(EDGES.i))), () => `module ${i} of seed ${process.env.SEED ?? 1}`); ran++; }
  }
  assert.equal(ran, 2400);
});

test('anything else is refused', () => {
  const no = (bytes, why) => assert.throws(() => parts.read(bytes), e => e instanceof parts.Refused && (!why || why.test(e.message)), String(why));
  const one = (code, locals) => module([{ code, locals }]);
  assert.ok(parts.read(one(int(0))));
  no(one([...int(5), ...int(2), 0x6d]), /instruction 6d/); no(one([...int(0), 0x40, 0]), /instruction 40/); no(one([0x02, I, ...int(1), ...end]), /block/); no(one([...int(0), ...back, 0xd0, 0x70]), /instruction d0/);
  no(one([0x6a]), /stack/); no(one([...int(0), ...int(0)]), /left/); no(one([...int(0), ...set(9)]), /local/); no(one([...br(4), ...int(0)]), /jump/); no(one([...int(0), ...refuel, ...int(0)].slice(0, -2)), /./);
  const good = one([...get(0), ...int(1), ...add]);
  for (let n = 0; n < good.length; n++) if (![8].includes(n)) assert.throws(() => { const r = parts.read(good.slice(0, n)); if (!r.exports.size || !r.funcs.length) throw new parts.Refused(''); }, parts.Refused, `cut at ${n}`);
  const W = parts.imitation(() => false);
  assert.throws(() => new W.Module(one([0x6a])), W.CompileError);
});

test('blocks as deep as a long script has', () => {
  const n = 20_000, code = [...Array(n).fill(block).flat(), ...get(1), ...brIf(0), ...Array(n).fill([...end, ...get(0), ...int(1), ...add, ...set(0)]).flat(), ...get(0)];
  const W = parts.imitation(() => true), { k0 } = new W.Instance(new W.Module(module([{ code }])), { g: { memory: { buffer: new ArrayBuffer(65536) }, fuel: new W.Global({}, 0), lib: new W.Table({}) } }).exports;
  for (let i = 0; i < 3; i++) assert.equal(k0(5, i), n + 5);
});

/** The core as it is, but what it compiles runs in JavaScript. Quick, and the same for scripts, whose core has no translation. */
function mixed(source) {
  const W = parts.imitation(() => source);
  return { compile(bytes, g) { const { exports } = new W.Instance(new W.Module(bytes), { g }); return Object.fromEntries(Object.entries(exports).map(([k, f]) => [k, shell(f, [I, I], [I])])); }, W };
}
test('compiled scripts', t => {
  const crate = here('./script/core/'), file = crate + 'target/wasm32-unknown-unknown/release/script_bench.wasm';
  execFileSync('cargo', ['rustc', '--quiet', '--release', '--offline', '-j2', '--target', 'wasm32-unknown-unknown', '--', '-C', 'link-args=--export-table --growable-table'], { cwd: crate, stdio: 'inherit' });
  const machine = compile => {
    let said; const fuel = new WebAssembly.Global({ value: 'i32', mutable: true }, 0), lib = new WebAssembly.Table({ element: 'anyfunc', initial: 1024 });
    const core = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(file)), { host: {
      compile(at, n, count) { const k = compile(new Uint8Array(core.memory.buffer, at, n).slice(), { memory: core.memory, fuel, lib }), first = core.__indirect_function_table.grow(count); for (let i = 0; i < count; i++) core.__indirect_function_table.set(first + i, k[`k${i}`]); return first; },
      library: (place, index) => lib.set(place, core.__indirect_function_table.get(index)), set_fuel: n => { fuel.value = n; },
      answer() {}, release() {}, now: () => 0, fuel: () => fuel.value, seed: () => 0, // the engine's, which comes along
      said: (what, n, at, length) => said.push([what, n, new TextDecoder().decode(new Uint8Array(core.memory.buffer, at, length))]),
    } }).exports;
    core.bench_start();
    return (body, slices, before = '') => {
      const text = new TextEncoder().encode(`${before}on open\n${body}\nend`), at = core.bench_alloc(text.length);
      new Uint8Array(core.memory.buffer, at, text.length).set(text); said = [];
      return [core.bench_run(at, text.length, slices ?? 0xffffffff) >>> 0, said];
    };
  };
  const all = [machine((bytes, g) => new WebAssembly.Instance(new WebAssembly.Module(bytes), { g }).exports), machine(mixed(false).compile), machine(mixed(true).compile)];
  const scripts = [
    ['set a1 to 5\ntell a1 * 2\ntell "é" & a1'], ['set a1 to 6\nset a2 to "x"\nset a3 to a2 + 1'], ['tell a1 & isblank'], ['repeat while yes\nset a1 to a1 + 1\nend', 10], ['tell a1'],
    ['set n to 0\nrepeat 3000 times\nset n to n + 1\nend\ntell n'], ['set n to 0\nset k to 0\nrepeat while n < 3000\nset n to n + 1\nif n > 1500 then\nset k to k + n\nend\nend\ntell k'],
    ['set n to 0\nrepeat 3000 times\nset n to f(n)\nend\ntell n', undefined, 'to f(x)\ngive x + 1\nend\n'], ['tell f(140)', undefined, 'to f(x)\nif x < 1 then\ngive 0\nend\ngive f(x - 1) + 1\nend\n'], ['tell f(400)', undefined, 'to f(x)\nif x < 1 then\ngive 0\nend\ngive f(x - 1) + 1\nend\n'],
    ['set n to 0\nrepeat for each row in Sheet\nset n to n + 1\nset row.two to n\nend'], ['set n to 0\nrepeat for each row in Sheet\nset n to n + row.two\nend\ntell n'], ['set t to ""\nrepeat 50 times\nset t to t & "ab"\nend\ntell t'],
  ];
  for (const s of scripts) { const [want, ...got] = all.map(f => JSON.stringify(f(...s))); for (const g of got) assert.equal(g, want, s[0]); }
  t.diagnostic(`${scripts.length} scripts`);
});

// ---- the core

test('the translated core, instruction by instruction', async () => {
  const kinds = {};
  const range = (from, sorts) => sorts.forEach((s, i) => { if (s) kinds[from + i] = s; });
  range(0x45, ['i:i', ...Array(10).fill('ii:i'), 'l:i', ...Array(10).fill('ll:i'), ...Array(6).fill('ss:i'), ...Array(6).fill('dd:i')]);
  range(0x67, [...Array(3).fill('i:i'), ...Array(15).fill('ii:i'), ...Array(3).fill('l:l'), ...Array(15).fill('ll:l')]);
  range(0x8b, [...Array(7).fill('s:s'), ...Array(7).fill('ss:s'), ...Array(7).fill('d:d'), ...Array(7).fill('dd:d')]);
  range(0xa7, ['l:i', 's:i', 's:i', 'd:i', 'd:i', 'i:l', 'i:l', 's:l', 's:l', 'd:l', 'd:l', 'i:s', 'i:s', 'l:s', 'l:s', 'd:s', 'i:d', 'i:d', 'l:d', 'l:d', 's:d', 's:i', 'd:l', 'i:s', 'l:d', 'i:i', 'i:i', 'l:l', 'l:l', 'l:l']);
  range(0xfc00, ['s:i', 's:i', 'd:i', 'd:i', 's:l', 's:l', 'd:l', 'd:l']);
  for (const op of [0xb4, 0xb5]) delete kinds[op]; // f32 from i64, which wasm2js rounds twice; the build refuses a core that has it
  // Then whatever reads and writes memory, at any address: what each does with the address in 0 and the words from 16 on.
  const where = [...int(0), 0x28, 2, 0], MORE = [
    ...[0x28, 0x2c, 0x2d, 0x2e, 0x2f].map(op => [...int(8), ...where, op, 0, 1, 0x36, 2, 0]), ...[0x29, 0x30, 0x31, 0x32, 0x33, 0x34, 0x35].map(op => [...int(8), ...where, op, 0, 1, 0x37, 3, 0]),
    ...[0x36, 0x3a, 0x3b].map(op => [...where, ...int(16), 0x28, 2, 0, op, 0, 1]), ...[0x37, 0x3c, 0x3d, 0x3e].map(op => [...where, ...int(16), 0x29, 3, 0, op, 0, 1]), [...where, ...int(16), 0x2b, 3, 0, 0x39, 0, 1], [...int(8), ...where, 0x2b, 0, 1, 0x39, 3, 0],
    [...where, ...int(20), ...int(30), 0xfc, 10, 0, 0], [...int(20), ...where, ...int(30), 0xfc, 10, 0, 0], [...where, ...int(0x1fe), ...int(5), 0xfc, 11, 0],
    [...int(8), ...int(3), 0x40, 0, 0x36, 2, 0], [...int(8), 0x3f, 0, 0x36, 2, 0], [...int(8), ...int(70000), 0x40, 0, 0x36, 2, 0],
  ];
  const ops = Object.entries(kinds), vec = (...items) => [...leb(items.length), ...items.flat()], part = (id, body) => [id, ...leb(body.length), ...body], str = s => [s.length, ...Buffer.from(s)];
  const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, ...part(1, vec([0x60, 0, 0])), ...part(3, vec(...[...ops, ...MORE].map(() => [0]))), ...part(5, vec([0, 1])),
    ...part(7, vec([...str('memory'), 2, 0], ...[...ops, ...MORE].map((_, i) => [...str('f' + i), 0, ...leb(i)]))),
    ...part(10, vec(...ops.map(([op, s]) => { const [takes, gives] = s.split(':'), b = [0, ...int(8), ...[...takes].flatMap((k, j) => [...int(16 + 8 * j), ...[LOAD[k][0], LOAD[k][1], 0]]), ...codeOf(+op), STORE[gives][0], STORE[gives][1], 0, 0x0b]; return [...leb(b.length), ...b]; }), ...MORE.map(code => [...leb(code.length + 2), 0, ...code, 0x0b])))]);
  const real = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports, { default: start } = await import('data:text/javascript;base64,' + Buffer.from(await translate(bytes)).toString('base64')), made = start({});
  const wrong = new Set();
  ops.forEach(([op, s], i) => {
    const [takes, gives] = s.split(':');
    for (const c of pairs(takes)) {
      const out = [real, made].map(e => { const v = new DataView(e.memory.buffer); v.setBigUint64(8, 0n, true); c.forEach((w, j) => v.setBigUint64(16 + 8 * j, w, true)); try { e['f' + i](); } catch { return null; } const n = v.getBigUint64(8, true); return gives === 'd' && +op !== 0xbf && isNaN64(n) || gives === 's' && isNaN32(n) ? 'NaN' : n; });
      // Rust checks beforehand what would stop WebAssembly, such as dividing by zero.
      if (out[0] !== null && out[0] !== out[1]) wrong.add(`${(+op).toString(16)} of ${c.map(x => x.toString(16))}: ${out.map(x => x?.toString(16))}`);
    }
  });
  MORE.forEach((_, i) => {
    for (const a of [24, 25, 26, 27, 28, 31, 32]) {
      const [x, y] = [real, made].map(e => { const m = new Uint8Array(e.memory.buffer); for (let k = 0; k < 96; k++) m[k] = k * 37 ^ 0x9c; new DataView(m.buffer).setInt32(0, a, true); e['f' + (ops.length + i)](); return Buffer.from(e.memory.buffer.slice(0, 96)).toString('hex'); });
      if (x !== y) wrong.add(`instruction ${MORE[i]} at ${a}: ${x} ${y}`);
    }
  });
  assert.deepEqual([...wrong].slice(0, 20), []);
});

/** Both kinds of JavaScript beside WebAssembly, each at the same time of day and with the same dice. */
async function drivers(b) {
  mock.timers.reset(); mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 29, 12) });
  const all = [];
  for (const make of [asWasm(wasm), await asJs(js, false), await asJs(js, true)]) all.push(await Driver.open(make, b));
  return all;
}
const dated = f => { let n = 0; const m = mock.method(crypto, 'getRandomValues', a => a.fill(++n * 7919)); try { return f(); } finally { m.mock.restore(); } };
/** Does it with each, and compares everything they said, views included, to the last bit. */
const alike = (all, f, what) => {
  const heard = all.map(d => { d.heard.length = 0; dated(() => f(d)); return d.heard.join('\n'); });
  for (const h of heard.slice(1)) if (h !== heard[0]) { const at = [...h].findIndex((c, i) => c !== heard[0][i]); assert.equal(h.slice(Math.max(0, at - 200), at + 200), heard[0].slice(Math.max(0, at - 200), at + 200), what); }
};
const fixture = f => JSON.parse(readFileSync(here(`../../contracts/${f}`)));
const named = names => Object.entries(names).map(([c, name]) => ({ id: at(`${c}1`).col, name }));

test('values.json and every example of C4 in all three', async t => {
  t.after(() => mock.timers.reset());
  const f = fixture('fixtures/values.json');
  const columns = named(f.sheet.columns).map((c, i) => { const r = f.sheet.rules[String.fromCharCode(65 + i)]; return r ? { ...c, rule: { text: r, dialect: 'patter' } } : c; });
  let all = await drivers(book(sheet({ columns })));
  alike(all, d => { for (const [a, text] of Object.entries(f.sheet.cells)) d.type(a, text); d.ask({ ask: 'window', sheet: 's1', row: 0, col: 0, rows: 10, cols: 8 }); }, 'the sheet');
  for (const k of f.cases) alike(all, d => { d.type(k.at, '=' + k.formula); d.read(k.at, k.at); d.type(k.at, ''); }, k.formula);
  // Against the fixture itself too, so that three empty answers don't pass.
  let right = 0;
  for (const k of f.cases) { all[1].type(k.at, '=' + k.formula); const got = all[1].read(k.at, k.at)[0][0]; if (got.t === k.gives.t && (typeof got.v === 'number' ? Math.abs(got.v - k.gives.v) <= 1e-14 * Math.abs(got.v) : true)) right++; all[1].type(k.at, ''); }
  assert.equal(right, f.cases.length);
  const c = fixture('c4-functions.json'); let count = 0;
  all = await drivers(book(sheet({ columns: named(c.exampleSheet.columns) })));
  alike(all, d => c.exampleSheet.rows.forEach((r, i) => r.forEach((text, j) => d.type('ABCD'[j] + (i + 1), text))), 'the example sheet');
  for (const { examples } of c.functions) for (const [text] of examples ?? []) { count++; alike(all, d => { d.type('J20', '=' + text); d.read('J20', 'J20'); }, text); }
  t.diagnostic(`${f.cases.length} formulas and ${count} examples`);
});

test('random editing, long formulas, and problems whose bits are not a number', async t => {
  t.after(() => mock.timers.reset());
  const all = await drivers(book(sheet({ columns: named({ A: 'a', B: 'b', C: 'c' }) })));
  const place = () => of('ABCDE') + (roll(9) + 1);
  const some = deep => { const a = place(), b = place(); return of([() => a, () => of(['a', 'b', 'c']), () => of(['0.1', '3', '1e300', '-2.5', '"x"', '"7"', '""']), () => `sum(${a}:${b})`, () => `round(${a} / 3, 2)`,
    ...(deep > 2 ? [] : [() => `(${some(deep + 1)}) ${of(['+', '-', '*', '/', '^', '&', '<', '>=', 'is', 'and', 'contains', 'otherwise'])} (${some(deep + 1)})`, () => `if ${a} > 1 then (${some(deep + 1)}) else (${some(deep + 1)})`, () => `sqrt(${some(deep + 1)})`, () => `IFERROR(${some(deep + 1)}, ${a})`, () => `max(${a}:${b}, ${some(deep + 1)})`])])(); };
  all.forEach(d => d.ask({ ask: 'window', sheet: 's1', row: 0, col: 0, rows: 12, cols: 8 }));
  for (let i = 0; i < 500; i++) {
    const p = place(), what = roll(6), text = what < 3 ? '=' + some(0) : of(['1', '2.5', '1e15', '0.1', 'x', '', '2026-01-02', 'yes', '50%']);
    alike(all, d => what === 5 ? d.say({ ask: 'undo' }) : d.type(p, text), `step ${i}: ${p} ${text}`);
  }
  alike(all, d => d.read('A1', 'H12'), 'the end');
  alike(all, d => { d.type('K1', '=A1' + ' + 1'.repeat(3000)); d.read('K1', 'K1'); d.type('K2', '=' + '('.repeat(60) + 'A1' + ')'.repeat(60)); d.type('K3', '=' + '('.repeat(500) + 'A1' + ')'.repeat(500)); d.read('K1', 'K3'); }, 'long and deep');
  // Each unknown name is a part of its own; the payloads of numbers 8,188 to 8,191 are bits of a not-a-number (C3 section 3).
  const cells = Array.from({ length: 8300 }, (_, row) => ({ row, col: 12, content: formula(`nothing${row} + 1`) }));
  for (let row = 8150; row < 8230; row++) cells.push({ row, col: 13, content: formula(`if $A$9 then 1 else M${row + 1}`) }, { row, col: 14, content: formula(`IFERROR(N${row + 1}, M${row + 1})`) }, { row, col: 15, content: formula(`-O${row + 1} * 2`) });
  cells.sort((a, b) => a.row - b.row || a.col - b.col);
  alike(all, d => { d.ask({ ask: 'load', book: book(sheet({ cells })), journal: [], trusted: true }); d.type('A1', '=M8250 & "x"'); d.type('A2', '=if A1 is 1 then 1 else M8260'); d.type('A3', '=IFERROR(M8299, "caught")'); d.read('A1', 'A3'); d.read('M8180', 'P8300'); d.type('A9', 'x'); d.type('A9', ''); d.read('M8180', 'P8300'); }, 'problems');
  assert.equal(all[1].read('A2', 'A2')[0][0].t, 'problem');
});

test('speed', async t => {
  t.after(() => mock.timers.reset());
  const N = 10_000, cells = [{ row: 0, col: 0, content: { t: 'number', v: 1 } }];
  for (let r = 0; r < N; r++) cells.push({ row: r, col: 1, content: formula(`if $A$1 > ${r % 7} then $A$1 * 2 + ${r} else ${r}`) });
  const ms = (f, n) => { const all = Array.from({ length: n }, (_, i) => { const s = performance.now(); f(i); return performance.now() - s; }).sort((a, b) => a - b); return all[n >> 1]; };
  const rows = (await drivers()).map(d => {
    const type = ms(i => d.type('C1', String(i)), 200), make = ms(i => d.type('C2', `=C1 * 2 + ${i}`), 100);
    d.ask({ ask: 'load', book: book(sheet({ cells })), journal: [], trusted: true });
    return { start: d.start, 'type a number': type, 'type a formula': make, 'recalculate 10,000 formulas': ms(i => d.type('A1', String(i % 9)), 20) };
  });
  for (const k of Object.keys(rows[0])) t.diagnostic(`${k}: ${rows.map((r, i) => `${['WebAssembly', 'closures', 'source'][i]} ${r[k].toFixed(2)} ms`).join(', ')}`);
  assert.ok(rows[1]['recalculate 10,000 formulas'] < 1000);
});

// ---- browsers

let site, asked = [];
const PAGE = `<!doctype html><title>t</title><body><script type=module>
import { createGridlet } from '/gridlet/gridlet.js';
globalThis.make = (base, more) => createGridlet(document.body, { assetBase: base, view: null, ...more });
</script>`;
async function open() {
  const made = await scripts(), worker = made['gridlet-worker.js'];
  const inner = "default-src 'none'; script-src 'self'", page = "default-src 'none'; script-src 'self' 'unsafe-inline'; worker-src 'self'; connect-src 'self'";
  const files = { '/': ['text/html', PAGE, page], '/gridlet/gridlet.js': ['text/javascript', made['gridlet.js']] };
  // Named by what is wrong: nothing, no WebAssembly, a policy, a core that is broken, or has nothing in it.
  for (const [base, policy, core] of [['good'], ['without'], ['barred', inner], ['broken', null, Buffer.from('not a module')], ['halfway', null, Buffer.concat([Buffer.from([0, 97, 115, 109, 1, 0, 0, 0])])]]) {
    files[`/${base}/gridlet-worker.js`] = ['text/javascript', worker, policy];
    files[`/${base}/gridlet_core.wasm`] = ['application/wasm', core ?? wasm]; files[`/${base}/gridlet_core.js`] = ['text/javascript', js];
  }
  files['/without/gridlet-worker.js'][1] = `delete globalThis.WebAssembly;${worker}`;
  files['/none/gridlet-worker.js'] = ['text/javascript', worker, inner]; files['/none/gridlet_core.wasm'] = ['application/wasm', wasm];
  site = http.createServer((q, a) => {
    asked.push(q.url);
    const f = files[q.url];
    if (!f) { a.writeHead(404); return a.end(); }
    a.writeHead(200, { 'content-type': f[0], ...(f[2] ? { 'content-security-policy': f[2] } : {}) }); a.end(f[1]);
  });
  await new Promise(r => site.listen(0, '127.0.0.1', r));
}
after(() => { site?.close(); site?.closeAllConnections(); });

/** Opens a book in a browser, works with it, and gives what it says and how long things took. */
async function visit(t, base, options = {}) {
  const browser = await pw.chromium.launch(); t.after(() => browser.close());
  const p = await browser.newPage(), errors = [];
  if (base === '/without/') await p.addInitScript('delete globalThis.WebAssembly');
  p.on('pageerror', e => errors.push(String(e)));
  await p.goto(`http://127.0.0.1:${site.address().port}/`); await p.waitForFunction(() => !!globalThis.make);
  asked = [];
  const got = await p.evaluate(async ([base, options]) => {
    const start = performance.now(), code = e => ({ code: e.code });
    const g = await make(base, options).catch(code); if (g.code) return g;
    const time = async (f, n) => { const all = []; for (let i = 0; i < n; i++) { const s = performance.now(); await f(i); all.push(performance.now() - s); } return all.sort((a, b) => a - b)[n >> 1]; };
    const out = { engine: g.engine, start: performance.now() - start, page: typeof WebAssembly };
    await g.set('a1:a3', [[1.5], [2], ['Ünï']]); await g.type('b1', '=sum(a1:a2) * 2'); await g.type('b2', '=a3 & " " & b1'); await g.type('b3', '=1/0');
    out.values = [await g.get('b1'), await g.get('b2'), String((await g.save()).sheets[0].cells.length)]; await g.undo(); out.undone = await g.get('b3');
    out.cell = await time(i => g.type('c1', String(i)), 50);
    await g.apply({ ops: [{ op: 'set', at: 'd1:d10000', cells: Array.from({ length: 10000 }, (_, r) => [{ t: 'formula', src: { text: `$C$1 * 2 + ${r}`, dialect: 'patter' } }]) }] });
    out.many = await time(i => g.type('c1', String(i)), 15); out.last = await g.get('d10000');
    await g.destroy();
    return out;
  }, [base, options]);
  assert.deepEqual(errors, []);
  return { ...got, js: asked.some(u => u.endsWith('gridlet_core.js')) };
}
const RIGHT = { values: [7, 'Ünï 7', '6'], undone: null, last: 14 * 2 + 9999 };
const times = (t, name, g) => t.diagnostic(`${name}: starting ${g.start.toFixed(0)} ms, one cell ${g.cell.toFixed(2)} ms, 10,000 formulas ${g.many.toFixed(1)} ms`);
const works = (g, engine) => assert.deepEqual({ engine: g.engine, js: g.js, values: g.values, undone: g.undone, last: g.last }, { engine, js: engine === 'js', ...RIGHT });

test('in a browser: WebAssembly if it works, and then no JavaScript core is downloaded', async t => { const g = await visit(t, '/good/'); works(g, 'wasm'); times(t, 'WebAssembly', g); });
test('in a browser: a policy that forbids WebAssembly and eval', async t => { const g = await visit(t, '/barred/'); works(g, 'js'); times(t, 'forbidden by a policy', g); });
test('in a browser without WebAssembly', async t => { const g = await visit(t, '/without/'); assert.equal(g.page, 'undefined'); works(g, 'js'); times(t, 'no WebAssembly', g); });
test('in a browser: asked for, or the compiled core is broken or incomplete', async t => {
  works(await visit(t, '/good/', { engine: 'js' }), 'js');
  works(await visit(t, '/broken/'), 'js'); works(await visit(t, '/halfway/'), 'js');
  assert.equal((await visit(t, '/none/')).code, 'no_wasm', 'with neither, the first reason is given');
});
