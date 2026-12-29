// Spike 2: does compiling each formula still win once cells are mixed, problems spread and runaway checks are on?
// Rivals: (1) one fused loop per formula, as SPEC 5 proposes; (2) a vectorised interpreter: ready-made Wasm loops, one
// operation at a time over 1,024-row chunks, needing no per-formula compiling; (3) JavaScript closures.
// Run: ASC=/path/to/node_modules/assemblyscript/dist/asc.js node spikes/wasm-mixed.mjs   (needs Playwright + Chromium)
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
const asc = (await import(process.env.ASC ? pathToFileURL(process.env.ASC) : 'assemblyscript/asc')).default;
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require(execSync('npm root -g').toString().trim() + '/playwright'); }

// Tags: 0 blank (counts as 0), 1 number, 2 text (a problem in arithmetic), 3 problem (spreads)
const HEAD = `@external("e","fuel") declare let fuel: i32;
@inline function ok(t: u32): bool { return t < 2 } @inline function T(p: usize, i: i32): u32 { return load<u8>(p + i) }
@inline function V(p: usize, i: i32): f64 { return load<f64>(p + (<usize>i << 3)) }
@inline function put(vt: usize, vv: usize, i: i32, v: f64): void { store<u8>(vt + i, 1); store<f64>(vv + (<usize>i << 3), v) }\n`;
const fused = (name, expr) => `export function ${name}(at: usize, av: usize, bt: usize, bv: usize, ot: usize, ov: usize, n: i32): void {
  for (let s = 0; s < n; s += 1024) { if (--fuel < 0) unreachable(); const e = min(s + 1024, n);
    for (let i = s; i < e; i++) { if (ok(T(at, i)) && ok(T(bt, i))) { const a = V(av, i), b = V(bv, i); put(ot, ov, i, ${expr}) } else store<u8>(ot + i, 3) } } }\n`;
const SRC = HEAD + fused('rule', 'a * b + 7.0') + fused('cond', 'b > 10.0 ? a * b * 0.9 : a * b') +
  [['mul', 'a * b'], ['add', 'a + b'], ['gt', 'a > b ? 1.0 : 0.0']].map(([n, x]) => fused('v_' + n, x)).join('') + `
export function v_pick(ct: usize, cv: usize, at: usize, av: usize, bt: usize, bv: usize, ot: usize, ov: usize, n: i32): void {
  for (let i = 0; i < n; i++) { if (!ok(T(ct, i))) { store<u8>(ot + i, 3); continue } const y = V(cv, i) != 0, t = y ? T(at, i) : T(bt, i); if (ok(t)) put(ot, ov, i, y ? V(av, i) : V(bv, i)); else store<u8>(ot + i, 3) } }`;
async function compile(src) {
  let bin; const { error, stderr } = await asc.main(['m.ts', '-o', 'm.wasm', '-O3', '--runtime', 'stub', '--importMemory', '--initialMemory', '800', '--noAssert', '--enable', 'mutable-globals'],
    { readFile: n => (n === 'm.ts' ? src : null), writeFile: (n, d) => { if (n === 'm.wasm') bin = d; }, listFiles: () => [] });
  if (error) throw new Error(stderr.toString()); return [...bin];
}
const main = await compile(SRC);
const many = {}; for (const n of [1, 100, 1000]) many[n] = await compile(HEAD + Array.from({ length: n }, (_, i) => fused('g' + i, `b > ${i}.5 ? a * b * 0.${i + 1} : a * b + ${i}.0`)).join(''));

function bench({ main, many }) {
  const mem = new WebAssembly.Memory({ initial: 800 }), fuel = new WebAssembly.Global({ value: 'i32', mutable: true }, 2 ** 31 - 1);
  const imp = { env: { memory: mem, abort() {} }, e: { fuel } };
  const N = 1e6, K = 1024, u8 = new Uint8Array(mem.buffer), f64 = new Float64Array(mem.buffer);
  let top = 65536; const col = n => { const c = { t: top, v: top + n + (8 - n % 8) }; top = c.v + n * 8 + 64; top += 8 - top % 8; return c; };
  const a = col(N), b = col(N), o = col(N), r = col(N), t1 = col(K), t2 = col(K), t3 = col(K), c7 = col(K), c10 = col(K), c9 = col(K);
  for (let i = 0; i < K; i++) for (const [c, v] of [[c7, 7], [c10, 10], [c9, .9]]) { u8[c.t + i] = 1; f64[(c.v >> 3) + i] = v; }
  const fill = mixed => { let s = 1; const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647; for (let i = 0; i < N; i++) for (const c of [a, b]) { const x = rnd(); u8[c.t + i] = mixed && x < .05 ? 0 : mixed && x < .1 ? 2 : 1; f64[(c.v >> 3) + i] = u8[c.t + i] === 1 ? rnd() * 20 : 0; } };
  const w = new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(main)), imp).exports;
  const at = (c, s) => [c.t + s, c.v + s * 8], out = {};
  const P = { p: 1 }, ref = c => i => { const t = u8[c.t + i]; return t === 1 ? f64[(c.v >> 3) + i] : t === 0 ? 0 : P; }, lit = v => () => v;
  const bin = (f, x, y) => i => { const p = x(i), q = y(i); return typeof p !== 'number' || typeof q !== 'number' ? P : f(p, q); };
  const mul = bin((x, y) => x * y, ref(a), ref(b)), js = { rule: bin((x, y) => x + y, mul, lit(7)), cond: (c => i => { const v = c(i); return v === P ? P : v ? bin9(i) : mul(i); })(bin((x, y) => +(x > y), ref(b), lit(10))) };
  const bin9 = bin((x, y) => x * y, mul, lit(.9));
  const run = {
    compiled: k => w[k](...at(a, 0), ...at(b, 0), ...at(o, 0), N),
    vectorised: k => { for (let s = 0; s < N; s += K) { const n = Math.min(K, N - s), A = at(a, s), B = at(b, s), O = at(r, s), X = at(t1, 0), Y = at(t2, 0), Z = at(t3, 0);
      if (k === 'rule') { w.v_mul(...A, ...B, ...X, n); w.v_add(...X, ...at(c7, 0), ...O, n); }
      else { w.v_gt(...B, ...at(c10, 0), ...X, n); w.v_mul(...A, ...B, ...Y, n); w.v_mul(...Y, ...at(c9, 0), ...Z, n); w.v_pick(...X, ...Z, ...Y, ...O, n); } } },
    closures: k => { const f = js[k]; for (let i = 0; i < N; i++) { const v = f(i); if (typeof v === 'number') { u8[r.t + i] = 1; f64[(r.v >> 3) + i] = v; } else u8[r.t + i] = 3; } },
  };
  const med = x => +x.sort((p, q) => p - q)[x.length >> 1].toFixed(2);
  for (const mixed of [false, true]) { fill(mixed); for (const k of ['rule', 'cond']) { const row = {};
    for (const e in run) { const ts = []; for (let i = 0; i < 25; i++) { const t = performance.now(); run[e](k); ts.push(performance.now() - t); } row[e] = med(ts.slice(8));
      if (e !== 'compiled') for (let i = 0; i < N; i++) if (u8[o.t + i] !== u8[r.t + i] || (u8[o.t + i] === 1 && Math.abs(f64[(o.v >> 3) + i] - f64[(r.v >> 3) + i]) > 1e-9)) throw new Error(`${e} ${k} differs at ${i}`); }
    out[`${k === 'rule' ? 'a*b+7' : 'if b>10 then a*b*0.9 else a*b'}, ${mixed ? '5% blank and 5% text per column' : 'all numbers'}`] = row; } }
  for (const n in many) { const bytes = new Uint8Array(many[n]), ts = []; for (let i = 0; i < 15; i++) { const t = performance.now(), x = new WebAssembly.Instance(new WebAssembly.Module(bytes.slice()), imp).exports; for (let j = 0; j < n; j++) x['g' + j](...at(a, 0), ...at(b, 0), ...at(o, 0), 8); ts.push(performance.now() - t); } out[`${n} formulas: compile, start and call every one`] = { firstTime: +ts[0].toFixed(2), median: med(ts), bytes: bytes.length }; }
  return out;
}
console.log('All three engines are checked to give the same answers. Times are median ms for 1M rows.');
console.log('node'); console.log(JSON.stringify(bench({ main, many }), null, 1));
const b = await pw.chromium.launch(), p = await b.newPage(); console.log('chromium', b.version()); console.log(JSON.stringify(await p.evaluate(bench, { main, many }), null, 1)); await b.close();
